// Checks that every number reported in the README can be reproduced from the
// code and data in this repository, and that the engine is the frozen one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateDataset } from '../scripts/eval_lib.mjs';
import { hashes } from '../scripts/freeze.mjs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

test('engine and dev data match the hashes frozen before the held-out set was written', () => {
  const frozen = JSON.parse(read('eval/FROZEN.json')).sha256;
  const now = hashes();
  for (const [file, h] of Object.entries(frozen)) assert.equal(now[file], h, `${file} changed after freezing`);
});

test('dev results reproduce exactly', () => {
  const stored = JSON.parse(read('eval/dev_results.json'));
  const fresh = evaluateDataset(read('data/sample_sales.csv'), read('data/sample_products.csv'));
  assert.deepEqual(JSON.parse(JSON.stringify(fresh)), stored);
});

test('held-out first-run results reproduce exactly', () => {
  const { ranAt, ...stored } = JSON.parse(read('eval/holdout_first_run.json'));
  assert.ok(ranAt);
  const fresh = evaluateDataset(read('data/holdout_sales.csv'), read('data/holdout_products.csv'));
  assert.deepEqual(JSON.parse(JSON.stringify(fresh)), stored);
});

test('headline claims hold: auto beats the naive benchmark on dev and held-out', () => {
  for (const f of ['eval/dev_results.json', 'eval/holdout_first_run.json']) {
    const r = JSON.parse(read(f));
    assert.ok(r.models.auto.wape < r.models.naive.wape, f);
  }
});
