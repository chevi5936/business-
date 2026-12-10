import type { Customer, DB, Debt } from './types';

export const DAY = 86400000;
export const today = () => new Date(new Date().toISOString().slice(0, 10));
export const d = (s: string) => new Date(s.slice(0, 10));
export const fmtDate = (s?: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '—');
export const money = (n: number) => '₪' + n.toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export type PayStatus = 'שולם' | 'שולם חלקית' | 'חייב' | 'ללא חובות' | 'זכות';

export interface OpenDebt extends Debt { remaining: number }

export interface Summary {
  customer: Customer;
  totalDebt: number;
  totalPaid: number;
  balance: number;
  status: PayStatus;
  lastPayment?: string;
  lastPaymentAmount?: number;
  openDebts: OpenDebt[];
  oldestOpen?: string;
  habit: string;            // מתי בדרך כלל משלם
  avgDaysToPay?: number;
  lastReminder?: string;
}

/** הקצאת תשלומים לחובות לפי הוותק (FIFO) - כך יודעים אילו חובות עדיין פתוחים ומתי נסגרו */
export function summarize(db: DB): Summary[] {
  const debtsBy = group(db.debts, x => x.customer_id);
  const paysBy = group(db.payments, x => x.customer_id);
  const remBy = group(db.reminders, x => x.customer_id);

  return db.customers.map(c => {
    const debts = (debtsBy.get(c.id) ?? []).slice().sort((a, b) => a.doc_date.localeCompare(b.doc_date));
    const pays = (paysBy.get(c.id) ?? []).slice().sort((a, b) => a.pay_date.localeCompare(b.pay_date));
    const totalDebt = sum(debts.map(x => x.amount));
    const totalPaid = sum(pays.map(x => x.amount));
    const balance = round(totalDebt - totalPaid);

    // FIFO
    const open: OpenDebt[] = debts.map(x => ({ ...x, remaining: x.amount }));
    const closeDays: number[] = [];
    let i = 0;
    for (const p of pays) {
      let left = p.amount;
      while (left > 0.001 && i < open.length) {
        const take = Math.min(left, open[i].remaining);
        open[i].remaining = round(open[i].remaining - take);
        left = round(left - take);
        if (open[i].remaining <= 0.001) {
          closeDays.push(Math.max(0, (d(p.pay_date).getTime() - d(open[i].doc_date).getTime()) / DAY));
          i++;
        }
      }
    }
    const openDebts = open.filter(x => x.remaining > 0.001);

    let status: PayStatus;
    if (!debts.length && !pays.length) status = 'ללא חובות';
    else if (balance < -0.001) status = 'זכות';
    else if (balance <= 0.001) status = 'שולם';
    else if (openDebts.some(x => x.remaining < x.amount - 0.001)) status = 'שולם חלקית';
    else status = 'חייב';

    const last = pays[pays.length - 1];
    const avgDaysToPay = closeDays.length ? Math.round(sum(closeDays) / closeDays.length) : undefined;
    const rems = (remBy.get(c.id) ?? []).map(r => r.sent_at).sort();

    return {
      customer: c, totalDebt, totalPaid, balance, status,
      lastPayment: last?.pay_date, lastPaymentAmount: last?.amount,
      openDebts, oldestOpen: openDebts[0]?.doc_date,
      habit: payingHabit(pays.map(p => p.pay_date), avgDaysToPay),
      avgDaysToPay, lastReminder: rems[rems.length - 1],
    };
  });
}

function payingHabit(dates: string[], avgDays?: number): string {
  if (dates.length < 2) return dates.length ? 'תשלום אחד בלבד' : 'אין היסטוריה';
  const parts: string[] = [];
  const days = dates.map(x => d(x).getDate()).sort((a, b) => a - b);
  const median = days[Math.floor(days.length / 2)];
  const near = days.filter(x => Math.abs(x - median) <= 4).length / days.length;
  if (days.length >= 3 && near >= 0.6) parts.push(`בד"כ סביב ה-${median} לחודש`);
  const gaps: number[] = [];
  for (let k = 1; k < dates.length; k++) gaps.push((d(dates[k]).getTime() - d(dates[k - 1]).getTime()) / DAY);
  const g = Math.round(sum(gaps) / gaps.length);
  parts.push(g <= 10 ? 'משלם כל שבוע בערך' : g <= 20 ? 'משלם כל שבועיים בערך' : g <= 45 ? 'משלם כל חודש בערך' : `משלם כל ~${Math.round(g / 30)} חודשים`);
  if (avgDays !== undefined) parts.push(`סוגר חוב תוך ~${avgDays} ימים`);
  return parts.join(' · ');
}

export interface Period { id: string; label: string; from?: Date; to?: Date }
export function periods(): Period[] {
  const t = today();
  const y = t.getFullYear();
  return [
    { id: 'all', label: 'כל החייבים' },
    { id: 'week', label: 'שבוע אחרון', from: new Date(t.getTime() - 7 * DAY) },
    { id: 'month', label: 'חודש אחרון', from: new Date(t.getTime() - 30 * DAY) },
    { id: '3m', label: '3 חודשים', from: new Date(t.getTime() - 91 * DAY) },
    { id: 'lastyear', label: `שנת ${y - 1}`, from: new Date(`${y - 1}-01-01`), to: new Date(`${y - 1}-12-31`) },
    { id: 'old', label: `חובות מלפני ${y}`, to: new Date(`${y - 1}-12-31`) },
  ];
}

/** סכום החוב הפתוח של הלקוח שנוצר בתקופה */
export function openInPeriod(s: Summary, p: Period): number {
  return round(sum(s.openDebts.filter(x => {
    const dt = d(x.doc_date);
    return (!p.from || dt >= p.from) && (!p.to || dt <= p.to);
  }).map(x => x.remaining)));
}

export function fillTemplate(tpl: string, s: Summary, agentName: string, business: string): string {
  const lines = s.openDebts.map(x => `• ${fmtDate(x.doc_date)}${x.ref ? ` (אסמכתא ${x.ref})` : ''}: ${money(x.remaining)}`).join('\n');
  return tpl
    .replaceAll('{שם}', s.customer.name)
    .replaceAll('{יתרה}', money(s.balance))
    .replaceAll('{פירוט}', lines || '—')
    .replaceAll('{תשלום_אחרון}', s.lastPayment ? `${fmtDate(s.lastPayment)} (${money(s.lastPaymentAmount ?? 0)})` : 'אין')
    .replaceAll('{סוכן}', agentName || '')
    .replaceAll('{עסק}', business || '');
}

export const DEFAULT_WA = `שלום {שם},
מ{עסק}. לפי הרישומים שלנו קיימת יתרה פתוחה על סך {יתרה}.
{פירוט}
נשמח להסדרת התשלום בהקדם. לכל שאלה ניתן לפנות לסוכן {סוכן}.
תודה רבה!`;
export const DEFAULT_EMAIL_SUBJECT = 'תזכורת: יתרה פתוחה בסך {יתרה}';
export const DEFAULT_EMAIL = `שלום {שם},

לפי הרישומים שלנו קיימת יתרה פתוחה על סך {יתרה}, לפי הפירוט הבא:
{פירוט}

תשלום אחרון שהתקבל: {תשלום_אחרון}.
נודה להסדרת התשלום בהקדם. אם התשלום כבר בוצע, נא להתעלם מהודעה זו.

בברכה,
{עסק}`;

export function waLink(phone: string, text: string) {
  let p = phone.replace(/\D/g, '');
  if (p.startsWith('0')) p = '972' + p.slice(1);
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}
export function mailLink(email: string, subject: string, body: string) {
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
export const round = (n: number) => Math.round(n * 100) / 100;
function group<T>(a: T[], k: (x: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of a) { const key = k(x); if (!m.has(key)) m.set(key, []); m.get(key)!.push(x); }
  return m;
}
