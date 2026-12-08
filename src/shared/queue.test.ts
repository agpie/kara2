import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, SavedParty, afterSong, canQueue, makeEntry, moveEntry, removeEntry } from './queue.ts';

const q = ['a--x', 'b--x', 'c--x'].map((id, i) => makeEntry(id, 'host', i, `u${i}`));
const ids = (list: { songId: string }[]) => list.map((e) => e.songId[0]).join('');

test('move an entry up, down, to the ends, and clamp', () => {
  assert.equal(ids(moveEntry(q, 'u2', 0)), 'cab');
  assert.equal(ids(moveEntry(q, 'u0', 1)), 'bac');
  assert.equal(ids(moveEntry(q, 'u0', 99)), 'bca');
  assert.equal(ids(moveEntry(q, 'u1', -5)), 'bac');
  assert.equal(moveEntry(q, 'nope', 0), q);
});

test('remove an entry', () => {
  assert.equal(ids(removeEntry(q, 'u1')), 'ac');
  assert.equal(ids(removeEntry(q, 'nope')), 'abc');
});

test('what happens after a song', () => {
  assert.equal(afterSong('stopped', 3, 10), 'hold');
  assert.equal(afterSong('finished', 0, 10), 'idle');
  assert.equal(afterSong('finished', 2, 0), 'next');
  assert.equal(afterSong('skipped', 2, 10), 'gap');
  assert.equal(afterSong('unplayable', 1, 5), 'gap');
});

test('saved state round-trips and rejects junk', () => {
  const saved = {
    format: 1,
    version: 3,
    queue: q,
    current: { entry: q[0], startedAt: 1, position: 42.5 },
    history: [{ songId: 'z--x', startedAt: 0, endedAt: 1, how: 'finished' }],
    settings: DEFAULT_SETTINGS,
    held: false,
    savedAt: 5,
  };
  assert.ok(SavedParty.safeParse(saved).success);
  assert.deepEqual(SavedParty.parse(saved).fixes, []); // saved before fixes existed
  assert.ok(!SavedParty.safeParse({ ...saved, settings: { gap: 7, volume: 100 } }).success);
  assert.ok(!SavedParty.safeParse({ ...saved, queue: [{ songId: 'Bad Id' }] }).success);
});

test('one copy of a song at a time: not while queued or playing', () => {
  assert.equal(canQueue(q, null, 'a--x'), false);
  assert.equal(canQueue(q, 'z--x', 'z--x'), false);
  assert.equal(canQueue(q, 'z--x', 'y--x'), true);
  assert.equal(canQueue([], null, 'a--x'), true);
});
