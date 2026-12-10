/**
 * Searching and browsing the songbook, on the device: fuzzy search over
 * title and artist (MiniSearch), and A–Z browsing by title or by artist.
 * Shared by the laptop's drawer and, in milestone 3, the phones.
 */
import MiniSearch from 'minisearch';
import type { IndexEntry } from './schema.ts';

export type BrowseBy = 'title' | 'artist';

export interface Letter {
  letter: string;
  songs: IndexEntry[];
}

// Accents off and lowercase, so "Beyoncé" matches "beyonce".
const fold = (text: string) => text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

export class Songbook {
  /** The songs that search and browsing show. */
  readonly songs: IndexEntry[];
  #search: MiniSearch<IndexEntry>;
  #byId: Map<string, IndexEntry>;

  /**
   * `shown` picks the songs search and browsing list (on the night: the
   * playable ones). `get` still finds any song, e.g. one already queued.
   */
  constructor(all: IndexEntry[], shown: (song: IndexEntry) => boolean = () => true) {
    const songs = all.filter(shown);
    this.songs = songs;
    this.#byId = new Map(all.map((s) => [s.id, s]));
    this.#search = new MiniSearch<IndexEntry>({
      fields: ['title', 'artist'],
      storeFields: [],
      processTerm: (term) => fold(term),
      searchOptions: {
        boost: { title: 2 },
        prefix: true,
        fuzzy: (term) => (term.length > 3 ? 0.2 : false),
        combineWith: 'AND',
      },
    });
    this.#search.addAll(songs);
  }

  get(id: string): IndexEntry | undefined {
    return this.#byId.get(id);
  }

  /** Best matches first. An empty query returns nothing. */
  search(query: string, limit = 60): IndexEntry[] {
    const q = query.trim();
    if (!q) return [];
    return this.#search
      .search(q)
      .slice(0, limit)
      .map((hit) => this.#byId.get(String(hit.id)))
      .filter((s): s is IndexEntry => s !== undefined);
  }

  /** The whole songbook in A–Z sections, by title or by artist. */
  browse(by: BrowseBy): Letter[] {
    const key = (s: IndexEntry) => sortKey(by === 'title' ? s.title : s.artist, by === 'artist');
    const sorted = this.songs
      .map((song) => ({ song, key: key(song) }))
      .sort(
        (a, b) =>
          a.key.localeCompare(b.key, 'en', { numeric: true }) ||
          a.song.title.localeCompare(b.song.title, 'en', { numeric: true }),
      );

    const letters: Letter[] = [];
    for (const { song, key: k } of sorted) {
      const letter = /^[a-z]/.test(k) ? k[0]!.toUpperCase() : '#';
      const last = letters[letters.length - 1];
      if (last?.letter === letter) last.songs.push(song);
      else letters.push({ letter, songs: [song] });
    }
    // Numbers and symbols go at the end, as in most songbooks.
    const hash = letters.findIndex((l) => l.letter === '#');
    if (hash > -1) letters.push(...letters.splice(hash, 1));
    return letters;
  }
}

/** Lowercase, no accents or leading punctuation; "The " dropped for artists. */
export function sortKey(text: string, dropThe = false): string {
  let k = fold(text).replace(/^[^a-z0-9]+/, '');
  if (dropThe) k = k.replace(/^the\s+/, '');
  return k;
}
