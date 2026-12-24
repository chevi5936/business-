import assert from 'node:assert/strict';
import test from 'node:test';
import { coalesce } from '../src/lib/coalesce.ts';
import { explain } from '../src/lib/errors.ts';
import { parseHash, toHash } from '../src/lib/route.ts';
import { matchCustomer } from '../src/lib/search.ts';
import { customer } from './fixtures.js';

test('a reload requested during a reload starts a second one, and extra requests share it', async () => {
  const gates = [];
  let active = 0, peak = 0;
  const reload = coalesce(async () => {
    peak = Math.max(peak, ++active);
    await new Promise(r => gates.push(r));
    active--;
  });
  const first = reload();
  let settled = false;
  const second = reload().then(() => { settled = true; });
  const third = reload();
  assert.equal(gates.length, 1);
  gates[0]();
  await first;
  await new Promise(r => setImmediate(r));
  assert.equal(gates.length, 2);
  assert.equal(settled, false);
  gates[1]();
  await Promise.all([second, third]);
  assert.equal(gates.length, 2);
  assert.equal(peak, 1);
});

test('the address names the screen and customer card, and ignores sign-in tokens', () => {
  assert.deepEqual(parseHash('#customers/abc-1'), { tab: 'customers', id: 'abc-1' });
  assert.deepEqual(parseHash(''), { tab: 'agent', id: null });
  assert.deepEqual(parseHash('#access_token=a/b&type=recovery'), { tab: 'agent', id: null });
  assert.equal(toHash({ tab: 'debtors', id: null }), '#debtors');
});

test('customer search works by name, key, city and phone with or without dashes', () => {
  const c = customer('1', { name: 'כלי בית', account_key: '30012', city: 'Haifa', contact_phone: '050-123 4567' });
  for (const q of ['', 'כלי', '3001', 'haifa', '0501234', '050-1234']) assert.equal(matchCustomer(c, q), true, q);
  for (const q of ['12 אחר', '999']) assert.equal(matchCustomer(c, q), false, q);
});

test('technical errors become sentences', () => {
  assert.match(explain(new TypeError('Failed to fetch')), /חיבור לשרת/);
  assert.match(explain({ code: '42501', message: 'row-level security' }), /הרשאה/);
  assert.match(explain({ code: '23505', message: 'duplicate key' }), /כבר קיים/);
  assert.equal(explain(new Error('משהו אחר')), 'משהו אחר');
});
