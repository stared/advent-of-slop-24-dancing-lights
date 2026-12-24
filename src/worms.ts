import { BANDS, bandHz, ease, hzBand, type Ears } from './ears';
import { dune, LX, LZ, type V3 } from './place';

// Fourteen worms, each with an ear for its own part of the spectrum: the longer the worm, the lower the notes it hears.
// Sound does not say where a worm is. It pushes: each worm gathers momentum from its own notes, the heavier the slower,
// and keeps it for a while when they are gone. The faster it swims, the higher it rides, until it goes over the dunes in
// arches. And it learns: when the sound repeats itself, they swim to the beat, in strokes, and each lights up for the notes
// that it expects, not for those that it has already heard. What one sees is one body on one path: it comes up head first, and goes down tail last. Low notes live on the
// left, high ones on the right.

export const WORMS = 14;
export const NODES = 64;
const TRAIL = 360;

const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
const smooth = (x: number): number => x * x * (3 - 2 * x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const turn = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

const DEEP = 2.3; // where it rests, in radii

type State = 'swim' | 'swallow';

export type Thumper = { x: number; z: number; y: number; age: number; eaten: boolean; drop: number };
export type Splash = (x: number, y: number, z: number, radius: number, strength: number, vx: number, vz: number) => void;

export class Worm {
  state: State = 'swim';
  now = 0; // how loud its own part of the spectrum is, at once: for its lights
  hope = 0; // a note of its own that is due now, fading
  spark = 0; // one that nobody expected
  level = 0; // momentum, 0..1: what the sound has given it so far, less what the sand has taken
  open = 0;
  shown = 0; // share of it above the sand
  stir = 0; // seconds it moves for no reason at all
  readonly hz: number;
  y = -3;
  heading = Math.random() * 7;
  hunting = false;
  private readonly trail = new Float32Array(TRAIL * 3); // where the head has been
  private readonly gap: number;
  private ahead = 0;
  private roll = 0; // where in its up and down it is
  private rise = 0; // vertical speed, per distance swum
  private speed = 0;
  private clock = 0;
  private most = 0.5;
  private readonly homeX: number;
  private readonly homeZ: number;
  up: number;
  private upSpeed = 0;
  private lean = 0;
  private phase = Math.random() * 6.28;
  private side = 0;
  readonly beats: number; // to a stroke
  readonly nodes = new Float32Array(NODES * 3);

  constructor(readonly index: number, readonly r: number, readonly length: number, readonly band: number, public x: number, public z: number) {
    this.gap = (length * 1.05) / (TRAIL - 2);
    this.hz = bandHz(band);
    this.beats = r > 0.24 ? 2 : 1;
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
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      this.trail.set([x, dune(x, z) - this.r * DEEP, z], i * 3);
    }
    this.x = this.trail[0]!;
    this.y = this.trail[1]!;
    this.z = this.trail[2]!;
    this.heading = from + Math.PI / 2;
    this.ahead = 0;
  }

  /** Its body straight down below its head, as it is after it has reared up and sunk back. */
  private hang(): void {
    this.y = dune(this.x, this.z) - this.r * DEEP;
    for (let i = 0; i < TRAIL; i++) this.trail.set([this.x, this.y - i * this.gap, this.z], i * 3);
    this.ahead = 0;
    this.rise = 0;
    this.roll = 0;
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
    own *= ears.loud ** 1.15;
    // Its lights weigh nothing: they answer at once.
    this.now += (own * (1 - ears.hush) - this.now) * ease(dt, own > this.now ? 0.05 : 0.3);

    const { heard, expected, steady } = ears.pulse, i = this.index;
    this.hope = Math.max(steady * expected[i]!, this.hope * 2 ** (-dt / 0.13));
    this.spark = Math.max((heard[i]! - 1.6 * this.hope) * ears.loud * (1 - ears.hush), this.spark * 2 ** (-dt / 0.09));

    // Its body does. A single note is a nudge; a song is a current. Turning over in its sleep is a small push from within.
    // Knowing the tune carries it along.
    const push = Math.max((own + (1 - own) * 0.3 * this.hope * ears.energy) * (1 - ears.hush), this.stir > 0 ? 0.3 * Math.sin((Math.PI * this.stir) / STIR) ** 2 : 0);
    const gather = 1.3 + 6 * this.r, keep = (3.2 + 11 * this.r) * (1 - 0.6 * ears.hush);
    this.level = clamp(this.level + dt * ((push * (1 - this.level)) / gather - ((1 - push) * this.level) / keep));

    if (this.hunting && thumper && this.state === 'swim' && this.shown === 0 && this.y < dune(this.x, this.z) - this.r * 1.6 &&
      Math.hypot(thumper.x - this.x, thumper.z - this.z) < 0.25 + this.speed * 0.05) {
      this.x = thumper.x; this.z = thumper.z;
      this.plant(camera);
    }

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
    if (this.clock > 2.4 && this.up < -r * 2) { this.hunting = false; this.speed = 0; this.hang(); this.state = 'swim'; }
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
    let want = 2.5 * this.level * (0.5 + 1.3 * r);
    // Whoever is still out glides on until all of it is under.
    if (this.shown > 0) want = Math.max(want, 0.35 + 1.1 * r);
    if (this.hunting) want = Math.max(want, 1.4 + r * 1.6);
    this.speed += (want - this.speed) * ease(dt, 0.4 + r * 1.2);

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

    // In strokes, one to a beat, for the heavy ones one to two: the way made is the same, only its rhythm is that of the music.
    const step = this.speed * dt * (1 + 0.75 * ears.pulse.steady * ears.pulse.stroke(this.beats)), ox = this.x, oz = this.z;
    this.x = clamp(ox + Math.cos(this.heading) * step, -LX / 2 + r + 0.08, LX / 2 - r - 0.08);
    this.z = clamp(oz + Math.sin(this.heading) * step, -LZ / 2 + r + 0.08, LZ / 2 - r - 0.08);
    const real = Math.hypot(this.x - ox, this.z - oz);

    // Up and down come from swimming too: slow, it stays below; faster, the sand lifts it; faster still, it leaps.
    const fast = this.hunting ? 0.3 : this.level;
    const lift = smooth(clamp(fast / 0.55)), leap = clamp((fast - 0.2) / 0.7) ** 1.3;
    this.roll += (real * Math.PI * 2) / (length * (0.7 + 0.3 * leap));
    const c = Math.cos(this.heading) * r * 1.5, d = Math.sin(this.heading) * r * 1.5;
    // A tired one keeps below the hollows, a fast one does not mind them.
    const under = [dune(this.x, this.z), dune(this.x + c, this.z + d), dune(this.x - c, this.z - d), dune(this.x + d, this.z - c), dune(this.x - d, this.z + c)];
    const ground = mix(Math.min(...under), (under[0]! * 2 + under[1]! + under[2]!) / 4, lift);
    const near = this.hunting && thumper && Math.hypot(thumper.x - this.x, thumper.z - this.z) < length * 0.4;
    const goal = ground + r * mix(-DEEP, -0.35, near ? 0 : lift) + leap * (length * 0.17 + r) * (Math.sin(this.roll) + 0.15 * Math.cos(2 * this.roll));
    // A heavy thing bends its way, it does not jump to it: a spring over the distance swum, not over time.
    const reach = length * 0.055, oy = this.y;
    const n = Math.max(1, Math.ceil(real / (reach * 0.2))), h = real / n;
    for (let i = 0; i < n; i++) {
      this.rise += (((goal - this.y) / reach - 2 * this.rise) / reach) * h;
      this.rise = clamp(this.rise, -1.6, 1.6);
      this.y += this.rise * h;
    }
    this.ahead += Math.hypot(real, this.y - oy);
    const { trail, gap } = this;
    const fresh = Math.min(TRAIL - 1, Math.floor(this.ahead / gap));
    if (fresh > 0) {
      const px = trail[0]!, py = trail[1]!, pz = trail[2]!;
      trail.copyWithin(fresh * 3, 0, (TRAIL - fresh) * 3);
      for (let i = 0; i < fresh; i++) {
        const t = 1 - i / fresh;
        trail[i * 3] = mix(px, this.x, t); trail[i * 3 + 1] = mix(py, this.y, t); trail[i * 3 + 2] = mix(pz, this.z, t);
      }
      this.ahead -= fresh * gap;
    }
  }

  /** The body goes exactly where the head went. Nothing of it can come up, or go, in any other way. */
  private follow(): void {
    const { nodes, trail, gap, length } = this;
    nodes[0] = this.x; nodes[1] = this.y; nodes[2] = this.z;
    for (let n = 1; n < NODES; n++) {
      const f = Math.min(TRAIL - 1.001, Math.max(0, ((n / (NODES - 1)) * length - this.ahead) / gap)), i = Math.floor(f), t = f - i;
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
      if (y + r * 0.8 > g) shown += 1 / NODES;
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
/** The colours of the beats, one after another. */
const FAIRY = [[1, 0.06, 0.03], [1, 0.52, 0.08], [0.04, 0.8, 0.16], [0.1, 0.3, 1]] as const;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.35 : 1;

/** Low on the left, high on the right. */
const settle = (): Worm[] => Array.from({ length: WORMS }, (_, i) => {
  const t = i / (WORMS - 1);
  const r = 0.42 * (0.062 / 0.42) ** (t ** 0.8);
  const row = [-0.5, 0.75, -0.95, 0.35, -0.3, 0.9, -0.75, 0.15, 0.95, -0.9, 0.5, -0.35, 0.85, -0.8][i]!;
  return new Worm(i, r, 0.75 + 15 * r, 2 + t * 41, (t ** 0.85 - 0.5) * (LX - 2.6), row * (LZ / 2 - 1));
});

export class Flock {
  readonly worms = settle();
  /**
   * For each worm, what became of it at every sixtieth of a second, the latest first. Then it runs down the body.
   * First its own light, 0..1 and more, and how much it swells; in a second set of rows the flash of the beat, as a
   * colour, and -1 or 1 for the bulbs whose turn it is.
   */
  readonly history = new Float32Array(HISTORY * WORMS * 2 * 4);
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
    const { pulse } = ears, { steady } = pulse;
    // Without a beat to trust, every clear beginning is one, only softer and never early.
    const which = steady > 0.3 ? pulse.count() : ears.hits;
    const blow = 0.7 * (1 - steady) * Math.max(ears.bass.glow, ears.mid.glow) * ears.loud * (1 - ears.hush) * calm;
    const size = steady * (0.3 + 0.7 * ears.energy) * calm;
    const flash = Math.max(pulse.shape(0.1) * size, blow), c = FAIRY[((which % 4) + 4) % 4]!;
    while (this.since >= 1) {
      this.since -= 1;
      this.worms.forEach((w, i) => {
        const { history } = this, a = i * HISTORY * 4, b = (i + WORMS) * HISTORY * 4;
        for (const row of [a, b]) history.copyWithin(row + 4, row, row + (HISTORY - 1) * 4);
        const coal = 0.13 + 0.3 * w.level + 0.07 * Math.sin(this.breath * 0.7 + i * 1.3);
        // The surer the beat, the more the light is in it, and the less in between.
        history[a] = coal * (1 - 0.4 * size) + 1.1 * w.now * (1 - 0.6 * size) + 1.2 * w.hope * size;
        history[a + 1] = pulse.shape(0.09 * w.beats, w.beats) * steady;
        const s = 0.55 * Math.max(0, w.spark) * calm;
        history[b] = 1.5 * flash * c[0] + s;
        history[b + 1] = 1.5 * flash * c[1] + s * 0.8;
        history[b + 2] = 1.5 * flash * c[2] + s * 0.6;
        history[b + 3] = which % 2 ? 1 : -1;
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
