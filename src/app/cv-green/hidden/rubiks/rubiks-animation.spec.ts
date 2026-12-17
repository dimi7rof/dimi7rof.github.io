import { describe, expect, it } from 'vitest';
import {
  AnimationSegment,
  STAGGER_MS,
  StepAnimation,
  buildAnimation,
  sampleAnimation,
} from './rubiks-animation';
import {
  CubeFaces,
  FACE_KEYS,
  StickerKey,
  applyMove,
  applyMoves,
  invertMoves,
  parseMove,
  parseMoves,
} from './rubiks-cube';

type TurnSegment = Extract<AnimationSegment, { kind: 'turn' }>;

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

function turns(animation: StepAnimation): TurnSegment[] {
  return animation.segments.filter(
    (segment): segment is TurnSegment => segment.kind === 'turn',
  );
}

function equalsCube(a: CubeFaces, b: CubeFaces): boolean {
  return FACE_KEYS.every((key) =>
    a[key].every((sticker, index) => sticker === b[key][index]),
  );
}

function timeBefore(animation: StepAnimation, index: number): number {
  return animation.segments
    .slice(0, index)
    .reduce((sum, segment) => sum + segment.duration, 0);
}

/** Index of the hold showing the goal state after the forward play. */
function goalHoldIndex(animation: StepAnimation, goal: CubeFaces): number {
  return animation.segments.findIndex(
    (segment, index) =>
      index > 0 && segment.kind === 'hold' && equalsCube(segment.cube, goal),
  );
}

describe('rubiks-animation', () => {
  const tokens = ['R', "U'", 'F2'];

  it('plays the moves forward to the goal and undoes them in reverse', () => {
    const goal = solved();
    const animation = buildAnimation(goal, tokens, 0);
    const moves = parseMoves(tokens);
    const reverse = invertMoves(moves);
    const start = applyMoves(goal, reverse);

    const allTurns = turns(animation);
    expect(allTurns).toHaveLength(moves.length * 2);
    allTurns.forEach((segment, index) => {
      const expected = [...moves, ...reverse][index];
      expect(segment.move).toEqual(expected);
    });

    let cube = start;
    for (const [index, move] of moves.entries()) {
      const segment = allTurns[index];
      expect(equalsCube(segment.from, cube)).toBe(true);
      cube = applyMove(cube, move);
    }
    expect(equalsCube(cube, goal)).toBe(true);

    let back = goal;
    for (const [index, move] of reverse.entries()) {
      const segment = allTurns[moves.length + index];
      expect(equalsCube(segment.from, back)).toBe(true);
      back = applyMove(back, move);
    }
    expect(equalsCube(back, start)).toBe(true);

    const holdIndex = goalHoldIndex(animation, goal);
    expect(holdIndex).toBeGreaterThan(0);
    const hold = animation.segments[holdIndex];
    const frame = sampleAnimation(
      animation,
      timeBefore(animation, holdIndex) + hold.duration / 2,
    );
    expect(frame.turn).toBeUndefined();
    expect(equalsCube(frame.cube, goal)).toBe(true);
  });

  it('samples the starting hold, mid-turn frames and the loop seam', () => {
    const goal = solved();
    const animation = buildAnimation(goal, ['R'], 0);
    // Hold 450 + turn 320 + goal hold 1100 + reverse turn 320.
    expect(animation.totalMs).toBe(2190);
    expect(animation.offsetMs).toBe(0);

    const start = sampleAnimation(animation, 0);
    expect(start.turn).toBeUndefined();
    expect(equalsCube(start.cube, applyMove(goal, parseMove("R'")))).toBe(true);

    const mid = sampleAnimation(animation, 450 + 160);
    expect(equalsCube(mid.cube, start.cube)).toBe(true);
    expect(mid.turn).toEqual({ axis: 0, layer: 1, angle: -Math.PI / 4 });

    expect(sampleAnimation(animation, animation.totalMs)).toEqual(start);
    expect(sampleAnimation(animation, animation.totalMs + 610)).toEqual(mid);
  });

  it('applies the stagger offset before sampling', () => {
    const goal = solved();
    const base = buildAnimation(goal, tokens, 0);
    const shifted = buildAnimation(goal, tokens, STAGGER_MS);

    expect(shifted.offsetMs).toBe(STAGGER_MS);
    expect(sampleAnimation(shifted, 0)).toEqual(
      sampleAnimation(base, STAGGER_MS),
    );
    expect(sampleAnimation(shifted, 900)).toEqual(
      sampleAnimation(base, 900 + STAGGER_MS),
    );
    expect(sampleAnimation(shifted, 900 + base.totalMs)).toEqual(
      sampleAnimation(shifted, 900),
    );
  });

  it('gives half turns more time than quarter turns', () => {
    const animation = buildAnimation(solved(), ['R', 'R2'], 0);
    const [quarter, half] = turns(animation);
    expect(quarter.duration).toBe(320);
    expect(half.duration).toBeCloseTo(320 * 1.55, 5);
  });

  it('shortens turns for long algorithms but never below the minimum', () => {
    const sixteen = Array.from({ length: 16 }, () => 'R');
    expect(
      turns(buildAnimation(solved(), sixteen, 0)).every(
        (segment) => segment.duration === 200,
      ),
    ).toBe(true);

    const forty = Array.from({ length: 40 }, () => 'R');
    expect(
      turns(buildAnimation(solved(), forty, 0)).every(
        (segment) => segment.duration === 180,
      ),
    ).toBe(true);
  });

  it('holds the goal when there are no moves', () => {
    const animation = buildAnimation(solved(), [], 42);
    expect(turns(animation)).toHaveLength(0);
    const frame = sampleAnimation(animation, 0);
    expect(frame.turn).toBeUndefined();
    expect(equalsCube(frame.cube, solved())).toBe(true);
  });
});
