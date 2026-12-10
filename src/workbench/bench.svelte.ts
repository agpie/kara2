/**
 * The workbench's own state: the songbook as published, the songs bundle
 * being built (new and changed songs), and any night's fixes loaded for
 * review. The bundle and the fixes are kept in the browser, so nothing is
 * lost on a reload before the bundle is downloaded.
 */
import { get, set } from 'idb-keyval';
import { z } from 'zod';
import { loadIndex, loadPlayFile } from '../shared/catalog.ts';
import { FixesBundle, SongFix } from '../shared/fixes.ts';
import { SongFile, type IndexEntry, type SongStatus, type Todo } from '../shared/schema.ts';
import { SONGS_KIND, applyFixToSong, songFromPublished, songsBundleName, type FixResult, type SongsBundle } from '../shared/songs.ts';

const KEY = 'kara2:workbench';


/** A song's status and what it still needs. */
export interface Standing {
  status: SongStatus;
  todo: Todo[];
}

/**
 * What a run in the Check tab goes through:
 *   unchecked  new songs, to line up and mark checked (or verified)
 *   verify     checked songs, to confirm as verified or give to-dos
 *   todo       checked songs that still need something done
 */
export type CheckMode = 'unchecked' | 'verify' | 'todo';

export function inRun(mode: CheckMode, { status, todo }: Standing): boolean {
  if (mode === 'unchecked') return status === 'unchecked';
  if (mode === 'verify') return status === 'checked' && todo.length === 0;
  return status === 'checked' && todo.length > 0;
}

export type DraftKind = 'new' | 'update';

const Draft = z.object({ kind: z.enum(['new', 'update']), song: SongFile, savedAt: z.number() });
export type Draft = z.infer<typeof Draft>;

const LoadedFix = z.object({
  fix: SongFix,
  /** The fixes file it came from. */
  file: z.string(),
  status: z.enum(['pending', 'kept', 'dropped']),
});
export type LoadedFix = z.infer<typeof LoadedFix>;

const Saved = z.object({ drafts: z.array(Draft), fixes: z.array(LoadedFix) });

export class Bench {
  /** The published songbook, by id. */
  songs = $state.raw(new Map<string, IndexEntry>());
  loaded = $state(false);
  loadError = $state<string | null>(null);
  drafts = $state<Draft[]>([]);
  fixes = $state<LoadedFix[]>([]);

  async load(): Promise<void> {
    try {
      const index = await loadIndex();
      this.songs = new Map(index.songs.map((s) => [s.id, s]));
      const saved = Saved.safeParse(await get(KEY).catch(() => undefined));
      if (saved.success) {
        this.drafts = saved.data.drafts;
        this.fixes = saved.data.fixes;
      }
      this.loaded = true;
    } catch (error) {
      this.loadError = (error as Error).message;
    }
  }

  draft(id: string): Draft | undefined {
    return this.drafts.find((d) => d.song.id === id);
  }

  /** A song's status and to-dos: as it stands in the bundle, else as published. */
  standing(id: string): Standing {
    const draft = this.draft(id);
    if (draft) return { status: draft.song.status, todo: draft.song.todo };
    const entry = this.songs.get(id);
    return { status: entry?.status ?? 'unchecked', todo: entry?.todo ?? [] };
  }

  /** Every song, published or in the bundle, that a check run of this kind goes through, by title. */
  idsFor(mode: CheckMode): string[] {
    const rows = new Map<string, { title: string; artist: string }>();
    for (const s of this.songs.values()) rows.set(s.id, s);
    for (const d of this.drafts) rows.set(d.song.id, d.song);
    return [...rows.entries()]
      .filter(([id]) => inRun(mode, this.standing(id)))
      .sort(([, a], [, b]) =>
        a.title.localeCompare(b.title, 'en', { sensitivity: 'base', numeric: true }) ||
        a.artist.localeCompare(b.artist, 'en', { sensitivity: 'base' }),
      )
      .map(([id]) => id);
  }

  /** Video ids used by any song, published or in the bundle, except `exceptId`. */
  videosInUse(exceptId?: string): Map<string, string> {
    const owner = new Map<string, string>();
    for (const s of this.songs.values()) if (s.id !== exceptId) owner.set(s.videoId, s.id);
    for (const d of this.drafts) {
      if (d.song.id === exceptId) continue;
      for (const v of [d.song.videoId, ...d.song.altVideoIds]) owner.set(v, d.song.id);
    }
    return owner;
  }

  /** The whole song file for a published song: from the bundle if it's been changed there. */
  async openSong(id: string): Promise<SongFile> {
    const draft = this.draft(id);
    if (draft) return structuredClone($state.snapshot(draft.song));
    const entry = this.songs.get(id);
    if (!entry) throw new Error(`${id} isn't in the songbook`);
    return songFromPublished(entry, await loadPlayFile(id));
  }

  /** Puts a song into the bundle (replacing an earlier draft of it). */
  keep(song: SongFile): void {
    const kind: DraftKind = this.songs.has(song.id) ? 'update' : 'new';
    const draft: Draft = { kind, song: SongFile.parse(song), savedAt: Date.now() };
    this.drafts = [draft, ...this.drafts.filter((d) => d.song.id !== song.id)];
    this.#save();
  }

  removeDraft(id: string): void {
    this.drafts = this.drafts.filter((d) => d.song.id !== id);
    this.#save();
  }

  clearDrafts(): void {
    this.drafts = [];
    this.#save();
  }

  // ------------------------------------------------------------ fixes

  /** Reads a "Download fixes" file from a night. Returns how many fixes it added. */
  async loadFixesFile(file: File): Promise<number> {
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      throw new Error(`${file.name} isn't a JSON file`);
    }
    const bundle = FixesBundle.safeParse(raw);
    if (!bundle.success) throw new Error(`${file.name} isn't a kara2 fixes file`);
    let count = 0;
    for (const fix of bundle.data.fixes) {
      // The same song from a newer file replaces an older pending one.
      this.fixes = [
        { fix, file: file.name, status: 'pending' },
        ...this.fixes.filter((f) => !(f.fix.songId === fix.songId && f.status === 'pending')),
      ];
      count++;
    }
    this.#save();
    return count;
  }

  /** What a fix would change, applied to the song as it stands (bundle first, then published). */
  async previewFix(loaded: LoadedFix): Promise<FixResult | null> {
    if (!this.songs.has(loaded.fix.songId) && !this.draft(loaded.fix.songId)) return null;
    const song = await this.openSong(loaded.fix.songId);
    return applyFixToSong(song, loaded.fix);
  }

  setFixStatus(loaded: LoadedFix, status: LoadedFix['status']): void {
    this.fixes = this.fixes.map((f) =>
      f.fix.songId === loaded.fix.songId && f.file === loaded.file && f.fix.updatedAt === loaded.fix.updatedAt
        ? { ...f, status }
        : f,
    );
    this.#save();
  }

  clearReviewedFixes(): void {
    this.fixes = this.fixes.filter((f) => f.status === 'pending');
    this.#save();
  }

  // ------------------------------------------------------------ download

  /** Saves the bundle as kara2-songs-YYYY-MM-DD.json for `npm run add-songs`. */
  downloadBundle(): void {
    const bundle: SongsBundle = {
      kind: SONGS_KIND,
      format: 1,
      created: new Date().toISOString(),
      songs: $state.snapshot(this.drafts).map((d) => d.song),
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = songsBundleName();
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  #save(): void {
    const saved = { drafts: $state.snapshot(this.drafts), fixes: $state.snapshot(this.fixes) };
    set(KEY, saved).catch((error) => console.warn('[kara2] could not save the workbench', error));
  }
}

/**
 * One run through the unchecked songs in the Check tab. Lives in the
 * workbench, not the routine's view, so opening a song in the full editor
 * and coming back picks up at the same song.
 */
export class CheckSession {
  readonly mode: CheckMode;
  /** The songs to go through, in order, as they were when the run started. */
  readonly ids: string[];
  /** The song being checked now (= ids.length when the run is over). */
  at = $state(0);
  /** Songs marked checked or verified in this run. */
  done = $state(0);

  constructor(mode: CheckMode, ids: string[]) {
    this.mode = mode;
    this.ids = ids;
  }

  get current(): string | undefined {
    return this.ids[this.at];
  }

  get finished(): boolean {
    return this.at >= this.ids.length;
  }

  next(): void {
    this.at = Math.min(this.ids.length, this.at + 1);
  }

  back(): void {
    this.at = Math.max(0, this.at - 1);
  }
}
