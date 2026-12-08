import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Command, isRoomCode, joinLink, makeRoomCode } from './protocol.ts';

test('room codes are 6 easy-to-read characters', () => {
  for (let i = 0; i < 200; i++) assert.ok(isRoomCode(makeRoomCode()));
  assert.ok(!isRoomCode('ABC10O'));
  assert.ok(!isRoomCode('abcdef'));
  assert.equal(makeRoomCode(() => 0), 'AAAAAA');
});

test('join link carries the code and the laptop id', () => {
  assert.equal(joinLink('https://agpie.github.io/kara2/', 'K7F2QX', 'ab/c'), 'https://agpie.github.io/kara2/#/join/K7F2QX/ab%2Fc');
  assert.equal(joinLink('https://x/', 'K7F2QX'), 'https://x/#/join/K7F2QX');
});

test('the laptop accepts only the three guest commands', () => {
  assert.ok(Command.safeParse({ type: 'hello', username: '  Sam  ' }).success);
  assert.deepEqual(Command.parse({ type: 'hello', username: '  Sam   B ' }), { type: 'hello', username: 'Sam B' });
  assert.ok(Command.safeParse({ type: 'queue.add', songId: '24k-magic--bruno-mars' }).success);
  assert.ok(Command.safeParse({ type: 'queue.remove', uid: 'u1' }).success);
  assert.ok(!Command.safeParse({ type: 'queue.clear' }).success);
  assert.ok(!Command.safeParse({ type: 'queue.add', songId: 'Not An Id' }).success);
  assert.ok(!Command.safeParse({ type: 'hello', username: '   ' }).success);
  assert.ok(!Command.safeParse({ type: 'hello', username: 'x'.repeat(30) }).success);
  assert.ok(!Command.safeParse({ type: 'queue.add', songId: 'a--b', extra: 1 }).success);
});
