/**
 * Plays one song at a time on the laptop: the YouTube video, its lyrics from
 * LRCLIB, the smoothed clock the lyrics follow, the fade at the end, and
 * what happens when a video won't play.
 */
import { loadPlayFile } from '../shared/catalog.ts';
import { videoChoices, type FixChange, type SongFix } from '../shared/fixes.ts';
import type { IndexEntry, PlayFile } from '../shared/schema.ts';
import { createClock, type VideoClock } from './clock.ts';
import { chorusStart } from './lyricsEngine.ts';
import { NoSyncedLyrics, getLyrics, matchesCheck, type SongLyrics } from './lyricsStore.ts';
import { PlayerState, createPlayer, isUnplayable, type YTPlayer } from './youtube.ts';

export type LyricsStatus = 'loading' | 'ready' | 'missing' | 'retrying';
export type EndReason = 'finished' | 'skipped' | 'stopped' | 'unplayable';

export interface NowPlaying {
  entry: IndexEntry;
  play: PlayFile;
}

const FADE = 3; // s: volume fades over the last 3 s
const QUICK_FADE_MS = 800; // skip and stop fade out this fast
const OUTRO_FADE_IN_MS = 900;
const OUTRO_FADE_OUT_MS = 1400;
const OUTRO_GIVE_UP_MS = 3000; // the outro hasn't started by then (an ad?): leave it
const SAMPLE_MS = 200; // how often the player is read
const LYRICS_RETRY_MS = 10_000;
const NOTICE_MS = 4_000;
/** Skip intro lands this many seconds before the first line. */
export const INTRO_LEAD = 5;

const round1 = (x: number) => Math.round(x * 10) / 10;

export class Playback {
  song = $state<NowPlaying | null>(null);
  /** The song picked, from the moment it's picked (before its play file arrives) until it ends. */
  picked = $state<IndexEntry | null>(null);
  playing = $state(false);
  buffering = $state(false);
  paused = $state(false);
  /** A YouTube ad is playing before (or inside) the song; the lyrics wait. */
  adPlaying = $state(false);
  /** The song itself (not an ad) has started playing. */
  started = $state(false);
  lyrics = $state<SongLyrics | null>(null);
  lyricsStatus = $state<LyricsStatus>('loading');
  /** The fetched lyrics don't match the song file's fingerprint (LRCLIB record edited). */
  lyricsChanged = $state(false);
  offset = $state(0);
  /** 0–100, before the end-of-song fade. */
  volume = $state(100);
  notice = $state<string | null>(null);
  /** The video's own length, once the player knows it. */
  videoDuration = $state(0);
  /** Between songs: the song that just ended, playing quietly from its chorus. */
  outro = $state<{ title: string; artist: string } | null>(null);
  /** The video playing now, and the ones that can still be tried for this song, in order. */
  videoId = $state<string | null>(null);
  videos = $state<string[]>([]);
  /**
   * Seconds the title splash stays up before every song, even when the video
   * is ready sooner (the host's "Title screen" setting). Time spent on an ad
   * doesn't count: the splash steps aside for ads.
   */
  splashSeconds = 0;
  /** The video is ready but waits, paused, behind the splash. */
  holding = $state(false);

  /** Called once each time a song stops playing, for whatever reason. */
  onEnded: (song: NowPlaying, reason: EndReason) => void = () => {};
  /** Called with every emergency fix made to the song playing (see shared/fixes.ts). */
  onFix: (songId: string, change: FixChange) => void = () => {};

  #player: YTPlayer | null = null;
  #clock: VideoClock | null = null;
  #sampler: ReturnType<typeof setInterval> | undefined;
  #noticeTimer: ReturnType<typeof setTimeout> | undefined;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #token = 0; // bumps with every new song, so late answers for an old song are ignored
  #ending = false;
  #applied = -1; // the volume last sent to the player
  #songStarted = false; // the song itself (not an ad) has played
  #trusted = 0; // the last video time read while the song itself was on
  #loaded: string | null = null; // the video id last sent to the player
  #leaving = false; // fading out before a skip or stop
  #fadeTimer: ReturnType<typeof setInterval> | undefined;
  #outroTimers: ReturnType<typeof setTimeout>[] = [];
  /** The song that ended last, for the outro. */
  #last: { entry: IndexEntry; lyrics: SongLyrics | null; offset: number; duration: number } | null = null;
  #earlyError: number | null = null; // an error before the play file arrived
  #holdLeft = 0; // ms of splash still owed before this song may play
  #released = true; // the splash's time is up: the song may play

  /** Creates the YouTube player inside `element`. Call once, after the Start click. */
  async attach(element: HTMLElement): Promise<void> {
    const player = await createPlayer(element, {
      onState: (state) => this.#onState(state),
      onError: (code) => this.#onError(code),
    });
    this.#player = player;
    // During an ad the player reports state UNSTARTED while getCurrentTime()
    // runs with the ad, so the song's time is only trusted once the song
    // itself has started, and is held still while an ad plays.
    this.#clock = createClock(() => {
      const state = player.getPlayerState();
      if (!this.#songStarted || state === PlayerState.UNSTARTED) {
        return { time: this.#trusted, playing: false, rate: 1 };
      }
      this.#trusted = player.getCurrentTime() || 0;
      return { time: this.#trusted, playing: state === PlayerState.PLAYING, rate: player.getPlaybackRate() || 1 };
    });
    this.#sampler = setInterval(() => this.#tick(), SAMPLE_MS);
  }

  get ready(): boolean {
    return this.#player !== null;
  }

  /** Seconds into the video, smoothed. */
  videoTime(): number {
    return this.#clock?.now() ?? 0;
  }

  /** Seconds into the lyrics: video time − offset. */
  lyricTime(): number {
    return this.videoTime() - this.offset;
  }

  /** Where this song stops: its `end`, or the end of the video. */
  stopAt(): number | null {
    const end = this.song?.play.end ?? null;
    if (end !== null) return end;
    return this.videoDuration > 0 ? this.videoDuration : null;
  }

  /**
   * Plays a song from the start, or from `startAt` seconds (picking up after
   * a reload), applying tonight's fix for it if there is one.
   */
  async play(entry: IndexEntry, options: { startAt?: number; fix?: SongFix; play?: PlayFile } = {}): Promise<void> {
    const player = this.#player;
    if (!player) throw new Error('The player is not ready yet');
    const { fix } = options;
    const token = ++this.#token;
    clearTimeout(this.#retryTimer);
    this.stopOutro();
    clearInterval(this.#fadeTimer);
    this.#leaving = false;

    this.song = null;
    this.picked = entry;
    this.lyrics = null;
    this.lyricsStatus = 'loading';
    this.lyricsChanged = false;
    this.paused = false;
    this.videos = [];
    this.#ending = false;
    this.#earlyError = null;
    this.#loaded = null;
    this.holding = false;
    this.#holdLeft = this.splashSeconds * 1000;
    this.#released = this.#holdLeft <= 0;
    this.#setVolume(this.#released ? this.volume : 0);

    // Start the index's video at once, unless tonight's fix says to play
    // another; the play file, with the offset, backups and lyrics id,
    // arrives alongside.
    const startSeconds = (options.startAt ?? 0) > 1 ? options.startAt! : 0;
    const early = !fix || (fix.videoId === null && !fix.unplayable.includes(entry.videoId));
    if (early) {
      this.#load(entry.videoId, startSeconds);
    } else {
      this.#songStarted = false;
      this.started = false;
      this.adPlaying = false;
      this.videoDuration = 0;
      this.#trusted = startSeconds;
    }

    // The workbench passes a draft play file for a song that isn't published yet.
    let play: PlayFile;
    try {
      play = options.play ?? (await loadPlayFile(entry.id));
    } catch (error) {
      if (token === this.#token) {
        player.stopVideo();
        this.picked = null;
      }
      throw error;
    }
    if (token !== this.#token) return;

    this.song = { entry, play };
    this.offset = fix?.offset ?? play.offset;
    this.videos = videoChoices(play.videoId, play.altVideoIds, fix);
    void this.#loadLyrics(play, token);

    if (this.videos.length === 0) {
      this.show('No working video for this song, skipping');
      this.onFix(play.id, { broken: true });
      this.#end('unplayable');
      return;
    }
    if (this.#loaded !== this.videos[0]) this.#load(this.videos[0]!, startSeconds);
    else if (this.#earlyError !== null) this.#onError(this.#earlyError);
  }

  toggle(): void {
    if (!this.#player || !this.song) return;
    if (this.playing) this.#player.pauseVideo();
    else this.#player.playVideo();
  }

  /** Stops the song, with a short fade, and holds: nothing starts until the host says so. */
  stop(): void {
    this.#fadeOutThen('stopped');
  }

  /** Ends the song, with a short fade, and moves on to the next one. */
  skip(): void {
    this.#fadeOutThen('skipped');
  }

  /**
   * Between songs: plays the song that just ended from its chorus, quietly
   * (half the volume), fading in, and fading out over the end of the gap.
   * Rewinds the video still loaded rather than loading it again, so no new
   * ad. The chorus is found from the lyrics; without repeats, a quarter of
   * the way in.
   */
  playOutro(gapMs: number): void {
    const last = this.#last;
    const player = this.#player;
    if (!last || !player || gapMs < OUTRO_FADE_IN_MS + OUTRO_FADE_OUT_MS) return;
    const chorus = last.lyrics ? chorusStart(last.lyrics.lines) : null;
    const length = last.duration || last.entry.length || 0;
    let at = chorus !== null ? chorus + last.offset - 0.5 : length * 0.25;
    if (!(at > 0)) at = 30;

    this.outro = { title: last.entry.title, artist: last.entry.artist };
    this.#setVolume(0);
    player.seekTo(at, true);
    player.playVideo();
    this.#fadeTo(Math.round(this.volume / 2), OUTRO_FADE_IN_MS);
    this.#outroTimers = [
      setTimeout(() => this.#fadeTo(0, OUTRO_FADE_OUT_MS), Math.max(0, gapMs - OUTRO_FADE_OUT_MS)),
      setTimeout(() => {
        if (this.outro && player.getPlayerState() !== PlayerState.PLAYING) this.stopOutro();
      }, OUTRO_GIVE_UP_MS),
    ];
  }

  /** Ends the outro, if one is playing. */
  stopOutro(): void {
    for (const timer of this.#outroTimers) clearTimeout(timer);
    this.#outroTimers = [];
    if (!this.outro) return;
    clearInterval(this.#fadeTimer);
    this.outro = null;
    this.#player?.stopVideo();
  }

  /** Moves the lyrics later (+) or earlier (−) for this song, and keeps it as tonight's fix. */
  nudge(seconds: number): void {
    this.setOffset(this.offset + seconds);
  }

  /** Sets the lyrics offset for this song to `seconds`, and keeps it as tonight's fix. */
  setOffset(seconds: number): void {
    const song = this.song;
    if (!song || !Number.isFinite(seconds)) return;
    this.offset = round1(seconds);
    this.show(`Lyrics ${this.offset > 0 ? '+' : ''}${this.offset.toFixed(1)} s`);
    this.onFix(song.play.id, { offset: this.offset === song.play.offset ? null : this.offset });
  }

  /** When the first sung line starts, in lyric seconds; null without lyrics. */
  firstLineAt(): number | null {
    const first = this.lyrics?.lines.find(([, text]) => text.trim() !== '');
    return first ? first[0] : null;
  }

  /** Seconds of intro left before the first line; null if the song isn't playing or has no lyrics. */
  introLeft(): number | null {
    const first = this.firstLineAt();
    if (first === null || !this.song || !this.started || this.adPlaying) return null;
    return first - this.lyricTime();
  }

  /** Skip intro: jumps to `lead` seconds before the first line, if that's ahead. */
  skipIntro(lead = INTRO_LEAD): boolean {
    const left = this.introLeft();
    if (left === null || left <= lead + 1) return false;
    this.seek(this.videoTime() + left - lead);
    this.show('Skipped the intro');
    return true;
  }

  /** Jumps to `lead` seconds before lyric line `index`, at the current offset. */
  seekToLine(index: number, lead = INTRO_LEAD): void {
    const line = this.lyrics?.lines[index];
    if (line) this.seek(line[0] + this.offset - lead);
  }

  /** Puts the song file's own offset back. */
  resetOffset(): void {
    if (this.song) this.offset = this.song.play.offset;
  }

  /** Switches to the next video that can be tried for this song, at the same point. */
  switchVideo(): void {
    const song = this.song;
    if (!song) return;
    if (this.videos.length < 2) {
      this.show('No backup video for this song');
      return;
    }
    const at = this.videos.indexOf(this.#loaded ?? '');
    const next = this.videos[(at + 1) % this.videos.length]!;
    this.#load(next, this.videoTime());
    this.onFix(song.play.id, { videoId: next === song.play.videoId ? null : next });
    this.show(next === song.play.videoId ? 'Back to the main video' : 'Switched to a backup video');
  }

  /** Jumps to `seconds` into the video. */
  seek(seconds: number): void {
    if (!this.song || !this.#player) return;
    this.#player.seekTo(Math.max(0, seconds), true);
    this.#clock?.sample();
  }

  /** Plays the song again from the start. */
  restart(): void {
    if (!this.song || !this.#player) return;
    this.#ending = false;
    this.#player.seekTo(0, true);
    this.#player.playVideo();
    this.#setVolume(this.volume);
    this.#clock?.sample();
    this.show('Restarted');
  }

  setVolume(volume: number, announce = true): void {
    this.volume = Math.max(0, Math.min(100, Math.round(volume)));
    this.#setVolume(this.volume);
    if (announce) this.show(`Volume ${this.volume}`);
  }

  show(message: string): void {
    this.notice = message;
    clearTimeout(this.#noticeTimer);
    this.#noticeTimer = setTimeout(() => (this.notice = null), NOTICE_MS);
  }

  destroy(): void {
    this.stopOutro();
    clearInterval(this.#fadeTimer);
    clearInterval(this.#sampler);
    clearTimeout(this.#retryTimer);
    clearTimeout(this.#noticeTimer);
    this.#player?.destroy();
    this.#player = null;
  }

  // ------------------------------------------------------------ inside

  async #loadLyrics(play: PlayFile, token: number): Promise<void> {
    try {
      const lyrics = await getLyrics(play.lrcId);
      if (token !== this.#token) return;
      this.lyrics = lyrics;
      this.lyricsStatus = 'ready';
      this.lyricsChanged = !matchesCheck(lyrics, play.lrcCheck);
      if (this.lyricsChanged) {
        console.warn(`[kara2] ${play.id}: LRCLIB lyrics differ from the song file's fingerprint`, {
          expected: play.lrcCheck,
          fetched: lyrics.check,
        });
        this.onFix(play.id, { lyricsChanged: { expected: play.lrcCheck, fetched: lyrics.check } });
      }
    } catch (error) {
      if (token !== this.#token) return;
      if (error instanceof NoSyncedLyrics) {
        this.lyricsStatus = 'missing';
        this.show('No synced lyrics for this song');
        return;
      }
      console.warn(`[kara2] ${play.id}: lyrics fetch failed, retrying`, error);
      if (this.lyricsStatus !== 'retrying') this.show("Lyrics aren't loading. Still trying…");
      this.lyricsStatus = 'retrying';
      this.#retryTimer = setTimeout(() => this.#loadLyrics(play, token), LYRICS_RETRY_MS);
    }
  }

  #tick(): void {
    const player = this.#player;
    if (!player || !this.#clock) return;
    this.#clock.sample();
    if (this.#ending || this.#leaving) return;

    const state = player.getPlayerState();
    const ad = state === PlayerState.UNSTARTED && (player.getCurrentTime() || 0) > 0.3;
    if (this.picked && ad !== this.adPlaying) this.adPlaying = ad;

    // The splash owes its time first. It only counts while the splash is on
    // screen (not during an ad), and the song stays silent meanwhile; an ad
    // keeps its sound.
    if (this.picked && !this.#released) {
      this.#setVolume(ad ? this.volume : 0);
      if (!ad) this.#holdLeft -= SAMPLE_MS;
      if (this.#holdLeft <= 0) this.#release();
      return;
    }
    if (!this.song) return;

    const stopAt = this.stopAt();
    if (stopAt === null) return;
    const left = stopAt - this.videoTime();
    if (left <= 0.05) {
      this.#end('finished');
    } else if (left < FADE) {
      this.#setVolume((this.volume * left) / FADE);
    } else {
      this.#setVolume(this.volume);
    }
  }

  #onState(state: number): void {
    if (this.outro) return; // the outro is not a song: leave the song's state alone
    if (!this.#released && this.picked) {
      // The song is ready before the splash's time is up: hold it, silent
      // and paused at its start, until #release.
      if (state === PlayerState.PLAYING) {
        this.#setVolume(0);
        this.#player?.pauseVideo();
        this.holding = true;
      }
      return;
    }
    this.playing = state === PlayerState.PLAYING;
    this.buffering = state === PlayerState.BUFFERING;
    this.paused = state === PlayerState.PAUSED;
    if (this.playing) {
      this.#songStarted = true;
      this.started = true;
      this.adPlaying = false;
    }
    if (this.playing && this.#player) {
      const duration = this.#player.getDuration();
      if (duration > 0) this.videoDuration = duration;
    }
    this.#clock?.sample();
    if (state === PlayerState.ENDED && this.song && !this.#ending) this.#end('finished');
  }

  #onError(code: number): void {
    console.warn(`[kara2] player error ${code}`, this.#loaded);
    const song = this.song;
    if (!song) {
      // Before the play file arrives: deal with it once it does.
      if (this.picked) this.#earlyError = code;
      return;
    }
    this.#earlyError = null;
    if (!isUnplayable(code)) {
      this.show(`The video stopped (error ${code})`);
      return;
    }

    // This video won't play: note it, and try the next one at the same point.
    const failed = this.#loaded;
    if (failed) this.onFix(song.play.id, { unplayable: failed });
    this.videos = this.videos.filter((v) => v !== failed);
    const next = this.videos[0];
    if (next) {
      this.show('Video unavailable, trying a backup');
      this.#load(next, this.#trusted);
    } else {
      this.show('No working video for this song, skipping');
      this.onFix(song.play.id, { broken: true });
      this.#end('unplayable');
    }
  }

  /** The splash's time is up: let the song play (from where it was held). */
  #release(): void {
    this.#released = true;
    this.#setVolume(this.volume);
    if (!this.holding) return;
    this.holding = false;
    this.#player?.seekTo(this.#trusted, true);
    this.#player?.playVideo();
  }

  /** Loads a video into the player; the lyrics wait until it's playing. */
  #load(videoId: string, startSeconds: number): void {
    this.#loaded = videoId;
    this.videoId = videoId;
    this.#songStarted = false;
    this.started = false;
    this.adPlaying = false;
    this.videoDuration = 0;
    this.#trusted = startSeconds > 1 ? startSeconds : 0;
    this.#player?.loadVideoById({ videoId, startSeconds: this.#trusted });
    this.#clock?.sample();
  }

  #end(reason: EndReason): void {
    const song = this.song;
    if (!song || this.#ending) return;
    this.#ending = true;
    this.#leaving = false;
    this.holding = false;
    this.#released = true;
    this.#token++;
    clearTimeout(this.#retryTimer);
    clearInterval(this.#fadeTimer);
    // Keep the video loaded after a song that played, for the outro.
    this.#last =
      reason === 'finished' || reason === 'skipped'
        ? { entry: song.entry, lyrics: this.lyrics, offset: this.offset, duration: this.videoDuration }
        : null;
    if (this.#last) this.#player?.pauseVideo();
    else this.#player?.stopVideo();
    this.song = null;
    this.picked = null;
    this.lyrics = null;
    this.playing = false;
    this.paused = false;
    this.adPlaying = false;
    this.started = false;
    this.videoId = null;
    this.videos = [];
    this.#loaded = null;
    this.onEnded(song, reason);
  }

  /** Fades the volume to `target` over `ms`, then calls `done`. */
  #fadeTo(target: number, ms: number, done?: () => void): void {
    clearInterval(this.#fadeTimer);
    const from = this.#applied < 0 ? this.volume : this.#applied;
    const steps = Math.max(1, Math.round(ms / 40));
    let i = 0;
    this.#fadeTimer = setInterval(() => {
      i++;
      this.#setVolume(from + ((target - from) * i) / steps);
      if (i >= steps) {
        clearInterval(this.#fadeTimer);
        done?.();
      }
    }, 40);
  }

  /** Skip and stop: fade out quickly, then end. Straight away if nothing is audible. */
  #fadeOutThen(reason: EndReason): void {
    if (!this.song || this.#ending || this.#leaving) return;
    if (!this.playing) {
      this.#end(reason);
      return;
    }
    this.#leaving = true;
    this.#fadeTo(0, QUICK_FADE_MS, () => this.#end(reason));
  }

  #setVolume(volume: number): void {
    const v = Math.round(volume);
    if (v === this.#applied) return;
    this.#applied = v;
    this.#player?.setVolume(v);
  }
}
