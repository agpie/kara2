/**
 * How phones and the laptop talk, over a Trystero room (WebRTC). The
 * laptop holds the only copy of the night; phones send commands and get
 * the state back.
 *
 *   phone → laptop   `cmd` requests: hello, queue.add, queue.remove,
 *                    intro.skip (a vote), invite.create / answer / cancel
 *                    (singing a song together), each answered
 *                    { ok: true, … } or { ok: false, reason }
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

/** How many people one request to sing together can tag. */
export const MAX_TAGGED = 3;

/**
 * Skipping the intro from the phones: it skips once more than half the
 * phones in the room want it to.
 */
export function votesNeeded(guestsOnline: number): number {
  return Math.floor(Math.max(1, guestsOnline) / 2) + 1;
}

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
  /** A vote to skip the intro of the song playing (or taking the vote back). */
  z.strictObject({ type: z.literal('intro.skip'), want: z.boolean() }),
  /** Asks other guests to sing a song together; it's queued once one of them says yes. */
  z.strictObject({
    type: z.literal('invite.create'),
    songId: SongId,
    to: z.array(z.string().min(1).max(32)).min(1).max(MAX_TAGGED),
  }),
  z.strictObject({ type: z.literal('invite.answer'), id: z.string().min(1).max(64), accept: z.boolean() }),
  z.strictObject({ type: z.literal('invite.cancel'), id: z.string().min(1).max(64) }),
]);
export type Command = z.infer<typeof Command>;

export type DenyReason =
  | 'bad-request'
  | 'hello-first'
  | 'unknown-song'
  | 'not-yours'
  | 'not-in-queue'
  | 'no-intro'
  | 'already-queued'
  | 'unknown-guest'
  | 'unknown-invite';

export type Reply =
  | { ok: true; state?: GuestState; added?: boolean }
  | { ok: false; reason: DenyReason };

// ---------------------------------------------------------------- laptop → phone

export interface GuestQueueEntry {
  uid: string;
  songId: string;
  /** This phone added it (so it can take it back). Only ever true on that phone. */
  mine: boolean;
  /** Who's singing it, for a song queued together; empty otherwise. */
  singers: string[];
}

/** Another guest in the room, to tag in a request to sing together. */
export interface GuestPerson {
  /** A handle for this night, not the phone's id. */
  id: string;
  name: string;
}

/** Someone wants this phone to sing a song with them. */
export interface IncomingInvite {
  id: string;
  songId: string;
  from: string;
  /** The others tagged too. */
  with: string[];
}

/** A request this phone sent, and how each person answered. */
export interface OutgoingInvite {
  id: string;
  songId: string;
  to: { name: string; answer: 'waiting' | 'yes' | 'no' }[];
  /** Queued (someone said yes). */
  queued: boolean;
}

export interface GuestState {
  /** Bumps with every change; a phone keeps only the newest. */
  version: number;
  phase: 'idle' | 'playing' | 'gap';
  held: boolean;
  playing: { songId: string; mine: boolean; singers: string[] } | null;
  gapEndsAt: number;
  queue: GuestQueueEntry[];
  /** The other guests online, to tag. */
  people: GuestPerson[];
  /** This phone has voted to skip the intro of the song playing. */
  introVote: boolean;
  incoming: IncomingInvite[];
  outgoing: OutgoingInvite[];
  /** Short messages for this phone (an answer to its request, say), newest last; shown once each. */
  notices: { id: number; text: string }[];
}

export interface Tick {
  songId: string | null;
  /** Seconds into the song, and its length, for the progress bar. */
  t: number;
  length: number;
  playing: boolean;
  /** While the song playing has an intro long enough to skip: the vote so far. */
  intro: { left: number; votes: number; needed: number; voters: string[] } | null;
}

export const GuestStateSchema = z.object({
  version: z.number(),
  phase: z.enum(['idle', 'playing', 'gap']),
  held: z.boolean(),
  playing: z.object({ songId: z.string(), mine: z.boolean(), singers: z.array(z.string()).default([]) }).nullable(),
  gapEndsAt: z.number(),
  queue: z.array(
    z.object({ uid: z.string(), songId: z.string(), mine: z.boolean(), singers: z.array(z.string()).default([]) }),
  ),
  people: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
  introVote: z.boolean().default(false),
  incoming: z.array(z.object({ id: z.string(), songId: z.string(), from: z.string(), with: z.array(z.string()) })).default([]),
  outgoing: z
    .array(
      z.object({
        id: z.string(),
        songId: z.string(),
        to: z.array(z.object({ name: z.string(), answer: z.enum(['waiting', 'yes', 'no']) })),
        queued: z.boolean(),
      }),
    )
    .default([]),
  notices: z.array(z.object({ id: z.number(), text: z.string() })).default([]),
});

export const TickSchema = z.object({
  songId: z.string().nullable(),
  t: z.number(),
  length: z.number(),
  playing: z.boolean(),
  intro: z
    .object({ left: z.number(), votes: z.number(), needed: z.number(), voters: z.array(z.string()) })
    .nullable()
    .default(null),
});
