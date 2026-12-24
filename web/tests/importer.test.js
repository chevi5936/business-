import assert from 'node:assert/strict';
import test from 'node:test';
import { summarize } from '../src/lib/calc.ts';
import { applyChanges, guessMap, planImport, planSize, planTotals, runImport } from '../src/lib/importer.ts';
import { customer, debt, emptyDb, payment } from './fixtures.js';

const plan = (db, kind, headers, data, contactsMode = false) => planImport({ kind, data, map: guessMap(headers, kind), contactsMode }, db, summarize(db));
const LEDGER = ['מפתח חשבון', 'שם חשבון', 'תאריך', 'אסמכתא', 'פרטים', 'חובה', 'זכות', 'מספר תנועה'];
const apply = (db, p) => { for (const t of ['agents', 'customers', 'debts', 'payments']) db[t].push(...p[t]); return db; };

test('ledger: debit is a debt, credit is a payment, negatives flip, totals are skipped', () => {
  const p = plan(emptyDb(), 'ledger', LEDGER, [
    ['1', 'א', '01/02/2026', 'r1', '', 100, null, '11'],
    ['1', 'א', '02/02/2026', 'r2', '', null, 40, '12'],
    ['1', 'א', '03/02/2026', 'r3', '', -15, null, '13'],
    ['2', 'ב', '04/02/2026', 'r4', '', null, -7, '14'],
    ['2', 'ב', null, '', '', 5, null, '15'],
    ['2', 'סה"כ', '04/02/2026', '', '', 999, null, '16'],
  ]);
  assert.deepEqual(planTotals(p), { debts: 107, payments: 55 });
  assert.equal(p.customers.length, 2);
  assert.equal(p.bad, 1);
  assert.equal(p.debts[0].customer_id, p.customers[0].id);
  assert.equal(p.debts[0].source, 'hash:11');
});

test('importing the same report again adds nothing', () => {
  const rows = [['1', 'א', '01/02/2026', 'r1', '', 100, null, '11'], ['1', 'א', '02/02/2026', 'r2', '', null, 40, '12']];
  const db = apply(emptyDb(), plan(emptyDb(), 'ledger', LEDGER, rows));
  const again = plan(db, 'ledger', LEDGER, rows);
  assert.equal(planSize(again), 0);
  assert.equal(again.known, 2);
});

test('identical rows inside one file count once and are reported', () => {
  const H = ['מפתח חשבון', 'שם לקוח', 'תאריך', 'אסמכתא', 'סכום'];
  const p = plan(emptyDb(), 'debts', H, [['1', 'א', '01/02/2026', 'x', 10], ['1', 'א', '01/02/2026', 'x', 10]]);
  assert.equal(p.debts.length, 1);
  assert.equal(p.repeated, 1);
});

test('balances report adds only the difference', () => {
  const db = { ...emptyDb(), customers: [customer('a', { account_key: '1' }), customer('b', { account_key: '2' })], debts: [debt('d', 'a', '2026-01-01', 100), debt('e', 'b', '2026-01-01', 50)], payments: [payment('p', 'a', '2026-01-02', 30)] };
  const p = plan(db, 'balances', ['מפתח חשבון', 'שם', 'יתרה'], [['1', '', 90], ['2', '', 45]]);
  assert.deepEqual(planTotals(p), { debts: 20, payments: 5 });
});

test('customer file: fills only what it holds, merges a repeated account, creates a missing agent', () => {
  const db = { ...emptyDb(), customers: [customer('a', { account_key: '1', name: 'קיים', phone: '03-1', city: 'לוד' })] };
  const p = plan(db, 'customers', ['מספר חשבון', 'שם', 'טלפון', 'עיר', 'סוכן'], [['1', '', '', 'רמלה', 'דוד'], ['5', 'חדש', '', '', ''], ['5', '', '050', '', ''], ['6', '', '', '', '']]);
  assert.deepEqual(p.updates, [{ id: 'a', patch: { city: 'רמלה', agent_id: p.agents[0].id } }]);
  assert.equal(p.customers.length, 1);
  assert.equal(p.customers[0].phone, '050');
  assert.equal(p.noName, 1);
});

test('an interrupted import says how much was saved', async () => {
  const p = plan(emptyDb(), 'ledger', LEDGER, [['1', 'א', '01/02/2026', 'r1', '', 100, null, '11'], ['1', 'א', '02/02/2026', 'r2', '', null, 40, '12']]);
  const order = [];
  const w = { insert: async t => { if (t === 'payments') throw new TypeError('Failed to fetch'); order.push(t); }, update: async () => {} };
  await assert.rejects(runImport(p, w, () => {}), e => e.done === 2 && e.total === 3);
  assert.deepEqual(order, ['customers', 'debts']);
});

test('a transaction that changed in Hashavshevet is reported, and updated only on request', async () => {
  const row = (amount, key = '1') => [key, 'א', '01/02/2026', 'r1', '', amount, null, '11'];
  const db = apply(emptyDb(), plan(emptyDb(), 'ledger', LEDGER, [row(100)]));
  db.debts[0].id = 'd1';
  const p = plan(db, 'ledger', LEDGER, [row(130)]);
  assert.equal(planSize(p), 0);
  assert.deepEqual([p.changed.length, p.changed[0].before.amount, p.changed[0].after.amount], [1, 100, 130]);
  assert.equal(plan(db, 'ledger', LEDGER, [row(100)]).changed.length, 0);
  const calls = [];
  await applyChanges(p.changed, { update: async (...a) => calls.push(a) });
  assert.deepEqual(calls, [['debts', 'd1', { amount: 130, doc_date: '2026-02-01' }]]);
  const other = plan(db, 'ledger', LEDGER, [row(100, '2')]);
  assert.deepEqual([other.conflicts.length, other.debts.length, other.changed.length], [1, 0, 0]);
});

test('imported rows carry the import id, so one import can be undone', async () => {
  const p = plan(emptyDb(), 'ledger', LEDGER, [['1', 'א', '01/02/2026', 'r1', '', 100, null, '11']]);
  const got = {};
  await runImport(p, { insert: async (t, r) => { got[t] = r; }, update: async () => {} }, () => {}, 'run1');
  assert.equal(got.debts[0].import_id, 'run1');
  assert.equal('import_id' in got.customers[0], false);
});
