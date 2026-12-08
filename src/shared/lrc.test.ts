import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lrcCheck, parseLrc, sameCheck } from './lrc.ts';

// Made-up LRC text, not real lyrics.
const sample = '[ar: Someone]\n[00:12.34] Line one\n[00:15.8]Line two\n[00:20.00]\n[01:02.123][00:30.50] Repeated bit\nnot a lyric line\n';

test('parses times, keeps pauses, splits repeated stamps, drops tags', () => {
  assert.deepEqual(parseLrc(sample), [
    [12.34, 'Line one'],
    [15.8, 'Line two'],
    [20, ''],
    [30.5, 'Repeated bit'],
    [62.12, 'Repeated bit'],
  ]);
});

test('fingerprint ignores line endings but not edits', () => {
  const a = lrcCheck(parseLrc(sample));
  assert.equal(a.lines, 5);
  assert.match(a.hash, /^[0-9a-f]{16}$/);
  assert.ok(sameCheck(a, lrcCheck(parseLrc(sample.replace(/\n/g, '\r\n')))));
  assert.ok(!sameCheck(a, lrcCheck(parseLrc(sample.replace('Line two', 'Line 2')))));
  assert.ok(!sameCheck(a, lrcCheck(parseLrc(sample.replace('00:15.8', '00:15.9')))));
});

test('enhanced LRC word times are dropped from the text', () => {
  assert.deepEqual(parseLrc('[00:05.00] <00:05.00> Hello <00:05.50> there'), [[5, 'Hello there']]);
});
