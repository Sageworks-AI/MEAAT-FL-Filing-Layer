// arrange(card, layout): puts an engine paper into the filing layout's order
// and labels BEFORE the client draws it. Plain ES module, zero dependencies,
// no DOM. The engine's amounts, totals and refs pass through untouched:
// arrange() never adds, rounds, sums or recomputes money. A row or section the
// layout does not list is kept and marked unlisted (rule C-UNKNOWN: never
// guess, never hide); one the layout lists but the card lacks is reported in
// plan.missing and never invented. A layout section with rows_from 'card'
// takes its rows and label from the card, in the card's order. Every plan
// lists, in 'cites', the rule ids (filing/objects/codex/rules.json) it followed.
import { canonicalJson, sha256Hex } from './filing-sdk.js';

/** Deep copy of plain JSON data, so the plan never shares objects with the card. */
function copyData(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/** Builds a C-UNKNOWN failure. */
function refuse(message) {
  return { ok: false, errors: ['[C-UNKNOWN] ' + message], cites: ['C-UNKNOWN'] };
}

/** Copies a card row, putting the label and order (or unlisted) given. */
function placeRow(cardRow, label, order) {
  const row = copyData(cardRow);
  row.label = label;
  if (order === null) row.unlisted = true;
  else row.order = order;
  return row;
}

/**
 * Arranges an engine state card by a paper layout. Returns a Promise of the
 * plan (the digest uses Web Crypto, which is asynchronous):
 * { ok, paper, scale, title, period, columns, sections, missing, extra, layoutId, cites, digest }
 * or { ok: false, errors, cites: ['C-UNKNOWN'] }.
 */
export async function arrange(card, layout) {
  if (!layout || typeof layout !== 'object' || !Array.isArray(layout.sections)) return refuse('no layout given');
  if (!card || typeof card !== 'object' || !Array.isArray(card.sections)) return refuse('card has no sections');
  if (card.type !== layout.paper) {
    return refuse('card ' + card.type + ' does not match layout ' + layout.paper);
  }

  const cardSections = new Map(card.sections.map((s) => [s.id, s]));
  const listedSections = new Set(layout.sections.map((s) => s.id));
  const layoutSections = [...layout.sections].sort((a, b) => a.order - b.order);
  const sections = [];
  const missing = [];
  const extra = [];
  let unlisted = false;
  let fromCard = false;

  for (const ls of layoutSections) {
    const cs = cardSections.get(ls.id);
    if (!cs) {
      missing.push({ section: ls.id });
      continue;
    }
    const cardRows = Array.isArray(cs.rows) ? cs.rows : [];
    if (ls.rows_from === 'card') {
      fromCard = true;
      const section = {
        id: ls.id,
        label: cs.label,
        order: ls.order,
        rows: cardRows.map((cr, i) => placeRow(cr, cr.label, i + 1)),
      };
      if (Object.prototype.hasOwnProperty.call(cs, 'total')) section.total = copyData(cs.total);
      sections.push(section);
      continue;
    }
    const byId = new Map(cardRows.map((r) => [r.id, r]));
    const listedRows = new Set(ls.rows.map((r) => r.id));
    const rows = [];
    for (const lr of [...ls.rows].sort((a, b) => a.order - b.order)) {
      const cr = byId.get(lr.id);
      if (cr) rows.push(placeRow(cr, lr.label, lr.order));
      else missing.push({ section: ls.id, row: lr.id });
    }
    for (const cr of cardRows) {
      if (listedRows.has(cr.id)) continue;
      rows.push(placeRow(cr, cr.label, null));
      extra.push({ section: ls.id, row: cr.id });
      unlisted = true;
    }
    const section = { id: ls.id, label: ls.label, order: ls.order, rows };
    if (Object.prototype.hasOwnProperty.call(cs, 'total')) section.total = copyData(cs.total);
    sections.push(section);
  }

  let nextOrder = layoutSections.reduce((m, s) => Math.max(m, s.order), 0);
  for (const cs of card.sections) {
    if (listedSections.has(cs.id)) continue;
    nextOrder += 1;
    const section = {
      id: cs.id,
      label: cs.label,
      order: nextOrder,
      unlisted: true,
      rows: (Array.isArray(cs.rows) ? cs.rows : []).map((r) => placeRow(r, r.label, null)),
    };
    if (Object.prototype.hasOwnProperty.call(cs, 'total')) section.total = copyData(cs.total);
    sections.push(section);
    extra.push({ section: cs.id });
    unlisted = true;
  }

  const cites = ['F-ORDER', 'F-PASS'];
  if (unlisted) cites.push('F-UNLISTED', 'C-UNKNOWN');
  if (missing.length > 0) cites.push('F-MISSING');
  if (fromCard) cites.push('F-CARD');

  const plan = {
    ok: true,
    paper: layout.paper,
    scale: layout.scale,
    title: layout.title,
    period: card.period === undefined ? null : copyData(card.period),
    columns: layout.columns.map((c) => ({ key: c.key, label: c.label, align: c.align, format: c.format })),
    sections,
    missing,
    extra,
    layoutId: layout.id,
    cites,
  };
  try {
    plan.digest = await sha256Hex(canonicalJson(plan));
  } catch (e) {
    return refuse('card cannot be put in canonical JSON: ' + (e && e.message ? e.message : String(e)));
  }
  return plan;
}
