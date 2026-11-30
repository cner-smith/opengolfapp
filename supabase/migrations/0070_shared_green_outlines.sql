-- Sharing players' green outlines (#1505, owner 2026-11-30). A server job
-- (supabase/functions/share-green-outlines, hourly cron) reads every player's
-- drawing in player_green_outlines (0069) and writes one shared outline per green
-- here: the drawing other players matched, or a lone one that passed the solo
-- checks (core green/share.ts). The apps show the player's own outline first,
-- then this, then green_maps'. hole_id is the green_maps hole.

create table public.shared_green_outlines (
  hole_id uuid primary key references public.holes(id) on delete cascade,
  -- Encoded polyline, as green_maps.outline.
  outline text not null check (length(outline) between 6 and 8000),
  -- How many players' drawings agree on it (1 = a lone drawing that passed the checks).
  players smallint not null check (players >= 1),
  updated_at timestamptz not null default now()
);

alter table public.shared_green_outlines enable row level security;

-- Public read like green_maps; no write policy, so only the service-role job writes.
create policy shared_green_outlines_read on public.shared_green_outlines for select using (true);
