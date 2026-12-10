/**
 * The laptop's end of the phone link. It joins the night's Trystero room,
 * answers the guest commands, and sends each phone its own copy of the
 * state after every change, plus a tick once a second.
 *
 * It also keeps the night's social bits, which last until a reload: votes
 * to skip the intro, and requests to sing a song together.
 *
 * Who sent a command is Trystero's verified userId (the phone's hidden
 * device id), never anything in the message, so a phone can only take back
 * its own songs and can't act as another phone.
 */
import { joinRoom } from '@trystero-p2p/nostr';
import { Command, roomConfig, votesNeeded, type GuestState, type Reply, type Tick } from '../shared/protocol.ts';
import { answer, everyoneAnswered, incomingFor, isOpen, makeInvite, outgoingFor, type Invite } from '../shared/invites.ts';
import { INTRO_LEAD } from './playback.svelte.ts';
import { isPlayable } from '../shared/schema.ts';
import type { Party } from './party.svelte.ts';
import type { Playback } from './playback.svelte.ts';

export interface Guest {
  userId: string;
  /** A handle other phones see, to tag this guest; not the phone's id. */
  handle: string;
  username: string;
  peerIds: string[];
  online: boolean;
  joinedAt: number;
}

type Room = ReturnType<typeof joinRoom>;
// JSON in, JSON out; the shapes are checked by hand (Command) on arrival.
type Json = Parameters<Room['makeState']>[1];

export class HostLink {
  status = $state<'off' | 'connecting' | 'ready'>('off');
  /** The laptop's own verified id; it goes in the QR link so phones only trust this laptop. */
  hostId = $state<string | null>(null);
  guests = $state<Guest[]>([]);
  code = $state<string | null>(null);

  #party: Party;
  #playback: Playback;
  #room: Room | null = null;
  #send: { state: (data: Json, peerId: string) => void; tick: (data: Json) => void } | null = null;
  #tickTimer: ReturnType<typeof setInterval> | undefined;
  /** Phones that want to skip the intro, for the song with queue entry `#votesFor`. */
  #votes = new Set<string>();
  #votesFor: string | null = null;
  #invites: Invite[] = [];
  #notices = new Map<string, { id: number; text: string }[]>();
  #noticeId = 0;

  constructor(party: Party, playback: Playback) {
    this.#party = party;
    this.#playback = playback;
  }

  get online(): Guest[] {
    return this.guests.filter((g) => g.online);
  }

  /** Joins the room for `code`, leaving any room joined before. */
  async open(code: string): Promise<void> {
    if (this.code === code && this.#room) return;
    await this.close();
    this.code = code;
    this.status = 'connecting';

    const room = joinRoom(roomConfig(code), code);
    this.#room = room;

    const cmd = room.makeAction<Json, Json>('cmd', { kind: 'request' });
    const state = room.makeAction<Json>('state');
    const tick = room.makeAction<Json>('tick');
    this.#send = {
      state: (data, peerId) => void state.send(data, { target: peerId }).catch(() => {}),
      tick: (data) => void tick.send(data).catch(() => {}),
    };

    cmd.onRequest((data, context) => this.#handle(data, context.userId, context.peerId) as Json);

    room.onPeerLeave(({ peerId, userId }) => {
      this.guests = this.guests.map((g) => {
        if (g.userId !== userId) return g;
        const peerIds = g.peerIds.filter((p) => p !== peerId);
        return { ...g, peerIds, online: peerIds.length > 0 };
      });
    });

    room.onError((error) => console.warn('[kara2] link', error.code, error.message));

    clearInterval(this.#tickTimer);
    this.#tickTimer = setInterval(() => this.#sendTick(), 1000);

    const self = await room.getSelf();
    if (this.#room !== room) return;
    this.hostId = self.userId;
    this.status = 'ready';
  }

  async close(): Promise<void> {
    clearInterval(this.#tickTimer);
    const room = this.#room;
    this.#room = null;
    this.#send = null;
    this.guests = [];
    this.status = 'off';
    if (room) await room.leave().catch(() => {});
  }

  /** Sends every phone its own copy of the night. Call after every change. */
  broadcastState(): void {
    const send = this.#send;
    if (!send) return;
    this.#pruneInvites();
    for (const guest of this.guests) {
      if (!guest.online) continue;
      const state = this.#stateFor(guest.userId) as unknown as Json;
      for (const peerId of guest.peerIds) send.state(state, peerId);
    }
  }

  /** One phone's copy of the night: the party's, plus the people, votes and requests that concern it. */
  #stateFor(userId: string): GuestState {
    const nameOf = (id: string) => this.guests.find((g) => g.userId === id)?.username ?? 'Someone';
    return {
      ...this.#party.guestState(userId),
      people: this.online.filter((g) => g.userId !== userId).map((g) => ({ id: g.handle, name: g.username })),
      introVote: this.#votesFor === this.#party.current?.entry.uid && this.#votes.has(userId),
      incoming: incomingFor(this.#invites, userId, nameOf),
      outgoing: outgoingFor(this.#invites, userId, nameOf),
      notices: this.#notices.get(userId) ?? [],
    };
  }

  #notify(userId: string, text: string): void {
    const list = [...(this.#notices.get(userId) ?? []), { id: ++this.#noticeId, text }].slice(-5);
    this.#notices.set(userId, list);
  }

  // ------------------------------------------------------------ inside

  #handle(data: unknown, userId: string, peerId: string): Reply {
    const parsed = Command.safeParse(data);
    if (!parsed.success) return { ok: false, reason: 'bad-request' };
    const command = parsed.data;
    const party = this.#party;

    if (command.type === 'hello') {
      const known = this.guests.find((g) => g.userId === userId);
      const peerIds = [...new Set([...(known?.peerIds ?? []), peerId])];
      const guest: Guest = {
        userId,
        handle: known?.handle ?? randomHandle(),
        username: command.username,
        peerIds,
        online: true,
        joinedAt: known?.joinedAt ?? Date.now(),
      };
      this.guests = known ? this.guests.map((g) => (g.userId === userId ? guest : g)) : [...this.guests, guest];
      return { ok: true, state: this.#stateFor(userId) };
    }

    if (!this.guests.some((g) => g.userId === userId)) return { ok: false, reason: 'hello-first' };

    if (command.type === 'queue.add') {
      const song = party.song(command.songId);
      if (!song || !isPlayable(song)) return { ok: false, reason: 'unknown-song' };
      // One copy at a time: a second request is dropped quietly.
      const entry = party.add(command.songId, userId);
      return { ok: true, added: entry !== null };
    }

    if (command.type === 'queue.remove') {
      const result = party.removeByGuest(command.uid, userId);
      return result === 'ok' ? { ok: true } : { ok: false, reason: result };
    }

    if (command.type === 'intro.skip') return this.#vote(userId, command.want);
    if (command.type === 'invite.create') return this.#invite(userId, command.songId, command.to);
    if (command.type === 'invite.answer') return this.#answer(userId, command.id, command.accept);
    return this.#cancel(userId, command.id);
  }

  // ------------------------------------------------------------ skipping the intro

  /** Seconds of intro left to skip, or null if there's none worth skipping now. */
  #skippable(): number | null {
    const left = this.#playback.introLeft();
    return left !== null && left > INTRO_LEAD + 1 ? left : null;
  }

  /** The votes for the song playing (votes for an earlier song are dropped), counting phones still here. */
  #tally(): { voters: Guest[]; needed: number } {
    const uid = this.#party.current?.entry.uid ?? null;
    if (this.#votesFor !== uid) {
      this.#votes.clear();
      this.#votesFor = uid;
    }
    const online = this.online;
    return { voters: online.filter((g) => this.#votes.has(g.userId)), needed: votesNeeded(online.length) };
  }

  #vote(userId: string, want: boolean): Reply {
    if (!this.#party.current || this.#skippable() === null) return { ok: false, reason: 'no-intro' };
    this.#tally(); // drops votes for an earlier song
    if (want) this.#votes.add(userId);
    else this.#votes.delete(userId);
    const { voters, needed } = this.#tally();
    const name = this.guests.find((g) => g.userId === userId)?.username ?? 'Someone';
    if (voters.length >= needed) {
      this.#playback.skipIntro();
      this.#playback.show(voters.length === 1 ? `${name} skipped the intro` : `Skipping the intro · ${voters.length} of ${this.online.length} wanted to`);
      this.#votes.clear();
    } else if (want) {
      this.#playback.show(`${name} wants to skip the intro · ${voters.length} of ${needed}`);
    }
    this.broadcastState();
    this.#sendTick();
    return { ok: true };
  }

  // ------------------------------------------------------------ singing together

  #invite(userId: string, songId: string, handles: string[]): Reply {
    const party = this.#party;
    const song = party.song(songId);
    if (!song || !isPlayable(song)) return { ok: false, reason: 'unknown-song' };
    if (!party.canQueue(songId)) return { ok: false, reason: 'already-queued' };
    const to = handles.map((h) => this.online.find((g) => g.handle === h)?.userId);
    if (to.some((id) => !id || id === userId)) return { ok: false, reason: 'unknown-guest' };
    // A second request for the same song from the same phone replaces the first.
    this.#invites = this.#invites.filter((i) => !(i.from === userId && i.songId === songId && i.uid === null));
    this.#invites = [...this.#invites, makeInvite(randomHandle(), songId, userId, to as string[])];
    this.broadcastState();
    return { ok: true };
  }

  #answer(userId: string, id: string, accept: boolean): Reply {
    const party = this.#party;
    const invite = this.#invites.find((i) => i.id === id);
    const answered = invite && answer(invite, userId, accept);
    if (!invite || !answered) return { ok: false, reason: 'unknown-invite' };
    const nameOf = (gid: string) => this.guests.find((g) => g.userId === gid)?.username ?? 'Someone';
    const me = nameOf(userId);
    const title = party.song(invite.songId)?.title ?? 'the song';
    let next = answered;

    if (accept && invite.uid === null) {
      const entry = party.add(invite.songId, invite.from, [nameOf(invite.from), me]);
      if (!entry) {
        // Queued (or playing) some other way meanwhile: nothing to join.
        this.#invites = this.#invites.filter((i) => i.id !== id);
        this.#notify(invite.from, `${title} was already queued, so ${me}'s yes didn't add it again`);
        this.broadcastState();
        return { ok: false, reason: 'already-queued' };
      }
      next = { ...answered, uid: entry.uid };
      this.#notify(invite.from, `${me} said yes · ${title} is queued`);
    } else if (accept && invite.uid !== null) {
      party.addSinger(invite.uid, me);
      this.#notify(invite.from, `${me} is singing ${title} too`);
    } else {
      this.#notify(invite.from, `${me} said no to ${title}`);
      if (everyoneAnswered(next) && next.uid === null) this.#notify(invite.from, `Nobody's free for ${title}: queue it on your own?`);
    }
    this.#invites = this.#invites.map((i) => (i.id === id ? next : i));
    this.broadcastState();
    return { ok: true };
  }

  #cancel(userId: string, id: string): Reply {
    const invite = this.#invites.find((i) => i.id === id);
    if (!invite) return { ok: false, reason: 'unknown-invite' };
    if (invite.from !== userId) return { ok: false, reason: 'not-yours' };
    this.#invites = this.#invites.filter((i) => i.id !== id);
    this.broadcastState();
    return { ok: true };
  }

  #pruneInvites(): void {
    const queued = new Set(this.#party.queue.map((e) => e.uid));
    const now = Date.now();
    const kept = this.#invites.filter((i) => isOpen(i, now, (uid) => queued.has(uid)));
    if (kept.length !== this.#invites.length) this.#invites = kept;
  }

  #sendTick(): void {
    const send = this.#send;
    if (!send || !this.guests.some((g) => g.online)) return;
    const playing = this.#party.playing;
    const tick: Tick = {
      songId: playing?.id ?? null,
      t: playing && this.#playback.started ? Math.round(this.#playback.videoTime() * 10) / 10 : 0,
      length: Math.round(this.#playback.stopAt() ?? playing?.length ?? 0),
      playing: this.#playback.playing,
      intro: null,
    };
    const left = playing ? this.#skippable() : null;
    if (left !== null) {
      const { voters, needed } = this.#tally();
      tick.intro = { left: Math.round(left), votes: voters.length, needed, voters: voters.map((g) => g.username) };
    }
    send.tick(tick as unknown as Json);
  }
}

function randomHandle(): string {
  return (globalThis.crypto?.randomUUID?.() ?? `${Math.random()}`).replace(/[^a-z0-9]/gi, '').slice(0, 10);
}
