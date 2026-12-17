-- Putting insights, first step (#1873).
--
-- rounds.green_stimp: how fast the round's greens rolled, as a stimpmeter
-- reading in feet. Optional; the player enters it at round setup or in the
-- round's details ("Not sure" = null). The apps offer 7 to 14 in halves; the
-- check is wider so an imported or hand-entered reading isn't refused.
--
-- shots.start_source: how the live round marked a shot's start. 'tap' = a tap
-- on the map, 'still_avg' = the average of the still GPS fixes after a walk on
-- the green, 'gps' = one GPS fix, 'hand' = the player dragged or held the ball
-- there. Null = not recorded (older shots, past rounds, the OB replay spot).
--
-- Both columns sit on the owner's own rows: the existing rounds and shots RLS
-- policies cover them.

alter table public.rounds
  add column green_stimp numeric(3,1)
    constraint rounds_green_stimp_range check (green_stimp between 5 and 16);

comment on column public.rounds.green_stimp is
  'Green speed for the round, stimpmeter feet (#1873). Null = not entered.';

alter table public.shots
  add column start_source text
    constraint shots_start_source_check check (start_source in ('tap', 'still_avg', 'gps', 'hand'));

comment on column public.shots.start_source is
  'How the live round marked the start (#1873): tap, still_avg, gps or hand. Null = not recorded.';
