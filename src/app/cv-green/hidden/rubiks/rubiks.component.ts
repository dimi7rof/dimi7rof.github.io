import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  CubeSticker,
  CubeView,
  StickerKey,
  buildCubeStickers,
} from './rubiks-cube';

/** A sticker on the unfolded cube net; `none` is an unlabeled sticker. */
type StickerColor =
  'white' | 'yellow' | 'green' | 'blue' | 'red' | 'orange' | 'none';

interface CubeFace {
  /** Face letter as used in cube notation. */
  key: string;
  label: string;
  color: StickerColor;
  /** Grid area on the net layout. */
  area: 'u' | 'l' | 'f' | 'r' | 'b' | 'd';
}

interface Notation {
  token: string;
  meaning: string;
}

interface StepSeed {
  number: number;
  title: string;
  goal: string;
  /** The algorithm to repeat, if the step uses one. */
  algorithm?: string;
  body: string;
  tips: string[];
  /** Cube state after the step, shown in the isometric diagram. */
  view: CubeView;
}

interface Step extends StepSeed {
  /** SVG polygons for the step diagram, precomputed from `view`. */
  stickers: CubeSticker[];
}

/** Shorthand for a row-major 3x3 face. */
function face(
  a: StickerKey,
  b: StickerKey,
  c: StickerKey,
  d: StickerKey,
  e: StickerKey,
  f: StickerKey,
  g: StickerKey,
  h: StickerKey,
  i: StickerKey,
): StickerKey[] {
  return [a, b, c, d, e, f, g, h, i];
}

/**
 * Diagrams show the top, front and right faces.
 * Steps 1–2 hold white on top, green in front → red is on the right.
 * Steps 3–7 hold yellow on top, green in front → orange is on the right,
 * since yellow is opposite white and red is opposite orange.
 * Cross / layer stickers show the side face's color on the side faces,
 * never the white or yellow color from the top face.
 */
const STEP_SEEDS: StepSeed[] = [
  {
    number: 1,
    title: 'The white cross',
    goal: 'Four white edges around the white center, each side color matching its center.',
    body: 'Hold the cube with the yellow center on top. Find a white edge, turn it to the bottom layer, then rotate the bottom layer until its other sticker matches the center of the face it touches. Turn that face twice to send the edge up to the white center. Repeat for all four white edges.',
    tips: [
      'The "daisy" shortcut: build a white flower around the yellow center first, then turn each petal down to match its side center.',
      'The cross is done when the white edges form a plus and their side stickers match the four side centers — not just when they look white.',
    ],
    view: {
      top: face('x', 'w', 'x', 'w', 'w', 'w', 'x', 'w', 'x'),
      front: face('x', 'g', 'x', 'x', 'g', 'x', 'x', 'x', 'x'),
      right: face('x', 'r', 'x', 'x', 'r', 'x', 'x', 'x', 'x'),
    },
  },
  {
    number: 2,
    title: 'The white corners',
    goal: 'The whole white face is solved, and its sides form complete colored rows.',
    body: 'Turn the cube so white is on top. Find a white corner in the bottom layer and move it directly under the slot it belongs in. Repeat the algorithm below until the corner drops into place, right way up. Then do the next corner.',
    algorithm: "R' D' R D",
    tips: [
      'It can take 2 or 4 repeats of the sequence — keep going, the corner will pop in.',
      'If a white corner is stuck in the top layer but wrong, do the sequence once to knock it down, then solve it normally.',
    ],
    view: {
      top: face('w', 'w', 'w', 'w', 'w', 'w', 'w', 'w', 'w'),
      front: face('g', 'g', 'g', 'x', 'g', 'x', 'x', 'x', 'x'),
      right: face('r', 'r', 'r', 'x', 'r', 'x', 'x', 'x', 'x'),
    },
  },
  {
    number: 3,
    title: 'The middle layer',
    goal: 'The first two layers are complete, leaving only the yellow layer unsolved.',
    body: 'Keep white on the bottom. Find an edge in the top layer that has no yellow sticker. Rotate the top layer until that edge matches the center of the face it faces. Then use the right or left insert, depending on which side it needs to go.',
    algorithm: "U R U' R' U' F' U F",
    tips: [
      "Left insert, for an edge going to the left slot: U' L' U L U F U' F'.",
      'If an edge is already in the middle layer but flipped, insert any other edge over it to pop it back out to the top layer.',
    ],
    view: {
      top: face('x', 'x', 'x', 'x', 'y', 'x', 'x', 'x', 'x'),
      front: face('x', 'x', 'x', 'g', 'g', 'g', 'g', 'g', 'g'),
      right: face('x', 'x', 'x', 'o', 'o', 'o', 'o', 'o', 'o'),
    },
  },
  {
    number: 4,
    title: 'The yellow cross',
    goal: 'A yellow plus on top — the yellow edges are in place, corners still unsolved.',
    body: 'Flip the cube so yellow is on top. The yellow edges form one of four shapes: a dot, a small L, a line, or a cross. Hold the shape as noted below and run the algorithm, then look again — dot becomes L, L becomes line, line becomes cross.',
    algorithm: "F R U R' U' F'",
    tips: [
      'Dot: hold any side facing you. L: hold the L in the top-left corner. Line: hold the line horizontally.',
      'Never rotate the whole cube mid-algorithm — only the top layer turns between repeats.',
    ],
    view: {
      top: face('x', 'y', 'x', 'y', 'y', 'y', 'x', 'y', 'x'),
      front: face('x', 'g', 'x', 'g', 'g', 'g', 'g', 'g', 'g'),
      right: face('x', 'o', 'x', 'o', 'o', 'o', 'o', 'o', 'o'),
    },
  },
  {
    number: 5,
    title: 'Orient the yellow corners',
    goal: 'The whole yellow face is one color; corner positions may still be wrong.',
    body: 'With yellow on top, find a corner that already has yellow facing up and hold it at the front-right. Run the Sune algorithm once. If yellow is still not complete, reposition the cube and run it again until all four corners point up.',
    algorithm: "R U R' U R U2 R'",
    tips: [
      'Two corners already yellow? Hold one of them at the front-right before running Sune.',
      'This step only turns corners to face up; their side colors may still be in the wrong place.',
    ],
    view: {
      top: face('y', 'y', 'y', 'y', 'y', 'y', 'y', 'y', 'y'),
      front: face('x', 'g', 'x', 'g', 'g', 'g', 'g', 'g', 'g'),
      right: face('x', 'o', 'x', 'o', 'o', 'o', 'o', 'o', 'o'),
    },
  },
  {
    number: 6,
    title: 'Place the yellow corners',
    goal: 'Every yellow corner sits between the three centers whose colors it carries.',
    body: 'Look for a corner that is already in its correct spot — its three colors match the three faces it touches, even if twisted. Hold that corner at the front-right and run the algorithm. Repeat with the same corner held at the front-right until all four corners are in place.',
    algorithm: "U R U' L' U R' U' L",
    tips: [
      'If no corner is in the right spot, run the algorithm once from any angle — one will appear.',
      'The corners only need to be in the right place now; twisting them was step 5.',
    ],
    view: {
      top: face('y', 'y', 'y', 'y', 'y', 'y', 'y', 'y', 'y'),
      front: face('g', 'g', 'g', 'g', 'g', 'g', 'g', 'g', 'g'),
      right: face('o', 'o', 'o', 'o', 'o', 'o', 'o', 'o', 'o'),
    },
  },
  {
    number: 7,
    title: 'Place the yellow edges',
    goal: 'The cube is solved.',
    body: 'Find a yellow edge that is already solved and hold it at the back. Run the algorithm below. If no edge is solved, run it once from any angle to create one, then solve the remaining three edges from there.',
    algorithm: "R U' R U R U R U' R' U' R2",
    tips: [
      'The algorithm cycles the three remaining edges while keeping the back edge fixed.',
      'If the last layer is solved but one edge looks flipped, the cube was assembled wrong — twist that edge out and back in.',
    ],
    view: {
      top: face('y', 'y', 'y', 'y', 'y', 'y', 'y', 'y', 'y'),
      front: face('g', 'g', 'g', 'g', 'g', 'g', 'g', 'g', 'g'),
      right: face('o', 'o', 'o', 'o', 'o', 'o', 'o', 'o', 'o'),
    },
  },
];

/**
 * Hidden beginner's guide to solving a 3x3 Rubik's cube, reachable only from
 * the "Sonnet" word in the dashboard footer. Not linked from any navigation.
 */
@Component({
  selector: 'app-rubiks',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './rubiks.component.html',
  styleUrl: './rubiks.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RubiksComponent {
  /** The cube unfolded into a net, in the standard western color scheme. */
  readonly faces: CubeFace[] = [
    { key: 'U', label: 'Up', color: 'white', area: 'u' },
    { key: 'L', label: 'Left', color: 'orange', area: 'l' },
    { key: 'F', label: 'Front', color: 'green', area: 'f' },
    { key: 'R', label: 'Right', color: 'red', area: 'r' },
    { key: 'B', label: 'Back', color: 'blue', area: 'b' },
    { key: 'D', label: 'Down', color: 'yellow', area: 'd' },
  ];

  /** Sticker indices for a face's 3x3 grid. */
  readonly stickerIndices = [0, 1, 2, 3, 4, 5, 6, 7, 8];

  readonly notation: Notation[] = [
    { token: 'R', meaning: 'Right face, clockwise' },
    { token: "R'", meaning: 'Right face, counter-clockwise' },
    { token: 'R2', meaning: 'Right face, half turn (either way)' },
    { token: 'L', meaning: 'Left face' },
    { token: 'U', meaning: 'Up (top) face' },
    { token: 'D', meaning: 'Down (bottom) face' },
    { token: 'F', meaning: 'Front face, facing you' },
    { token: 'B', meaning: 'Back face' },
  ];

  readonly steps: Step[] = STEP_SEEDS.map((seed) => ({
    ...seed,
    stickers: buildCubeStickers(seed.view),
  }));

  /** Splits an algorithm into individual moves for the move chips. */
  moves(algorithm: string): string[] {
    return algorithm.split(' ').filter((move) => move.length > 0);
  }

  /** Sticker classes for a face's 3x3 grid: colored center, neutral rest. */
  stickerClass(face: CubeFace, index: number): string {
    return index === 4 ? `sticker sticker--${face.color}` : 'sticker';
  }
}
