import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colourOf, countLines, firstWho, lastWho, nameOf, segmentsOf, simplify, tagged, wordStarts, ALL_COLOUR, PART_COLOURS } from './duet.ts';

test('segments: one singer, everyone, and a split line', () => {
  assert.deepEqual(segmentsOf('Hello there', 1), [{ start: 0, end: 11, who: 1 }]);
  assert.deepEqual(segmentsOf('Hello there', 'all'), [{ start: 0, end: 11, who: 'all' }]);
  assert.deepEqual(segmentsOf('Call and response', [[0, 0], [9, 1]]), [
    { start: 0, end: 9, who: 0 },
    { start: 9, end: 17, who: 1 },
  ]);
  assert.deepEqual(segmentsOf('No parts', undefined), [{ start: 0, end: 8, who: 'all' }]);
});

test('segments survive a stale split', () => {
  // A split past the end of a shorter line is dropped; out-of-order points are ignored.
  assert.deepEqual(segmentsOf('Short', [[0, 0], [40, 1]]), [{ start: 0, end: 5, who: 0 }]);
  assert.deepEqual(segmentsOf('One two three', [[0, 0], [8, 1], [4, 0]]), [
    { start: 0, end: 8, who: 0 },
    { start: 8, end: 13, who: 1 },
  ]);
  // A split that doesn't start at 0 starts with its first singer.
  assert.deepEqual(segmentsOf('One two', [[4, 1]]), [{ start: 0, end: 7, who: 1 }]);
});

test('name tags go where the singer changes', () => {
  const segs = segmentsOf('Call and response', [[0, 0], [9, 1]]);
  assert.deepEqual(tagged(segs, 0), [false, true]);
  assert.deepEqual(tagged(segs, 1), [true, true]);
  assert.deepEqual(tagged(segmentsOf('x', 'all'), 'all'), [false]);
  assert.deepEqual(tagged(segmentsOf('x', 'all'), null), [true]);
});

test('first and last singer of a line', () => {
  assert.equal(firstWho([[0, 1], [5, 0]]), 1);
  assert.equal(lastWho([[0, 1], [5, 0]]), 0);
  assert.equal(lastWho('all'), 'all');
  assert.equal(lastWho(undefined), null);
});

test('word starts and simplifying a split', () => {
  assert.deepEqual(wordStarts('  Call and  response'), [2, 7, 12]);
  assert.equal(simplify([[0, 1], [5, 1]]), 1);
  assert.deepEqual(simplify([[0, 0], [5, 0], [9, 1]]), [[0, 0], [9, 1]]);
  assert.equal(simplify('all'), 'all');
});

test('colours, names and counts', () => {
  assert.equal(colourOf('all'), ALL_COLOUR);
  assert.equal(colourOf(1), PART_COLOURS[1]);
  assert.equal(new Set(PART_COLOURS).size, PART_COLOURS.length);
  assert.equal(nameOf(0, [{ name: 'Bruno' }]), 'Bruno');
  assert.equal(nameOf('all', []), 'All');
  assert.deepEqual(countLines([0, 1, 'all', [[0, 0], [9, 1]], 1], 2), [
    { who: 0, lines: 2 },
    { who: 1, lines: 3 },
    { who: 'all', lines: 1 },
  ]);
});

test('a split line can end with everyone', () => {
  assert.deepEqual(segmentsOf('I sing then we all sing', [[0, 0], [12, 'all']]), [
    { start: 0, end: 12, who: 0 },
    { start: 12, end: 23, who: 'all' },
  ]);
  assert.equal(lastWho([[0, 1], [12, 'all']]), 'all');
});
