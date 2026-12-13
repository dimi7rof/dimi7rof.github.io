/**
 * Pure Tetris engine: no DOM, no Angular, no timers.
 *
 * The board is 10 × 24 cells; the top 4 rows are the hidden spawn buffer. All
 * exported functions return a new state (or the same reference when nothing
 * changed) so the component can cheaply detect updates.
 */

export type Tetromino = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';
export type Cell = Tetromino | null;
export type Board = Cell[][];
export type Phase = 'playing' | 'paused' | 'cleared' | 'gameover';
export type Rotation = 0 | 1 | 2 | 3;

export const COLS = 10;
export const ROWS = 24;
export const VISIBLE_ROWS = 20;
export const HIDDEN_ROWS = ROWS - VISIBLE_ROWS;

/** How long a resting piece may sit before it locks. */
export const LOCK_DELAY_MS = 500;
/** Maximum number of move/rotate lock-delay resets per piece. */
export const MAX_LOCK_RESETS = 15;

export interface PieceState {
  type: Tetromino;
  rotation: Rotation;
  x: number;
  y: number;
}

export interface GameState {
  board: Board;
  active: PieceState | null;
  queue: Tetromino[];
  hold: Tetromino | null;
  canHold: boolean;
  score: number;
  lines: number;
  level: number;
  phase: Phase;
  /** Rows cleared by the last lock, kept briefly for the clear animation. */
  pendingClear: number[];
  /** Time accumulated towards the next gravity step. */
  gravityAcc: number;
  /** Time the active piece has rested on the stack. */
  lockAcc: number;
  /** Move/rotate lock-delay resets used by the active piece. */
  lockResets: number;
}

type Coord = readonly [number, number];
export type { Coord };

const BASE_SHAPES: Record<Tetromino, number[][]> = {
  I: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
  O: [
    [1, 1],
    [1, 1],
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0],
    [0, 0, 0],
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1],
    [0, 0, 0],
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 0],
  ],
};

function rotateMatrix(matrix: number[][]): number[][] {
  const size = matrix.length;
  const out = Array.from({ length: size }, () => Array<number>(size).fill(0));
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      out[row][col] = matrix[size - 1 - col][row];
    }
  }
  return out;
}

/** Cell offsets for every piece in every rotation, relative to its box origin. */
const CELLS: Record<Tetromino, Coord[][]> = (() => {
  const result = {} as Record<Tetromino, Coord[][]>;
  for (const type of Object.keys(BASE_SHAPES) as Tetromino[]) {
    const rotations: Coord[][] = [];
    let matrix = BASE_SHAPES[type];
    for (let rotation = 0; rotation < 4; rotation++) {
      const cells: Coord[] = [];
      for (let row = 0; row < matrix.length; row++) {
        for (let col = 0; col < matrix.length; col++) {
          if (matrix[row][col]) cells.push([col, row]);
        }
      }
      rotations.push(cells);
      matrix = rotateMatrix(matrix);
    }
    result[type] = rotations;
  }
  return result;
})();

/** Cell offsets for a piece in a given rotation, relative to its box origin. */
export function pieceCells(
  type: Tetromino,
  rotation: Rotation,
): readonly Coord[] {
  return CELLS[type][rotation];
}

/**
 * SRS wall-kick offsets in board coordinates (y grows downwards).
 * The SRS tables are published with y growing upwards, so every vertical
 * offset is negated.
 */
const KICKS_JLSTZ: Record<string, Coord[]> = {
  '0>1': [
    [0, 0],
    [-1, 0],
    [-1, -1],
    [0, 2],
    [-1, 2],
  ],
  '1>0': [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, -2],
    [1, -2],
  ],
  '1>2': [
    [0, 0],
    [1, 0],
    [1, -1],
    [0, 2],
    [1, 2],
  ],
  '2>1': [
    [0, 0],
    [-1, 0],
    [-1, 1],
    [0, -2],
    [-1, -2],
  ],
  '2>3': [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 2],
    [1, 2],
  ],
  '3>2': [
    [0, 0],
    [-1, 0],
    [-1, -1],
    [0, -2],
    [-1, -2],
  ],
  '3>0': [
    [0, 0],
    [-1, 0],
    [-1, 1],
    [0, -2],
    [-1, -2],
  ],
  '0>3': [
    [0, 0],
    [1, 0],
    [1, -1],
    [0, 2],
    [1, 2],
  ],
};

const KICKS_I: Record<string, Coord[]> = {
  '0>1': [
    [0, 0],
    [-2, 0],
    [1, 0],
    [-2, 1],
    [1, -2],
  ],
  '1>0': [
    [0, 0],
    [2, 0],
    [-1, 0],
    [2, -1],
    [-1, 2],
  ],
  '1>2': [
    [0, 0],
    [-1, 0],
    [2, 0],
    [-1, -2],
    [2, 1],
  ],
  '2>1': [
    [0, 0],
    [1, 0],
    [-2, 0],
    [1, 2],
    [-2, -1],
  ],
  '2>3': [
    [0, 0],
    [2, 0],
    [-1, 0],
    [2, -1],
    [-1, 2],
  ],
  '3>2': [
    [0, 0],
    [-2, 0],
    [1, 0],
    [-2, 1],
    [1, -2],
  ],
  '3>0': [
    [0, 0],
    [1, 0],
    [-2, 0],
    [1, 2],
    [-2, -1],
  ],
  '0>3': [
    [0, 0],
    [-1, 0],
    [2, 0],
    [-1, -2],
    [2, 1],
  ],
};

const SCORE_BY_LINES = [0, 100, 300, 500, 800];

export function createEmptyBoard(): Board {
  return Array.from({ length: ROWS }, () => Array<Cell>(COLS).fill(null));
}

/** Classic gravity curve, clamped so high levels stay playable. */
export function gravityMsPerRow(level: number): number {
  const ms = 1000 * 0.8 ** (level - 1);
  return Math.max(50, ms);
}

/** A 7-bag shuffled queue, padded to at least seven upcoming pieces. */
export function resolved(
  queue: Tetromino[],
  rng: () => number = Math.random,
): Tetromino[] {
  const result = queue.slice();
  while (result.length < 7) {
    result.push(...shuffleBag(rng));
  }
  return result;
}

function shuffleBag(rng: () => number): Tetromino[] {
  const bag: Tetromino[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    const swap = bag[i];
    bag[i] = bag[j];
    bag[j] = swap;
  }
  return bag;
}

function cloneBoard(board: Board): Board {
  return board.map((row) => row.slice());
}

function canPlace(board: Board, piece: PieceState, dx = 0, dy = 0): boolean {
  for (const [cx, cy] of CELLS[piece.type][piece.rotation]) {
    const x = piece.x + cx + dx;
    const y = piece.y + cy + dy;
    if (x < 0 || x >= COLS || y >= ROWS) return false;
    if (y >= 0 && board[y][x] !== null) return false;
  }
  return true;
}

function spawnFromQueue(state: GameState, rng: () => number): GameState {
  const queue = resolved(state.queue, rng);
  const type = queue[0];
  const rest = queue.slice(1);
  const active: PieceState = { type, rotation: 0, x: 3, y: 0 };
  if (!canPlace(state.board, active)) {
    return { ...state, queue: rest, active: null, phase: 'gameover' };
  }
  return {
    ...state,
    queue: rest,
    active,
    canHold: true,
    gravityAcc: 0,
    lockAcc: 0,
    lockResets: 0,
  };
}

function lockPiece(state: GameState): GameState {
  const active = state.active;
  if (!active) return state;

  const board = cloneBoard(state.board);
  for (const [cx, cy] of CELLS[active.type][active.rotation]) {
    const x = active.x + cx;
    const y = active.y + cy;
    if (y >= 0) board[y][x] = active.type;
  }

  const full: number[] = [];
  for (let row = 0; row < ROWS; row++) {
    if (board[row].every((cell) => cell !== null)) full.push(row);
  }

  let nextBoard = board;
  if (full.length > 0) {
    const emptyRows = full.map(() => Array<Cell>(COLS).fill(null));
    nextBoard = [
      ...emptyRows,
      ...board.filter((_, row) => !full.includes(row)),
    ];
  }

  const lines = state.lines + full.length;
  const cleared: GameState = {
    ...state,
    board: nextBoard,
    active: null,
    score: state.score + SCORE_BY_LINES[full.length] * state.level,
    lines,
    level: Math.floor(lines / 10) + 1,
    pendingClear: full,
    canHold: true,
    gravityAcc: 0,
    lockAcc: 0,
    lockResets: 0,
  };
  return spawnFromQueue(cleared, Math.random);
}

export function createGame(rng: () => number = Math.random): GameState {
  const state: GameState = {
    board: createEmptyBoard(),
    active: null,
    queue: [],
    hold: null,
    canHold: true,
    score: 0,
    lines: 0,
    level: 1,
    phase: 'playing',
    pendingClear: [],
    gravityAcc: 0,
    lockAcc: 0,
    lockResets: 0,
  };
  return spawnFromQueue(state, rng);
}

export function tick(state: GameState, dtMs: number): GameState {
  if (state.phase !== 'playing' || !state.active || dtMs <= 0) return state;

  let next: GameState = { ...state, pendingClear: [] };
  let remaining = dtMs;
  let guard = 0;

  while (remaining > 0 && next.phase === 'playing' && guard++ < 10_000) {
    const active = next.active;
    if (!active) break;

    if (!canPlace(next.board, active, 0, 1)) {
      const slice = Math.min(remaining, LOCK_DELAY_MS - next.lockAcc);
      next = { ...next, lockAcc: next.lockAcc + slice };
      remaining -= slice;
      if (next.lockAcc >= LOCK_DELAY_MS) {
        next = lockPiece(next);
      }
      continue;
    }

    const step = gravityMsPerRow(next.level);
    const wait = Math.max(0, step - next.gravityAcc);
    const slice = Math.min(remaining, wait);
    next = { ...next, gravityAcc: next.gravityAcc + slice };
    remaining -= slice;

    if (next.gravityAcc >= step && next.active) {
      next = {
        ...next,
        gravityAcc: next.gravityAcc - step,
        active: { ...next.active, y: next.active.y + 1 },
        lockAcc: 0,
        lockResets: 0,
      };
    }
  }

  return next;
}

/** Apply a move and refresh the lock-delay reset budget when landing. */
function moved(state: GameState, active: PieceState): GameState {
  if (canPlace(state.board, active, 0, 1)) {
    return { ...state, active };
  }
  if (state.lockResets >= MAX_LOCK_RESETS) {
    return { ...state, active };
  }
  return {
    ...state,
    active,
    lockAcc: 0,
    lockResets: state.lockResets + 1,
  };
}

export function move(state: GameState, dx: -1 | 0 | 1): GameState {
  if (state.phase !== 'playing' || !state.active || dx === 0) return state;
  const active = { ...state.active, x: state.active.x + dx };
  if (!canPlace(state.board, active)) return state;
  return moved(state, active);
}

export function rotate(state: GameState, dir: 'cw' | 'ccw'): GameState {
  if (state.phase !== 'playing' || !state.active) return state;
  const active = state.active;
  if (active.type === 'O') return state;

  const rotation = ((active.rotation + (dir === 'cw' ? 1 : 3)) % 4) as Rotation;
  const table = active.type === 'I' ? KICKS_I : KICKS_JLSTZ;
  const kicks = table[`${active.rotation}>${rotation}`] ?? [[0, 0]];

  for (const [dx, dy] of kicks) {
    const piece: PieceState = {
      type: active.type,
      rotation,
      x: active.x + dx,
      y: active.y + dy,
    };
    if (canPlace(state.board, piece)) {
      return moved(state, piece);
    }
  }
  return state;
}

export function softDrop(state: GameState): GameState {
  if (state.phase !== 'playing' || !state.active) return state;
  if (!canPlace(state.board, state.active, 0, 1)) return state;
  return {
    ...state,
    active: { ...state.active, y: state.active.y + 1 },
    score: state.score + 1,
    lockAcc: 0,
    lockResets: 0,
  };
}

export function hardDrop(state: GameState): GameState {
  if (state.phase !== 'playing' || !state.active) return state;
  const target = ghostY(state);
  const distance = target - state.active.y;
  return lockPiece({
    ...state,
    active: { ...state.active, y: target },
    score: state.score + distance * 2,
  });
}

export function hold(state: GameState): GameState {
  if (state.phase !== 'playing' || !state.active || !state.canHold) {
    return state;
  }
  const current = state.active.type;
  const nextType = state.hold ?? state.queue[0];
  const queue =
    state.hold === null ? resolved(state.queue).slice(1) : state.queue;
  const active: PieceState = { type: nextType, rotation: 0, x: 3, y: 0 };
  if (!canPlace(state.board, active)) {
    return { ...state, hold: current, active: null, phase: 'gameover' };
  }
  return {
    ...state,
    hold: current,
    queue,
    active,
    canHold: false,
    gravityAcc: 0,
    lockAcc: 0,
    lockResets: 0,
  };
}

export function togglePause(state: GameState): GameState {
  if (state.phase === 'playing') return { ...state, phase: 'paused' };
  if (state.phase === 'paused') return { ...state, phase: 'playing' };
  return state;
}

/** Row the active piece would land on (used for the ghost outline). */
export function ghostY(state: GameState): number {
  if (!state.active) return 0;
  let y = state.active.y;
  while (canPlace(state.board, { ...state.active, y: y + 1 })) {
    y++;
  }
  return y;
}
