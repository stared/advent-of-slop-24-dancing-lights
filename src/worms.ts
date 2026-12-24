import { bandHz, ease, hzBand, type Ears } from './ears';
import { dune, LX, LZ, type V3 } from './place';

// Fifteen worms, each with an ear for its own part of the spectrum: the longer the worm, the lower the notes it hears.
// A worm swims (its body follows where its head has been), leaps, or stands in a hole and dances.

export const WORMS = 15;
export const NODES = 64;
const TRAIL = 360;

const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const turn = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

const SIZES: [radius: number, length: number][] = [
  [0.43, 7.6], [0.3, 5.6], [0.25, 4.8],
  [0.19, 3.6], [0.165, 3.2], [0.145, 2.9], [0.125, 2.6],
  [0.105, 2.1], [0.095, 1.9], [0.088, 1.8], [0.08, 1.65], [0.073, 1.5], [0.067, 1.4], [0.06, 1.25], [0.055, 1.15],
];

type State = 'sleep' | 'swim' | 'leap' | 'dive' | 'dance' | 'swallow';

export type Thumper = { x: number; z: number; y: number; age: number; eaten: boolean; drop: number };
export type Splash = (x: number, y: number, z: number, radius: number, strength: number, vx: number, vz: number) => void;

export class Worm {
  state: State = 'sleep';
  level = 0; // how loud its own part of the spectrum is
  open = 0;
  shown = 0; // share of it above the sand
  stir = 0; // seconds it moves for no reason at all
  readonly band: number;
  readonly hz: number;
  x: number;
  z: number;
  y = -3;
  heading = Math.random() * 7;
  hunting = false;
  private readonly trail = new Float32Array(TRAIL * 3);
  private readonly gap: number;
  private ahead = 0;
  private speed = 0;
  private clock = 0;
  private rest = 0;
  private leapt = 0;
  private base = 0;
  up = 0;
  private upSpeed = 0;
  private lean = 0;
  private phase = Math.random() * 6.28;
  private side = 0;
  readonly nodes = new Float32Array(NODES * 3);

  constructor(readonly index: number, readonly r: number, readonly length: number) {
    this.gap = (length * 1.05) / (TRAIL - 2);
    this.band = 3 + (index / (WORMS - 1)) ** 0.85 * 38;
    this.hz = bandHz(this.band);
    const a = index * 2.4 + 0.6;
    const d = Math.sqrt((index + 0.5) / WORMS);
    this.x = Math.cos(a) * d * (LX / 2 - 1.2);
    this.z = Math.sin(a) * d * (LZ / 2 - 1);
    this.bury();
  }

  private bury(): void {
    // Straight down below the hole.
    this.y = dune(this.x, this.z) - this.r * 2.4;
    for (let i = 0; i < TRAIL; i++) {
      this.trail[i * 3] = this.x;
      this.trail[i * 3 + 1] = this.y - i * this.gap;
      this.trail[i * 3 + 2] = this.z;
    }
    this.ahead = 0;
  }

  private go(state: State): void {
    this.state = state;
    this.clock = 0;
  }

  private free(x: number, z: number, margin: number): boolean {
    return Math.abs(x) < LX / 2 - margin && Math.abs(z) < LZ / 2 - margin;
  }

  update(dt: number, ears: Ears, flock: Worm[], camera: number, thumper: Thumper | null, splash: Splash): void {
    this.clock += dt;
    this.rest -= dt;
    this.stir = Math.max(0, this.stir - dt);

    let own = 0;
    for (let i = -2; i <= 2; i++) own = Math.max(own, (ears.bands[Math.round(this.band) + i] ?? 0) * (1 - Math.abs(i) * 0.12));
    // One clear voice: the worms near its note stand out, wherever the overtones fall.
    const near = ears.pitch > 0 ? Math.exp(-(((hzBand(ears.pitch) - this.band) / 6) ** 2)) : 0;
    own = Math.max(own * (1 - 0.35 * ears.voiced), near * ears.voiced * clamp(ears.loud * 1.8));
    own *= clamp(ears.loud * 5) * (1 - ears.hush);
    this.level = mix(this.level, own, ease(dt, own > this.level ? 0.05 + this.r * 0.25 : 0.3 + this.r));

    const big = this.r / 0.43;
    const wake = this.level > 0.3 && ears.energy > 0.05;
    const drowsy = this.level < 0.1 || ears.hush > 0.8;
    const onset = big > 0.5 ? ears.bass.hit : big > 0.25 ? ears.mid.hit : ears.high.hit;

    switch (this.state) {
      case 'sleep':
        this.speed = mix(this.speed, 0, ease(dt, 0.4));
        // Called by name, by a clear note close to its own, it comes up where it lies.
        if (!this.hunting && ears.voiced > 0.5 && near > 0.35 && this.level > 0.25 && this.rest < 0 && this.buried() && !this.crowded(flock) &&
          this.free(this.x, this.z, 0.5 + this.r)) this.plant('dance', camera);
        else if (this.hunting || (wake && this.rest < 0) || this.stir > 0) this.go('swim');
        break;
      case 'swim': {
        if (this.hunting && thumper) {
          if (Math.hypot(thumper.x - this.x, thumper.z - this.z) < 0.35 + this.speed * 0.05 && this.buried()) {
            this.x = thumper.x; this.z = thumper.z;
            this.plant('swallow', camera);
          }
          break;
        }
        if (onset > 0.35 && this.level > 0.35 && this.rest < 0 && this.leap()) break;
        const urge = big > 0.5 ? 0.2 + 0.7 * clamp(ears.energy * 1.4 - 0.5) + 0.5 * ears.voiced : 0.9;
        if (this.clock > 1 + big * 3 && this.stir <= 0 && (drowsy || (this.level > 0.3 && Math.random() < urge * dt * 1.5))) this.go('dive');
        break;
      }
      case 'leap': break;
      case 'dive':
        if (this.hunting) this.go('swim');
        else if (this.buried() && this.clock > 0.4) {
          if (drowsy) { this.go('sleep'); this.rest = 0.2 + Math.random(); }
          else if (!this.crowded(flock) && this.free(this.x, this.z, 0.5 + this.r)) this.plant('dance', camera);
          else this.go('swim');
        }
        break;
      case 'dance':
      case 'swallow': this.dance(dt, ears, camera, thumper); break;
    }

    if (this.state === 'dance' || this.state === 'swallow') this.stand();
    else { this.swim(dt, ears, flock, thumper); this.follow(); }
    this.disturb(dt, splash);

    const mouth = this.state === 'swallow' ? 1
      : this.state === 'leap' ? 0.8
      : 0.08 + 1.1 * ears.open * clamp(this.level * 1.8) + 0.45 * this.level * (onset > 0 ? 1 : 0.4);
    this.open = mix(this.open, clamp(mouth), ease(dt, 0.045 + this.r * 0.12));
  }

  private leap(): boolean {
    const span = this.length * 0.95;
    const land = (h: number): boolean => this.free(this.x + Math.cos(h) * span, this.z + Math.sin(h) * span, 0.7);
    for (const d of [0, 0.35, -0.35, 0.7, -0.7]) {
      if (!land(this.heading + d)) continue;
      this.heading += d;
      this.leapt = 0;
      this.base = this.y;
      this.rest = 2.5 + Math.random() * 3 + this.r * 8;
      this.go('leap');
      return true;
    }
    return false;
  }

  private plant(state: 'dance' | 'swallow', camera: number): void {
    this.go(state);
    this.up = 0;
    this.upSpeed = 0;
    this.lean = 0;
    this.heading = camera + (Math.random() - 0.5) * 1.3;
  }

  private crowded(flock: Worm[]): boolean {
    return flock.some((o) => o !== this && (o.state === 'dance' || o.state === 'swallow') && Math.hypot(o.x - this.x, o.z - this.z) < (o.r + this.r) * 2.6);
  }

  private buried(): boolean {
    for (let i = 0; i < NODES; i += 3) {
      const x = this.nodes[i * 3]!, y = this.nodes[i * 3 + 1]!, z = this.nodes[i * 3 + 2]!;
      if (y + this.r > dune(x, z) + 0.02) return false;
    }
    return true;
  }

  private dance(dt: number, ears: Ears, camera: number, thumper: Thumper | null): void {
    const { length, r } = this;
    let want: number;
    if (this.state === 'swallow') {
      want = this.clock < 2.6 ? r * 3.2 + 0.7 : -r * 2.4;
      if (thumper && this.up > 0.45) thumper.eaten = true;
      if (this.clock > 1.6) this.lean = mix(this.lean, 0.9, ease(dt, 0.4));
      if (this.clock > 2.6 && this.up < -r * 2) { this.hunting = false; this.rest = 1; this.bury(); this.go('sleep'); }
    } else {
      // The higher the note, the higher it stands, over an octave and a half around its own.
      const lift = ears.pitch > 0 ? clamp(0.5 + Math.log2(ears.pitch / this.hz) / 1.5, 0, 1) * ears.voiced : 0.4 * ears.bright;
      want = length * (0.15 + 0.36 * clamp(this.level * 1.4) + 0.2 * lift * clamp(this.level * 3));
      const leave = this.hunting || this.level < 0.07 || (this.clock > 9 + 9 * ((this.index * 0.618) % 1) && ears.steady > 0 && this.level < 0.3);
      if (leave && this.clock > 1.2) want = -r * 2.4;
      if (leave && this.up < -r * 2 && this.clock > 1.2) { this.rest = 0.3 + Math.random() * 1.5; this.bury(); this.go('sleep'); return; }
      this.lean = mix(this.lean, 0.75 + 0.35 * ears.bass.glow + 0.25 * Math.sin(this.phase * 0.31), ease(dt, 0.09 + r * 0.3));
      const slow = camera + 0.5 * Math.sin(this.phase * 0.17 + this.index);
      this.heading += turn(this.heading, slow) * ease(dt, 1.2);
    }
    // A spring: small worms snap, old ones heave.
    const stiff = 5.5 / (0.35 + r * 2.6);
    this.upSpeed += ((want - this.up) * stiff * stiff * 0.35 - this.upSpeed * stiff * 0.95) * dt;
    this.up += this.upSpeed * dt;

    // With a beat they sway together, neighbours in size in turn; without one each to itself.
    this.phase += dt * (0.7 + 2.2 * this.level) * (1.5 - this.r);
    const every = this.r > 0.22 ? 0.5 : 1;
    const together = ears.beat * Math.PI * every + (this.index % 2) * Math.PI * 0.5;
    const own = Math.sin(this.phase);
    this.side = mix(own, Math.sin(together), clamp(ears.steady * 1.6)) * (0.12 + 0.6 * this.level);
    this.speed = Math.abs(this.upSpeed) + Math.abs(this.side) * 0.3;
  }

  private stand(): void {
    const { up, r, length, nodes } = this;
    const ground = dune(this.x, this.z);
    const fx = Math.cos(this.heading), fz = Math.sin(this.heading);
    const steps = 48;
    const above = Math.max(up, 0.001);
    const px = new Float32Array(steps + 1), py = new Float32Array(steps + 1), pz = new Float32Array(steps + 1);
    for (let i = 1; i <= steps; i++) {
      const t = (i - 0.5) / steps;
      const a = this.lean * t * t * 1.5;
      const wave = this.side * (0.35 + 0.65 * t) * t ** 0.5 + 0.3 * this.side * Math.sin(t * 5 - this.phase * 1.5) * t;
      const c = Math.cos(wave), s = Math.sin(wave), d = above / steps;
      px[i] = px[i - 1]! + (Math.sin(a) * c * fx - s * fz) * d;
      py[i] = py[i - 1]! + Math.cos(a) * c * d;
      pz[i] = pz[i - 1]! + (Math.sin(a) * c * fz + s * fx) * d;
    }
    for (let n = 0; n < NODES; n++) {
      const s = up - (n / (NODES - 1)) * length;
      let x = 0, y = s, z = 0;
      if (s > 0) {
        const f = Math.min((s / above) * steps, steps - 1e-4), i = Math.floor(f), t = f - i;
        x = mix(px[i]!, px[i + 1]!, t); y = mix(py[i]!, py[i + 1]!, t); z = mix(pz[i]!, pz[i + 1]!, t);
      }
      nodes[n * 3] = this.x + x;
      nodes[n * 3 + 1] = ground + y;
      nodes[n * 3 + 2] = this.z + z;
    }
    this.y = ground - r;
  }

  private swim(dt: number, ears: Ears, flock: Worm[], thumper: Thumper | null): void {
    const { r, length } = this;
    const awake = this.state === 'swim' || this.state === 'leap';
    let want = 0;
    if (awake) want = this.hunting ? 1.5 + r * 2 : this.stir > 0 && this.level < 0.2 ? 0.28 + r * 0.6 : (0.35 + 1.5 * this.level) * (0.7 + 1.6 * r);
    if (this.state === 'dive') want = 0.5 + r;
    if (this.state === 'leap') want = Math.max(1.1, length * 0.42);
    this.speed = mix(this.speed, want, ease(dt, 0.18 + r * 0.5));

    if (this.state !== 'leap') {
      let bend = 0.9 * Math.sin(this.phase * 0.8) + 0.5 * Math.sin(this.phase * 1.9 + this.index);
      this.phase += this.speed * dt * 0.9 / (0.3 + r * 2);
      if (this.hunting && thumper) bend = 5 * turn(this.heading, Math.atan2(thumper.z - this.z, thumper.x - this.x));
      else {
        const look = 0.7 + r * 3;
        if (!this.free(this.x + Math.cos(this.heading) * look, this.z + Math.sin(this.heading) * look, 0.45 + r)) {
          bend = 4 * turn(this.heading, Math.atan2(-this.z * 0.8, -this.x * 0.8));
        }
        for (const o of flock) {
          if (o === this || o.r < r * 0.7) continue;
          const dx = this.x - o.x, dz = this.z - o.z, d = Math.hypot(dx, dz);
          if (d < (r + o.r) * 2.5) bend += 2 * Math.sign(turn(this.heading, Math.atan2(dz, dx)));
        }
      }
      this.heading += clamp(bend, -4, 4) * dt * Math.min(1.6, this.speed) / (0.5 + r * 2.4);
    }

    const step = this.speed * dt;
    this.x = clamp(this.x + Math.cos(this.heading) * step, -LX / 2 + r + 0.15, LX / 2 - r - 0.15);
    this.z = clamp(this.z + Math.sin(this.heading) * step, -LZ / 2 + r + 0.15, LZ / 2 - r - 0.15);
    const ground = dune(this.x, this.z);
    const from = this.y;
    if (this.state === 'leap') {
      this.leapt += step / (length * 0.95);
      const t = Math.min(1, this.leapt);
      const top = ground + r + length * 0.17;
      this.y = this.base + (top - this.base) * Math.sin(Math.PI * t) - r * 1.2 * t;
      if (t >= 1) this.go('swim');
    } else {
      // Loud: the back breaks the surface. Quiet: only the sand above it moves.
      const depth = this.state === 'swim' ? (this.hunting ? 1.25 : mix(1.3, 0.35, clamp(this.level * 1.5 - 0.2))) : 2.6;
      const goal = ground - r * depth;
      const steep = this.state === 'swim' || this.state === 'dive' ? Math.max(step, dt * 0.15) * 0.75 : dt * 0.3;
      this.y += clamp((goal - this.y) * ease(dt, 0.12), -steep, steep);
    }

    this.ahead += Math.hypot(step, this.y - from);
    const { trail, gap } = this;
    const fresh = Math.min(TRAIL - 1, Math.floor(this.ahead / gap));
    if (fresh > 0) {
      const ox = trail[0]!, oy = trail[1]!, oz = trail[2]!;
      trail.copyWithin(fresh * 3, 0, (TRAIL - fresh) * 3);
      for (let i = 0; i < fresh; i++) {
        const t = 1 - i / fresh;
        trail[i * 3] = mix(ox, this.x, t); trail[i * 3 + 1] = mix(oy, this.y, t); trail[i * 3 + 2] = mix(oz, this.z, t);
      }
      this.ahead -= fresh * gap;
    }
  }

  private follow(): void {
    const { nodes, trail, gap, length } = this;
    nodes[0] = this.x; nodes[1] = this.y; nodes[2] = this.z;
    for (let n = 1; n < NODES; n++) {
      const f = Math.max(0, ((n / (NODES - 1)) * length - this.ahead) / gap);
      const i = Math.min(TRAIL - 2, Math.floor(f)), t = Math.min(1, f - i);
      for (let c = 0; c < 3; c++) nodes[n * 3 + c] = mix(trail[i * 3 + c]!, trail[i * 3 + 3 + c]!, t);
    }
  }

  /** Sand thrown up wherever the body goes through the surface. */
  private disturb(dt: number, splash: Splash): void {
    let shown = 0;
    const { nodes, r } = this;
    const vx = Math.cos(this.heading) * this.speed, vz = Math.sin(this.heading) * this.speed;
    for (let n = 0; n < NODES; n++) {
      const x = nodes[n * 3]!, y = nodes[n * 3 + 1]!, z = nodes[n * 3 + 2]!;
      const g = dune(x, z);
      if (y > g) shown += 1 / NODES;
      if (Math.abs(y - g) < r && this.speed > 0.12) {
        const n1 = Math.min(NODES - 1, n + 1) * 3;
        const steep = clamp((Math.abs(nodes[n1 + 1]! - y) / (this.length / NODES)) * 1.5, 0.12, 1);
        const amount = this.speed * steep * dt;
        const still = this.state === 'dance' || this.state === 'swallow';
        splash(x, g, z, r, amount, still ? 0 : vx, still ? 0 : vz);
      }
    }
    this.shown = shown;
  }
}

export class Flock {
  readonly worms = SIZES.map(([r, l], i) => new Worm(i, r, l));
  thumper: Thumper | null = null;
  private quiet = 0;
  private next = 3;
  /** Per worm and node: position and frame, for the vertex shader. */
  readonly spine = new Float32Array(NODES * WORMS * 4);
  readonly frame = new Float32Array(NODES * WORMS * 4);

  plant(x: number, z: number): void {
    if (this.thumper) return;
    this.thumper = { x, z, y: dune(x, z), age: 0, eaten: false, drop: 0 };
  }

  update(dt: number, ears: Ears, eye: V3, splash: Splash): void {
    // Silence: now and then a single one turns over in its sleep.
    this.quiet = ears.energy < 0.06 ? this.quiet + dt : 0;
    if (this.quiet > this.next) {
      const asleep = this.worms.filter((w) => w.state === 'sleep');
      const one = asleep[Math.floor(Math.random() ** 1.6 * asleep.length)];
      if (one) one.stir = 4 + Math.random() * 5;
      this.quiet = 0;
      this.next = 9 + Math.random() * 22;
    }

    const t = this.thumper;
    if (t) {
      t.age += dt;
      if (t.eaten) { t.drop += dt; if (t.drop > 1.5) this.thumper = null; }
      else if (t.age > 5 && !this.worms.some((w) => w.hunting)) {
        const big = this.worms.slice(0, 3).filter((w) => w.state === 'sleep' || w.state === 'swim' || w.state === 'dance');
        big.sort((a, b) => Math.hypot(a.x - t.x, a.z - t.z) - Math.hypot(b.x - t.x, b.z - t.z));
        if (big[0]) big[0].hunting = true;
      }
    } else for (const w of this.worms) if (w.hunting && w.state !== 'swallow') w.hunting = false;

    this.worms.forEach((w, i) => {
      w.update(dt, ears, this.worms, Math.atan2(eye[2] - w.z, eye[0] - w.x), t, splash);
      this.write(w, i);
    });
  }

  /** The frame is carried along from the tail, so that the skin does not twist. */
  private write(w: Worm, row: number): void {
    const { nodes } = w;
    let nx = -Math.sin(w.heading), ny = 0, nz = Math.cos(w.heading);
    for (let n = NODES - 1; n >= 0; n--) {
      const a = Math.min(NODES - 1, n + 1) * 3, b = Math.max(0, n - 1) * 3;
      let tx = nodes[b]! - nodes[a]!, ty = nodes[b + 1]! - nodes[a + 1]!, tz = nodes[b + 2]! - nodes[a + 2]!;
      const l = Math.hypot(tx, ty, tz) || 1;
      tx /= l; ty /= l; tz /= l;
      const d = nx * tx + ny * ty + nz * tz;
      nx -= d * tx; ny -= d * ty; nz -= d * tz;
      const m = Math.hypot(nx, ny, nz) || 1;
      nx /= m; ny /= m; nz /= m;
      const o = (row * NODES + n) * 4;
      this.spine.set([nodes[n * 3]!, nodes[n * 3 + 1]!, nodes[n * 3 + 2]!, 1], o);
      this.frame.set([nx, ny, nz, 0], o);
    }
  }
}
