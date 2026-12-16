/** Sticker colors for the step diagrams; 'x' is an unsolved / unknown sticker. */
export type StickerKey = 'w' | 'y' | 'g' | 'b' | 'r' | 'o' | 'x';

/** The three visible faces of a cube shown in an isometric step diagram. */
export interface CubeView {
  top: StickerKey[];
  front: StickerKey[];
  right: StickerKey[];
}

/** One SVG polygon for a single sticker. */
export interface CubeSticker {
  points: string;
  fill: string;
}

type Point = [number, number];

const FILLS: Record<StickerKey, string> = {
  w: '#f2f5fa',
  y: '#ffd23f',
  g: '#2fbf71',
  b: '#3b82f6',
  r: '#ef4444',
  o: '#f97316',
  x: '#22364a',
};

/** Corner points in order: top-left, top-right, bottom-right, bottom-left. */
const TOP_FACE: [Point, Point, Point, Point] = [
  [60, 10],
  [110, 37],
  [60, 64],
  [10, 37],
];
const FRONT_FACE: [Point, Point, Point, Point] = [
  [10, 37],
  [60, 64],
  [60, 114],
  [10, 87],
];
const RIGHT_FACE: [Point, Point, Point, Point] = [
  [60, 64],
  [110, 37],
  [110, 87],
  [60, 114],
];

/** Fraction each sticker is shrunk toward its center to leave dark seams. */
const STICKER_SHRINK = 0.12;

/** Bilinear point on a quad for parameters u, v in [0, 1]. */
function quadPoint(
  corners: [Point, Point, Point, Point],
  u: number,
  v: number,
): Point {
  const [tl, tr, br, bl] = corners;
  const x =
    (1 - u) * (1 - v) * tl[0] +
    u * (1 - v) * tr[0] +
    u * v * br[0] +
    (1 - u) * v * bl[0];
  const y =
    (1 - u) * (1 - v) * tl[1] +
    u * (1 - v) * tr[1] +
    u * v * br[1] +
    (1 - u) * v * bl[1];
  return [x, y];
}

/** Builds the quadrilateral for one sticker cell (row, col) of a face. */
function stickerPoints(
  corners: [Point, Point, Point, Point],
  row: number,
  col: number,
): string {
  const u0 = col / 3;
  const u1 = (col + 1) / 3;
  const v0 = row / 3;
  const v1 = (row + 1) / 3;
  const quad = [
    quadPoint(corners, u0, v0),
    quadPoint(corners, u1, v0),
    quadPoint(corners, u1, v1),
    quadPoint(corners, u0, v1),
  ];
  const cx = quad.reduce((sum, p) => sum + p[0], 0) / 4;
  const cy = quad.reduce((sum, p) => sum + p[1], 0) / 4;
  return quad
    .map(([x, y]) => {
      const sx = cx + (x - cx) * (1 - STICKER_SHRINK);
      const sy = cy + (y - cy) * (1 - STICKER_SHRINK);
      return `${sx.toFixed(2)},${sy.toFixed(2)}`;
    })
    .join(' ');
}

/**
 * Turns a three-face cube view into SVG sticker polygons for the step
 * diagrams. Each face has 9 colors, row-major from top-left.
 */
export function buildCubeStickers(view: CubeView): CubeSticker[] {
  const faces: {
    corners: [Point, Point, Point, Point];
    colors: StickerKey[];
  }[] = [
    { corners: TOP_FACE, colors: view.top },
    { corners: FRONT_FACE, colors: view.front },
    { corners: RIGHT_FACE, colors: view.right },
  ];

  const stickers: CubeSticker[] = [];
  for (const { corners, colors } of faces) {
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        stickers.push({
          points: stickerPoints(corners, row, col),
          fill: FILLS[colors[row * 3 + col]],
        });
      }
    }
  }
  return stickers;
}
