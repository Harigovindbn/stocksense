// Records SHA-256 hashes of the forecasting engine and the dev data, so anyone
// can check the engine was not changed after the held-out set was created.
//   node scripts/freeze.mjs  -> eval/FROZEN.json
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const files = [
  ...readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js')).sort().map((f) => 'src/' + f),
  'scripts/eval_lib.mjs',
  'data/sample_sales.csv',
  'data/sample_products.csv',
];
export function hashes() {
  return Object.fromEntries(files.map((f) => [f, createHash('sha256').update(readFileSync(new URL(f, root))).digest('hex')]));
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const out = { frozenAt: new Date().toISOString(), note: 'Engine and dev data frozen before the held-out set was written. tests/frozen.test.mjs checks these hashes.', sha256: hashes() };
  writeFileSync(new URL('eval/FROZEN.json', root), JSON.stringify(out, null, 2) + '\n');
  console.log(out);
}
