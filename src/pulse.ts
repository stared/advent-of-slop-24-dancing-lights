import { FFT, hann } from './fft';

// Not how loud it is, but what comes again. A hundred times a second a short Fourier window (21 ms) looks for beginnings:
// what is there now and was not 20 ms ago, over all and near the note of each worm. From some eight seconds of that:
//   - the tempo, as the lag at which the beginnings look most like themselves;
//   - the phase of the beat, a clock that is only ever sped up or slowed down, so it knows when the next one falls;
//   - the cycle, a beat or a bar or two, after which the whole pattern comes again. What each worm heard one cycle ago
//     is what it expects now.

const RATE = 100;
const SIZE = 1024; // 10 s
const SPAN = 800;
const SHORT = 1024;
const FAINT = 0.02; // beginnings weaker than this are a voice trembling, not a beat

const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
const ease = (dt: number, half: number): number => 1 - 2 ** (-dt / half);
const wrap = (x: number): number => x - Math.round(x);

export class Pulse {
  bpm = 0;
  /** Counts beats, with a fraction. Never jumps, never goes back. */
  beat = 0;
  /** 0..1, how much there is a beat to trust. */
  steady = 0;
  /** Beats after which the pattern repeats, and how exactly it does, 0..1. */
  cycle = 0;
  again = 0;
  /** The beat as something to move to, 0..1: it leans in just before, peaks on it, falls. Weighted with trust. */
  swing = 0;
  /** For each voice, what begins in it now, and what it expects to. 0..1. */
  readonly heard: Float32Array;
  readonly expected: Float32Array;

  private readonly fft = new FFT(SHORT);
  private readonly win = hann(SHORT);
  private readonly mags = [0, 1, 2].map(() => new Float32Array(SHORT / 2));
  private readonly env = new Float32Array(SIZE); // beginnings, all together
  private readonly own: Float32Array; // and for each voice
  private readonly peaks: Float32Array;
  private readonly spans: [number, number][] = [];
  private spanRate = 0;
  private at = 0; // hops so far
  private filled = 0; // of them, since it was last silent
  private silent = 0;
  private alive = 0;
  private period = 0; // in hops
  private sure = 0; // what steady goes to
  private late = 0; // how far the clock is off, in beats
  private until = 0;
  spread = 0; // how strong the beginnings are, for checking
  private time = -1; // of the sound, in samples
  private owed = 0;

  constructor(private readonly voices: number[], private readonly zones: (flux: [number, number, number], dt: number) => void) {
    this.heard = new Float32Array(voices.length);
    this.expected = new Float32Array(voices.length);
    this.own = new Float32Array(SIZE * voices.length);
    this.peaks = new Float32Array(voices.length).fill(0.2);
  }

  /** `now` is the time of the sound in seconds: hops follow it, whatever the frame rate is. */
  update(wave: Float32Array, rate: number, now: number, dt: number, loud: number): void {
    const hop = Math.round(rate / RATE), time = Math.round(now * rate);
    const passed = this.time < 0 || time < this.time ? 0 : time - this.time;
    this.time = time;
    this.owed += Math.min(passed, rate * 0.5);
    while (this.owed >= hop) {
      this.owed -= hop;
      const end = wave.length - this.owed;
      this.listen(end >= SHORT ? wave : null, end, rate, loud);
    }

    if (this.at >= this.until) { this.until = this.at + 12; this.think(); }

    // Sound that stops takes the beat with it, but not at once: they go on for a few beats, as one does.
    this.alive += ((loud > 0.05 ? 1 : 0) - this.alive) * ease(dt, loud > 0.05 ? 0.1 : 0.8);
    this.steady += (this.sure * this.alive - this.steady) * ease(dt, this.sure > this.steady ? 0.35 : 0.5);
    const each = this.period ? this.period / RATE : 0.5;
    const turn = clamp(1 / each + this.late * 3, 0.5 / each, 1.6 / each) * dt;
    this.beat += turn;
    this.late -= turn - dt / each;
    this.swing = this.steady * this.shape(0.1);

    const n = this.voices.length, lag = this.cycle * this.period;
    for (let v = 0; v < n; v++) {
      const peak = this.peaks[v]!;
      this.heard[v] = this.filled ? clamp(Math.max(this.get(v, 0), this.get(v, 1)) / peak) : 0;
      let e = 0;
      if (lag) {
        // A little ahead: light should be there when the sound is, not after it has been worked out.
        for (const [k, w] of [[1, 0.6], [2, 0.4]] as const) {
          const back = k * lag - 3;
          if (back > SIZE - 4 || back > this.filled) { e /= 0.6; break; }
          const i = Math.floor(back), t = back - i;
          e += w * Math.max(this.get(v, i) * (1 - t) + this.get(v, i + 1) * t, this.get(v, i - 1) * 0.7, this.get(v, i + 2) * 0.7);
        }
      }
      this.expected[v] = clamp(e / peak) * this.again * this.alive;
    }
  }

  /** 0..1 around each beat, `fall` seconds to half. Light and sound are not simultaneous on their way out: 30 ms early. */
  shape(fall: number, every = 1, ahead = 0.03): number {
    const each = ((this.period || 50) / RATE) * every;
    const f = (((this.beat / every + ahead / each) % 1) + 1) % 1;
    const lean = clamp(1 - ((1 - f) * each) / 0.09);
    return Math.max(2 ** (-(f * each) / fall), lean * lean * (3 - 2 * lean));
  }

  /** The number of the beat whose light is on, changing in the dark just before it. */
  count(): number {
    return Math.floor(this.beat + 0.12 / ((this.period || 50) / RATE));
  }

  /** -1..1, on average 0: a pull on the beat, then gliding. */
  stroke(every: number): number {
    const a = (this.beat / every) * Math.PI * 2;
    return 0.8 * Math.cos(a - 0.5) + 0.2 * Math.cos(2 * a - 0.5);
  }

  private get(voice: number, ago: number): number {
    return this.own[voice * SIZE + ((this.at - 1 - ago + SIZE * 4) % SIZE)]!;
  }

  private listen(wave: Float32Array | null, end: number, rate: number, loud: number): void {
    const { re, im } = this.fft;
    const n = this.voices.length, slot = this.at % SIZE;
    const now = this.mags[this.at % 3]!, before = this.mags[(this.at + 1) % 3]!; // two hops ago
    const hz = rate / SHORT;
    if (this.spanRate !== rate) {
      this.spanRate = rate;
      this.spans.length = 0;
      for (const f of this.voices) { const a = Math.max(1, Math.round(f / 1.22 / hz)); this.spans.push([a, Math.max(a + 1, Math.round((f * 1.22) / hz))]); }
    }
    this.silent = loud > 0.03 ? 0 : this.silent + 1;
    if (this.silent > 350) this.filled = 0; else this.filled = Math.min(SIZE, this.filled + 1);
    const rise = new Float32Array(SHORT / 2);
    const flux: [number, number, number] = [0, 0, 0], count = [0, 0, 0];
    if (wave) {
      for (let i = 0; i < SHORT; i++) { re[i] = wave[end - SHORT + i]! * this.win[i]!; im[i] = 0; }
      this.fft.run();
      for (let i = 1; i < SHORT / 2; i++) now[i] = Math.log(1 + (Math.hypot(re[i]!, im[i]!) / (SHORT * 0.25)) * 800);
      for (let i = 1; i < SHORT / 2 - 1; i++) {
        const f = i * hz;
        if (f > 9000) break;
        // Against the neighbours too, so that a note that slides or trembles does not begin all the time.
        rise[i] = Math.max(0, now[i]! - Math.max(before[i]!, before[i - 1]!, before[i + 1]!));
        const zone = f < 190 ? 0 : f < 2000 ? 1 : 2;
        flux[zone]! += rise[i]!; count[zone]!++;
      }
      for (let z = 0; z < 3; z++) flux[z]! *= [2.2, 4, 5][z]! / Math.max(1, count[z]!);
    } else now.fill(0);
    this.zones(flux, 1 / RATE);
    this.env[slot] = flux[0] + 0.7 * flux[1] + 0.5 * flux[2];
    for (let v = 0; v < n; v++) {
      const [a, b] = this.spans[v]!;
      let s = 0;
      for (let i = a; i <= b; i++) s += rise[i]! / (b - a + 1);
      this.own[v * SIZE + slot] = s;
      this.peaks[v] = Math.max(0.25, s, this.peaks[v]! * 2 ** (-1 / (RATE * 5)));
    }
    this.at++;
  }

  /** What the last eight seconds have in common with themselves. */
  private think(): void {
    const n = Math.min(SPAN, this.filled);
    if (n < 180) { this.sure = 0; if (!this.filled) { this.cycle = 0; this.again = 0; this.period = 0; } return; }
    // Smoothed a little: nobody claps to the hundredth of a second.
    const x = new Float32Array(n); // the oldest first
    const raw = (i: number): number => this.env[(this.at - n + i + SIZE * 2) % SIZE]!;
    let mean = 0;
    for (let i = 0; i < n; i++) {
      for (let k = -3; k <= 3; k++) if (i + k >= 0 && i + k < n) x[i]! += raw(i + k) * [0.25, 0.21, 0.12, 0.045][Math.abs(k)]!;
      mean += x[i]! / n;
    }
    for (let i = 0; i < n; i++) x[i]! -= mean;
    const most = Math.min(420, Math.floor(n * 0.7));
    const auto = new Float32Array(most + 1);
    for (let lag = 0; lag <= most; lag++) {
      let s = 0;
      for (let i = lag; i < n; i++) s += x[i]! * x[i - lag]!;
      auto[lag] = s / (n - lag);
    }
    const zero = auto[0]! + 1e-7;
    const near = (lag: number): number => {
      const i = Math.floor(lag), t = lag - i;
      return i + 1 > most ? 0 : (auto[i]! * (1 - t) + auto[i + 1]! * t) / zero;
    };
    let best = -1, period = 0;
    for (let l = 32; l <= 100; l += 0.25) { // 60 to 187 beats a minute
      let v = 0, w = 0;
      for (let k = 1; k <= 4; k++) if (k * l < most) { v += near(k * l) / k ** 0.5; w += 1 / k ** 0.5; }
      if (!w) continue;
      v = (v / w) * Math.exp(-0.5 * (Math.log2(l / 51) / 0.85) ** 2);
      // It takes some persuading to change one's step.
      if (this.period && Math.abs(l / this.period - 1) < 0.05) v *= 1.25;
      if (v > best) { best = v; period = l; }
    }
    if (best <= 0) { this.sure = 0; return; }
    const same = this.period > 0 && Math.abs(period / this.period - 1) < 0.05;
    this.period = same ? this.period + (period - this.period) * 0.35 : period;
    this.bpm = (60 * RATE) / this.period;

    // Where in the beat are we? Try every answer, trust the latest beats the most.
    const P = this.period, tries = 48;
    let top = -1e9, phase = 0, sum = 0, low = 1e9;
    for (let j = 0; j < tries; j++) {
      const ago = (j / tries) * P;
      let s = 0, w = 0;
      for (let k = 0; k < 10; k++) {
        const i = n - 1 - ago - k * P;
        if (i < 1) break;
        const a = Math.floor(i), t = i - a, q = 0.78 ** k;
        s += q * (x[a]! * (1 - t) + (x[a + 1] ?? x[a]!) * t); w += q;
      }
      s /= w || 1;
      sum += s / tries; low = Math.min(low, s);
      if (s > top) { top = s; phase = ago / P; }
    }
    // The window looks back half of its length.
    const wants = phase + (SHORT / 2 / 48000 - 0.005) * RATE / P;
    const off = wrap(wants - this.beat);
    // Unseen, it may simply be set right.
    if (this.steady < 0.04) { this.beat += off < 0 ? off + 1 : off; this.late = 0; } else this.late = off;

    // Trust: does it repeat, and does it stand out? Both, and for long enough.
    const spread = Math.sqrt(zero);
    this.spread = spread;
    this.sure = clamp((near(P) + near(2 * P) - 0.24) / 0.5) * clamp((top - sum) / spread / 0.9) * clamp((n - 160) / 160) * clamp((spread - FAINT) / FAINT);

    // After how many beats does everything come again?
    const voices = this.voices.length;
    let again = 0, cycle = 0;
    for (const c of [1, 2, 3, 4, 6, 8]) {
      const lag = c * P;
      if (lag > most || lag > n * 0.6) break;
      let v = 0;
      for (const shift of [-1, 0, 1]) v = Math.max(v, this.alike(Math.round(lag) + shift, n, voices));
      if (c === this.cycle) v *= 1.06;
      if (v > again * 1.04) { again = v; cycle = c; }
    }
    this.cycle = cycle;
    this.again = clamp((again - 0.12) / 0.45);
  }

  private alike(lag: number, n: number, voices: number): number {
    let with_ = 0, all = 0;
    for (let v = 0; v < voices; v++) {
      const o = v * SIZE;
      let mean = 0;
      for (let i = 0; i < n; i++) mean += this.own[o + ((this.at - 1 - i + SIZE * 2) % SIZE)]! / n;
      // In steps of two hops, each the greater of both: near enough is the same.
      const val = (ago: number): number => {
        const a = this.at - 1 - ago + SIZE * 3;
        return Math.max(this.own[o + (a % SIZE)]!, this.own[o + ((a - 1) % SIZE)]!, this.own[o + ((a + 1) % SIZE)]!) - mean * 1.6;
      };
      for (let i = 1; i + lag < n - 1; i += 2) { const a = val(i), b = val(i + lag); with_ += a * b; all += 0.5 * (a * a + b * b); }
    }
    return with_ / (all + 1e-6);
  }
}
