import type { Customer, DB, Debt, Dispute } from './types';
import { promiseViews, type PromiseView } from './promises';

export const DAY = 86400000;
const ISRAEL = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' });
/** היום לפי שעון ישראל. לפי UTC, בין חצות לשתיים בלילה היה מתקבל עדיין אתמול */
export const today = () => new Date(ISRAEL.format(new Date()));
export const isoDay = (x: Date) => x.toISOString().slice(0, 10);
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
  promisedAt?: string;      // מתי ניתנה ההבטחה האחרונה לתשלום (מיומן הטיפול)
  asked: number;            // כמה פניות נרשמו מאז התשלום האחרון
  closeDays: number[];      // תוך כמה ימים נסגר כל חוב שכבר שולם
  promises: PromiseView[];  // הבטחות שנרשמו, ומצבן לפי התשלומים
  disputes: Dispute[];      // בירורים שעדיין פתוחים
  frozen: boolean;          // בירור פתוח על כל החשבון (בלי חשבונית מסוימת)
  billable: OpenDebt[];     // חשבוניות פתוחות שאין עליהן בירור: רק עליהן מזכירים
  billableTotal: number;
}

/** הקצאת תשלומים לחובות לפי הוותק (FIFO) - כך יודעים אילו חובות עדיין פתוחים ומתי נסגרו */
export function summarize(db: DB): Summary[] {
  const debtsBy = group(db.debts, x => x.customer_id);
  const paysBy = group(db.payments, x => x.customer_id);
  const remBy = group(db.reminders, x => x.customer_id);
  const saidBy = group(db.promises, x => x.customer_id);
  const dispBy = group(db.disputes.filter(x => x.status !== 'resolved'), x => x.customer_id);
  const promiseBy = new Map<string, string>();
  for (const a of db.activities) {
    // הבטחה חוזרת לא משנה סטטוס, רק את התאריך שסוכם
    const promise = (a.kind === 'status' && a.new_value === 'הובטח תשלום') || (a.kind === 'follow_up' && a.new_value);
    if (promise && a.created_at > (promiseBy.get(a.customer_id) ?? '')) promiseBy.set(a.customer_id, a.created_at);
  }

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
    const disputes = dispBy.get(c.id) ?? [];
    const frozen = disputes.some(x => !x.debt_id);
    const blocked = new Set(disputes.map(x => x.debt_id));
    const billable = frozen ? [] : openDebts.filter(x => !blocked.has(x.id));
    // זיכוי או תשלום עודף מקטינים את היתרה, ולכן לעולם לא מבקשים יותר ממנה
    const held = sum(openDebts.map(x => x.remaining)) - sum(billable.map(x => x.remaining));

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
      asked: rems.filter(x => !last || d(x) > d(last.pay_date)).length, closeDays, promises: promiseViews(saidBy.get(c.id) ?? [], pays), disputes, frozen, billable, billableTotal: Math.max(0, round(Math.min(balance - held, balance))),
      avgDaysToPay, lastReminder: rems[rems.length - 1], promisedAt: c.handling_status === 'הובטח תשלום' ? promiseBy.get(c.id) : undefined,
    };
  });
}

function payingHabit(dates: string[], avgDays?: number): string {
  if (dates.length < 2) return dates.length ? 'נקלט תשלום אחד בלבד' : 'אין תשלומים קודמים';
  const parts: string[] = [];
  const days = dates.map(x => d(x).getDate()).sort((a, b) => a - b);
  const median = days[Math.floor(days.length / 2)];
  const near = days.filter(x => Math.abs(x - median) <= 4).length / days.length;
  if (days.length >= 3 && near >= 0.6) parts.push(`בדרך כלל סביב ה-${median} לחודש`);
  const gaps: number[] = [];
  for (let k = 1; k < dates.length; k++) gaps.push((d(dates[k]).getTime() - d(dates[k - 1]).getTime()) / DAY);
  const g = Math.round(sum(gaps) / gaps.length);
  parts.push(g <= 10 ? 'משלם כל שבוע בערך' : g <= 20 ? 'משלם כל שבועיים בערך' : g <= 45 ? 'משלם כל חודש בערך' : `משלם כל ${Math.round(g / 30)} חודשים בערך`);
  if (avgDays !== undefined) parts.push(`סוגר חשבונית תוך ${avgDays} ימים`);
  return parts.join(', ');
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

/** הקשר האחרון עם הלקוח: תזכורת שנשלחה או שיחה שתועדה, המאוחר מביניהם */
export function lastContact(s: Summary): string | undefined {
  return [s.lastReminder, s.customer.last_contact_at].filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b)).pop();
}

const MAX_LINES = 10; // יותר מזה ההודעה ארוכה מדי לוואטסאפ ולקישור

export function fillTemplate(tpl: string, s: Summary, agentName: string, business: string): string {
  // חשבונית שנמצאת בבירור לא מופיעה בהודעה ללקוח, וגם לא בסכום
  const shown = s.billable.slice(0, MAX_LINES);
  const rest = s.billable.slice(MAX_LINES);
  const rows = shown.map(x => `• ${fmtDate(x.doc_date)}${x.ref ? ` (אסמכתא ${x.ref})` : ''}: ${money(x.remaining)}`);
  if (rest.length) rows.push(`• ${rest.length === 1 ? 'ועוד מסמך אחד' : `ועוד ${rest.length} מסמכים`} בסך ${money(round(sum(rest.map(x => x.remaining))))}`);
  const lines = rows.join('\n');
  // לקוח בלי סוכן או מערכת בלי שם עסק: לא להשאיר "לפנות לסוכן ." או "מ." בהודעה
  let text = tpl;
  if (!agentName) text = text.replaceAll('לסוכן {סוכן}', 'אלינו').replaceAll('{סוכן}, ', '');
  if (!business) text = text.replaceAll('מ{עסק}. ', '').replaceAll(', {עסק}', '');
  return text
    .replaceAll('{שם}', s.customer.name)
    .replaceAll('{יתרה}', money(s.billableTotal))
    .replaceAll('{פירוט}', lines || '—')
    .replaceAll('{תשלום_אחרון}', s.lastPayment ? `${fmtDate(s.lastPayment)} (${money(s.lastPaymentAmount ?? 0)})` : 'אין')
    .replaceAll('{סוכן}', agentName || '')
    .replaceAll('{עסק}', business || '')
    .trimEnd();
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

/** מספר בפורמט בינלאומי. מטפל גם ב-+972, ב-00972 ובנייד שאקסל מחק לו את ה-0 */
export function intlPhone(phone: string): string {
  let p = phone.replace(/\D/g, '');
  if (p.startsWith('00')) p = p.slice(2);
  if (p.startsWith('9720')) p = '972' + p.slice(4);
  else if (p.startsWith('0')) p = '972' + p.slice(1);
  else if (/^5\d{8}$/.test(p)) p = '972' + p;
  return p;
}

/** מספר הנייד הראשון של הלקוח: טלפון ראשי, נייד איש הקשר, טלפון נוסף. קו נייח לא נחשב */
export function mobileOf(c: Customer): string | undefined {
  return [c.phone, c.contact_phone, c.phone2]
    .flatMap(x => (x ?? '').split(/[,;/]/))
    .map(x => x.trim())
    .find(x => /^9725\d{8}$/.test(intlPhone(x)));
}

export function waLink(phone: string, text: string) {
  return `https://wa.me/${intlPhone(phone)}?text=${encodeURIComponent(text)}`;
}
export function mailLink(email: string, subject: string, body: string) {
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export interface AgeBucket { label: string; color: string; total: number; n: number }
/** החוב הפתוח לפי ותק המסמך. הצבע מתכהה עם הוותק, אותו צבע בכל המסכים */
export function ageBuckets(debts: OpenDebt[]): AgeBucket[] {
  const t = today().getTime();
  const defs: [string, number][] = [['עד 30 יום', 30], ['31–60 יום', 60], ['61–90 יום', 90], ['91–180 יום', 180], ['מעל 180 יום', Infinity]];
  const out = defs.map(([label], i) => ({ label, color: `var(--age${i})`, total: 0, n: 0 }));
  for (const x of debts) {
    const b = out[defs.findIndex(([, max]) => (t - d(x.doc_date).getTime()) / DAY <= max)];
    b.total += x.remaining; b.n++;
  }
  return out.map(b => ({ ...b, total: round(b.total) }));
}

/** סכום שנגבה בכל אחד מהחודשים האחרונים */
export function collectedByMonth(payments: { pay_date: string; amount: number }[], months = 6): { key: string; label: string; total: number }[] {
  const t = today();
  return Array.from({ length: months }, (_, i) => {
    const m = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - (months - 1 - i), 1));
    const key = m.toISOString().slice(0, 7);
    return { key, label: m.toLocaleDateString('he-IL', { month: 'short', timeZone: 'UTC' }), total: round(sum(payments.filter(p => p.pay_date.startsWith(key)).map(p => p.amount))) };
  });
}

export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
export const round = (n: number) => Math.round(n * 100) / 100;
function group<T>(a: T[], k: (x: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of a) { const key = k(x); if (!m.has(key)) m.set(key, []); m.get(key)!.push(x); }
  return m;
}
