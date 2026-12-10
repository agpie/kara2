/**
 * A phone's end of the link. It joins the night's Trystero room, finds the
 * laptop, says hello, and from then on keeps the latest state the laptop
 * sends. It sends only the guest commands.
 *
 * The laptop is recognised by its verified userId from the QR link, so a
 * phone only ever takes the queue from the real laptop. (A link without
 * that id falls back to whichever peer answers hello.)
 */
import { joinRoom } from '@trystero-p2p/nostr';
import {
  GuestStateSchema,
  TickSchema,
  roomConfig,
  type Command,
  type GuestState,
  type Reply,
  type Tick,
} from '../shared/protocol.ts';

type Room = ReturnType<typeof joinRoom>;
type Json = Parameters<Room['makeState']>[1];

export type LinkStatus = 'connecting' | 'connected' | 'lost';

const HELLO_TIMEOUT_MS = 6_000;
const COMMAND_TIMEOUT_MS = 8_000;
const LOST_AFTER_MS = 15_000; // still looking after this long: say so

export class GuestLink {
  status = $state<LinkStatus>('connecting');
  /** The latest copy of the night from the laptop; kept through a brief drop. */
  state = $state<GuestState | null>(null);
  tick = $state<Tick | null>(null);
  /** When the last tick arrived (ms), so the progress bar can run between ticks. */
  tickAt = $state(0);

  #room: Room | null = null;
  #request: ((data: Command, peerId: string, timeoutMs: number) => Promise<Reply>) | null = null;
  #hostPeer: string | null = null;
  #hostId: string | null = null;
  #username = '';
  #lostTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Joins the room for `code`. `hostId` is the laptop's id from the QR link.
   * `identity: 'none'` gives this tab a throwaway id (for testing several
   * phones in one browser); phones use the default, kept in the browser.
   */
  open(code: string, hostId: string | null, username: string, identity: 'local' | 'none' = 'local'): void {
    this.close();
    this.#hostId = hostId;
    this.#username = username;
    this.status = 'connecting';
    this.#armLost();

    const room = joinRoom({ ...roomConfig(code), identity }, code);
    this.#room = room;

    const cmd = room.makeAction<Json, Json>('cmd', { kind: 'request' });
    const state = room.makeAction<Json>('state');
    const tick = room.makeAction<Json>('tick');

    this.#request = async (data, peerId, timeoutMs) =>
      (await cmd.request(data as unknown as Json, { target: peerId, timeoutMs })) as unknown as Reply;

    state.onMessage((data, context) => {
      if (context.peerId !== this.#hostPeer) return;
      this.#takeState(data);
    });
    tick.onMessage((data, context) => {
      if (context.peerId !== this.#hostPeer) return;
      const parsed = TickSchema.safeParse(data);
      if (parsed.success) {
        this.tick = parsed.data;
        this.tickAt = Date.now();
      }
    });

    room.onPeerJoin(({ peerId, userId }) => {
      if (this.#hostId ? userId === this.#hostId : this.#hostPeer === null) void this.#hello(peerId);
    });
    room.onPeerLeave(({ peerId }) => {
      if (peerId !== this.#hostPeer) return;
      this.#hostPeer = null;
      this.status = 'connecting';
      this.#armLost();
    });
    room.onError((error) => console.warn('[kara2] link', error.code, error.message));
  }

  close(): void {
    clearTimeout(this.#lostTimer);
    const room = this.#room;
    this.#room = null;
    this.#request = null;
    this.#hostPeer = null;
    if (room) void room.leave().catch(() => {});
  }

  get connected(): boolean {
    return this.status === 'connected';
  }

  /** Changes this phone's username; the laptop hears at once if connected. */
  rename(username: string): void {
    this.#username = username;
    if (this.#hostPeer) void this.#hello(this.#hostPeer);
  }

  /** Queues a song. `added: false` means it was already queued or playing (dropped quietly). */
  add(songId: string): Promise<Reply> {
    return this.#send({ type: 'queue.add', songId });
  }

  /** Takes back a song this phone added. */
  remove(uid: string): Promise<Reply> {
    return this.#send({ type: 'queue.remove', uid });
  }

  /** Votes to skip the intro of the song playing (or takes the vote back). */
  skipIntro(want: boolean): Promise<Reply> {
    return this.#send({ type: 'intro.skip', want });
  }

  /** Asks other guests (by their handles) to sing a song together. */
  invite(songId: string, to: string[]): Promise<Reply> {
    return this.#send({ type: 'invite.create', songId, to });
  }

  answerInvite(id: string, accept: boolean): Promise<Reply> {
    return this.#send({ type: 'invite.answer', id, accept });
  }

  cancelInvite(id: string): Promise<Reply> {
    return this.#send({ type: 'invite.cancel', id });
  }

  // ------------------------------------------------------------ inside

  async #send(command: Command): Promise<Reply> {
    const request = this.#request;
    const host = this.#hostPeer;
    if (!request || !host) throw new Error('Not connected to the laptop');
    const reply = await request(command, host, COMMAND_TIMEOUT_MS);
    if (reply.ok === false && reply.reason === 'hello-first') {
      // The laptop reloaded and forgot us: say hello again, then retry once.
      await this.#hello(host);
      return request(command, host, COMMAND_TIMEOUT_MS);
    }
    return reply;
  }

  async #hello(peerId: string): Promise<void> {
    const request = this.#request;
    if (!request) return;
    try {
      const reply = await request({ type: 'hello', username: this.#username }, peerId, HELLO_TIMEOUT_MS);
      if (!reply.ok) return;
      this.#hostPeer = peerId;
      this.status = 'connected';
      clearTimeout(this.#lostTimer);
      // A fresh hello (perhaps after the laptop reloaded) starts from its state, whatever the version.
      if (reply.state) {
        this.state = null;
        this.#takeState(reply.state);
      }
    } catch {
      // Not the laptop (another phone), or it didn't answer in time. If it
      // was the laptop, it will be tried again when it rejoins.
    }
  }

  #takeState(data: unknown): void {
    const parsed = GuestStateSchema.safeParse(data);
    if (!parsed.success) return;
    if (this.state && parsed.data.version < this.state.version) return;
    this.state = parsed.data;
  }

  #armLost(): void {
    clearTimeout(this.#lostTimer);
    this.#lostTimer = setTimeout(() => {
      if (this.status !== 'connected') this.status = 'lost';
    }, LOST_AFTER_MS);
  }
}
