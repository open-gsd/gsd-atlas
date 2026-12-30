import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createKeptAnswers, KEPT_ANSWERS } from './kept-answers.ts';
import type { KeptAnswers } from './kept-answers.ts';

const put = (kept: KeptAnswers<number>, file: string, text = 1): void => kept.set(`${file} ${String(text)}`, text, { worktree: '/w', file });
const names = (count: number): string[] => Array.from({ length: count }, (_, at) => `f${String(at)}`);

test('every file of a look keeps its answer, however many there are', () => {
  const kept = createKeptAnswers<number>(4);
  kept.expect('/w', names(6), 0);
  for (const file of names(6)) put(kept, file);
  assert.equal(kept.size, 6);
});

test('the answers of files that are gone from the look go first', () => {
  const kept = createKeptAnswers<number>(4);
  for (const file of ['stays', 'gone1', 'gone2', 'gone3']) put(kept, file);
  kept.expect('/w', ['stays', 'other'], 0);
  put(kept, 'other');
  assert.equal(kept.get('stays 1'), 1, 'it was asked for longest ago, and its file is there');
  assert.equal(kept.size, 4);
});

test('the changed files of sessions have room beside the files of a look', () => {
  const kept = createKeptAnswers<number>(2);
  kept.expect('/w', names(3), 2);
  for (const file of names(3)) put(kept, file);
  put(kept, 'f0', 2);
  put(kept, 'f1', 2);
  assert.equal(kept.size, 5);
});

test('the looks of two worktrees have room together', () => {
  const kept = createKeptAnswers<number>(2);
  kept.expect('/w', names(3), 0);
  kept.expect('/other', names(3), 0);
  for (const file of names(3)) put(kept, file);
  for (const file of names(3)) kept.set(`other ${file}`, 1, { worktree: '/other', file });
  assert.equal(kept.size, 6);
});

test('the bound never falls below 8,192 answers', () => {
  const kept = createKeptAnswers<number>();
  kept.expect('/w', ['f0'], 0);
  for (const file of names(KEPT_ANSWERS + 1)) put(kept, file);
  assert.equal(KEPT_ANSWERS, 8_192);
  assert.equal(kept.size, KEPT_ANSWERS);
});
