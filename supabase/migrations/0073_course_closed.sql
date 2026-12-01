-- Closed golf courses still in OSM (#1508).
--
-- closed_reason: why the course may be closed, e.g. 'osm: disused:leisure=golf_course' or
-- 'photo 2025-08: 16 of 18 greens look like rough'. Set = both apps' course search shows a
-- "May be closed" line under it and lists it last. Nothing is hidden by RLS, so past rounds
-- keep their course.
--
-- closed_hides_greens: the strict photo tier only (owner pick 2026-12-01). Set = no green
-- outline and no heat map for the course's holes: the apps' green_maps read joins through
-- holes to courses and drops these rows, the 2.0 loader writes none, and the crawler's
-- writeGreenMaps (and an OSM re-import) skip the course. A broad photo hit or an OSM tag
-- alone only labels, so the two answers need two columns: one nullable text can't say
-- "label, but keep the greens".
--
-- Both are written by the offline pipeline with the service role. courses has no UPDATE
-- policy (0053), so clients can't change them today; the trigger below also stops a client
-- INSERT from setting them, and keeps holding if an UPDATE policy is ever added (0045's
-- reasoning for the facility columns).

alter table public.courses
  add column closed_reason text,
  add column closed_hides_greens boolean not null default false,
  add constraint courses_closed_reason_not_blank
    check (closed_reason is null or btrim(closed_reason) <> ''),
  add constraint courses_closed_hides_greens_has_reason
    check (not closed_hides_greens or closed_reason is not null);

comment on column public.courses.closed_reason is
  'Why the course may be closed (#1508). Set = search shows "May be closed" and lists it last. Service role only.';
comment on column public.courses.closed_hides_greens is
  'Strict closed tier (#1508): the apps show no green outline or heat map for the course. Needs closed_reason. Service role only.';

create or replace function public.guard_courses_closed_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.role() = 'service_role' or auth.role() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.closed_reason is not null or new.closed_hides_greens then
      raise exception 'closed_reason/closed_hides_greens are set by the data pipeline only'
        using errcode = '42501';
    end if;
  elsif new.closed_reason is distinct from old.closed_reason
     or new.closed_hides_greens is distinct from old.closed_hides_greens then
    raise exception 'closed_reason/closed_hides_greens are set by the data pipeline only'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger guard_courses_closed_columns
  before insert or update on public.courses
  for each row execute function public.guard_courses_closed_columns();
