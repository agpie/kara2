/**
 * Working with whole song files outside the build: reading a YouTube link,
 * the songs bundle the workbench downloads, writing a song file the way the
 * repo keeps them, putting a song file back together from what the site
 * publishes, and turning a night's fix into a change to a song.
 */
import { z } from 'zod';
import type { SongFix } from './fixes.ts';
import { SongFile, VideoId, type IndexEntry, type PlayFile } from './schema.ts';

// ---------------------------------------------------------------- YouTube links

/**
 * The video id in a YouTube link, or a bare id. Handles watch?v=, youtu.be/,
 * /shorts/, /embed/, /live/ and m. or music. hosts. Null if there isn't one.
 */
export function parseVideoId(text: string): string | null {
  const input = text.trim();
  if (VideoId.safeParse(input).success) return input;
  let url: URL;
  try {
    url = new URL(input.includes('://') ? input : `https://${input}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0] ?? null;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.searchParams.get('v');
    const path = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
    if (!id && path) id = path[1]!;
  }
  return id && VideoId.safeParse(id).success ? id : null;
}

// ---------------------------------------------------------------- typed offsets

/**
 * An offset typed by hand, in seconds: "62", "-1.5", "+4", or minutes and
 * seconds for a long intro, "1:02" or "1:02.5". Null if it isn't one.
 */
export function parseSeconds(text: string): number | null {
  const m = text.trim().replace(',', '.').match(/^([+-])?(?:(\d+):)?(\d*\.?\d+)$/);
  if (!m) return null;
  const [, sign, minutes, seconds] = m;
  if (minutes !== undefined && Number(seconds) >= 60) return null;
  const value = Number(minutes ?? 0) * 60 + Number(seconds);
  if (!Number.isFinite(value)) return null;
  return Math.round((sign === '-' ? -value : value) * 10) / 10;
}

export const youtubeSearchUrl = (query: string) =>
  `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;

// ---------------------------------------------------------------- the songs bundle

export const SONGS_KIND = 'kara2-songs';

/**
 * What the workbench downloads: whole song files, new or changed, ready to
 * be written into catalog/songs/ by `npm run add-songs`. Kept fixes from a
 * night are already folded into the song files they change.
 */
export const SongsBundle = z.strictObject({
  kind: z.literal(SONGS_KIND),
  format: z.literal(1),
  created: z.string(),
  songs: z.array(SongFile),
});
export type SongsBundle = z.infer<typeof SongsBundle>;

export function songsBundleName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `kara2-songs-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`;
}

// ---------------------------------------------------------------- writing a song file

const ORDER = [
  'id', 'title', 'artist', 'videoId', 'altVideoIds', 'lrcId', 'lrcCheck',
  'offset', 'end', 'duration', 'parts', 'lineParts', 'status', 'todo', 'note', 'added',
] as const;

/**
 * A song file as the repo keeps it: fields in a fixed order, two-space
 * indent, short values (lrcCheck, a part's name, a line's part) on one line.
 */
export function formatSongFile(song: SongFile): string {
  const lines = ORDER.map((key) => {
    const value = song[key];
    let text: string;
    if (key === 'parts' && Array.isArray(value)) {
      text = `[${(value as { name: string }[]).map((p) => `{ "name": ${JSON.stringify(p.name)} }`).join(', ')}]`;
    } else if (key === 'lineParts' && Array.isArray(value)) {
      text = `[\n    ${(value as unknown[]).map((v) => JSON.stringify(v)).join(',\n    ')}\n  ]`;
    } else if (key === 'lrcCheck' && value) {
      const c = value as { lines: number; hash: string };
      text = `{ "lines": ${c.lines}, "hash": ${JSON.stringify(c.hash)} }`;
    } else {
      text = JSON.stringify(value);
    }
    return `  ${JSON.stringify(key)}: ${text}`;
  });
  return `{\n${lines.join(',\n')}\n}\n`;
}

// ---------------------------------------------------------------- back from the site

/**
 * A whole song file put back together from what the site publishes: the
 * index row and the song's play file. Lets the workbench, on the live site,
 * open any song in the songbook.
 */
export function songFromPublished(entry: IndexEntry, play: PlayFile): SongFile {
  return SongFile.parse({
    id: entry.id,
    title: entry.title,
    artist: entry.artist,
    videoId: play.videoId,
    altVideoIds: play.altVideoIds,
    lrcId: play.lrcId,
    lrcCheck: play.lrcCheck,
    offset: play.offset,
    end: play.end,
    duration: play.duration,
    parts: play.parts,
    lineParts: play.lineParts,
    status: play.status,
    todo: play.todo,
    note: play.note,
    added: play.added,
  });
}

// ---------------------------------------------------------------- fixes into songs

export interface FixResult {
  song: SongFile;
  /** What changed, in a few words each. */
  changes: string[];
  /** Things the developer needs to do by hand before keeping it. */
  attention: string[];
}

/**
 * What a night's fix would change in a song file:
 *   a nudged offset          → the new offset
 *   a chosen backup video    → it becomes the main video, the old main a backup
 *   videos that wouldn't play → dropped; the first working backup becomes main
 *   broken (none would play) → flagged: a new video is needed
 *   LRCLIB lyrics changed    → flagged: re-take the fingerprint and check the timing
 */
export function applyFixToSong(song: SongFile, fix: SongFix): FixResult {
  const changes: string[] = [];
  const attention: string[] = [];
  const next: SongFile = { ...song, altVideoIds: [...song.altVideoIds] };

  if (fix.offset !== null && fix.offset !== song.offset) {
    changes.push(`Lyrics offset ${fmt(song.offset)} → ${fmt(fix.offset)} s`);
    next.offset = fix.offset;
  }

  let videos = [next.videoId, ...next.altVideoIds];
  if (fix.videoId && videos.includes(fix.videoId) && fix.videoId !== next.videoId) {
    videos = [fix.videoId, ...videos.filter((v) => v !== fix.videoId)];
    changes.push('A backup video becomes the main video');
  }
  const failed = videos.filter((v) => fix.unplayable.includes(v));
  if (failed.length) {
    const working = videos.filter((v) => !fix.unplayable.includes(v));
    if (working.length) {
      videos = working;
      changes.push(`${failed.length} video${failed.length > 1 ? 's' : ''} that wouldn't play removed`);
    } else {
      attention.push('No video would play: paste a new one before keeping this');
    }
  }
  next.videoId = videos[0]!;
  next.altVideoIds = videos.slice(1);
  if (fix.broken && !attention.length) attention.push('No video would play that night: check the videos');

  if (fix.lyricsChanged) {
    attention.push("LRCLIB's lyrics have changed: open it to re-take the fingerprint and check the timing");
  }

  return { song: next, changes, attention };
}

const fmt = (x: number) => `${x > 0 ? '+' : ''}${x.toFixed(1)}`;
