// התאמת תנועות בנק ללקוחות ולחשבוניות. הכול הצעות: שום תשלום לא נרשם מכאן, ושום דבר לא נשלח לחשבשבת.
import { toDate, toNumber, type Cell } from './excel';
import { d, DAY, money, round, sum, type OpenDebt, type Summary } from './calc';
import type { BankMatch, BankTx, Confidence, DB } from './types';

export const BANK_FIELDS: { key: string; label: string; required?: boolean; guess: string[] }[] = [
  { key: 'date', label: 'תאריך', required: true, guess: ['תאריך ערך', 'יום ערך', 'תאריך'] },
  { key: 'amount', label: 'סכום זכות', required: true, guess: ['זכות', 'סכום זכות', 'בזכות', 'סכום'] },
  { key: 'description', label: 'תיאור התנועה', guess: ['תיאור', 'פרטים', 'הפעולה', 'סוג תנועה'] },
  { key: 'ref', label: 'אסמכתא', guess: ['אסמכתא', 'אסמכתה'] },
  { key: 'payer_name', label: 'שם המעביר', guess: ['שם המעביר', 'לטובת', 'שם המשלם', 'מוטב'] },
  { key: 'payer_account', label: 'חשבון המעביר', guess: ['חשבון המעביר', 'מספר חשבון', 'חשבון נגדי'] },
];
const txt = (v: Cell | undefined) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());

export interface BankPlan { rows: Omit<BankTx, 'id'>[]; known: number; skipped: number; bad: number }
/** רק תנועות זכות. שורה זהה שמופיעה פעמיים בקובץ נשמרת פעמיים, אבל ייבוא חוזר של אותו קובץ לא מכפיל */
export function planBank(data: Cell[][], map: Record<string, number | undefined>, db: DB): BankPlan {
  const have = new Set(db.bank_tx.map(x => x.fingerprint)), seen = new Map<string, number>();
  const plan: BankPlan = { rows: [], known: 0, skipped: 0, bad: 0 };
  const at = (r: Cell[], k: string) => (map[k] === undefined ? undefined : r[map[k]!]);
  for (const r of data) {
    const date = toDate(at(r, 'date') ?? null), amount = toNumber(at(r, 'amount') ?? null);
    if (!r.some(c => txt(c))) continue;
    if (!date) { plan.bad++; continue; }
    if (!amount || amount <= 0) { plan.skipped++; continue; }
    const x = { tx_date: date, amount: round(amount), description: txt(at(r, 'description')) || null, ref: txt(at(r, 'ref')) || null, payer_name: txt(at(r, 'payer_name')) || null, payer_account: txt(at(r, 'payer_account')) || null };
    const base = [x.tx_date, x.amount, x.description, x.ref, x.payer_name, x.payer_account].join('|');
    const n = (seen.get(base) ?? 0) + 1; seen.set(base, n);
    const fingerprint = `${base}|${n}`;
    if (have.has(fingerprint)) { plan.known++; continue; }
    plan.rows.push({ ...x, fingerprint, status: 'new' });
  }
  return plan;
}

export interface Split { debt_id: string | null; ref: string | null; amount: number }
export interface Suggestion { customerId: string; confidence: Exclude<Confidence, 'manual'>; reasons: string[]; splits: Split[] }

const STOP = new Set(['בעמ', 'בע', 'מ', 'חברה', 'חברת', 'שיווק', 'ובניו', 'את', 'של', 'העברה', 'זיכוי', 'מאת', 'ltd', 'דוגמה']);
const words = (s: string) => s.toLowerCase().replace(/["'״׳`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(w => w.length > 1 && !STOP.has(w));

/** על אילו חשבוניות מציעים לשייך: אסמכתא שמופיעה בתנועה, אחר כך סכום מדויק, אחר כך רצף מהישנה לחדשה */
export function proposeSplits(amount: number, open: OpenDebt[], refs: Set<string>): { splits: Split[]; how: string | null } {
  const mk = (x: OpenDebt, a = x.remaining): Split => ({ debt_id: x.id, ref: x.ref ?? null, amount: round(a) });
  const named = open.filter(x => x.ref && refs.has(x.ref.toLowerCase()));
  if (named.length && Math.abs(sum(named.map(x => x.remaining)) - amount) < 0.01) return { splits: named.map(x => mk(x)), how: 'הסכום שווה בדיוק לחשבוניות שצוינו בתנועה' };
  const exact = open.filter(x => Math.abs(x.remaining - amount) < 0.01);
  if (exact.length === 1) return { splits: [mk(exact[0])], how: `הסכום שווה בדיוק ליתרת חשבונית ${exact[0].ref ?? ''}`.trim() };
  let run = 0;
  for (let i = 0; i < open.length && run < amount + 0.01; i++) {
    run = round(run + open[i].remaining);
    if (i > 0 && Math.abs(run - amount) < 0.01) return { splits: open.slice(0, i + 1).map(x => mk(x)), how: `הסכום שווה בדיוק ל-${i + 1} החשבוניות הוותיקות יחד` };
  }
  // תשלום חלקי או סכום לא מוכר: מציעים מהישנה לחדשה, בלי לטעון שזו התאמה בסכום
  const splits: Split[] = [];
  let left = amount;
  for (const x of [...named, ...open.filter(y => !named.includes(y))]) { if (left <= 0.01) break; const a = Math.min(left, x.remaining); splits.push(mk(x, a)); left = round(left - a); }
  if (left > 0.01) splits.push({ debt_id: null, ref: null, amount: left });
  return { splits, how: null };
}

/** הצעות התאמה לתנועה אחת. כשיש כמה אפשרויות שקולות, כולן מסומנות כוודאות נמוכה ולא נבחרת אף אחת */
export function suggest(tx: BankTx, db: DB, summaries: Summary[]): Suggestion[] {
  const text = [tx.description, tx.ref, tx.payer_name].filter(Boolean).join(' ');
  const said = new Set(words(text));
  const tokens = new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const byAccount = new Set(tx.payer_account ? db.bank_matches.filter(m => m.status === 'approved' && db.bank_tx.find(x => x.id === m.bank_tx_id)?.payer_account === tx.payer_account).map(m => m.customer_id) : []);
  const found: (Suggestion & { strong: boolean; exact: boolean })[] = [];
  for (const s of summaries) {
    const c = s.customer, reasons: string[] = [];
    let strong = false, named = false;
    if (byAccount.has(c.id)) { strong = true; reasons.push('העברה קודמת מאותו חשבון בנק שויכה ללקוח הזה.'); }
    if (c.account_key && c.account_key.length >= 4 && tokens.has(c.account_key.toLowerCase())) { strong = true; reasons.push(`מספר החשבון ${c.account_key} מופיע בתנועה.`); }
    const nameWords = words(c.name);
    if (nameWords.length && nameWords.every(w => said.has(w)) && (nameWords.length > 1 || nameWords[0].length > 3)) { named = true; reasons.push('שם הלקוח מופיע בתנועה.'); }
    const refs = s.openDebts.filter(x => x.ref && x.ref.length >= 4 && tokens.has(x.ref.toLowerCase()));
    if (refs.length) reasons.push(`מספר החשבונית ${refs.map(x => x.ref).join(', ')} מופיע בתנועה.`);
    if (s.balance <= 0.001 && !strong && !named) continue;
    const { splits, how } = proposeSplits(tx.amount, s.openDebts, tokens);
    const balance = Math.abs(s.balance - tx.amount) < 0.01;
    if (how) reasons.push(`${how}.`); else if (balance) reasons.push('הסכום שווה בדיוק ליתרת הלקוח.');
    if (!strong && !named && !refs.length && !how && !balance) continue;
    const exact = !!how || balance;
    if (!exact) reasons.push(tx.amount < s.balance ? `התשלום חלקי: היתרה היא ${money(s.balance)}.` : `הסכום גבוה מהיתרה (${money(s.balance)}).`);
    const id = strong || refs.length > 0;
    found.push({ customerId: c.id, strong: id || named, exact, confidence: id && exact ? 'high' : (id || (named && exact)) ? 'medium' : 'low', reasons, splits });
  }
  const order = { high: 0, medium: 1, low: 2 };
  found.sort((a, b) => order[a.confidence] - order[b.confidence] || Number(b.exact) - Number(a.exact) || b.reasons.length - a.reasons.length);
  const rivals = found.filter(x => x.confidence === found[0].confidence && x.confidence !== 'low');
  if (rivals.length > 1) for (const x of rivals) { x.confidence = 'low'; x.reasons.push('יש יותר מלקוח אחד שמתאים, ולכן צריך לבחור ידנית.'); }
  return found.slice(0, 5).map(({ customerId, confidence, reasons, splits }) => ({ customerId, confidence, reasons, splits }));
}

export interface BankState { matched: number; left: number; live: BankMatch[] }
export function bankState(tx: BankTx, matches: BankMatch[]): BankState {
  const live = matches.filter(m => m.bank_tx_id === tx.id && m.status === 'approved');
  const matched = round(sum(live.map(m => m.amount)));
  return { matched, left: round(tx.amount - matched), live };
}

/**
 * סכומים שאושרו מהבנק ועדיין לא נקלטו כתשלום מחשבשבת, לפי לקוח.
 * נחשב נקלט כשיש ללקוח תשלום באותו סכום, עד 10 ימים מתאריך ההעברה. כל תשלום סוגר העברה אחת בלבד.
 */
export function pendingBank(db: DB): Map<string, number> {
  const out = new Map<string, number>(), used = new Set<string>();
  const byTx = new Map<string, { customer: string; tx: BankTx; amount: number }>();
  const txs = new Map(db.bank_tx.map(x => [x.id, x]));
  for (const m of db.bank_matches) {
    const tx = txs.get(m.bank_tx_id);
    if (m.status !== 'approved' || !tx) continue;
    const k = `${m.bank_tx_id}|${m.customer_id}`, x = byTx.get(k) ?? { customer: m.customer_id, tx, amount: 0 };
    x.amount = round(x.amount + m.amount); byTx.set(k, x);
  }
  for (const x of [...byTx.values()].sort((a, b) => a.tx.tx_date.localeCompare(b.tx.tx_date))) {
    const at = d(x.tx.tx_date).getTime();
    const pay = db.payments.find(p => !used.has(p.id) && p.customer_id === x.customer && Math.abs(p.amount - x.amount) < 0.01 && Math.abs(d(p.pay_date).getTime() - at) <= 10 * DAY);
    if (pay) used.add(pay.id); else out.set(x.customer, round((out.get(x.customer) ?? 0) + x.amount));
  }
  return out;
}
