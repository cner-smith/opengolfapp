-- Putting insights, first step (#1873).
--
-- rounds.green_stimp: the course stimp, the stimpmeter reading in feet the
-- course posts for the day. Optional; typed at round setup or in the round's
-- details. Null = not entered (the apps prefill 10 and store nothing until the
-- player changes it).
--
-- hole_scores.green_stimp: "This green", that hole's green's own stimp, typed
-- in the hole and putt editors. It wins over the course stimp. Null = not
-- entered. shots.green_speed (slow / medium / fast) stays for older putts.
--
-- shots.start_source: how the live round marked a shot's start. 'tap' = a tap
-- on the map, 'still_avg' = the average of the still GPS fixes after a walk on
-- the green, 'gps' = one GPS fix, 'hand' = the player dragged or held the ball
-- there. Null = not recorded (older shots, past rounds, the OB replay spot).
--
-- All three columns sit on the owner's own rows: the existing rounds,
-- hole_scores and shots RLS policies cover them.

alter table public.rounds
  add column green_stimp numeric(3,1)
    constraint rounds_green_stimp_range check (green_stimp between 5 and 16);

comment on column public.rounds.green_stimp is
  'Course stimp for the round, stimpmeter feet (#1873). Null = not entered.';

alter table public.hole_scores
  add column green_stimp numeric(3,1)
    constraint hole_scores_green_stimp_range check (green_stimp between 5 and 16);

comment on column public.hole_scores.green_stimp is
  'This green: the hole''s green stimp, stimpmeter feet (#1873). Wins over rounds.green_stimp. Null = not entered.';

alter table public.shots
  add column start_source text
    constraint shots_start_source_check check (start_source in ('tap', 'still_avg', 'gps', 'hand'));

comment on column public.shots.start_source is
  'How the live round marked the start (#1873): tap, still_avg, gps or hand. Null = not recorded.';
