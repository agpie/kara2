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

export async function loadPlayFile(songId: string): Promise<PlayFile> {
  return PlayFile.parse(await getJson(`data/songs/${encodeURIComponent(songId)}.json`));
}
