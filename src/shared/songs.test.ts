import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyChange } from './fixes.ts';
import { SongFile } from './schema.ts';
import { SongsBundle, applyFixToSong, formatSongFile, parseSeconds, parseVideoId, songFromPublished, songsBundleName } from './songs.ts';

const ID = 'UqyT8IEBkvY';

test('video ids from every kind of YouTube link', () => {
  for (const link of [
    ID,
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&t=42s&list=PL123`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}?si=abc`,
    `youtu.be/${ID}`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `  ${ID}  `,
  ]) {
    assert.equal(parseVideoId(link), ID, link);
  }
  for (const bad of ['', 'hello', 'https://vimeo.com/123', 'https://youtube.com/watch?v=short', 'https://youtube.com/']) {
    assert.equal(parseVideoId(bad), null, bad);
  }
});

const song: SongFile = SongFile.parse({
  id: 'made-up--someone',
  title: 'Made Up',
  artist: 'Someone',
  videoId: 'AAAAAAAAAAA',
  altVideoIds: ['BBBBBBBBBBB', 'CCCCCCCCCCC'],
  lrcId: 123,
  lrcCheck: { lines: 4, hash: '0123456789abcdef' },
  offset: -0.7,
  end: null,
  duration: 200,
  parts: [{ name: 'A' }, { name: 'B' }],
  lineParts: [0, 1, 'all', [[0, 0], [9, 1]]],
  status: 'checked',
  todo: ['video'],
  note: 'the video has a skit in the middle',
  added: '2026-12-08',
});

test('offsets have no cap; a new song starts unchecked', () => {
  const longIntro = SongFile.parse({ ...song, offset: 75.3 });
  assert.equal(longIntro.offset, 75.3);
  const { status: _s, todo: _t, note: _n, ...bare } = song;
  const fresh = SongFile.parse(bare);
  assert.deepEqual([fresh.status, fresh.todo, fresh.note], ['unchecked', [], null]);
  assert.match(formatSongFile(song), /"lineParts": \[[\s\S]*\],\n {2}"status": "checked",\n {2}"todo": \["video"\],\n {2}"note": "the video has a skit in the middle",\n {2}"added"/);
});

test('files from before statuses read checked: true as checked and false as unchecked', () => {
  const { status: _s, todo: _t, note: _n, ...bare } = song;
  assert.equal(SongFile.parse({ ...bare, checked: true }).status, 'checked');
  assert.equal(SongFile.parse({ ...bare, checked: false }).status, 'unchecked');
});

test('a verified song has no to-dos, and a to-do is listed once', () => {
  assert.ok(SongFile.safeParse({ ...song, status: 'verified', todo: [] }).success);
  assert.ok(!SongFile.safeParse({ ...song, status: 'verified', todo: ['parts'] }).success);
  assert.ok(!SongFile.safeParse({ ...song, todo: ['video', 'video'] }).success);
  assert.ok(!SongFile.safeParse({ ...song, todo: ['singing'] }).success);
});

test('a song file accepts a split line that ends with everyone, and still rejects a missing part', () => {
  const withAll = { ...song, lineParts: [0, 1, 'all', [[0, 0], [9, 'all']]] };
  assert.ok(SongFile.safeParse(withAll).success);
  assert.deepEqual(SongFile.parse(JSON.parse(formatSongFile(SongFile.parse(withAll)))).lineParts?.[3], [[0, 0], [9, 'all']]);
  const badPart = { ...song, lineParts: [0, 1, 'all', [[0, 0], [9, 5]]] };
  assert.ok(!SongFile.safeParse(badPart).success);
});

test('song files are written in a fixed, readable shape that parses back', () => {
  const text = formatSongFile(song);
  assert.deepEqual(SongFile.parse(JSON.parse(text)), song);
  assert.match(text, /^\{\n {2}"id": "made-up--someone",\n/);
  assert.match(text, /"lrcCheck": \{ "lines": 4, "hash": "0123456789abcdef" \},/);
  assert.match(text, /"parts": \[\{ "name": "A" \}, \{ "name": "B" \}\],/);
  assert.match(text, /\n {4}\[\[0,0\],\[9,1\]\]\n {2}\],/);
  assert.ok(text.endsWith('}\n'));
});

test('a song file comes back whole from the index row and play file', () => {
  const entry = { id: song.id, title: song.title, artist: song.artist, length: 200, parts: 2, videoId: song.videoId, status: song.status, todo: song.todo };
  const play = {
    format: 5 as const,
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
  assert.deepEqual(songFromPublished(entry, play), song);
});

test('fixes become song changes', () => {
  const nudged = applyFixToSong(song, applyChange(undefined, song.id, { offset: -0.3 }));
  assert.equal(nudged.song.offset, -0.3);
  assert.deepEqual(nudged.changes, ['Lyrics offset -0.7 → -0.3 s']);

  const chose = applyFixToSong(song, applyChange(undefined, song.id, { videoId: 'CCCCCCCCCCC' }));
  assert.equal(chose.song.videoId, 'CCCCCCCCCCC');
  assert.deepEqual(chose.song.altVideoIds, ['AAAAAAAAAAA', 'BBBBBBBBBBB']);

  const mainDead = applyFixToSong(song, applyChange(undefined, song.id, { unplayable: 'AAAAAAAAAAA' }));
  assert.equal(mainDead.song.videoId, 'BBBBBBBBBBB');
  assert.deepEqual(mainDead.song.altVideoIds, ['CCCCCCCCCCC']);
  assert.deepEqual(mainDead.attention, []);

  let allDead = applyChange(undefined, song.id, { unplayable: 'AAAAAAAAAAA' });
  allDead = applyChange(allDead, song.id, { unplayable: 'BBBBBBBBBBB' });
  allDead = applyChange(allDead, song.id, { unplayable: 'CCCCCCCCCCC' });
  allDead = applyChange(allDead, song.id, { broken: true });
  const broken = applyFixToSong(song, allDead);
  assert.equal(broken.song.videoId, 'AAAAAAAAAAA'); // left alone until a new one is pasted
  assert.equal(broken.attention.length, 1);

  const changed = applyFixToSong(song, applyChange(undefined, song.id, { lyricsChanged: { expected: song.lrcCheck, fetched: { lines: 5, hash: 'ffffffffffffffff' } } }));
  assert.equal(changed.attention.length, 1);
  assert.equal(changed.song.lrcCheck, song.lrcCheck); // re-taken by hand in the workbench
});

test('songs bundle shape and name', () => {
  assert.ok(SongsBundle.safeParse({ kind: 'kara2-songs', format: 1, created: 'x', songs: [song] }).success);
  assert.ok(!SongsBundle.safeParse({ kind: 'kara2-fixes', format: 1, created: 'x', songs: [] }).success);
  assert.equal(songsBundleName(new Date(2026, 0, 5)), 'kara2-songs-2026-01-05.json');
});

test('parseSeconds reads typed offsets', () => {
  assert.equal(parseSeconds('62'), 62);
  assert.equal(parseSeconds(' -1.5 '), -1.5);
  assert.equal(parseSeconds('+4'), 4);
  assert.equal(parseSeconds('1:02'), 62);
  assert.equal(parseSeconds('1:02.5'), 62.5);
  assert.equal(parseSeconds('-0:30'), -30);
  assert.equal(parseSeconds('.5'), 0.5);
  assert.equal(parseSeconds('0,7'), 0.7);
  assert.equal(parseSeconds('125.04'), 125);
  for (const bad of ['', 'abc', '1:75', '1:2:3', '--1', '5s']) assert.equal(parseSeconds(bad), null, bad);
});
