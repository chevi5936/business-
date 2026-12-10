// הסוכן החכם: מחליט כל יום למי לשלוח תזכורת, באיזה טון ובאיזה ערוץ, ומסביר למה
import type { DB } from './types';
import { normStatus } from './types';
import { brokenPromise, GRADE_LABEL, type Risk } from './insights';
import { d, DAY, DEFAULT_EMAIL, DEFAULT_WA, fillTemplate, fmtDate, money, today, type Summary } from './calc';

export interface AgentRules {
  cooldownDays: number;      // לא להציק: מינימום ימים בין תזכורות
  promiseDays: number;       // "הבטיח לשלם": כמה ימים לחכות לפני מעקב
  minAmount: number;         // לא להזכיר על סכומים קטנים מזה
  defaultTerms: number;      // תנאי תשלום ללקוח בלי היסטוריה (ימים)
  preReminderDays: number;   // תזכורת עדינה כמה ימים לפני היום שבו הלקוח בד"כ משלם
  excluded: string[];        // סטטוסי טיפול שהסוכן לא נוגע בהם
}
export const DEFAULT_RULES: AgentRules = {
  cooldownDays: 7, promiseDays: 4, minAmount: 50, defaultTerms: 30, preReminderDays: 2,
  excluded: ['משפטי', 'יש מחלוקת על החוב', 'הסדר תשלומים', 'שולם'],
};

export type Level = 1 | 2 | 3;
export const LEVEL_LABEL: Record<Level, string> = { 1: 'תזכורת עדינה', 2: 'תזכורת תקיפה', 3: 'שיחה טלפונית' };

export interface Task {
  summary: Summary;
  level: Level;
  channel: 'whatsapp' | 'email' | 'call';
  reasons: string[];
  score: number;
  agentId: string | null;
}

export function readRules(get: (k: string, def?: string) => string): AgentRules {
  try { const r: AgentRules = { ...DEFAULT_RULES, ...JSON.parse(get('agent_rules', '{}')) }; return { ...r, excluded: r.excluded.map(normStatus) }; } catch { return DEFAULT_RULES; }
}

export function planToday(db: DB, summaries: Summary[], rules: AgentRules, risks?: Map<string, Risk>): Task[] {
  const t = today();
  const tasks: Task[] = [];
  for (const s of summaries) {
    const c = s.customer;
    if (s.balance < rules.minAmount || !s.openDebts.length) continue;
    if (rules.excluded.includes(c.handling_status ?? '')) continue;
    if (c.snooze_until && d(c.snooze_until) > t) continue;

    const daysSinceReminder = s.lastReminder ? Math.floor((t.getTime() - d(s.lastReminder).getTime()) / DAY) : Infinity;
    const wait = c.handling_status === 'הובטח תשלום' ? rules.promiseDays : rules.cooldownDays;
    // תאריך החזרה שהסוכן קבע הגיע: תמיד במשימות היום
    const dueFollow = !!c.follow_up_date && d(c.follow_up_date) <= t;
    if (daysSinceReminder < wait && !dueFollow) continue;

    const oldest = s.openDebts[0];
    const ageFrom = oldest.due_date ?? oldest.doc_date;
    const age = Math.floor((t.getTime() - d(ageFrom).getTime()) / DAY);
    const expected = s.avgDaysToPay !== undefined ? Math.max(s.avgDaysToPay, 7) : rules.defaultTerms;
    const late = age - expected;

    // יום התשלום הרגיל מתקרב?
    const usualDay = s.habit.match(/סביב ה-(\d+)/)?.[1];
    let preDue = false;
    if (usualDay) {
      const diff = (Number(usualDay) - t.getDate() + 31) % 31;
      preDue = diff > 0 && diff <= rules.preReminderDays;
    }
    if (late <= 0 && !preDue && c.handling_status !== 'הובטח תשלום' && !dueFollow) continue;

    const lastPay = s.lastPayment ? d(s.lastPayment) : new Date(0);
    const since = db.reminders.filter(r => r.customer_id === c.id && d(r.sent_at) > lastPay).length;
    let level = Math.min(3, since + 1) as Level;
    if (late <= 0) level = 1;
    if (brokenPromise(s, rules.promiseDays) && level < 3) level = (level + 1) as Level;

    const reasons: string[] = [];
    if (dueFollow) reasons.push(`נקבע לחזור ללקוח ב-${fmtDate(c.follow_up_date!)}.`);
    reasons.push(`חוב פתוח ותיק מ-${fmtDate(oldest.doc_date)} (${age} ימים), יתרה ${money(s.balance)}.`);
    if (late > 0) reasons.push(s.avgDaysToPay !== undefined
      ? `בד"כ סוגר חוב תוך ~${s.avgDaysToPay} ימים, ועכשיו באיחור של ${late} ימים.`
      : `עבר את תנאי התשלום (${rules.defaultTerms} ימים) ב-${late} ימים.`);
    if (preDue) reasons.push(`בד"כ משלם סביב ה-${usualDay} לחודש, אז זה זמן טוב להזכיר.`);
    const broken = brokenPromise(s, rules.promiseDays);
    if (broken) reasons.push('הבטיח לשלם ולא עמד בהבטחה: כדאי לעלות דרגה.');
    else if (c.handling_status === 'הובטח תשלום') reasons.push('הבטיח לשלם ועוד לא שילם: מעקב.');
    const risk = risks?.get(c.id);
    if (risk && risk.grade !== 'A') reasons.push(`דירוג סיכון ${risk.grade} (${GRADE_LABEL[risk.grade]}): ${risk.reasons.filter(x => !reasons.includes(x) && !x.includes('הבטיח')).slice(0, 2).join(' ')}`);
    if (since > 0) reasons.push(`נשלחו ${since} תזכורות מאז התשלום האחרון${s.lastReminder ? `, האחרונה ב-${fmtDate(s.lastReminder)}` : ''}.`);
    if (!s.lastPayment) reasons.push('לא שילם אף פעם.');

    let channel: Task['channel'] = level === 3 ? 'call' : c.phone ? 'whatsapp' : c.email ? 'email' : 'call';
    if (level === 3 && !c.phone) channel = c.email ? 'email' : 'call';

    const score = s.balance / 500 + Math.max(late, 0) / 7 + level * 2 + (c.handling_status === 'הובטח תשלום' ? 3 : 0) + (preDue ? 1 : 0) + (dueFollow ? 5 : 0) + (risks?.get(c.id)?.score ?? 0) / 10;
    tasks.push({ summary: s, level, channel, reasons, score, agentId: c.agent_id ?? null });
  }
  return tasks.sort((a, b) => b.score - a.score);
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
מטרה: לקבל תאריך תשלום מוסכם ולרשום אותו בהערות.`;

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
