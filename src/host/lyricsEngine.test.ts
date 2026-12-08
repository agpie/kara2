import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameAt, lineAt, sungLength } from './lyricsEngine.ts';
import type { TimedLine } from '../shared/lrc.ts';

// Made-up lines: a 10 s intro, two close lines, a long instrumental, a pause, the end.
const lines: TimedLine[] = [
  [10, 'First line here'], // 0
  [13, 'Second line here'], // 1
  [40, 'After the solo'], // 2  (gap 13+sungLength → 40 is long)
  [43.5, ''], // 3  short pause marker
  [45, 'Last one'], // 4
];

const kind = (t: number) => frameAt(lines, t).kind;

test('lineAt finds the last line started', () => {
  assert.equal(lineAt(lines, 0), -1);
  assert.equal(lineAt(lines, 10), 0);
  assert.equal(lineAt(lines, 12.99), 0);
  assert.equal(lineAt(lines, 44), 3);
  assert.equal(lineAt(lines, 999), 4);
});

test('intro, then a 3-dot countdown when the intro is longer than 5 s', () => {
  assert.equal(kind(0), 'intro');
  assert.equal(kind(6.9), 'intro');
  assert.deepEqual(
    [7, 7.5, 8.2, 9.5].map((t) => frameAt(lines, t).dots),
    [3, 3, 2, 1],
  );
  assert.equal(frameAt(lines, 8).next, 0);
});

test('no countdown for a short intro', () => {
  const short: TimedLine[] = [[4, 'Early start'], [7, 'Next']];
  assert.equal(frameAt(short, 2).kind, 'intro');
  assert.equal(frameAt(short, 3.5).kind, 'intro');
});

test('a line sweeps from its start to the next line start', () => {
  const f = frameAt(lines, 11.5);
  assert.equal(f.kind, 'line');
  assert.equal(f.index, 0);
  assert.equal(f.next, 1);
  assert.ok(Math.abs(f.progress - 0.5) < 1e-9);
});

test('a line before a long gap sweeps for its sung length, then the instrumental marker', () => {
  const end = 13 + sungLength('Second line here');
  assert.equal(kind(end - 0.1), 'line');
  assert.equal(frameAt(lines, end - 0.1).index, 1);
  assert.equal(kind(end + 1), 'instrumental');
  assert.equal(frameAt(lines, 30).next, 2);
  // the last 3 s of the instrumental count down to the next line
  assert.equal(kind(37.5), 'countdown');
  assert.equal(frameAt(lines, 39.5).dots, 1);
});

test('an empty line is a short pause: the line before stays, fully swept', () => {
  const f = frameAt(lines, 44);
  assert.equal(f.kind, 'gap');
  assert.equal(f.index, 2);
  assert.equal(f.progress, 1);
  assert.equal(f.next, 4);
});

test('outro after the last line', () => {
  assert.equal(kind(45.5), 'line');
  assert.equal(kind(45 + sungLength('Last one') + 0.1), 'outro');
});

test('no sung lines at all', () => {
  assert.equal(frameAt([], 10).kind, 'none');
  assert.equal(frameAt([[5, '']], 10).kind, 'none');
});
