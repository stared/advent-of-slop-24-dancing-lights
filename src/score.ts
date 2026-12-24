// The house band: "Shchedryk" by Mykola Leontovych (1916), better known as Carol of the Bells, taken for a walk in the
// deep desert. Synthesised here, note by note. Its quiet places are for the worms to go back to sleep.

const BEAT = 60 / 138;
const BAR = BEAT * 3;
const BARS = 72;

const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

export class Score {
  private readonly out: GainNode;
  private readonly room: GainNode;
  private readonly noise: AudioBuffer;
  private timer = 0;
  private bar = 0;
  private origin = 0;

  constructor(private readonly ctx: BaseAudioContext, to: AudioNode) {
    const squeeze = ctx.createDynamicsCompressor();
    squeeze.threshold.value = -16;
    squeeze.ratio.value = 5;
    this.out = ctx.createGain();
    this.out.gain.value = 0.75;
    const trim = ctx.createGain();
    trim.gain.value = 0.75;
    this.out.connect(squeeze).connect(trim).connect(to);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const n = this.noise.getChannelData(0);
    for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;

    const tail = ctx.createBuffer(2, ctx.sampleRate * 4, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = tail.getChannelData(c);
      let low = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / ctx.sampleRate;
        low += ((Math.random() * 2 - 1) - low) * (0.12 + 0.6 * Math.exp(-t * 2));
        d[i] = low * Math.exp(-t * 1.7) * Math.min(1, t * 60);
      }
    }
    const hall = ctx.createConvolver();
    hall.buffer = tail;
    this.room = ctx.createGain();
    this.room.gain.value = 0.5;
    this.room.connect(hall).connect(this.out);
  }

  start(fromBar = 0): void {
    this.stop();
    this.bar = fromBar;
    this.origin = this.ctx.currentTime + 0.15 - fromBar * BAR;
    this.out.gain.setValueAtTime(0.75, this.ctx.currentTime);
    const pump = (): void => {
      while (this.origin + this.bar * BAR < this.ctx.currentTime + 1.2) {
        this.write(this.bar % BARS, this.origin + this.bar * BAR);
        this.bar++;
      }
    };
    pump();
    this.timer = window.setInterval(pump, 300);
  }

  stop(): void {
    clearInterval(this.timer);
    this.out.gain.cancelScheduledValues(this.ctx.currentTime);
    this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
  }

  /** All that begins in one bar. */
  private write(bar: number, t: number): void {
    const inside = (a: number, b: number): boolean => bar >= a && bar < b;
    const step = bar % 4;
    const root = [43, 41, 39, 38][step]!; // G F E-flat D

    // The thumper: alone at first, alone again in the middle, alone at the end.
    if (inside(0, 8) || inside(38, 42) || inside(66, 70)) {
      this.thump(t, 0.8);
      if (bar % 2) this.thump(t + BEAT * 1.5, 0.45);
    }
    // The ostinato everyone knows.
    if (inside(4, 38) || inside(46, 68)) {
      const v = inside(4, 12) ? 0.16 : inside(66, 68) ? 0.1 : 0.2;
      const up = inside(28, 38) || inside(54, 66) ? 12 : 0;
      for (const [at, note] of [[0, 82], [1, 81], [1.5, 82], [2, 79]] as const) {
        this.bell(t + at * BEAT, note, v);
        if (up) this.bell(t + at * BEAT, note - 12, v * 0.7);
      }
      if (inside(20, 38) || inside(54, 66)) {
        const third = [[0, 86], [1, 84], [1.5, 86], [2, 82]] as const;
        for (const [at, note] of third) this.bell(t + at * BEAT, note, v * 0.7);
      }
    }
    if (step === 0 && (inside(8, 38) || inside(42, 66))) this.drone(t, 31, BAR * 4.1, inside(28, 38) || inside(54, 66) ? 0.26 : 0.15);
    if (inside(12, 38) || inside(50, 66)) this.choir(t, [root + 12, root + 19, root + 24], BAR, inside(12, 20) ? 0.05 : 0.09);

    // The chant.
    if (inside(20, 38) || inside(54, 66)) {
      this.chant(t, root, BEAT * 1.4, 0.34, true);
      this.chant(t + BEAT * 1.5, root, BEAT * 0.45, 0.28, false);
      this.chant(t + BEAT * 2, root, BEAT * 0.9, 0.3, true);
    }
    // Drums, from a pulse to a storm.
    if (inside(16, 38) || inside(50, 66)) {
      const storm = inside(28, 38) || inside(56, 66);
      this.drum(t, 1, storm ? 0.95 : 0.6);
      if (bar % 2 || storm) this.drum(t + BEAT * 1.5, 1.25, 0.5);
      if (storm) {
        this.drum(t + BEAT * 2, 1.1, 0.6);
        this.drum(t + BEAT * 2.5, 1.6, 0.4);
        for (let i = 0; i < 6; i++) this.rattle(t + i * BEAT * 0.5, i % 2 ? 0.05 : 0.1);
      }
    }
    // A voice over the dunes.
    const cry = ({
      24: [[0, 74, 2], [2, 75, 0.5], [2.5, 74, 2], [4.5, 72, 1.2], [6, 70, 3], [9.5, 67, 2]],
      32: [[0, 79, 2.4], [2.5, 81, 0.5], [3, 82, 3], [6, 81, 0.6], [6.6, 79, 0.8], [7.5, 78, 0.8], [8.3, 79, 5]],
      42: [[0, 67, 2], [2, 70, 1], [3, 74, 3.2], [6.5, 75, 0.4], [7, 74, 0.5], [7.5, 72, 1.4], [9, 70, 2.8]],
      46: [[0, 74, 1.5], [1.5, 79, 3], [5, 78, 0.6], [5.6, 79, 0.4], [6, 74, 3], [9, 72, 0.7], [9.7, 70, 0.8], [10.5, 67, 3]],
      58: [[0, 79, 2.4], [2.5, 81, 0.5], [3, 82, 2.6], [6, 86, 3.5], [9.5, 84, 0.5], [10, 82, 2]],
    } as Record<number, [number, number, number][]>)[bar];
    if (cry) this.wail(t, cry, 0.2);
  }

  private envelope(t: number, attack: number, peak: number, decay: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return g;
  }

  private tone(type: OscillatorType, f: number, t: number, length: number): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    o.start(t);
    o.stop(t + length);
    return o;
  }

  private hiss(t: number, length: number): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.start(t, Math.random());
    s.stop(t + length);
    return s;
  }

  private filter(type: BiquadFilterType, f: number, q = 0.7): BiquadFilterNode {
    const b = this.ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  }

  private send(node: AudioNode, wet: number): void {
    node.connect(this.out);
    const g = this.ctx.createGain();
    g.gain.value = wet;
    node.connect(g).connect(this.room);
  }

  private bell(t: number, note: number, v: number): void {
    const f = hz(note);
    for (const [ratio, level, length] of [[1, 1, 1.6], [2, 0.5, 1.1], [2.76, 0.32, 0.7], [5.4, 0.16, 0.35], [8.9, 0.07, 0.15]] as const) {
      const g = this.envelope(t, 0.002, v * level, length);
      this.tone('sine', f * ratio, t, length + 0.1).connect(g);
      this.send(g, 0.5);
    }
  }

  private thump(t: number, v: number): void {
    const g = this.envelope(t, 0.004, v, 0.35);
    const o = this.tone('sine', 95, t, 0.5);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.12);
    o.connect(g);
    this.send(g, 0.25);
    const k = this.envelope(t, 0.001, v * 0.35, 0.05);
    this.hiss(t, 0.1).connect(this.filter('bandpass', 420, 2)).connect(k);
    this.send(k, 0.3);
  }

  private drum(t: number, tune: number, v: number): void {
    const g = this.envelope(t, 0.003, v, 0.6);
    const o = this.tone('sine', 150 * tune, t, 0.8);
    o.frequency.exponentialRampToValueAtTime(58 * tune, t + 0.09);
    o.connect(g);
    this.send(g, 0.4);
    const k = this.envelope(t, 0.001, v * 0.5, 0.09);
    this.hiss(t, 0.15).connect(this.filter('lowpass', 1400)).connect(k);
    this.send(k, 0.4);
  }

  private rattle(t: number, v: number): void {
    const g = this.envelope(t, 0.002, v, 0.06);
    this.hiss(t, 0.1).connect(this.filter('highpass', 6500)).connect(g);
    this.send(g, 0.2);
  }

  private swell(t: number, length: number, v: number, attack: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + attack);
    g.gain.setValueAtTime(v, t + Math.max(attack, length - attack));
    g.gain.linearRampToValueAtTime(0, t + length + attack);
    return g;
  }

  private drone(t: number, note: number, length: number, v: number): void {
    const g = this.swell(t, length, v, 1.1);
    const low = this.filter('lowpass', 130, 2);
    low.frequency.setValueAtTime(110, t);
    low.frequency.linearRampToValueAtTime(340, t + length / 2);
    low.frequency.linearRampToValueAtTime(110, t + length);
    for (const d of [0.997, 1.004, 2.001]) this.tone('sawtooth', hz(note) * d, t, length + 1.3).connect(low);
    low.connect(g);
    this.send(g, 0.15);
  }

  private formants(from: AudioNode, vowel: readonly (readonly [number, number, number])[], to: AudioNode): BiquadFilterNode[] {
    return vowel.map(([f, q, level]) => {
      const b = this.filter('bandpass', f, q);
      const g = this.ctx.createGain();
      g.gain.value = level;
      from.connect(b).connect(g).connect(to);
      return b;
    });
  }

  private choir(t: number, notes: number[], length: number, v: number): void {
    const g = this.swell(t, length, v, 0.35);
    for (const n of notes) for (const d of [0.994, 1.006]) {
      this.formants(this.tone('sawtooth', hz(n) * d, t, length + 0.5), [[420, 4, 1], [850, 6, 0.5], [2600, 8, 0.12]], g);
    }
    this.send(g, 0.8);
  }

  private chant(t: number, note: number, length: number, v: number, open: boolean): void {
    const g = this.swell(t, length, v, 0.05);
    const rough = this.ctx.createGain();
    rough.gain.value = 0.7;
    const growl = this.ctx.createGain();
    growl.gain.value = 0.5;
    this.tone('triangle', hz(note) / 2, t, length + 0.2).connect(growl).connect(rough.gain);
    for (const d of [0.99, 1, 1.013]) this.tone('sawtooth', hz(note) * d, t, length + 0.2).connect(rough);
    const [first, second] = this.formants(rough, [[open ? 380 : 320, 4, 1.4], [open ? 760 : 620, 6, 1], [2300, 9, 0.2]], g);
    if (open) {
      first!.frequency.linearRampToValueAtTime(720, t + length * 0.5);
      second!.frequency.linearRampToValueAtTime(1150, t + length * 0.5);
    }
    this.send(g, 0.35);
  }

  private wail(t: number, line: [number, number, number][], v: number): void {
    const last = line[line.length - 1]!;
    const length = (last[0] + last[2]) * BEAT;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    const voice = this.tone('sawtooth', hz(line[0]![1]) * 0.94, t, length + 1);
    for (const [at, note, held] of line) {
      const s = t + at * BEAT;
      voice.frequency.setTargetAtTime(hz(note), s, 0.055);
      g.gain.setTargetAtTime(v, s, 0.08);
      g.gain.setTargetAtTime(v * 0.45, s + held * BEAT * 0.8, 0.12);
    }
    g.gain.setTargetAtTime(0, t + length, 0.25);
    const depth = this.ctx.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(11, t + length * 0.6);
    this.tone('sine', 5.3, t, length + 1).connect(depth).connect(voice.frequency);
    this.formants(voice, [[780, 4, 1.2], [1250, 6, 0.9], [2900, 9, 0.35]], g);
    this.send(g, 0.9);
  }
}

export const SCORE_SECONDS = BARS * BAR;
