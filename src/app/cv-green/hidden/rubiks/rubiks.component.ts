import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  NgZone,
  inject,
  viewChildren,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { CubeFaces, ParsedMove, StickerKey } from './rubiks-cube';
import {
  STAGGER_MS,
  StepAnimation,
  buildAnimation,
  sampleAnimation,
} from './rubiks-animation';
import { drawCube } from './rubiks-render';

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
  /** Full cube state after the step. */
  cube: CubeFaces;
  /** Moves that turn the pre-step state into `cube`. */
  demo?: string[];
}

interface Step extends StepSeed {
  animation: StepAnimation;
}

interface CanvasSize {
  width: number;
  height: number;
  dpr: number;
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

const WHITE = face('w', 'w', 'w', 'w', 'w', 'w', 'w', 'w', 'w');
const YELLOW = face('y', 'y', 'y', 'y', 'y', 'y', 'y', 'y', 'y');
const GREEN = face('g', 'g', 'g', 'g', 'g', 'g', 'g', 'g', 'g');
const BLUE = face('b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b');
const RED = face('r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r');
const ORANGE = face('o', 'o', 'o', 'o', 'o', 'o', 'o', 'o', 'o');

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Diagrams show the top, front and right faces.
 * Steps 1–2 hold white on top, green in front → red is on the right.
 * Steps 3–7 hold yellow on top, green in front → orange is on the right,
 * since yellow is opposite white and red is opposite orange.
 * Grey stickers mark unsolved pieces: the last-layer edges stay grey until
 * step 7, because steps 4–6 only orient or place the corners.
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
    demo: ['F2'],
    cube: {
      U: face('x', 'w', 'x', 'w', 'w', 'w', 'x', 'w', 'x'),
      D: face('x', 'x', 'x', 'x', 'y', 'x', 'x', 'x', 'x'),
      F: face('x', 'g', 'x', 'x', 'g', 'x', 'x', 'x', 'x'),
      B: face('x', 'b', 'x', 'x', 'b', 'x', 'x', 'x', 'x'),
      L: face('x', 'o', 'x', 'x', 'o', 'x', 'x', 'x', 'x'),
      R: face('x', 'r', 'x', 'x', 'r', 'x', 'x', 'x', 'x'),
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
    cube: {
      U: WHITE,
      D: face('x', 'x', 'x', 'x', 'y', 'x', 'x', 'x', 'x'),
      F: face('g', 'g', 'g', 'x', 'g', 'x', 'x', 'x', 'x'),
      B: face('b', 'b', 'b', 'x', 'b', 'x', 'x', 'x', 'x'),
      L: face('o', 'o', 'o', 'x', 'o', 'x', 'x', 'x', 'x'),
      R: face('r', 'r', 'r', 'x', 'r', 'x', 'x', 'x', 'x'),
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
    cube: {
      U: face('x', 'x', 'x', 'x', 'y', 'x', 'x', 'x', 'x'),
      D: WHITE,
      F: face('x', 'x', 'x', 'g', 'g', 'g', 'g', 'g', 'g'),
      B: face('x', 'x', 'x', 'b', 'b', 'b', 'b', 'b', 'b'),
      L: face('x', 'x', 'x', 'r', 'r', 'r', 'r', 'r', 'r'),
      R: face('x', 'x', 'x', 'o', 'o', 'o', 'o', 'o', 'o'),
    },
  },
  {
    number: 4,
    title: 'The yellow cross',
    goal: 'A yellow plus on top — the yellow edges all face up, corners still unsolved.',
    body: 'Flip the cube so yellow is on top. The yellow edges form one of four shapes: a dot, a small L, a line, or a cross. Hold the shape as noted below and run the algorithm, then look again — dot becomes L, L becomes line, line becomes cross.',
    algorithm: "F R U R' U' F'",
    tips: [
      'Dot: hold any side facing you. L: hold the L in the top-left corner. Line: hold the line horizontally.',
      'Never rotate the whole cube mid-algorithm — only the top layer turns between repeats.',
    ],
    cube: {
      U: face('x', 'y', 'x', 'y', 'y', 'y', 'x', 'y', 'x'),
      D: WHITE,
      F: face('x', 'x', 'x', 'g', 'g', 'g', 'g', 'g', 'g'),
      B: face('x', 'x', 'x', 'b', 'b', 'b', 'b', 'b', 'b'),
      L: face('x', 'x', 'x', 'r', 'r', 'r', 'r', 'r', 'r'),
      R: face('x', 'x', 'x', 'o', 'o', 'o', 'o', 'o', 'o'),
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
    cube: {
      U: YELLOW,
      D: WHITE,
      F: face('x', 'x', 'x', 'g', 'g', 'g', 'g', 'g', 'g'),
      B: face('x', 'x', 'x', 'b', 'b', 'b', 'b', 'b', 'b'),
      L: face('x', 'x', 'x', 'r', 'r', 'r', 'r', 'r', 'r'),
      R: face('x', 'x', 'x', 'o', 'o', 'o', 'o', 'o', 'o'),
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
    cube: {
      U: YELLOW,
      D: WHITE,
      F: face('g', 'x', 'g', 'g', 'g', 'g', 'g', 'g', 'g'),
      B: face('b', 'x', 'b', 'b', 'b', 'b', 'b', 'b', 'b'),
      L: face('r', 'x', 'r', 'r', 'r', 'r', 'r', 'r', 'r'),
      R: face('o', 'x', 'o', 'o', 'o', 'o', 'o', 'o', 'o'),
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
    cube: {
      U: YELLOW,
      D: WHITE,
      F: GREEN,
      B: BLUE,
      L: RED,
      R: ORANGE,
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
export class RubiksComponent implements AfterViewInit {
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private readonly canvases =
    viewChildren<ElementRef<HTMLCanvasElement>>('cubeCanvas');
  private readonly reducedMotion =
    window.matchMedia(REDUCED_MOTION_QUERY).matches;
  private sizes = new WeakMap<HTMLCanvasElement, CanvasSize>();
  private contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
  private raf = 0;
  private startedAt = 0;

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

  readonly steps: Step[] = STEP_SEEDS.map((seed, index) => ({
    ...seed,
    animation: buildAnimation(seed.cube, demoTokens(seed), index * STAGGER_MS),
  }));

  ngAfterViewInit(): void {
    window.addEventListener('resize', this.onResize);
    this.destroyRef.onDestroy(() => {
      window.removeEventListener('resize', this.onResize);
      if (this.raf) cancelAnimationFrame(this.raf);
    });

    if (this.reducedMotion) {
      this.steps.forEach((step, index) => {
        const ref = this.canvases()[index];
        if (ref) this.render(ref.nativeElement, step.cube);
      });
      return;
    }

    this.startLoop();
  }

  /** Splits an algorithm into individual moves for the move chips. */
  moves(algorithm: string): string[] {
    return algorithm.split(' ').filter((move) => move.length > 0);
  }

  /** Sticker classes for a face's 3x3 grid: colored center, neutral rest. */
  stickerClass(face: CubeFace, index: number): string {
    return index === 4 ? `sticker sticker--${face.color}` : 'sticker';
  }

  private startLoop(): void {
    this.zone.runOutsideAngular(() => {
      const frame = (now: number) => {
        if (this.startedAt === 0) this.startedAt = now;
        this.draw(now - this.startedAt);
        this.raf = requestAnimationFrame(frame);
      };
      this.raf = requestAnimationFrame(frame);
    });
  }

  private draw(elapsedMs: number): void {
    this.canvases().forEach((ref, index) => {
      const step = this.steps[index];
      if (!step) return;
      const frame = sampleAnimation(step.animation, elapsedMs);
      this.render(ref.nativeElement, frame.cube, frame.turn);
    });
  }

  private render(
    canvas: HTMLCanvasElement,
    cube: CubeFaces,
    turn?: ParsedMove,
  ): void {
    const size = this.sizeOf(canvas);
    const context = this.contextOf(canvas);
    if (!context) return;
    context.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    drawCube(context, cube, size.width, size.height, turn);
  }

  private sizeOf(canvas: HTMLCanvasElement): CanvasSize {
    const cached = this.sizes.get(canvas);
    if (cached) return cached;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width || 112));
    const height = Math.max(1, Math.round(rect.height || 112));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const size = { width, height, dpr };
    this.sizes.set(canvas, size);
    return size;
  }

  private contextOf(
    canvas: HTMLCanvasElement,
  ): CanvasRenderingContext2D | null {
    const cached = this.contexts.get(canvas);
    if (cached) return cached;
    const context = canvas.getContext('2d');
    if (!context) return null;
    this.contexts.set(canvas, context);
    return context;
  }

  private readonly onResize = (): void => {
    this.sizes = new WeakMap();
    this.contexts = new WeakMap();
    if (!this.reducedMotion) return;
    this.steps.forEach((step, index) => {
      const ref = this.canvases()[index];
      if (ref) this.render(ref.nativeElement, step.cube);
    });
  };
}

/** Moves shown in a step's preview: its demo, or the moves of its algorithm. */
function demoTokens(seed: StepSeed): string[] {
  if (seed.demo) return seed.demo;
  if (!seed.algorithm) return [];
  return seed.algorithm.split(' ').filter((move) => move.length > 0);
}
