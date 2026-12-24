import assert from 'node:assert/strict';
import test from 'node:test';
import { fillTemplate, summarize } from '../src/lib/calc.ts';
import { DEFAULT_RULES, dailyWork, holdReason, planToday } from '../src/lib/collector.ts';
import { backTest, forecast, metrics, signalsOf } from '../src/lib/insights.ts';
import { pendingBank, planBank, suggest } from '../src/lib/bank.ts';
import { hintsToday, readReply } from '../src/lib/agents.ts';
import { checkData } from '../src/lib/quality.ts';
import { customer, dateDaysAgo as ago, debt, emptyDb, payment } from './fixtures.js';

const promise = (id, cid, amount, made, due, x = {}) => ({ id, customer_id: cid, amount, due_date: ago(due), source: 'phone', created_at: `${ago(made)}T09:00:00Z`, ...x });
const dispute = (id, cid, x = {}) => ({ id, customer_id: cid, reason: 'amount', status: 'open', opened_at: `${ago(3)}T09:00:00Z`, ...x });
function base(x = {}) {
  const db = emptyDb();
  db.customers.push(customer('a', { name: 'כלי זהב', account_key: '10055', phone: '0500000000', ...x }));
  db.debts.push(debt('d1', 'a', ago(90), 1000, { ref: '70001' }), debt('d2', 'a', ago(60), 400, { ref: '70002' }));
  return db;
}
const states = db => Object.fromEntries(summarize(db)[0].promises.map(v => [v.p.id, v.state]));
const plan = (db, r = DEFAULT_RULES) => planToday(db, summarize(db), r, pendingBank(db));

test('promise state comes only from payments that were recorded', () => {
  const db = base({ handling_status: 'הובטח תשלום' });
  db.promises.push(promise('p', 'a', 500, 5, 1));
  assert.equal(states(db).p, 'broken');
  db.payments.push(payment('x', 'a', ago(6), 500));
  assert.equal(states(db).p, 'broken', 'a payment before the promise does not count');
  db.payments.push(payment('y', 'a', ago(3), 200));
  assert.equal(states(db).p, 'partial');
  db.payments.push(payment('z', 'a', ago(2), 300));
  assert.equal(states(db).p, 'kept');
  db.promises[0].due_date = ago(4);
  assert.equal(states(db).p, 'late');
});

test('one payment never fulfils two promises, and a payment recorded before the promise is ignored', () => {
  const db = base();
  db.promises.push(promise('p1', 'a', 300, 8, 4), promise('p2', 'a', 300, 8, 2));
  db.payments.push(payment('x', 'a', ago(5), 300));
  assert.deepEqual(states(db), { p1: 'kept', p2: 'broken' });
  const same = base();
  same.promises.push(promise('p', 'a', 300, 1, 0));
  same.payments.push(payment('x', 'a', ago(1), 300, { created_at: `${ago(1)}T07:00:00Z` }));
  assert.equal(states(same).p, 'today');
});

test('a new promise replaces a missed one, and the next payment belongs to it', () => {
  const db = base();
  db.promises.push(promise('old', 'a', 500, 20, 15), promise('new', 'a', 500, 10, 2));
  db.payments.push(payment('x', 'a', ago(3), 500));
  assert.deepEqual(states(db), { old: 'broken', new: 'kept' });
  assert.equal(plan(db)[0]?.broken ?? false, false);
});

test('an open promise holds reminders; a missed one brings the customer back at once', () => {
  const db = base({ handling_status: 'הובטח תשלום', last_contact_at: `${ago(3)}T09:00:00Z`, follow_up_date: ago(-2) });
  db.promises.push(promise('p', 'a', 500, 3, -2));
  assert.equal(plan(db).length, 0);
  assert.match(holdReason(summarize(db)[0], DEFAULT_RULES), /הבטיח לשלם ₪500/);
  db.promises[0].due_date = ago(1); db.customers[0].follow_up_date = ago(1);
  const [task] = plan(db);
  assert.equal(task.broken, true);
  assert.match(task.reasons[0], /₪500/);
});

test('a missed instalment is not hidden by a later one that is still open', () => {
  const db = base();
  db.promises.push(promise('p1', 'a', 300, 8, 2), promise('p2', 'a', 300, 8, -20));
  assert.equal(plan(db)[0].broken, true);
});

test('a disputed invoice leaves the reminder, and returns by itself when the dispute is closed', () => {
  const db = base();
  db.disputes.push(dispute('q', 'a', { debt_id: 'd1' }));
  let s = summarize(db)[0];
  assert.equal(s.balance, 1400, 'the balance itself never changes');
  assert.equal(s.billableTotal, 400);
  const text = fillTemplate('{יתרה}\n{פירוט}', s, '', '');
  assert.ok(text.includes('₪400') && text.includes('70002') && !text.includes('70001'));
  db.disputes[0].status = 'resolved';
  s = summarize(db)[0];
  assert.equal(s.billableTotal, 1400);
  db.disputes[0] = dispute('q', 'a');
  assert.equal(plan(db).length, 0, 'a dispute without an invoice freezes the account');
});

test('money already received at the bank pauses reminders until the ledger import', () => {
  const db = base();
  db.bank_tx.push({ id: 't', tx_date: ago(2), amount: 1400, fingerprint: 'f', status: 'new' });
  db.bank_matches.push({ id: 'm', bank_tx_id: 't', customer_id: 'a', amount: 1400, confidence: 'high', status: 'approved', decided_at: ago(1) });
  assert.equal(plan(db).length, 0);
  assert.equal(summarize(db)[0].balance, 1400);
  db.payments.push(payment('x', 'a', ago(2), 1400));
  assert.equal(pendingBank(db).size, 0);
});

test('lateness counts from the due date when there is one', () => {
  const db = base();
  db.debts = [debt('d', 'a', ago(40), 1000, { due_date: ago(1) })];
  assert.equal(plan(db)[0].late, 1);
  db.debts[0].due_date = ago(-2);
  assert.match(plan(db)[0].reasons.join(' '), /מועד הפירעון בעוד 2 ימים/);
  db.debts[0].due_date = ago(-10);
  assert.equal(plan(db).length, 0);
});

test('a customer track changes the timing for that customer only', () => {
  const db = base({ track: 'calm' });
  db.customers.push(customer('b')); db.debts.push(debt('e', 'b', ago(90), 500));
  const rules = { ...DEFAULT_RULES, tracks: [{ id: 'calm', name: 'רגוע', terms: 120, cooldownDays: 20, preReminderDays: 0, firmAfter: 3, callAfter: 5, escalateDays: 0 }] };
  assert.deepEqual(plan(db, rules).map(x => x.summary.customer.id), ['b']);
});

test('daily work: one row per customer with every reason and a recommended action', () => {
  const db = base();
  db.debts.push(debt('d3', 'a', ago(80), 9000));
  db.disputes.push(dispute('q', 'a', { debt_id: 'd2', due_date: ago(1) }));
  const [w, ...rest] = dailyWork(db, summarize(db), DEFAULT_RULES);
  assert.equal(rest.length, 0);
  assert.deepEqual(w.tags, ['neglected', 'dispute', 'contact']);
  assert.ok(w.action && w.why.length >= 3);
});

test('bank file: credits only, a repeated import adds nothing, two identical transfers both stay', () => {
  const db = base(), map = { date: 0, amount: 1, description: 2 };
  const rows = [['01/12/2026', 100, 'העברה'], ['01/12/2026', 100, 'העברה'], ['02/12/2026', -50, 'עמלה'], ['', 20, 'x']];
  const p = planBank(rows, map, db);
  assert.deepEqual([p.rows.length, p.skipped, p.bad], [2, 1, 1]);
  db.bank_tx.push(...p.rows.map((x, i) => ({ id: `t${i}`, ...x })));
  assert.deepEqual([planBank(rows, map, db).rows.length, planBank(rows, map, db).known], [0, 2]);
});

test('bank matching: identity and amount give high confidence, a tie never picks a winner', () => {
  const db = base();
  const tx = (x) => ({ id: 't', tx_date: ago(1), amount: 1000, fingerprint: 'f', status: 'new', ...x });
  let [m] = suggest(tx({ description: 'העברה 70001' }), db, summarize(db));
  assert.equal(m.confidence, 'high'); assert.deepEqual(m.splits, [{ debt_id: 'd1', ref: '70001', amount: 1000 }]);
  [m] = suggest(tx({ amount: 1400, payer_name: 'כלי זהב בע"מ' }), db, summarize(db));
  assert.equal(m.confidence, 'medium'); assert.equal(m.splits.length, 2);
  [m] = suggest(tx({ description: 'ללא פרטים' }), db, summarize(db));
  assert.equal(m.confidence, 'low');
  db.customers.push(customer('b', { name: 'כלי זהב', account_key: '10056' })); db.debts.push(debt('e', 'b', ago(50), 1000, { ref: '80001' }));
  const both = suggest(tx({ payer_name: 'כלי זהב' }), db, summarize(db));
  assert.deepEqual(both.map(x => x.confidence), ['low', 'low']);
  assert.equal(suggest(tx({ amount: 77, description: 'x' }), db, summarize(db)).length, 0);
});

test('partial and larger transfers are split without inventing an invoice', () => {
  const db = base();
  const t = a => suggest({ id: 't', tx_date: ago(1), amount: a, fingerprint: 'f', status: 'new', payer_name: 'כלי זהב' }, db, summarize(db))[0];
  assert.deepEqual(t(1100).splits.map(x => [x.debt_id, x.amount]), [['d1', 1000], ['d2', 100]]);
  assert.deepEqual(t(1500).splits.at(-1), { debt_id: null, ref: null, amount: 100 });
});

test('forecast: promises and past pace only, capped by the balance, unknown customers listed apart', () => {
  const db = base();
  let f = forecast(db, summarize(db), 30);
  assert.deepEqual([f.total, f.unknown, f.unknownTotal], [0, 1, 1400]);
  db.promises.push(promise('p', 'a', 500, 1, -10));
  f = forecast(db, summarize(db), 30);
  assert.deepEqual([f.promised, f.pace, f.unknown], [500, 0, 0]);
  assert.equal(forecast(db, summarize(db), 7).total, 0);
  db.debts.push(debt('d0', 'a', ago(170), 1800));
  db.payments.push(payment('x', 'a', ago(150), 900), payment('y', 'a', ago(120), 900));
  f = forecast(db, summarize(db), 60);
  assert.deepEqual([f.promised, f.pace], [500, 100]);
});

test('DSO, CEI and the back test stay empty without enough history', () => {
  const db = base(); db.debts = [debt('d', 'a', ago(20), 100)];
  const m = metrics(db, summarize(db), 30);
  assert.deepEqual([m.dso, m.cei, m.avgDays], [null, null, null]);
  assert.equal(backTest(db), null);
  db.debts = [debt('d', 'a', ago(120), 900), debt('e', 'a', ago(50), 900)]; db.payments = [payment('p', 'a', ago(40), 900)];
  const x = metrics(db, summarize(db), 30);
  assert.deepEqual([x.dso, x.cei], [90, 50]);
});

test('reasons replace the score, and data checks point at real gaps', () => {
  const db = base(); db.debts.push(debt('big', 'a', ago(100), 9000));
  const ids = signalsOf(summarize(db)[0], 30, 4).map(x => x.id);
  assert.deepEqual(ids, ['neglected', 'late']);
  db.payments.push(payment('neg', 'a', ago(1), -50));
  assert.ok(checkData(db, summarize(db)).some(x => x.id === 'gap' && x.customers[0] === 'a'));
});

test('agents only suggest, explain why, and do not repeat a decided suggestion', () => {
  const db = base(); db.promises.push(promise('p', 'a', 500, 8, 3));
  const get = () => hintsToday(db, summarize(db), DEFAULT_RULES, new Map(), true);
  const h = get().find(x => x.agent === 'promise');
  assert.ok(h.reason.includes('₪500'));
  db.agent_log.push({ id: 'l', agent: 'promise', customer_id: 'a', suggestion: h.text, decision: 'dismissed', decided_at: new Date().toISOString() });
  assert.equal(get().some(x => x.agent === 'promise'), false);
});

test('reading a customer reply', () => {
  const at = new Date('2026-12-24');
  const r = x => readReply(x, at);
  assert.deepEqual([r('אשלם 2,500 ש"ח ביום ראשון').intent, r('אשלם 2,500 ש"ח ביום ראשון').amount, r('אשלם 2,500 ש"ח ביום ראשון').date], ['promise', 2500, '2026-12-27']);
  assert.equal(r('נעביר ב-3/1').date, '2027-01-03');
  assert.equal(r('שילמתי אתמול').intent, 'paid');
  assert.equal(r('לא שילמתי כי הסחורה פגומה').reason, 'goods');
  assert.equal(r('תשלחו לי חשבונית').intent, 'invoice');
  assert.equal(r('שלום').intent, 'unknown');
});
