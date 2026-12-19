// MEAAT filing layer — browser build (format meaat-filing-browser v1)
// brain: a (+ shared)
// manifest digest: 888d48b9e2311eb6bf368818d51e511113c2f2bc3fc00f3885409abce2624c2b
// brain digest: 1a4ab6ec4ae8013cfadc6e564de55e2ee576c92a402d703deebd5c3fa1b06395
// built: 2026-12-19T18:38:12Z
// body sha256: 22f93dd5c5bb74e786769b92aa4c3df81fbcc540f4c1e413e012485458693760
// Do not edit by hand. Rebuild with: python filing/py/router.py bundle.
// Copy byte-for-byte into the client's vendor/.
// ---- filing/js/filing-sdk.js ----
// MEAAT filing SDK (JavaScript). Plain ES module, zero dependencies; runs in
// Node 20+ and in the browser. It reads filing objects as DATA: it never draws
// a page and never computes money. Objects are defined once, in JSON, under
// filing/objects/; the Python router (filing/py/router.py, band.py) follows
// the very same rules, proven by filing/tests/cases.json.

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

/** Compares two strings by Unicode code point (the order Python's sort uses). */
function byCodePoint(a, b) {
  const x = Array.from(a);
  const y = Array.from(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i += 1) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/** Throws unless the value is a safe integer. */
function requireInt(value, name) {
  if (!Number.isSafeInteger(value)) throw new TypeError(`${name} must be an integer, got ${value}`);
}

/** Canonical JSON: keys sorted, no spaces, integers only (UTF-8 when hashed). */
export function canonicalJson(obj) {
  const walk = (v, where) => {
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'number') {
      if (!Number.isInteger(v)) throw new TypeError(`${where}: ${v} is not an integer`);
      if (Math.abs(v) > MAX_SAFE) throw new TypeError(`${where}: ${v} is outside the safe integer range`);
      return String(v);
    }
    if (Array.isArray(v)) return '[' + v.map((x, i) => walk(x, `${where}[${i}]`)).join(',') + ']';
    if (typeof v === 'object') {
      const keys = Object.keys(v).sort(byCodePoint);
      return '{' + keys.map((k) => JSON.stringify(k) + ':' + walk(v[k], `${where}.${k}`)).join(',') + '}';
    }
    throw new TypeError(`${where}: cannot put ${typeof v} in JSON`);
  };
  return walk(obj, '$');
}

/** sha256 of the UTF-8 bytes of a text, as lower-case hex (Web Crypto). */
export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** sha256 of the object hashes, sorted, joined with a newline. */
export async function manifestDigest(hashes) {
  return sha256Hex([...hashes].sort().join('\n'));
}

/** Checks a compiled manifest (text or object); returns it frozen, or throws. */
export function loadManifest(json) {
  const m = typeof json === 'string' ? JSON.parse(json) : json;
  if (!m || m.format !== 'meaat-filing-manifest') throw new Error('not a meaat-filing-manifest');
  if (m.version !== 1) throw new Error(`manifest version ${m.version} is not 1`);
  if (!Array.isArray(m.objects) || m.objects.length === 0) throw new Error('manifest has no objects');
  const hex = /^[0-9a-f]{64}$/;
  for (const o of m.objects) {
    if (!o || typeof o.id !== 'string' || typeof o.kind !== 'string' || typeof o.file !== 'string' || !hex.test(o.sha256)) {
      throw new Error('manifest object entry is malformed');
    }
  }
  if (!hex.test(m.digest)) throw new Error('manifest digest is malformed');
  return Object.freeze({ ...m, objects: Object.freeze(m.objects.map((o) => Object.freeze({ ...o }))) });
}

/** Returns the layout object for a paper at a scale (data only), or null. */
export function getLayout(objects, paper, scale) {
  const list = Array.isArray(objects) ? objects : Object.values(objects || {});
  const found = list.find((o) => o && Array.isArray(o.sections) && o.paper === paper && o.scale === scale);
  if (!found) return null;
  return {
    ...found,
    sections: [...found.sections]
      .sort((a, b) => a.order - b.order)
      .map((s) => ({ ...s, rows: [...s.rows].sort((a, b) => a.order - b.order) })),
  };
}

/** Median of integers; for an even count, the LOWER middle value (stays integer). */
export function median(values) {
  if (!Array.isArray(values) || values.length === 0) throw new RangeError('median of no values');
  values.forEach((v) => requireInt(v, 'value'));
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.floor((ordered.length - 1) / 2)];
}

/** target + target * plus_margin_bp / 10000, by integer division. */
export function plusLine(target, plusMarginBp) {
  requireInt(target, 'target');
  requireInt(plusMarginBp, 'plus_margin_bp');
  if (target < 0 || plusMarginBp < 0) throw new RangeError('target and plus_margin_bp must not be negative');
  return target + Math.floor((target * plusMarginBp) / 10000);
}

/**
 * Outcome of one period, judged on the MEDIAN (never the mean):
 * median < floor -> SLIP; floor <= median < target -> HOLD;
 * target <= median < plus line -> MARK; median >= plus line -> MARK+.
 */
export function classifyBand(values, band, floorValue) {
  requireInt(floorValue, 'floorValue');
  const m = median(values);
  const plus = plusLine(band.target, band.plus_margin_bp);
  let outcome;
  if (m < floorValue) outcome = 'SLIP';
  else if (m >= plus) outcome = 'MARK+';
  else if (m >= band.target) outcome = 'MARK';
  else outcome = 'HOLD';
  return { median: m, plus_line: plus, outcome };
}

/** Relation word for two bands a = [floor, ceiling], b = [floor, ceiling]. */
export function relate(a, b) {
  for (const pair of [a, b]) {
    if (!Array.isArray(pair) || pair.length !== 2) throw new RangeError('a band is [floor, ceiling]');
    requireInt(pair[0], 'floor');
    requireInt(pair[1], 'ceiling');
    if (pair[0] > pair[1]) throw new RangeError('floor must not be above ceiling');
  }
  const [af, ac] = a;
  const [bf, bc] = b;
  if (ac === bf || bc === af) return 'meets';
  if (ac < bf) return 'below';
  if (af > bc) return 'above';
  if (bf <= af && ac <= bc) return 'inside';
  if (af <= bf && bc <= ac) return 'contains';
  return 'overlap';
}

/** Which part of the system each rule prefix belongs to. */
export const RULE_PREFIXES = Object.freeze({ R: 'engine', C: 'client', F: 'filing' });

/** The list of rules in a rule book ({ rules: [...] }) or a plain array. */
function ruleList(rules) {
  if (Array.isArray(rules)) return rules;
  return rules && Array.isArray(rules.rules) ? rules.rules : [];
}

/** The sentence of a rule, or null if the rule book has no such id. */
export function ruleText(rules, id) {
  const found = ruleList(rules).find((r) => r && r.id === id);
  return found ? found.rule : null;
}

/** A MindScript-style citation line: 'because R-BAL    debits 124550 = credits 124550'. */
export function citeLine(rules, id, detail) {
  return `because ${id.padEnd(9)}${detail || ruleText(rules, id)}`;
}

// ---- filing/js/arrange.js ----
// arrange(card, layout): puts an engine paper into the filing layout's order
// and labels BEFORE the client draws it. Plain ES module, zero dependencies,
// no DOM. The engine's amounts, totals and refs pass through untouched:
// arrange() never adds, rounds, sums or recomputes money. A row or section the
// layout does not list is kept and marked unlisted (rule C-UNKNOWN: never
// guess, never hide); one the layout lists but the card lacks is reported in
// plan.missing and never invented. A layout section with rows_from 'card'
// takes its rows and label from the card, in the card's order. Every plan
// lists, in 'cites', the rule ids (filing/objects/codex/rules.json) it followed.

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

// ---- filing objects (canonical JSON, keyed by manifest id) and manifest ----
export const OBJECTS = {"client-a.balance_sheet.month":{"columns":[{"align":"left","format":"text","key":"label","label":"Account"},{"align":"right","format":"money","key":"amount","label":"Amount"}],"id":"client-a.balance_sheet.month","note":"Labels, section ids and row ids come from the client's engine cards (filing/evidence/client-a-capture.json, tuck-shop fixture). At runtime the rows come from the books' chart of accounts; the rows listed here are the tuck-shop chart's rows in reference order.","paper":"balance_sheet","period_rule":"instant","scale":"month","sections":[{"id":"assets","label":"Assets","order":1,"rows":[{"id":"acct_1000","label":"Cash","order":1},{"id":"acct_1010","label":"Orange Money","order":2},{"id":"acct_1200","label":"Stock","order":3},{"id":"acct_1500","label":"Fridge","order":4}],"showTotal":true},{"id":"liabilities","label":"Liabilities","order":2,"rows":[{"id":"acct_2000","label":"Supplier owed","order":1}],"showTotal":true},{"id":"equity","label":"Equity","order":3,"rows":[{"id":"acct_3000","label":"Capital","order":1},{"id":"accumulated_earnings","label":"Accumulated earnings","order":2}],"showTotal":true}],"title":"Balance Sheet"},"client-a.balance_sheet.year":{"columns":[{"align":"left","format":"text","key":"label","label":"Account"},{"align":"right","format":"money","key":"amount","label":"Amount"}],"id":"client-a.balance_sheet.year","note":"Labels, section ids and row ids come from the client's engine cards (filing/evidence/client-a-capture.json, tuck-shop fixture). At runtime the rows come from the books' chart of accounts; the rows listed here are the tuck-shop chart's rows in reference order. Year scale: same paper, same sections and rows as the month layout; only id and scale differ (period_rule is unchanged: a balance sheet is still as of one day, an income statement still a from/to range).","paper":"balance_sheet","period_rule":"instant","scale":"year","sections":[{"id":"assets","label":"Assets","order":1,"rows":[{"id":"acct_1000","label":"Cash","order":1},{"id":"acct_1010","label":"Orange Money","order":2},{"id":"acct_1200","label":"Stock","order":3},{"id":"acct_1500","label":"Fridge","order":4}],"showTotal":true},{"id":"liabilities","label":"Liabilities","order":2,"rows":[{"id":"acct_2000","label":"Supplier owed","order":1}],"showTotal":true},{"id":"equity","label":"Equity","order":3,"rows":[{"id":"acct_3000","label":"Capital","order":1},{"id":"accumulated_earnings","label":"Accumulated earnings","order":2}],"showTotal":true}],"title":"Balance Sheet"},"client-a.band.candles-tuesday":{"ceiling_pct_bp":9000,"centre":"median","floor_pct_bp":1000,"id":"client-a.band.candles-tuesday","measure":"quantity","note":"The proven example. Candles sold on Tuesdays (weekday 2, 0 = Sunday), measured in QUANTITY (candles, not money: a price change must not move the band). Plus line = 30 + 30 * 500 / 10000 = 31 by integer division. In the simulation this band learned 25-29 candles from Jan-Mar.","outcome_words":{"hold":"HOLD","mark":"MARK","mark_plus":"MARK+","slip":"SLIP"},"plus_margin_bp":500,"spread":"mad","subject":{"item":"candles","weekday":2},"target":30,"zoom":"month"},"client-a.cash_flow.month":{"columns":[{"align":"left","format":"text","key":"label","label":"Line"},{"align":"right","format":"money","key":"amount","label":"Amount"}],"id":"client-a.cash_flow.month","note":"Labels, section ids and row ids come from the client's engine cards (filing/evidence/client-a-capture.json, tuck-shop fixture). At runtime the rows come from the books' chart of accounts; the rows listed here are the tuck-shop chart's rows in reference order.","paper":"cash_flow","period_rule":"range","scale":"month","sections":[{"id":"cf_operating","label":"Operating activities","order":1,"rows":[{"id":"cf_operating_total","label":"Net cash from operating activities","order":1}],"showTotal":true},{"id":"cf_investing","label":"Investing activities","order":2,"rows":[{"id":"cf_investing_total","label":"Net cash from investing activities","order":1}],"showTotal":true},{"id":"cf_financing","label":"Financing activities","order":3,"rows":[{"id":"cf_financing_total","label":"Net cash from financing activities","order":1}],"showTotal":true},{"id":"cf_change","label":"Net change in cash","order":4,"rows":[{"id":"cf_net_change","label":"Net change in cash","order":1}],"showTotal":true},{"id":"cf_opening","label":"Cash at beginning of period","order":5,"rows":[{"id":"cf_opening_cash","label":"Opening cash","order":1}],"showTotal":true},{"id":"cf_closing","label":"Cash at end of period","order":6,"rows":[{"id":"cf_closing_cash","label":"Closing cash","order":1}],"showTotal":true}],"title":"Cash Flow Statement (direct method)"},"client-a.charts":{"charts":[{"id":"balance_over_time","kind":"balance_over_time","series":[{"id":"balance","style":"actual"}],"x":"day","y":"money"},{"id":"date_money","kind":"date_money","series":[{"id":"debit","style":"debit"},{"id":"credit","style":"credit"}],"x":"day","y":"money"},{"id":"date_items","kind":"date_items","series":[{"id":"items","style":"actual"}],"x":"day","y":"count"},{"id":"plan_actual","kind":"plan_actual","series":[{"id":"planned","style":"planned"},{"id":"actual","style":"actual"}],"x":"day","y":"money"}],"id":"client-a.charts","note":"The client's chart views. balance_over_time = src/model/balances.js (balanceSeries, dailySeries); date_money and date_items = src/trace/date.js (dateMoney, dateItems); plan_actual = src/trace/plan.js (planTrail: plans are plans, not entries)."},"client-a.income_statement.month":{"columns":[{"align":"left","format":"text","key":"label","label":"Account"},{"align":"right","format":"money","key":"amount","label":"Amount"}],"id":"client-a.income_statement.month","note":"Labels, section ids and row ids come from the client's engine cards (filing/evidence/client-a-capture.json, tuck-shop fixture). At runtime the rows come from the books' chart of accounts; the rows listed here are the tuck-shop chart's rows in reference order.","paper":"income_statement","period_rule":"range","scale":"month","sections":[{"id":"revenue","label":"Revenue","order":1,"rows":[{"id":"acct_4000","label":"Sales","order":1}],"showTotal":true},{"id":"expenses","label":"Expenses","order":2,"rows":[{"id":"acct_5000","label":"Cost of stock sold","order":1},{"id":"acct_5100","label":"Wages","order":2},{"id":"acct_5200","label":"Rent","order":3}],"showTotal":true},{"id":"net","label":"Net profit","order":3,"rows":[{"id":"net_profit","label":"Net profit","order":1}],"showTotal":true}],"title":"Income Statement"},"client-a.income_statement.year":{"columns":[{"align":"left","format":"text","key":"label","label":"Account"},{"align":"right","format":"money","key":"amount","label":"Amount"}],"id":"client-a.income_statement.year","note":"Labels, section ids and row ids come from the client's engine cards (filing/evidence/client-a-capture.json, tuck-shop fixture). At runtime the rows come from the books' chart of accounts; the rows listed here are the tuck-shop chart's rows in reference order. Year scale: same paper, same sections and rows as the month layout; only id and scale differ (period_rule is unchanged: a balance sheet is still as of one day, an income statement still a from/to range).","paper":"income_statement","period_rule":"range","scale":"year","sections":[{"id":"revenue","label":"Revenue","order":1,"rows":[{"id":"acct_4000","label":"Sales","order":1}],"showTotal":true},{"id":"expenses","label":"Expenses","order":2,"rows":[{"id":"acct_5000","label":"Cost of stock sold","order":1},{"id":"acct_5100","label":"Wages","order":2},{"id":"acct_5200","label":"Rent","order":3}],"showTotal":true},{"id":"net","label":"Net profit","order":3,"rows":[{"id":"net_profit","label":"Net profit","order":1}],"showTotal":true}],"title":"Income Statement"},"client-a.receipt":{"columns":[{"align":"left","format":"text","key":"code","label":"Code"},{"align":"left","format":"text","key":"label","label":"Account"},{"align":"right","format":"money","key":"debit","label":"Debit"},{"align":"right","format":"money","key":"credit","label":"Credit"}],"id":"client-a.receipt","note":"Columns from the client's receipt card for entry 6. The engine titles it 'Receipt #<seq>' and builds one section 'lines' per entry, labelled 'Entry <seq> — <date>', with one row per ledger line (line_0, line_1, ...); so rows are empty here and filled from the entry at runtime. Scale is month by convention: a receipt is one entry, its period_rule is 'entry'. Section 'lines' has rows_from 'card': its rows and label come from the card, in the card's order (rule F-CARD).","paper":"receipt","period_rule":"entry","scale":"month","sections":[{"id":"lines","label":"Entry lines","order":1,"rows":[],"rows_from":"card","showTotal":false}],"title":"Receipt"},"client-a.relations":{"id":"client-a.relations","note":"How two bands [floor, ceiling] relate. Checked in this order: meets, below, above, inside, contains, else overlap.","relations":[{"meaning":"One band's ceiling is exactly the other's floor.","word":"meets"},{"meaning":"A ends before B starts (a.ceiling < b.floor).","word":"below"},{"meaning":"A starts after B ends (a.floor > b.ceiling).","word":"above"},{"meaning":"A lies within B (b.floor <= a.floor and a.ceiling <= b.ceiling).","word":"inside"},{"meaning":"B lies within A (a.floor <= b.floor and b.ceiling <= a.ceiling).","word":"contains"},{"meaning":"A and B share part of their range, neither within the other.","word":"overlap"}]},"client-a.trace.lanes":{"id":"client-a.trace.lanes","lanes":["Assets","Liabilities","Equity","Income","Expenses"],"link_kinds":["same_entry","reversal","same_ref"],"node_colour":{"by":"side","sides":["debit","credit"]},"note":"Lanes in the order the engine returns for trails.trace({ seq: 6 }) (24 nodes, 24 links in the capture). Every link the engine returns has kind 'derived'; link_kinds lists its 'basis' values seen in the capture. 'same_account' links appear only with follow: 'account'."},"client-a.trial_balance.month":{"columns":[{"align":"left","format":"text","key":"code","label":"Code"},{"align":"left","format":"text","key":"label","label":"Account"},{"align":"right","format":"money","key":"debit","label":"Debit"},{"align":"right","format":"money","key":"credit","label":"Credit"}],"id":"client-a.trial_balance.month","note":"Labels, section ids and row ids come from the client's engine cards (filing/evidence/client-a-capture.json, tuck-shop fixture). At runtime the rows come from the books' chart of accounts; the rows listed here are the tuck-shop chart's rows in reference order.","paper":"trial_balance","period_rule":"range","scale":"month","sections":[{"id":"accounts","label":"Accounts","order":1,"rows":[{"id":"acct_1000","label":"Cash","order":1},{"id":"acct_1010","label":"Orange Money","order":2},{"id":"acct_1200","label":"Stock","order":3},{"id":"acct_1500","label":"Fridge","order":4},{"id":"acct_2000","label":"Supplier owed","order":5},{"id":"acct_3000","label":"Capital","order":6},{"id":"acct_4000","label":"Sales","order":7},{"id":"acct_5000","label":"Cost of stock sold","order":8},{"id":"acct_5100","label":"Wages","order":9},{"id":"acct_5200","label":"Rent","order":10}],"showTotal":false}],"title":"Trial Balance"},"codex.rules":{"format":"meaat-rules","note":"The R- and C- sentences are copied byte-for-byte from the client repo's fixtures/codex.json (client main 81f348a). They must never be reworded here; the client repo checks they match in its next task.","rules":[{"id":"R-MEMO","rule":"memo required","source":"engine"},{"id":"R-MIN","rule":"at least 2 lines","source":"engine"},{"id":"R-MAX","rule":"at most 32 lines","source":"engine"},{"id":"R-SIDE","rule":"each line has exactly one of debit or credit","source":"engine"},{"id":"R-NEG","rule":"no negative amounts","source":"engine"},{"id":"R-ACC","rule":"every account must exist","source":"engine"},{"id":"R-BAL","rule":"debits equal credits","source":"engine"},{"id":"R-ZERO","rule":"entry must have value","source":"engine"},{"id":"R-REFS","rule":"refs values are text, number or yes/no","source":"engine"},{"id":"R-REV","rule":"mistakes are reversed, never edited; a reversal cannot be reversed; an entry is reversed once","source":"engine"},{"id":"R-CHAIN","rule":"each entry holds the hash of the one before (prevHash); verify fails if anything changes","source":"engine"},{"id":"C-STATE","rule":"a state holds 1 or 3 papers","source":"client"},{"id":"C-UNKNOWN","rule":"anything not identified is labelled unknown, never guessed","source":"client"},{"id":"C-PLAN","rule":"budget amounts are plans, not entries","source":"client"},{"id":"C-MIRROR","rule":"the client never writes money; it only reads a verified bundle","source":"client"},{"id":"C-TWIN","rule":"entries sharing date, item or amount are tagged as twins for review, never merged","source":"client"},{"id":"F-ORDER","rule":"the filing layer alone decides the order and labels of a paper; the client only draws","source":"filing"},{"id":"F-PASS","rule":"amounts, totals and refs pass from the engine card untouched; the filing layer never computes money","source":"filing"},{"id":"F-UNLISTED","rule":"a row or section the layout does not list is shown marked unlisted, never dropped","source":"filing"},{"id":"F-MISSING","rule":"a row or section the layout expects but the card lacks is reported, never invented","source":"filing"},{"id":"F-CARD","rule":"a section with rows from the card takes its rows and label from the card, in the card's order","source":"filing"},{"id":"F-SEAL","rule":"the browser file carries the manifest digest and its body sha256; a copy that does not match is refused","source":"filing"},{"id":"F-LAW","rule":"every object is defined once in JSON; Python and JavaScript must read it identically","source":"filing"}],"version":1}};
export const MANIFEST = {"brains":{"a":"1a4ab6ec4ae8013cfadc6e564de55e2ee576c92a402d703deebd5c3fa1b06395","shared":"1a1092f7cdbcc0a037798effec6a289b2d95b1d375ffbbcfada91e23180174bc"},"digest":"888d48b9e2311eb6bf368818d51e511113c2f2bc3fc00f3885409abce2624c2b","format":"meaat-filing-manifest","objects":[{"brain":"a","file":"objects/client-a/balance_sheet.month.json","id":"client-a.balance_sheet.month","kind":"paper_layout","sha256":"7da10555825bf0c0888594f6f1f83b10dbe9d3ab9aef82b4369a6fda0446e12e"},{"brain":"a","file":"objects/client-a/balance_sheet.year.json","id":"client-a.balance_sheet.year","kind":"paper_layout","sha256":"f152b09cab3b55c0e6723d9c36030a4db19f86917265639576a6cee4e1bb6946"},{"brain":"a","file":"objects/client-a/bands.example.json","id":"client-a.band.candles-tuesday","kind":"band","sha256":"036fa5dd09454283c8840c720103aa41ba5ffdfb67cd66e79aa3cc729d623fd3"},{"brain":"a","file":"objects/client-a/cash_flow.month.json","id":"client-a.cash_flow.month","kind":"paper_layout","sha256":"b89d498fa3f297cca4983a1ce992d7b81a2c832d0f045de57cc96fe23c0ba73d"},{"brain":"a","file":"objects/client-a/charts.json","id":"client-a.charts","kind":"charts","sha256":"7f9f655bcb293319c140bf3410a178c0c84b81a2775fba6219f1f84e7b459623"},{"brain":"a","file":"objects/client-a/income_statement.month.json","id":"client-a.income_statement.month","kind":"paper_layout","sha256":"43ebdfb84e089a8c403129f07d5d683462ce4bd9990368aae606676676d655cc"},{"brain":"a","file":"objects/client-a/income_statement.year.json","id":"client-a.income_statement.year","kind":"paper_layout","sha256":"478de650b6ef426fc7c8215e1847dd2b3bbc240d39d4a77549e0ec9a6630132d"},{"brain":"a","file":"objects/client-a/receipt.json","id":"client-a.receipt","kind":"paper_layout","sha256":"19b92df4aadac6867461a2a9f93690c4c939cf61241c22aa325a9500bdab3cf4"},{"brain":"a","file":"objects/client-a/relations.json","id":"client-a.relations","kind":"relations","sha256":"3ece8db5ed293984b4fd8cc4340ecae2b96d63f5708ae384544c3660ec8a38a3"},{"brain":"a","file":"objects/client-a/trace.lanes.json","id":"client-a.trace.lanes","kind":"trace_lanes","sha256":"5130a6ff588817e20f5faca8109eec059bbdb4625828a6d5ba7626d88384f01e"},{"brain":"a","file":"objects/client-a/trial_balance.month.json","id":"client-a.trial_balance.month","kind":"paper_layout","sha256":"296ea55507c65954b8e43c4e528f7f8bb0b752d77b87b36d21f1a0e663dba539"},{"brain":"shared","file":"objects/codex/rules.json","id":"codex.rules","kind":"rules","sha256":"f112e54146f3ab794d330ae7710e5a0d28dbabf9c53debb4d27c29314476258f"}],"version":1};

/** The shared rule book (R- engine, C- client, F- filing). */
export const RULES = OBJECTS['codex.rules'];

/** The filing layer in one call: objects, manifest, rule(id), layout(paper, scale) and arrange(card, scale). */
export function openFiling() {
  const list = Object.values(OBJECTS);
  const layout = (paper, scale) => getLayout(list, paper, scale);
  return Object.freeze({
    objects: OBJECTS,
    manifest: MANIFEST,
    layout,
    rule(id) {
      const found = RULES.rules.find((r) => r.id === id);
      return found ? { id: found.id, source: found.source, rule: found.rule } : null;
    },
    async arrange(card, scale) {
      const type = card && card.type;
      const found = layout(type, scale);
      if (!found) {
        return { ok: false, errors: ['[C-UNKNOWN] no filing layout for ' + type + ' at scale ' + scale], cites: ['C-UNKNOWN'] };
      }
      return arrange(card, found);
    },
  });
}
