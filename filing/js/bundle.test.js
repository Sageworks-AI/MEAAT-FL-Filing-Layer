import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { sha256Hex, getLayout } from './filing-sdk.js';
import { arrange } from './arrange.js';

const bundleUrl = new URL('../dist/meaat-filing.browser.mjs', import.meta.url);
const exists = await access(bundleUrl).then(() => true, () => false);
const skip = exists ? false : 'run python filing/py/router.py bundle first';
const capture = JSON.parse(await readFile(new URL('../evidence/client-a-capture.json', import.meta.url), 'utf8'));

test('the browser bundle stands alone and agrees with the SDK', { skip }, async () => {
  const text = await readFile(bundleUrl, 'utf8');
  const lines = text.split('\n');
  assert.ok(lines[0].startsWith('// MEAAT filing layer — browser build'));
  const header = lines.slice(0, 6);
  const body = lines.slice(6).join('\n');
  const stated = header.find((l) => l.startsWith('// body sha256: ')).slice('// body sha256: '.length);
  assert.equal(await sha256Hex(body), stated);
  assert.equal(/\bimport\b/.test(text), false, 'no import');
  assert.equal(text.includes('node:'), false, 'no node:');

  const bundle = await import(bundleUrl.href);
  const filing = bundle.openFiling();
  assert.deepEqual(filing.layout('balance_sheet', 'month').sections.map((s) => s.id), ['assets', 'liabilities', 'equity']);
  const manifest = JSON.parse(await readFile(new URL('../dist/manifest.json', import.meta.url), 'utf8'));
  assert.equal(bundle.MANIFEST.digest, manifest.digest);
  assert.equal(header.find((l) => l.startsWith('// manifest digest: ')), '// manifest digest: ' + manifest.digest);

  const viaBundle = await filing.arrange(structuredClone(capture.cards.balance_sheet), 'month');
  const direct = await arrange(structuredClone(capture.cards.balance_sheet), getLayout(Object.values(bundle.OBJECTS), 'balance_sheet', 'month'));
  assert.equal(viaBundle.ok, true);
  assert.equal(viaBundle.digest, direct.digest);
  const unknown = await filing.arrange({ type: 'no_such_paper', sections: [] }, 'month');
  assert.ok(unknown.errors[0].startsWith('[C-UNKNOWN]'));
});
