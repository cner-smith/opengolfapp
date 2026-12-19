-- Duplicate courses: soft merge (owner pick 2026-12-19, prod dedupe plan 2026-12-18).
--
-- merged_into: set = this row is a duplicate of that course. The apps' course
-- search, near-you list and facility units leave it out; opening it by id still
-- works (old links), and the apps follow merged_into to the keeper where they
-- look a course up by id or external_id. The row stays as a tombstone so the
-- crawler, which upserts on external_id, finds it and leaves it alone instead of
-- inserting the duplicate again (a deleted OSM row came back on the next crawl).
--
-- Written only by scripts/dedupe-courses.ts with the service role, through
-- merge_duplicate_courses() below. courses has no UPDATE policy (0053); the
-- trigger also stops a client INSERT from setting it (0073's reasoning).

alter table public.courses
  add column merged_into uuid references public.courses(id),
  add constraint courses_merged_into_not_self check (merged_into is distinct from id);

create index courses_merged_into_idx on public.courses (merged_into) where merged_into is not null;

comment on column public.courses.merged_into is
  'Duplicate of this course (soft merge). Hidden from search; the crawler skips it. Service role only.';

create or replace function public.guard_courses_merged_into()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.role() = 'service_role' or auth.role() is null then
    return new;
  end if;
  if (tg_op = 'INSERT' and new.merged_into is not null)
     or (tg_op = 'UPDATE' and new.merged_into is distinct from old.merged_into) then
    raise exception 'merged_into is set by the data pipeline only' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger guard_courses_merged_into
  before insert or update on public.courses
  for each row execute function public.guard_courses_merged_into();

-- search_courses: body as 0063, merged rows left out.
create or replace function public.search_courses(
  search_query text,
  result_limit int default 10,
  user_lat double precision default null,
  user_lng double precision default null
)
returns setof public.courses
language sql
stable
security invoker
set search_path = public
as $$
  select c.*
  from public.courses c
  where c.merged_into is null
    and (c.name % search_query
         or c.name ilike
              '%' || replace(replace(replace(search_query, '\', '\\'), '%', '\%'), '_', '\_') || '%')
  order by
    similarity(c.name, search_query)
      + coalesce(
          0.4 * exp(
            -6371 * 2 * asin(least(1, sqrt(
              sin(radians(c.lat - user_lat) / 2) ^ 2
              + cos(radians(user_lat)) * cos(radians(c.lat))
                * sin(radians(c.lng - user_lng) / 2) ^ 2
            ))) / 40
          ),
          0
        ) desc,
    c.name asc
  limit result_limit;
$$;

-- Fold duplicate courses into a keeper, in one transaction (one call = one
-- statement). The plan comes from @oga/core planCourseMerge via
-- scripts/dedupe-courses.ts, which backs up every touched row first:
--   {keeper, losers[], move_holes[], remap_holes[{from,to,green_map}],
--    move_tees[{id,clear_primary}], remap_tees[{from,to}]}
-- Every step checks the rows are where the plan expects them; a stale plan
-- raises and nothing is written.
create or replace function public.merge_duplicate_courses(p_plan jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_keeper uuid := (p_plan->>'keeper')::uuid;
  v_losers uuid[] := array(select jsonb_array_elements_text(p_plan->'losers')::uuid);
  v_move uuid[] := array(select jsonb_array_elements_text(coalesce(p_plan->'move_holes', '[]'))::uuid);
  v_n int;
  v_scores int := 0;
  v_greens int := 0;
  v_rounds int;
  r record;
begin
  if v_keeper is null or cardinality(v_losers) = 0 or v_keeper = any(v_losers) then
    raise exception 'merge plan needs a keeper and losers, keeper not among them';
  end if;
  perform 1 from courses where id = v_keeper or id = any(v_losers) for update;
  select count(*) into v_n from courses
   where (id = v_keeper or id = any(v_losers)) and merged_into is null;
  if v_n <> cardinality(v_losers) + 1 then
    raise exception 'keeper or a loser is missing or already merged';
  end if;

  -- (a) Loser holes the keeper lacks, by number. green_maps etc. ride along.
  update holes set course_id = v_keeper where id = any(v_move) and course_id = any(v_losers);
  get diagnostics v_n = row_count;
  if v_n <> cardinality(v_move) then
    raise exception 'move_holes: % of % holes on the losers', v_n, cardinality(v_move);
  end if;

  -- (b)(d)(e) Loser holes the keeper has: scores, outlines, reports and hole tees
  -- go to the keeper's hole of that number, then the loser hole goes.
  for r in select (e->>'from')::uuid as f, (e->>'to')::uuid as t, coalesce((e->>'green_map')::boolean, false) as gm
             from jsonb_array_elements(coalesce(p_plan->'remap_holes', '[]')) e loop
    perform 1 from holes where id = r.f and course_id = any(v_losers);
    if not found then raise exception 'remap: hole % is not on a loser', r.f; end if;
    perform 1 from holes where id = r.t and course_id = v_keeper;
    if not found then raise exception 'remap: hole % is not on the keeper', r.t; end if;
    update hole_scores set hole_id = r.t where hole_id = r.f;
    get diagnostics v_n = row_count;
    v_scores := v_scores + v_n;
    if r.gm and not exists (select 1 from green_maps where hole_id = r.t) then
      update green_maps set hole_id = r.t where hole_id = r.f;
      get diagnostics v_n = row_count;
      v_greens := v_greens + v_n;
    end if;
    update player_green_outlines p set hole_id = r.t where p.hole_id = r.f
       and not exists (select 1 from player_green_outlines q where q.hole_id = r.t and q.user_id = p.user_id);
    update green_reports p set hole_id = r.t where p.hole_id = r.f
       and not exists (select 1 from green_reports q where q.hole_id = r.t and q.user_id = p.user_id);
    if not exists (select 1 from shared_green_outlines where hole_id = r.t) then
      update shared_green_outlines set hole_id = r.t where hole_id = r.f;
    end if;
    update hole_tees p set hole_id = r.t where p.hole_id = r.f
       and not exists (select 1 from hole_tees q where q.hole_id = r.t and q.course_tee_id = p.course_tee_id);
    update holes set loop_of = r.t where loop_of = r.f;
    -- The keeper's hole takes the loser's tee, pin or yardage where it has none
    -- (a player's hand-made copy beside the OSM row). Par and stroke index stay.
    update holes k set tee_lat = l.tee_lat, tee_lng = l.tee_lng from holes l
     where k.id = r.t and l.id = r.f and k.tee_lat is null and l.tee_lat is not null;
    update holes k set pin_lat = l.pin_lat, pin_lng = l.pin_lng from holes l
     where k.id = r.t and l.id = r.f and k.pin_lat is null and l.pin_lat is not null;
    update holes k set yards = l.yards from holes l
     where k.id = r.t and l.id = r.f and k.yards is null and l.yards is not null;
    delete from holes h where h.id = r.f and not exists (select 1 from hole_scores s where s.hole_id = h.id);
    get diagnostics v_n = row_count;
    if v_n <> 1 then raise exception 'remap: hole % still has scores', r.f; end if;
  end loop;

  if exists (select 1 from holes where course_id = any(v_losers)) then
    raise exception 'a loser still has holes the plan did not cover';
  end if;

  -- (c) Tees: a colour the keeper lacks moves; a colour it has maps onto its tee.
  update course_tees t set course_id = v_keeper,
         is_primary = t.is_primary and not coalesce((e->>'clear_primary')::boolean, false)
    from jsonb_array_elements(coalesce(p_plan->'move_tees', '[]')) e
   where t.id = (e->>'id')::uuid and t.course_id = any(v_losers);
  for r in select (e->>'from')::uuid as f, (e->>'to')::uuid as t
             from jsonb_array_elements(coalesce(p_plan->'remap_tees', '[]')) e loop
    perform 1 from course_tees where id = r.t and course_id = v_keeper;
    if not found then raise exception 'remap tee: % is not on the keeper', r.t; end if;
    update rounds set course_tee_id = r.t where course_tee_id = r.f;
    update hole_tees p set course_tee_id = r.t where p.course_tee_id = r.f
       and not exists (select 1 from hole_tees q where q.hole_id = p.hole_id and q.course_tee_id = r.t);
    delete from course_tees where id = r.f and course_id = any(v_losers);
  end loop;
  if exists (select 1 from course_tees where course_id = any(v_losers)) then
    raise exception 'a loser still has tees the plan did not cover';
  end if;

  -- (b) The losers' rounds.
  update rounds set course_id = v_keeper where course_id = any(v_losers);
  get diagnostics v_rounds = row_count;

  -- (f) Tombstones; anything already merged into a loser now points at the keeper.
  update courses set merged_into = v_keeper where id = any(v_losers) or merged_into = any(v_losers);

  -- (g) Summary columns, derived as 0043 (repeat holes of a 9-hole loop excluded).
  update courses c set hole_count = s.cnt, total_par = s.par_sum,
         total_yards = case when s.yards_missing = 0 then s.yards_sum end
    from (select count(*)::int cnt, sum(par)::int par_sum, sum(yards)::int yards_sum,
                 count(*) filter (where yards is null) yards_missing
            from holes where course_id = v_keeper and loop_of is null) s
   where c.id = v_keeper and s.cnt > 0;

  return jsonb_build_object('holes_moved', cardinality(v_move), 'scores_remapped', v_scores,
                            'greens_moved', v_greens, 'rounds_moved', v_rounds);
end;
$$;

revoke execute on function public.merge_duplicate_courses(jsonb) from public, anon, authenticated;
grant  execute on function public.merge_duplicate_courses(jsonb) to service_role;
