import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_SCALE, planLine } from './fitText.ts';

// Every character 10 px wide at the natural size of 100 px.
const width = (s: string) => s.length * 10;

test('a line that fits stays on one row at its natural size', () => {
  assert.deepEqual(planLine('hello there', width, 500, 100), { text: 'hello there', size: null, rows: [[0, 11]] });
});

test('a long line shrinks, down to the minimum size, on one row', () => {
  const text = 'x'.repeat(60); // 600 px into 500 px of room
  const plan = planLine(text, width, 500, 100);
  assert.equal(plan.rows.length, 1);
  assert.equal(plan.size, Math.floor((100 * 500 * 0.94) / 600));
  assert.ok(plan.size! >= 100 * MIN_SCALE);
});

test('a line too long even at the minimum size wraps at the most even word break', () => {
  const text = 'one two three four five six seven eight nine ten eleven twelve'; // 63 chars, 630 px
  const plan = planLine(text, width, 300, 100); // would need ~45 px: below 60
  assert.equal(plan.rows.length, 2);
  const [a, b] = plan.rows.map(([s, e]) => text.slice(s, e));
  assert.equal(`${a} ${b}`, text);
  assert.ok(Math.abs(a!.length - b!.length) <= 6, `${a} | ${b}`);
  // Each row (~31 chars, 310 px) is still wider than 282 px of room: shrunk a little.
  assert.equal(plan.size, Math.floor((100 * 300 * 0.94) / (Math.max(a!.length, b!.length) * 10)));
});

test('two rows that fit keep the natural size', () => {
  const text = 'aaaa bbbb cccc dddd';
  const plan = planLine(text, width, 110, 100); // 190 px; rows of 90 px fit 103 px
  assert.deepEqual(plan.rows, [[0, 9], [10, 19]]);
  assert.equal(plan.size, null);
});

test('one long word just shrinks', () => {
  const plan = planLine('x'.repeat(100), width, 300, 100);
  assert.equal(plan.rows.length, 1);
  assert.ok(plan.size! < 100 * MIN_SCALE);
});
