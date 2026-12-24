// בדיקת נתונים: מה חסר או לא עקבי. רק מציג, לא מתקן כלום.
import type { DB } from './types';
import { d, DAY, intlPhone, isoDay, mobileOf, money, round, sum, today, type Summary } from './calc';
import { localDay } from './promises';

export interface Finding { id: string; title: string; detail: string; customers: string[]; tone: 'bad' | 'warn' | 'info' }

export function lastImport(db: DB) {
  return db.import_runs.filter(r => r.status === 'done' && r.kind !== 'bank').sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
}

export function checkData(db: DB, summaries: Summary[]): Finding[] {
  const out: Finding[] = [], now = isoDay(today());
  const add = (id: string, tone: Finding['tone'], title: string, detail: string, rows: string[]) => { if (rows.length) out.push({ id, tone, title, detail, customers: [...new Set(rows)] }); };
  const debtors = summaries.filter(s => s.balance > 0.001);
  const ids = (l: Summary[]) => l.map(s => s.customer.id);

  add('gap', 'bad', 'היתרה שונה מסכום החשבוניות הפתוחות', 'בדרך כלל בגלל זיכוי או תשלום שנרשם בסכום שלילי. היתרה עצמה נשארת כפי שנקלטה מחשבשבת, אבל פירוט החשבוניות לא מדויק. כדאי לבדוק מול הנהלת החשבונות.',
    ids(summaries.filter(s => Math.abs(round(sum(s.openDebts.map(x => x.remaining))) - Math.max(0, s.balance)) > 0.01)));
  add('contact', 'warn', 'אין דרך לפנות ללקוח', 'יש חוב פתוח, ואין נייד או כתובת מייל.', ids(debtors.filter(s => !mobileOf(s.customer) && !s.customer.email)));
  add('agent', 'warn', 'חוב פתוח בלי סוכן אחראי', 'הלקוח לא יופיע אצל אף סוכן.', ids(debtors.filter(s => !s.customer.agent_id)));
  add('key', 'warn', 'חסר מספר חשבון בחשבשבת', 'בלי מספר חשבון, נתונים חדשים מחשבשבת לא ייכנסו לכרטיס.', db.customers.filter(c => !c.account_key).map(c => c.id));
  add('future', 'warn', 'מסמכים עם תאריך עתידי', 'ייתכן שהתאריך הוקלד לא נכון.', [...db.debts.filter(x => x.doc_date > now).map(x => x.customer_id), ...db.payments.filter(x => x.pay_date > now).map(x => x.customer_id)]);
  const by = new Map<string, string[]>();
  for (const c of db.customers) { const m = mobileOf(c); if (m) { const k = intlPhone(m); by.set(k, [...(by.get(k) ?? []), c.id]); } }
  add('phone', 'info', 'אותו נייד אצל כמה לקוחות', 'ייתכן שזה אותו לקוח בשני כרטיסים, או איש קשר משותף.', [...by.values()].filter(x => x.length > 1).flat());
  add('stale', 'info', 'סטטוס טיפול שלא תואם את היתרה', 'הסטטוס הוא "שולם" אבל עדיין יש חוב פתוח.', ids(debtors.filter(s => s.customer.handling_status === 'שולם')));
  const last = lastImport(db);
  if (last && (today().getTime() - d(localDay(last.started_at)).getTime()) / DAY > 7) out.unshift({ id: 'old', tone: 'bad', title: 'הנתונים מחשבשבת לא עודכנו יותר משבוע', detail: 'ייתכן שלקוחות כבר שילמו, והתשלום עדיין לא מופיע כאן. מומלץ לייבא דוח עדכני לפני ששולחים תזכורות.', customers: [] });
  return out;
}
export const gapOf = (s: Summary) => money(round(sum(s.openDebts.map(x => x.remaining)) - s.balance));
