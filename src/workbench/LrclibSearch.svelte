<script lang="ts">
  // Step 1 of adding a song: find it on LRCLIB. Only records with synced
  // (timed) lyrics can be used.
  import { searchLrclib, type LrclibRecord } from '../shared/lrc.ts';

  interface Props {
    onPick: (record: LrclibRecord) => void;
    /** Songbook titles+artists already present, to flag likely duplicates. */
    existing: Set<string>;
  }
  let { onPick, existing }: Props = $props();

  let query = $state('');
  let results = $state<LrclibRecord[]>([]);
  let searching = $state(false);
  let error = $state<string | null>(null);
  let searched = $state(false);
  let controller: AbortController | null = null;

  async function search(event?: SubmitEvent) {
    event?.preventDefault();
    const q = query.trim();
    if (!q) return;
    controller?.abort();
    controller = new AbortController();
    searching = true;
    error = null;
    try {
      results = await searchLrclib(q, controller.signal);
      searched = true;
    } catch (e) {
      if ((e as Error).name !== 'AbortError') error = (e as Error).message;
    } finally {
      searching = false;
    }
  }

  const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  const key = (r: LrclibRecord) => `${r.trackName}|${r.artistName}`.toLowerCase();
</script>

<form class="bar" onsubmit={search}>
  <input bind:value={query} type="search" placeholder="Title and artist, e.g. 24K Magic Bruno Mars" autocomplete="off" />
  <button class="primary" type="submit" disabled={searching || !query.trim()}>{searching ? 'Searching…' : 'Search LRCLIB'}</button>
</form>

{#if error}
  <p class="error">Couldn't search LRCLIB: {error}</p>
{:else if searched && results.length === 0}
  <p class="muted">Nothing on LRCLIB for "{query}". Try fewer words, or the artist's spelling on streaming services.</p>
{:else if results.length}
  <table>
    <thead>
      <tr><th>Title</th><th>Artist</th><th>Album</th><th class="num">Length</th><th>Synced</th><th></th></tr>
    </thead>
    <tbody>
      {#each results as r (r.id)}
        <tr class:off={!r.syncedLyrics}>
          <td class="strong">{r.trackName}</td>
          <td>{r.artistName}</td>
          <td class="muted">{r.albumName ?? ''}</td>
          <td class="num">{clock(r.duration)}</td>
          <td>{r.syncedLyrics ? '✓' : '—'}</td>
          <td>
            {#if r.syncedLyrics}
              <button onclick={() => onPick(r)}>Use this</button>
              {#if existing.has(key(r))}<span class="warn">already in the songbook?</span>{/if}
            {/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
  <p class="muted small">Only records with synced lyrics can be used. Pick the one whose length matches the video you'll use.</p>
{/if}

<style>
  .bar {
    display: flex;
    gap: 0.6em;
  }
  .bar input {
    flex: 1;
    min-width: 0;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 1em;
    font-size: 0.95em;
  }
  th,
  td {
    text-align: left;
    padding: 0.45em 0.6em;
    border-bottom: 1px solid #22223a;
    vertical-align: middle;
  }
  th {
    font-size: 0.8em;
    color: #9a9ab0;
    font-weight: 600;
  }
  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  tr.off {
    opacity: 0.45;
  }
  .strong {
    font-weight: 650;
  }
  .warn {
    margin-left: 0.5em;
    color: #ffcc1a;
    font-size: 0.8em;
  }
  .error {
    color: #ff8f8f;
  }
</style>
