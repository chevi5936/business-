// פעולות טיפול שחוזרות בכמה מסכים. בשרת הזהות, הזמנים והיומן נרשמים לבד; בהדגמה אין שרת, ולכן רושמים כאן.
import { isDemo, store } from './store';
import { d, DAY, fmtDate, money, today, type Summary } from './calc';
import { localDay } from './promises';
import type { Customer, Dispute, DisputeReason, PayPromise, PromiseSource } from './types';
import type { Ctx } from './useDb';
import { t } from './i18n';

const now = () => new Date().toISOString();
const log = (ctx: Ctx, c: { id: string }, row: Record<string, unknown>) => store.insert('activities', [{ customer_id: c.id, created_by: ctx.me.email || ctx.me.label, created_at: now(), ...row }]);

/** עדכון סטטוס ותאריך חזרה, עם רישום ביומן */
export async function patchCare(ctx: Ctx, c: Customer, patch: { handling_status?: string; follow_up_date?: string | null }) {
  const p = Object.fromEntries(Object.entries(patch).filter(([k, v]) => (v ?? null) !== ((c as unknown as Record<string, unknown>)[k] ?? null)));
  if (!Object.keys(p).length) return;
  await store.update('customers', c.id, p);
  if (!isDemo) return;
  if ('handling_status' in p) await log(ctx, c, { kind: 'status', old_value: c.handling_status, new_value: p.handling_status });
  if ('follow_up_date' in p) await log(ctx, c, { kind: 'follow_up', old_value: c.follow_up_date, new_value: p.follow_up_date });
}

export async function addPromise(ctx: Ctx, c: Customer, x: { amount: number; due_date: string; source: PromiseSource; note?: string }) {
  if (!ctx.db.oldServer) await store.insert('promises', [{ customer_id: c.id, amount: x.amount, due_date: x.due_date, source: x.source, note: x.note || null, taken_by: ctx.me.email || ctx.me.label, created_at: now() }]);
  // הסטטוס והתאריך נשארים מעודכנים גם במקום שבו מסתכלים רק עליהם
  await patchCare(ctx, c, { handling_status: 'הובטח תשלום', follow_up_date: x.due_date });
}

export async function cancelPromise(ctx: Ctx, p: PayPromise, reason: string) {
  await store.update('promises', p.id, { cancelled_at: now(), cancel_reason: reason, ...(isDemo ? { cancelled_by: ctx.me.label } : {}) });
  const c = ctx.db.customers.find(x => x.id === p.customer_id);
  const other = ctx.db.promises.some(x => x.customer_id === p.customer_id && x.id !== p.id && !x.cancelled_at);
  // בלי הבטחה פעילה אין על מה לחכות: הלקוח חוזר לטיפול הרגיל
  if (c && !other && c.handling_status === 'הובטח תשלום') await patchCare(ctx, c, { handling_status: 'דורש טיפול נוסף', follow_up_date: c.follow_up_date === p.due_date ? null : c.follow_up_date });
}

export interface NewDispute { debt_id: string | null; debt_ref: string | null; reason: DisputeReason; amount: number | null; description: string; doc_link: string | null; owner: string | null; due_date: string | null }
export async function openDispute(ctx: Ctx, c: Customer, x: NewDispute) {
  const me = ctx.me.email || ctx.me.label;
  await store.insert('disputes', [{ ...x, customer_id: c.id, owner: x.owner ?? me, status: 'open', opened_by: me, opened_at: now() }]);
  if (isDemo) await log(ctx, c, { kind: 'dispute', new_value: 'open', body: x.description });
}
export async function updateDispute(ctx: Ctx, x: Dispute, patch: Partial<Dispute>) {
  await store.update('disputes', x.id, { ...patch, ...(isDemo && patch.status ? { closed_at: patch.status === 'resolved' ? now() : null, closed_by: patch.status === 'resolved' ? ctx.me.label : null } : {}) });
  if (isDemo && patch.status && patch.status !== x.status) await log(ctx, { id: x.customer_id }, { kind: 'dispute', old_value: x.status, new_value: patch.status, body: patch.resolution ?? null });
  // הבירור האחרון נסגר: הלקוח חוזר לתהליך הגבייה גם אם סומן ידנית כמחלוקת
  const c = ctx.db.customers.find(y => y.id === x.customer_id);
  const more = ctx.db.disputes.some(y => y.customer_id === x.customer_id && y.id !== x.id && y.status !== 'resolved');
  if (patch.status === 'resolved' && c && !more && c.handling_status === 'יש מחלוקת על החוב') await patchCare(ctx, c, { handling_status: 'דורש טיפול נוסף' });
}

/** בדיקה ברגע השליחה. מחזיר סיבה לא לשלוח, או null */
export async function blockedNow(s: Summary): Promise<string | null> {
  const { payments, reminders } = await store.latest(s.customer.id);
  const known = Math.round(s.totalPaid * 100), fresh = Math.round(payments.reduce((a, p) => a + p.amount, 0) * 100);
  if (known !== fresh) return t('send.paid_meanwhile', { amount: money((fresh - known) / 100) });
  const day = localDay(now());
  const last = reminders.filter(r => r.channel !== 'call' && localDay(r.sent_at) === day).sort((a, b) => b.sent_at.localeCompare(a.sent_at))[0];
  if (last) return t('send.already_today', { time: new Date(last.sent_at).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) });
  return null;
}

/** בודק ואז פותח וואטסאפ או מייל. החלון נפתח מיד בלחיצה, אחרת הדפדפן חוסם אותו */
export async function sendChecked(s: Summary, channel: 'whatsapp' | 'email', url: string): Promise<string | null> {
  const w = channel === 'whatsapp' ? window.open('', '_blank') : null;
  try {
    const stop = await blockedNow(s);
    if (stop) { w?.close(); return stop; }
  } catch (e) { w?.close(); throw e; }
  if (w) { w.opener = null; w.location.href = url; } else if (channel === 'whatsapp') return t('send.popup_blocked'); else window.location.href = url;
  return null;
}

/** דילוג על שישי ושבת */
export const inDays = (n: number) => {
  const x = new Date(today().getTime() + n * DAY);
  while (x.getUTCDay() === 5 || x.getUTCDay() === 6) x.setTime(x.getTime() + DAY);
  return x.toISOString().slice(0, 10);
};
export const isPast = (day: string) => d(day) < today();
export { fmtDate };
