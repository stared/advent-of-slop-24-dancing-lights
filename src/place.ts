// The lie of the land, in units of about 13 cm: a box of 12 by 8 with y up, sand in it, snow around it.
export const LX = 12;
export const LZ = 8;
export const RIM = 0.78; // top of the boards
export const SNOW = -0.5; // the ground outside

export type V3 = [number, number, number];

const hash = (x: number, y: number): number => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
export const noise = (x: number, y: number): number => {
  const i = Math.floor(x), j = Math.floor(y);
  let u = x - i, v = y - j;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Dunes as the wind left them: a long climb on one side, a short steep fall on the other. */
const shape = (x: number, z: number): number => {
  const u = x * 0.93 + z * 0.36, w = -x * 0.36 + z * 0.93;
  const s = u * 0.31 + 0.62 * noise(w * 0.34 + 7, u * 0.2 + 3) + 0.17 * Math.sin(w * 0.75 + 1);
  const p = s - Math.floor(s);
  const crest = p < 0.74 ? smooth(0, 1, (p / 0.74) * 0.5 + 0.5 * (p / 0.74) ** 1.6) : 1 - smooth(0, 1, (p - 0.74) / 0.26) ** 0.9;
  const size = 0.3 + 0.75 * noise(w * 0.42 + Math.floor(s) * 9.7, 4.2);
  const edge = Math.min(LX / 2 - Math.abs(x), LZ / 2 - Math.abs(z));
  const calm = 0.45 + 0.55 * smooth(0, 1.6, edge);
  return 0.2 + calm * (crest * size * 0.72 + 0.12 * noise(x * 0.8, z * 0.8)) + 0.012 * noise(x * 5, z * 5);
};

// Asked for thousands of times a frame, so worked out once, on a grid of 32 to a unit.
const GX = LX * 32, GZ = LZ * 32;
const heights = Float32Array.from({ length: (GX + 1) * (GZ + 1) }, (_, i) => shape((i % (GX + 1)) / 32 - LX / 2, Math.floor(i / (GX + 1)) / 32 - LZ / 2));
export const dune = (x: number, z: number): number => {
  const u = Math.min(GX - 0.001, Math.max(0, (x + LX / 2) * 32)), v = Math.min(GZ - 0.001, Math.max(0, (z + LZ / 2) * 32));
  const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, o = j * (GX + 1) + i;
  return (heights[o]! * (1 - f) + heights[o + 1]! * f) * (1 - g) + (heights[o + GX + 1]! * (1 - f) + heights[o + GX + 2]! * f) * g;
};

/** Places light comes from, for shading. The bulbs one sees are many more: each of these stands for a handful. */
export const LAMPS = 48;
