// מנוע הגבייה: מחליט כל יום אל מי לפנות, באיזה טון ובאיזה ערוץ, ומסביר למה
import type { Activity, Customer, DB } from './types';
import { normStatus } from './types';
import { brokenPromise, daysBetween, daysLate, promiseDue } from './insights';
import { isUnmet, isWaiting, localDay } from './promises';
import { d, DAY, DEFAULT_EMAIL, DEFAULT_WA, fillTemplate, fmtDate, lastContact, mobileOf, money, today, type Summary } from './calc';

/** תהליך גבייה לסוג לקוח. לקוח בלי תהליך משלו מטופל לפי הכללים הרגילים */
export interface Track {
  id: string; name: string;
  terms: number;             // תנאי תשלום בימים
  cooldownDays: number;      // הפסקה בין פניות
  preReminderDays: number;   // כמה ימים לפני המועד מזכירים (0 = לא מזכירים מראש)
  firmAfter: number;         // אחרי כמה פניות בלי תשלום עוברים לנוסח תקיף
  callAfter: number;         // אחרי כמה פניות בלי תשלום עוברים לשיחה
  escalateDays: number;      // אחרי כמה ימי פיגור מעבירים למנהל (0 = לא מעבירים)
}
export interface AgentRules {
  cooldownDays: number;      // לא להציק: מינימום ימים בין תזכורות
  promiseDays: number;       // "הבטיח לשלם": כמה ימים לחכות לפני מעקב
  minAmount: number;         // לא להזכיר על סכומים קטנים מזה
  defaultTerms: number;      // תנאי תשלום ללקוח בלי היסטוריה (ימים)
  preReminderDays: number;   // תזכורת עדינה כמה ימים לפני היום שבו הלקוח בד"כ משלם
  firmAfter: number;
  callAfter: number;
  escalateDays: number;
  bigAmount: number;         // מאיזה סכום חוב נחשב גדול
  untouchedDays: number;     // אחרי כמה ימים בלי פנייה חוב גדול נחשב לא מטופל
  excluded: string[];        // סטטוסי טיפול שהסוכן לא נוגע בהם
  tracks: Track[];
}
export const DEFAULT_RULES: AgentRules = {
  cooldownDays: 7, promiseDays: 4, minAmount: 50, defaultTerms: 30, preReminderDays: 2,
  firmAfter: 1, callAfter: 2, escalateDays: 60, bigAmount: 5000, untouchedDays: 30,
  excluded: ['משפטי', 'יש מחלוקת על החוב', 'הסדר תשלומים', 'שולם'],
  tracks: [],
};

export type Level = 1 | 2 | 3;
export const LEVEL_LABEL: Record<Level, string> = { 1: 'תזכורת עדינה', 2: 'תזכורת תקיפה', 3: 'שיחת טלפון' };

export interface Task {
  summary: Summary;
  level: Level;
  channel: 'whatsapp' | 'email' | 'call';
  reasons: string[];
  dueFollow: boolean;        // הגיע התאריך שנקבע לחזור ללקוח
  broken: boolean;           // הבטיח לשלם ולא עמד בזה
  late: number;
  agentId: string | null;
}

export function readRules(get: (k: string, def?: string) => string): AgentRules {
  try {
    const r: AgentRules = { ...DEFAULT_RULES, ...JSON.parse(get('agent_rules', '{}')) };
    return { ...r, excluded: r.excluded.map(normStatus), tracks: Array.isArray(r.tracks) ? r.tracks : [] };
  } catch { return DEFAULT_RULES; }
}

/** הכללים שחלים על הלקוח: התהליך שנבחר לו, ואם אין, הכללים הרגילים */
export function rulesFor(c: Customer, rules: AgentRules): Omit<Track, 'id' | 'name'> {
  const t = c.track ? rules.tracks.find(x => x.id === c.track) : undefined;
  return t ?? { terms: rules.defaultTerms, cooldownDays: rules.cooldownDays, preReminderDays: rules.preReminderDays, firmAfter: rules.firmAfter, callAfter: rules.callAfter, escalateDays: rules.escalateDays };
}

/** נקבע תאריך עתידי עם הלקוח (חזרה או תשלום): עד אז לא פונים אליו */
export function waitingForDate(s: Summary): boolean {
  const c = s.customer;
  if (s.promises.some(isUnmet)) return !!c.follow_up_date && d(c.follow_up_date) > today();
  if (s.promises.some(isWaiting)) return true;
  // הבטחה רשומה שקוימה: התאריך שלה כבר לא מחזיק את הלקוח. תאריך מאוחר יותר נקבע בנפרד, וממתינים לו
  if (c.follow_up_date && s.promises.some(v => v.state !== 'cancelled' && v.p.due_date >= c.follow_up_date!)) return false;
  if (!c.follow_up_date) return false;
  const f = d(c.follow_up_date);
  // ביום התשלום שהובטח עוד מחכים; ממחרת בודקים אם הכסף נכנס
  return c.handling_status === 'הובטח תשלום' ? f >= today() : f > today();
}

/** לקוחות עם חוב שהסוכן ממתין להם לתאריך שנקבע */
export function countWaiting(summaries: Summary[], rules: AgentRules): number {
  return summaries.filter(s => s.billableTotal >= rules.minAmount && !rules.excluded.includes(s.customer.handling_status ?? '') && waitingForDate(s)).length;
}

/** דילוג על שישי ושבת */
export function workday(date: Date): string {
  const x = new Date(date);
  while (x.getUTCDay() === 5 || x.getUTCDay() === 6) x.setTime(x.getTime() + DAY);
  return x.toISOString().slice(0, 10);
}

/** למה לא פונים עכשיו ללקוח. null = אפשר לפנות */
export function holdReason(s: Summary, rules: AgentRules, pendingBank = 0): string | null {
  const c = s.customer, t = today();
  if (s.balance <= 0.001) return 'אין חוב פתוח.';
  if (s.frozen) return 'כל החשבון בבירור. התזכורות יחזרו מעצמן כשהבירור ייסגר.';
  if (!s.billable.length) return 'כל החשבוניות הפתוחות בבירור. התזכורות יחזרו מעצמן כשהבירור ייסגר.';
  if (rules.excluded.includes(c.handling_status ?? '')) return `לקוחות בסטטוס "${c.handling_status}" לא מקבלים תזכורות, לפי ההגדרות.`;
  if (pendingBank > 0) return `אושרה התאמה של העברה בנקאית בסך ${money(pendingBank)}, והתשלום עדיין לא נקלט מחשבשבת.`;
  if (s.billableTotal < rules.minAmount) return `היתרה נמוכה מהסכום המינימלי לתזכורת (${money(rules.minAmount)}).`;
  if (c.snooze_until && d(c.snooze_until) > t) return `הטיפול נדחה עד ${fmtDate(c.snooze_until)}.`;
  if (waitingForDate(s)) {
    const p = s.promises.filter(isWaiting).pop();
    return p ? `הלקוח הבטיח לשלם ${money(p.p.amount)} עד ${fmtDate(p.p.due_date)}. ממתינים לתשלום.` : `נקבע עם הלקוח תאריך: ${fmtDate(c.follow_up_date)}.`;
  }
  return null;
}

/** רשימת הפניות להיום. pending = סכומי העברות בנקאיות שאושרו וממתינות לקליטה מחשבשבת, לפי לקוח */
export function planToday(db: DB, summaries: Summary[], rules: AgentRules, pending?: Map<string, number>): Task[] {
  const t = today();
  const tasks: Task[] = [];
  const lastNote = new Map<string, Activity>();
  for (const a of db.activities) {
    if ((a.kind === 'call' || a.kind === 'note') && a.body && a.created_at > (lastNote.get(a.customer_id)?.created_at ?? '')) lastNote.set(a.customer_id, a);
  }
  for (const s of summaries) {
    const c = s.customer;
    if (holdReason(s, rules, pending?.get(c.id))) continue;
    const r = rulesFor(c, rules);
    const legacyPromise = c.handling_status === 'הובטח תשלום' && !s.promises.length;
    const broken = brokenPromise(s, rules.promiseDays);

    // גם שיחה שתועדה בכרטיס הלקוח נחשבת פנייה, לא רק תזכורת
    const contact = lastContact(s);
    const contactDay = contact ? d(localDay(contact)) : null;
    const daysSinceContact = contactDay ? daysBetween(contactDay, t) : Infinity;
    const wait = legacyPromise ? rules.promiseDays : r.cooldownDays;
    // תאריך החזרה שהסוכן קבע הגיע: במשימות היום, עד שפונים ללקוח
    const dueFollow = !!c.follow_up_date && d(c.follow_up_date) <= t && !(contactDay && contactDay >= d(c.follow_up_date));
    // הבטחה שהופרה חוזרת לטיפול מיד, אלא אם כבר פנו ללקוח אחרי המועד שהובטח
    const unmet = s.promises.find(isUnmet);
    const brokenNow = broken && !!unmet && !(contactDay && contactDay > d(unmet.p.due_date));
    if (daysSinceContact < wait && !dueFollow && !brokenNow) continue;

    const oldest = s.billable[0];
    const age = daysBetween(d(oldest.doc_date), t);
    // לחשבונית עם תאריך פירעון האיחור נספר ממנו. בלי תאריך פירעון: לפי מה שהלקוח רגיל, ואם אין היסטוריה, לפי תנאי התשלום
    const expected = s.avgDaysToPay !== undefined ? Math.max(s.avgDaysToPay, 7) : r.terms;
    const late = oldest.due_date ? daysBetween(d(oldest.due_date), t) : age - expected;

    // יום התשלום הרגיל או מועד הפירעון מתקרב?
    const usualDay = s.habit.match(/סביב ה-(\d+)/)?.[1];
    const dueIn = oldest.due_date ? -late : usualDay ? (Number(usualDay) - t.getUTCDate() + 31) % 31 : -1;
    const preDue = dueIn > 0 && dueIn <= r.preReminderDays;
    if (late <= 0 && !preDue && !legacyPromise && !dueFollow && !broken) continue;

    let level: Level = s.asked >= r.callAfter ? 3 : s.asked >= r.firmAfter ? 2 : 1;
    if (late <= 0 && !broken) level = 1;
    if (broken && level < 3) level = (level + 1) as Level;

    const reasons: string[] = [];
    if (dueFollow && !broken) reasons.push(`נקבע לחזור ללקוח ב-${fmtDate(c.follow_up_date!)}.`);
    if (broken) reasons.push(unmet && unmet.paid > 0
      ? `הובטחו ${money(unmet.p.amount)} עד ${fmtDate(unmet.p.due_date)}, ועד עכשיו נקלטו רק ${money(unmet.paid)}.`
      : `הלקוח הבטיח לשלם${unmet ? ` ${money(unmet.p.amount)}` : ''} עד ${fmtDate(promiseDue(s, rules.promiseDays)!.toISOString())}, והתשלום לא נקלט.`);
    else if (legacyPromise) reasons.push('הלקוח הבטיח לשלם, והתשלום עדיין לא נקלט.');
    reasons.push(`החוב הפתוח הוותיק ביותר מ-${fmtDate(oldest.doc_date)} (לפני ${age} ימים). יתרה לתשלום: ${money(s.billableTotal)}.`);
    if (late > 0) reasons.push(oldest.due_date ? `מועד הפירעון עבר לפני ${late} ימים (${fmtDate(oldest.due_date)}).`
      : s.avgDaysToPay !== undefined ? `בדרך כלל הלקוח משלם תוך ${s.avgDaysToPay} ימים, ועכשיו הוא מאחר ב-${late} ימים מעבר לזה.`
      : `תנאי התשלום (${r.terms} ימים) עברו לפני ${late} ימים.`);
    if (preDue) reasons.push(oldest.due_date ? `מועד הפירעון בעוד ${dueIn} ימים, זה זמן טוב להזכיר.` : `הלקוח משלם בדרך כלל סביב ה-${usualDay} לחודש, זה זמן טוב להזכיר.`);
    if (!s.lastPayment) reasons.push('עדיין לא נקלט אף תשלום מהלקוח.');
    if (s.asked > 0) reasons.push(`${s.asked === 1 ? 'נשלחה פנייה אחת' : `נשלחו ${s.asked} פניות`} מאז התשלום האחרון${s.lastReminder ? `, האחרונה ב-${fmtDate(localDay(s.lastReminder))}` : ''}.`);
    if (s.disputes.length) reasons.push('חשבוניות שנמצאות בבירור לא נכללות בסכום ובהודעה.');
    const note = lastNote.get(c.id);
    if (note) reasons.push(`תיעוד אחרון (${fmtDate(localDay(note.created_at))}): ${note.body!.length > 120 ? note.body!.slice(0, 120) + '…' : note.body}`);

    let channel: Task['channel'] = level === 3 ? 'call' : mobileOf(c) ? 'whatsapp' : c.email ? 'email' : 'call';
    if (level === 3 && !(c.phone || c.contact_phone || c.phone2)) channel = c.email ? 'email' : 'call';
    tasks.push({ summary: s, level, channel, reasons, dueFollow, broken, late, agentId: c.agent_id ?? null });
  }
  // סדר ברור: קודם מה שסוכם עם הלקוח, אחר כך הסכום. בלי ציון נסתר
  const first = (x: Task) => (x.broken ? 2 : x.dueFollow ? 1 : 0);
  return tasks.sort((a, b) => first(b) - first(a) || b.summary.billableTotal - a.summary.billableTotal);
}

// ---------- מסך העבודה היומי ----------

export type WorkTag = 'due_today' | 'broken' | 'contact' | 'silent' | 'neglected' | 'dispute' | 'overdue' | 'escalate';
export interface Work {
  id: string; summary: Summary; tags: WorkTag[]; task?: Task;
  why: string[]; action: string;
  /** ימים מאז הפנייה האחרונה. Infinity = לא תועדה פנייה */ quiet: number;
}
/** סדר הדחיפות, מהדחוף ביותר */
export const TAG_ORDER: WorkTag[] = ['broken', 'overdue', 'due_today', 'escalate', 'neglected', 'dispute', 'silent', 'contact'];
export type WorkSort = 'urgency' | 'amount' | 'quiet' | 'type';

/** פריט אחד לכל לקוח, עם כל הסיבות שלו, כדי שאותו לקוח לא יופיע כמה פעמים */
export function dailyWork(db: DB, summaries: Summary[], rules: AgentRules, pending?: Map<string, number>): Work[] {
  const t = today(), iso = t.toISOString().slice(0, 10);
  const tasks = new Map(planToday(db, summaries, rules, pending).map(x => [x.summary.customer.id, x]));
  const out: Work[] = [];
  for (const s of summaries) {
    const c = s.customer;
    if (s.balance <= 0.001 && !s.disputes.length) continue;
    const task = tasks.get(c.id);
    const tags: WorkTag[] = [], why = [...(task?.reasons ?? [])];
    let action = '';
    const act = (x: string) => { if (!action) action = x; };
    const contact = lastContact(s);
    const quiet = contact ? daysBetween(d(localDay(contact)), t) : Infinity;
    const legal = c.handling_status === 'משפטי';
    const snoozed = !!c.snooze_until && d(c.snooze_until) > t;
    const hold = !!pending?.get(c.id);

    if (task?.broken) { tags.push('broken'); act('להתקשר ללקוח, לברר מה עיכב את התשלום ולסכם מועד חדש.'); }
    if (task?.dueFollow && c.follow_up_date && c.follow_up_date < iso && !task.broken) { tags.push('overdue'); act('לחזור ללקוח היום. המועד שנקבע כבר עבר.'); }
    const dueToday = s.promises.find(v => v.state === 'today');
    if (dueToday) {
      tags.push('due_today'); act('לבדוק אם התשלום נקלט. אם לא, המערכת תזכיר מחר לחזור ללקוח.');
      why.unshift(`היום מועד התשלום שהובטח: ${money(dueToday.p.amount)}${dueToday.paid > 0 ? `, מהם נקלטו ${money(dueToday.paid)}` : ''}.`);
    }
    const r = rulesFor(c, rules), late = daysLate(s, r.terms);
    if (task && r.escalateDays > 0 && late >= r.escalateDays && s.asked >= r.callAfter) {
      tags.push('escalate'); act('להעביר את הטיפול לשלב הבא: החלטה של מנהל הגבייה איך ממשיכים.');
      why.push(`החוב בפיגור של ${late} ימים, ו-${s.asked} פניות לא הביאו לתשלום.`);
    }
    if (!legal && !snoozed && !hold && !s.frozen && late > 0 && s.billableTotal >= rules.bigAmount && quiet >= rules.untouchedDays && !waitingForDate(s) && !rules.excluded.includes(c.handling_status ?? '')) {
      tags.push('neglected'); act('ליצור קשר היום ולתעד מה סוכם.');
      why.push(quiet === Infinity ? 'חוב גדול שעדיין לא תועדה בו אף פנייה.' : `חוב גדול שלא טופל ${quiet} ימים.`);
    }
    const stuck = s.disputes.filter(x => (x.due_date ? x.due_date <= iso : daysBetween(d(localDay(x.opened_at)), t) >= 14));
    if (stuck.length) {
      tags.push('dispute'); act('לקדם את הבירור: לבדוק מה חסר ומי מטפל.');
      why.push(stuck.some(x => x.due_date) ? 'מועד היעד לסיום הבירור הגיע.' : 'הבירור פתוח יותר משבועיים בלי מועד יעד.');
    }
    if (task && (c.handling_status === 'אין מענה' || s.asked >= 2)) { tags.push('silent'); act('לנסות בטלפון, או דרך איש קשר אחר.'); }
    if (task) { tags.push('contact'); act(task.level === 3 ? 'להתקשר ולסכם מועד תשלום.' : `לשלוח ${LEVEL_LABEL[task.level]}.`); }
    if (tags.length) out.push({ id: c.id, summary: s, tags, task, why, action, quiet });
  }
  return sortWork(out, 'urgency');
}

export function sortWork(rows: Work[], by: WorkSort): Work[] {
  const rank = (w: Work) => Math.min(...w.tags.map(x => TAG_ORDER.indexOf(x)));
  const amount = (a: Work, b: Work) => b.summary.balance - a.summary.balance;
  const cmp: Record<WorkSort, (a: Work, b: Work) => number> = {
    // תאריך או הבטחה שסוכמו עם הלקוח קודמים, ובתוך כל דרגה הסכום הגבוה קודם
    urgency: (a, b) => rank(a) - rank(b) || amount(a, b),
    amount,
    quiet: (a, b) => (a.quiet === b.quiet ? amount(a, b) : b.quiet - a.quiet),
    type: (a, b) => (a.task?.channel ?? 'z').localeCompare(b.task?.channel ?? 'z') || amount(a, b),
  };
  return [...rows].sort(cmp[by]);
}

export const DEFAULT_WA_2 = `שלום {שם},
זו פנייה נוספת בנוגע ליתרה הפתוחה על סך {יתרה}:
{פירוט}
טרם קיבלנו את התשלום. נבקש להסדיר אותו עד סוף השבוע, או לחזור אלינו לתיאום.
{סוכן}, {עסק}`;
export const DEFAULT_EMAIL_2 = `שלום {שם},

זו פנייה נוספת בנוגע ליתרה הפתוחה על סך {יתרה}:
{פירוט}

טרם קיבלנו את התשלום. נבקש להסדיר אותו עד סוף השבוע, או לחזור אלינו לתיאום מועד.
תשלום אחרון שהתקבל: {תשלום_אחרון}.

בברכה,
{סוכן}, {עסק}`;
export const CALL_SCRIPT = `להתקשר ל{שם}.
יתרה: {יתרה}
{פירוט}
תשלום אחרון: {תשלום_אחרון}
מטרה: לקבל תאריך תשלום מוסכם ולרשום אותו בשדה התאריך.`;

export function messageFor(task: Task, channel: 'whatsapp' | 'email' | 'call', get: (k: string, def?: string) => string, agentName: string) {
  const biz = get('business_name');
  const lvl2 = task.level >= 2;
  if (channel === 'call') return { subject: '', body: fillTemplate(CALL_SCRIPT, task.summary, agentName, biz) };
  if (channel === 'whatsapp') {
    const tpl = lvl2 ? get('tpl_wa_2', DEFAULT_WA_2) : get('tpl_wa', DEFAULT_WA);
    return { subject: '', body: fillTemplate(tpl, task.summary, agentName, biz) };
  }
  const tpl = lvl2 ? get('tpl_email_2', DEFAULT_EMAIL_2) : get('tpl_email', DEFAULT_EMAIL);
  return { subject: fillTemplate(get('tpl_email_subject', 'תזכורת: יתרה פתוחה בסך {יתרה}'), task.summary, agentName, biz), body: fillTemplate(tpl, task.summary, agentName, biz) };
}
