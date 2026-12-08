import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FixesBundle, applyChange, bundleFileName, emptyFix, isEmptyFix, makeBundle, videoChoices } from './fixes.ts';

const MAIN = 'AAAAAAAAAAA';
const ALT1 = 'BBBBBBBBBBB';
const ALT2 = 'CCCCCCCCCCC';

test('video order: chosen backup, main, backups, minus the ones that failed', () => {
  assert.deepEqual(videoChoices(MAIN, [ALT1, ALT2]), [MAIN, ALT1, ALT2]);
  const chosen = applyChange(undefined, 's--x', { videoId: ALT2 });
  assert.deepEqual(videoChoices(MAIN, [ALT1, ALT2], chosen), [ALT2, MAIN, ALT1]);
  const failed = applyChange(chosen, 's--x', { unplayable: MAIN });
  assert.deepEqual(videoChoices(MAIN, [ALT1, ALT2], failed), [ALT2, ALT1]);
  const allFailed = [MAIN, ALT1, ALT2].reduce((f, v) => applyChange(f, 's--x', { unplayable: v }), failed);
  assert.deepEqual(videoChoices(MAIN, [ALT1, ALT2], allFailed), []);
});

test('a chosen video that then fails is forgotten as the choice', () => {
  const f = applyChange(applyChange(undefined, 's--x', { videoId: ALT1 }), 's--x', { unplayable: ALT1 });
  assert.equal(f.videoId, null);
  assert.deepEqual(f.unplayable, [ALT1]);
});

test('changes merge; an offset back to the file value empties the fix', () => {
  let f = applyChange(undefined, 's--x', { offset: 0.4 }, 1);
  f = applyChange(f, 's--x', { unplayable: MAIN }, 2);
  f = applyChange(f, 's--x', { unplayable: MAIN }, 3); // no duplicate
  assert.deepEqual([f.offset, f.unplayable, f.updatedAt], [0.4, [MAIN], 3]);
  assert.ok(isEmptyFix(applyChange(applyChange(undefined, 's--x', { offset: 0.2 }), 's--x', { offset: null })));
  assert.ok(isEmptyFix(emptyFix('s--x')));
});

test('bundle drops empty fixes and passes its own schema', () => {
  const bundle = makeBundle([applyChange(undefined, 'a--x', { offset: 0.3 }), emptyFix('b--x')], new Date(2026, 11, 8, 23, 5));
  assert.equal(bundle.fixes.length, 1);
  assert.ok(FixesBundle.safeParse(bundle).success);
  assert.equal(bundleFileName(new Date(2026, 11, 8, 23, 5)), 'kara2-fixes-2026-12-08.json');
});
