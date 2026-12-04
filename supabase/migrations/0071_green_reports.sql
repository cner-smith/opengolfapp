-- "This green looks wrong" (#1415, owner pick A 2026-11-30): a player reports a
-- green's slopes as wrong, or the green as rebuilt since the survey. One report
-- per player per green; a second report replaces the first. No admin queue
-- (owner rule): once two different players have reported a green, its height grid
-- is flagged here, so both apps show the outline only (Plain). Every report goes
-- into the owner's Monday email (#1506). hole_id is the green_maps hole.

create table public.green_reports (
  hole_id uuid not null references public.holes(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  reason text not null check (reason in ('slopes', 'rebuilt')),
  created_at timestamptz not null default now(),
  primary key (hole_id, user_id)
);

alter table public.green_reports enable row level security;

-- A player writes and reads only their own (an upsert needs the read); other
-- players' reports are service-role only.
create policy green_reports_own on public.green_reports
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Two players agree: hide the green's slope map. A grid already flagged for
-- another reason keeps that reason. Security definer: players can't write
-- green_maps themselves.
create or replace function public.green_reports_flag_grid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.green_reports where hole_id = new.hole_id) >= 2 then
    update public.green_maps
      set grid_flagged = true, grid_flag_reason = 'two players report the slopes are wrong'
      where hole_id = new.hole_id and grid_source is not null and not grid_flagged;
  end if;
  return null;
end;
$$;

create trigger green_reports_flag_grid
  after insert or update on public.green_reports
  for each row execute function public.green_reports_flag_grid();
