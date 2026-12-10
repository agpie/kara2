/**
 * The shapes of kara2's song data, shared by the app and the build scripts.
 *
 *   catalog/songs/<id>.json   SongFile     one per song, written by hand or by add-songs
 *   data/index.json           CatalogIndex the whole songbook, small, loaded at start
 *   data/songs/<id>.json      PlayFile     one per song, loaded by the host when queued
 *
 * No lyrics are stored anywhere in the repo or the site. The host fetches
 * them from LRCLIB by `lrcId` when a song is queued (see lrc.ts); the song
 * file keeps only a fingerprint of them and, for duets, who sings each line.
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

/** A part's position in `parts`, counting from 0. */
const PartIndex = z.number().int().nonnegative();

/**
 * Who sings one LRCLIB line:
 *   0, 1, …            one part
 *   "all"              everyone
 *   [[0, 0], [9, 1]]   split mid-line: from character 0 part 0 sings, from character 9 part 1
 *   [[0, 0], [9, "all"]]   …or everyone joins in for the rest of the line
 */
export const LinePart = z.union([
  PartIndex,
  z.literal('all'),
  z.array(z.tuple([z.number().int().nonnegative(), z.union([PartIndex, z.literal('all')])])).min(1),
]);

export const Part = z.strictObject({
  name: z.string().trim().min(1).max(40),
});

/** A fingerprint of the LRCLIB lyrics when the song was added. See lrc.ts. */
export const LrcCheck = z.strictObject({
  lines: z.number().int().positive(),
  hash: z.string().regex(/^[0-9a-f]{16}$/, 'must be 16 lowercase hex characters'),
});

// ---------------------------------------------------------------- song file

/**
 * Where a song stands with the owner:
 *   unchecked  added but not yet played through: hidden on the night
 *   checked    the lyrics line up, so it can be sung; it may still have to-dos
 *   verified   perfect as it is: only touched again if a link breaks
 */
export const SONG_STATUSES = ['unchecked', 'checked', 'verified'] as const;
export const SongStatus = z.enum(SONG_STATUSES);
export type SongStatus = z.infer<typeof SongStatus>;

/** What a checked song still needs: a better video, better lyrics, or its parts split. */
export const TODO_KINDS = ['video', 'lyrics', 'parts'] as const;
export const Todo = z.enum(TODO_KINDS);
export type Todo = z.infer<typeof Todo>;

/** Can be sung on the night (and shows in the songbook): anything but unchecked. */
export const isPlayable = (song: { status: SongStatus }) => song.status !== 'unchecked';

const SongFileShape = z.strictObject({
  id: SongId,
  title: z.string().trim().min(1),
  artist: z.string().trim().min(1),
  videoId: VideoId,
  /** Backup videos, tried in order when the main one won't play. */
  altVideoIds: z.array(VideoId).default([]),
  /** The LRCLIB record the lyrics are fetched from on the night. */
  lrcId: z.number().int().positive(),
  /** Fingerprint of that record when the song was added; null until it has been taken. */
  lrcCheck: LrcCheck.nullable(),
  /** Seconds, any size (a long video intro can need more than a minute). Positive = lyrics later. Lyric time = video time − offset. */
  offset: z.number().finite(),
  /** Seconds into the video to stop at; null plays to the end of the video. */
  end: z.number().finite().positive().nullable(),
  /** Track length in seconds, from LRCLIB. Null until it has been filled in. */
  duration: z.number().finite().positive().nullable(),
  /** Named parts for duets and group songs; null for a solo song. */
  parts: z.array(Part).min(2).nullable(),
  /** Who sings each LRCLIB line, in order, one entry per line; null for a solo song. */
  lineParts: z.array(LinePart).nullable(),
  /** Unchecked, checked or verified (see SongStatus). New songs start unchecked. */
  status: SongStatus.default('unchecked'),
  /** What still needs doing to a checked song. Empty for a verified one. */
  todo: z.array(Todo).default([]),
  /** The owner's own note about the song, for the workbench. */
  note: z.string().trim().max(300).nullable().default(null),
  added: IsoDate,
});

/**
 * Song files and bundles from before statuses had `checked: true/false`:
 * read that as checked or unchecked.
 */
function fromChecked(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || !('checked' in raw)) return raw;
  const { checked, ...rest } = raw as Record<string, unknown>;
  return 'status' in rest ? rest : { ...rest, status: checked === true ? 'checked' : 'unchecked' };
}

/** Checks that need more than one field at a time. */
export const SongFile = z.preprocess(fromChecked, SongFileShape).superRefine((song, ctx) => {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: 'custom', path, message });

  if (song.altVideoIds.includes(song.videoId)) {
    issue(['altVideoIds'], 'repeats the main videoId');
  }
  if (new Set(song.altVideoIds).size !== song.altVideoIds.length) {
    issue(['altVideoIds'], 'has the same video twice');
  }
  if (new Set(song.todo).size !== song.todo.length) {
    issue(['todo'], 'lists the same thing twice');
  }
  if (song.status === 'verified' && song.todo.length) {
    issue(['todo'], 'a verified song has nothing left to do');
  }
  if (song.end !== null && song.duration !== null && song.end > song.duration + 1) {
    issue(['end'], `is after the end of the track (${song.duration} s)`);
  }

  // Parts and lineParts come together or not at all.
  if (song.parts === null) {
    if (song.lineParts !== null) issue(['lineParts'], 'is set, but the song has no "parts"');
    return;
  }
  if (song.lineParts === null) {
    issue(['lineParts'], 'is needed: the song has parts');
    return;
  }
  if (song.lrcCheck === null) {
    issue(['lrcCheck'], 'is needed for a duet, so a changed LRCLIB record can be spotted');
  } else if (song.lineParts.length !== song.lrcCheck.lines) {
    issue(
      ['lineParts'],
      `has ${song.lineParts.length} entries, but the lyrics have ${song.lrcCheck.lines} lines`,
    );
  }

  const partCount = song.parts.length;
  song.lineParts.forEach((part, i) => {
    const at = ['lineParts', i];
    if (part === 'all') return;

    const used = typeof part === 'number' ? [part] : part.map(([, p]) => p).filter((p) => p !== 'all');
    for (const p of used) {
      if (p >= partCount) issue(at, `uses part ${p}, but there are only ${partCount} parts (0–${partCount - 1})`);
    }

    // Split positions can only be checked against the text on the night.
    if (Array.isArray(part)) {
      if (part[0]?.[0] !== 0) issue(at, 'split must start at character 0');
      for (let k = 1; k < part.length; k++) {
        if (part[k]![0] <= part[k - 1]![0]) issue(at, 'split positions must increase');
      }
    }
  });
});

export type SongFile = z.infer<typeof SongFile>;
export type SongFileInput = z.input<typeof SongFile>;
export type LinePart = z.infer<typeof LinePart>;
export type Part = z.infer<typeof Part>;
export type LrcCheck = z.infer<typeof LrcCheck>;

/** What a song file still lacks before it's fully ready; it can still be built. */
export function missingForNight(song: SongFile): string[] {
  const missing: string[] = [];
  if (song.lrcCheck === null) missing.push('lrcCheck');
  if (song.duration === null) missing.push('duration');
  return missing;
}

// ---------------------------------------------------------------- built files

export const DATA_FORMAT = 5;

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
  /** Unchecked songs are in the index for the workbench, but not shown on the night. */
  status: SongStatus,
  todo: z.array(Todo),
});

export const CatalogIndex = z.strictObject({
  format: z.literal(DATA_FORMAT),
  /** When the index was built (ISO date and time). */
  built: z.string(),
  count: z.number().int().nonnegative(),
  songs: z.array(IndexEntry),
});

/** Everything the host needs to play a queued song, apart from the lyrics themselves. */
export const PlayFile = z.strictObject({
  format: z.literal(DATA_FORMAT),
  id: SongId,
  videoId: VideoId,
  altVideoIds: z.array(VideoId),
  lrcId: z.number().int().positive(),
  lrcCheck: LrcCheck.nullable(),
  offset: z.number(),
  end: z.number().nullable(),
  parts: z.array(Part).nullable(),
  lineParts: z.array(LinePart).nullable(),
  /** The rest of the song file, so the workbench can open any song from the live site. */
  duration: z.number().nullable(),
  status: SongStatus,
  todo: z.array(Todo),
  note: z.string().nullable(),
  added: IsoDate,
});

export type IndexEntry = z.infer<typeof IndexEntry>;
export type CatalogIndex = z.infer<typeof CatalogIndex>;
export type PlayFile = z.infer<typeof PlayFile>;
