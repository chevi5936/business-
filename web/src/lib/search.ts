import type { Customer } from './types';

/** חיפוש לקוח אחיד לכל המסכים: שם, מפתח חשבון, איש קשר, עיר או טלפון (עם או בלי מקפים) */
export function matchCustomer(c: Customer, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  if ([c.name, c.account_key, c.contact_name, c.city].some(v => (v ?? '').toLowerCase().includes(t))) return true;
  const digits = t.replace(/\D/g, '');
  return digits.length >= 3 && /^[\d\s()+.-]+$/.test(t) && [c.phone, c.phone2, c.contact_phone].some(v => (v ?? '').replace(/\D/g, '').includes(digits));
}
