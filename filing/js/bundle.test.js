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
  const header = lines.slice(0, 8);
  const body = lines.slice(8).join('\n');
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

test('the bundle carries the rule book and arranges receipts like arrange() does', { skip }, async () => {
  const bundle = await import(bundleUrl.href);
  const filing = bundle.openFiling();
  assert.equal(filing.rule('R-BAL').rule, 'debits equal credits');
  assert.deepEqual(filing.rule('R-BAL'), { id: 'R-BAL', source: 'engine', rule: 'debits equal credits' });
  assert.equal(filing.rule('X-NOPE'), null);
  assert.equal(bundle.RULES.rules.length, 23);
  const receiptCard = {
    type: 'receipt',
    title: 'Receipt #6',
    columns: structuredClone(capture.receipt.columns),
    sections: [{ id: 'lines', label: 'Entry 6 — 2026-04-06', rows: [
      { id: 'line_0', code: '1000', label: 'Cash', debit: 124550, credit: 0 },
      { id: 'line_1', code: '4000', label: 'Sales', debit: 0, credit: 124550 },
    ] }],
  };
  const viaBundle = await filing.arrange(structuredClone(receiptCard), 'month');
  const direct = await arrange(structuredClone(receiptCard), getLayout(Object.values(bundle.OBJECTS), 'receipt', 'month'));
  assert.equal(viaBundle.ok, true);
  assert.ok(viaBundle.cites.includes('F-CARD'));
  assert.equal(viaBundle.digest, direct.digest);
});

test('the bundle is Brain A\'s file: brain lines in the header, no brain b object', { skip }, async () => {
  const text = await readFile(bundleUrl, 'utf8');
  const header = text.split('\n').slice(0, 8);
  const manifest = JSON.parse(await readFile(new URL('../dist/manifest.json', import.meta.url), 'utf8'));
  assert.equal(header[1], '// brain: a (+ shared)');
  assert.equal(header[3], '// brain digest: ' + manifest.brains.a);
  const bundle = await import(bundleUrl.href);
  const brainOf = new Map(bundle.MANIFEST.objects.map((o) => [o.id, o.brain]));
  for (const id of Object.keys(bundle.OBJECTS)) assert.ok(['a', 'shared'].includes(brainOf.get(id)), id);
  assert.deepEqual(bundle.MANIFEST.brains, manifest.brains);
});
