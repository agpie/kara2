/**
 * The night's queue and what's saved on the laptop. The queue lists songs,
 * not who added them: `addedBy` is a hidden device id, used only so a guest
 * can take back a song they added. The one exception is a song queued
 * together: its singers chose to be named on it.
 */
import { z } from 'zod';
import { SongFix } from './fixes.ts';
import { SongId } from './schema.ts';

export const GAP_CHOICES = [0, 5, 10, 20, 30] as const;
export type GapSeconds = (typeof GAP_CHOICES)[number];

/** How long the title splash stays up before each song, at least. */
export const SPLASH_CHOICES = [0, 3, 5, 10] as const;
export type SplashSeconds = (typeof SPLASH_CHOICES)[number];

/** The device id the laptop uses for songs it queues itself. */
export const HOST_DEVICE = 'host';

export const QueueEntry = z.strictObject({
  uid: z.string().min(1),
  songId: SongId,
  addedBy: z.string().min(1),
  addedAt: z.number(),
  /** Who's singing it, for a song queued together from the phones; empty otherwise. */
  singers: z.array(z.string()).default([]),
});
export type QueueEntry = z.infer<typeof QueueEntry>;

export const HistoryEntry = z.strictObject({
  songId: SongId,
  startedAt: z.number(),
  endedAt: z.number(),
  how: z.enum(['finished', 'skipped', 'stopped', 'unplayable']),
});
export type HistoryEntry = z.infer<typeof HistoryEntry>;

export const Settings = z.strictObject({
  gap: z.literal(GAP_CHOICES),
  volume: z.number().int().min(0).max(100),
  /** Seconds the title splash stays up before each song (longer if there's an ad). */
  splash: z.literal(SPLASH_CHOICES).default(3),
});
export type Settings = z.infer<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = { gap: 10, volume: 100, splash: 3 };

/** What the laptop keeps in IndexedDB, saved after every change. */
export const SavedParty = z.strictObject({
  format: z.literal(1),
  /** Bumps with every change; phones use it to keep only the newest state. */
  version: z.number().int().nonnegative(),
  queue: z.array(QueueEntry),
  /** The song playing when last saved, and how far into the video it was. */
  current: z.strictObject({ entry: QueueEntry, startedAt: z.number(), position: z.number() }).nullable(),
  history: z.array(HistoryEntry),
  settings: Settings,
  /** The host pressed Stop: don't start the next song on its own. */
  held: z.boolean(),
  /** Tonight's emergency fixes, one per song. */
  fixes: z.array(SongFix).default([]),
  /** The night's room code, kept across reloads so phones reconnect on their own. */
  roomCode: z.string().regex(/^[A-Z0-9]{6}$/).nullable().default(null),
  savedAt: z.number(),
});
export type SavedParty = z.infer<typeof SavedParty>;

// ---------------------------------------------------------------- pure queue changes

export function makeEntry(
  songId: string,
  addedBy: string,
  now = Date.now(),
  uid = randomUid(),
  singers: string[] = [],
): QueueEntry {
  return { uid, songId, addedBy, addedAt: now, singers };
}

/**
 * Only one copy of a song may be in the queue or playing at a time. Once
 * it has finished it can be queued again. A second request is dropped
 * quietly: the song already shows as queued everywhere.
 */
export function canQueue(queue: QueueEntry[], playingSongId: string | null | undefined, songId: string): boolean {
  return playingSongId !== songId && !queue.some((e) => e.songId === songId);
}

export function removeEntry(queue: QueueEntry[], uid: string): QueueEntry[] {
  return queue.filter((e) => e.uid !== uid);
}

/** Moves an entry to a new position (clamped to the queue). */
export function moveEntry(queue: QueueEntry[], uid: string, to: number): QueueEntry[] {
  const from = queue.findIndex((e) => e.uid === uid);
  if (from === -1) return queue;
  const next = queue.slice();
  const [entry] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, entry!);
  return next;
}

export type EndHow = HistoryEntry['how'];

/**
 * What to do when a song ends.
 *   stopped by the host        → hold: nothing starts on its own
 *   queue empty                → idle
 *   gap off                    → start the next song now
 *   otherwise                  → count down the gap, then start it
 */
export function afterSong(how: EndHow, queueLength: number, gap: number): 'hold' | 'idle' | 'next' | 'gap' {
  if (how === 'stopped') return 'hold';
  if (queueLength === 0) return 'idle';
  return gap > 0 ? 'gap' : 'next';
}

function randomUid(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
