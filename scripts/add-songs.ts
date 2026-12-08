/**
 * Applies a songs bundle from the workbench to the repo.
 *
 *   npm run add-songs kara2-songs-2026-12-08.json [more.json …] [--dry-run]
 *
 * Writes each song in the bundle to catalog/songs/<id>.json, new or
 * replacing the old file, in the repo's standard layout. Before writing
 * anything it checks the whole catalog as it would be afterwards, with the
 * same rules as the build, so a bad bundle changes nothing.
 *
 * Then: look over `git diff`, commit and push. GitHub Actions rebuilds and deploys.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { SongFile } from '../src/shared/schema.ts';
import { SongsBundle, formatSongFile } from '../src/shared/songs.ts';
import { SONGS_DIR, checkSongs, plural, readSongSources, rel, type SongSource } from './catalog-lib.ts';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const files = args.filter((a) => !a.startsWith('--'));

if (files.length === 0) {
  console.error('Usage: npm run add-songs <kara2-songs-YYYY-MM-DD.json> [more.json …] [--dry-run]');
  process.exit(2);
}

// ---------------------------------------------------------------- read the bundles

const incoming = new Map<string, SongFile>();
for (const file of files) {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(resolve(process.cwd(), file), 'utf8'));
  } catch (error) {
    fail(`${file}: can't read it as JSON (${(error as Error).message})`);
  }
  const parsed = SongsBundle.safeParse(raw);
  if (!parsed.success) {
    const kind = (raw as { kind?: unknown })?.kind;
    if (kind === 'kara2-fixes') fail(`${file} is a fixes file. Load it in the workbench's Fixes tab, keep the fixes you want, then download the songs bundle.`);
    const issue = parsed.error.issues[0];
    fail(`${file}: not a kara2 songs bundle (${issue?.path.join('.') || 'file'}: ${issue?.message})`);
  }
  // A later bundle wins for the same song.
  for (const song of parsed.data.songs) incoming.set(song.id, song);
}

// ---------------------------------------------------------------- the catalog as it would be

const existing = await readSongSources();
const byPath = new Map<string, SongSource>(existing.map((s) => [s.path, s]));
const added: SongFile[] = [];
const updated: { song: SongFile; changes: string[] }[] = [];
const same: SongFile[] = [];

for (const song of incoming.values()) {
  const path = join(SONGS_DIR, `${song.id}.json`);
  const before = byPath.get(path);
  if (!before) {
    added.push(song);
  } else {
    const old = SongFile.safeParse(before.raw);
    const changes = old.success ? describeChanges(old.data, song) : ['replaces a file that did not pass the checks'];
    if (changes.length) updated.push({ song, changes });
    else same.push(song);
  }
  byPath.set(path, { path, raw: JSON.parse(formatSongFile(song)) });
}

const { errors } = checkSongs([...byPath.values()].sort((a, b) => a.path.localeCompare(b.path)));
if (errors.length) {
  for (const error of errors) console.error(`error    ${error}`);
  fail(`${errors.length} ${plural(errors.length, 'problem')} with the catalog after this bundle. Nothing was written.`);
}

// ---------------------------------------------------------------- write

for (const song of [...added, ...updated.map((u) => u.song)]) {
  const path = join(SONGS_DIR, `${song.id}.json`);
  if (!dryRun) await writeFile(path, formatSongFile(song));
}

for (const song of added) console.log(`+ new      ${rel(join(SONGS_DIR, `${song.id}.json`))}  ${song.title} — ${song.artist}`);
for (const { song, changes } of updated) {
  console.log(`~ updated  ${rel(join(SONGS_DIR, `${song.id}.json`))}`);
  for (const change of changes) console.log(`             ${change}`);
}
for (const song of same) console.log(`= same     ${song.id} (no changes)`);

const written = added.length + updated.length;
console.log(
  `\n${dryRun ? '(dry run) would write' : '✓ wrote'} ${written} ${plural(written, 'song file')}` +
    ` (${added.length} new, ${updated.length} updated). The catalog passes its checks.`,
);
if (!dryRun && written) console.log('Next: git diff, then commit and push. GitHub Actions rebuilds the songbook.');

// ---------------------------------------------------------------- helpers

function describeChanges(before: SongFile, after: SongFile): string[] {
  const out: string[] = [];
  for (const key of Object.keys(after) as (keyof SongFile)[]) {
    const a = JSON.stringify(before[key]);
    const b = JSON.stringify(after[key]);
    if (a !== b) out.push(`${key}: ${short(a)} → ${short(b)}`);
  }
  return out;
}

function short(text: string | undefined): string {
  if (text === undefined) return '(none)';
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

function fail(message: string): never {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}
