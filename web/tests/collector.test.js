import assert from 'node:assert/strict';
import test from 'node:test';
import { intlPhone, summarize } from '../src/lib/calc.ts';
import { DEFAULT_RULES, messageFor, planToday, workday } from '../src/lib/collector.ts';
import { customer, dateDaysAgo, debt, emptyDb, payment } from './fixtures.js';

function overdueDb() {
  const db = emptyDb();
  db.customers.push(customer('overdue', { phone: '0500000000', agent_id: 'a1' }));
  db.debts.push(debt('invoice', 'overdue', dateDaysAgo(90), 500, { due_date: dateDaysAgo(75) }));
  return db;
}

function plan(db, rules = DEFAULT_RULES) {
  return planToday(db, summarize(db), rules);
}

test('collection plan includes an eligible overdue balance with a suitable channel', () => {
  const db = overdueDb();
  const [task] = plan(db, { ...DEFAULT_RULES, excluded: [] });

  assert.equal(task.summary.customer.id, 'overdue');
  assert.equal(task.level, 1);
  assert.equal(task.channel, 'whatsapp');
  assert.equal(task.agentId, 'a1');
  assert.ok(task.reasons.some(reason => reason.includes('החוב הפתוח הוותיק ביותר')));
});

test('collection plan filters below-minimum balance and fully paid accounts', () => {
  const db = overdueDb();
  db.customers.push(customer('small'), customer('paid'));
  db.debts.push(debt('small-invoice', 'small', dateDaysAgo(90), 49));
  db.debts.push(debt('paid-invoice', 'paid', dateDaysAgo(90), 100));
  db.payments.push(payment('paid-payment', 'paid', dateDaysAgo(5), 100));

  const tasks = plan(db, { ...DEFAULT_RULES, excluded: [] });
  assert.deepEqual(tasks.map(x => x.summary.customer.id), ['overdue']);
});

test('collection plan respects excluded statuses, snooze, and reminder cooldown', () => {
  const db = overdueDb();
  db.customers.push(
    customer('excluded', { handling_status: 'משפטי' }),
    customer('snoozed', { snooze_until: dateDaysAgo(-2) }),
    customer('recent-reminder'),
  );
  for (const id of ['excluded', 'snoozed', 'recent-reminder']) {
    db.debts.push(debt(`${id}-debt`, id, dateDaysAgo(90), 500, { due_date: dateDaysAgo(75) }));
  }
  db.reminders.push({
    id: 'recent',
    customer_id: 'recent-reminder',
    channel: 'call',
    sent_at: dateDaysAgo(2),
  });

  const tasks = plan(db);
  assert.deepEqual(tasks.map(x => x.summary.customer.id), ['overdue']);
});

test('a due follow-up overrides cooldown; channel falls back to email when phone is absent', () => {
  const db = overdueDb();
  db.customers[0].phone = null;
  db.customers[0].email = 'fixture@example.test';
  db.customers[0].follow_up_date = dateDaysAgo(0);
  db.reminders.push({
    id: 'recent',
    customer_id: 'overdue',
    channel: 'call',
    sent_at: dateDaysAgo(1),
  });

  const [task] = plan(db, { ...DEFAULT_RULES, excluded: [] });
  assert.equal(task.channel, 'email');
  assert.ok(task.reasons[0].includes('נקבע לחזור ללקוח'));
});

test('an agreed future date is respected: no reminder before it, including the promised day itself', () => {
  const db = overdueDb();
  db.customers[0].follow_up_date = dateDaysAgo(-5);
  assert.equal(plan(db).length, 0);

  db.customers[0].handling_status = 'הובטח תשלום';
  db.customers[0].follow_up_date = dateDaysAgo(0);
  assert.equal(plan(db).length, 0);
});

test('a handled follow-up does not return the next day', () => {
  const db = overdueDb();
  db.customers[0].follow_up_date = dateDaysAgo(1);
  assert.equal(plan(db)[0].dueFollow, true);

  db.reminders.push({ id: 'r', customer_id: 'overdue', channel: 'whatsapp', sent_at: dateDaysAgo(1) });
  assert.equal(plan(db).length, 0);
});

test('a call documented on the customer card counts toward the cooldown', () => {
  const db = overdueDb();
  db.customers[0].last_contact_at = `${dateDaysAgo(2)}T09:00:00Z`;
  assert.equal(plan(db).length, 0);
});

test('a promise is broken the day after the agreed date, and not when a payment followed it', () => {
  const db = overdueDb();
  Object.assign(db.customers[0], { handling_status: 'הובטח תשלום', follow_up_date: dateDaysAgo(1), last_contact_at: `${dateDaysAgo(3)}T09:00:00Z` });
  db.activities.push({ id: 'a', customer_id: 'overdue', kind: 'status', new_value: 'הובטח תשלום', created_at: `${dateDaysAgo(3)}T09:00:00Z` });

  const [task] = plan(db);
  assert.equal(task.broken, true);
  assert.equal(task.level, 2);

  db.payments.push(payment('p', 'overdue', dateDaysAgo(2), 100));
  assert.equal(plan(db)[0].broken, false);
});

test('a due follow-up comes before a much larger debt', () => {
  const db = overdueDb();
  db.customers.push(customer('big'));
  db.debts.push(debt('big-debt', 'big', dateDaysAgo(90), 500000));
  db.customers[0].follow_up_date = dateDaysAgo(0);
  assert.deepEqual(plan(db).map(x => x.summary.customer.id), ['overdue', 'big']);
});

test('WhatsApp is suggested only for a mobile number, wherever it is stored', () => {
  const db = overdueDb();
  db.customers[0].phone = '03-1234567';
  assert.equal(plan(db)[0].channel, 'call');
  db.customers[0].contact_phone = '050-0000000';
  assert.equal(plan(db)[0].channel, 'whatsapp');

  for (const p of ['0500000000', '+972-50-0000000', '00972500000000', '9720500000000', '500000000']) assert.equal(intlPhone(p), '972500000000');
});

test('message text stays clean without an agent or business name, and long breakdowns are shortened', () => {
  const db = overdueDb();
  for (let i = 0; i < 14; i++) db.debts.push(debt(`d${i}`, 'overdue', dateDaysAgo(80 - i), 10));
  const [task] = plan(db);
  const { body } = messageFor(task, 'whatsapp', (_k, def = '') => def, '');
  assert.ok(body.includes('לפנות אלינו.'));
  assert.ok(!body.includes('מ. '));
  assert.ok(body.includes('ועוד 5 מסמכים בסך ₪50'));
  assert.ok(body.includes('₪640'));
});

test('default dates skip Friday and Saturday', () => {
  assert.equal(workday(new Date('2026-12-25')), '2026-12-27');
  assert.equal(workday(new Date('2026-12-24')), '2026-12-24');
});

test('a renewed promise counts from the new date, not from the first one', () => {
  const db = overdueDb();
  Object.assign(db.customers[0], { handling_status: 'הובטח תשלום', follow_up_date: dateDaysAgo(1), last_contact_at: `${dateDaysAgo(5)}T09:00:00Z` });
  db.activities.push(
    { id: 'a', customer_id: 'overdue', kind: 'status', new_value: 'הובטח תשלום', created_at: `${dateDaysAgo(30)}T09:00:00Z` },
    { id: 'b', customer_id: 'overdue', kind: 'follow_up', new_value: dateDaysAgo(1), created_at: `${dateDaysAgo(5)}T09:00:00Z` },
  );
  db.payments.push(payment('p', 'overdue', dateDaysAgo(20), 100));
  assert.equal(plan(db)[0].broken, true);
});
