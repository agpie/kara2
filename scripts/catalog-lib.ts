/**
 * Reading and checking the song files, shared by build-catalog and
 * add-songs so both apply exactly the same rules.
 */
import { readdir, readFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SongFile, missingForNight } from '../src/shared/schema.ts';

export const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
export const SONGS_DIR = join(ROOT, 'catalog/songs');

export const rel = (path: string, root = ROOT) => relative(root, path) || path;

/** One song file as found on disk, or as it would be after a change. */
export interface SongSource {
  /** Where it lives (or will), for messages and the file-name check. */
  path: string;
  /** The parsed JSON, or the reason it couldn't be parsed. */
  raw: unknown;
  jsonError?: string;
}

export interface CheckResult {
  songs: SongFile[];
  errors: string[];
  warnings: string[];
}

/** Reads every *.json in a folder, sorted by name. */
export async function readSongSources(dir = SONGS_DIR): Promise<SongSource[]> {
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith('.json')).sort();
  const sources: SongSource[] = [];
  for (const name of names) {
    const path = join(dir, name);
    try {
      sources.push({ path, raw: JSON.parse(await readFile(path, 'utf8')) });
    } catch (error) {
      sources.push({ path, raw: undefined, jsonError: (error as Error).message });
    }
  }
  return sources;
}

/**
 * Checks song files one by one (schema, file name = id) and together (no
 * video used by two songs). Songs missing their LRCLIB fingerprint or
 * duration are warnings, not errors.
 */
export function checkSongs(sources: SongSource[], root = ROOT): CheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const songs: SongFile[] = [];

  for (const source of sources) {
    const where = rel(source.path, root);
    if (source.jsonError) {
      errors.push(`${where}: not valid JSON (${source.jsonError})`);
      continue;
    }
    const result = SongFile.safeParse(source.raw);
    if (!result.success) {
      for (const issue of result.error.issues) errors.push(`${where}: ${formatPath(issue.path)}${issue.message}`);
      continue;
    }
    const song = result.data;
    if (basename(source.path, '.json') !== song.id) {
      errors.push(`${where}: file name must match its id, "${song.id}.json"`);
      continue;
    }
    const missing = missingForNight(song);
    if (missing.length > 0) warnings.push(`${song.id}: no ${missing.join(' or ')} yet`);
    songs.push(song);
  }

  // Ids can't collide (the file name is the id), but a video can be used twice.
  const videoOwner = new Map<string, string>();
  for (const song of songs) {
    for (const [field, videoId] of [
      ['videoId', song.videoId] as const,
      ...song.altVideoIds.map((v) => ['altVideoIds', v] as const),
    ]) {
      const owner = videoOwner.get(videoId);
      if (owner && owner !== song.id) errors.push(`${song.id}: ${field} ${videoId} is already used by ${owner}`);
      else videoOwner.set(videoId, song.id);
    }
  }

  if (sources.length === 0) errors.push('no song files found');
  return { songs, errors, warnings };
}

export function formatPath(path: PropertyKey[]): string {
  if (path.length === 0) return '';
  return path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`)).join('').replace(/^\./, '') + ' ';
}

export function plural(n: number, word: string): string {
  return n === 1 ? word : `${word}s`;
}
