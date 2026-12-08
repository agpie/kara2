import { test } from 'node:test';
import assert from 'node:assert/strict';
import { charWeights, chorusStart, frameAt, lineAt, sungLength, sweepIndex } from './lyricsEngine.ts';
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

test('the sweep moves by syllables: spaces take no time, long words take longer', () => {
  const text = 'I wonderfully go';
  // "I" = 1 syllable, "wonderfully" = 4, "go" = 1: 6 in all
  assert.equal(sweepIndex(text, 0), 0);
  assert.equal(sweepIndex(text, 1), text.length);
  // after 1/6 of the time, "I" is done and the sweep is at the space
  assert.ok(Math.abs(sweepIndex(text, 1 / 6) - 1) < 1e-9);
  // halfway through the time is inside "wonderfully", not past it
  const half = sweepIndex(text, 0.5);
  assert.ok(half > 2 && half < 13, `got ${half}`);
  // spaces weigh nothing
  assert.equal(charWeights(text)[1], 0);
});

test('a comma holds the sweep for a moment', () => {
  const w = charWeights('Oh, yes');
  assert.ok(w[2]! > 0);
  // "Oh" = 1, the comma = 0.35, "yes" = 1: from 43% to 57% of the time the
  // sweep sits on the comma, which is drawn at no width
  const a = sweepIndex('Oh, yes', 0.45);
  const b = sweepIndex('Oh, yes', 0.55);
  assert.ok(a >= 2 && a < 3 && b >= 2 && b < 3, `${a} ${b}`);
});

test('the sweep never leaves the line', () => {
  for (const p of [-1, 0, 0.3, 0.99, 1, 2]) {
    const i = sweepIndex('Players, put your pinky rings up', p);
    assert.ok(i >= 0 && i <= 32);
  }
  assert.equal(sweepIndex('', 0.5), 0);
});

test('the chorus starts at the run of repeated lines before the hook', () => {
  // Made-up song: verse, chorus (two lines, the second is the hook), verse, chorus, chorus.
  const song: TimedLine[] = [
    [10, 'Verse one line a'], [14, 'Verse one line b'],
    [20, 'This is the chorus start'], [24, 'Sing the hook'],
    [30, 'Verse two line a'], [34, 'Verse two line b'],
    [40, 'This is the chorus start'], [44, 'Sing the hook!'],
    [50, 'This is the chorus start'], [54, 'Sing the hook'],
  ];
  assert.equal(chorusStart(song), 20);
});

test('a hook sung in the first 10% (an intro) is skipped', () => {
  const song: TimedLine[] = [
    [2, 'Oh yeah'], [12, 'Verse'], [20, 'Something else'], [40, 'Oh yeah'], [80, 'More verse'], [100, 'Oh yeah'],
  ];
  assert.equal(chorusStart(song), 40);
});

test('no chorus when nothing repeats', () => {
  assert.equal(chorusStart([[1, 'a b'], [2, 'c d'], [3, 'e f'], [4, 'g h']]), null);
  assert.equal(chorusStart([]), null);
});

test('a short ad-lib repeated more often does not beat the real hook', () => {
  const song: TimedLine[] = [
    [5, 'Intro words here'],
    [20, 'Woo'], [22, 'The real hook line goes here'], [26, 'Woo'],
    [40, 'A verse line'], [44, 'Woo'],
    [60, 'The real hook line goes here'], [64, 'Woo'],
    [80, 'The real hook line goes here'], [84, 'Woo'],
  ];
  // "Woo" is sung 5 times but is one word; the hook (3 x 6 words) wins, and
  // the outro starts on the "Woo" just before it.
  assert.equal(chorusStart(song), 20);
});
