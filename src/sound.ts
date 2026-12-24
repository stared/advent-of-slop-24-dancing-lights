import { Score } from './score';
import { Video } from './youtube';

export type Source = 'none' | 'voice' | 'score' | 'file' | 'youtube';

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
  private video: Video | null = null;
  /** The sound stopped by itself, and why, when there is something to say. */
  onend: (why?: string) => void = () => {};

  /** Can this browser let a page hear itself, a video inside it included? Chrome and Edge on a computer can. */
  readonly canHearPage = 'getDisplayMedia' in (navigator.mediaDevices ?? {}) &&
    'suppressLocalAudioPlayback' in navigator.mediaDevices.getSupportedConstraints();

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
    this.video?.remove();
    this.video = null;
    this.source = 'none';
  }

  async playScore(bar = 0): Promise<void> {
    await this.open();
    this.stop();
    this.score!.start(bar);
    this.source = 'score';
  }

  /** Opens the microphone and gives its name. */
  async listen(): Promise<string> {
    const { ctx, analyser } = await this.open();
    // As it is: the clean-up made for phone calls would take away the hums and hisses.
    const stream = await navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      .catch((e: Error) => {
        throw new Error(e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it next to the address of the page, then try again.'
          : e.name === 'NotFoundError' ? 'No microphone found.' : 'The microphone would not start. Is something else using it?');
      });
    this.stop();
    this.stream = stream;
    const [track] = stream.getAudioTracks();
    track!.addEventListener('ended', () => { this.stop(); this.onend('The microphone was disconnected.'); });
    this.feed = ctx.createMediaStreamSource(stream);
    this.feed.connect(analyser);
    this.source = 'voice';
    return track!.label || 'microphone';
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

  /**
   * A YouTube video, in its own player. A page may not look into that player, so it asks to hear its own tab. Where the
   * browser has no such thing, the microphone listens to the loudspeakers instead.
   */
  async playVideo(id: string): Promise<string> {
    const { ctx, analyser } = await this.open();
    let stream: MediaStream;
    if (this.canHearPage) {
      const wish = { video: true, audio: { suppressLocalAudioPlayback: false }, preferCurrentTab: true, selfBrowserSurface: 'include' };
      stream = await navigator.mediaDevices.getDisplayMedia(wish as DisplayMediaStreamOptions).catch(() => {
        throw new Error('Without sharing this tab they cannot hear the video. Press Play again and allow it.');
      });
      if (!stream.getAudioTracks().length) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error('The tab was shared without its audio. Press Play again and leave the audio switch on.');
      }
    } else {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).catch(() => {
        throw new Error('This browser cannot listen to a video directly, only through the microphone. Allow it, or use Chrome on a computer.');
      });
    }
    this.stop();
    this.stream = stream;
    for (const t of stream.getTracks()) t.addEventListener('ended', () => { if (this.stream === stream) { this.stop(); this.onend(); } });
    this.feed = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    this.feed.connect(analyser);
    this.source = 'youtube';
    const video = new Video(id);
    this.video = video;
    try {
      const title = await video.playing;
      return this.canHearPage ? title : `${title}. Turn the speakers up: they listen through the microphone.`;
    } catch (e) {
      if (this.video === video) this.stop();
      throw e;
    }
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

  /** 0..1, how much sand is being moved. Silent when it would hear itself. */
  murmur(amount: number): void {
    if (!this.rumble || !this.ctx) return;
    this.rumble.gain.setTargetAtTime(this.source === 'voice' || this.source === 'youtube' ? 0 : amount * 0.5, this.ctx.currentTime, 0.1);
  }
}
