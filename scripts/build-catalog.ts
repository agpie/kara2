/**
 * Builds the songbook from catalog/songs/*.json.
 *
 *   npm run catalog            check every song file, then write public/data/
 *   npm run catalog -- --check check only, write nothing (used on pull requests)
 *
 * Fails, and writes nothing, on a song file that doesn't match the schema, a
 * file whose name isn't its id, a duplicate id or a duplicate video id.
 * Songs that are valid but still missing their LRCLIB fingerprint or
 * duration are listed as warnings and still built.
 *
 * No lyrics are read or written: the host fetches them from LRCLIB on the night.
 *
 * Writes:
 *   public/data/index.json        id, title, artist, length, parts, videoId for every song
 *   public/data/songs/<id>.json   videos, lrcId, fingerprint, offset, end and duet parts,
 *                                 loaded by the host when the song is queued
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_FORMAT, type CatalogIndex, type IndexEntry, type PlayFile, type SongFile } from '../src/shared/schema.ts';
import { ROOT, checkSongs, plural, readSongSources, rel } from './catalog-lib.ts';

const outDir = join(ROOT, 'public/data');
const checkOnly = process.argv.includes('--check');

const { songs, errors, warnings } = checkSongs(await readSongSources());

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
  format: DATA_FORMAT,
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
      status: song.status,
      todo: song.todo,
    }),
  ),
};

// Start from empty so a deleted song leaves no file behind.
await rm(outDir, { recursive: true, force: true });
await mkdir(join(outDir, 'songs'), { recursive: true });

await writeFile(join(outDir, 'index.json'), JSON.stringify(index));

for (const song of songs) {
  const play: PlayFile = {
    format: DATA_FORMAT,
    id: song.id,
    videoId: song.videoId,
    altVideoIds: song.altVideoIds,
    lrcId: song.lrcId,
    lrcCheck: song.lrcCheck,
    offset: song.offset,
    end: song.end,
    parts: song.parts,
    lineParts: song.lineParts,
    duration: song.duration,
    status: song.status,
    todo: song.todo,
    note: song.note,
    added: song.added,
  };
  await writeFile(join(outDir, 'songs', `${song.id}.json`), JSON.stringify(play));
}

const complete = songs.length - warnings.length;
console.log(
  `✓ ${songs.length} ${plural(songs.length, 'song')} built into ${rel(outDir)}/ ` +
    `(${complete} complete).`,
);
