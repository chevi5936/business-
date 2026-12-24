// תכנון הייבוא מחשבשבת. שום דבר לא נכתב כאן: מחשבים מה ייכנס, מציגים למשתמש, ורק אז מבצעים.
import { toDate, toNumber, type Cell } from './excel';
import { round, sum, today, type Summary } from './calc';
import type { Customer, DB, Debt, Payment, Table } from './types';

export type Kind = 'ledger' | 'debts' | 'payments' | 'balances' | 'customers';
export interface FieldDef { key: string; label: string; required?: boolean; guess: string[] }

export const KINDS: { id: Kind; label: string; help: string; fields: FieldDef[] }[] = [
  {
    id: 'ledger', label: 'כרטסת לקוחות (חובה/זכות)',
    help: 'דוח "כרטסת הנהלת חשבונות" מחשבשבת, כמו שהוא יוצא לאקסל (מקובץ לפי לקוח, עם יתרת פתיחה ושורות סה"כ). המערכת מזהה את המבנה לבד: כל שורת חובה נרשמת כחוב וכל שורת זכות כתשלום. אפשר לייבא שוב את הדוח המעודכן כל יום: תנועות שכבר נקלטו לא ייכנסו פעמיים.',
    fields: [
      { key: 'account_key', label: 'מספר חשבון', required: true, guess: ['מפתח חשבון', 'חשבון', 'מפתח'] },
      { key: 'name', label: 'שם חשבון', guess: ['שם חשבון', 'שם'] },
      { key: 'date', label: 'תאריך', required: true, guess: ['תאריך ערך', 'תאריך אסמכתא', 'תאריך'] },
      { key: 'ref', label: 'אסמכתא', guess: ['אסמכתא'] },
      { key: 'details', label: 'פרטים', guess: ['פרטים', 'תיאור'] },
      { key: 'debit', label: 'חובה', guess: ['חובה'] },
      { key: 'credit', label: 'זכות', guess: ['זכות'] },
      { key: 'txid', label: 'מספר תנועה (מונע כפילויות)', guess: ['מספר תנועה'] },
    ],
  },
  {
    id: 'debts', label: 'חשבוניות / חובות',
    help: 'כל שורה היא חשבונית או חוב של לקוח.',
    fields: [
      { key: 'account_key', label: 'מספר חשבון', required: true, guess: ['מפתח חשבון', 'חשבון', 'מפתח'] },
      { key: 'name', label: 'שם לקוח', guess: ['שם חשבון', 'שם לקוח', 'שם'] },
      { key: 'date', label: 'תאריך', required: true, guess: ['תאריך'] },
      { key: 'due', label: 'תאריך פירעון', guess: ['פירעון', 'תאריך ערך'] },
      { key: 'ref', label: 'אסמכתא', guess: ['אסמכתא', 'מספר מסמך'] },
      { key: 'amount', label: 'סכום', required: true, guess: ['סכום', 'סה"כ', 'חובה'] },
      { key: 'details', label: 'תיאור', guess: ['פרטים', 'תיאור'] },
    ],
  },
  {
    id: 'payments', label: 'קבלות / תשלומים',
    help: 'כל שורה היא תשלום שהתקבל מלקוח.',
    fields: [
      { key: 'account_key', label: 'מספר חשבון', required: true, guess: ['מפתח חשבון', 'חשבון', 'מפתח'] },
      { key: 'name', label: 'שם לקוח', guess: ['שם חשבון', 'שם לקוח', 'שם'] },
      { key: 'date', label: 'תאריך', required: true, guess: ['תאריך'] },
      { key: 'amount', label: 'סכום', required: true, guess: ['סכום', 'סה"כ', 'זכות'] },
      { key: 'ref', label: 'אסמכתא', guess: ['אסמכתא', 'מספר קבלה'] },
      { key: 'method', label: 'אמצעי תשלום', guess: ['אמצעי', 'סוג תשלום'] },
    ],
  },
  {
    id: 'balances', label: 'יתרות לקוחות',
    help: 'דוח יתרות מחשבשבת. המערכת משווה כל יתרה ליתרה שבמערכת ומוסיפה שורת "התאמה לחשבשבת" על ההפרש.',
    fields: [
      { key: 'account_key', label: 'מספר חשבון', required: true, guess: ['מפתח חשבון', 'חשבון', 'מפתח'] },
      { key: 'name', label: 'שם', guess: ['שם חשבון', 'שם'] },
      { key: 'balance', label: 'יתרה', required: true, guess: ['יתרה', 'יתרת'] },
      { key: 'phone', label: 'טלפון', guess: ['טלפון', 'נייד'] },
    ],
  },
  {
    id: 'customers', label: 'פרטי לקוחות ושיוך לסוכנים',
    help: 'רשימת חשבונות מחשבשבת או קובץ אקסל משלך: פרטי התקשרות ו/או סוכן. לקוחות קיימים מתעדכנים לפי מספר החשבון, ורק בשדות שיש בהם ערך בקובץ. קובץ שיוך פשוט: שתי עמודות, מספר חשבון ושם סוכן.',
    fields: [
      { key: 'account_key', label: 'מספר חשבון', required: true, guess: ['מפתח חשבון', 'מספר חשבון', 'חשבון', 'מפתח'] },
      { key: 'name', label: 'שם', guess: ['שם חשבון', 'שם לקוח', 'שם'] },
      { key: 'phone', label: 'טלפון ראשי', guess: ['טלפון', 'טל'] },
      { key: 'phone2', label: 'טלפון נוסף', guess: ['טלפון נוסף', 'טלפון 2', 'טל 2'] },
      { key: 'contact_name', label: 'איש קשר', guess: ['איש קשר', 'שם איש קשר'] },
      { key: 'contact_phone', label: 'נייד איש קשר', guess: ['נייד', 'סלולרי'] },
      { key: 'address', label: 'כתובת', guess: ['כתובת'] },
      { key: 'city', label: 'עיר', guess: ['עיר', 'ישוב'] },
      { key: 'email', label: 'דוא"ל', guess: ['מייל', 'דואר', 'email'] },
      { key: 'agent', label: 'סוכן', guess: ['שם סוכן', 'סוכן'] },
      { key: 'tax_id', label: 'ע.מורשה / ח.פ', guess: ["מס' ע.מורשה", 'ע.מורשה', 'ח.פ'] },
      { key: 'sort', label: 'קוד מיון (רק 600–699 = לקוחות)', guess: ['קוד מיון'] },
    ],
  },
];

export type ColumnMap = Record<string, number | undefined>;
type Row = Record<string, unknown>;

export function guessMap(hs: string[], k: Kind): ColumnMap {
  const m: ColumnMap = {};
  for (const f of KINDS.find(x => x.id === k)!.fields) {
    for (const g of f.guess) {
      const i = hs.findIndex((h, ix) => h.trim() === g && !Object.values(m).includes(ix));
      if (i >= 0) { m[f.key] = i; break; }
    }
    if (m[f.key] === undefined) {
      for (const g of f.guess) {
        const i = hs.findIndex((h, ix) => h.includes(g) && !Object.values(m).includes(ix));
        if (i >= 0) { m[f.key] = i; break; }
      }
    }
  }
  return m;
}

export interface ImportInput { kind: Kind; data: Cell[][]; map: ColumnMap; contactsMode?: boolean }
export interface ImportPlan {
  agents: Row[]; customers: Row[]; debts: Row[]; payments: Row[];
  updates: { id: string; patch: Row }[];
  /** שורות שכבר במערכת */ known: number;
  /** שורות זהות לגמרי בתוך אותו קובץ, שנספרות פעם אחת */ repeated: number;
  /** בלי תאריך או סכום תקין */ bad: number;
  /** לקוח חדש בלי שם */ noName: number;
  /** שיוך לסוכן אחר */ moved: number;
  /** תנועות שכבר נקלטו, ובקובץ הסכום או התאריך שלהן אחר */ changed: Changed[];
  /** אותו מספר תנועה רשום אצל לקוח אחר. לא נכנסות בלי בדיקה */ conflicts: { key: string; date: string; amount: number }[];
}
export interface Changed { table: 'debts' | 'payments'; id: string; customer_id: string; ref: string; before: { date: string; amount: number }; after: { date: string; amount: number } }
export const planSize = (p: ImportPlan) => p.agents.length + p.customers.length + p.debts.length + p.payments.length + p.updates.length;
export const planTotals = (p: ImportPlan) => ({ debts: round(sum(p.debts.map(x => x.amount as number))), payments: round(sum(p.payments.map(x => x.amount as number))) });

const CF = ['name', 'phone', 'phone2', 'contact_name', 'contact_phone', 'address', 'city', 'email'] as const;
const str = (v: Cell) => (v == null ? '' : String(v).trim());
const clean = (v: Cell) => { const t = str(v).replace(/\x7f/g, '').trim(); return t === '-' || t === '0' ? '' : t; };
const uid = () => crypto.randomUUID();

export function planImport({ kind, data, map, contactsMode }: ImportInput, db: DB, summaries: Summary[]): ImportPlan {
  const val = (r: Cell[], key: string): Cell => (map[key] === undefined ? null : r[map[key]!] ?? null);
  const plan: ImportPlan = { agents: [], customers: [], debts: [], payments: [], updates: [], known: 0, repeated: 0, bad: 0, noName: 0, moved: 0, changed: [], conflicts: [] };
  return kind === 'customers' ? planCustomers(plan, data, val, map, !!contactsMode, db) : planMoney(plan, kind, data, val, db, summaries);
}

type Val = (r: Cell[], key: string) => Cell;

function planCustomers(plan: ImportPlan, data: Cell[][], val: Val, map: ColumnMap, contactsMode: boolean, db: DB): ImportPlan {
  const rowsIn = data.filter(r => {
    if (map.sort === undefined) return true;
    const sc = Number(val(r, 'sort'));
    return sc >= 600 && sc < 700;
  });
  const agents = new Map(db.agents.map(a => [a.name, a.id]));
  for (const r of rowsIn) {
    const name = str(val(r, 'agent'));
    if (!name || agents.has(name)) continue;
    const id = uid();
    agents.set(name, id); plan.agents.push({ id, name });
  }
  const extras = new Map<string, Record<string, string>>();
  const seen = new Map<string, number>();
  const list = new Map<string, Record<string, string | null>>();
  for (const r of rowsIn) {
    const key = clean(val(r, 'account_key'));
    if (!key) continue;
    const n = (seen.get(key) ?? 0) + 1; seen.set(key, n);
    if (contactsMode && n > 1) {           // איש קשר נוסף לאותו חשבון
      extras.set(key, { ...extras.get(key), [`איש קשר ${n}`]: [clean(val(r, 'contact_name')), clean(val(r, 'contact_phone')), clean(val(r, 'phone2')), clean(val(r, 'email'))].filter(Boolean).join(' | ') });
      continue;
    }
    // אותו חשבון פעמיים בקובץ: השורה המאוחרת משלימה את הקודמת, ולא נפתח לקוח כפול
    const x: Record<string, string | null> = list.get(key) ?? { account_key: key };
    for (const k of CF) x[k] = clean(val(r, k)) || (x[k] ?? null);   // שדה ריק בקובץ לא מוחק מידע קיים
    if (contactsMode) x.name = null;                                // השם באינדקס כולל לפעמים את איש הקשר
    x.agent_id = agents.get(str(val(r, 'agent'))) ?? x.agent_id ?? null;
    const tax = clean(val(r, 'tax_id'));
    if (tax) extras.set(key, { ...extras.get(key), 'ע.מורשה / ח.פ': tax });
    list.set(key, x);
  }
  const existing = new Map<string, Customer>(db.customers.filter(c => c.account_key).map(c => [c.account_key!, c]));
  for (const [key, x] of list) {
    const c = existing.get(key) as unknown as Row | undefined;
    const ex = extras.get(key);
    if (!c) {
      if (x.name) plan.customers.push({ ...x, id: uid(), handling_status: 'טרם טופל', extra: ex ?? null });
      else plan.noName++;
      continue;
    }
    const patch: Row = {};
    for (const k of CF) if (x[k] && x[k] !== c[k]) patch[k] = x[k];
    if (x.agent_id && x.agent_id !== c.agent_id) { patch.agent_id = x.agent_id; plan.moved++; }
    const cur = (c.extra as Record<string, string> | null) ?? {};
    if (ex && Object.entries(ex).some(([k, v]) => cur[k] !== v)) patch.extra = { ...cur, ...ex };
    if (Object.keys(patch).length) plan.updates.push({ id: c.id as string, patch });
  }
  return plan;
}

function planMoney(plan: ImportPlan, kind: Kind, data: Cell[][], val: Val, db: DB, summaries: Summary[]): ImportPlan {
  const parsed = data.map(r => ({
    account_key: str(val(r, 'account_key')), name: str(val(r, 'name')), phone: str(val(r, 'phone')),
    date: toDate(val(r, 'date')), due: toDate(val(r, 'due')), ref: str(val(r, 'ref')), details: str(val(r, 'details')),
    method: str(val(r, 'method')), amount: toNumber(val(r, 'amount')), debit: toNumber(val(r, 'debit')),
    credit: toNumber(val(r, 'credit')), balance: toNumber(val(r, 'balance')), txid: str(val(r, 'txid')),
  })).filter(x => x.account_key && !/סה"כ|סיכום|יתרת פתיחה/.test(x.details + x.name + x.account_key));

  const byKey = new Map(db.customers.filter(c => c.account_key).map(c => [c.account_key!, c.id]));
  for (const x of parsed) if (!byKey.has(x.account_key)) {
    const id = uid();
    byKey.set(x.account_key, id);
    plan.customers.push({ id, account_key: x.account_key, name: x.name || x.account_key, phone: x.phone || null, handling_status: 'טרם טופל' });
  }

  const sig = (cid: string, dt: string, amt: number, ref: string) => `${cid}|${dt}|${round(amt)}|${ref}`;
  // תנועה עם מספר תנועה מחשבשבת מזוהה לפיו (source = hash:<מספר>); אחרת לפי לקוח+תאריך+סכום+אסמכתא
  const haveD = new Set(db.debts.map(x => x.source?.startsWith('hash:') ? x.source : sig(x.customer_id, x.doc_date, x.amount, x.ref ?? '')));
  const haveP = new Set(db.payments.map(x => x.source?.startsWith('hash:') ? x.source : sig(x.customer_id, x.pay_date, x.amount, x.ref ?? '')));
  const newD = new Set<string>(), newP = new Set<string>();
  // המסמך שכבר קיים עם אותו מספר תנועה, כדי לזהות שינוי שנעשה בחשבשבת אחרי הייבוא הקודם
  const oldD = new Map<string, Debt>(db.debts.filter(x => x.source?.startsWith('hash:')).map(x => [x.source!, x]));
  const oldP = new Map<string, Payment>(db.payments.filter(x => x.source?.startsWith('hash:')).map(x => [x.source!, x]));
  const owner = new Map<string, string>();
  const compare = (table: 'debts' | 'payments', k: string, cid: string, dt: string, amt: number, ref: string) => {
    if (!tx) return;
    const cur = table === 'debts' ? oldD.get(k) : oldP.get(k);
    const holder = cur?.customer_id ?? owner.get(`${table}|${k}`);
    if (holder && holder !== cid) { plan.conflicts.push({ key: tx, date: dt, amount: round(amt) }); return; }
    owner.set(`${table}|${k}`, cid);
    if (!cur) return;
    const date = 'doc_date' in cur ? cur.doc_date : cur.pay_date;
    if (date !== dt || Math.abs(cur.amount - amt) > 0.001) plan.changed.push({ table, id: cur.id, customer_id: cid, ref, before: { date, amount: cur.amount }, after: { date: dt, amount: round(amt) } });
  };
  let tx = '';
  const fresh = (k: string, have: Set<string>, added: Set<string>) => {
    if (have.has(k)) { plan.known++; return false; }
    if (added.has(k)) { plan.repeated++; return false; }
    added.add(k); return true;
  };
  const addDebt = (cid: string, dt: string, amt: number, ref: string, desc: string, due?: string | null) => {
    const k = tx ? `hash:${tx}` : sig(cid, dt, amt, ref);
    compare('debts', k, cid, dt, amt, ref);
    if (fresh(k, haveD, newD)) plan.debts.push({ customer_id: cid, doc_date: dt, due_date: due ?? null, amount: round(amt), ref, description: desc, source: tx ? k : 'import' });
  };
  const addPay = (cid: string, dt: string, amt: number, ref: string, method: string, note = '') => {
    const k = tx ? `hash:${tx}` : sig(cid, dt, amt, ref);
    compare('payments', k, cid, dt, amt, ref);
    if (fresh(k, haveP, newP)) plan.payments.push({ customer_id: cid, pay_date: dt, amount: round(amt), ref, method: method || null, note, source: tx ? k : 'import' });
  };

  const todayIso = today().toISOString().slice(0, 10);
  const balances = new Map(summaries.map(s => [s.customer.id, s.balance]));
  for (const x of parsed) {
    const cid = byKey.get(x.account_key)!;
    tx = kind === 'ledger' ? x.txid : '';
    if (kind === 'balances') {
      if (x.balance == null) { plan.bad++; continue; }
      const diff = round(x.balance - (balances.get(cid) ?? 0));
      if (Math.abs(diff) < 0.01) { plan.known++; continue; }
      if (diff > 0) addDebt(cid, todayIso, diff, 'התאמה לחשבשבת', 'יתרה לפי דוח חשבשבת');
      else addPay(cid, todayIso, -diff, 'התאמה לחשבשבת', '', 'יתרה לפי דוח חשבשבת');
      balances.set(cid, x.balance);
      continue;
    }
    if (!x.date) { plan.bad++; continue; }
    if (kind === 'ledger') {
      if (x.debit) {
        if (x.debit > 0) addDebt(cid, x.date, x.debit, x.ref, x.details);
        else addPay(cid, x.date, -x.debit, x.ref, '', x.details);
      }
      if (x.credit) {
        if (x.credit > 0) addPay(cid, x.date, x.credit, x.ref, '', x.details);
        else addDebt(cid, x.date, -x.credit, x.ref, x.details);
      }
      if (!x.debit && !x.credit) plan.bad++;
    } else if (kind === 'debts') {
      if (!x.amount) { plan.bad++; continue; }
      if (x.amount > 0) addDebt(cid, x.date, x.amount, x.ref, x.details, x.due);
      else addPay(cid, x.date, -x.amount, x.ref, '', 'זיכוי');
    } else if (kind === 'payments') {
      if (!x.amount) { plan.bad++; continue; }
      addPay(cid, x.date, Math.abs(x.amount), x.ref, x.method);
    }
  }
  return plan;
}

export interface Writer {
  insert(table: Table, rows: Row[]): Promise<unknown>;
  update(table: Table, id: string, patch: Row): Promise<void>;
}
const CHUNK = 500;

/** עדכון תנועות שהשתנו בחשבשבת. נעשה רק אחרי אישור מפורש של מי שמייבא */
export async function applyChanges(changes: Changed[], w: Writer): Promise<void> {
  for (const c of changes) await w.update(c.table, c.id, { amount: c.after.amount, [c.table === 'debts' ? 'doc_date' : 'pay_date']: c.after.date });
}

/** מבצע את התוכנית במנות ומדווח התקדמות. אם נעצר באמצע, השגיאה אומרת כמה כבר נכנס. */
export async function runImport(plan: ImportPlan, w: Writer, progress: (done: number, total: number) => void, importId?: string): Promise<void> {
  const total = planSize(plan);
  let done = 0;
  const step = (n: number) => { done += n; progress(done, total); };
  try {
    // לקוחות לפני החובות והתשלומים שמצביעים עליהם
    for (const t of ['agents', 'customers', 'debts', 'payments'] as const) {
      for (let i = 0; i < plan[t].length; i += CHUNK) { const part = plan[t].slice(i, i + CHUNK).map(x => (importId && (t === 'debts' || t === 'payments') ? { ...x, import_id: importId } : x)); await w.insert(t, part); step(part.length); }
    }
    for (let i = 0; i < plan.updates.length; i += 8) {
      const part = plan.updates.slice(i, i + 8);
      const res = await Promise.allSettled(part.map(u => w.update('customers', u.id, u.patch)));
      step(res.filter(r => r.status === 'fulfilled').length);
      const failed = res.find(r => r.status === 'rejected');
      if (failed) throw failed.reason;
    }
  } catch (e) { throw Object.assign(new Error((e as Error).message), { code: (e as { code?: string }).code, done, total }); }
}
