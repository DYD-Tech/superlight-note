import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { reconcile } from '../../src/note-sync/reconcile.ts';
import { advance, plan, round } from '../../src/note-sync/policy.ts';
function read(name) {
  return readFileSync(new URL('./' + name + '.json', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
}
const pinned = {
  'decision-table': 'e229e4786b8599994ef944f88bae2ce0a54168d3669787fe433f8ed95d20ae1f',
  invariants: 'dba2a0df83da39b0cfc0d7cee10e73ec02c21c9195347d13becad55286147d8a',
  'rename-pairing': '3094320d7b6be5ff544338d2ca33f105f4b9b742416fbf4d793f6bbea10e1320',
  safety: 'da89e8e895ff5eb6a17615e322aeb30783b51d1f4e35a744acd26d4873129999',
};
let total = 0;
for (const [name, sha] of Object.entries(pinned)) {
  const raw = read(name);
  assert.equal(createHash('sha256').update(raw).digest('hex'), sha);
  for (const c of JSON.parse(raw).cases) {
    assert.deepEqual(reconcile(c), c.expect_actions ?? [], c.name);
    total++;
  }
}
assert.equal(total, 55);
const suite = JSON.parse(read('note-policy'));
assert.deepEqual([suite.version, suite.decisions.length, suite.steps.length], [1, 30, 29]);
for (const d of suite.decisions) {
  const hash = (s) => (d.markdown && s !== null ? createHash('sha256').update(s).digest('hex') : s);
  assert.equal(plan(d.op, hash(d.base), hash(d.local), hash(d.remote), d.complete), d.expected, d.name);
}
const key = { binding: 'vault', operation: 'op', edit: 2 };
for (const s of suite.steps) {
  const eventKey = s.stale ? { ...key, [s.stale]: s.stale === 'edit' ? 1 : 'old' } : key;
  const task = { key, state: s.state, plan: s.plan, expected: 'H' };
  assert.equal(advance(task, eventKey, s.event, s.observed).state, s.expected, JSON.stringify(s));
}
console.log('PASS 55 shared rounds, 30 safety decisions, 29 task transitions');

const cases = JSON.parse(read('decision-table')).cases;
assert.equal(Object.keys(suite.rounds).length, 22);
for (const [name, choice] of Object.entries(suite.rounds)) {
  const c = cases.find((item) => item.name === name);
  const paths = new Set([
    ...(c.baseline ?? []).map((b) => b.path),
    ...Object.keys(c.local),
    ...Object.keys(c.remote),
  ]);
  for (const complete of [true, false]) {
    const result = round(c, complete);
    assert.deepEqual(new Set(result.keys()), paths, name);
    assert.deepEqual(new Set(result.values()), new Set([complete ? choice : 'incomplete']), name);
  }
}
console.log('PASS 22 complete and 22 truncated policy rounds');
