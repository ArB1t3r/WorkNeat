import type { RelativeFrame } from "../types/layout";

function tile(label: string, x: number, y: number, width: number, height: number) {
  return { label, frame: { x, y, width, height } };
}

export const halves = [
  tile("Left half", 0, 0, 0.5, 1),
  tile("Right half", 0.5, 0, 0.5, 1),
  tile("Top half", 0, 0, 1, 0.5),
  tile("Bottom half", 0, 0.5, 1, 0.5),
];
export const quarters = [
  tile("Top left", 0, 0, 0.5, 0.5),
  tile("Top right", 0.5, 0, 0.5, 0.5),
  tile("Bottom left", 0, 0.5, 0.5, 0.5),
  tile("Bottom right", 0.5, 0.5, 0.5, 0.5),
];
export const maximize = tile("Maximize", 0, 0, 1, 1);

export function thirds(portrait: boolean) {
  const labels = portrait ? ["Top", "Middle", "Bottom"] : ["Left", "Center", "Right"];
  return [
    [0, 1],
    [1, 1],
    [2, 1],
    [0, 2],
    [1, 2],
  ].map(([start, size]) => {
    const label = size === 1 ? labels[start] + " third" : labels[start * 2] + " two thirds";
    return portrait
      ? tile(label, 0, start / 3, 1, size / 3)
      : tile(label, start / 3, 0, size / 3, 1);
  });
}

export function center(frame: RelativeFrame) {
  return tile("Center", (1 - frame.width) / 2, (1 - frame.height) / 2, frame.width, frame.height);
}

// Hit testing uses canvas pixels so the activation band stays easy to reach at any scale.
export function edgeTile(x: number, y: number, width: number, height: number) {
  const band = Math.min(18, width * 0.1, height * 0.1);
  const side = x <= band || x >= width - band;
  const top = y <= band;
  const bottom = y >= height - band;
  if (!side && !top && !bottom) return null;

  const u = x / width,
    v = y / height;
  if ((u < 0.14 || u > 0.86) && (v < 0.18 || v > 0.82)) {
    return quarters[(v > 0.5 ? 2 : 0) + (u > 0.5 ? 1 : 0)];
  }
  if (top) return maximize;
  const portrait = height > width;
  if (portrait ? bottom : side) return halves[u < 0.5 ? 0 : 1];

  // Slide along the edge to expand a third to two thirds.
  const t = portrait ? v : u;
  return thirds(portrait)[t < 0.28 ? 0 : t < 0.4 ? 3 : t < 0.6 ? 1 : t < 0.72 ? 4 : 2];
}
