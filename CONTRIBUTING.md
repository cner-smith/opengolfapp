# Contributing to OGA

Thanks for showing up. OGA stays free and open because contributors make
it better — drills, course data, bug fixes, design polish all welcome.

## Where to start

**You don't write code:**

- [Report something broken](https://github.com/cner-smith/opengolfapp/issues/new?template=bug.yml).
- [Ask for a course, or tell us what's wrong with one](https://github.com/cner-smith/opengolfapp/issues/new?template=course.yml).
- Map your home course on [OpenStreetMap](https://www.openstreetmap.org):
  holes (`golf=hole`), greens, tees and bunkers. Our hole maps come from
  there. A change you make shows up in OGA after our next import, not
  straight away.

**You write code:**

- Pick a ticket labelled
  [good first issue](https://github.com/cner-smith/opengolfapp/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
  or [help wanted](https://github.com/cner-smith/opengolfapp/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22),
  and comment on it before you start so two people don't do the same work.
- For anything else, ask on the ticket first. Most screens are being
  redesigned, so visual changes to them are likely to be thrown away.
- `@oga/core` is the easiest way in: it's plain TypeScript with tests, and
  needs no database, map token or phone.

Found a security problem? Email support@oga.golf instead of opening a
public ticket.

## Dev environment

Setup steps live in the [README](./README.md#self-hosting): install
dependencies, link a Supabase project, apply migrations, set env vars.
Confirm a clean baseline before touching code:

```bash
pnpm typecheck       # 3 workspace packages (core, supabase, web) must be clean
pnpm test            # Vitest, in @oga/core, @oga/supabase and web
pnpm --filter web build
cd apps/mobile && npm run typecheck
```

CI runs the same four commands, plus a vendor drift check
(`node scripts/check-shared-vendor.mjs`) and a check that no source file
is over 1,000 lines. A PR with a red CI gate will not be
reviewed until it's green.

### Live-round flows (Android emulator)

Changes to the live round are checked with [Maestro](https://maestro.dev)
flows in `apps/mobile/.maestro/android/`. They drive the real app on an
Android emulator and move its GPS between steps. Each flow starts from Home
and deletes the round it creates.

You need an emulator running a development build of the app, Metro on port
8081 (`cd apps/mobile && npx expo start --dev-client`), Maestro, and a test
account on a development Supabase project: an env file with `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `E2E_EMAIL`, `E2E_PASSWORD` and the `SEED_*`
variables (default `apps/web/.env.test.local`; from a git worktree, point
`E2E_ENV_FILE` at it). The flows play Whistling Straits, so that project needs
the course and its mapped holes. The runner reseeds the test account before
every run and refuses the production project:

```bash
apps/mobile/.maestro/android/run.sh                       # every flow
apps/mobile/.maestro/android/run.sh path/to/flow.yaml     # one flow
```

A flow for a bug should fail on the code before the fix. Reusable steps go in
`subflows/`. Move GPS with `subflows/gps.yaml`, which sets the emulator's own
location through a small local bridge the runner starts. Don't use Maestro's
`setLocation` or `travel`: the emulator keeps re-sending its own last position
alongside Maestro's, and the app blends the two.

## Workflow

### Branching

```bash
git checkout dev
git pull origin dev
git checkout -b feature/your-feature   # or fix/, chore/
```

- Branch from `dev`, never from `main`.
- Name branches: `feature/<thing>`, `fix/<bug>`, `chore/<task>`.
- Never push directly to `main` or `dev` — both have required-status-check
  branch protection that rejects direct pushes.

### Rebasing before PR

Rebase against `origin/dev` before opening or updating a PR. Don't merge
`dev` into your branch.

```bash
git fetch origin
git rebase origin/dev
git push --force-with-lease origin <your-branch>
```

### Opening a PR

1. Push your branch.
2. Open a PR against `dev` (not `main`).
3. CI must be green before review.
4. Title in imperative present tense ("Add lie-slope filter to patterns").
5. **One concern per PR.** UI restyle, bug fix, and new feature do not
   belong in the same PR.
6. **Own every line.** You must understand, and be able to explain and
   maintain, every line you submit, however it was written. PRs that read
   as unreviewed AI output will be closed. How the project itself uses AI
   is in [AI-DECLARATION.md](AI-DECLARATION.md).

Maintainers periodically merge `dev → main` via PR to cut a release;
contributors don't open PRs against `main`.

## Project conventions

These rules apply across the codebase. Read them before opening a PR
that adds new code.

### Default to no, ship the minimum

Default to no. Ship the minimum that satisfies the requirement, then
stop. PRs that add scope beyond their stated concern will be asked to
split.

- No tests for getters, trivial logic, or framework behavior. Tests
  exist to catch real bugs.
- No docstrings unless the *why* is non-obvious from the name and
  types alone.
- No config vars, options, or parameters added "for hypothetical
  future use" — add them when there's a real caller.

### Function design

- **Honest core, thin shell.** Logic lives in functions whose every
  read and write is in the signature: arguments in, return value out.
  State writes, Supabase and other IO, GPS, timers and logging stay in
  a thin shell (the component, hook or screen) that calls them.
- **Ask only for what you need.** A signature takes the fields it
  reads, not the whole object they came from.
- **One level of abstraction per function.** A long function becomes
  an outline of named steps.
- **Extract at one.** A block can become its own named function the
  first time it's written, for its name, local reasoning or a test,
  not only for reuse. Only extract honest pieces: don't cut code that
  reads or writes hidden state into fragments that just move those
  ties somewhere else.

A new *file* still needs a reason: three or more callers, or the
1,000-line cap. Single-caller components stay co-located in the
parent file. If a file becomes a merge-conflict pain point, raise it as
a separate refactor issue rather than splitting under a feature PR.

No hand-written source file (logic or UI) goes over 1,000 lines; one
that gets there should be split. Seed data (`supabase/seed.sql`),
generated files (`packages/supabase/src/types.ts`, lockfiles) and
assets are out of scope.

### Pure logic lives in `@oga/core`

All shared business math, stats engines, SG calculation, units
conversions, format helpers, post-round inference, and shared domain
types live in `packages/core/src/`. Web and mobile apps wire UI; they
do not own logic. Don't add helpers to `apps/web/src/lib` or
`apps/mobile/lib` that other surfaces would want to reuse — lift them
to `@oga/core`.

Any new export added to `@oga/core` must have a corresponding test.
Run `pnpm test` before opening any PR that touches `@oga/core`.

### Mobile dependency pinning

`apps/mobile` is decoupled from the pnpm workspace and uses npm with
`--legacy-peer-deps`. Mobile dependencies prefer **exact pins** over
caret/tilde ranges — EAS does fresh installs and any range bump risks
runtime version mismatches.

Notable pins:

- `nativewind` is **not installed**. It was removed in the Expo SDK 54
  upgrade along with its `react-native-css-interop` transitive. Style
  mobile with plain React Native `StyleSheet`; don't reach for
  `className` on RN elements, and don't re-add the package.
- `react-native-worklets` **is required** — Reanimated 4 depends on it.
  (This reverses an earlier rule from the SDK 53 era, when it was absent.)
  The separate `react-native-worklets-core` package is a different thing
  and remains unused — don't add that one.
- Mobile deps prefer exact pins over caret/tilde ranges: EAS does fresh
  installs, and any range bump risks runtime version drift.

If a mobile dep change is necessary, open a `chore/` PR for *just*
that change so the upgrade can be reverted independently if it
regresses.

### Database migrations

Numbered sequentially: `000X_descriptive_snake_case.sql`. The next
migration goes in the next free number. No date prefixes, no skipped
numbers. RLS policies must be defined for every user-owned table.

### Versioning — two streams, on purpose

There are two version numbers and they are allowed to differ.

**The repo stream** is the git tag (`v1.5.0`), managed by release-please
from conventional commits on every merge to `main`. It drives the
changelog and the continuously deployed web app, and it also sets the
`version` field in each `package.json` automatically — those packages are
all private, so the field is informational.

**The mobile store stream** is `version` in `apps/mobile/app.config.ts`.
It moves only when a new native build is submitted to the App Store and
Play, so it normally sits behind the tag.

Do not "tidy" the mobile version to match the tag. It is load-bearing:
the OTA `runtimeVersion` policy is `appVersion`, so the runtime version
*is* that string, and an update only reaches binaries whose runtime
version matches it exactly. Editing it without shipping a new native
build cuts OTA delivery to every install already out there, until a
replacement binary is submitted *and* approved.

The two reconverge on their own: when you do ship a native build, set
`version` to the then-current tag.

## Reporting bugs

Open a [GitHub issue](https://github.com/cner-smith/opengolfapp/issues).
Include:

- What you did, what you expected, what actually happened.
- Browser / OS / device + version (web), or Expo SDK + Android version
  (mobile).
- Console output or stack trace.
- Screenshot for any UI bug.

Reproducible steps beat lengthy descriptions every time.

## Suggesting features

Also a GitHub issue, with the `feature` label. Tell us:

- What problem you're trying to solve.
- Why the existing screens don't already cover it.
- One concrete acceptance criterion ("I can do X and see Y").

If a feature breaks one of the project's design pillars — free forever,
lie-slope-aware tracking, aim point is always explicit user input,
plans are calibrated to skill level — say why up front. That's the
highest bar.

## Adding drills (highest-leverage contribution)

The practice planner picks drills from `public.drills` in Supabase.
Adding good drills directly improves every plan generated.

Columns you provide (`id` is auto-generated — don't set it; `created_at`
is also automatic):

```sql
drills (
  name          text,        -- "9-shot grid"
  description   text,        -- one-line summary
  duration_min  int,         -- realistic minutes
  category      text,        -- off_tee | approach | around_green | putting
  drill_type    text,        -- the practice MODE (see below):
                             --   warmup | blocked | random
                             --   | skill_game | pressure_game | on_course
  facility      text[],      -- any of: range, short_game, putting, sim
                             --   ('{}' = no specific facility; there is NO 'anywhere')
  skill_levels  text[],      -- any of: beginner, casual, developing, competitive
  goals         text[],      -- score brackets: break_100, break_90,
                             --   break_80, break_70s, scratch
  targets       text[],      -- skill tags: short_putts, distance_control, lag,
                             --   contact, dispersion, tempo, trajectory,
                             --   chip_contact, bunker, green_reading,
                             --   start_line, course_management
  instructions  text,        -- structured, sourced (see below)
  source        text,        -- where the drill comes from (book, coach, site)
  source_url    text,        -- link to the source, if any
  contributor   text,        -- your name / handle
  verified      boolean      -- MUST be true (see warning below)
)
```

**`drill_type` is the practice mode** the corpus is organized around
(migration `0033`): `warmup`, `blocked` (groove one motion),
`random` (interleaved), `skill_game`, `pressure_game`, `on_course`.

> ⚠️ **`source` + `verified` are required.** Migration `0039` deletes
> any drill where `source IS NULL AND verified = false`. A contributed
> drill MUST set a real `source` and `verified = true`, or it gets
> pruned on the next reset.

Drill checklist before submitting:

- [ ] **Category is honest.** Putting drills go in `putting`; chip-and-runs
      go in `around_green` even if you hit them with an iron.
- [ ] **Drill type matches the mode.** A groove-one-motion rep is `blocked`;
      a randomized station rotation is `random`; a scored challenge is a
      `skill_game` or `pressure_game`.
- [ ] **Duration is realistic.** A drill that needs 200 balls is 30+
      minutes, not 15.
- [ ] **Facility is the actual access required.** Don't list `range`
      if it can be done at home; use an empty array `{}` when no
      specific facility is needed.
- [ ] **Skill levels are appropriate.** A 9-shot shape grid is
      `developing`/`competitive` — a beginner won't get value.
- [ ] **`source` is set and `verified = true`** — otherwise migration
      `0039` prunes the row.
- [ ] **Instructions are structured and sourced.** Match the existing
      corpus: multi-section guidance (e.g. Why it works / Who it helps /
      Setup / How / Time & frequency / Success metric / Common mistakes)
      with a cited source — typically a few hundred words, not a single
      sentence.

To add: drop new rows into `supabase/seed.sql` following the existing
pattern, run `npx supabase@2 db reset` locally (CLI 3.0 rejects this repo's
`supabase/config.toml`) to verify, then PR. Title
format: `seed: add <drill-name>`.

## Course data

OGA's courses come from a crawler over OpenStreetMap (outlines + hole
geometry) and OpenGolfAPI (course metadata), with per-tee course rating
+ slope backfilled separately from GolfCourseAPI; see
[`scripts/crawl-courses.ts`](./scripts/crawl-courses.ts).
For local development, the fastest way to get realistic course data is
a single state:

```bash
SUPABASE_URL=<your-url> \
SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key> \
  pnpm crawl:courses --source osm-first --states OK
```

Re-run with `--status` to see progress, or pass new state codes — the
crawler is resumable via the `crawl_state` table.

Bug reports for missing or wrong course data are welcome. Include the
course name, expected city/state, and what's wrong.

## Green data

Green slope maps come from public lidar surveys. They're live in the United
States and parts of Australia. To bring them to another country we need an open
survey and a licence that allows slope maps made from it to be shown in a free
app. [oga.golf/greens](https://oga.golf/greens) lists what's live, what's been
found and where help is wanted. Know a source? Open a
[green data issue](https://github.com/cner-smith/opengolfapp/issues/new?template=green-data.yml).
No code needed: mapping greens (`golf=green`) and holes (`golf=hole`) in
OpenStreetMap helps too.

## Code style

- TypeScript strict everywhere. Don't add `any` to silence an error —
  fix the type.
- Prettier handles formatting (`pnpm format`). Don't argue with it.
- ESLint catches the rest (`pnpm lint`). No `// eslint-disable-next-line`
  without a comment explaining why.
- Comments only when the *why* is non-obvious from the name and types
  alone. Don't narrate what the code does.
- No emojis in source code or commit messages unless we're laying down
  user-facing copy.

## License

By contributing you agree that your contributions are licensed under
the [MIT License](./LICENSE).
