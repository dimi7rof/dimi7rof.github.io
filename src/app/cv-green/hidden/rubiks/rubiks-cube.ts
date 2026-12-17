/**
 * Pure 3×3 cube model: sticker state, face turns, and the 3D sticker geometry
 * shared by the step renderer. No DOM, no Angular, no timers.
 */

/** Sticker colors for the diagrams; 'x' is an unsolved / unknown sticker. */
export type StickerKey = 'w' | 'y' | 'g' | 'b' | 'r' | 'o' | 'x';

/** Cube faces relative to the current hold. */
export type FaceKey = 'U' | 'D' | 'F' | 'B' | 'L' | 'R';

/** Six faces, each nine stickers row-major as seen from outside the cube. */
export type CubeFaces = Record<FaceKey, StickerKey[]>;

export const FACE_KEYS: readonly FaceKey[] = ['U', 'D', 'F', 'B', 'L', 'R'];

/** Sticker fills, matching the net's CSS palette. */
export const FILLS: Record<StickerKey, string> = {
  w: '#f2f5fa',
  y: '#ffd23f',
  g: '#2fbf71',
  b: '#3b82f6',
  r: '#ef4444',
  o: '#f97316',
  x: '#22364a',
};

export type Vec3 = [number, number, number];

/** A quarter-turn or half-turn on one face. */
export interface ParsedMove {
  /** 0 = x, 1 = y, 2 = z. */
  axis: 0 | 1 | 2;
  /** +1 for the positive half of the axis, -1 for the negative half. */
  layer: 1 | -1;
  /** Signed rotation in radians. */
  angle: number;
}

/**
 * Clockwise turn of each face as seen from outside it. With x right, y up and
 * z front, clockwise is a negative right-hand rotation about the face's axis.
 */
const MOVE_SPECS: Record<
  FaceKey,
  { axis: 0 | 1 | 2; layer: 1 | -1; sign: 1 | -1 }
> = {
  U: { axis: 1, layer: 1, sign: -1 },
  D: { axis: 1, layer: -1, sign: 1 },
  R: { axis: 0, layer: 1, sign: -1 },
  L: { axis: 0, layer: -1, sign: 1 },
  F: { axis: 2, layer: 1, sign: -1 },
  B: { axis: 2, layer: -1, sign: 1 },
};

/** Parses a move token such as "R", "R'" or "R2". */
export function parseMove(token: string): ParsedMove {
  const face = token[0] as FaceKey;
  const spec = MOVE_SPECS[face];
  if (!spec) throw new Error(`Unknown cube move: ${token}`);
  const suffix = token.slice(1);
  const turns = suffix === '2' ? 2 : 1;
  const direction = suffix === "'" ? -1 : 1;
  return {
    axis: spec.axis,
    layer: spec.layer,
    angle: spec.sign * direction * turns * (Math.PI / 2),
  };
}

export function parseMoves(tokens: readonly string[]): ParsedMove[] {
  return tokens.map(parseMove);
}

export function invertMove(move: ParsedMove): ParsedMove {
  return { ...move, angle: -move.angle };
}

/** The moves that undo `moves`, in the order they must be applied. */
export function invertMoves(moves: readonly ParsedMove[]): ParsedMove[] {
  return moves.slice().reverse().map(invertMove);
}

export function cloneFaces(faces: CubeFaces): CubeFaces {
  return {
    U: [...faces.U],
    D: [...faces.D],
    F: [...faces.F],
    B: [...faces.B],
    L: [...faces.L],
    R: [...faces.R],
  };
}

/** Rotates a vector by `angle` radians around the x, y or z axis. */
export function rotateVec(
  [x, y, z]: Vec3,
  axis: 0 | 1 | 2,
  angle: number,
): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (axis === 0) return [x, y * c - z * s, y * s + z * c];
  if (axis === 1) return [x * c + z * s, y, -x * s + z * c];
  return [x * c - y * s, x * s + y * c, z];
}

/** Unit normal and the two in-face axes of each face. */
const FACE_GEOMETRY: Record<
  FaceKey,
  {
    normal: Vec3;
    center: (row: number, col: number) => Vec3;
    u: Vec3;
    v: Vec3;
  }
> = {
  U: {
    normal: [0, 1, 0],
    center: (row, col) => [col - 1, 1.5, row - 1],
    u: [1, 0, 0],
    v: [0, 0, 1],
  },
  D: {
    normal: [0, -1, 0],
    center: (row, col) => [col - 1, -1.5, 1 - row],
    u: [1, 0, 0],
    v: [0, 0, -1],
  },
  F: {
    normal: [0, 0, 1],
    center: (row, col) => [col - 1, 1 - row, 1.5],
    u: [1, 0, 0],
    v: [0, -1, 0],
  },
  B: {
    normal: [0, 0, -1],
    center: (row, col) => [1 - col, 1 - row, -1.5],
    u: [-1, 0, 0],
    v: [0, -1, 0],
  },
  R: {
    normal: [1, 0, 0],
    center: (row, col) => [1.5, 1 - row, 1 - col],
    u: [0, 0, -1],
    v: [0, -1, 0],
  },
  L: {
    normal: [-1, 0, 0],
    center: (row, col) => [-1.5, 1 - row, col - 1],
    u: [0, 0, 1],
    v: [0, -1, 0],
  },
};

/** Half-size of a sticker quad; leaves a seam between stickers. */
const STICKER_HALF = 0.44;

export interface StickerSlot {
  face: FaceKey;
  /** 0–8, row-major. */
  index: number;
  center: Vec3;
  normal: Vec3;
  /** Four corners, counter-clockwise as seen from outside. */
  corners: Vec3[];
}

export const STICKER_SLOTS: readonly StickerSlot[] = buildSlots();

function buildSlots(): StickerSlot[] {
  const slots: StickerSlot[] = [];
  for (const face of FACE_KEYS) {
    const geometry = FACE_GEOMETRY[face];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const center = geometry.center(row, col);
        const corners: Vec3[] = [];
        for (const [u, v] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ] as const) {
          corners.push([
            center[0] + (geometry.u[0] * u + geometry.v[0] * v) * STICKER_HALF,
            center[1] + (geometry.u[1] * u + geometry.v[1] * v) * STICKER_HALF,
            center[2] + (geometry.u[2] * u + geometry.v[2] * v) * STICKER_HALF,
          ]);
        }
        slots.push({
          face,
          index: row * 3 + col,
          center,
          normal: geometry.normal,
          corners,
        });
      }
    }
  }
  return slots;
}

function slotKey(center: Vec3, normal: Vec3): string {
  return [...center, ...normal]
    .map((value) => Math.round(value * 1000))
    .join(',');
}

const SLOT_INDEX_BY_KEY = new Map<string, number>(
  STICKER_SLOTS.map((slot, index) => [
    slotKey(slot.center, slot.normal),
    index,
  ]),
);

/** Applies one parsed move, returning a new sticker state. */
export function applyMove(faces: CubeFaces, move: ParsedMove): CubeFaces {
  const next = cloneFaces(faces);
  for (const slot of STICKER_SLOTS) {
    if (slot.center[move.axis] * move.layer <= 0.5) continue;
    const center = rotateVec(slot.center, move.axis, move.angle);
    const normal = rotateVec(slot.normal, move.axis, move.angle);
    const destination = SLOT_INDEX_BY_KEY.get(slotKey(center, normal));
    if (destination === undefined) {
      throw new Error('Cube geometry does not map a turned sticker to a slot');
    }
    const target = STICKER_SLOTS[destination];
    next[target.face][target.index] = faces[slot.face][slot.index];
  }
  return next;
}

/** Applies moves in order, returning a new sticker state. */
export function applyMoves(
  faces: CubeFaces,
  moves: readonly ParsedMove[],
): CubeFaces {
  return moves.reduce(applyMove, faces);
}
