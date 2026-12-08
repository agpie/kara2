/**
 * How phones and the laptop talk, over a Trystero room (WebRTC). The
 * laptop holds the only copy of the night; phones send three commands and
 * get the state back.
 *
 *   phone → laptop   `cmd` requests: hello, queue.add, queue.remove
 *                    each answered { ok: true, … } or { ok: false, reason }
 *   laptop → phone   `state` after every change, to each phone separately
 *                    (so "mine" can be marked without telling anyone who added what)
 *                    `tick` once a second: playback time, for the progress bar
 *
 * Who sent a command is Trystero's verified userId, never something the
 * phone claims, so a guest can't act as another phone.
 */
import { z } from 'zod';
import { SongId } from './schema.ts';

export const APP_ID = 'agpie.github.io/kara2';

// ---------------------------------------------------------------- room codes

// No 0/O, 1/I/L: easy to read aloud and type.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

export function makeRoomCode(random: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  return code;
}

export function isRoomCode(code: string): boolean {
  return ROOM_CODE.test(code);
}

/** The Trystero room for a code. The code is also its password, so only people with the code can join. */
export function roomConfig(code: string) {
  return { appId: APP_ID, password: `kara2:${code}` };
}

/** The link in the QR code: #/join/<code>/<laptop's userId>. */
export function joinLink(base: string, code: string, hostId?: string): string {
  return `${base}#/join/${code}${hostId ? `/${encodeURIComponent(hostId)}` : ''}`;
}

// ---------------------------------------------------------------- phone → laptop

export const Username = z
  .string()
  .transform((s) => s.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(1).max(24));

export const Command = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('hello'), username: Username }),
  z.strictObject({ type: z.literal('queue.add'), songId: SongId }),
  z.strictObject({ type: z.literal('queue.remove'), uid: z.string().min(1).max(64) }),
]);
export type Command = z.infer<typeof Command>;

export type DenyReason = 'bad-request' | 'hello-first' | 'unknown-song' | 'not-yours' | 'not-in-queue';

export type Reply =
  | { ok: true; state?: GuestState; added?: boolean }
  | { ok: false; reason: DenyReason };

// ---------------------------------------------------------------- laptop → phone

export interface GuestQueueEntry {
  uid: string;
  songId: string;
  /** This phone added it (so it can take it back). Only ever true on that phone. */
  mine: boolean;
}

export interface GuestState {
  /** Bumps with every change; a phone keeps only the newest. */
  version: number;
  phase: 'idle' | 'playing' | 'gap';
  held: boolean;
  playing: { songId: string; mine: boolean } | null;
  gapEndsAt: number;
  queue: GuestQueueEntry[];
}

export interface Tick {
  songId: string | null;
  /** Seconds into the song, and its length, for the progress bar. */
  t: number;
  length: number;
  playing: boolean;
}

export const GuestStateSchema = z.object({
  version: z.number(),
  phase: z.enum(['idle', 'playing', 'gap']),
  held: z.boolean(),
  playing: z.object({ songId: z.string(), mine: z.boolean() }).nullable(),
  gapEndsAt: z.number(),
  queue: z.array(z.object({ uid: z.string(), songId: z.string(), mine: z.boolean() })),
});

export const TickSchema = z.object({
  songId: z.string().nullable(),
  t: z.number(),
  length: z.number(),
  playing: z.boolean(),
});
