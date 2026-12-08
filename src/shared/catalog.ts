/**
 * Loads the built songbook in the browser. Paths are relative to the site's
 * base (/kara2/), so the same code works in `npm run dev` and on Pages.
 */
import { CatalogIndex, LyricsFile } from './schema.ts';

const base = import.meta.env.BASE_URL;

async function getJson(path: string): Promise<unknown> {
  const response = await fetch(base + path, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${response.statusText}`);
  return response.json();
}

export async function loadIndex(): Promise<CatalogIndex> {
  return CatalogIndex.parse(await getJson('data/index.json'));
}

export async function loadLyrics(songId: string): Promise<LyricsFile> {
  return LyricsFile.parse(await getJson(`data/lyrics/${encodeURIComponent(songId)}.json`));
}
