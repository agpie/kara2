/**
 * The night on the laptop: the queue, the song playing, the gap between
 * songs, tonight's history and the settings. It is the only copy of the
 * night's state (phones get copies from it in milestone 3), and it is saved
 * to the laptop's browser storage after every change, so a reload picks up
 * where it left off.
 */
import { del, get, set } from 'idb-keyval';
import { loadPlayFile } from '../shared/catalog.ts';
import { applyChange, bundleFileName, isEmptyFix, makeBundle, type FixChange, type SongFix } from '../shared/fixes.ts';
import {
  DEFAULT_SETTINGS,
  HOST_DEVICE,
  SavedParty,
  afterSong,
  canQueue,
  makeEntry,
  moveEntry,
  removeEntry,
  type EndHow,
  type GapSeconds,
  type SplashSeconds,
  type HistoryEntry,
  type QueueEntry,
  type Settings,
} from '../shared/queue.ts';
import type { IndexEntry } from '../shared/schema.ts';
import { makeRoomCode, type GuestState } from '../shared/protocol.ts';
import { prefetchLyrics } from './lyricsStore.ts';
import type { Playback } from './playback.svelte.ts';

export type Phase = 'idle' | 'playing' | 'gap';

const KEY = 'kara2:party';
const POSITION_SAVE_MS = 3_000;

interface Current {
  entry: QueueEntry;
  startedAt: number;
}

/** Fetches a queued song's play file and lyrics now, so it's ready long before it plays. */
export function prefetchSong(songId: string): void {
  loadPlayFile(songId)
    .then((play) => prefetchLyrics(play.lrcId))
    .catch(() => {}); // tried again when the song plays
}

export class Party {
  queue = $state<QueueEntry[]>([]);
  history = $state<HistoryEntry[]>([]);
  settings = $state<Settings>({ ...DEFAULT_SETTINGS });
  current = $state<Current | null>(null);
  phase = $state<Phase>('idle');
  /** The host pressed Stop: the next song waits for Space or Play. */
  held = $state(false);
  /** When the gap countdown reaches zero (ms since epoch). */
  gapEndsAt = $state(0);
  /** Bumps with every change. */
  version = $state(0);
  /** A song that was playing before a reload, picked up again on Start. */
  resume = $state<{ entry: QueueEntry; position: number } | null>(null);
  /** The songbook, by id. */
  songs = $state.raw(new Map<string, IndexEntry>());
  /** Tonight's emergency fixes, newest first. */
  fixes = $state<SongFix[]>([]);
  /** The night's room code: phones join with it. Kept across reloads; New party makes a new one. */
  roomCode = $state(makeRoomCode());

  #playback: Playback;
  #begun = false;
  #resetting = false;
  #gapTimer: ReturnType<typeof setTimeout> | undefined;
  #positionTimer: ReturnType<typeof setInterval> | undefined;
  #saveQueued = false;

  constructor(playback: Playback) {
    this.#playback = playback;
    playback.splashSeconds = this.settings.splash;
    playback.onEnded = (_song, reason) => this.#ended(reason);
    playback.onFix = (songId, change) => this.#fix(songId, change);
  }

  // ------------------------------------------------------------ reading

  song(songId: string | undefined): IndexEntry | undefined {
    return songId ? this.songs.get(songId) : undefined;
  }

  /** The next song to play, if any. */
  get next(): IndexEntry | undefined {
    return this.song(this.queue[0]?.songId);
  }

  get playing(): IndexEntry | undefined {
    return this.song(this.current?.entry.songId);
  }

  // ------------------------------------------------------------ setting up

  /** Loads the saved night, if there is one. Call before Start. */
  async load(songs: IndexEntry[]): Promise<void> {
    this.songs = new Map(songs.map((s) => [s.id, s]));
    const raw = await get(KEY).catch(() => undefined);
    const parsed = SavedParty.safeParse(raw);
    if (!parsed.success) {
      // A first visit (or unreadable data): save at once, so the new room
      // code survives a reload and phones that joined can find the laptop again.
      this.#changed();
      return;
    }
    const saved = parsed.data;
    const known = (e: QueueEntry) => this.songs.has(e.songId);

    this.queue = saved.queue.filter(known);
    this.history = saved.history;
    this.settings = saved.settings;
    this.#playback.splashSeconds = saved.settings.splash;
    this.held = saved.held;
    this.fixes = saved.fixes;
    if (saved.roomCode) this.roomCode = saved.roomCode;
    else this.#changed(); // saved before room codes existed: keep the new one
    this.version = saved.version;
    if (saved.current && known(saved.current.entry)) {
      this.resume = { entry: saved.current.entry, position: saved.current.position };
    }
  }

  /** The Start click: picks up a song from before a reload, or starts the queue. */
  begin(): void {
    if (this.#begun) return;
    this.#begun = true;
    this.#playback.setVolume(this.settings.volume, false);
    for (const e of this.queue) prefetchSong(e.songId);

    clearInterval(this.#positionTimer);
    this.#positionTimer = setInterval(() => {
      if (this.phase === 'playing') this.#save();
    }, POSITION_SAVE_MS);

    const resume = this.resume;
    this.resume = null;
    if (resume) this.#start(resume.entry, resume.position);
    else if (!this.held) this.startNext();
  }

  /** Clears the queue, tonight's history and any song playing. Settings and tonight's fixes stay. */
  newParty(): void {
    this.#resetting = true;
    this.#playback.stop();
    this.#resetting = false;
    clearTimeout(this.#gapTimer);
    this.queue = [];
    this.history = [];
    this.current = null;
    this.resume = null;
    this.held = false;
    this.phase = 'idle';
    this.roomCode = makeRoomCode();
    this.#changed();
  }

  // ------------------------------------------------------------ the queue

  /** Whether a song can be queued now: only one copy at a time, queued or playing. */
  canQueue(songId: string): boolean {
    return canQueue(this.queue, this.current?.entry.songId, songId);
  }

  /**
   * Adds a song to the end of the queue and starts it if nothing is
   * playing. Returns null, and changes nothing, for an unknown song or one
   * already queued or playing.
   */
  add(songId: string, addedBy: string = HOST_DEVICE, singers: string[] = []): QueueEntry | null {
    if (!this.songs.has(songId) || !this.canQueue(songId)) return null;
    const entry = makeEntry(songId, addedBy, Date.now(), undefined, singers);
    this.queue = [...this.queue, entry];
    prefetchSong(songId);
    this.#changed();
    if (this.#begun && this.phase === 'idle' && !this.held) this.startNext();
    return entry;
  }

  /** Adds a singer to a song queued together (someone else said yes). False if it's no longer queued. */
  addSinger(uid: string, name: string): boolean {
    const entry = this.queue.find((e) => e.uid === uid);
    if (!entry) return false;
    if (!entry.singers.includes(name)) {
      this.queue = this.queue.map((e) => (e.uid === uid ? { ...e, singers: [...e.singers, name] } : e));
      this.#changed();
    }
    return true;
  }

  /** A guest takes back a song they added. Only their own: `addedBy` is the phone's verified id. */
  removeByGuest(uid: string, guestId: string): 'ok' | 'not-yours' | 'not-in-queue' {
    const entry = this.queue.find((e) => e.uid === uid);
    if (!entry) return 'not-in-queue';
    if (entry.addedBy !== guestId) return 'not-yours';
    this.remove(uid);
    return 'ok';
  }

  /**
   * The night as one phone sees it: songs, its own marked, nobody else's
   * (singers named only on songs queued together). The link adds the parts
   * about people: who's online, votes and requests.
   */
  guestState(guestId: string): Omit<GuestState, 'people' | 'introVote' | 'incoming' | 'outgoing' | 'notices'> {
    const current = this.current;
    return {
      version: this.version,
      phase: this.phase,
      held: this.held,
      playing: current
        ? { songId: current.entry.songId, mine: current.entry.addedBy === guestId, singers: current.entry.singers }
        : null,
      gapEndsAt: this.gapEndsAt,
      queue: this.queue.map((e) => ({ uid: e.uid, songId: e.songId, mine: e.addedBy === guestId, singers: e.singers })),
    };
  }

  remove(uid: string): void {
    this.queue = removeEntry(this.queue, uid);
    if (this.queue.length === 0 && this.phase === 'gap') this.#toIdle();
    this.#changed();
  }

  move(uid: string, to: number): void {
    this.queue = moveEntry(this.queue, uid, to);
    this.#changed();
  }

  clear(): void {
    this.queue = [];
    if (this.phase === 'gap') this.#toIdle();
    this.#changed();
  }

  // ------------------------------------------------------------ playing

  /** Starts the first song in the queue now. */
  startNext(): void {
    clearTimeout(this.#gapTimer);
    const [first, ...rest] = this.queue;
    if (!first) {
      this.#toIdle();
      this.#changed();
      return;
    }
    this.queue = rest;
    this.held = false;
    this.#start(first, 0);
  }

  /** Space: pause or play the song; in a gap or while stopped, start the next song. */
  playPause(): void {
    if (this.phase === 'playing') this.#playback.toggle();
    else if (this.queue.length > 0) this.startNext();
  }

  /** N: end this song and move on (or cut the gap short). */
  skip(): void {
    if (this.phase === 'playing') this.#playback.skip();
    else if (this.phase === 'gap') this.startNext();
  }

  /** S: stop the song, and hold the queue until the host plays again. */
  stop(): void {
    if (this.phase === 'playing') {
      this.#playback.stop();
    } else {
      clearTimeout(this.#gapTimer);
      this.held = true;
      this.#toIdle();
      this.#changed();
    }
  }

  // ------------------------------------------------------------ fixes

  fixFor(songId: string | undefined): SongFix | undefined {
    return songId ? this.fixes.find((f) => f.songId === songId) : undefined;
  }

  /** Forgets tonight's fix for a song; the song file's own values apply again. */
  resetFix(songId: string): void {
    this.fixes = this.fixes.filter((f) => f.songId !== songId);
    if (this.current?.entry.songId === songId) this.#playback.resetOffset();
    this.#changed();
  }

  clearFixes(): void {
    this.fixes = [];
    this.#playback.resetOffset();
    this.#changed();
  }

  /** Saves tonight's fixes as one file for the workbench. */
  downloadFixes(): void {
    const bundle = makeBundle($state.snapshot(this.fixes));
    const blob = new Blob([JSON.stringify(bundle, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = bundleFileName();
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  #fix(songId: string, change: FixChange): void {
    const others = this.fixes.filter((f) => f.songId !== songId);
    const fix = applyChange(this.fixFor(songId), songId, change);
    this.fixes = isEmptyFix(fix) ? others : [fix, ...others];
    this.#changed();
  }

  setGap(gap: GapSeconds): void {
    this.settings = { ...this.settings, gap };
    this.#changed();
  }

  setSplash(splash: SplashSeconds): void {
    this.settings = { ...this.settings, splash };
    this.#playback.splashSeconds = splash;
    this.#changed();
  }

  setVolume(volume: number): void {
    this.#playback.setVolume(volume);
    this.settings = { ...this.settings, volume: this.#playback.volume };
    this.#changed();
  }

  // ------------------------------------------------------------ inside

  #start(entry: QueueEntry, position: number): void {
    const song = this.songs.get(entry.songId);
    this.current = { entry, startedAt: Date.now() };
    this.phase = 'playing';
    this.#changed();
    if (!song) {
      this.#ended('unplayable');
      return;
    }
    if (this.queue[0]) prefetchSong(this.queue[0].songId);
    this.#playback.play(song, { startAt: position, fix: $state.snapshot(this.fixFor(song.id)) }).catch((error: Error) => {
      this.#playback.show(`Couldn't play ${song.title}: ${error.message}`);
      if (this.current?.entry.uid === entry.uid) this.#ended('unplayable');
    });
  }

  #ended(how: EndHow): void {
    if (this.#resetting) return;
    const current = this.current;
    if (current) {
      this.history = [
        ...this.history,
        { songId: current.entry.songId, startedAt: current.startedAt, endedAt: Date.now(), how },
      ];
    }
    this.current = null;

    switch (afterSong(how, this.queue.length, this.settings.gap)) {
      case 'hold':
        this.held = true;
        this.#toIdle();
        break;
      case 'idle':
        this.#toIdle();
        break;
      case 'next':
        this.startNext();
        return;
      case 'gap': {
        const ms = this.settings.gap * 1000;
        this.phase = 'gap';
        this.gapEndsAt = Date.now() + ms;
        clearTimeout(this.#gapTimer);
        this.#gapTimer = setTimeout(() => this.startNext(), ms);
        if (how === 'finished' || how === 'skipped') this.#playback.playOutro(ms);
        break;
      }
    }
    this.#changed();
  }

  #toIdle(): void {
    clearTimeout(this.#gapTimer);
    this.#playback.stopOutro();
    this.phase = 'idle';
    this.gapEndsAt = 0;
  }

  #changed(): void {
    this.version++;
    if (this.#saveQueued) return;
    this.#saveQueued = true;
    queueMicrotask(() => {
      this.#saveQueued = false;
      this.#save();
    });
  }

  #save(): void {
    const current = this.current;
    const saved: SavedParty = {
      format: 1,
      version: this.version,
      queue: $state.snapshot(this.queue),
      current: current
        ? { entry: $state.snapshot(current.entry), startedAt: current.startedAt, position: this.#playback.videoTime() }
        : this.resume
          ? { entry: $state.snapshot(this.resume.entry), startedAt: Date.now(), position: this.resume.position }
          : null,
      history: $state.snapshot(this.history),
      settings: $state.snapshot(this.settings),
      held: this.held,
      fixes: $state.snapshot(this.fixes),
      roomCode: this.roomCode,
      savedAt: Date.now(),
    };
    set(KEY, saved).catch((error) => console.warn('[kara2] could not save the night', error));
  }

  /** For tests and the developer: forget the saved night entirely. */
  static async forget(): Promise<void> {
    await del(KEY);
  }
}
