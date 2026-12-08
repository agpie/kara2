/**
 * Lyrics on the laptop: fetched from LRCLIB when a song is queued, then kept
 * in the browser (IndexedDB) so a song queued again, or the same night after
 * a reload, needs no second fetch. Nothing here is ever sent to phones.
 */
import { get, set } from 'idb-keyval';
import { fetchLrclib, lrcCheck, parseLrc, sameCheck, type LrcCheck, type TimedLine } from '../shared/lrc.ts';

export interface SongLyrics {
  lrcId: number;
  lines: TimedLine[];
  /** The fingerprint of the lyrics as fetched. */
  check: LrcCheck;
  /** Track length from LRCLIB, in seconds. */
  duration: number;
  fetchedAt: number;
}

export class NoSyncedLyrics extends Error {
  constructor(lrcId: number) {
    super(`LRCLIB record ${lrcId} has no synced lyrics`);
  }
}

const memory = new Map<number, Promise<SongLyrics>>();
const key = (lrcId: number) => `lyrics:${lrcId}`;

async function load(lrcId: number): Promise<SongLyrics> {
  const saved = await get<SongLyrics>(key(lrcId)).catch(() => undefined);
  if (saved) return saved;

  const record = await fetchLrclib(lrcId);
  if (!record.syncedLyrics) throw new NoSyncedLyrics(lrcId);
  const lines = parseLrc(record.syncedLyrics);
  const lyrics: SongLyrics = {
    lrcId,
    lines,
    check: lrcCheck(lines),
    duration: record.duration,
    fetchedAt: Date.now(),
  };
  await set(key(lrcId), lyrics).catch(() => {}); // storage full or blocked: still usable this time
  return lyrics;
}

/** The lyrics for an LRCLIB record. A failed fetch is forgotten, so the next call tries again. */
export function getLyrics(lrcId: number): Promise<SongLyrics> {
  let pending = memory.get(lrcId);
  if (!pending) {
    pending = load(lrcId);
    memory.set(lrcId, pending);
    pending.catch(() => memory.delete(lrcId));
  }
  return pending;
}

/** Start fetching without waiting; failures are retried later by whoever needs the lyrics. */
export function prefetchLyrics(lrcId: number): void {
  getLyrics(lrcId).catch(() => {});
}

/** Whether fetched lyrics still match the fingerprint in the song file. Unknown (null) counts as a match. */
export function matchesCheck(lyrics: SongLyrics, expected: LrcCheck | null): boolean {
  return expected === null || sameCheck(lyrics.check, expected);
}

/** The song-file facts for an LRCLIB record: for filling in `lrcCheck` and `duration`. */
export async function lrcFacts(lrcId: number) {
  const record = await fetchLrclib(lrcId);
  if (!record.syncedLyrics) throw new NoSyncedLyrics(lrcId);
  return {
    lrcId,
    trackName: record.trackName,
    artistName: record.artistName,
    lrcCheck: lrcCheck(parseLrc(record.syncedLyrics)),
    duration: Math.round(record.duration * 10) / 10,
  };
}
