# Tetris Easter Egg — implementation plan

Spec: `docs/tetris-easter-egg.md` (authoritative). This plan is the execution
brief for a fresh session that only supervises subagents.

## Repo context (verified)

- Angular standalone components, hash routing (`withHashLocation()`), zone-based
  change detection (`provideZoneChangeDetection`).
- Hidden-game convention: `src/app/cv-green/hidden/sudoku/` (lazy route in
  `src/app/app.routes.ts`, invisible reveal).
- Existing lazy routes: `''`, `cv-green`, `cv-blue`, `links`, `sudoku`,
  `visitors`, `**`. New `tetris` route goes **after `links`, before `sudoku`**.
- Persistence helpers: `src/app/shared/storage.ts` exports
  `readStoredNumber(key)` / `writeStoredNumber(key, value)` (never throw).
- `cv.component.ts` has no lifecycle hooks yet; it has `openSudoku()` →
  `router.navigate(['/sudoku'])` as the reveal pattern.
- Known bug to fix: `.sudoku { top: 800; }` in `src/app/cv-green/cv.component.css`
  (~line 95) → `top: 800px;`.
- Tooling: `npm run lint` (eslint), `npm run format:check` (prettier),
  `npm test` (ng test / vitest), `npx ng build --configuration production`.
  Pure-module + spec pattern exists (`dashboard/analytics.ts` +
  `analytics.spec.ts`).
- Learning on file: cross-season chart aligns by month/day (unrelated to this
  task).

## Orchestration shape

Sequential workflow, 4 stages, all `agent: "worker"`, cwd
`C:/gh/dimi7rof.github.io`. No worktrees (single repo, stages are sequential
so no writer conflicts). Each child starts cold — briefs below are
self-contained; every child must read `docs/tetris-easter-egg.md` itself.

### Stage 1 — `engine`: Build tetris engine

Implement Phase 1 of the hidden Tetris easter egg (cwd
`C:/gh/dimi7rof.github.io`). Read `docs/tetris-easter-egg.md` in full — it is
the authoritative spec. Create `src/app/cv-green/hidden/tetris/tetris.engine.ts`
and `tetris.engine.spec.ts` exactly per the doc's "Engine surface" and "Rules to
implement" sections:

- Pure TypeScript (no DOM, no Angular); immutable state (every function returns
  a new state).
- 10×24 board with 4 hidden spawn rows; pieces spawn at top of buffer, never
  visible on spawn.
- 7-bag randomizer via `resolved()`.
- SRS rotation with full wall-kick tables for JLSTZ and I (O does not rotate).
  Table-driven data, not hand-rolled offsets.
- Gravity: `msPerRow = 1000 * 0.8 ** (level - 1)`, clamped ~50 ms.
- Lock delay: 500 ms after landing, resets on successful move/rotate, max 15
  resets; hard drop locks instantly.
- Line clear: 100/300/500/800 × level; 10 lines per level; `pendingClear` rows.
- Hold: swap once per drop; `canHold` resets on lock.
- Game over when spawn position blocked.

Write unit tests per the Phase 1 checklist: bag fairness, 4-line clear scoring,
wall kicks against both walls and floor, lock-delay reset cap, hold once per
piece, game-over on blocked spawn, plus immutability of returned states. Match
the repo's test conventions: inspect `src/app/dashboard/analytics.spec.ts` and
the vitest setup (angular.json / vitest config), then run the spec suite so it
passes (e.g. `npx vitest run src/app/cv-green/hidden/tetris` or `npm test`).
`prettier --write` your files.

Edit boundary: only files under `src/app/cv-green/hidden/tetris/`.
Success: all engine tests pass, no lint errors.

### Stage 2 — `component`: Build tetris component

Implement Phases 2, 3 and component-side Phase 5 (cwd
`C:/gh/dimi7rof.github.io`). Read `docs/tetris-easter-egg.md` in full;
`src/app/cv-green/hidden/tetris/tetris.engine.ts` already exists — read it and
use its exact API. Create `tetris.component.ts`, `tetris.component.html`,
`tetris.component.css` in that folder per the doc's Rendering, Loop/zones/timing,
Input, Component state/persistence, Styling, and Edge cases/accessibility
sections.

Key requirements:

- Standalone component; one `<canvas>` sized in CSS pixels, scaled by
  `devicePixelRatio`; cell size `min(viewport / 12, 32px)`, board centered.
- rAF loop inside `zone.runOutsideAngular` with fixed-timestep accumulator
  (step 1000/60, max 5 steps/frame); no `setInterval` for gravity; cancel rAF
  and listeners in `ngOnDestroy`/`DestroyRef.onDestroy`.
- Signals for `score`, `lines`, `level`, `phase`, `nextPieces`, `holdType`,
  written only when values change.
- Draw board, active piece, ghost (`ghostY`), grid, and next/hold previews.
- Keyboard on window, added in `ngOnInit`, removed on destroy:
  - arrows move (DAS 170 ms, ARR 50 ms)
  - down soft drop (20× gravity, +1 pt/row)
  - Space hard drop (+2 pts/row)
  - Up/X rotate CW; Z/Ctrl rotate CCW
  - C/Shift hold; P/Esc pause; Esc while paused → back to `/cv-green`
  - `preventDefault()` on arrows and Space while mounted; ignore repeat events
    for rotate/hold; guard keys when `phase !== 'playing'`.
- Touch: swipe left/right move, down soft drop, up hard drop, tap rotate; four
  on-screen buttons only under `@media (pointer: coarse)`.
- Pause on `blur` and `document.visibilitychange`.
- Persistence via `readStoredNumber`/`writeStoredNumber` from
  `src/app/shared/storage.ts`; keys `tetrisHighScore`, `tetrisLines`,
  `tetrisGames`; "New high score" + lifetime stats on game-over overlay;
  Back/Restart/Resume overlay buttons.
- A11y: `role="application"`, `aria-label="Tetris"`, `aria-live="polite"`
  region; visible focus ring; `touch-action: none`, `overscroll-behavior: none`,
  `100dvh` layout.
- Respect `prefers-reduced-motion` (no flash/shake).
- Optional tiny WebAudio square-wave bleeps, muted by default with a toggle.
- Component CSS under the 16 kB `anyComponentStyle` budget.

Verify compilation: `npx ng build --configuration development` (or repo
equivalent), fix all errors; `prettier --write` your files.
Edit boundary: only files under `src/app/cv-green/hidden/tetris/`.

### Stage 3 — `integration`: Wire route and reveal

Implement Phase 4 (route + reveal) and the adjacent sudoku CSS bug fix (cwd
`C:/gh/dimi7rof.github.io`). Read `docs/tetris-easter-egg.md` §Reveal mechanism
and Phase 4. `tetris.component.ts` already exists — verify its actual selector
before wiring the route.

1. `src/app/app.routes.ts` — add
   `{ path: 'tetris', loadComponent: () => import('./cv-green/hidden/tetris/tetris.component').then(m => m.TetrisComponent) }`
   as a lazy route entry, after `links` and before `sudoku`.
2. `src/app/cv-green/cv.component.ts` — Konami listener on window:
   `↑ ↑ ↓ ↓ ← → ← → B A`, max 2 s gap between keys, buffer resets on any wrong
   key; on success `router.navigate(['/tetris'])`. Register in constructor or
   `ngOnInit`, remove in `ngOnDestroy` (component currently has no lifecycle
   hooks — add them).
3. `src/app/cv-green/cv.component.html` — invisible hotspot
   `<button class="tetris btn" tabindex="-1" aria-hidden="true" (click)="openTetris()"></button>`
   next to the existing `.sudoku` button.
4. `src/app/cv-green/cv.component.css` — `.tetris` rule matching the existing
   `.sudoku` pattern; fix invalid `.sudoku { top: 800; }` (~line 95) →
   `top: 800px;`.

Verify compilation with `npx ng build --configuration development`;
`prettier --write` changed files.
Edit boundary: only `src/app/app.routes.ts` and
`src/app/cv-green/cv.component.{ts,html,css}`.

### Stage 4 — `qa`: QA and production build

Final QA (cwd `C:/gh/dimi7rof.github.io`). Read `docs/tetris-easter-egg.md`
§Phase 6 and Acceptance criteria. Run in order:

1. `npm run lint`
2. `npm run format:check`
3. `npm test`

Fix every failure (lint, formatting, tests) — prefer `prettier --write` and
`eslint --fix`; fix logic errors by editing files.

4. `npx ng build --configuration production` and verify:
   - (a) tetris is a separate lazy chunk (not in the initial bundle — check
     `dist` output for a tetris chunk);
   - (b) initial bundle stays under the 1 MB warning threshold (report sizes).

5. Focused correctness review of `tetris.engine.ts` for red flags: SRS kick
   table completeness, lock-delay reset cap of 15, 7-bag fairness, hold
   semantics, scoring formula. Fix anything clearly wrong.

Do not add npm dependencies. Report: every command with pass/fail, final bundle
sizes, chunk name, list of all fixes applied.

## Supervision checklist (parent, after workflow returns)

- [ ] `git status --porcelain` — only expected files changed
      (`src/app/cv-green/hidden/tetris/*`, `app.routes.ts`, `cv.component.*`).
- [ ] Re-run `npm run lint`, `npm test`, `npm run format:check` myself.
- [ ] Spot-check the engine diff (kick tables, lock delay, 7-bag) and the
      Konami listener cleanup.
- [ ] `trail build` to refresh the graph, then `trail check` before commit.
- [ ] Save a learning if anything non-obvious was found (e.g. zone/rAF
      interaction, bundle budget result).
- [ ] Commit with a message summarizing the easter egg + the `top: 800px` fix.

## Launch notes (harness gotchas)

- The workflow is launched via `subagent({ workflow: true })` with the script
  in a fenced ```js workflow block **in the same reply**; or, if the block is
  not detected, pass the script source as
  `options: { script: "..." }` in place of `workflow: true`.
- Do **not** pass a `task` field alongside `workflow: true` — the harness
  treats it as a single-child launch and errors
  ("Structured single-child execution cannot be combined with workflow").
- Stages are sequential because each depends on files from the previous stage
  and parallel `ng build` runs would contend on `dist/`.
- Omit `model` so children inherit the parent's; no `toolBudget` on
  mutation-capable workers.
