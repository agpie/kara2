/**
 * Emergency fixes made on the laptop during the night, one per song:
 * a lyrics offset nudged, a backup video chosen, videos that wouldn't play,
 * or LRCLIB lyrics that no longer match the song file's fingerprint.
 *
 * A fix is kept for the rest of the night (a song queued again plays
 * fixed) and "Download fixes" saves them all as one bundle file, which the
 * developer checks in the workbench and applies to the repo (milestone 4).
 */
import { z } from 'zod';
import { LrcCheck, SongId, VideoId } from './schema.ts';

export const SongFix = z.strictObject({
  songId: SongId,
  /** The lyrics offset to use instead of the song file's; null keeps the file's. */
  offset: z.number().nullable(),
  /** The video to play instead of the song file's main one; null keeps the file's. */
  videoId: VideoId.nullable(),
  /** Videos that wouldn't play tonight (removed, or embedding turned off). */
  unplayable: z.array(VideoId),
  /** No video for this song would play: it was skipped. */
  broken: z.boolean(),
  /** LRCLIB's lyrics no longer match the song file's fingerprint. */
  lyricsChanged: z.strictObject({ expected: LrcCheck.nullable(), fetched: LrcCheck }).nullable(),
  updatedAt: z.number(),
});
export type SongFix = z.infer<typeof SongFix>;

export const FIXES_KIND = 'kara2-fixes';

export const FixesBundle = z.strictObject({
  kind: z.literal(FIXES_KIND),
  format: z.literal(1),
  /** When the bundle was downloaded (ISO date and time). */
  created: z.string(),
  fixes: z.array(SongFix),
});
export type FixesBundle = z.infer<typeof FixesBundle>;

/** One change reported by the player, merged into the song's fix. */
export type FixChange =
  | { offset: number | null }
  | { videoId: string | null }
  | { unplayable: string }
  | { broken: true }
  | { lyricsChanged: SongFix['lyricsChanged'] };

export function emptyFix(songId: string, now = Date.now()): SongFix {
  return { songId, offset: null, videoId: null, unplayable: [], broken: false, lyricsChanged: null, updatedAt: now };
}

/** Applies a change to a song's fix (or a new one). */
export function applyChange(fix: SongFix | undefined, songId: string, change: FixChange, now = Date.now()): SongFix {
  const next: SongFix = { ...(fix ?? emptyFix(songId, now)), updatedAt: now };
  if ('offset' in change) next.offset = change.offset;
  if ('videoId' in change) next.videoId = change.videoId;
  if ('unplayable' in change && !next.unplayable.includes(change.unplayable)) {
    next.unplayable = [...next.unplayable, change.unplayable];
    if (next.videoId === change.unplayable) next.videoId = null;
  }
  if ('broken' in change) next.broken = true;
  if ('lyricsChanged' in change) next.lyricsChanged = change.lyricsChanged;
  return next;
}

/** A fix with nothing in it can be dropped. */
export function isEmptyFix(fix: SongFix): boolean {
  return fix.offset === null && fix.videoId === null && fix.unplayable.length === 0 && !fix.broken && !fix.lyricsChanged;
}

/**
 * The videos to try for a song, in order: the backup chosen tonight, then
 * the song file's main video, then its backups, leaving out any that
 * wouldn't play tonight.
 */
export function videoChoices(main: string, alts: string[], fix?: SongFix): string[] {
  const order = [fix?.videoId, main, ...alts].filter((v): v is string => typeof v === 'string');
  const unique = [...new Set(order)];
  return unique.filter((v) => !fix?.unplayable.includes(v));
}

/** `kara2-fixes-YYYY-MM-DD.json`, in local time. */
export function bundleFileName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `kara2-fixes-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`;
}

export function makeBundle(fixes: SongFix[], now = new Date()): FixesBundle {
  return { kind: FIXES_KIND, format: 1, created: now.toISOString(), fixes: fixes.filter((f) => !isEmptyFix(f)) };
}
