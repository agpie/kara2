/**
 * Singing a song together: a guest tags others on a song from their phone.
 * The song is queued as soon as one of them says yes, with both named as
 * its singers; anyone else tagged who says yes later joins them. A request
 * closes when everyone has answered, when its song has left the queue, or
 * after a while with no answer.
 *
 * Pure rules only. The laptop's link keeps the requests (they last for the
 * night, not across a reload) and does the queueing.
 */
import type { IncomingInvite, OutgoingInvite } from './protocol.ts';

/** An unanswered request stops waiting after this long. */
export const INVITE_TTL_MS = 15 * 60_000;

export interface Invite {
  id: string;
  songId: string;
  /** The phone that asked (its verified id). */
  from: string;
  /** The phones tagged (their verified ids). */
  to: string[];
  /** How each tagged phone has answered so far. */
  answers: Record<string, 'yes' | 'no'>;
  /** The queue entry, once someone said yes and the song was queued. */
  uid: string | null;
  createdAt: number;
}

export function makeInvite(id: string, songId: string, from: string, to: string[], now = Date.now()): Invite {
  return { id, songId, from, to: [...new Set(to)].filter((t) => t !== from), answers: {}, uid: null, createdAt: now };
}

/** Records an answer. Only a tagged phone that hasn't answered yet can answer. */
export function answer(invite: Invite, guestId: string, accept: boolean): Invite | null {
  if (!invite.to.includes(guestId) || invite.answers[guestId]) return null;
  return { ...invite, answers: { ...invite.answers, [guestId]: accept ? 'yes' : 'no' } };
}

export function everyoneAnswered(invite: Invite): boolean {
  return invite.to.every((id) => invite.answers[id]);
}

/**
 * Still waiting on someone: not everyone has answered, it hasn't expired,
 * and, if it was queued, the song is still in the queue.
 */
export function isOpen(invite: Invite, now: number, stillQueued: (uid: string) => boolean): boolean {
  if (everyoneAnswered(invite)) return false;
  if (now - invite.createdAt > INVITE_TTL_MS) return false;
  if (invite.uid !== null && !stillQueued(invite.uid)) return false;
  return true;
}

/** Requests waiting for this phone's answer. */
export function incomingFor(invites: Invite[], guestId: string, nameOf: (id: string) => string): IncomingInvite[] {
  return invites
    .filter((i) => i.to.includes(guestId) && !i.answers[guestId])
    .map((i) => ({
      id: i.id,
      songId: i.songId,
      from: nameOf(i.from),
      with: i.to.filter((t) => t !== guestId).map(nameOf),
    }));
}

/** Requests this phone sent that are still waiting on someone. */
export function outgoingFor(invites: Invite[], guestId: string, nameOf: (id: string) => string): OutgoingInvite[] {
  return invites
    .filter((i) => i.from === guestId)
    .map((i) => ({
      id: i.id,
      songId: i.songId,
      to: i.to.map((t) => ({ name: nameOf(t), answer: i.answers[t] === 'yes' ? 'yes' : i.answers[t] === 'no' ? 'no' : 'waiting' })),
      queued: i.uid !== null,
    }));
}
