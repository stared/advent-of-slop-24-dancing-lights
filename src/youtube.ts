/** The id in any of the usual links to a video, or null. */
export const videoId = (text: string): string | null => {
  const t = text.trim();
  if (!/^(https?:\/\/)?([\w-]+\.)*(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(t)) return null;
  const url = new URL(/^https?:/i.test(t) ? t : `https://${t}`);
  const id = url.hostname.endsWith('youtu.be') ? url.pathname.slice(1) : url.searchParams.get('v') ?? /\/(?:embed|shorts|live|v)\/([^/]+)/.exec(url.pathname)?.[1] ?? '';
  return /^[\w-]{11}/.exec(id)?.[0] ?? null;
};

type Player = { playVideo(): void; destroy(): void; getVideoData(): { title?: string } };
type Api = { Player: new (at: HTMLElement, options: object) => Player };
declare global { interface Window { YT?: Api; onYouTubeIframeAPIReady?: () => void } }

let api: Promise<Api> | null = null;
const load = (): Promise<Api> => api ??= new Promise((done, fail) => {
  window.onYouTubeIframeAPIReady = () => done(window.YT!);
  const s = document.createElement('script');
  s.src = 'https://www.youtube.com/iframe_api';
  s.onerror = () => { api = null; s.remove(); fail(new Error('YouTube could not be reached.')); };
  document.head.append(s);
});

const ERRORS: Record<number, string> = {
  2: 'YouTube does not know this video.',
  100: 'This video is gone or private.',
  101: 'YouTube will not play this one here: it is gone, or its owner allows it only on YouTube itself. Try another.',
  150: 'YouTube will not play this one here: it is gone, or its owner allows it only on YouTube itself. Try another.',
};

export class Video {
  private readonly box = document.createElement('div');
  private player: Player | null = null;
  private gone = false;
  /** Settles with the title when it plays, or with the reason why it does not. */
  readonly playing: Promise<string>;

  constructor(id: string) {
    this.box.id = 'video';
    const at = document.createElement('div');
    this.box.append(at);
    document.body.append(this.box);
    this.playing = load().then((yt) => new Promise<string>((done, fail) => {
      if (this.gone) { fail(new Error('Stopped.')); return; }
      // Some browsers want one more click, on the video itself.
      const late = setTimeout(() => done('Press play on the video'), 9000);
      this.player = new yt.Player(at, {
        videoId: id, width: '100%', height: '100%',
        playerVars: { autoplay: 1, playsinline: 1, rel: 0 },
        events: {
          onReady: (e: { target: Player }) => e.target.playVideo(),
          onStateChange: (e: { data: number; target: Player }) => {
            if (e.data === 1) { clearTimeout(late); done(e.target.getVideoData().title || 'Playing'); }
            if (e.data === 0) e.target.playVideo();
          },
          onError: (e: { data: number }) => { clearTimeout(late); fail(new Error(ERRORS[e.data] ?? 'YouTube could not play this video.')); },
        },
      });
    }));
  }

  remove(): void {
    this.gone = true;
    this.player?.destroy();
    this.box.remove();
  }
}
