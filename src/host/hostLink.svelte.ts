/**
 * The laptop's end of the phone link. It joins the night's Trystero room,
 * answers the three guest commands, and sends each phone its own copy of
 * the state after every change, plus a tick once a second.
 *
 * Who sent a command is Trystero's verified userId (the phone's hidden
 * device id), never anything in the message, so a phone can only take back
 * its own songs and can't act as another phone.
 */
import { joinRoom } from '@trystero-p2p/nostr';
import { Command, roomConfig, type Reply, type Tick } from '../shared/protocol.ts';
import type { Party } from './party.svelte.ts';
import type { Playback } from './playback.svelte.ts';

export interface Guest {
  userId: string;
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
    for (const guest of this.guests) {
      if (!guest.online) continue;
      const state = this.#party.guestState(guest.userId) as unknown as Json;
      for (const peerId of guest.peerIds) send.state(state, peerId);
    }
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
        username: command.username,
        peerIds,
        online: true,
        joinedAt: known?.joinedAt ?? Date.now(),
      };
      this.guests = known ? this.guests.map((g) => (g.userId === userId ? guest : g)) : [...this.guests, guest];
      return { ok: true, state: party.guestState(userId) };
    }

    if (!this.guests.some((g) => g.userId === userId)) return { ok: false, reason: 'hello-first' };

    if (command.type === 'queue.add') {
      if (!party.song(command.songId)) return { ok: false, reason: 'unknown-song' };
      // One copy at a time: a second request is dropped quietly.
      const entry = party.add(command.songId, userId);
      return { ok: true, added: entry !== null };
    }

    const result = party.removeByGuest(command.uid, userId);
    return result === 'ok' ? { ok: true } : { ok: false, reason: result };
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
    };
    send.tick(tick as unknown as Json);
  }
}
