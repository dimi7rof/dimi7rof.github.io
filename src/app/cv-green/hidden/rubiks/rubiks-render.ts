/**
 * Canvas renderer for the step cubes: an axonometric view of the top, front
 * and right faces, with an optional in-progress face turn.
 */

import {
  CubeFaces,
  FILLS,
  ParsedMove,
  STICKER_SLOTS,
  Vec3,
  rotateVec,
} from './rubiks-cube';

/** Camera direction; the camera looks from (1, 1, 1) towards the origin. */
const VIEW: Vec3 = [1, 1, 1];
const LIGHT = normalize([-0.4, 1, 0.6]);
const COS30 = Math.cos(Math.PI / 6);
const BODY = '#0f1b27';
/** Half the cube's edge; the body spans -HALF..HALF on every axis. */
const HALF = 1.5;
/** Boundary between the middle layer and a turned outer layer. */
const LAYER_EDGE = 0.5;
/**
 * Square canvases are divided by this so a turning layer stays inside the
 * frame at every angle; its farthest point is about 3.14 cube units out.
 */
const FRAME_UNITS = 6.6;

interface BoxFace {
  normal: Vec3;
  corners: Vec3[];
}

interface Quad {
  points: [number, number][];
  fill: string;
  depth: number;
}

/** A solid slab of the cube body, drawn in back-to-front order. */
interface Slab {
  min: Vec3;
  max: Vec3;
  /** True for the layer that rotates during a turn. */
  moving: boolean;
}

/**
 * Draws `faces` into the canvas, scaled to the given CSS size. When `turn` is
 * present the layer it names is drawn part-way through the rotation.
 */
export function drawCube(
  context: CanvasRenderingContext2D,
  faces: CubeFaces,
  width: number,
  height: number,
  turn?: ParsedMove,
): void {
  context.clearRect(0, 0, width, height);

  const scale = Math.min(width, height) / FRAME_UNITS;
  const cx = width / 2;
  const cy = height / 2;

  for (const slab of slabsFor(turn)) {
    drawSlab(context, faces, slab, turn, cx, cy, scale);
  }
}

/**
 * One slab for a resting cube, or the turned layer and the remaining two
 * layers. While turning, the positive-axis slab is nearer the camera, so it
 * is drawn last.
 */
function slabsFor(turn?: ParsedMove): Slab[] {
  const whole: Slab = {
    min: [-HALF, -HALF, -HALF],
    max: [HALF, HALF, HALF],
    moving: false,
  };
  if (!turn) return [whole];

  const still: Slab = {
    min: [-HALF, -HALF, -HALF],
    max: [HALF, HALF, HALF],
    moving: false,
  };
  const moving: Slab = {
    min: [-HALF, -HALF, -HALF],
    max: [HALF, HALF, HALF],
    moving: true,
  };
  const axis = turn.axis;
  if (turn.layer === 1) {
    still.max[axis] = LAYER_EDGE;
    moving.min[axis] = LAYER_EDGE;
    return [still, moving];
  }
  still.min[axis] = -LAYER_EDGE;
  moving.max[axis] = -LAYER_EDGE;
  return [moving, still];
}

function drawSlab(
  context: CanvasRenderingContext2D,
  faces: CubeFaces,
  slab: Slab,
  turn: ParsedMove | undefined,
  cx: number,
  cy: number,
  scale: number,
): void {
  const activeTurn = slab.moving ? turn : undefined;
  const rotate = (vector: Vec3): Vec3 =>
    activeTurn ? rotateVec(vector, activeTurn.axis, activeTurn.angle) : vector;

  const boxFaces = boxFacesOf(slab).map((face) => {
    const corners = face.corners.map(rotate);
    return {
      corners,
      fill: bodyFill(rotate(face.normal)),
      depth: depthOf(centroid(corners)),
    };
  });
  boxFaces.sort((a, b) => a.depth - b.depth);
  for (const face of boxFaces) {
    fillPolygon(
      context,
      face.corners.map((corner) => project(corner, cx, cy, scale)),
      face.fill,
    );
  }

  const quads: Quad[] = [];
  for (const slot of STICKER_SLOTS) {
    const inTurnedLayer =
      turn !== undefined && slot.center[turn.axis] * turn.layer > LAYER_EDGE;
    if (inTurnedLayer !== slab.moving) continue;

    const normal = rotate(slot.normal);
    if (dot(normal, VIEW) <= 0) continue;
    const center = rotate(slot.center);
    quads.push({
      points: slot.corners
        .map(rotate)
        .map((corner) => project(corner, cx, cy, scale)),
      fill: shade(FILLS[faces[slot.face][slot.index]], normal),
      depth: depthOf(center),
    });
  }
  quads.sort((a, b) => a.depth - b.depth);
  for (const quad of quads) {
    fillPolygon(context, quad.points, quad.fill);
  }
}

/** The six faces of a slab's box, each with an outward unit normal. */
function boxFacesOf({ min, max }: Slab): BoxFace[] {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  return [
    {
      normal: [-1, 0, 0],
      corners: [
        [x0, y0, z0],
        [x0, y1, z0],
        [x0, y1, z1],
        [x0, y0, z1],
      ],
    },
    {
      normal: [1, 0, 0],
      corners: [
        [x1, y0, z0],
        [x1, y0, z1],
        [x1, y1, z1],
        [x1, y1, z0],
      ],
    },
    {
      normal: [0, -1, 0],
      corners: [
        [x0, y0, z0],
        [x0, y0, z1],
        [x1, y0, z1],
        [x1, y0, z0],
      ],
    },
    {
      normal: [0, 1, 0],
      corners: [
        [x0, y1, z0],
        [x1, y1, z0],
        [x1, y1, z1],
        [x0, y1, z1],
      ],
    },
    {
      normal: [0, 0, -1],
      corners: [
        [x0, y0, z0],
        [x1, y0, z0],
        [x1, y1, z0],
        [x0, y1, z0],
      ],
    },
    {
      normal: [0, 0, 1],
      corners: [
        [x0, y0, z1],
        [x0, y1, z1],
        [x1, y1, z1],
        [x1, y0, z1],
      ],
    },
  ];
}

/** Axonometric projection used by the original step diagrams. */
function project(
  [x, y, z]: Vec3,
  cx: number,
  cy: number,
  scale: number,
): [number, number] {
  return [cx + (x - z) * COS30 * scale, cy + ((x + z) * 0.5 - y) * scale];
}

/** Directional shading keeps the three visible faces distinguishable. */
function shade(hex: string, normal: Vec3): string {
  const lambert = Math.max(0, dot(normal, LIGHT));
  return scaleHex(hex, 0.86 + 0.14 * lambert);
}

function bodyFill(normal: Vec3): string {
  const lambert = Math.max(0, dot(normal, LIGHT));
  return scaleHex(BODY, 0.85 + 0.45 * lambert);
}

function scaleHex(hex: string, factor: number): string {
  const value = parseInt(hex.slice(1), 16);
  const red = Math.min(255, Math.round(((value >> 16) & 0xff) * factor));
  const green = Math.min(255, Math.round(((value >> 8) & 0xff) * factor));
  const blue = Math.min(255, Math.round((value & 0xff) * factor));
  return `rgb(${red}, ${green}, ${blue})`;
}

function fillPolygon(
  context: CanvasRenderingContext2D,
  points: readonly [number, number][],
  fill: string,
): void {
  context.fillStyle = fill;
  context.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  context.closePath();
  context.fill();
}

function centroid(points: readonly Vec3[]): Vec3 {
  const total: Vec3 = [0, 0, 0];
  for (const point of points) {
    total[0] += point[0];
    total[1] += point[1];
    total[2] += point[2];
  }
  const count = Math.max(1, points.length);
  return [total[0] / count, total[1] / count, total[2] / count];
}

function depthOf(point: Vec3): number {
  return dot(point, VIEW);
}

function normalize([x, y, z]: Vec3): Vec3 {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
