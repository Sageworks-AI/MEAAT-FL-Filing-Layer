import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { getLayout } from './filing-sdk.js';
import { arrange } from './arrange.js';

const dir = new URL('../objects/client-a/', import.meta.url);
const objects = await Promise.all(
  (await readdir(dir)).filter((f) => f.endsWith('.json')).map(async (f) => JSON.parse(await readFile(new URL(f, dir), 'utf8'))),
);
const capture = JSON.parse(await readFile(new URL('../evidence/client-a-capture.json', import.meta.url), 'utf8'));
const card = (paper) => structuredClone(capture.cards[paper]);
const PAPERS = ['balance_sheet', 'income_statement', 'cash_flow', 'trial_balance'];

test('every captured month paper is placed with nothing missing or extra', async () => {
  for (const paper of PAPERS) {
    const layout = getLayout(objects, paper, 'month');
    const plan = await arrange(card(paper), layout);
    assert.equal(plan.ok, true, paper);
    assert.deepEqual(plan.missing, [], paper);
    assert.deepEqual(plan.extra, [], paper);
    assert.deepEqual(plan.sections.map((s) => s.id), layout.sections.map((s) => s.id), paper);
    for (const [i, s] of plan.sections.entries()) {
      assert.deepEqual(s.rows.map((r) => r.id), layout.sections[i].rows.map((r) => r.id), `${paper} ${s.id}`);
      assert.equal(s.label, layout.sections[i].label);
    }
    assert.deepEqual(plan.columns, layout.columns);
    assert.equal(plan.layoutId, layout.id);
  }
});

test('balance sheet totals pass through unchanged: 939800 / 32000 / 907800', async () => {
  const plan = await arrange(card('balance_sheet'), getLayout(objects, 'balance_sheet', 'month'));
  assert.deepEqual(plan.sections.map((s) => [s.id, s.total]), [['assets', 939800], ['liabilities', 32000], ['equity', 907800]]);
});

test('an unlisted row is kept, last in its section, marked unlisted', async () => {
  const c = card('balance_sheet');
  c.sections.find((s) => s.id === 'assets').rows.unshift({ id: 'acct_9999', label: 'New account', amount: 100 });
  const plan = await arrange(c, getLayout(objects, 'balance_sheet', 'month'));
  const rows = plan.sections.find((s) => s.id === 'assets').rows;
  const last = rows[rows.length - 1];
  assert.equal(last.id, 'acct_9999');
  assert.equal(last.unlisted, true);
  assert.equal(last.amount, 100);
  assert.equal(last.label, 'New account');
  assert.deepEqual(plan.extra, [{ section: 'assets', row: 'acct_9999' }]);
  assert.deepEqual(plan.missing, []);
});

test('an unlisted section is appended after the layout sections', async () => {
  const c = card('balance_sheet');
  c.sections.unshift({ id: 'memo', label: 'Memo', rows: [{ id: 'x', label: 'X', amount: 5 }], total: 5 });
  const plan = await arrange(c, getLayout(objects, 'balance_sheet', 'month'));
  const last = plan.sections[plan.sections.length - 1];
  assert.equal(last.id, 'memo');
  assert.equal(last.unlisted, true);
  assert.equal(last.total, 5);
  assert.deepEqual(plan.extra, [{ section: 'memo' }]);
});

test('a missing row is reported, not drawn', async () => {
  const c = card('balance_sheet');
  const assets = c.sections.find((s) => s.id === 'assets');
  assets.rows = assets.rows.filter((r) => r.id !== 'acct_1010');
  const plan = await arrange(c, getLayout(objects, 'balance_sheet', 'month'));
  assert.deepEqual(plan.missing, [{ section: 'assets', row: 'acct_1010' }]);
  assert.equal(plan.sections.find((s) => s.id === 'assets').rows.some((r) => r.id === 'acct_1010'), false);
});

test('a card that does not match the layout is refused', async () => {
  const plan = await arrange(card('cash_flow'), getLayout(objects, 'balance_sheet', 'month'));
  assert.equal(plan.ok, false);
  assert.ok(plan.errors[0].startsWith('[C-UNKNOWN]'), plan.errors[0]);
});

test('year scale', async () => {
  const plan = await arrange(card('balance_sheet'), getLayout(objects, 'balance_sheet', 'year'));
  assert.equal(plan.scale, 'year');
});

test('same input twice gives the same digest, and the card is left untouched', async () => {
  const c = card('balance_sheet');
  const before = JSON.stringify(c);
  const layout = getLayout(objects, 'balance_sheet', 'month');
  const a = await arrange(c, layout);
  const b = await arrange(c, layout);
  assert.match(a.digest, /^[0-9a-f]{64}$/);
  assert.equal(a.digest, b.digest);
  assert.equal(JSON.stringify(c), before);
});

// ---- phase 2b: plans cite their laws; receipts take their rows from the card ----
const rules = JSON.parse(await readFile(new URL('../objects/codex/rules.json', import.meta.url), 'utf8'));
const ruleIds = new Set(rules.rules.map((r) => r.id));
const cited = new Set();
const arrangeCiting = async (c, layout) => {
  const plan = await arrange(c, layout);
  for (const id of plan.cites) cited.add(id);
  return plan;
};
const receiptCard = () => ({
  type: 'receipt',
  title: 'Receipt #6',
  columns: structuredClone(capture.receipt.columns),
  sections: [{
    id: 'lines',
    label: 'Entry 6 — 2026-04-06',
    rows: [
      { id: 'line_0', code: '1000', label: 'Cash', debit: 124550, credit: 0 },
      { id: 'line_1', code: '4000', label: 'Sales', debit: 0, credit: 124550 },
    ],
  }],
});

test('cites: a clean balance sheet cites F-ORDER and F-PASS only, totals unchanged', async () => {
  const plan = await arrangeCiting(card('balance_sheet'), getLayout(objects, 'balance_sheet', 'month'));
  assert.deepEqual(plan.cites, ['F-ORDER', 'F-PASS']);
  assert.deepEqual(plan.sections.map((s) => s.total), [939800, 32000, 907800]);
  for (const paper of PAPERS) {
    const p = await arrangeCiting(card(paper), getLayout(objects, paper, 'month'));
    assert.deepEqual([p.missing, p.extra], [[], []], paper);
  }
});

test('cites: unlisted row cites F-UNLISTED and C-UNKNOWN; removed row cites F-MISSING', async () => {
  const layout = getLayout(objects, 'balance_sheet', 'month');
  const added = card('balance_sheet');
  added.sections[0].rows.push({ id: 'acct_9999', label: 'New account', amount: 100 });
  const a = await arrangeCiting(added, layout);
  assert.ok(a.cites.includes('F-UNLISTED') && a.cites.includes('C-UNKNOWN'), a.cites.join());
  const removed = card('balance_sheet');
  removed.sections[0].rows.pop();
  const r = await arrangeCiting(removed, layout);
  assert.ok(r.cites.includes('F-MISSING'), r.cites.join());
  const bad = await arrangeCiting(card('cash_flow'), layout);
  assert.deepEqual(bad.cites, ['C-UNKNOWN']);
});

test('receipt rows come from the card, in the card order, none unlisted', async () => {
  const layout = getLayout(objects, 'receipt', 'month');
  const c = receiptCard();
  const plan = await arrangeCiting(c, layout);
  assert.equal(plan.ok, true);
  const lines = plan.sections[0];
  assert.equal(lines.label, 'Entry 6 — 2026-04-06');
  assert.deepEqual(lines.rows.map((r) => r.id), ['line_0', 'line_1']);
  assert.equal(lines.rows.some((r) => r.unlisted), false);
  assert.deepEqual(lines.rows.map((r) => [r.code, r.label, r.debit, r.credit]), [['1000', 'Cash', 124550, 0], ['4000', 'Sales', 0, 124550]]);
  assert.deepEqual([plan.missing, plan.extra], [[], []]);
  assert.ok(plan.cites.includes('F-CARD'));

  const reversed = receiptCard();
  reversed.sections[0].rows.reverse();
  const back = await arrangeCiting(reversed, layout);
  assert.deepEqual(back.sections[0].rows.map((r) => r.id), ['line_1', 'line_0']);

  const empty = receiptCard();
  empty.sections = [];
  const gone = await arrangeCiting(empty, layout);
  assert.deepEqual(gone.missing, [{ section: 'lines' }]);
});

test('every cited rule exists in rules.json', () => {
  assert.ok(cited.size >= 6);
  for (const id of cited) assert.ok(ruleIds.has(id), id);
});
