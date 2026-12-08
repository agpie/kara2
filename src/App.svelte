<script lang="ts">
  // Routes: #/host (the laptop), #/join/<code> (a phone, milestone 3),
  // #/workbench (milestone 4). The home page links to the host for now.
  import { loadIndex } from './shared/catalog.ts';
  import { createRouter } from './shared/route.svelte.ts';

  const router = createRouter();
  // Loaded only when needed: phones never download the laptop's code, and the other way round.
  const loadHost = () => import('./host/Host.svelte');
  const loadGuest = () => import('./guest/Guest.svelte');
  const loadWorkbench = () => import('./workbench/Workbench.svelte');
  const index = loadIndex();

  const minutes = (s: number | null) =>
    s === null ? '–:––' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
</script>

{#if router.current.name === 'host'}
  {#await loadHost() then { default: Host }}
    <Host />
  {/await}
{:else if router.current.name === 'workbench'}
  {#await loadWorkbench() then { default: Workbench }}
    <Workbench />
  {/await}
{:else if router.current.name === 'join'}
  {@const join = router.current}
  {#await loadGuest() then { default: Guest }}
    {#key join.code + (join.hostId ?? '')}
      <Guest code={join.code} hostId={join.hostId} />
    {/key}
  {/await}
{:else}
  <main>
    <h1>kara2</h1>

    <p><a class="host" href="#/host">Host a party on this laptop →</a> <a class="muted" href="#/workbench">Workbench</a></p>

    {#await index}
      <p class="muted">Loading the songbook…</p>
    {:then { songs, count }}
      <p class="muted">{count} {count === 1 ? 'song' : 'songs'} in the songbook</p>
      <ul>
        {#each songs as song (song.id)}
          <li>
            <img src="https://i.ytimg.com/vi/{song.videoId}/mqdefault.jpg" alt="" loading="lazy" />
            <span class="title">{song.title}</span>
            <span class="muted">{song.artist}</span>
            {#if song.parts >= 2}<span class="badge">Duet</span>{/if}
            <span class="muted length">{minutes(song.length)}</span>
          </li>
        {/each}
      </ul>
    {:catch error}
      <p class="error">Couldn't load the songbook: {error.message}</p>
    {/await}
  </main>
{/if}

<style>
  main {
    max-width: 40rem;
    margin: 0 auto;
    padding: 2rem 1rem;
  }
  .host {
    display: inline-block;
    padding: 0.7rem 1.2rem;
    border-radius: 2rem;
    background: #ffcc1a;
    color: #111;
    font-weight: 700;
    text-decoration: none;
  }
  ul {
    list-style: none;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }
  li {
    display: grid;
    grid-template-columns: 5rem 1fr auto auto;
    grid-template-rows: auto auto;
    column-gap: 0.75rem;
    align-items: center;
  }
  img {
    grid-row: span 2;
    width: 5rem;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    border-radius: 0.25rem;
    background: #222;
  }
  .title {
    font-weight: 600;
  }
  .muted {
    color: #9a9ab0;
  }
  .length {
    grid-column: 4;
    grid-row: 1;
    font-variant-numeric: tabular-nums;
  }
  .badge {
    grid-column: 3;
    grid-row: 1;
    font-size: 0.75rem;
    padding: 0.1rem 0.4rem;
    border-radius: 1rem;
    background: #5b3cc4;
  }
  .error {
    color: #ff7a7a;
  }
</style>
