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
