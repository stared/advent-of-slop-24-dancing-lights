import { BANDS, bandHz, ease, hzBand, type Ears } from './ears';
import { dune, LX, LZ, type V3 } from './place';

// Fourteen worms, each with an ear for its own part of the spectrum: the longer the worm, the lower the notes it hears.
// They swim, and how loud their notes are is how much of them comes out of the sand, without steps: a light deep down,
// a wake, a back, and then the whole body rolling through the dunes in arches. Low notes live on the left, high ones on
// the right.

export const WORMS = 14;
export const NODES = 64;
const TRAIL = 360;
const FELT = 40; // sixtieths of a second that a swell takes from head to tail

const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
const smooth = (x: number): number => x * x * (3 - 2 * x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const turn = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

type State = 'swim' | 'swallow';

export type Thumper = { x: number; z: number; y: number; age: number; eaten: boolean; drop: number };
export type Splash = (x: number, y: number, z: number, radius: number, strength: number, vx: number, vz: number) => void;

export class Worm {
  state: State = 'swim';
  now = 0; // how loud its own part of the spectrum is, at once: for its lights
  level = 0; // the same as its body feels it, slower the heavier it is
  open = 0;
  shown = 0; // share of it above the sand
  stir = 0; // seconds it moves for no reason at all
  readonly hz: number;
  y = -3;
  heading = Math.random() * 7;
  hunting = false;
  private readonly trail = new Float32Array(TRAIL * 2); // where the head has been, seen from above
  private readonly gap: number;
  private ahead = 0;
  private gone = 0; // how far it has swum
  private speed = 0;
  private clock = 0;
  private most = 0.5;
  private free_ = 1; // 0 while it stays below on purpose
  private readonly homeX: number;
  private readonly homeZ: number;
  up: number;
  private upSpeed = 0;
  private lean = 0;
  private phase = Math.random() * 6.28;
  private side = 0;
  readonly nodes = new Float32Array(NODES * 3);
  private readonly felt = new Float32Array(FELT);
  private feltClock = 0;

  constructor(readonly index: number, readonly r: number, readonly length: number, readonly band: number, public x: number, public z: number) {
    this.gap = (length * 1.05) / (TRAIL - 2);
    this.hz = bandHz(band);
    this.homeX = x;
    this.homeZ = z;
    this.up = -r * 2.4;
    this.curl();
  }

  /** Asleep below, rolled up. */
  private curl(): void {
    const round = Math.min(1.5, Math.max(0.35, this.length / 5));
    const cx = clamp(this.x, -LX / 2 + round + 0.5, LX / 2 - round - 0.5), cz = clamp(this.z, -LZ / 2 + round + 0.5, LZ / 2 - round - 0.5);
    const from = this.index * 2.4;
    for (let i = 0; i < TRAIL; i++) {
      const s = i * this.gap, a = from - s / round, d = round * (1 - (0.35 * s) / this.length);
      this.trail[i * 2] = cx + Math.cos(a) * d;
      this.trail[i * 2 + 1] = cz + Math.sin(a) * d;
    }
    this.x = this.trail[0]!;
    this.z = this.trail[1]!;
    this.heading = from + Math.PI / 2;
    this.ahead = 0;
  }

  private free(x: number, z: number, margin: number): boolean {
    return Math.abs(x) < LX / 2 - margin && Math.abs(z) < LZ / 2 - margin;
  }

  update(dt: number, ears: Ears, flock: Worm[], camera: number, thumper: Thumper | null, splash: Splash): void {
    this.clock += dt;
    this.stir = Math.max(0, this.stir - dt);

    // What stands out from the rest of the sound, near its own note.
    let mean = 0;
    for (const b of ears.bands) mean += b / BANDS;
    let own = 0;
    for (let i = -2; i <= 2; i++) own += (ears.bands[Math.round(this.band) + i] ?? 0) * [0.4, 0.24, 0.06][Math.abs(i)]!;
    own = clamp((own - 0.3 * mean) / (1 - 0.3 * mean));
    // Everyone measures against the loudest of their own note lately, so that each uses the whole of its height.
    this.most = Math.max(own, this.most - 0.04 * dt, 0.3);
    own = (own / this.most) ** 1.25;
    // One clear voice: the nearer to its note, the taller; overtones count for little. So a glide runs along them as a wave.
    const near = ears.pitch > 0 ? Math.exp(-(((hzBand(ears.pitch) - this.band) / 5.5) ** 2)) : 0;
    own = mix(own, Math.max(near, 0.3 * own), ears.voiced);
    own *= ears.loud ** 1.15 * (1 - ears.hush);
    this.now = mix(this.now, own, ease(dt, own > this.now ? 0.012 : 0.07));
    // Turning over in its sleep: a slow small swell, and gone.
    const sleepy = this.stir > 0 ? 0.24 * Math.sin((Math.PI * this.stir) / STIR) ** 2 : 0;
    const felt = Math.max(own, sleepy);
    this.level += (felt - this.level) * ease(dt, felt > this.level ? 0.04 + this.r * 0.35 : 0.16 + this.r * 0.8);

    if (this.hunting && thumper && this.state === 'swim') {
      const d = Math.hypot(thumper.x - this.x, thumper.z - this.z);
      if (d < 0.3 + this.speed * 0.05 && this.free_ < 0.06) { this.x = thumper.x; this.z = thumper.z; this.plant(camera); }
      this.free_ += ((d < 1.8 ? 0 : 1) - this.free_) * ease(dt, 0.12);
    } else if (this.state === 'swim') this.free_ += (1 - this.free_) * ease(dt, 0.8);

    if (this.state === 'swallow') this.rear(dt, thumper);
    if (this.state === 'swallow') this.stand();
    else { this.swim(dt, ears, flock, thumper); this.follow(); }
    this.disturb(dt, splash);

    // They do not sing: a maw is a maw. It widens slowly the more of the worm is out.
    const mouth = this.state === 'swallow' ? 1 : 0.35 + 0.5 * this.level;
    this.open += (mouth - this.open) * ease(dt, this.state === 'swallow' ? 0.15 : 0.6);
  }

  private plant(camera: number): void {
    this.state = 'swallow';
    this.clock = 0;
    this.up = -this.r * 1.2;
    this.upSpeed = 0;
    this.lean = 0;
    this.heading = camera + (Math.random() - 0.5) * 0.8;
  }

  /** Up from straight below, around the thumper, and down with it. */
  private rear(dt: number, thumper: Thumper | null): void {
    const { r } = this;
    const want = this.clock < 2.4 ? r * 3.4 + 0.7 : -r * 2.6;
    if (thumper && this.up > 0.45) thumper.eaten = true;
    if (this.clock > 1.5) this.lean = mix(this.lean, 0.8, ease(dt, 0.4));
    const stiff = 7 / (0.4 + r * 4);
    this.upSpeed += ((want - this.up) * stiff * stiff - this.upSpeed * stiff * 1.9) * dt;
    this.up += this.upSpeed * dt;
    this.phase += dt;
    this.side = 0.12 * Math.sin(this.phase * 2);
    this.speed = Math.abs(this.upSpeed);
    if (this.clock > 2.4 && this.up < -r * 2) { this.hunting = false; this.free_ = 0; this.speed = 0; this.curl(); this.state = 'swim'; }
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
      const a = this.lean * (1.75 * t ** 2.4 - 0.28 * Math.sin(Math.PI * t));
      const wave = this.side * t * (1.25 - 0.55 * t) * Math.cos(t * 1.6 - 0.4);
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
  }

  private swim(dt: number, ears: Ears, flock: Worm[], thumper: Thumper | null): void {
    const { r, length } = this;
    // The louder, the faster; a blow pushes.
    let want = 2.3 * clamp(this.level * 1.2) ** 0.8 * (0.45 + 1.3 * r) * (0.85 + 0.6 * ears.bass.glow);
    if (this.hunting) want = 1.5 + r * 2;
    this.speed += (want - this.speed) * ease(dt, 0.15 + r * 0.5);

    this.phase += (this.speed * dt * 0.8) / (0.3 + r * 2);
    let bend = 0.8 * Math.sin(this.phase * 0.7) + 0.4 * Math.sin(this.phase * 1.7 + this.index);
    if (this.hunting && thumper) bend = 5 * turn(this.heading, Math.atan2(thumper.z - this.z, thumper.x - this.x));
    else {
      // Everyone keeps to a part of the box, so that low stays left and high stays right.
      const hx = this.homeX - this.x, hz = this.homeZ - this.z, away = Math.hypot(hx, hz * 0.6), leash = 0.8 + length * 0.24;
      if (away > leash) bend += clamp((away - leash) * 1.6, 0, 3) * turn(this.heading, Math.atan2(hz, hx)) * 0.7;
      for (const o of flock) {
        if (o === this || o.r < r * 0.6) continue;
        for (let n = 0; n < NODES; n += 9) {
          const dx = this.x - o.nodes[n * 3]!, dz = this.z - o.nodes[n * 3 + 2]!, d = Math.hypot(dx, dz);
          if (d < (r + o.r) * 1.9 + 0.1) bend += 1.3 * Math.sign(turn(this.heading, Math.atan2(dz, dx)));
        }
      }
      const look = 0.5 + r * 3.5;
      if (!this.free(this.x + Math.cos(this.heading) * look, this.z + Math.sin(this.heading) * look, 0.3 + r)) {
        bend = 4 * turn(this.heading, Math.atan2(-this.z * 0.8, this.homeX * 0.6 - this.x));
      }
    }
    this.heading += (clamp(bend, -3.2, 3.2) * dt * this.speed) / (0.35 + r * 2.6);

    const step = this.speed * dt, ox = this.x, oz = this.z;
    this.x = clamp(ox + Math.cos(this.heading) * step, -LX / 2 + r + 0.08, LX / 2 - r - 0.08);
    this.z = clamp(oz + Math.sin(this.heading) * step, -LZ / 2 + r + 0.08, LZ / 2 - r - 0.08);
    const real = Math.hypot(this.x - ox, this.z - oz);
    this.gone += real;
    this.ahead += real;
    const { trail, gap } = this;
    const fresh = Math.min(TRAIL - 1, Math.floor(this.ahead / gap));
    if (fresh > 0) {
      const px = trail[0]!, pz = trail[1]!;
      trail.copyWithin(fresh * 2, 0, (TRAIL - fresh) * 2);
      for (let i = 0; i < fresh; i++) {
        const t = 1 - i / fresh;
        trail[i * 2] = mix(px, this.x, t); trail[i * 2 + 1] = mix(pz, this.z, t);
      }
      this.ahead -= fresh * gap;
    }
  }

  /**
   * The body goes where the head went, and rolls: the arches stay in place while it slides through them, as high as the
   * sound is loud, and a swell of sound runs down it from head to tail.
   */
  private follow(): void {
    const { nodes, trail, gap, length, r } = this;
    const step = length / (NODES - 1), wave = (Math.PI * 2) / (length * 0.72);
    let s = 0, slope = 0;
    for (let n = 0; n < NODES; n++) {
      const f = clamp((s - this.ahead) / gap, 0, TRAIL - 1.001), i = Math.floor(f), t = f - i;
      const x = mix(trail[i * 2]!, trail[i * 2 + 2]!, t), z = mix(trail[i * 2 + 1]!, trail[i * 2 + 3]!, t);
      const loud = clamp(this.felt[Math.round((n / NODES) * (FELT - 1))]! * 1.45) * this.free_;
      const out = loud ** 0.85;
      const high = out ** 1.4 * (length * 0.15 + r * 0.8);
      const a = (this.gone - s) * wave;
      // Arches rounder above the sand than below it.
      const arch = Math.sin(a) + 0.18 * Math.cos(2 * a);
      nodes[n * 3] = x;
      nodes[n * 3 + 1] = dune(x, z) + r * mix(-2.3, -0.1, out) + high * arch;
      nodes[n * 3 + 2] = z;
      slope = high * wave * (Math.cos(a) - 0.36 * Math.sin(2 * a));
      s += step / Math.sqrt(1 + slope * slope);
    }
    // A body as thick as this does not follow every bump.
    for (let pass = 0; pass < 6; pass++) {
      let before = nodes[1]!;
      for (let n = 1; n + 1 < NODES; n++) {
        const own = nodes[n * 3 + 1]!;
        nodes[n * 3 + 1] = 0.25 * before + 0.5 * own + 0.25 * nodes[n * 3 + 4]!;
        before = own;
      }
    }
  }

  /** Sand thrown up wherever the body goes through the surface. */
  private disturb(dt: number, splash: Splash): void {
    let shown = 0;
    this.feltClock += dt * 60;
    while (this.feltClock >= 1) { this.feltClock -= 1; this.felt.copyWithin(1, 0, FELT - 1); this.felt[0] = this.level; }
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
        splash(x, g, z, r, amount, this.state === 'swallow' ? 0 : vx, this.state === 'swallow' ? 0 : vz);
      }
    }
    this.shown = shown;
  }
}

const STIR = 7;
const HISTORY = 64;

/** Low on the left, high on the right. */
const settle = (): Worm[] => Array.from({ length: WORMS }, (_, i) => {
  const t = i / (WORMS - 1);
  const r = 0.42 * (0.062 / 0.42) ** (t ** 0.8);
  const row = [-0.5, 0.75, -0.95, 0.35, -0.3, 0.9, -0.75, 0.15, 0.95, -0.9, 0.5, -0.35, 0.85, -0.8][i]!;
  return new Worm(i, r, 0.75 + 15 * r, 2 + t * 41, (t ** 0.85 - 0.5) * (LX - 2.6), row * (LZ / 2 - 1));
});

export class Flock {
  readonly worms = settle();
  /** For each worm, what it heard at every sixtieth of a second, the latest first. */
  readonly history = new Float32Array(HISTORY * WORMS);
  since = 0; // how far into the next sixtieth
  private breath = 0;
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
      const asleep = this.worms.filter((w) => w.level < 0.02);
      const one = asleep[Math.floor(Math.random() ** 1.6 * asleep.length)];
      if (one) one.stir = STIR;
      this.quiet = 0;
      this.next = 8 + Math.random() * 14;
    }

    const t = this.thumper;
    if (t) {
      t.age += dt;
      if (t.eaten) { t.drop += dt; if (t.drop > 1.5) this.thumper = null; }
      else if (t.age > 5 && !this.worms.some((w) => w.hunting)) {
        const big = this.worms.slice(0, 3).filter((w) => w.state === 'swim');
        big.sort((a, b) => Math.hypot(a.x - t.x, a.z - t.z) - Math.hypot(b.x - t.x, b.z - t.z));
        if (big[0]) big[0].hunting = true;
      }
    } else for (const w of this.worms) if (w.hunting && w.state !== 'swallow') w.hunting = false;

    this.worms.forEach((w, i) => {
      w.update(dt, ears, this.worms, Math.atan2(eye[2] - w.z, eye[0] - w.x), t, splash);
      this.write(w, i);
    });

    // Lights: coals that breathe when it is quiet, and then exactly what is heard.
    this.breath += dt;
    this.since += dt * 60;
    while (this.since >= 1) {
      this.since -= 1;
      this.worms.forEach((w, i) => {
        const row = i * HISTORY;
        this.history.copyWithin(row + 1, row, row + HISTORY - 1);
        const coal = 0.15 + 0.09 * Math.sin(this.breath * 0.7 + i * 1.3) + 0.5 * (w.stir > 0 ? w.level : 0);
        this.history[row] = coal + 1.25 * w.now ** 1.15;
      });
    }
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
