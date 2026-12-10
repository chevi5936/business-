// "המוח" של המערכת: דירוג סיכון ללקוח, תחזית גבייה, הבטחות שהופרו וסיכום יומי.
// הכל מחושב מהנתונים עצמם, בלי שירות חיצוני ובלי עלות.
import type { DB } from './types';
import { d, DAY, money, round, sum, today, type Summary } from './calc';

export type Grade = 'A' | 'B' | 'C' | 'D';
export const GRADE_LABEL: Record<Grade, string> = { A: 'משלם טוב', B: 'סביר', C: 'בסיכון', D: 'סיכון גבוה' };
export const GRADE_CLS: Record<Grade, string> = { A: 'good', B: 'info', C: 'warn', D: 'bad' };
// סיכוי משוער שהחוב ייגבה בזמן הצפוי, לפי הדירוג
const PROB: Record<Grade, number> = { A: 0.9, B: 0.7, C: 0.4, D: 0.15 };

export interface Risk { grade: Grade; score: number; reasons: string[] }

const daysBetween = (a: Date, b: Date) => Math.floor((b.getTime() - a.getTime()) / DAY);

/** הבטיח לשלם, עברו מספיק ימים, ולא נכנס תשלום מאז */
export function brokenPromise(s: Summary, promiseDays: number): boolean {
  const c = s.customer;
  if (c.handling_status !== 'הובטח תשלום' || s.balance <= 0.001 || !s.lastReminder) return false;
  const since = daysBetween(d(s.lastReminder), today());
  const paidAfter = s.lastPayment && d(s.lastPayment) >= d(s.lastReminder);
  return since > promiseDays && !paidAfter;
}

/** ציון 0-100 (גבוה = מסוכן) עם הסבר בשפה פשוטה */
export function riskOf(s: Summary, db: DB, terms = 30, promiseDays = 4): Risk {
  const reasons: string[] = [];
  let score = 0;
  const t = today();
  if (s.balance <= 0.001) return { grade: 'A', score: 0, reasons: ['אין חוב פתוח.'] };

  // 1. כמה מהחוב ותיק (מעל 90 יום)
  const old = sum(s.openDebts.filter(x => daysBetween(d(x.doc_date), t) > 90).map(x => x.remaining));
  const oldShare = old / s.balance;
  if (oldShare > 0) { score += 35 * oldShare; reasons.push(`${Math.round(oldShare * 100)}% מהחוב ותיק מ-90 יום.`); }

  // 2. מהירות תשלום היסטורית מול תנאי התשלום
  if (s.avgDaysToPay !== undefined) {
    const over = s.avgDaysToPay - terms;
    if (over > 0) { score += Math.min(25, over / 2); reasons.push(`בד"כ סוגר חוב תוך ${s.avgDaysToPay} ימים (תנאים: ${terms}).`); }
    else reasons.push(`סוגר חובות בזמן (בד"כ תוך ${s.avgDaysToPay} ימים).`);
  } else if (!s.lastPayment) { score += 15; reasons.push('לא שילם אף פעם.'); }

  // 3. זמן מאז התשלום האחרון
  if (s.lastPayment) {
    const gap = daysBetween(d(s.lastPayment), t);
    if (gap > 60) { score += Math.min(15, (gap - 60) / 6); reasons.push(`לא שילם כבר ${gap} ימים.`); }
  }

  // 4. תזכורות שלא נענו מאז התשלום האחרון
  const lastPay = s.lastPayment ? d(s.lastPayment) : new Date(0);
  const ignored = db.reminders.filter(r => r.customer_id === s.customer.id && d(r.sent_at) > lastPay).length;
  if (ignored) { score += Math.min(15, ignored * 5); reasons.push(`${ignored} תזכורות בלי תשלום אחריהן.`); }

  // 5. הבטחה שהופרה / סטטוס בעייתי
  if (brokenPromise(s, promiseDays)) { score += 10; reasons.push('הבטיח לשלם ולא שילם.'); }
  if (['משפטי', 'יש מחלוקת על החוב'].includes(s.customer.handling_status ?? '')) { score += 20; reasons.push(`בסטטוס "${s.customer.handling_status}".`); }

  score = Math.round(Math.min(100, score));
  const grade: Grade = score < 15 ? 'A' : score < 35 ? 'B' : score < 60 ? 'C' : 'D';
  return { grade, score, reasons };
}

export interface ForecastRow { summary: Summary; amount: number; expected: string; prob: number }

/** תחזית: כמה כסף צפוי להיכנס בימים הקרובים, לפי ההרגלים של כל לקוח ודירוג הסיכון שלו */
export function forecast(summaries: Summary[], risks: Map<string, Risk>, days: number, terms = 30): { total: number; rows: ForecastRow[] } {
  const t = today();
  const end = new Date(t.getTime() + days * DAY);
  const rows: ForecastRow[] = [];
  for (const s of summaries) {
    if (s.balance <= 0.001) continue;
    const r = risks.get(s.customer.id);
    if (!r || ['משפטי', 'יש מחלוקת על החוב'].includes(s.customer.handling_status ?? '')) continue;
    const lag = s.avgDaysToPay ?? terms;
    let amount = 0; let first: Date | null = null;
    for (const x of s.openDebts) {
      let due = new Date(d(x.doc_date).getTime() + lag * DAY);
      if (due < t) due = new Date(t.getTime() + 7 * DAY); // באיחור: מניחים שישלם בשבוע הקרוב אם בכלל
      if (due <= end) { amount += x.remaining; if (!first || due < first) first = due; }
    }
    let prob = PROB[r.grade];
    if (s.customer.handling_status === 'הובטח תשלום') prob = Math.min(0.95, prob + 0.15);
    if (s.customer.handling_status === 'הסדר תשלומים') prob = Math.min(0.95, prob + 0.1);
    if (amount > 0 && first) rows.push({ summary: s, amount: round(amount), expected: first.toISOString().slice(0, 10), prob });
  }
  rows.sort((a, b) => b.amount * b.prob - a.amount * a.prob);
  return { total: round(sum(rows.map(r => r.amount * r.prob))), rows };
}

export interface AgentStat { id: string; name: string; customers: number; open: number; collected30: number; reminders30: number; rate: number }

/** ביצועי סוכנים: כמה נגבה ב-30 יום מתוך מה שהיה פתוח */
export function agentStats(db: DB, summaries: Summary[]): AgentStat[] {
  const since = new Date(today().getTime() - 30 * DAY);
  const map = new Map<string, AgentStat>();
  const get = (id: string) => {
    if (!map.has(id)) map.set(id, { id, name: db.agents.find(a => a.id === id)?.name ?? 'ללא סוכן', customers: 0, open: 0, collected30: 0, reminders30: 0, rate: 0 });
    return map.get(id)!;
  };
  const agentOf = new Map(db.customers.map(c => [c.id, c.agent_id ?? '']));
  for (const s of summaries) if (s.balance > 0.001) { const a = get(s.customer.agent_id ?? ''); a.customers++; a.open += s.balance; }
  for (const p of db.payments) if (d(p.pay_date) >= since) get(agentOf.get(p.customer_id) ?? '').collected30 += p.amount;
  for (const r of db.reminders) if (d(r.sent_at) >= since) get(agentOf.get(r.customer_id) ?? '').reminders30++;
  for (const a of map.values()) { a.open = round(a.open); a.collected30 = round(a.collected30); a.rate = a.open + a.collected30 > 0 ? a.collected30 / (a.open + a.collected30) : 0; }
  return [...map.values()].sort((a, b) => b.open - a.open);
}

/** סיכום בוקר קצר: מה השתנה ומה הכי חשוב היום */
const n = (k: number, one: string, many: string) => (k === 1 ? one : `${k} ${many}`);

export function morningBrief(db: DB, summaries: Summary[], risks: Map<string, Risk>, promiseDays: number): string[] {
  const t = today();
  const weekAgo = new Date(t.getTime() - 7 * DAY);
  const lines: string[] = [];
  const paidWeek = db.payments.filter(p => d(p.pay_date) >= weekAgo);
  if (paidWeek.length) lines.push(`בשבוע האחרון ${n(paidWeek.length, 'נכנס תשלום אחד', 'תשלומים נכנסו')} בסך ${money(round(sum(paidWeek.map(p => p.amount))))}.`);
  else lines.push('בשבוע האחרון לא נרשמו תשלומים.');
  const broken = summaries.filter(s => brokenPromise(s, promiseDays));
  if (broken.length) lines.push(`${n(broken.length, 'לקוח אחד הבטיח', 'לקוחות הבטיחו')} לשלם ולא ${broken.length === 1 ? 'שילם' : 'שילמו'}: ${broken.slice(0, 3).map(s => s.customer.name).join(', ')}${broken.length > 3 ? '…' : ''}.`);
  const worsened = summaries.filter(s => { const r = risks.get(s.customer.id); return r && (r.grade === 'D'); });
  if (worsened.length) lines.push(`${n(worsened.length, 'לקוח אחד', 'לקוחות')} בסיכון גבוה, על סך ${money(round(sum(worsened.map(s => s.balance))))}.`);
  const newDebt = db.debts.filter(x => d(x.doc_date) >= weekAgo);
  if (newDebt.length) lines.push(`${n(newDebt.length, 'נוסף השבוע חיוב חדש', 'חיובים חדשים נוספו השבוע')} בסך ${money(round(sum(newDebt.map(x => x.amount))))}.`);
  return lines;
}
