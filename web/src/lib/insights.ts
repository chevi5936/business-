// סיבות תפעוליות ברורות, תחזית ומדדים. הכול מחושב מהנתונים עצמם, בלי שירות חיצוני, בלי עלות ובלי ציונים שאי אפשר להסביר.
import type { DB } from './types';
import { d, DAY, isoDay, lastContact, money, round, sum, summarize, today, type Summary } from './calc';
import { isUnmet, isWaiting, localDay } from './promises';

const LEGAL = 'משפטי';
export const daysBetween = (a: Date, b: Date) => Math.floor((b.getTime() - a.getTime()) / DAY);

/** עד מתי הלקוח הבטיח לשלם: ההבטחה הרשומה הקרובה, ואם אין, התאריך מסטטוס "הובטח תשלום" */
export function promiseDue(s: Summary, promiseDays: number): Date | null {
  const live = s.promises.filter(v => isWaiting(v) || isUnmet(v));
  if (live.length) return d((live.find(isUnmet) ?? live[live.length - 1]).p.due_date);
  if (s.promises.length) return null; // כל ההבטחות קוימו או בוטלו, הסטטוס הישן כבר לא רלוונטי
  const c = s.customer;
  if (c.handling_status !== 'הובטח תשלום') return null;
  const made = s.promisedAt ?? s.lastReminder;
  // תאריך חזרה שנקבע לפני ההבטחה לא שייך אליה
  if (c.follow_up_date && (!made || d(c.follow_up_date) >= d(made))) return d(c.follow_up_date);
  return made ? new Date(d(made).getTime() + promiseDays * DAY) : null;
}

/** המועד שהובטח עבר, והתשלום לא נקלט */
export function brokenPromise(s: Summary, promiseDays: number): boolean {
  if (s.balance <= 0.001) return false;
  if (s.promises.length) return s.promises.some(isUnmet);
  const due = promiseDue(s, promiseDays);
  if (!due) return false;
  const made = s.promisedAt ?? s.lastReminder;
  const paidAfter = !!s.lastPayment && d(s.lastPayment) >= (made ? d(made) : due);
  return today() > due && !paidAfter;
}

/** בכמה ימים החוב הוותיק ביותר באיחור: מתאריך הפירעון, ואם אין, מתאריך המסמך בתוספת תנאי התשלום */
export function daysLate(s: Summary, terms: number): number {
  const t = today();
  return s.billable.length ? Math.max(...s.billable.map(x => daysBetween(x.due_date ? d(x.due_date) : new Date(d(x.doc_date).getTime() + terms * DAY), t))) : 0;
}

export type Tone = 'bad' | 'warn' | 'info' | 'good' | 'muted';
export interface Signal { id: string; label: string; tone: Tone; detail: string }

/** במקום ציון כללי: הסיבות עצמן, מהדחופה לפחות דחופה */
export function signalsOf(s: Summary, terms: number, promiseDays: number, bigAmount = 5000, untouchedDays = 30): Signal[] {
  const out: Signal[] = [];
  if (s.balance <= 0.001) return out;
  const t = today();
  const add = (id: string, tone: Tone, label: string, detail: string) => out.push({ id, tone, label, detail });
  if (s.customer.handling_status === LEGAL) add('legal', 'bad', 'בטיפול משפטי', 'הלקוח בטיפול משפטי, ולכן לא נשלחות אליו תזכורות.');
  if (brokenPromise(s, promiseDays)) add('broken', 'bad', 'הבטחה לא קוימה', `התשלום הובטח עד ${fmt(promiseDue(s, promiseDays))} ועדיין לא נקלט במלואו.`);
  const late = daysLate(s, terms);
  const contact = lastContact(s);
  const quiet = contact ? daysBetween(d(localDay(contact)), t) : Infinity;
  const { asked } = s;
  if (s.customer.handling_status === 'אין מענה' || asked >= 2) add('silent', 'warn', 'לא חזר אלינו', asked >= 2 ? `נשלחו ${asked} פניות מאז התשלום האחרון, ולא התקבל תשלום.` : 'בפנייה האחרונה לא היה מענה.');
  if (late > 0 && s.billableTotal >= bigAmount && quiet >= untouchedDays) add('neglected', 'bad', 'חוב גדול ללא טיפול', contact ? `לא הייתה פנייה ${quiet} ימים.` : 'עדיין לא תועדה אף פנייה ללקוח.');
  if (s.disputes.length) add('dispute', 'info', 'בירור פתוח', s.frozen ? 'כל החשבון בבירור, ולכן לא נשלחות תזכורות.' : 'החשבוניות שבבירור לא נכללות בתזכורות.');
  if (late > 90) add('late', 'bad', `פיגור של ${late} ימים`, 'החוב הוותיק ביותר עבר את מועד התשלום לפני יותר מ-90 יום.');
  else if (late > 0) add('late', 'warn', `פיגור של ${late} ימים`, 'החוב הוותיק ביותר עבר את מועד התשלום.');
  if (!out.length) add('ok', 'good', 'במועד', 'אין חוב שעבר את מועד התשלום.');
  return out;
}
const fmt = (x: Date | null) => (x ? isoDay(x).split('-').reverse().join('/') : '');

// ---------- תחזית ----------

export interface ForecastRow { summary: Summary; promised: number; pace: number }
export interface Forecast { promised: number; pace: number; total: number; rows: ForecastRow[]; unknown: number; unknownTotal: number }
const PACE_DAYS = 180;

/**
 * תחזית בלי הסתברויות מומצאות. שני מקורות בלבד:
 * הבטחות פתוחות שמועדן בתקופה, וקצב התשלום בפועל של הלקוח ב-180 הימים האחרונים.
 * בסך הכול לא יותר מהיתרה שאין עליה בירור. לקוח בלי היסטוריה לא נכנס לסכום, אלא נספר בנפרד.
 */
export function forecast(db: DB, summaries: Summary[], days: number, at = today()): Forecast {
  const from = isoDay(new Date(at.getTime() - PACE_DAYS * DAY)), now = isoDay(at), end = isoDay(new Date(at.getTime() + days * DAY));
  const recent = new Map<string, { n: number; total: number }>();
  for (const p of db.payments) {
    if (p.pay_date <= from || p.pay_date > now || p.amount <= 0) continue;
    const x = recent.get(p.customer_id) ?? { n: 0, total: 0 };
    x.n++; x.total += p.amount; recent.set(p.customer_id, x);
  }
  const rows: ForecastRow[] = [];
  let unknown = 0, unknownTotal = 0;
  for (const s of summaries) {
    if (s.billableTotal <= 0.001 || s.customer.handling_status === LEGAL) continue;
    const promised = Math.min(s.billableTotal, sum(s.promises.filter(v => isWaiting(v) && v.p.due_date <= end).map(v => v.p.amount - v.paid)));
    const h = recent.get(s.customer.id);
    if (!promised && (!h || h.n < 2)) { unknown++; unknownTotal += s.billableTotal; continue; }
    // מה שכבר הובטח נכלל בקצב הרגיל של הלקוח, ולכן מוסיפים רק את מה שמעבר לו
    const pace = h && h.n >= 2 ? Math.max(0, Math.min(s.billableTotal, (h.total / PACE_DAYS) * days) - promised) : 0;
    rows.push({ summary: s, promised: round(promised), pace: round(pace) });
  }
  rows.sort((a, b) => b.promised + b.pace - a.promised - a.pace);
  const promised = round(sum(rows.map(r => r.promised))), pace = round(sum(rows.map(r => r.pace)));
  return { promised, pace, total: round(promised + pace), rows, unknown, unknownTotal: round(unknownTotal) };
}

/** הנתונים כפי שהיו בתאריך מסוים, לפי תאריכי המסמכים. בירורים מאז לא משוחזרים */
export function asOf(db: DB, day: string): DB {
  const debts = db.debts.filter(x => x.doc_date <= day), payments = db.payments.filter(x => x.pay_date <= day);
  return { ...db, debts, payments, reminders: [], activities: [], disputes: [], promises: db.promises.filter(x => localDay(x.created_at) <= day && !(x.cancelled_at && localDay(x.cancelled_at) <= day)).map(x => ({ ...x, cancelled_at: null })) };
}

export interface BackTest { day: string; expected: number; actual: number }
/** מה התחזית הייתה אומרת לפני N ימים, ומה נכנס בפועל מאז. null = אין מספיק היסטוריה */
export function backTest(db: DB, days = 30): BackTest | null {
  const at = new Date(today().getTime() - days * DAY), day = isoDay(at);
  const past = asOf(db, day);
  if (past.payments.filter(p => p.pay_date > isoDay(new Date(at.getTime() - 90 * DAY))).length < 5) return null;
  const rows = summarize(past);
  // ביום ההוא ההבטחות היו עדיין פתוחות, גם אם מועדן עבר מאז
  for (const s of rows) for (const v of s.promises) if (v.p.due_date >= day && !v.paidAt) v.state = 'open';
  return { day, expected: forecast(past, rows, days, at).total, actual: round(sum(db.payments.filter(p => p.pay_date > day && p.pay_date <= isoDay(today())).map(p => p.amount))) };
}

// ---------- מדדים ----------

export interface Metrics { dso: number | null; cei: number | null; avgDays: number | null; sales: number; collected: number; days: number }
/** DSO ו-CEI ל-90 הימים האחרונים. null כשההיסטוריה קצרה מדי כדי שהמספר יהיה אמין */
export function metrics(db: DB, summaries: Summary[], terms: number, days = 90): Metrics {
  const t = today(), start = isoDay(new Date(t.getTime() - days * DAY));
  const sales = round(sum(db.debts.filter(x => x.doc_date > start && x.amount > 0).map(x => x.amount)));
  const collected = round(sum(db.payments.filter(x => x.pay_date > start && x.amount > 0).map(x => x.amount)));
  const enough = db.debts.some(x => x.doc_date <= start);
  const end = round(sum(summaries.map(s => Math.max(0, s.balance))));
  const begin = enough ? round(sum(summarize(asOf(db, start)).map(s => Math.max(0, s.balance)))) : 0;
  const notYetDue = round(sum(summaries.flatMap(s => s.openDebts).filter(x => (x.due_date ? d(x.due_date) : new Date(d(x.doc_date).getTime() + terms * DAY)) >= t).map(x => x.remaining)));
  const base = begin + sales - Math.min(notYetDue, end);
  const closed = summaries.flatMap(s => s.closeDays);
  return {
    dso: enough && sales > 0 ? Math.round((end / sales) * days) : null,
    cei: enough && base > 0 ? Math.max(0, Math.min(100, Math.round(((begin + sales - end) / base) * 100))) : null,
    avgDays: closed.length >= 5 ? Math.round(sum(closed) / closed.length) : null,
    sales, collected, days,
  };
}

export interface AgentStat { id: string; name: string; customers: number; open: number; collected30: number; contacts30: number; answered30: number; kept: number; decided: number }

/** ביצועי סוכנים ב-30 הימים האחרונים. "שילם אחרי פנייה" = תשלום שנקלט עד 14 יום אחריה */
export function agentStats(db: DB, summaries: Summary[]): AgentStat[] {
  const since = isoDay(new Date(today().getTime() - 30 * DAY));
  const map = new Map<string, AgentStat>();
  const get = (id: string) => {
    if (!map.has(id)) map.set(id, { id, name: db.agents.find(a => a.id === id)?.name ?? 'ללא סוכן', customers: 0, open: 0, collected30: 0, contacts30: 0, answered30: 0, kept: 0, decided: 0 });
    return map.get(id)!;
  };
  const agentOf = new Map(db.customers.map(c => [c.id, c.agent_id ?? '']));
  const paid = new Map<string, string[]>();
  for (const p of db.payments) { const l = paid.get(p.customer_id) ?? []; l.push(p.pay_date); paid.set(p.customer_id, l); }
  for (const s of summaries) {
    const a = get(s.customer.agent_id ?? '');
    if (s.balance > 0.001) { a.customers++; a.open += s.balance; }
    for (const v of s.promises) if (!isWaiting(v) && v.state !== 'cancelled') { a.decided++; if (v.state === 'kept') a.kept++; }
  }
  for (const p of db.payments) if (p.pay_date >= since) get(agentOf.get(p.customer_id) ?? '').collected30 += p.amount;
  for (const r of db.reminders) {
    const day = localDay(r.sent_at);
    if (day < since) continue;
    const a = get(agentOf.get(r.customer_id) ?? '');
    a.contacts30++;
    const until = isoDay(new Date(d(day).getTime() + 14 * DAY));
    if (paid.get(r.customer_id)?.some(x => x >= day && x <= until)) a.answered30++;
  }
  for (const a of map.values()) { a.open = round(a.open); a.collected30 = round(a.collected30); }
  return [...map.values()].filter(a => a.customers || a.collected30 || a.contacts30).sort((a, b) => b.open - a.open);
}

const n = (k: number, one: string, many: string) => (k === 1 ? one : `${k} ${many}`);

/** סיכום בוקר קצר: מה השתנה ומה הכי חשוב היום */
export function morningBrief(db: DB, summaries: Summary[], promiseDays: number): string[] {
  const weekAgo = new Date(today().getTime() - 7 * DAY);
  const lines: string[] = [];
  const paidWeek = db.payments.filter(p => d(p.pay_date) >= weekAgo);
  if (paidWeek.length) lines.push(`בשבוע האחרון ${n(paidWeek.length, 'נקלט תשלום אחד', 'תשלומים נקלטו')} בסך ${money(round(sum(paidWeek.map(p => p.amount))))}.`);
  else lines.push('בשבוע האחרון לא נקלטו תשלומים.');
  const broken = summaries.filter(s => brokenPromise(s, promiseDays));
  if (broken.length) lines.push(`${n(broken.length, 'הבטחת תשלום אחת לא קוימה', 'לקוחות לא קיימו הבטחת תשלום')}: ${broken.slice(0, 3).map(s => s.customer.name).join(', ')}${broken.length > 3 ? ' ועוד' : ''}.`);
  const newDebt = db.debts.filter(x => d(x.doc_date) >= weekAgo);
  if (newDebt.length) lines.push(`${n(newDebt.length, 'נוספה השבוע חשבונית אחת', 'חשבוניות חדשות נוספו השבוע')} בסך ${money(round(sum(newDebt.map(x => x.amount))))}.`);
  return lines;
}
