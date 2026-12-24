import assert from 'node:assert/strict';
import test from 'node:test';
import { summarize } from '../src/lib/calc.ts';
import { customer, debt, emptyDb, payment } from './fixtures.js';

test('summarize allocates payments FIFO, regardless of input order', () => {
  const db = emptyDb();
  db.customers.push(customer('c1'));
  db.debts.push(
    debt('new', 'c1', '2026-03-01', 80),
    debt('old', 'c1', '2026-01-01', 100),
  );
  db.payments.push(
    payment('later', 'c1', '2026-03-20', 30),
    payment('earlier', 'c1', '2026-02-01', 50),
  );

  const [summary] = summarize(db);
  assert.equal(summary.totalDebt, 180);
  assert.equal(summary.totalPaid, 80);
  assert.equal(summary.balance, 100);
  assert.equal(summary.status, 'שולם חלקית');
  assert.deepEqual(
    summary.openDebts.map(({ id, remaining }) => ({ id, remaining })),
    [{ id: 'old', remaining: 20 }, { id: 'new', remaining: 80 }],
  );
  assert.equal(summary.oldestOpen, '2026-01-01');
});

test('an exact payment closes the oldest debt and advances to the next debt', () => {
  const db = emptyDb();
  db.customers.push(customer('c1'));
  db.debts.push(debt('first', 'c1', '2026-01-01', 40), debt('second', 'c1', '2026-02-01', 60));
  db.payments.push(payment('p1', 'c1', '2026-03-01', 40));

  const [summary] = summarize(db);
  assert.equal(summary.balance, 60);
  assert.equal(summary.status, 'חייב');
  assert.deepEqual(summary.openDebts.map(x => [x.id, x.remaining]), [['second', 60]]);
  assert.equal(summary.avgDaysToPay, 59);
});

test('overpayment is reported as credit and leaves no open debts', () => {
  const db = emptyDb();
  db.customers.push(customer('c1'));
  db.debts.push(debt('d1', 'c1', '2026-01-01', 25.25));
  db.payments.push(payment('p1', 'c1', '2026-01-02', 30));

  const [summary] = summarize(db);
  assert.equal(summary.balance, -4.75);
  assert.equal(summary.status, 'זכות');
  assert.deepEqual(summary.openDebts, []);
  assert.equal(summary.lastPaymentAmount, 30);
});

test('no transactions and zero-balance transactions have distinct statuses', () => {
  const db = emptyDb();
  db.customers.push(customer('empty'), customer('settled'));
  db.debts.push(debt('d1', 'settled', '2026-01-01', 10));
  db.payments.push(payment('p1', 'settled', '2026-01-02', 10));

  const results = new Map(summarize(db).map(x => [x.customer.id, x]));
  assert.equal(results.get('empty').status, 'ללא חובות');
  assert.equal(results.get('settled').status, 'שולם');
  assert.equal(results.get('settled').balance, 0);
  assert.deepEqual(results.get('settled').openDebts, []);
});
