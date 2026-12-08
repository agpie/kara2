/**
 * The shapes of kara2's song data, shared by the app and the build scripts.
 *
 *   catalog/songs/<id>.json   SongFile     one per song, written by hand or by add-songs
 *   data/index.json           CatalogIndex the whole songbook, small, loaded at start
 *   data/lyrics/<id>.json     LyricsFile   one per song, loaded when the song is queued
 */
import { z } from 'zod';

// ---------------------------------------------------------------- building blocks

/** `title--artist`, lowercase words joined by single hyphens. See slug.ts. */
export const SongId = z
  .string()
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*--[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'must be "title--artist" in lowercase with hyphens, e.g. 24k-magic--bruno-mars',
  );

/** A YouTube video id: 11 characters of letters, digits, - and _. */
export const VideoId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{11}$/, 'must be an 11-character YouTube video id');

/** A calendar date, YYYY-MM-DD. */
export const IsoDate = z.iso.date({ error: 'must be a date written YYYY-MM-DD' });

/** Seconds into the video or the lyrics. */
const Seconds = z.number().finite().nonnegative();

/** A part's position in `parts`, counting from 0. */
const PartIndex = z.number().int().nonnegative();

/**
 * Who sings a line:
 *   0, 1, …      one part
 *   "all"        everyone
 *   [[0, 0], [9, 1]]   split mid-line: from character 0 part 0 sings, from character 9 part 1
 */
export const LinePart = z.union([
  PartIndex,
  z.literal('all'),
  z.array(z.tuple([z.number().int().nonnegative(), PartIndex])).min(1),
]);

/** One lyric line: [start time in lyric seconds, text, optional part]. */
export const LyricLine = z.union([
  z.tuple([Seconds, z.string()]),
  z.tuple([Seconds, z.string(), LinePart]),
]);

export const Part = z.strictObject({
  name: z.string().trim().min(1).max(40),
});

// ---------------------------------------------------------------- song file

const SongFileShape = z.strictObject({
  id: SongId,
  title: z.string().trim().min(1),
  artist: z.string().trim().min(1),
  videoId: VideoId,
  /** Backup videos, tried in order when the main one won't play. */
  altVideoIds: z.array(VideoId).default([]),
  /** The LRCLIB record the lyrics came from; null for lyrics written by hand. */
  lrcId: z.number().int().positive().nullable(),
  /** Seconds. Positive = lyrics later. Lyric time = video time − offset. */
  offset: z.number().finite().min(-60).max(60),
  /** Seconds into the video to stop at; null plays to the end of the video. */
  end: z.number().finite().positive().nullable(),
  /** Track length in seconds, from LRCLIB. Null until the song is complete. */
  duration: z.number().finite().positive().nullable(),
  /** Named parts for duets and group songs; null for a solo song. */
  parts: z.array(Part).min(2).nullable(),
  added: IsoDate,
  lyrics: z.strictObject({
    source: z.enum(['lrclib', 'manual']),
    /** When the lyrics were saved; null until they have been. */
    fetched: IsoDate.nullable(),
    lines: z.array(LyricLine),
  }),
});

/** Checks that need more than one field at a time. */
export const SongFile = SongFileShape.superRefine((song, ctx) => {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: 'custom', path, message });

  if (song.altVideoIds.includes(song.videoId)) {
    issue(['altVideoIds'], 'repeats the main videoId');
  }
  if (new Set(song.altVideoIds).size !== song.altVideoIds.length) {
    issue(['altVideoIds'], 'has the same video twice');
  }
  if (song.end !== null && song.duration !== null && song.end > song.duration + 1) {
    issue(['end'], `is after the end of the track (${song.duration} s)`);
  }

  const partCount = song.parts?.length ?? 0;
  let previous = -Infinity;

  song.lyrics.lines.forEach((line, i) => {
    const [time, text, part] = line;
    const at = ['lyrics', 'lines', i];

    if (time < previous) issue(at, `starts at ${time} s, before the line above it (${previous} s)`);
    previous = time;

    if (part === undefined) {
      if (partCount > 0) issue(at, 'needs a part: this song has parts');
      return;
    }
    if (partCount === 0) {
      issue(at, 'has a part, but the song has no "parts"');
      return;
    }
    if (part === 'all') return;

    const parts = typeof part === 'number' ? [part] : part.map(([, p]) => p);
    for (const p of parts) {
      if (p >= partCount) issue(at, `uses part ${p}, but there are only ${partCount} parts (0–${partCount - 1})`);
    }

    if (Array.isArray(part)) {
      if (part[0]?.[0] !== 0) issue(at, 'split must start at character 0');
      for (let k = 1; k < part.length; k++) {
        if (part[k]![0] <= part[k - 1]![0]) issue(at, 'split positions must increase');
      }
      const last = part[part.length - 1]![0];
      if (last >= text.length) issue(at, `split at character ${last} is past the end of the line`);
    }
  });
});

export type SongFile = z.infer<typeof SongFile>;
export type SongFileInput = z.input<typeof SongFile>;
export type LyricLine = z.infer<typeof LyricLine>;
export type LinePart = z.infer<typeof LinePart>;
export type Part = z.infer<typeof Part>;

/** A song file is complete when it has everything it needs to play on the night. */
export function missingForNight(song: SongFile): string[] {
  const missing: string[] = [];
  if (song.lyrics.lines.length === 0) missing.push('lyrics');
  if (song.duration === null) missing.push('duration');
  return missing;
}

// ---------------------------------------------------------------- built files

export const INDEX_FORMAT = 1;

/** One row of the songbook, as little as search and browsing need. */
export const IndexEntry = z.strictObject({
  id: SongId,
  title: z.string(),
  artist: z.string(),
  /** Seconds that will play: `end` if set, otherwise `duration`; null if unknown. */
  length: z.number().nonnegative().nullable(),
  /** 0 for a solo song; 2 or more for a duet or group song. */
  parts: z.number().int().nonnegative(),
  videoId: VideoId,
});

export const CatalogIndex = z.strictObject({
  format: z.literal(INDEX_FORMAT),
  /** When the index was built (ISO date and time). */
  built: z.string(),
  count: z.number().int().nonnegative(),
  songs: z.array(IndexEntry),
});

/** Everything the host needs to play a queued song. */
export const LyricsFile = z.strictObject({
  format: z.literal(INDEX_FORMAT),
  id: SongId,
  videoId: VideoId,
  altVideoIds: z.array(VideoId),
  offset: z.number(),
  end: z.number().nullable(),
  parts: z.array(Part).nullable(),
  lines: z.array(LyricLine),
});

export type IndexEntry = z.infer<typeof IndexEntry>;
export type CatalogIndex = z.infer<typeof CatalogIndex>;
export type LyricsFile = z.infer<typeof LyricsFile>;
