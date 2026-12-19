import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { getLayout, loadManifest } from './filing-sdk.js';

const dir = new URL('../objects/client-a/', import.meta.url);
const objects = await Promise.all(
  (await readdir(dir)).filter((f) => f.endsWith('.json')).map(async (f) => JSON.parse(await readFile(new URL(f, dir), 'utf8'))),
);

test("getLayout('balance_sheet','month') has sections assets, liabilities, equity in order", () => {
  const layout = getLayout(objects, 'balance_sheet', 'month');
  assert.deepEqual(layout.sections.map((s) => s.id), ['assets', 'liabilities', 'equity']);
});

test("getLayout('balance_sheet','year').scale === 'year'", () => {
  assert.equal(getLayout(objects, 'balance_sheet', 'year').scale, 'year');
});

test('unknown paper gives null', () => {
  assert.equal(getLayout(objects, 'no_such_paper', 'month'), null);
});

test('loadManifest reads the compiled manifest', async () => {
  const m = loadManifest(await readFile(new URL('../dist/manifest.json', import.meta.url), 'utf8'));
  assert.equal(m.objects.filter((o) => o.file.startsWith('objects/client-a/')).length, objects.length);
  assert.throws(() => loadManifest({ format: 'other', version: 1 }));
});
