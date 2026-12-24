// הסוכנים החכמים. כל סוכן הוא כללים גלויים שמחזירים הצעה, סיבה ופעולה מומלצת.
// מצב העבודה היחיד שפעיל הוא "הצעות בלבד": סוכן לא כותב למסד, לא שולח הודעות ולא נוגע בסכומים.
import type { DB, DisputeReason } from './types';
import { d, DAY, fmtDate, isoDay, money, round, sum, today, type Summary } from './calc';
import { dailyWork, holdReason, type AgentRules } from './collector';
import { backTest, brokenPromise, daysBetween, forecast } from './insights';
import { isUnmet, isWaiting, localDay } from './promises';
import { bankState, suggest } from './bank';
import { checkData } from './quality';

export const AGENT_IDS = ['manager', 'customer', 'collections', 'promise', 'cash', 'dispute', 'communication', 'forecast', 'quality'] as const;
export type AgentId = (typeof AGENT_IDS)[number];
export interface Hint { key: string; agent: AgentId; customerId?: string; text: string; reason: string; go: 'customer' | 'bank' | 'reports' | 'quality' }

/** כל ההצעות להיום. הצעה שכבר אושרה או נדחתה לא חוזרת 14 יום */
export function hintsToday(db: DB, summaries: Summary[], rules: AgentRules, pending: Map<string, number>, isStaff: boolean): Hint[] {
  const t = today(), out: Hint[] = [];
  const add = (agent: AgentId, text: string, reason: string, customerId?: string, go: Hint['go'] = 'customer') => out.push({ key: `${agent}|${customerId ?? ''}|${text}`, agent, text, reason, customerId, go });
  const work = dailyWork(db, summaries, rules, pending);

  for (const w of work.filter(x => x.tags.includes('escalate')).slice(0, 10)) add('manager', 'להחליט איך ממשיכים עם הלקוח', w.why[w.why.length - 1], w.id);
  if (isStaff) for (const s of summaries.filter(x => x.balance >= rules.bigAmount && !x.customer.agent_id).slice(0, 10)) add('manager', 'לשייך את הלקוח לסוכן אחראי', `יש חוב פתוח בסך ${money(s.balance)}, ואין סוכן שמטפל בו.`, s.customer.id);

  for (const s of summaries) {
    const c = s.customer;
    if (s.balance <= 0.001 || !s.lastPayment || s.closeDays.length < 3 || holdReason(s, rules, pending.get(c.id))) continue;
    const gap = daysBetween(d(s.lastPayment), t), gaps = payGap(db, c.id);
    if (gaps && gaps >= 5 && gap > gaps * 2 && gap > 30) add('customer', 'לברר עם הלקוח אם משהו השתנה', `עד היום שילם בערך כל ${gaps} ימים, ועכשיו עברו ${gap} ימים בלי תשלום.`, c.id);
  }

  for (const w of work.filter(x => x.tags.includes('neglected')).slice(0, 3)) add('collections', w.action, w.why.find(x => x.startsWith('חוב גדול')) ?? w.why[0], w.id);

  for (const s of summaries) {
    if (brokenPromise(s, rules.promiseDays) && s.promises.some(isUnmet)) {
      const v = s.promises.find(isUnmet)!;
      add('promise', 'לקבוע שיחת המשך על הבטחה שלא קוימה', `הובטחו ${money(v.p.amount)} עד ${fmtDate(v.p.due_date)}, ונקלטו ${money(v.paid)}.`, s.customer.id);
    }
    if (s.promises.filter(v => v.replaced && v.state !== 'kept').length >= 2) add('promise', 'לבקש אמצעי תשלום מחייב או תשלום חלקי מיידי', 'לפחות שתי הבטחות קודמות לא קוימו.', s.customer.id);
    for (const x of s.disputes) {
      const open = daysBetween(d(localDay(x.opened_at)), t);
      if (x.due_date && d(x.due_date) < t) add('dispute', 'לסגור את הבירור או לקבוע מועד יעד חדש', `מועד היעד (${fmtDate(x.due_date)}) עבר.`, s.customer.id);
      else if (!x.due_date && open >= 7) add('dispute', 'לקבוע מועד יעד לבירור', `הבירור פתוח ${open} ימים בלי מועד יעד.`, s.customer.id);
    }
  }

  if (isStaff) {
    for (const tx of db.bank_tx.filter(x => x.status === 'new' && bankState(x, db.bank_matches).left > 0.01).slice(0, 60)) {
      const best = suggest(tx, db, summaries)[0];
      if (best && best.confidence !== 'low') add('cash', `לבדוק התאמה של העברה בסך ${money(tx.amount)} מ-${fmtDate(tx.tx_date)}`, best.reasons.join(' '), best.customerId, 'bank');
    }
    const week = isoDay(new Date(t.getTime() + 7 * DAY));
    const soon = summaries.flatMap(s => s.promises).filter(v => isWaiting(v) && v.p.due_date <= week);
    if (soon.length) add('forecast', 'לוודא שהתשלומים שהובטחו לשבוע הקרוב נקלטים', `הובטחו ${money(round(sum(soon.map(v => v.p.amount - v.paid))))} ב-${soon.length} הבטחות.`, undefined, 'reports');
    const bt = backTest(db);
    if (bt && bt.expected > 0 && Math.abs(bt.actual - bt.expected) / bt.expected > 0.3) add('forecast', 'להתייחס לתחזית בזהירות', `לפני 30 יום התחזית הייתה ${money(Math.round(bt.expected))}, ובפועל נקלטו ${money(Math.round(bt.actual))}.`, undefined, 'reports');
    const f = forecast(db, summaries, 30);
    if (f.unknown > 0) add('forecast', 'לקבל מועד תשלום מלקוחות שאין לגביהם תחזית', `אצל ${f.unknown} לקוחות, עם חוב של ${money(Math.round(f.unknownTotal))}, אין הבטחה ואין היסטוריית תשלומים מספיקה.`, undefined, 'reports');
    for (const x of checkData(db, summaries)) add('quality', `${x.title}${x.customers.length ? ` (${x.customers.length})` : ''}`, x.detail, undefined, 'quality');
  }

  const since = isoDay(new Date(t.getTime() - 14 * DAY));
  const seen = new Set(db.agent_log.filter(x => localDay(x.decided_at) >= since).map(x => `${x.agent}|${x.customer_id ?? ''}|${x.suggestion}`));
  return out.filter(x => !seen.has(x.key));
}

function payGap(db: DB, id: string): number | null {
  const days = db.payments.filter(p => p.customer_id === id && p.amount > 0).map(p => p.pay_date).sort();
  if (days.length < 4) return null;
  return Math.round((d(days[days.length - 1]).getTime() - d(days[0]).getTime()) / DAY / (days.length - 1));
}

// ---------- סוכן התקשורת: הבנת תשובה שהלקוח כתב ----------

export type Intent = 'promise' | 'paid' | 'dispute' | 'invoice' | 'unknown';
export interface Reply { intent: Intent; amount?: number; date?: string; reason?: DisputeReason; why: string }
const WEEKDAY = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי'];

/** מזהה מה הלקוח כתב, לפי מילים. לא רושם כלום: ממלא טופס שאדם בודק ושומר */
export function readReply(text: string, at = today()): Reply {
  const x = text.replace(/["״]/g, '').replace(/\s+/g, ' ').trim();
  const m = x.match(/(?:₪|שח|ש ח|שקל(?:ים)?)\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*(?:₪|שח|שקל(?:ים)?|אלף)/);
  let amount: number | undefined = m ? Number((m[1] ?? m[2]).replace(/,/g, '')) : undefined;
  if (amount && /אלף/.test(m![0]) && amount < 1000) amount *= 1000;
  const date = findDate(x, at);
  // הסדר חשוב: "שילמתי אבל הסחורה פגומה" הוא קודם כול בירור
  if (/פגומ|פגום|שבור|חסר(?:ה|ו|ים)? (?:סחורה|ארגז|פריט|מוצר)|סחורה (?:חסרה|לא הגיעה)|לא קיבלתי את הסחורה/.test(x)) return { intent: 'dispute', reason: 'goods', amount, why: 'הלקוח כתב על סחורה חסרה או פגומה.' };
  if (/זיכוי/.test(x)) return { intent: 'dispute', reason: 'credit', amount, why: 'הלקוח הזכיר זיכוי.' };
  if (/הסכום (?:לא נכון|שגוי|לא תואם)|טעות ב(?:סכום|חשבונית|חשבון)|לא (?:מסכים|מסכימה|מסכימים)|חויבתי/.test(x)) return { intent: 'dispute', reason: 'amount', amount, why: 'הלקוח חולק על הסכום.' };
  if (/לא קיבל(?:תי|נו) (?:את ה)?חשבונית|תשלח(?:ו|י)? (?:לי |לנו )?(?:שוב )?(?:את ה)?(?:חשבונית|פירוט|כרטסת)|אין לי (?:את ה)?חשבונית/.test(x)) return { intent: 'invoice', reason: 'no_invoice', why: 'הלקוח מבקש חשבונית או פירוט.' };
  if (/(?:כבר )?(?:שילמתי|שולם|שילמנו|העברתי|העברנו|הועבר)/.test(x) && !/לא (?:שילמתי|שולם|שילמנו)/.test(x)) return { intent: 'paid', reason: 'paid', amount, date, why: 'הלקוח כתב שכבר שילם. צריך לאתר את התשלום לפני שמעדכנים משהו.' };
  if (/אשלם|נשלם|אעביר|נעביר|אסדיר|נסדיר|ישולם|יועבר|תשלום ב|אכניס/.test(x)) return { intent: 'promise', amount, date, why: date ? 'הלקוח התחייב לשלם במועד מסוים.' : 'הלקוח כתב שישלם, בלי מועד ברור.' };
  return { intent: 'unknown', amount, date, why: 'לא זוהתה תשובה ברורה.' };
}

function findDate(x: string, at: Date): string | undefined {
  const plus = (n: number) => isoDay(new Date(at.getTime() + n * DAY));
  let m = x.match(/(?:^|\D)(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?!\d)/);
  if (m && +m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12) {
    let y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : at.getUTCFullYear();
    let out = new Date(Date.UTC(y, +m[2] - 1, +m[1]));
    if (!m[3] && out < at) out = new Date(Date.UTC(++y, +m[2] - 1, +m[1]));
    return out.getUTCDate() === +m[1] ? isoDay(out) : undefined;
  }
  if (/מחרתיים/.test(x)) return plus(2);
  if (/מחר/.test(x)) return plus(1);
  if (/היום/.test(x)) return plus(0);
  m = x.match(/(?:ב|עד )?יום (ראשון|שני|שלישי|רביעי|חמישי|שישי)/);
  if (m) return plus(((WEEKDAY.indexOf(m[1]) - at.getUTCDay() + 7) % 7) || 7);
  m = x.match(/בעוד (\d{1,2}) ימים/);
  if (m) return plus(+m[1]);
  if (/(?:בעוד|עוד) שבועיים/.test(x)) return plus(14);
  if (/(?:בעוד|עוד) שבוע/.test(x)) return plus(7);
  if (/סוף החודש/.test(x)) return isoDay(new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)));
  return undefined;
}
