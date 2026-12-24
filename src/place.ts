import { BANDS } from './ears';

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
export const dune = (x: number, z: number): number => {
  const u = x * 0.93 + z * 0.36, w = -x * 0.36 + z * 0.93;
  const s = u * 0.31 + 0.62 * noise(w * 0.34 + 7, u * 0.2 + 3) + 0.17 * Math.sin(w * 0.75 + 1);
  const p = s - Math.floor(s);
  const crest = p < 0.74 ? smooth(0, 1, (p / 0.74) * 0.5 + 0.5 * (p / 0.74) ** 1.6) : 1 - smooth(0, 1, (p - 0.74) / 0.26) ** 0.9;
  const size = 0.3 + 0.75 * noise(w * 0.42 + Math.floor(s) * 9.7, 4.2);
  const edge = Math.min(LX / 2 - Math.abs(x), LZ / 2 - Math.abs(z));
  const calm = 0.45 + 0.55 * smooth(0, 1.6, edge);
  return 0.2 + calm * (crest * size * 0.72 + 0.12 * noise(x * 0.8, z * 0.8)) + 0.012 * noise(x * 5, z * 5);
};

export type Bulb = { at: V3; down: V3; hue: number; band: number; delay: number };
export type Lights = { bulbs: Bulb[]; wires: V3[][]; poles: V3[]; buried: { from: number; path: V3[] } };

export const HANGING = 32;
export const BURIED = 16;
export const BULBS = HANGING + BURIED;

/**
 * Two strings. One hangs over the sides and the back of the box and lies on the front board: that one is frequency, low
 * on the left, high on the right. The other lies in the sand, and that one is time: loudness runs along it.
 */
export const strings = (): Lights => {
  const x = LX / 2 + 0.16, z = LZ / 2 + 0.16;
  const poles: V3[] = [[-x, 1.75, z * 0.1], [-x, 2.75, -z], [-x * 0.33, 2.5, -z], [x * 0.33, 2.6, -z], [x, 2.75, -z], [x, 1.75, z * 0.1]];
  const hooks: V3[] = [[-x, RIM + 0.12, z], ...poles, [x, RIM + 0.12, z]];
  const wire: V3[] = [];
  for (let i = 0; i + 1 < hooks.length; i++) {
    const a = hooks[i]!, b = hooks[i + 1]!;
    const span = Math.hypot(b[0] - a[0], b[2] - a[2]);
    for (let k = 0; k < 24; k++) {
      const t = k / 24;
      wire.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - 0.42 * span * 0.62 * t * (1 - t), a[2] + (b[2] - a[2]) * t]);
    }
  }
  wire.push(hooks[hooks.length - 1]!);
  const front: V3[] = [];
  for (let k = 0; k <= 90; k++) {
    const t = k / 90;
    front.push([-x + 2 * x * t, RIM + 0.13 + 0.02 * Math.sin(k * 1.7), z + 0.09 * Math.sin(t * 37) - 0.03]);
  }

  const bulbs: Bulb[] = [];
  const along = (path: V3[], t: number): V3 => {
    const lengths = [0];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1]!, b = path[i]!;
      lengths.push(lengths[i - 1]! + Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
    const want = t * lengths[lengths.length - 1]!;
    let i = 1;
    while (i < path.length - 1 && lengths[i]! < want) i++;
    const f = (want - lengths[i - 1]!) / (lengths[i]! - lengths[i - 1]!);
    const a = path[i - 1]!, b = path[i]!;
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  };
  for (let i = 0; i < 21; i++) {
    const at = along(wire, (i + 0.5) / 21);
    bulbs.push({ at, down: [0, -1, 0], hue: i % 5, band: (i / 20) * (BANDS - 1), delay: -1 });
  }
  for (let i = 0; i < 11; i++) {
    const at = along(front, (i + 0.5) / 11);
    const side = i % 2 ? 1 : -1;
    bulbs.push({ at, down: [0.35 * side, -0.12, 0.8], hue: (i * 2 + 1) % 5, band: (i / 10) * (BANDS - 1), delay: -1 });
  }
  const path: V3[] = [];
  for (let k = 0; k <= 128; k++) {
    const t = k / 128;
    const px = -5.75 + 11.5 * t;
    const pz = 1.5 * Math.sin(t * 7.4 + 0.5) + 0.55 * Math.sin(t * 17) + 0.6;
    path.push([px, dune(px, pz) + 0.015, pz]);
  }
  for (let i = 0; i < BURIED; i++) {
    const at = path[4 + i * 8]!;
    const a = i * 2.4;
    bulbs.push({ at: [...at], down: [Math.cos(a) * 0.9, 0.25, Math.sin(a) * 0.9], hue: (i * 3) % 5, band: -1, delay: i * 0.055 });
  }
  for (const b of bulbs) b.at = [b.at[0] + b.down[0] * 0.115, b.at[1] + b.down[1] * 0.115, b.at[2] + b.down[2] * 0.115];
  return { bulbs, wires: [wire, front], poles, buried: { from: HANGING, path } };
};
