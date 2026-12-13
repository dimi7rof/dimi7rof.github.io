import { describe, expect, it } from 'vitest';
import {
  Board,
  GameState,
  LOCK_DELAY_MS,
  MAX_LOCK_RESETS,
  PieceState,
  createEmptyBoard,
  createGame,
  ghostY,
  gravityMsPerRow,
  hardDrop,
  hold,
  move,
  resolved,
  rotate,
  softDrop,
  tick,
  togglePause,
} from './tetris.engine';

/** Small deterministic PRNG so shuffles are reproducible. */
function seeded(seed: number): () => number {
  let value = seed;
  return () => {
    value = (value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return value / 2_147_483_648;
  };
}

const rng = seeded(42);

function withPiece(
  board: Board,
  piece: PieceState,
  overrides: Partial<GameState> = {},
): GameState {
  return {
    ...createGame(rng),
    board,
    active: piece,
    gravityAcc: 0,
    lockAcc: 0,
    lockResets: 0,
    ...overrides,
  };
}

function fillRows(board: Board, rows: number[], cols: number[]): void {
  for (const row of rows) {
    for (const col of cols) board[row][col] = 'Z';
  }
}

describe('resolved', () => {
  it('returns a full 7-bag of distinct tetrominoes', () => {
    const queue = resolved([], seeded(1));
    expect(queue).toHaveLength(7);
    expect(new Set(queue).size).toBe(7);
  });

  it('keeps adding complete bags instead of repeating pieces', () => {
    const first = resolved([], seeded(7));
    const extended = resolved(first.slice(0, 6), seeded(7));
    expect(extended).toHaveLength(13);
    expect(new Set(extended.slice(6)).size).toBe(7);
  });
});

describe('gravity', () => {
  it('follows the classic curve and clamps at high levels', () => {
    expect(gravityMsPerRow(1)).toBe(1000);
    expect(gravityMsPerRow(2)).toBeCloseTo(800, 5);
    expect(gravityMsPerRow(1_000)).toBe(50);
  });

  it('moves one row after one gravity period', () => {
    const game = createGame(seeded(3));
    const result = tick(game, 1000);
    expect(result.active?.y).toBe(game.active!.y + 1);
    expect(result.lines).toBe(0);
  });
});

describe('line clears and scoring', () => {
  it('scores a four-line clear at the current level', () => {
    const board = createEmptyBoard();
    fillRows(board, [20, 21, 22, 23], [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const state = withPiece(board, { type: 'I', rotation: 1, x: 7, y: 20 });

    const result = hardDrop(state);

    expect(result.lines).toBe(4);
    expect(result.score).toBe(800);
    expect(result.level).toBe(1);
    expect(result.pendingClear).toEqual([20, 21, 22, 23]);
    expect(result.board.flat().every((cell) => cell === null)).toBe(true);
  });

  it('counts ten lines per level', () => {
    const board = createEmptyBoard();
    fillRows(board, [22, 23], [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const state = withPiece(
      board,
      { type: 'O', rotation: 0, x: 8, y: 22 },
      { lines: 8 },
    );

    const result = hardDrop(state);

    expect(result.lines).toBe(10);
    expect(result.level).toBe(2);
    expect(result.score).toBe(300);
  });
});

describe('wall kicks', () => {
  it('kicks an I piece off the right wall', () => {
    const state = withPiece(createEmptyBoard(), {
      type: 'I',
      rotation: 1,
      x: 7,
      y: 10,
    });

    const result = rotate(state, 'cw');

    expect(result.active?.rotation).toBe(2);
    expect(result.active?.x).toBe(6);
  });

  it('kicks an I piece up off the floor', () => {
    const state = withPiece(createEmptyBoard(), {
      type: 'I',
      rotation: 0,
      x: 3,
      y: 22,
    });

    const result = rotate(state, 'cw');

    expect(result.active?.rotation).toBe(1);
    expect(result.active?.y).toBe(20);
    expect(result.active?.x).toBe(4);
  });
});

describe('lock delay', () => {
  it('locks a resting piece after 500 ms', () => {
    const resting = withPiece(createEmptyBoard(), {
      type: 'O',
      rotation: 0,
      x: 3,
      y: 22,
    });

    const waiting = tick(resting, LOCK_DELAY_MS - 1);
    expect(waiting.active).not.toBeNull();
    expect(waiting.board[23][3]).toBeNull();

    const locked = tick(waiting, 1);
    expect(locked.board[23][3]).toBe('O');
    expect(locked.board[22][3]).toBe('O');
  });

  it('resets the timer on moves up to the cap, then stops resetting', () => {
    let state = withPiece(createEmptyBoard(), {
      type: 'O',
      rotation: 0,
      x: 3,
      y: 22,
    });

    state = tick(state, 400);
    for (let i = 0; i < MAX_LOCK_RESETS; i++) {
      state = move(state, i % 2 === 0 ? -1 : 1);
    }
    expect(state.lockResets).toBe(MAX_LOCK_RESETS);
    expect(state.lockAcc).toBe(0);

    state = tick(state, 400);
    state = move(state, -1);
    // The reset budget is spent, so the timer keeps running.
    expect(state.lockAcc).toBe(400);

    const locked = tick(state, 100);
    expect(locked.board[23][1]).toBe('O');
  });
});

describe('hold', () => {
  it('swaps once per piece and refills when the piece locks', () => {
    const game = createGame(seeded(11));
    const first = game.active!.type;

    const held = hold(game);
    expect(held.hold).toBe(first);
    expect(held.canHold).toBe(false);
    expect(held.active?.type).toBe(game.queue[0]);

    const again = hold(held);
    expect(again).toBe(held);

    const dropped = hardDrop(held);
    expect(dropped.canHold).toBe(true);
  });
});

describe('drops', () => {
  it('soft drop adds one point per row', () => {
    const game = createGame(seeded(5));
    const result = softDrop(game);
    expect(result.score).toBe(1);
    expect(result.active?.y).toBe(game.active!.y + 1);
  });

  it('hard drop adds two points per row and locks immediately', () => {
    const game = createGame(seeded(5));
    const distance = ghostY(game) - game.active!.y;
    const result = hardDrop(game);
    expect(distance).toBeGreaterThan(0);
    expect(result.score).toBe(distance * 2);
    expect(result.board.flat().filter((cell) => cell !== null).length).toBe(4);
  });
});

describe('phases', () => {
  it('pauses and resumes', () => {
    const game = createGame(seeded(2));
    const paused = togglePause(game);
    expect(paused.phase).toBe('paused');
    expect(togglePause(paused).phase).toBe('playing');
  });

  it('ends the game when the next piece cannot spawn', () => {
    const board = createEmptyBoard();
    fillRows(board, [0, 1, 2, 3], [3, 4, 5, 6]);

    const state = withPiece(board, { type: 'I', rotation: 1, x: 0, y: 10 });
    const result = hardDrop(state);

    expect(result.phase).toBe('gameover');
    expect(result.active).toBeNull();
  });
});
