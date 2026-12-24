import { Score } from './score';

export type Source = 'none' | 'voice' | 'score' | 'file' | 'tab';

/** Where the sound comes from. Nothing is recorded or sent anywhere: it is measured, then forgotten. */
export class Sound {
  source: Source = 'none';
  analyser: AnalyserNode | null = null;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private score: Score | null = null;
  private stream: MediaStream | null = null;
  private player: HTMLAudioElement | null = null;
  private feed: AudioNode | null = null;
  private rumble: GainNode | null = null;
  onend: () => void = () => {};

  private async open(): Promise<{ ctx: AudioContext; analyser: AnalyserNode; master: GainNode }> {
    if (!this.ctx || !this.analyser || !this.master) {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 4096;
      this.master = ctx.createGain();
      this.master.connect(ctx.destination);
      this.score = new Score(ctx, this.join());

      // What the worms themselves sound like: sand, from below. Heard, but not listened to.
      const noise = ctx.createBufferSource();
      noise.buffer = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
      const d = noise.buffer.getChannelData(0);
      let low = 0;
      for (let i = 0; i < d.length; i++) { low += (Math.random() * 2 - 1 - low) * 0.05; d[i] = low * 3; }
      noise.loop = true;
      const cut = ctx.createBiquadFilter();
      cut.type = 'lowpass';
      cut.frequency.value = 240;
      this.rumble = ctx.createGain();
      this.rumble.gain.value = 0;
      noise.connect(cut).connect(this.rumble).connect(this.master);
      noise.start();
    }
    await this.ctx.resume();
    return { ctx: this.ctx, analyser: this.analyser, master: this.master };
  }

  /** A way in that is both heard and listened to. */
  private join(): GainNode {
    const g = this.ctx!.createGain();
    g.connect(this.analyser!);
    g.connect(this.master!);
    return g;
  }

  stop(): void {
    this.score?.stop();
    this.feed?.disconnect();
    this.feed = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.player) { this.player.pause(); URL.revokeObjectURL(this.player.src); this.player = null; }
    this.source = 'none';
  }

  async playScore(bar = 0): Promise<void> {
    await this.open();
    this.stop();
    this.score!.start(bar);
    this.source = 'score';
  }

  async listen(): Promise<void> {
    const { ctx, analyser } = await this.open();
    // As it is: the clean-up made for phone calls would take away the hums and hisses.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    this.stop();
    this.stream = stream;
    this.feed = ctx.createMediaStreamSource(stream);
    this.feed.connect(analyser);
    this.source = 'voice';
  }

  async playFile(file: File): Promise<void> {
    const { ctx } = await this.open();
    this.stop();
    const player = new Audio(URL.createObjectURL(file));
    player.loop = true;
    this.player = player;
    this.feed = ctx.createMediaElementSource(player);
    this.feed.connect(this.join());
    await player.play();
    this.source = 'file';
  }

  /** The sound of another tab, which goes on playing there. */
  async shareTab(): Promise<void> {
    const { ctx, analyser } = await this.open();
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    const [track] = stream.getAudioTracks();
    if (!track) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('That share came without sound. Pick a browser tab and leave "Also share tab audio" on.');
    }
    this.stop();
    this.stream = stream;
    track.addEventListener('ended', () => { this.stop(); this.onend(); });
    this.feed = ctx.createMediaStreamSource(new MediaStream([track]));
    this.feed.connect(analyser);
    this.source = 'tab';
  }

  /** One blow of the thumper in the sand. */
  async thump(): Promise<void> {
    const { ctx } = await this.open();
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.8, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    o.connect(g).connect(this.join());
    o.start(t);
    o.stop(t + 0.5);
  }

  /** 0..1, how much sand is being moved. Silent while the microphone is on, or it would hear itself. */
  murmur(amount: number): void {
    if (!this.rumble || !this.ctx) return;
    this.rumble.gain.setTargetAtTime(this.source === 'voice' ? 0 : amount * 0.5, this.ctx.currentTime, 0.1);
  }
}
