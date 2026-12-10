import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Songbook, sortKey } from './songbook.ts';
import type { IndexEntry } from './schema.ts';

const song = (title: string, artist: string): IndexEntry => ({
  id: `${title}--${artist}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
  title,
  artist,
  length: 200,
  parts: 0,
  videoId: 'AAAAAAAAAAA',
  status: 'checked',
  todo: [],
});

const book = new Songbook([
  song('24K Magic', 'Bruno Mars'),
  song('Lush Life', 'Zara Larsson'),
  song('7 Rings', 'Ariana Grande'),
  song('Halo', 'Beyoncé'),
  song('Mr. Brightside', 'The Killers'),
  song('Ain’t It Fun', 'Paramore'),
]);
const titles = (list: IndexEntry[]) => list.map((s) => s.title);

test('search by title, artist, a typo, a prefix and without accents', () => {
  assert.equal(titles(book.search('lush'))[0], 'Lush Life');
  assert.equal(titles(book.search('bruno'))[0], '24K Magic');
  assert.equal(titles(book.search('brightsdie'))[0], 'Mr. Brightside');
  assert.equal(titles(book.search('zar'))[0], 'Lush Life');
  assert.equal(titles(book.search('beyonce'))[0], 'Halo');
  assert.deepEqual(book.search('   '), []);
});

test('several words must all match', () => {
  assert.deepEqual(titles(book.search('lush larsson')), ['Lush Life']);
  assert.deepEqual(titles(book.search('lush mars')), []);
});

test('browse by title: letters in order, numbers last', () => {
  const letters = book.browse('title');
  assert.deepEqual(
    letters.map((l) => l.letter),
    ['A', 'H', 'L', 'M', '#'],
  );
  assert.deepEqual(titles(letters.at(-1)!.songs), ['7 Rings', '24K Magic']);
});

test('browse by artist ignores "The"', () => {
  const letters = book.browse('artist');
  assert.ok(letters.find((l) => l.letter === 'K')?.songs.some((s) => s.artist === 'The Killers'));
  assert.equal(sortKey('The Killers', true), 'killers');
  assert.equal(sortKey('"Weird" Al', true), 'weird" al');
});

test('a songbook can show only some songs but still find any of them', () => {
  const hidden = { ...song('Secret', 'Nobody'), status: 'unchecked' as const };
  const shown = new Songbook([song('Halo', 'Beyoncé'), hidden], (s) => s.status !== 'unchecked');
  assert.deepEqual(shown.songs.map((s) => s.title), ['Halo']);
  assert.deepEqual(shown.search('secret'), []);
  assert.equal(shown.browse('title').flatMap((l) => l.songs).length, 1);
  assert.equal(shown.get(hidden.id)?.title, 'Secret');
});
