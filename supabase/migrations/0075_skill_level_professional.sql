-- A Professional player type (#1824): the onboarding skill pick stopped at
-- "Competitive amateur". profiles.skill_level gains 'professional'.
--
-- drills.skill_levels is left alone: no drill is tagged 'professional'. Until
-- pro-specific drills exist, a professional practises on the competitive ones;
-- the apps and generate-practice-plan map the level before they filter
-- (practiceSkillLevel in @oga/core).
alter table public.profiles drop constraint if exists profiles_skill_level_check;
alter table public.profiles add constraint profiles_skill_level_check
  check (skill_level in ('beginner', 'casual', 'developing', 'competitive', 'professional'));
