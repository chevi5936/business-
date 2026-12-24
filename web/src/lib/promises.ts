// הבטחות תשלום: המצב נקבע רק לפי תשלומים שנקלטו בפועל. "הלקוח אמר ששילם" לא משנה כלום.
import type { PayPromise, Payment } from './types';

export type PromiseState = 'open' | 'today' | 'kept' | 'late' | 'partial' | 'broken' | 'cancelled';
export interface PromiseView {
  p: PayPromise; state: PromiseState; paid: number; paidAt?: string;
  /** ניתנה הבטחה חדשה אחרי שהמועד הזה עבר. מאותו יום ההבטחה הזו היא היסטוריה בלבד */ replaced?: string;
}

const DAY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' });
export const localDay = (at: string) => (at.length <= 10 ? at : DAY_FMT.format(new Date(at)));

/**
 * כל תשלום נספר פעם אחת בלבד, וקודם להבטחה שמועדה מוקדם יותר.
 * תשלום שייך להבטחה אם תאריכו מיום ההבטחה והלאה, ולא היה רשום במערכת כבר לפני שניתנה.
 */
export function promiseViews(promises: PayPromise[], payments: Payment[], todayIso = DAY_FMT.format(new Date())): PromiseView[] {
  const views: PromiseView[] = promises.map(p => ({ p, state: 'open', paid: 0 }));
  const live = views.filter(v => !v.p.cancelled_at).sort((a, b) => a.p.due_date.localeCompare(b.p.due_date) || a.p.created_at.localeCompare(b.p.created_at));
  for (const v of live) v.replaced = live.map(x => localDay(x.p.created_at)).filter(x => x > v.p.due_date).sort()[0];
  const pays = payments.filter(x => x.amount > 0).slice().sort((a, b) => a.pay_date.localeCompare(b.pay_date));
  for (const pay of pays) {
    let left = pay.amount;
    for (const v of live) {
      if (left <= 0.001) break;
      const made = localDay(v.p.created_at);
      if (pay.pay_date < made || (pay.pay_date === made && pay.created_at && Date.parse(pay.created_at) < Date.parse(v.p.created_at))) continue;
      if (v.replaced && pay.pay_date >= v.replaced) continue; // התשלום שייך להבטחה החדשה
      const need = v.p.amount - v.paid;
      if (need <= 0.001) continue;
      const take = Math.min(left, need);
      v.paid = Math.round((v.paid + take) * 100) / 100;
      left -= take;
      if (v.p.amount - v.paid <= 0.001) v.paidAt = pay.pay_date;
    }
  }
  for (const v of views) {
    v.state = v.p.cancelled_at ? 'cancelled'
      : v.paidAt ? (v.paidAt <= v.p.due_date ? 'kept' : 'late')
      : v.p.due_date > todayIso ? 'open'
      : v.p.due_date === todayIso ? 'today'
      : v.paid > 0 ? 'partial' : 'broken';
  }
  return views.sort((a, b) => b.p.due_date.localeCompare(a.p.due_date));
}

export const isWaiting = (v: PromiseView) => v.state === 'open' || v.state === 'today';
/** המועד עבר, התשלום לא נקלט במלואו, ולא סוכם מועד חדש */
export const isUnmet = (v: PromiseView) => !v.replaced && (v.state === 'broken' || v.state === 'partial');
