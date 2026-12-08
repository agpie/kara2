import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock, type ClockReading } from './clock.ts';

function rig() {
  let ms = 0;
  let reading: ClockReading = { time: 0, playing: false, rate: 1 };
  const clock = createClock(() => reading, () => ms);
  return {
    clock,
    at: (t: number) => (ms = t),
    player: (r: Partial<ClockReading>) => (reading = { ...reading, ...r }),
  };
}

test('runs on the timer between readings while playing', () => {
  const { clock, at, player } = rig();
  player({ time: 10, playing: true });
  clock.sample();
  at(500);
  assert.ok(Math.abs(clock.now() - 10.5) < 1e-9);
});

test('stands still while paused', () => {
  const { clock, at, player } = rig();
  player({ time: 10, playing: false });
  clock.sample();
  at(2000);
  assert.equal(clock.now(), 10);
});

test('blends a small disagreement instead of jumping', () => {
  const { clock, at, player } = rig();
  player({ time: 10, playing: true });
  clock.sample();
  at(250);
  player({ time: 10.45 }); // player says 0.2 s ahead of the estimate (10.25)
  clock.sample();
  const t = clock.now();
  assert.ok(t > 10.25 && t < 10.45, `blended, got ${t}`);
});

test('never steps back by a hair while playing', () => {
  const { clock, at, player } = rig();
  player({ time: 10, playing: true });
  clock.sample();
  at(250);
  const before = clock.now(); // 10.25
  player({ time: 9.9 }); // the player is a little behind
  clock.sample();
  assert.ok(clock.now() >= before);
});

test('follows a seek at once', () => {
  const { clock, at, player } = rig();
  player({ time: 10, playing: true });
  clock.sample();
  at(250);
  clock.now();
  player({ time: 60 });
  clock.sample();
  assert.equal(clock.now(), 60);
  player({ time: 5 });
  clock.sample();
  assert.equal(clock.now(), 5);
});
