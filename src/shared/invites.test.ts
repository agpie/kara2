import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INVITE_TTL_MS, answer, everyoneAnswered, incomingFor, isOpen, makeInvite, outgoingFor } from './invites.ts';
import { votesNeeded } from './protocol.ts';

const names: Record<string, string> = { a: 'Ana', b: 'Ben', c: 'Cat' };
const nameOf = (id: string) => names[id] ?? '?';

test('a request tags other phones, never the asker, once each', () => {
  const invite = makeInvite('i1', 'halo--beyonce', 'a', ['b', 'b', 'a', 'c'], 0);
  assert.deepEqual(invite.to, ['b', 'c']);
});

test('only a tagged phone answers, and only once', () => {
  const invite = makeInvite('i1', 'halo--beyonce', 'a', ['b', 'c'], 0);
  assert.equal(answer(invite, 'a', true), null);
  const yes = answer(invite, 'b', true)!;
  assert.deepEqual(yes.answers, { b: 'yes' });
  assert.equal(answer(yes, 'b', false), null);
  assert.ok(!everyoneAnswered(yes));
  assert.ok(everyoneAnswered(answer(yes, 'c', false)!));
});

test('a request stays open until everyone answers, it expires, or its song leaves the queue', () => {
  const invite = makeInvite('i1', 'halo--beyonce', 'a', ['b', 'c'], 0);
  const queued = (uid: string) => uid === 'q1';
  assert.ok(isOpen(invite, 1000, queued));
  assert.ok(!isOpen(invite, INVITE_TTL_MS + 1, queued));
  const yes = { ...answer(invite, 'b', true)!, uid: 'q1' };
  assert.ok(isOpen(yes, 1000, queued));
  assert.ok(!isOpen({ ...yes, uid: 'gone' }, 1000, queued));
  assert.ok(!isOpen(answer(yes, 'c', true)!, 1000, queued));
});

test('each phone sees what waits for its answer, and how its own requests are going', () => {
  const invite = answer(makeInvite('i1', 'halo--beyonce', 'a', ['b', 'c'], 0), 'b', true)!;
  assert.deepEqual(incomingFor([invite], 'c', nameOf), [{ id: 'i1', songId: 'halo--beyonce', from: 'Ana', with: ['Ben'] }]);
  assert.deepEqual(incomingFor([invite], 'b', nameOf), []); // already answered
  assert.deepEqual(outgoingFor([{ ...invite, uid: 'q1' }], 'a', nameOf), [
    {
      id: 'i1',
      songId: 'halo--beyonce',
      to: [
        { name: 'Ben', answer: 'yes' },
        { name: 'Cat', answer: 'waiting' },
      ],
      queued: true,
    },
  ]);
  assert.deepEqual(outgoingFor([invite], 'b', nameOf), []);
});

test('the intro skips once more than half the phones want it to', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(votesNeeded), [1, 1, 2, 2, 3, 3]);
});
