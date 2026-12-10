import { store } from './store';
import { DAY, today } from './calc';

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
}
