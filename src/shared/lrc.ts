/**
 * Synced lyrics from LRCLIB, fetched live and never stored in the repo.
 *
 * The song file keeps only facts about the lyrics: the LRCLIB record id, a
 * fingerprint (line count and a short hash) and, for duets, which part sings
 * each line. The fingerprint tells us when an LRCLIB record has been edited
 * since the song was added, because the duet split and the offset may no
 * longer line up.
 */

export const LRCLIB_API = 'https://lrclib.net/api';

/** One timed line: [start time in lyric seconds, text]. Empty text marks a gap. */
export type TimedLine = [time: number, text: string];

export interface LrcCheck {
  lines: number;
  hash: string;
}

/** The fields of an LRCLIB record that kara2 uses. */
export interface LrclibRecord {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string | null;
  duration: number;
  instrumental: boolean;
  syncedLyrics: string | null;
}

// [mm:ss], [mm:ss.x], [mm:ss.xx] or [mm:ss.xxx]; minutes may be more than 2 digits.
const STAMP = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const LEADING_STAMPS = /^(?:\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+/;

/**
 * Parses LRC text into timed lines, sorted by time. A line with several
 * timestamps (a repeated chorus) becomes one line per timestamp. Tag lines
 * such as [ar: …] are dropped. Times are rounded to the hundredth.
 */
export function parseLrc(lrc: string): TimedLine[] {
  const lines: { time: number; text: string; order: number }[] = [];
  let order = 0;

  for (const raw of lrc.split(/\r?\n/)) {
    const lead = raw.match(LEADING_STAMPS);
    if (!lead) continue;

    // Enhanced LRC puts a time before each word, <mm:ss.xx>; kara2 shows the words only.
    const text = raw
      .slice(lead[0].length)
      .replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    for (const m of lead[0].matchAll(STAMP)) {
      const minutes = Number(m[1]);
      const seconds = Number(m[2]);
      const fraction = m[3] ? Number(m[3]) / 10 ** m[3].length : 0;
      const time = Math.round((minutes * 60 + seconds + fraction) * 100) / 100;
      lines.push({ time, text, order: order++ });
    }
  }

  lines.sort((a, b) => a.time - b.time || a.order - b.order);
  return lines.map(({ time, text }) => [time, text]);
}

/**
 * A fingerprint of a set of lines: how many there are and a 64-bit FNV-1a
 * hash of their times and text, as 16 hex characters. The same in the
 * browser and in Node, with no crypto API needed.
 */
export function lrcCheck(lines: TimedLine[]): LrcCheck {
  const canonical = lines.map(([t, text]) => `${t.toFixed(2)}\t${text}`).join('\n');
  return { lines: lines.length, hash: fnv1a64(canonical) };
}

export function sameCheck(a: LrcCheck, b: LrcCheck): boolean {
  return a.lines === b.lines && a.hash === b.hash;
}

function fnv1a64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let hash = 0xcbf29ce484222325n;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

/** Fetches one LRCLIB record by id. Throws on a network error or a bad status. */
export async function fetchLrclib(lrcId: number, signal?: AbortSignal): Promise<LrclibRecord> {
  const response = await fetch(`${LRCLIB_API}/get/${lrcId}`, { signal });
  if (!response.ok) throw new Error(`LRCLIB record ${lrcId}: ${response.status} ${response.statusText}`);
  return (await response.json()) as LrclibRecord;
}

/**
 * Searches LRCLIB by title and artist (used by the workbench, never on the
 * night). Records with synced lyrics come first.
 */
export async function searchLrclib(query: string, signal?: AbortSignal): Promise<LrclibRecord[]> {
  const response = await fetch(`${LRCLIB_API}/search?q=${encodeURIComponent(query)}`, { signal });
  if (!response.ok) throw new Error(`LRCLIB search: ${response.status} ${response.statusText}`);
  const records = (await response.json()) as LrclibRecord[];
  return records.sort((a, b) => Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics));
}
