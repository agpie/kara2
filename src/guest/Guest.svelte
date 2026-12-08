<script lang="ts">
  // #/join/<code>/<laptop id> — a guest's phone. Pick a username once, then
  // two tabs: the songbook (tap a song to queue it) and the queue, the same
  // on every phone, with this phone's own songs marked and takeable back.
  import { onMount } from 'svelte';
  import { loadIndex } from '../shared/catalog.ts';
  import { Username, isRoomCode } from '../shared/protocol.ts';
  import type { IndexEntry } from '../shared/schema.ts';
  import { Songbook, type BrowseBy } from '../shared/songbook.ts';
  import { GuestLink } from './guestLink.svelte.ts';

  interface Props {
    code: string;
    hostId: string | null;
  }
  let { code, hostId }: Props = $props();

  const NAME_KEY = 'kara2:username';
  const link = new GuestLink();

  let book = $state.raw<Songbook | null>(null);
  let loadError = $state<string | null>(null);
  let username = $state(readName());
  let nameDraft = $state(readName());
  let editingName = $state(false);
  let tab = $state<'songs' | 'queue'>('songs');
  let query = $state('');
  let browseBy = $state<BrowseBy>('title');
  let toast = $state<string | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let pending = $state<string | null>(null);
  let now = $state(Date.now());

  const validCode = $derived(isRoomCode(code));
  const night = $derived(link.state);
  const results = $derived(book && query.trim() ? book.search(query) : []);
  const letters = $derived(book ? book.browse(browseBy) : []);
  const inQueue = $derived(new Set(night?.queue.map((e) => e.songId) ?? []));
  const playingId = $derived(night?.playing?.songId ?? null);
  const playingSong = $derived(playingId ? book?.get(playingId) : undefined);
  const mineCount = $derived(night?.queue.filter((e) => e.mine).length ?? 0);

  // The progress bar runs on between ticks.
  const progress = $derived.by(() => {
    const tick = link.tick;
    if (!tick || tick.songId !== playingId || !tick.length) return null;
    const t = tick.playing ? tick.t + (now - link.tickAt) / 1000 : tick.t;
    return { t: Math.min(t, tick.length), length: tick.length };
  });

  onMount(() => {
    loadIndex()
      .then((index) => (book = new Songbook(index.songs)))
      .catch((error: Error) => (loadError = error.message));
    const timer = setInterval(() => (now = Date.now()), 500);
    if (username && validCode) connect();
    return () => {
      clearInterval(timer);
      link.close();
    };
  });

  function readName(): string {
    try {
      return localStorage.getItem(NAME_KEY) ?? '';
    } catch {
      return '';
    }
  }

  function saveName(name: string) {
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      // Private browsing: the name lasts for this visit only.
    }
  }

  function connect() {
    // ?fresh gives this tab its own throwaway id, for testing several phones in one browser.
    const identity = new URLSearchParams(location.search).has('fresh') ? 'none' : 'local';
    link.open(code, hostId, username, identity);
  }

  function submitName(event: SubmitEvent) {
    event.preventDefault();
    const parsed = Username.safeParse(nameDraft);
    if (!parsed.success) return;
    const first = !username;
    username = parsed.data;
    saveName(username);
    editingName = false;
    if (first) connect();
    else link.rename(username);
  }

  function say(message: string) {
    toast = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), 2200);
  }

  async function queue(song: IndexEntry) {
    if (!link.connected || pending) return;
    if (playingId === song.id || inQueue.has(song.id)) return; // one copy at a time
    pending = song.id;
    try {
      const reply = await link.add(song.id);
      if (reply.ok && reply.added) say(`Queued ${song.title} ✓`);
      else if (!reply.ok) say("Couldn't queue that one");
    } catch {
      say("Couldn't reach the laptop. Try again in a moment.");
    } finally {
      pending = null;
    }
  }

  async function takeBack(uid: string, title: string) {
    if (!link.connected) return;
    try {
      const reply = await link.remove(uid);
      if (reply.ok) say(`Took back ${title}`);
    } catch {
      say("Couldn't reach the laptop. Try again in a moment.");
    }
  }

  const clock = (s: number | null | undefined) =>
    s == null || !Number.isFinite(s) ? '' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const thumb = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
</script>

<div class="phone">
  {#if !validCode}
    <div class="center">
      <h1>kara2</h1>
      <p>That link doesn't look right. Scan the QR code on the laptop again.</p>
    </div>
  {:else if !username}
    <form class="center" onsubmit={submitName}>
      <h1>kara2</h1>
      <p class="muted">Room {code}</p>
      <label for="name">Pick a name</label>
      <input id="name" bind:value={nameDraft} maxlength="24" autocomplete="nickname" placeholder="Your name" />
      <button class="primary" type="submit" disabled={!Username.safeParse(nameDraft).success}>Join the party</button>
      <p class="muted small">Your name shows on the laptop's guest list. It never appears next to the songs you queue.</p>
    </form>
  {:else}
    <header>
      {#if editingName}
        <form class="rename" onsubmit={submitName}>
          <input bind:value={nameDraft} maxlength="24" aria-label="Your name" />
          <button class="primary" type="submit">Save</button>
        </form>
      {:else}
        <button class="me" onclick={() => ((nameDraft = username), (editingName = true))} title="Change your name">
          {username}
        </button>
      {/if}
      <span class="status" class:ok={link.status === 'connected'} class:lost={link.status === 'lost'}>
        <span class="dot"></span>
        {link.status === 'connected' ? 'Connected' : link.status === 'lost' ? "Can't reach the laptop" : 'Connecting…'}
      </span>
    </header>

    {#if link.status !== 'connected' && night}
      <div class="banner">Reconnecting… showing the queue as it last was.</div>
    {:else if link.status === 'lost' && !night}
      <div class="banner">Still looking for the laptop. Make sure it's on and kara2 is open, then keep this page open.</div>
    {/if}

    <main>
      {#if tab === 'songs'}
        <div class="search">
          <input type="search" bind:value={query} placeholder="Search songs or artists" autocomplete="off" spellcheck="false" />
          {#if !query}
            <div class="seg">
              <button class:on={browseBy === 'title'} onclick={() => (browseBy = 'title')}>Title</button>
              <button class:on={browseBy === 'artist'} onclick={() => (browseBy = 'artist')}>Artist</button>
            </div>
          {/if}
        </div>

        {#if loadError}
          <p class="empty">Couldn't load the songbook: {loadError}</p>
        {:else if !book}
          <p class="empty">Loading the songbook…</p>
        {:else}
          {#snippet row(song: IndexEntry)}
            {@const queued = inQueue.has(song.id)}
            {@const nowOn = playingId === song.id}
            <button class="song" class:taken={queued || nowOn} onclick={() => queue(song)} disabled={!link.connected && !(queued || nowOn)}>
              <img src={thumb(song.videoId)} alt="" loading="lazy" />
              <span class="s-title">{song.title}</span>
              <span class="s-artist">{song.artist}{#if song.parts >= 2}<span class="duet">Duet</span>{/if}</span>
              <span class="s-state">
                {#if nowOn}<span class="tag playing">Playing</span>
                {:else if queued}<span class="tag">In queue</span>
                {:else if pending === song.id}<span class="tag">…</span>
                {:else}<span class="plus" aria-label="Queue">+</span>{/if}
              </span>
            </button>
          {/snippet}

          <div class="list">
            {#if query}
              {#each results as song (song.id)}
                {@render row(song)}
              {:else}
                <p class="empty">No songs match "{query}".</p>
              {/each}
            {:else}
              {#each letters as l (l.letter)}
                <div class="letter">{l.letter}</div>
                {#each l.songs as song (song.id)}
                  {@render row(song)}
                {/each}
              {/each}
            {/if}
          </div>
        {/if}
      {:else}
        <div class="list">
          {#if !night}
            <p class="empty">{link.connected ? 'Loading the queue…' : 'The queue appears once connected.'}</p>
          {:else}
            {#if playingSong}
              <section class="now">
                <img src={thumb(playingSong.videoId)} alt="" />
                <div class="now-text">
                  <div class="label">Now playing{#if night.playing?.mine} · <span class="mine">yours</span>{/if}</div>
                  <div class="s-title">{playingSong.title}</div>
                  <div class="s-artist">{playingSong.artist}</div>
                </div>
                {#if progress}
                  <div class="progress">
                    <span>{clock(progress.t)}</span>
                    <div class="bar"><div style:width="{(progress.t / progress.length) * 100}%"></div></div>
                    <span>{clock(progress.length)}</span>
                  </div>
                {/if}
              </section>
            {:else if night.phase === 'gap'}
              <section class="now quiet">Next song in {Math.max(0, Math.ceil((night.gapEndsAt - now) / 1000))} s</section>
            {:else}
              <section class="now quiet">{night.queue.length ? 'Waiting to start' : 'Nothing playing yet. Pick a song!'}</section>
            {/if}

            {#if night.queue.length}
              <div class="label up">Up next · {night.queue.length}{#if mineCount} · {mineCount} yours{/if}</div>
              <ol class="queue">
                {#each night.queue as entry, i (entry.uid)}
                  {@const song = book?.get(entry.songId)}
                  <li class:mine={entry.mine}>
                    <span class="pos">{i + 1}</span>
                    <span class="q-text">
                      <span class="s-title">{song?.title ?? '…'}</span>
                      <span class="s-artist">{song?.artist ?? ''}</span>
                    </span>
                    {#if entry.mine}
                      <button class="take" onclick={() => takeBack(entry.uid, song?.title ?? 'that song')} disabled={!link.connected}>Take back</button>
                    {/if}
                  </li>
                {/each}
              </ol>
            {:else if playingSong}
              <p class="empty">Nothing queued after this. Pick a song!</p>
            {/if}
          {/if}
        </div>
      {/if}
    </main>

    {#if toast}
      <div class="toast" role="status">{toast}</div>
    {/if}

    <nav class="tabs">
      <button class:on={tab === 'songs'} onclick={() => (tab = 'songs')}>Songs</button>
      <button class:on={tab === 'queue'} onclick={() => (tab = 'queue')}>
        Queue {#if night?.queue.length}<span class="count">{night.queue.length}</span>{/if}
      </button>
    </nav>
  {/if}
</div>

<style>
  .phone {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    background: #0b0b12;
    color: #ececf3;
    font-size: 16px;
  }
  button,
  input {
    font: inherit;
    color: inherit;
  }
  button {
    cursor: pointer;
  }
  .muted {
    color: #9a9ab0;
  }
  .small {
    font-size: 0.85rem;
  }
  .center {
    margin: auto;
    width: min(22rem, 88vw);
    display: grid;
    gap: 0.8rem;
    text-align: center;
  }
  h1 {
    margin: 0;
    font-size: 3rem;
    letter-spacing: -0.03em;
  }
  label {
    font-weight: 600;
  }
  .center input,
  .rename input,
  .search input {
    padding: 0.75rem 0.9rem;
    border-radius: 0.6rem;
    border: 1px solid #3a3a55;
    background: #14141f;
    font-size: 1rem;
  }
  .primary {
    padding: 0.8rem 1rem;
    border: 0;
    border-radius: 2rem;
    background: #ffcc1a;
    color: #111;
    font-weight: 800;
  }
  .primary:disabled {
    opacity: 0.4;
  }

  header {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    padding: calc(0.6rem + env(safe-area-inset-top)) 1rem 0.6rem;
    border-bottom: 1px solid #22223a;
  }
  .me {
    background: none;
    border: 0;
    padding: 0.3rem 0;
    font-weight: 700;
    font-size: 1.05rem;
    max-width: 55vw;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rename {
    display: flex;
    gap: 0.4rem;
    flex: 1;
  }
  .rename input {
    flex: 1;
    min-width: 0;
    padding: 0.4rem 0.6rem;
  }
  .rename .primary {
    padding: 0.4rem 0.9rem;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.85rem;
    color: #d0b060;
    white-space: nowrap;
  }
  .status.ok {
    color: #7ee08a;
  }
  .status.lost {
    color: #ff8f8f;
  }
  .dot {
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 50%;
    background: currentColor;
  }
  .banner {
    flex: none;
    padding: 0.5rem 1rem;
    background: #2a2414;
    color: #ffd95a;
    font-size: 0.85rem;
  }

  main {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .search {
    flex: none;
    display: flex;
    gap: 0.5rem;
    padding: 0.7rem 1rem 0.5rem;
  }
  .search input {
    flex: 1;
    min-width: 0;
  }
  .seg {
    display: flex;
    gap: 0.25rem;
    align-items: center;
  }
  .seg button {
    padding: 0.45rem 0.6rem;
    border-radius: 0.45rem;
    border: 1px solid #33334d;
    background: #1c1c2e;
    font-size: 0.85rem;
  }
  .seg button.on {
    background: #ffcc1a;
    border-color: #ffcc1a;
    color: #111;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 0.6rem 1rem;
  }
  .letter {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: 0.35rem 0.5rem;
    font-size: 0.8rem;
    font-weight: 800;
    color: #ffcc1a;
    background: #0b0b12;
  }
  .song {
    width: 100%;
    display: grid;
    grid-template-columns: 4.2rem 1fr auto;
    grid-template-rows: auto auto;
    column-gap: 0.75rem;
    align-items: center;
    padding: 0.45rem 0.4rem;
    border: 0;
    border-radius: 0.6rem;
    background: transparent;
    text-align: left;
    content-visibility: auto;
    contain-intrinsic-size: auto 3.4rem;
  }
  .song:active:not(:disabled) {
    background: #1c1c2e;
  }
  .song:disabled {
    opacity: 0.5;
  }
  .song img {
    grid-row: span 2;
    width: 4.2rem;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    border-radius: 0.3rem;
    background: #222;
  }
  .s-title {
    font-weight: 650;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .s-artist {
    font-size: 0.85rem;
    color: #9a9ab0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .song .s-artist {
    grid-column: 2;
  }
  .duet {
    margin-left: 0.4rem;
    padding: 0 0.4rem;
    border-radius: 1rem;
    background: #5b3cc4;
    color: #fff;
    font-size: 0.72rem;
  }
  .s-state {
    grid-column: 3;
    grid-row: 1 / span 2;
  }
  .plus {
    display: grid;
    place-items: center;
    width: 2.1rem;
    height: 2.1rem;
    border-radius: 50%;
    background: #ffcc1a;
    color: #111;
    font-size: 1.4rem;
    font-weight: 800;
    line-height: 1;
  }
  .tag {
    font-size: 0.78rem;
    color: #ffcc1a;
    white-space: nowrap;
  }
  .tag.playing {
    color: #7ee08a;
  }
  .empty {
    padding: 1rem 0.5rem;
    color: #9a9ab0;
  }

  .now {
    margin: 0.8rem 0.4rem 0.6rem;
    padding: 0.7rem;
    border-radius: 0.8rem;
    background: #1b1b2b;
    display: grid;
    grid-template-columns: 5.5rem 1fr;
    gap: 0.5rem 0.8rem;
    align-items: center;
  }
  .now.quiet {
    display: block;
    color: #b0b0c4;
  }
  .now img {
    width: 5.5rem;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    border-radius: 0.35rem;
  }
  .now-text {
    display: grid;
    min-width: 0;
  }
  .label {
    font-size: 0.72rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #ffcc1a;
  }
  .label.up {
    padding: 0.5rem 0.5rem 0.3rem;
  }
  .mine {
    color: #7ee08a;
  }
  .progress {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 0.6rem;
    align-items: center;
    font-size: 0.78rem;
    color: #9a9ab0;
    font-variant-numeric: tabular-nums;
  }
  .bar {
    height: 0.3rem;
    border-radius: 1rem;
    background: #2c2c44;
    overflow: hidden;
  }
  .bar div {
    height: 100%;
    background: #ffcc1a;
    transition: width 0.5s linear;
  }
  .queue {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.2rem;
  }
  .queue li {
    display: grid;
    grid-template-columns: 1.6rem 1fr auto;
    gap: 0.6rem;
    align-items: center;
    padding: 0.55rem 0.5rem;
    border-radius: 0.6rem;
  }
  .queue li.mine {
    background: rgba(126, 224, 138, 0.08);
    box-shadow: inset 0.2rem 0 0 #7ee08a;
  }
  .pos {
    text-align: right;
    color: #8a8aa0;
    font-variant-numeric: tabular-nums;
  }
  .q-text {
    display: grid;
    min-width: 0;
  }
  .take {
    padding: 0.4rem 0.7rem;
    border-radius: 1rem;
    border: 1px solid #55556e;
    background: transparent;
    font-size: 0.82rem;
  }

  .toast {
    position: fixed;
    left: 50%;
    bottom: calc(4.6rem + env(safe-area-inset-bottom));
    transform: translateX(-50%);
    max-width: 88vw;
    padding: 0.6rem 1rem;
    border-radius: 2rem;
    background: #2a2a40;
    box-shadow: 0 0.4rem 1.5rem rgba(0, 0, 0, 0.5);
    font-size: 0.9rem;
    text-align: center;
  }

  .tabs {
    flex: none;
    display: flex;
    border-top: 1px solid #22223a;
    padding-bottom: env(safe-area-inset-bottom);
    background: #0e0e17;
  }
  .tabs button {
    flex: 1;
    padding: 0.9rem 0.5rem;
    border: 0;
    background: transparent;
    color: #9a9ab0;
    font-weight: 700;
  }
  .tabs button.on {
    color: #fff;
    box-shadow: inset 0 0.18rem 0 #ffcc1a;
  }
  .count {
    display: inline-block;
    min-width: 1.4rem;
    padding: 0 0.35rem;
    border-radius: 1rem;
    background: #2c2c44;
    font-size: 0.8rem;
  }
</style>
