import { describe, expect, it } from 'vitest';
import {
  CubeFaces,
  FACE_KEYS,
  STICKER_SLOTS,
  StickerKey,
  applyMove,
  applyMoves,
  invertMoves,
  parseMove,
  parseMoves,
} from './rubiks-cube';

function face(...stickers: StickerKey[]): StickerKey[] {
  return stickers;
}

/** Solved cube with white on top, green in front and red on the right. */
function solved(): CubeFaces {
  return {
    U: face('w', 'w', 'w', 'w', 'w', 'w', 'w', 'w', 'w'),
    D: face('y', 'y', 'y', 'y', 'y', 'y', 'y', 'y', 'y'),
    F: face('g', 'g', 'g', 'g', 'g', 'g', 'g', 'g', 'g'),
    B: face('b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b'),
    L: face('o', 'o', 'o', 'o', 'o', 'o', 'o', 'o', 'o'),
    R: face('r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'),
  };
}

describe('rubiks-cube', () => {
  it('has one sticker slot per face cell', () => {
    expect(STICKER_SLOTS).toHaveLength(54);
    const keys = new Set(
      STICKER_SLOTS.map(
        (slot) =>
          `${slot.face}:${slot.center.join(',')}:${slot.normal.join(',')}`,
      ),
    );
    expect(keys.size).toBe(54);
  });

  it('returns to the solved cube after four clockwise turns of a face', () => {
    const start = solved();
    for (const token of ['U', 'R', 'F', 'D', 'L', 'B']) {
      let cube = start;
      for (let turn = 0; turn < 4; turn++) {
        cube = applyMove(cube, parseMove(token));
      }
      expect(cube).toEqual(start);
    }
  });

  it('treats a half turn as its own inverse', () => {
    const start = solved();
    const turned = applyMove(start, parseMove('F2'));
    expect(applyMove(turned, parseMove('F2'))).toEqual(start);
  });

  it('undoes a sequence with its inverse', () => {
    const start = solved();
    const moves = parseMoves(['R', "U'", 'F2', 'D', "L'", 'B2', "U'", 'R2']);
    const scrambled = applyMoves(start, moves);
    expect(applyMoves(scrambled, invertMoves(moves))).toEqual(start);
  });

  it('restores the cube after six sexy moves', () => {
    const sexy = parseMoves(['R', 'U', "R'", "U'"]);
    let cube = solved();
    for (let repeat = 0; repeat < 6; repeat++) {
      cube = applyMoves(cube, sexy);
    }
    expect(cube).toEqual(solved());
  });

  it('turns the front top row into the left top row on U', () => {
    const cube = applyMove(solved(), parseMove('U'));
    expect(cube.L.slice(0, 3)).toEqual(['g', 'g', 'g']);
    expect(cube.F.slice(0, 3)).toEqual(['r', 'r', 'r']);
    expect(cube.R.slice(0, 3)).toEqual(['b', 'b', 'b']);
    expect(cube.B.slice(0, 3)).toEqual(['o', 'o', 'o']);
  });

  it('does not mutate the input state', () => {
    const start = solved();
    const snapshot = structuredClone(start);
    applyMove(start, parseMove('R'));
    expect(start).toEqual(snapshot);
  });

  it('keeps nine stickers of each solved color', () => {
    const cube = solved();
    const counts: Record<string, number> = {};
    for (const key of FACE_KEYS) {
      for (const sticker of cube[key]) {
        counts[sticker] = (counts[sticker] ?? 0) + 1;
      }
    }
    expect(counts).toEqual({ w: 9, y: 9, g: 9, b: 9, o: 9, r: 9 });
  });
});
