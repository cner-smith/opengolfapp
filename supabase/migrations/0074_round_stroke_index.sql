-- #1821: a player copies each hole's handicap (stroke index) from the card.
--   * Per round: hole_scores.stroke_index, null = the course's value. Same
--     split as hole_scores.par (0040). The owner FOR ALL policy from 0001
--     covers it, so no policy work is needed.
--   * The course: fill_course_stroke_index() copies a round's whole,
--     duplicate-free card into an EMPTY course (or the played tee's
--     hole_tees), never over a value. Shared data (#677): see #1821.
--   * Placeholders: app-created and synthetic holes got stroke_index =
--     hole number (#546), a fake value that reads as real to the net
--     double bogey cap. A course whose every set SI equals its hole number
--     is cleared to null, and insert_synthetic_hole now writes null.

alter table public.hole_scores
  add column stroke_index smallint check (stroke_index between 1 and 18);

-- Placeholder cleanup. A printed card never ranks its holes in hole order.
-- A course counts when every hole that has a stroke index has its own number
-- (bool_and skips nulls), so a course whose placeholder holes sit beside
-- blank ones (synthetic holes added to a partly mapped course) is cleared
-- too; otherwise it could never take a whole card.
update public.holes h set stroke_index = null
where h.loop_of is not null
   or h.course_id in (
     select course_id from public.holes
     where loop_of is null
     group by course_id
     having bool_and(stroke_index = number) and count(stroke_index) > 0
   );

-- insert_synthetic_hole: body as 0066, with stroke_index null in both inserts.
create or replace function public.insert_synthetic_hole(
  p_course_id uuid,
  p_number integer,
  p_par integer,
  p_round_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hole_id uuid;
  v_user_id uuid := auth.uid();
  v_front public.holes%rowtype;
begin
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  -- Caller must own the round they're materializing the hole for.
  if not exists (
    select 1 from public.rounds r
    where r.id = p_round_id
      and r.user_id = v_user_id
      and r.course_id = p_course_id
  ) then
    raise exception 'not authorized';
  end if;

  if p_par < 3 or p_par > 6 then
    raise exception 'par must be between 3 and 6';
  end if;
  if p_number < 1 or p_number > 18 then
    raise exception 'number must be between 1 and 18';
  end if;

  -- The second time round a 9-hole course: replay the front-nine hole.
  if p_number > 9 and exists (
    select 1 from public.courses c where c.id = p_course_id and c.hole_count = 9 and not c.needs_remap
  ) then
    select * into v_front from public.holes
    where course_id = p_course_id and number = p_number - 9 and loop_of is null;
  end if;

  if v_front.id is not null then
    insert into public.holes (course_id, number, par, stroke_index, yards, tee_lat, tee_lng, pin_lat, pin_lng, par_source, loop_of)
    values (p_course_id, p_number, v_front.par, null, v_front.yards, v_front.tee_lat, v_front.tee_lng,
            v_front.pin_lat, v_front.pin_lng, v_front.par_source, v_front.id)
    on conflict (course_id, number) do nothing
    returning id into v_hole_id;
  else
    insert into public.holes (course_id, number, par, stroke_index)
    values (p_course_id, p_number, p_par, null)
    on conflict (course_id, number) do nothing
    returning id into v_hole_id;
  end if;

  -- ON CONFLICT DO NOTHING returns NULL on conflict — fetch the existing row.
  if v_hole_id is null then
    select id into v_hole_id
    from public.holes
    where course_id = p_course_id
      and number = p_number;
  end if;

  return v_hole_id;
end;
$$;

create or replace function public.fill_course_stroke_index(p_round_id uuid)
returns integer           -- rows filled (0 = nothing to do)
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
  v_filled int := 0;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;

  -- The caller's own round (same ownership shape as update_hole_tee).
  select * into v_round from public.rounds
  where id = p_round_id and user_id = v_user;
  if not found then
    raise exception 'not authorized';
  end if;
  -- Only a finished round: the player has seen the card they entered.
  if v_round.completed_at is null then
    return 0;
  end if;

  -- Only a whole, duplicate-free card goes to the course: every one of the
  -- course's own holes (not the 9-hole loop repeats, 0066) has a value and
  -- no value repeats. Partial or duplicated entries stay in the round.
  select count(*) into v_holes from public.holes
  where course_id = v_round.course_id and loop_of is null;
  select count(hs.stroke_index), count(distinct hs.stroke_index)
    into v_entered, v_distinct
  from public.hole_scores hs
  join public.holes h on h.id = hs.hole_id
  where hs.round_id = p_round_id
    and h.course_id = v_round.course_id
    and h.loop_of is null;
  if v_holes = 0 or v_entered <> v_holes or v_distinct <> v_holes then
    return 0;
  end if;

  -- Where the card belongs: the base holes row (= the primary tee, 0051)
  -- for a tee-less or primary-tee round, else the played tee's hole_tees.
  v_base := v_round.course_tee_id is null or exists (
    select 1 from public.course_tees t
    where t.id = v_round.course_tee_id
      and t.course_id = v_round.course_id
      and t.is_primary
  );

  if v_base then
    -- Never overwrite, and never mix: the course must have no SI at all.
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

revoke all on function public.fill_course_stroke_index(uuid) from public;
grant execute on function public.fill_course_stroke_index(uuid) to authenticated;
