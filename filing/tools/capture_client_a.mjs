// One-off evidence capture for Client A (filing layer, phase 1).
//
// Replays the client's tuck-shop fixture inside the client's vendored MEAAT
// engine and writes the LABELS the client shows (card types, titles, columns,
// section ids/labels, row ids/labels, section totals) to
// filing/evidence/client-a-capture.json. No row amounts are kept.
//
// Usage (Node 20+, run by hand or by filing.yml after cloning the client):
//   node filing/tools/capture_client_a.mjs [clientPath] [outFile]
// clientPath defaults to /tmp/ca. Nothing in filing/ imports the client at
// runtime: this JavaScript tool is the only place that reads it.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientPath = path.resolve(process.argv[2] || '/tmp/ca');
const outFile = path.resolve(process.argv[3] || path.join(here, '..', 'evidence', 'client-a-capture.json'));

const url = (rel) => pathToFileURL(path.join(clientPath, rel)).href;
const engine = await import(url('vendor/meaat-engine.browser.mjs'));
const { replayBooks } = await import(url('src/engine/replay.js'));

const fixtureRel = 'fixtures/tuck-shop-april-2026.bundle.json';
const bundle = JSON.parse(await readFile(path.join(clientPath, fixtureRel), 'utf8'));
const ledger = JSON.parse(bundle.files['ledger.json']);

const replay = await replayBooks(engine, ledger);
if (!replay.ok) {
  console.error('replay failed:', replay.errors.join('; '));
  process.exit(1);
}
const view = replay.view;

const PAPERS = ['balance_sheet', 'income_statement', 'cash_flow', 'trial_balance'];
const QUERY = { asOf: '2026-04-30', from: '2026-04-01', to: '2026-04-30' };

/** Keeps only the labels of a card: no row amounts, section totals only. */
function labelsOf(card, { sections = true } = {}) {
  const out = {
    type: card.type,
    title: card.title,
    columns: card.columns.map((c) => ({ key: c.key, label: c.label, align: c.align, format: c.format })),
  };
  if (sections) {
    out.sections = card.sections.map((s) => {
      const sec = { id: s.id, label: s.label, rows: s.rows.map((r) => ({ id: r.id, label: r.label })) };
      if (Number.isInteger(s.total)) sec.total = s.total;
      return sec;
    });
  }
  return out;
}

const got = await view.cards.get(PAPERS, QUERY);
const cards = {};
for (const c of got.cards) cards[c.type] = labelsOf(c.card);

const receiptGot = await view.cards.get('receipt', { entryId: 6 });
const receipt = labelsOf(receiptGot.cards[0].card, { sections: false });

const t = await view.trails.trace({ seq: 6 });
const nodes = t.traces.reduce((n, x) => n + x.nodes.length, 0);
const links = t.traces.reduce((n, x) => n + x.links.length, 0);
const trace = {
  query: { seq: 6 },
  lanes: t.lanes,
  traces: t.traces.length,
  nodes,
  links,
  sides: [...new Set(t.traces.flatMap((x) => x.nodes.map((n) => n.side)))].sort(),
  link_kinds: [...new Set(t.traces.flatMap((x) => x.links.map((l) => l.kind)))].filter(Boolean).sort(),
  link_bases: [...new Set(t.traces.flatMap((x) => x.links.map((l) => l.basis)))].filter(Boolean).sort(),
};

const capture = {
  format: 'meaat-filing-evidence',
  version: 1,
  source: {
    client: 'Sageworks-AI/MEAAT-CA-MindsEye-Account-Audit-Trail-Client-Access',
    fixture: fixtureRel,
    head: replay.head,
    query: QUERY,
  },
  note: 'Labels only. Row amounts are left out on purpose; section totals are integer thebe.',
  cards,
  receipt,
  trace,
};

// Self-check against the numbers the task fixed in advance.
const bs = cards.balance_sheet.sections;
const problems = [];
const want = [['assets', 939800], ['liabilities', 32000], ['equity', 907800]];
if (bs.map((s) => s.id).join() !== want.map((w) => w[0]).join()) problems.push('balance sheet section ids ' + bs.map((s) => s.id).join());
for (const [id, total] of want) {
  const s = bs.find((x) => x.id === id);
  if (!s || s.total !== total) problems.push(`${id} total ${s && s.total} != ${total}`);
}
if (trace.lanes.join() !== 'Assets,Liabilities,Equity,Income,Expenses') problems.push('lanes ' + trace.lanes.join());
if (nodes !== 24 || links !== 24) problems.push(`trace ${nodes} nodes / ${links} links, want 24 / 24`);

await writeFile(outFile, JSON.stringify(capture, null, 2) + '\n');
console.log('wrote', path.relative(process.cwd(), outFile));
if (problems.length) {
  console.error('CHECK FAILED:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log('check ok: assets 939800 / liabilities 32000 / equity 907800; 5 lanes; 24 nodes, 24 links');
