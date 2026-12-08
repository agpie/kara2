/**
 * A thin wrapper over the YouTube IFrame Player API, loaded once from
 * youtube.com. No API key is needed for the embedded player.
 */

export interface YTPlayer {
  loadVideoById(options: { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getPlaybackRate(): number;
  setVolume(volume: number): void;
  unloadModule?(module: string): void;
  destroy(): void;
}

export const PlayerState = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const;

/** Error codes the player reports. 100, 101 and 150 mean "this video won't play here". */
export const PlayerError = {
  BAD_ID: 2,
  HTML5: 5,
  NOT_FOUND: 100,
  NO_EMBED: 101,
  NO_EMBED_ALSO: 150,
} as const;

export const isUnplayable = (code: number) => code === 100 || code === 101 || code === 150 || code === 2;

interface YTNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      width?: string;
      height?: string;
      host?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let api: Promise<YTNamespace> | null = null;

export function loadYouTubeApi(): Promise<YTNamespace> {
  api ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT!);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      api = null;
      reject(new Error("Couldn't load the YouTube player. Check the internet connection."));
    };
    document.head.append(script);
  });
  return api;
}

export interface PlayerEvents {
  onState: (state: number) => void;
  onError: (code: number) => void;
}

/** Creates a player in `element` with YouTube's controls, captions and extras hidden. */
export async function createPlayer(element: HTMLElement, events: PlayerEvents): Promise<YTPlayer> {
  const YT = await loadYouTubeApi();
  return new Promise((resolve) => {
    const player: YTPlayer = new YT.Player(element, {
      width: '100%',
      height: '100%',
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        cc_load_policy: 0,
        iv_load_policy: 3,
        playsinline: 1,
        rel: 0,
        origin: location.origin,
      },
      events: {
        onReady: () => resolve(player),
        onStateChange: (event) => {
          // Captions can come back with each new video; turn them off again.
          if (event.data === PlayerState.PLAYING) player.unloadModule?.('captions');
          events.onState(event.data);
        },
        onError: (event) => events.onError(event.data),
      },
    });
  });
}
