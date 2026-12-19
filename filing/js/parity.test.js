// Runs the shared cases (filing/tests/cases.json) in JavaScript; the Python
// twin is filing/py/test_parity.py. Both must give the same answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canonicalJson, sha256Hex, manifestDigest, classifyBand, relate } from './filing-sdk.js';

const filing = new URL('../', import.meta.url);
const cases = JSON.parse(await readFile(new URL('tests/cases.json', filing), 'utf8'));

test('canonical JSON and sha256 of every object file', async () => {
  assert.ok(cases.objects.length > 0);
  for (const c of cases.objects) {
    const obj = JSON.parse(await readFile(new URL(c.file, filing), 'utf8'));
    const text = canonicalJson(obj);
    assert.equal(text, c.canonical, c.file);
    assert.equal(await sha256Hex(text), c.sha256, c.file);
  }
});

test('classify cases', () => {
  for (const c of cases.classify) {
    const r = classifyBand(c.values, c.band, c.floor);
    assert.equal(r.median, c.median, c.name);
    assert.equal(r.outcome, c.outcome, c.name);
  }
});

test('relate cases', () => {
  for (const c of cases.relate) assert.equal(relate(c.a, c.b), c.relation, JSON.stringify(c));
});

test('per-brain digests recompute from the object files', async () => {
  const manifest = JSON.parse(await readFile(new URL('dist/manifest.json', filing), 'utf8'));
  const byBrain = {};
  for (const o of manifest.objects) {
    const obj = JSON.parse(await readFile(new URL(o.file, filing), 'utf8'));
    (byBrain[o.brain] ||= []).push(await sha256Hex(canonicalJson(obj)));
  }
  const got = {};
  for (const [brain, hashes] of Object.entries(byBrain)) got[brain] = await manifestDigest(hashes);
  assert.deepEqual(got, manifest.brains);
  assert.deepEqual(Object.keys(got).sort(), ['a', 'shared']);
});
