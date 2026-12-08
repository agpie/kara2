/**
 * Builds the songbook from catalog/songs/*.json.
 *
 *   npm run catalog            check every song file, then write public/data/
 *   npm run catalog -- --check check only, write nothing (used on pull requests)
 *
 * Fails, and writes nothing, on a song file that doesn't match the schema, a
 * file whose name isn't its id, a duplicate id or a duplicate video id.
 * Songs that are valid but not ready for the night (no lyrics or duration
 * yet) are listed as warnings and still built.
 *
 * Writes:
 *   public/data/index.json          id, title, artist, length, parts, videoId for every song
 *   public/data/lyrics/<id>.json    lines, parts, offset, end and videos, loaded when queued
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INDEX_FORMAT,
  SongFile,
  missingForNight,
  type CatalogIndex,
  type IndexEntry,
  type LyricsFile,
} from '../src/shared/schema.ts';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const songsDir = join(root, 'catalog/songs');
const outDir = join(root, 'public/data');
const checkOnly = process.argv.includes('--check');

const errors: string[] = [];
const warnings: string[] = [];
const rel = (path: string) => relative(root, path);

// ---------------------------------------------------------------- read and check each file

const names = (await readdir(songsDir).catch(() => [] as string[]))
  .filter((name) => name.endsWith('.json'))
  .sort();

const songs: SongFile[] = [];

for (const name of names) {
  const path = join(songsDir, name);
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    errors.push(`${rel(path)}: not valid JSON (${(error as Error).message})`);
    continue;
  }

  const result = SongFile.safeParse(raw);
  if (!result.success) {
    for (const issue of result.error.issues) {
      errors.push(`${rel(path)}: ${formatPath(issue.path)}${issue.message}`);
    }
    continue;
  }

  const song = result.data;
  if (basename(name, '.json') !== song.id) {
    errors.push(`${rel(path)}: file name must match its id, "${song.id}.json"`);
    continue;
  }

  const missing = missingForNight(song);
  if (missing.length > 0) warnings.push(`${song.id}: not ready for the night, no ${missing.join(' or ')} yet`);

  songs.push(song);
}

// ---------------------------------------------------------------- checks across songs

// Ids can't collide (the file name is the id), but a video can be used twice.
const videoOwner = new Map<string, string>();
for (const song of songs) {
  for (const [field, videoId] of [
    ['videoId', song.videoId] as const,
    ...song.altVideoIds.map((v) => ['altVideoIds', v] as const),
  ]) {
    const owner = videoOwner.get(videoId);
    if (owner && owner !== song.id) {
      errors.push(`${song.id}: ${field} ${videoId} is already used by ${owner}`);
    } else {
      videoOwner.set(videoId, song.id);
    }
  }
}

if (names.length === 0) errors.push(`${rel(songsDir)}: no song files found`);

// ---------------------------------------------------------------- report

for (const warning of warnings) console.warn(`warning  ${warning}`);
for (const error of errors) console.error(`error    ${error}`);

if (errors.length > 0) {
  console.error(`\n✗ ${errors.length} ${plural(errors.length, 'problem')} in the song files. Nothing was written.`);
  process.exit(1);
}

if (checkOnly) {
  console.log(`✓ ${songs.length} ${plural(songs.length, 'song')} checked.`);
  process.exit(0);
}

// ---------------------------------------------------------------- write

const byTitle = (a: SongFile, b: SongFile) =>
  a.title.localeCompare(b.title, 'en', { sensitivity: 'base', numeric: true }) ||
  a.artist.localeCompare(b.artist, 'en', { sensitivity: 'base' });

songs.sort(byTitle);

const index: CatalogIndex = {
  format: INDEX_FORMAT,
  built: new Date().toISOString(),
  count: songs.length,
  songs: songs.map(
    (song): IndexEntry => ({
      id: song.id,
      title: song.title,
      artist: song.artist,
      length: song.end ?? song.duration,
      parts: song.parts?.length ?? 0,
      videoId: song.videoId,
    }),
  ),
};

// Start from empty so a deleted song leaves no lyrics file behind.
await rm(outDir, { recursive: true, force: true });
await mkdir(join(outDir, 'lyrics'), { recursive: true });

await writeFile(join(outDir, 'index.json'), JSON.stringify(index));

for (const song of songs) {
  const lyrics: LyricsFile = {
    format: INDEX_FORMAT,
    id: song.id,
    videoId: song.videoId,
    altVideoIds: song.altVideoIds,
    offset: song.offset,
    end: song.end,
    parts: song.parts,
    lines: song.lyrics.lines,
  };
  await writeFile(join(outDir, 'lyrics', `${song.id}.json`), JSON.stringify(lyrics));
}

const ready = songs.length - warnings.length;
console.log(
  `✓ ${songs.length} ${plural(songs.length, 'song')} built into ${rel(outDir)}/ ` +
    `(${ready} ready for the night).`,
);

// ---------------------------------------------------------------- helpers

function formatPath(path: PropertyKey[]): string {
  if (path.length === 0) return '';
  return path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`)).join('').replace(/^\./, '') + ' ';
}

function plural(n: number, word: string): string {
  return n === 1 ? word : `${word}s`;
}
