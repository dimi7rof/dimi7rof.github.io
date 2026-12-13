# Tetris — hidden easter-egg game

## Goal

Add a fully playable Tetris to the site as a hidden easter egg, following the
existing hidden-sudoku conventions (`src/app/cv-green/hidden/sudoku/`): lazy
route, no new dependencies, no impact on the initial bundle, and a reveal
mechanism that is not visible in the UI.

Non-goals: multiplayer, accounts, server-side scores, gamepad support,
translated UI (optional later, see §9).

## Where it fits

| Concern | Location |
| --- | --- |
| Route | `src/app/app.routes.ts` → `#/tetris`, lazy `loadComponent` |
| Feature folder | `src/app/cv-green/hidden/tetris/` |
| Reveal trigger | `src/app/cv-green/cv.component.ts` (Konami listener) |
| Persistence | `src/app/shared/storage.ts` (`readStoredNumber` / `writeStoredNumber`) |
| Styles | `tetris.component.css`, scoped to the component |
| Tests | `tetris.engine.spec.ts` (vitest, pure functions only) |

Hash routing is already enabled (`withHashLocation()`), so `#/tetris` works on
GitHub Pages with no server rewrite.

## Architecture

Split the game into a **pure engine** (no Angular, easily tested) and a thin
**render/input component**:

```
src/app/cv-green/hidden/tetris/
├── tetris.component.ts        # host: canvas, rAF loop, input, HUD bindings
├── tetris.component.html      # canvas + pause/score/controls overlay
├── tetris.component.css
├── tetris.engine.ts           # pure game logic (no DOM, no Angular)
└── tetris.engine.spec.ts      # vitest unit tests
```

This mirrors the repo's existing pattern of pure modules with specs
(`dashboard/analytics.ts` + `analytics.spec.ts`, `climate/water-intervals.ts`).

### Engine surface (`tetris.engine.ts`)

```ts
export type Tetromino = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';
export type Cell = Tetromino | null;
export type Board = Cell[][]; // 10 wide × 24 tall (20 visible + 4 spawn buffer)

export interface PieceState {
  type: Tetromino;
  rotation: 0 | 1 | 2 | 3;
  x: number;
  y: number;
}

export interface GameState {
  board: Board;
  active: PieceState | null;
  queue: Tetromino[];       // next pieces (≥ 5 visible)
  hold: Tetromino | null;
  canHold: boolean;
  score: number;
  lines: number;
  level: number;
  phase: 'playing' | 'paused' | 'cleared' | 'gameover';
  pendingClear: number[];   // rows awaiting the clear animation
}

export function createGame(rng?: () => number): GameState;
export function tick(state: GameState, dtMs: number): GameState; // gravity + lock delay
export function move(state: GameState, dx: -1 | 0 | 1): GameState;
export function rotate(state: GameState, dir: 'cw' | 'ccw'): GameState;
export function softDrop(state: GameState): GameState;
export function hardDrop(state: GameState): GameState;
export function hold(state: GameState): GameState;
export function togglePause(state: GameState): GameState;
export function ghostY(state: GameState): number;        // for the ghost piece
export function resolved(queue: Tetromino[], rng?: () => number): Tetromino[];
```

All functions return a new state (immutable), so the component can compare
references cheaply and the spec can assert transitions without mocking time.

### Rules to implement

- **Board:** 10 × 20 visible, 4 hidden spawn rows above (pieces spawn at the top
  of the buffer, never visible on spawn).
- **Randomizer:** 7-bag (`resolved()` shuffles one of each tetromino per bag).
- **Rotation:** SRS with the full wall-kick tables for JLSTZ and I; O does not
  rotate. Do not hand-roll offsets per piece.
- **Gravity:** classic curve, e.g. `msPerRow = 1000 * 0.8 ** (level - 1)`,
  clamped to ~50 ms at high levels.
- **Lock delay:** 500 ms after landing; reset on successful move/rotate, max 15
  resets. Hard drop locks instantly.
- **Line clear:** score 100/300/500/800 × level for 1/2/3/4 rows; 10 lines per
  level.
- **Hold:** swaps the active piece once per drop; `canHold` resets on lock.
- **Game over:** spawn position blocked. Pause on `visibilitychange`/blur.

### Rendering

- One `<canvas>`, sized in CSS pixels and scaled by `devicePixelRatio`; redraw
  on every state change (cheap at 10×24), not per DOM node.
- Cell size derived from canvas width so it fills the screen on mobile
  (`min(viewport / 12, 32px)`), board centered.
- Optional 150 ms line-clear flash; respect `prefers-reduced-motion`.
- Canvas is the *only* animated surface; score/level/next/hold are plain
  template bindings driven by signals.

### Loop, zones and timing

```ts
// inside the component
this.zone.runOutsideAngular(() => {
  const frame = (now: number) => { /* fixed-timestep accumulator */ raf = requestAnimationFrame(frame); };
  raf = requestAnimationFrame(frame);
});
```

- Fixed timestep (`dt` accumulated, step 1000/60, max 5 steps per frame) so
  gravity is refresh-rate independent.
- `requestAnimationFrame` runs **outside** the zone (this app still uses
  `provideZoneChangeDetection`) and only writes signals when a visible value
  changes.
- Cancel the rAF and listeners in `ngOnDestroy` / `DestroyRef.onDestroy`.
- No `setInterval` for gravity.

### Input

Keyboard on `window` (added in `ngOnInit`, removed on destroy):

| Key | Action |
| --- | --- |
| ← / → | move (DAS 170 ms, ARR 50 ms) |
| ↓ | soft drop (20× gravity, +1 pt/row) |
| Space | hard drop (+2 pts/row) |
| ↑ / X | rotate CW |
| Z / Ctrl | rotate CCW |
| C / Shift | hold |
| P / Esc | pause |
| Esc (paused) | back to CV |

- `preventDefault()` on arrows and Space while the game has focus so the page
  does not scroll.
- Ignore repeat events for rotate/hold; implement DAS/ARR manually.
- Touch: swipe left/right = move, swipe down = soft drop, swipe up = hard drop,
  tap = rotate; plus four on-screen buttons shown only on coarse pointers
  (`@media (pointer: coarse)`).
- Do not capture keys until the game screen is mounted.

## Reveal mechanism

1. **Konami code** on `window` in `cv.component.ts`:
   `↑ ↑ ↓ ↓ ← → ← → B A` within a 2 s gap between keys; on success
   `router.navigate(['/tetris'])` and reset the buffer.
2. Keep the existing invisible-button pattern as a secondary path if desired:
   a `<button class="tetris btn" tabindex="-1" aria-hidden="true">` placed next
   to the existing `.sudoku` button in `cv.component.html`.
3. **Do not** rely on secrecy of the route: the route string and chunk filename
   are visible in the built JS. This is an easter egg, not access control.

## Component state and persistence

Signals for UI: `score`, `lines`, `level`, `phase`, `nextPieces`, `holdType`.

localStorage keys (via `readStoredNumber` / `writeStoredNumber` so private mode
never throws):

| Key | Value |
| --- | --- |
| `tetrisHighScore` | best score |
| `tetrisLines` | lifetime lines |
| `tetrisGames` | games played |

Show "New high score" and lifetime stats on the game-over overlay.

## Styling

- Dark board, neon piece colors; one CSS class per tetromino for the HUD
  previews (canvas uses a JS color map, kept in sync with the same palette).
- Overlay for pause/game over with `Back`, `Restart`, `Resume`.
- Fixed full-viewport layout using `100dvh` so mobile browser chrome does not
  crop the board; `overscroll-behavior: none`, `touch-action: none` on the
  canvas wrapper.
- Keep the component CSS under the 16 kB `anyComponentStyle` budget.

## Edge cases and accessibility

- Pause automatically on `blur` / tab hidden; never lose a game to alt-tab.
- Guard against key events when `phase !== 'playing'`.
- Canvas wrapper: `role="application"`, `aria-label="Tetris"`,
  `aria-live="polite"` region announcing score/level on change; visible focus
  ring on the wrapper.
- Provide an obvious `Back to CV` button (Esc is not discoverable on mobile).
- Respect `prefers-reduced-motion` (no flash/shake).
- Sound is optional: tiny WebAudio square-wave bleeps only, no asset files;
  muted by default with a toggle.

## Phases

### Phase 1 — engine (pure, testable)

- [ ] `tetris.engine.ts`: board, spawn, 7-bag, SRS + kick tables, lock delay,
      line clear, scoring, levels, hold, game over.
- [ ] `tetris.engine.spec.ts`: bag fairness, 4-line clear scoring, wall kicks
      against both walls/floor, lock-delay reset cap, hold once per piece,
      game-over on blocked spawn.

### Phase 2 — component and rendering

- [ ] `tetris.component.ts` with canvas setup, DPR scaling, rAF loop outside
      the zone, fixed-timestep accumulator, cleanup.
- [ ] Draw board, active piece, ghost, grid, and next/hold previews.
- [ ] HUD template: score, level, lines, next ×5, hold, overlay states.

### Phase 3 — input

- [ ] Keyboard: move + DAS/ARR, soft/hard drop, rotate, hold, pause, back.
- [ ] `preventDefault` for arrows/Space while mounted.
- [ ] Touch swipes and coarse-pointer buttons.

### Phase 4 — route and reveal

- [ ] `app.routes.ts`: `{ path: 'tetris', loadComponent: … }` (after `links`,
      before `visitors`).
- [ ] Konami listener in `cv.component.ts`, cleaned up on destroy.
- [ ] Optional invisible hotspot in `cv.component.html` + `.tetris` rule in
      `cv.component.css`.
- [ ] Fix the adjacent bug: `.sudoku { top: 800; }` is invalid CSS
      (`cv.component.css:95`) — should be `800px`.

### Phase 5 — persistence and polish

- [ ] High score / lifetime stats via `shared/storage.ts`; show on game over.
- [ ] Pause on visibility change and blur.
- [ ] Reduced-motion handling; optional muted-by-default WebAudio.

### Phase 6 — QA

- [ ] `npm run lint`, `npm run format:check`, `npm test` (engine specs pass).
- [ ] `ng build --configuration production`: verify the Tetris chunk is lazy and
      the initial bundle stays under the 1 MB warning.
- [ ] Manual: desktop keyboard (Chrome), mobile portrait/landscape (touch),
      alt-tab mid-game, refresh mid-game, private mode (no storage errors).
- [ ] Check the game is not reachable by tabbing or crawling the visible UI.

## Acceptance criteria

1. Konami code opens the game; no visible button is required.
2. Full game loop: move, rotate (with kicks), soft/hard drop, hold, 7-bag
   queue, ghost piece, line clears, increasing speed, game over, restart.
3. 60 fps on a mid-range phone; no change-detection churn per frame.
4. Score, level, and high score survive reloads; nothing throws when
   localStorage is unavailable.
5. No new npm dependencies; no increase to the initial bundle.
6. Engine covered by unit tests; `npm run lint` and `npm test` clean.

## Risks

| Risk | Mitigation |
| --- | --- |
| SRS kick tables wrong → piece clips walls | Table-driven data + spec tests for each kick case |
| zone.js change detection on every frame | `runOutsideAngular` + signal writes only on change |
| Mobile scroll/zoom steals gestures | `touch-action: none`, `overscroll-behavior: none`, `100dvh` |
| Route discoverable in bundle | Accepted — easter egg, not security |
| Hidden hotspot is keyboard-focusable | `tabindex="-1"` + `aria-hidden="true"`, or Konami only |

## Optional later

- i18n for overlay text via `services/i18n.service.ts` / `translations.ts`.
- Daily challenge seeded by date (mirrors the Wordle idea) sharing the same
  engine with a fixed RNG seed.
- Line-clear particle burst; background music via WebAudio only (no assets).
