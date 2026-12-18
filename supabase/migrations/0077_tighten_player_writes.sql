-- 0077: tighten what one player's account can write.
--
-- 1. Practice plan spend. The caps in generate-practice-plan counted
--    practice_plans rows, which the player could delete or date into the
--    future. Paid generations now go into plan_generations, a ledger the player
--    can read but never write. claim_plan_generation() is the only writer: it
--    checks the caps and adds the row in one step, before the paid call.
--    practice_plans: the player reads their plans and writes only
--    completed_drill_ids and feedback. INSERT stays (the function writes plans
--    as the player), but generated_at always takes its default, now().
-- 2. Shots. A shot row may only hang off a hole score in the player's own
--    round. delete_shot / insert_shot check that too, and the "score not below
--    its shots" check counts every shot on the hole, not only the caller's.
-- 3. Green reports. Only a player with a round on the course can report its
--    green, at most 10 new greens a day. The slope map comes off when two
--    reporters have each scored that hole.
-- 4. Stroke index fill (0074). Not called by either app yet (it is for the
--    scan import, #1822), so players lose EXECUTE. The body also now needs a
--    whole scored card from a round dated today or earlier.
-- 5. update_hole_tee (0040). The live round only fills a missing tee with shot
--    one's start; the RPC now does only that, and only within 1 km of the
--    hole's pin (5 km of the course when the hole has no pin).
-- 6. course_tees (0037). A tee a player adds to a course they did not submit
--    is theirs alone to see. Players never set is_primary, never move a tee to
--    another course, and their names and numbers are bounded. 30 new tees a
--    day. A service-role update of a player's tee makes it shared data.
-- 7. Advisor 0028/0011: anon loses EXECUTE on SECURITY DEFINER functions, and
--    update_updated_at gets a fixed search_path.

-- ---------------------------------------------------------------------------
-- 1. Practice plan spend
-- ---------------------------------------------------------------------------
create table public.plan_generations (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  generated_at timestamptz not null default now()
);
create index plan_generations_user_at on public.plan_generations (user_id, generated_at desc);
create index plan_generations_at on public.plan_generations (generated_at);

alter table public.plan_generations enable row level security;
create policy plan_generations_own_read on public.plan_generations
  for select using (user_id = (select auth.uid()));
revoke all on public.plan_generations from anon, authenticated;
grant select on public.plan_generations to authenticated;

-- One paid generation for the caller, if the caps allow it. The caller's caps
-- can only tighten the built-in ones. 'ok' means the row is written.
create or replace function public.claim_plan_generation(
  p_user_cap integer default 8,
  p_global_cap integer default 5000
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_month timestamptz := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
  v_user_cap integer := least(coalesce(p_user_cap, 8), 8);
  v_global_cap integer := least(coalesce(p_global_cap, 5000), 5000);
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  -- Two requests from one player can't both pass the count.
  perform pg_advisory_xact_lock(hashtext('plan_generations:' || v_uid::text));

  if (select count(*) from public.plan_generations
      where user_id = v_uid and generated_at > now() - interval '1 day') >= 2 then
    return 'cadence';
  end if;
  if (select count(*) from public.plan_generations
      where user_id = v_uid and generated_at >= v_month) >= v_user_cap then
    return 'user_cap';
  end if;
  if (select count(*) from public.plan_generations where generated_at >= v_month) >= v_global_cap then
    return 'global_cap';
  end if;
  insert into public.plan_generations (user_id) values (v_uid);
  return 'ok';
end;
$$;
revoke all on function public.claim_plan_generation(integer, integer) from public, anon;
grant execute on function public.claim_plan_generation(integer, integer) to authenticated;

-- Same signature as 0032, now counting the ledger.
create or replace function public.plan_generations_this_month()
returns integer
language sql
security definer
set search_path = ''
stable
as $$
  select count(*)::int
  from public.plan_generations
  where generated_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
$$;

drop policy if exists "Users can CRUD own plans" on public.practice_plans;
create policy practice_plans_own_read on public.practice_plans
  for select using (user_id = (select auth.uid()));
create policy practice_plans_own_insert on public.practice_plans
  for insert with check (user_id = (select auth.uid()));
create policy practice_plans_own_update on public.practice_plans
  for update using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- No DELETE policy: account deletion cascades from auth.users.
revoke insert, update, delete on public.practice_plans from anon, authenticated;
grant insert (user_id, ai_insight, coach_note, focus_areas, drills, based_on_rounds, valid_until, raw_model_output)
  on public.practice_plans to authenticated;
grant update (completed_drill_ids, feedback) on public.practice_plans to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Shots belong to the player's own hole scores
-- ---------------------------------------------------------------------------
drop policy if exists "Users can CRUD own shots" on public.shots;
create policy "Users can CRUD own shots"
  on public.shots for all
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.hole_scores hs
      join public.rounds r on r.id = hs.round_id
      where hs.id = hole_score_id and r.user_id = (select auth.uid())
    )
  );

-- delete_shot: body as 0054, plus the hole score's round must be the caller's.
create or replace function public.delete_shot(p_shot_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_owner uuid;
  v_hs uuid;
  v_num int;
  v_is_putt boolean;
  v_penal boolean;
  v_is_ob boolean;
  v_remaining int;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'not authenticated';
  end if;

  select user_id, hole_score_id, shot_number,
         (lie_type = 'green'), (penalty or ob), coalesce(ob, false)
    into v_owner, v_hs, v_num, v_is_putt, v_penal, v_is_ob
    from public.shots
    where id = p_shot_id;
  if not found then
    return false; -- already gone; idempotent
  end if;
  if v_owner <> v_uid or not exists (
    select 1 from public.hole_scores hs join public.rounds r on r.id = hs.round_id
    where hs.id = v_hs and r.user_id = v_uid
  ) then
    raise exception 'forbidden';
  end if;

  delete from public.shots where id = p_shot_id;

  update public.shots
    set shot_number = shot_number - 1
    where hole_score_id = v_hs and shot_number > v_num;

  select count(*) into v_remaining
    from public.shots where hole_score_id = v_hs;

  update public.hole_scores set
      score       = greatest(0, coalesce(score, 0) - (case when v_is_ob then 2 else 1 end)),
      putts       = greatest(0, coalesce(putts, 0) - (case when v_is_putt then 1 else 0 end)),
      penalties   = greatest(0, coalesce(penalties, 0) - (case when v_penal then 1 else 0 end)),
      fairway_hit = case when v_remaining = 0 then null else fairway_hit end,
      gir         = case when v_remaining = 0 then null else gir end
    where id = v_hs;

  return true;
end;
$$;
revoke execute on function public.delete_shot(uuid) from public, anon;
grant  execute on function public.delete_shot(uuid) to authenticated;

-- insert_shot: body as 0061, plus the hole score's round must be the caller's.
create or replace function public.insert_shot(
  p_id uuid,
  p_after_shot_id uuid,
  p_start_lat double precision,
  p_start_lng double precision,
  p_distance_to_target int
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_owner uuid;
  v_hs uuid;
  v_num int;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'not authenticated';
  end if;

  select user_id, hole_score_id, shot_number
    into v_owner, v_hs, v_num
    from public.shots
    where id = p_after_shot_id;
  if not found then
    raise exception 'shot not found';
  end if;
  if v_owner <> v_uid or not exists (
    select 1 from public.hole_scores hs join public.rounds r on r.id = hs.round_id
    where hs.id = v_hs and r.user_id = v_uid
  ) then
    raise exception 'forbidden';
  end if;

  if exists (select 1 from public.shots where id = p_id) then
    return false;
  end if;

  update public.shots
    set shot_number = shot_number + 1
    where hole_score_id = v_hs and shot_number > v_num;

  insert into public.shots (id, hole_score_id, user_id, shot_number, start_lat, start_lng, distance_to_target)
    values (p_id, v_hs, v_uid, v_num + 1, p_start_lat, p_start_lng, p_distance_to_target);

  update public.hole_scores set score = score + 1 where id = v_hs;

  return true;
end;
$$;
revoke execute on function public.insert_shot(uuid, uuid, double precision, double precision, int) from public, anon;
grant  execute on function public.insert_shot(uuid, uuid, double precision, double precision, int) to authenticated;

-- 0065's check ran as the caller, so RLS hid other users' rows from its count.
-- As definer it counts every shot on the hole.
alter function public.hole_score_not_below_shots() security definer;

-- ---------------------------------------------------------------------------
-- 3. Green reports
-- ---------------------------------------------------------------------------
drop policy if exists green_reports_own on public.green_reports;
create policy green_reports_own_read on public.green_reports
  for select using (user_id = (select auth.uid()));
-- Insert and update (the app upserts): only on a course the player has a round on.
create policy green_reports_own_insert on public.green_reports
  for insert with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.holes h
      join public.rounds r on r.course_id = h.course_id
      where h.id = hole_id and r.user_id = (select auth.uid())
    )
  );
create policy green_reports_own_update on public.green_reports
  for update using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.holes h
      join public.rounds r on r.course_id = h.course_id
      where h.id = hole_id and r.user_id = (select auth.uid())
    )
  );
create policy green_reports_own_delete on public.green_reports
  for delete using (user_id = (select auth.uid()));

-- At most 10 newly reported greens per player per day (a repeat on the same
-- green is an upsert and is not counted).
create or replace function public.green_reports_rate_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null and (
    select count(*) from public.green_reports
    where user_id = new.user_id and hole_id <> new.hole_id
      and created_at > now() - interval '1 day'
  ) >= 10 then
    raise exception 'too many green reports today' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger green_reports_rate_limit
  before insert on public.green_reports
  for each row execute function public.green_reports_rate_limit();

-- Two reporters who each have a hole score on that hole (or its 9-hole
-- replay, 0066) take the slope map off.
create or replace function public.green_reports_flag_grid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (
    select count(*) from public.green_reports gr
    where gr.hole_id = new.hole_id
      and exists (
        select 1 from public.hole_scores hs
        join public.rounds r on r.id = hs.round_id
        join public.holes h on h.id = hs.hole_id
        where r.user_id = gr.user_id
          and (h.id = gr.hole_id or h.loop_of = gr.hole_id)
      )
  ) >= 2 then
    update public.green_maps
      set grid_flagged = true, grid_flag_reason = 'two players report the slopes are wrong'
      where hole_id = new.hole_id and grid_source is not null and not grid_flagged;
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Stroke index fill: body as 0074, plus a whole scored card from a round
--    dated today or earlier. Not granted to players until #1822 calls it.
-- ---------------------------------------------------------------------------
create or replace function public.fill_course_stroke_index(p_round_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_round public.rounds%rowtype;
  v_base boolean;
  v_holes int;
  v_entered int;
  v_distinct int;
  v_scored int;
  v_filled int := 0;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;

  select * into v_round from public.rounds
  where id = p_round_id and user_id = v_user;
  if not found then
    raise exception 'not authorized';
  end if;
  if v_round.completed_at is null or v_round.played_at > current_date then
    return 0;
  end if;

  select count(*) into v_holes from public.holes
  where course_id = v_round.course_id and loop_of is null;
  select count(hs.stroke_index), count(distinct hs.stroke_index), count(*) filter (where hs.score > 0)
    into v_entered, v_distinct, v_scored
  from public.hole_scores hs
  join public.holes h on h.id = hs.hole_id
  where hs.round_id = p_round_id
    and h.course_id = v_round.course_id
    and h.loop_of is null;
  if v_holes = 0 or v_entered <> v_holes or v_distinct <> v_holes or v_scored <> v_holes then
    return 0;
  end if;

  v_base := v_round.course_tee_id is null or exists (
    select 1 from public.course_tees t
    where t.id = v_round.course_tee_id
      and t.course_id = v_round.course_id
      and t.is_primary
  );

  if v_base then
    if exists (select 1 from public.holes
               where course_id = v_round.course_id and loop_of is null
                 and stroke_index is not null) then
      return 0;
    end if;
    update public.holes h set stroke_index = hs.stroke_index
    from public.hole_scores hs
    where hs.round_id = p_round_id and hs.hole_id = h.id
      and h.course_id = v_round.course_id and h.loop_of is null
      and h.stroke_index is null;
  else
    if not exists (select 1 from public.course_tees t
                   where t.id = v_round.course_tee_id
                     and t.course_id = v_round.course_id) then
      return 0;
    end if;
    if exists (select 1 from public.hole_tees ht
               join public.holes h on h.id = ht.hole_id
               where ht.course_tee_id = v_round.course_tee_id
                 and h.loop_of is null and ht.stroke_index is not null) then
      return 0;
    end if;
    insert into public.hole_tees (hole_id, course_tee_id, stroke_index)
    select hs.hole_id, v_round.course_tee_id, hs.stroke_index
    from public.hole_scores hs
    join public.holes h on h.id = hs.hole_id
    where hs.round_id = p_round_id
      and h.course_id = v_round.course_id and h.loop_of is null
    on conflict (hole_id, course_tee_id) do update
      set stroke_index = excluded.stroke_index
      where public.hole_tees.stroke_index is null;
  end if;
  get diagnostics v_filled = row_count;
  return v_filled;
end;
$$;
revoke all on function public.fill_course_stroke_index(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. update_hole_tee: fill a missing tee near the hole, never move one.
-- ---------------------------------------------------------------------------
create or replace function public.update_hole_tee(
  p_hole_id uuid,
  p_round_id uuid,
  p_tee_lat double precision,
  p_tee_lng double precision
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_ref_lat double precision;
  v_ref_lng double precision;
  v_max_m double precision;
  v_m double precision;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  if not (p_tee_lat between -90 and 90) or not (p_tee_lng between -180 and 180) then
    raise exception 'tee coordinates out of range';
  end if;

  if not exists (
    select 1 from public.rounds r
    join public.holes h on h.id = p_hole_id and h.course_id = r.course_id
    where r.id = p_round_id
      and r.user_id = v_user_id
  ) then
    raise exception 'not authorized';
  end if;

  -- The hole's pin, else the course's point.
  select coalesce(h.pin_lat, c.lat), coalesce(h.pin_lng, c.lng),
         case when h.pin_lat is not null and h.pin_lng is not null then 1000 else 5000 end
    into v_ref_lat, v_ref_lng, v_max_m
    from public.holes h join public.courses c on c.id = h.course_id
    where h.id = p_hole_id;
  if v_ref_lat is null or v_ref_lng is null then
    raise exception 'tee too far from the hole';
  end if;
  v_m := 6371000 * sqrt(
    power(radians(p_tee_lat - v_ref_lat), 2) +
    power(radians(p_tee_lng - v_ref_lng) * cos(radians(v_ref_lat)), 2)
  );
  if v_m > v_max_m then
    raise exception 'tee too far from the hole';
  end if;

  update public.holes set
    tee_lat = p_tee_lat,
    tee_lng = p_tee_lng
  where id = p_hole_id and tee_lat is null and tee_lng is null;
end;
$$;
revoke all on function public.update_hole_tee(uuid, uuid, double precision, double precision) from public, anon;
grant execute on function public.update_hole_tee(uuid, uuid, double precision, double precision) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. course_tees
-- ---------------------------------------------------------------------------
-- Shared: pipeline tees (no created_by) and tees from the course's own
-- submitter. Any other player's tee is theirs alone.
-- A player's tee that someone else already played stays shared: it becomes
-- course data, as a service-role update would make it (prod had 3 on
-- 2026-12-18, real rated tees on pipeline courses). Runs before the guard.
update public.course_tees t set created_by = null
where t.created_by is not null
  and exists (select 1 from public.rounds r
              where r.course_tee_id = t.id and r.user_id <> t.created_by);
drop policy if exists "Anyone can read course tees" on public.course_tees;
create policy "Read shared course tees and your own"
  on public.course_tees for select
  using (
    created_by is null
    or created_by = (select auth.uid())
    or exists (select 1 from public.courses c
               where c.id = course_id and c.created_by = course_tees.created_by)
  );

create or replace function public.course_tees_player_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Service role / migrations: a curated update makes a player's tee shared.
  if auth.uid() is null then
    if tg_op = 'UPDATE' then
      new.created_by := null;
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.is_primary := false;
    if (select count(*) from public.course_tees
        where created_by = auth.uid() and created_at > now() - interval '1 day') >= 30 then
      raise exception 'too many tees added today' using errcode = 'check_violation';
    end if;
  else
    new.is_primary := old.is_primary;
    new.course_id := old.course_id;
    new.created_by := old.created_by;
  end if;

  if char_length(new.tee_color) not between 1 and 40 or new.tee_color !~ '^[^<>{}]*$'
     or (new.tee_name is not null and (char_length(new.tee_name) > 60 or new.tee_name !~ '^[^<>{}]*$'))
     or (new.par is not null and new.par not between 27 and 80)
     or (new.total_yards is not null and new.total_yards not between 500 and 9000)
     or (new.course_rating is not null and new.course_rating not between 20 and 90) then
    raise exception 'tee values out of range' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger course_tees_player_guard
  before insert or update on public.course_tees
  for each row execute function public.course_tees_player_guard();

-- ---------------------------------------------------------------------------
-- 7. Advisor clean-up
-- ---------------------------------------------------------------------------
revoke execute on function public.insert_synthetic_hole(uuid, integer, integer, uuid) from public, anon;
grant execute on function public.insert_synthetic_hole(uuid, integer, integer, uuid) to authenticated;
revoke execute on function public.update_club_order(uuid, uuid[], integer[]) from public, anon;
grant execute on function public.update_club_order(uuid, uuid[], integer[]) to authenticated;
revoke execute on function public.plan_generations_this_month() from public, anon;
grant execute on function public.plan_generations_this_month() to authenticated;
-- Trigger functions: PostgREST can't call them, but they needn't be callable.
revoke execute on function public.green_reports_flag_grid() from public, anon;
revoke execute on function public.handle_new_user() from public, anon;
revoke execute on function public.rate_limit_course_inserts() from public, anon;
revoke execute on function public.hole_score_not_below_shots() from public, anon;

alter function public.update_updated_at() set search_path = '';
