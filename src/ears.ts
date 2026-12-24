import { FFT, hann } from './fft';

// What the sandbox hears. Two windowed Fourier transforms run side by side, because one cannot be good at both:
// a long window (about 85 ms) tells neighbouring notes apart, a short one (about 21 ms) tells when something began.

export const BANDS = 48;
const LOW = 55;
const HIGH = 7040;
const LONG = 4096;
const SHORT = 1024;

export const bandHz = (i: number): number => LOW * (HIGH / LOW) ** (i / (BANDS - 1));
export const hzBand = (hz: number): number => (Math.log(hz / LOW) / Math.log(HIGH / LOW)) * (BANDS - 1);

const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Share of the way to go in dt, for something that closes half of the gap in `half` seconds. */
export const ease = (dt: number, half: number): number => 1 - 2 ** (-dt / half);

class Onset {
  private mean = 0;
  private dev = 0;
  private rest = 0;
  hit = 0; // strength of a beginning in this very frame, else 0
  glow = 0; // the same, fading

  update(flux: number, dt: number): void {
    this.rest -= dt;
    this.hit = 0;
    if (flux > this.mean + 1.7 * this.dev + 0.35 && this.rest <= 0) {
      this.hit = clamp((flux - this.mean) / 3, 0.25, 1);
      this.rest = 0.13;
    }
    const k = ease(dt, 0.5);
    this.mean = mix(this.mean, flux, k);
    this.dev = mix(this.dev, Math.abs(flux - this.mean), k);
    this.glow = Math.max(this.hit, this.glow * 2 ** (-dt / 0.11));
  }
}

export class Ears {
  /** 0..1 for each of 48 bands, evenly spaced in pitch from 55 Hz to 7 kHz. */
  readonly bands = new Float32Array(BANDS);
  loud = 0; // 0..1
  energy = 0; // loudness over the last few seconds
  pitch = 0; // Hz, of the strongest single voice, 0 when there is none
  voiced = 0; // 0..1, how much there is one clear note
  open = 0; // 0..1, from "ooo" to "aaa"
  bright = 0; // 0..1, where the weight of the spectrum is
  noisy = 0; // 0..1, from a tone to a hiss
  hush = 0; // 0..1, somebody says "shhh"
  readonly bass = new Onset();
  readonly mid = new Onset();
  readonly high = new Onset();
  bpm = 0;
  beat = 0; // counts beats, with a fraction
  steady = 0; // 0..1, trust in the tempo

  private readonly wave = new Float32Array(LONG);
  private readonly long = new FFT(LONG);
  private readonly short = new FFT(SHORT);
  private readonly acf = new FFT(LONG * 2);
  private readonly longWin = hann(LONG);
  private readonly shortWin = hann(SHORT);
  private readonly power = new Float32Array(LONG / 2);
  private readonly before = new Float32Array(SHORT / 2);
  private readonly floor = new Float32Array(BANDS).fill(-70);
  private peak = -30;
  private readonly fluxes = new Float32Array(512); // onset strength, 60 per second, for the tempo
  private fluxAt = 0;
  private fluxClock = 0;
  private fluxMax = 0;
  private tempoClock = 0;

  update(source: AnalyserNode | null, dt: number): void {
    if (source) source.getFloatTimeDomainData(this.wave);
    else this.wave.fill(0);
    const rate = source ? source.context.sampleRate : 48000;

    let sum = 0;
    for (let i = LONG - 2048; i < LONG; i++) sum += this.wave[i]! ** 2;
    const db = 10 * Math.log10(sum / 2048 + 1e-10);
    const loud = clamp((db + 54) / 40);
    this.loud = mix(this.loud, loud, ease(dt, loud > this.loud ? 0.02 : 0.12));
    this.energy = mix(this.energy, this.loud, ease(dt, this.loud > this.energy ? 0.9 : 1.6));

    this.spectrum(rate, dt, db);
    this.onsets(rate, dt, loud);
    this.voice(rate, dt, loud);
    this.tempo(dt);
  }

  private spectrum(rate: number, dt: number, db: number): void {
    const { re, im } = this.long;
    for (let i = 0; i < LONG; i++) { re[i] = this.wave[i]! * this.longWin[i]!; im[i] = 0; }
    this.long.run();
    const scale = 1 / (LONG * 0.25) ** 2;
    let total = 1e-12, weighted = 0, logs = 0, count = 0;
    const hz = rate / LONG;
    for (let i = 1; i < LONG / 2; i++) {
      const p = (re[i]! ** 2 + im[i]! ** 2) * scale;
      this.power[i] = p;
      const f = i * hz;
      if (f > 150 && f < 9000) {
        total += p; weighted += p * Math.log2(f / 150); logs += Math.log(p + 1e-13); count++;
      }
    }
    const k = ease(dt, 0.06);
    const sound = db > -52 ? 1 : 0;
    const flat = Math.exp(logs / count) / (total / count);
    this.bright = mix(this.bright, sound * clamp(weighted / total / 5), k);
    this.noisy = mix(this.noisy, sound * clamp(flat * 2.2), k);

    // Loudness of each band in dB, tilted by 3 dB an octave as music is; then against what this room sounds like when
    // nothing happens, and against the loudest band of late. So it works for a whisper and for a concert.
    const step = (HIGH / LOW) ** (0.5 / (BANDS - 1));
    let top = -90;
    const levels = new Float32Array(BANDS);
    for (let b = 0; b < BANDS; b++) {
      const f = bandHz(b);
      const from = f / step / hz, to = (f * step) / hz;
      let p = 0;
      for (let i = Math.floor(from); i <= Math.ceil(to); i++) {
        const share = clamp(Math.min(i + 0.5, to) - Math.max(i - 0.5, from));
        p += this.power[i]! * share;
      }
      const level = 10 * Math.log10(p + 1e-10) + 3 * Math.log2(f / 220);
      levels[b] = level;
      top = Math.max(top, level);
      const low = this.floor[b]!;
      this.floor[b] = clamp(level < low ? mix(low, level, ease(dt, 0.3)) : low + dt * 0.4, -90, -48);
    }
    this.peak = Math.max(top, this.peak - 2.5 * dt, -46);
    for (let b = 0; b < BANDS; b++) {
      const base = Math.max(this.floor[b]! + 7, this.peak - 34);
      const v = clamp((levels[b]! - base) / Math.max(8, this.peak - base)) ** 1.4 * clamp((db + 60) / 14);
      this.bands[b] = mix(this.bands[b]!, v, ease(dt, v > this.bands[b]! ? 0.012 : 0.085));
    }
  }

  private onsets(rate: number, dt: number, loud: number): void {
    const { re, im } = this.short;
    for (let i = 0; i < SHORT; i++) { re[i] = this.wave[LONG - SHORT + i]! * this.shortWin[i]!; im[i] = 0; }
    this.short.run();
    const hz = rate / SHORT;
    const flux = [0, 0, 0], n = [0, 0, 0];
    for (let i = 1; i < SHORT / 2; i++) {
      const mag = Math.log(1 + (Math.hypot(re[i]!, im[i]!) / (SHORT * 0.25)) * 800);
      const f = i * hz;
      const zone = f < 190 ? 0 : f < 2000 ? 1 : 2;
      if (f < 9000) { flux[zone]! += Math.max(0, mag - this.before[i]!); n[zone]!++; }
      this.before[i] = mag;
    }
    const gate = clamp(loud * 6);
    const [a, b, c] = flux.map((v, i) => (v / n[i]!) * [2.2, 4, 5][i]! * gate) as [number, number, number];
    this.bass.update(a, dt);
    this.mid.update(b, dt);
    this.high.update(c, dt);
    this.fluxMax = Math.max(this.fluxMax, a + 0.6 * b + 0.3 * c);
  }

  /** Pitch from the autocorrelation of the wave, then what the mouth that sings it is doing. */
  private voice(rate: number, dt: number, loud: number): void {
    const { re, im } = this.acf;
    const N = LONG * 2;
    re.fill(0); im.fill(0);
    for (let i = 0; i < LONG; i++) re[i] = this.wave[i]! * this.longWin[i]!;
    this.acf.run();
    for (let i = 0; i < N; i++) { re[i] = re[i]! ** 2 + im[i]! ** 2; im[i] = 0; }
    this.acf.run();
    const zero = re[0]! + 1e-9;
    // The window makes long lags look weaker than they are; undo that.
    const value = (lag: number): number => {
      const x = lag / LONG;
      const w = (1 - x) * (2 / 3 + Math.cos(2 * Math.PI * x) / 3) + Math.sin(2 * Math.PI * x) / (2 * Math.PI);
      return re[lag]! / zero / Math.max(0.2, w);
    };
    const from = Math.floor(rate / 2600), to = Math.floor(rate / 65);
    let best = 0;
    let lag = from;
    while (lag < to && value(lag) > 0.2) lag++; // past the peak at zero
    const start = lag;
    for (; lag < to; lag++) best = Math.max(best, value(lag));
    let found = 0;
    for (lag = start + 1; lag < to && best > 0.4; lag++) {
      const v = value(lag);
      if (v > best * 0.88 && v >= value(lag - 1) && v >= value(lag + 1)) {
        const a = value(lag - 1), b = value(lag + 1);
        found = rate / (lag + (0.5 * (a - b)) / (a - 2 * v + b - 1e-9));
        break;
      }
    }
    const clear = found > 0 && loud > 0.05 ? clamp((best - 0.55) / 0.35) : 0;
    this.voiced = mix(this.voiced, clear, ease(dt, clear > this.voiced ? 0.05 : 0.12));
    if (clear > 0.3) {
      const jump = this.pitch === 0 || Math.abs(Math.log2(found / this.pitch)) > 0.7;
      this.pitch = jump ? found : this.pitch * (found / this.pitch) ** ease(dt, 0.035);
    } else if (this.voiced < 0.05) this.pitch = 0;

    // The first formant is low for "ooo" and "eee" and high for "aaa".
    const band = (a: number, b: number): number => {
      let p = 0;
      for (let i = Math.round((a / rate) * LONG); i < (b / rate) * LONG; i++) p += this.power[i]!;
      return p;
    };
    const ratio = 10 * Math.log10((band(580, 1250) + 1e-11) / (band(180, 480) + 1e-11));
    const open = clamp((ratio + 14) / 18) * clamp(loud * 3);
    this.open = mix(this.open, open, ease(dt, 0.05));

    const hiss = this.noisy > 0.28 && this.bright > 0.72 && clear < 0.2 && this.bands[6]! < 0.45 && loud > 0.1;
    this.hush = clamp(this.hush + (hiss ? dt / 0.55 : -dt / 1.2));
  }

  private tempo(dt: number): void {
    this.fluxClock += dt;
    while (this.fluxClock > 1 / 60) {
      this.fluxClock -= 1 / 60;
      this.fluxes[this.fluxAt++ % 512] = this.fluxMax;
      this.fluxMax = 0;
    }
    this.tempoClock += dt;
    if (this.tempoClock > 0.5) {
      this.tempoClock = 0;
      const at = (i: number): number => this.fluxes[(this.fluxAt + i) % 512]!;
      let mean = 0;
      for (let i = 0; i < 512; i++) mean += at(i) / 512;
      const auto = (lag: number): number => {
        let s = 0;
        for (let i = 0; i + lag < 512; i++) s += (at(i) - mean) * (at(i + lag) - mean);
        return s / (512 - lag);
      };
      const zero = auto(0) + 1e-6;
      let best = 0, lag = 0;
      for (let l = 20; l <= 56; l++) {
        // 64 to 180 beats a minute, with a liking for about 110
        const v = ((auto(l) + 0.5 * auto(l * 2)) / zero) * Math.exp(-0.5 * (Math.log2(l / 33) / 0.7) ** 2);
        if (v > best) { best = v; lag = l; }
      }
      this.steady = mix(this.steady, clamp(best * 2) * clamp(this.energy * 6), 0.4);
      if (best > 0.12) {
        const bpm = 3600 / lag;
        this.bpm = Math.abs(bpm - this.bpm) > 9 ? bpm : mix(this.bpm, bpm, 0.3);
      }
    }
    this.beat += (dt * (this.bpm || 60)) / 60;
    const hit = Math.max(this.bass.hit, this.mid.hit * 0.5);
    if (hit > 0) this.beat -= (this.beat - Math.round(this.beat)) * 0.3 * hit;
  }
}
