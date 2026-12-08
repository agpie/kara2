/**
 * Loads the built songbook in the browser. Paths are relative to the site's
 * base (/kara2/), so the same code works in `npm run dev` and on Pages.
 * Lyrics are not here: the host fetches them from LRCLIB (see lrc.ts).
 */
import { CatalogIndex, PlayFile } from './schema.ts';

const base = import.meta.env.BASE_URL;

async function getJson(path: string, cache: RequestCache = 'default'): Promise<unknown> {
  const response = await fetch(base + path, { cache });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${response.statusText}`);
  return response.json();
}

export async function loadIndex(): Promise<CatalogIndex> {
  // Always ask whether the songbook has changed; play files can come from the cache.
  return CatalogIndex.parse(await getJson('data/index.json', 'no-cache'));
}

const playFiles = new Map<string, Promise<PlayFile>>();

/** A song's play file, fetched once per page load; a failed fetch is forgotten so it can be retried. */
export function loadPlayFile(songId: string): Promise<PlayFile> {
  let pending = playFiles.get(songId);
  if (!pending) {
    pending = getJson(`data/songs/${encodeURIComponent(songId)}.json`).then((json) => PlayFile.parse(json));
    playFiles.set(songId, pending);
    pending.catch(() => playFiles.delete(songId));
  }
  return pending;
}
