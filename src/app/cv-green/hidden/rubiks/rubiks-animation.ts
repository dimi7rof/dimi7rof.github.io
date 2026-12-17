/**
 * Pure timeline for the step previews: builds the looping sequence of holds
 * and face turns from a goal state and its algorithm, and samples frames.
 */

import {
  CubeFaces,
  ParsedMove,
  applyMove,
  applyMoves,
  invertMoves,
  parseMoves,
} from './rubiks-cube';

export type AnimationSegment =
  | { kind: 'hold'; cube: CubeFaces; duration: number }
  | { kind: 'turn'; from: CubeFaces; move: ParsedMove; duration: number };

/** Precomputed loop: forward through the algorithm, then back to the start. */
export interface StepAnimation {
  segments: AnimationSegment[];
  totalMs: number;
  offsetMs: number;
}

export interface CubeFrame {
  cube: CubeFaces;
  /** Present while a layer is part-way through a turn. */
  turn?: ParsedMove;
}

const QUARTER_TURN_MS = 320;
const HALF_TURN_FACTOR = 1.55;
const TURN_BUDGET_MS = 3200;
const MIN_TURN_MS = 180;
const HOLD_START_MS = 450;
const HOLD_GOAL_MS = 1100;
const GAP_MS = 70;

/** Delay between neighbouring step previews so they do not turn in sync. */
export const STAGGER_MS = 650;

/**
 * Builds the loop for a step: hold the pre-step state, play `tokens` forward
 * to `goal`, hold the goal, then play the inverse moves back to the start.
 */
export function buildAnimation(
  goal: CubeFaces,
  tokens: readonly string[],
  offsetMs: number,
): StepAnimation {
  const moves = parseMoves(tokens);
  const states: CubeFaces[] = [applyMoves(goal, invertMoves(moves))];
  for (const move of moves) {
    states.push(applyMove(states[states.length - 1], move));
  }

  const quarterMs = Math.max(
    MIN_TURN_MS,
    Math.min(QUARTER_TURN_MS, TURN_BUDGET_MS / Math.max(1, moves.length)),
  );
  const durationFor = (move: ParsedMove): number =>
    Math.abs(move.angle) > Math.PI / 2 + 0.001
      ? quarterMs * HALF_TURN_FACTOR
      : quarterMs;

  const segments: AnimationSegment[] = [
    { kind: 'hold', cube: states[0], duration: HOLD_START_MS },
  ];
  moves.forEach((move, moveIndex) => {
    segments.push({
      kind: 'turn',
      from: states[moveIndex],
      move,
      duration: durationFor(move),
    });
    if (moveIndex < moves.length - 1) {
      segments.push({
        kind: 'hold',
        cube: states[moveIndex + 1],
        duration: GAP_MS,
      });
    }
  });
  segments.push({
    kind: 'hold',
    cube: states[states.length - 1],
    duration: HOLD_GOAL_MS,
  });

  // Undo in reverse order, pausing on the state each undo lands on.
  const reverse = invertMoves(moves);
  reverse.forEach((move, moveIndex) => {
    segments.push({
      kind: 'turn',
      from: states[moves.length - moveIndex],
      move,
      duration: durationFor(move),
    });
    if (moveIndex < reverse.length - 1) {
      segments.push({
        kind: 'hold',
        cube: states[moves.length - moveIndex - 1],
        duration: GAP_MS,
      });
    }
  });

  const totalMs = segments.reduce((sum, segment) => sum + segment.duration, 0);
  return { segments, totalMs, offsetMs };
}

/** Finds the cube state and partial turn at a point in the loop. */
export function sampleAnimation(
  animation: StepAnimation,
  elapsedMs: number,
): CubeFrame {
  const { totalMs } = animation;
  const time =
    (((elapsedMs + animation.offsetMs) % totalMs) + totalMs) % totalMs;
  let remaining = time;
  for (const segment of animation.segments) {
    if (remaining < segment.duration) {
      if (segment.kind === 'hold') return { cube: segment.cube };
      const progress = easeInOut(remaining / segment.duration);
      return {
        cube: segment.from,
        turn: {
          axis: segment.move.axis,
          layer: segment.move.layer,
          angle: segment.move.angle * progress,
        },
      };
    }
    remaining -= segment.duration;
  }
  const last = animation.segments[animation.segments.length - 1];
  return { cube: last.kind === 'hold' ? last.cube : last.from };
}

function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
