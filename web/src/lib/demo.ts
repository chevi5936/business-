import { store } from './store';
import { DAY, today } from './calc';
import type { Debt, Payment } from './types';

const ago = (days: number) => new Date(today().getTime() - days * DAY).toISOString().slice(0, 10);

export async function seedDemo() {
  const agents = await store.insert('agents', [{ name: 'סוכן א' }, { name: 'סוכן ב' }]);
  const cs = await store.insert('customers', [
    { account_key: '1001', name: 'חנות מתנות לדוגמה', phone: '0500000001', email: 'shop1@example.com', agent_id: agents[0].id, handling_status: 'טרם טופל' },
    { account_key: '1002', name: 'כלי בית לדוגמה', phone: '0500000002', agent_id: agents[0].id, handling_status: 'הובטח תשלום' },
    { account_key: '1003', name: 'אירועים לדוגמה', phone: '0500000003', email: 'events@example.com', agent_id: agents[1].id, handling_status: 'הסוכן מדבר עם הלקוח' },
    { account_key: '1004', name: 'עיצובים לדוגמה', phone: '0500000004', agent_id: agents[1].id, handling_status: 'טרם טופל' },
    { account_key: '1005', name: 'סטוק ישן לדוגמה', agent_id: null, handling_status: 'משפטי' },
    { account_key: '1006', name: 'מתנות ואירוח לדוגמה', phone: '0500000006', agent_id: agents[1].id, handling_status: 'הסוכן מדבר עם הלקוח' },
  ]);
  const [a, b, c, dd, e, f] = cs.map(x => x.id);
  await store.insert('debts', [
    { customer_id: a, doc_date: ago(120), amount: 2400, ref: '5001' },
    { customer_id: a, doc_date: ago(60), amount: 1800, ref: '5022' },
    { customer_id: a, doc_date: ago(4), amount: 950, ref: '5090' },
    { customer_id: b, doc_date: ago(25), amount: 3200, ref: '5060' },
    { customer_id: c, doc_date: ago(80), amount: 5000, ref: '5030' },
    { customer_id: c, doc_date: ago(400), amount: 1200, ref: '4100' },
    { customer_id: dd, doc_date: ago(45), amount: 700, ref: '5040' },
    { customer_id: e, doc_date: ago(700), amount: 4300, ref: '3001' },
    { customer_id: f, doc_date: ago(70), amount: 2600, ref: '5035' },
    { customer_id: dd, doc_date: ago(150), amount: 900, ref: '4900' },
    { customer_id: dd, doc_date: ago(110), amount: 1100, ref: '4950' },
    { customer_id: dd, doc_date: ago(75), amount: 800, ref: '5010' },
    { customer_id: dd, doc_date: ago(12), amount: 1500, ref: '5085' },
  ]);
  await store.insert('payments', [
    { customer_id: a, pay_date: ago(95), amount: 2400, method: "צ'ק" },
    { customer_id: a, pay_date: ago(35), amount: 1000, method: 'העברה בנקאית' },
    { customer_id: b, pay_date: ago(10), amount: 1200, method: 'מזומן' },
    { customer_id: c, pay_date: ago(50), amount: 1200, method: "צ'ק" },
    { customer_id: dd, pay_date: ago(15), amount: 700, method: 'אשראי' },
    { customer_id: dd, pay_date: ago(130), amount: 900, method: 'העברה בנקאית' },
    { customer_id: dd, pay_date: ago(98), amount: 1100, method: 'העברה בנקאית' },
    { customer_id: dd, pay_date: ago(62), amount: 800, method: 'העברה בנקאית' },
  ]);
  await store.insert('reminders', [
    { customer_id: b, channel: 'call', level: 2, body: 'שיחה: הבטיח לשלם עד יום חמישי', sent_at: new Date(Date.now() - 8 * 86400000).toISOString() },
    { customer_id: a, channel: 'whatsapp', level: 1, sent_at: new Date(Date.now() - 20 * 86400000).toISOString() },
    { customer_id: c, channel: 'whatsapp', level: 1, sent_at: new Date(Date.now() - 12 * 86400000).toISOString() },
    { customer_id: f, channel: 'whatsapp', level: 1, sent_at: new Date(Date.now() - 25 * 86400000).toISOString() },
    { customer_id: f, channel: 'whatsapp', level: 2, sent_at: new Date(Date.now() - 10 * 86400000).toISOString() },
  ]);
  await seedMore(agents.map(x => x.id));
  await seedCare();
}

/** הבטחות, בירורים ותנועות בנק בדויים, כדי שכל המסכים החדשים יוצגו עם תוכן */
async function seedCare() {
  const { customers, debts, payments } = await store.load();
  const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
  const owing = customers.map(c => ({ c, open: summarizeOne(debts.filter(x => x.customer_id === c.id), payments.filter(x => x.customer_id === c.id)) })).filter(x => x.open.length);
  const p = (i: number, amount: number, made: number, due: number, source = 'phone', note = '') => ({ customer_id: owing[i].c.id, amount: Math.min(amount, owing[i].open.reduce((a, x) => a + x.left, 0)), due_date: ago(due), source, note, taken_by: 'סוכן א', created_at: at(made) });
  const promises = [p(1, 2000, 6, 1, 'phone', 'ביקשו לשלם אחרי קבלת הזמנה חדשה'), p(4, 1500, 5, 0, 'whatsapp'), p(7, 1800, 3, -4, 'email'), p(9, 2500, 2, -12), p(12, 1000, 9, 3)];
  await store.insert('promises', promises);
  for (const x of promises) await store.update('customers', x.customer_id, { handling_status: 'הובטח תשלום', follow_up_date: x.due_date, last_contact_at: x.created_at });
  const q = (i: number, reason: string, description: string, opened: number, due: number | null, whole = false) => ({ customer_id: owing[i].c.id, debt_id: whole ? null : owing[i].open[0].id, debt_ref: whole ? null : owing[i].open[0].ref, reason, description, owner: 'סוכן ב', due_date: due === null ? null : ago(due), status: 'open', opened_by: 'סוכן ב', opened_at: at(opened) });
  await store.insert('disputes', [q(5, 'goods', 'חסרו שני ארגזים באספקה האחרונה', 9, 1), q(8, 'no_invoice', 'ביקשו לקבל שוב את החשבונית', 2, -4), q(14, 'credit', 'ממתינים לזיכוי על החזרה', 16, null, true)]);
  const b = (i: number, amount: number, days: number, payer: string, ref = '') => ({ tx_date: ago(days), amount, description: 'העברה', payer_name: payer, ref, fingerprint: `demo-${i}`, status: 'new' });
  await store.insert('bank_tx', [
    b(1, owing[10].open[0].left, 2, owing[10].c.name.replace(' (דוגמה)', ''), owing[10].open[0].ref), b(2, owing[16].open.reduce((a, x) => a + x.left, 0), 3, owing[16].c.name.replace(' (דוגמה)', '')), b(3, 777, 1, 'לא ידוע'),
  ]);
}
const summarizeOne = (debts: Debt[], pays: Payment[]) => {
  let left = pays.reduce((a, x) => a + x.amount, 0);
  return debts.sort((a, b) => a.doc_date.localeCompare(b.doc_date)).map(x => { const take = Math.min(left, x.amount); left -= take; return { id: x.id, ref: x.ref ?? '', left: x.amount - take }; }).filter(x => x.left > 0.001);
};

/** עוד לקוחות בדויים, כדי שהמסכים ייראו כמו ביום עבודה אמיתי. תמיד אותם נתונים (בלי אקראיות) */
async function seedMore(agentIds: string[]) {
  const kinds = ['כלי בית', 'חד פעמי', 'מתנות', 'אירועים', 'טקסטיל', 'נרות ופמוטים', 'סלסלות', 'אריזות'];
  const cities = ['בני ברק', 'ירושלים', 'אשדוד', 'ביתר עילית'];
  const customers: Record<string, unknown>[] = [], debts: Record<string, unknown>[] = [], payments: Record<string, unknown>[] = [], reminders: Record<string, unknown>[] = [], activities: Record<string, unknown>[] = [];
  const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
  for (let i = 0; i < 32; i++) {
    const id = crypto.randomUUID();
    const promised = i % 8 === 3, follow = i % 11 === 5;
    customers.push({
      id, account_key: String(2001 + i), name: `${kinds[i % 8]} ${cities[Math.floor(i / 8)]} (דוגמה)`, city: cities[Math.floor(i / 8)],
      phone: i % 7 === 6 ? '030000000' : `05000001${String(i).padStart(2, '0')}`, email: i % 3 ? `demo${i}@example.com` : null,
      agent_id: agentIds[i % agentIds.length], handling_status: promised ? 'הובטח תשלום' : 'טרם טופל', follow_up_date: promised ? ago((i % 3) - 1) : follow ? ago(0) : null,
    });
    const base = 600 + ((i * 737) % 41) * 130;
    for (let k = 0; k < 6; k++) {
      const age = 12 + k * 34 + (i % 9);
      debts.push({ id: crypto.randomUUID(), customer_id: id, doc_date: ago(age), amount: base + ((i + k) % 5) * 210, ref: String(6000 + i * 10 + k) });
      // לקוחות שונים מפסיקים לשלם בשלבים שונים
      if (k >= 1 + (i % 4)) payments.push({ id: crypto.randomUUID(), customer_id: id, pay_date: ago(Math.max(1, age - 24 - (i % 5) * 4)), amount: base + ((i + k) % 5) * 210, method: 'העברה בנקאית' });
    }
    if (i % 3 === 0) reminders.push({ id: crypto.randomUUID(), customer_id: id, channel: 'whatsapp', level: 1, sent_at: at(9 + (i % 6)) });
    if (promised) {
      activities.push({ id: crypto.randomUUID(), customer_id: id, kind: 'status', old_value: 'טרם טופל', new_value: 'הובטח תשלום', created_at: at(6) });
      activities.push({ id: crypto.randomUUID(), customer_id: id, kind: 'call', body: 'ביקשו לפצל לשני תשלומים, הראשון השבוע', created_at: at(6) });
    }
  }
  await store.insert('customers', customers);
  await store.insert('debts', debts);
  await store.insert('payments', payments);
  await store.insert('reminders', reminders);
  await store.insert('activities', activities);
}
