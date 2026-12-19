import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { RULE_PREFIXES, ruleText, citeLine } from './filing-sdk.js';

const rules = JSON.parse(await readFile(new URL('../objects/codex/rules.json', import.meta.url), 'utf8'));

// The R- and C- sentences exactly as the client repo's fixtures/codex.json has them.
const SHARED = [
  ['R-MEMO', 'engine', 'memo required'],
  ['R-MIN', 'engine', 'at least 2 lines'],
  ['R-MAX', 'engine', 'at most 32 lines'],
  ['R-SIDE', 'engine', 'each line has exactly one of debit or credit'],
  ['R-NEG', 'engine', 'no negative amounts'],
  ['R-ACC', 'engine', 'every account must exist'],
  ['R-BAL', 'engine', 'debits equal credits'],
  ['R-ZERO', 'engine', 'entry must have value'],
  ['R-REFS', 'engine', 'refs values are text, number or yes/no'],
  ['R-REV', 'engine', 'mistakes are reversed, never edited; a reversal cannot be reversed; an entry is reversed once'],
  ['R-CHAIN', 'engine', 'each entry holds the hash of the one before (prevHash); verify fails if anything changes'],
  ['C-STATE', 'client', 'a state holds 1 or 3 papers'],
  ['C-UNKNOWN', 'client', 'anything not identified is labelled unknown, never guessed'],
  ['C-PLAN', 'client', 'budget amounts are plans, not entries'],
  ['C-MIRROR', 'client', 'the client never writes money; it only reads a verified bundle'],
  ['C-TWIN', 'client', 'entries sharing date, item or amount are tagged as twins for review, never merged'],
];

test('rule book: 11 R-, 5 C-, 7 F-, unique ids, prefix agrees with source', () => {
  const ids = rules.rules.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  const count = (p) => ids.filter((i) => i.startsWith(p + '-')).length;
  assert.deepEqual([count('R'), count('C'), count('F')], [11, 5, 7]);
  for (const r of rules.rules) assert.equal(r.source, RULE_PREFIXES[r.id[0]], r.id);
});

test('R- and C- sentences are byte-for-byte the shared ones', () => {
  const shared = rules.rules.filter((r) => r.source !== 'filing').map((r) => [r.id, r.source, r.rule]);
  assert.deepEqual(shared, SHARED);
});

test('ruleText and citeLine', () => {
  assert.equal(citeLine(rules, 'R-BAL', 'debits 124550 = credits 124550'), 'because R-BAL    debits 124550 = credits 124550');
  assert.equal(ruleText(rules, 'F-PASS'), 'amounts, totals and refs pass from the engine card untouched; the filing layer never computes money');
  assert.equal(ruleText(rules, 'X-NOPE'), null);
  assert.equal(citeLine(rules, 'R-BAL'), 'because R-BAL    debits equal credits');
});
