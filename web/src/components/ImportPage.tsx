import { useMemo, useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { store } from '../lib/store';
import { flattenHashLedger, detectHeader, readWorkbook, toDate, toNumber, type Cell, type Sheet } from '../lib/excel';
import { round, today } from '../lib/calc';

type Kind = 'ledger' | 'debts' | 'payments' | 'balances' | 'customers';
interface FieldDef { key: string; label: string; required?: boolean; guess: string[] }

const KINDS: { id: Kind; label: string; help: string; fields: FieldDef[] }[] = [
  {
    id: 'ledger', label: 'כרטסת לקוחות (חובה/זכות)',
    help: 'דוח "כרטסת הנהלת חשבונות" מחשבשבת, כמו שהוא יוצא לאקסל (מקובץ לפי לקוח, עם יתרת פתיחה ושורות סה"כ). המערכת מזהה את המבנה לבד: כל שורת חובה נרשמת כחוב וכל שורת זכות כתשלום. אפשר לייבא שוב את הדוח המעודכן כל יום: תנועות שכבר נקלטו לא ייכנסו פעמיים.',
    fields: [
      { key: 'account_key', label: 'מפתח חשבון', required: true, guess: ['מפתח חשבון', 'חשבון', 'מפתח'] },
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
      { key: 'account_key', label: 'מפתח חשבון', required: true, guess: ['מפתח חשבון', 'חשבון', 'מפתח'] },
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
      { key: 'account_key', label: 'מפתח חשבון', required: true, guess: ['מפתח חשבון', 'חשבון', 'מפתח'] },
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
      { key: 'account_key', label: 'מפתח חשבון', required: true, guess: ['מפתח חשבון', 'חשבון', 'מפתח'] },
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

export default function ImportPage({ ctx }: { ctx: Ctx }) {
  const [kind, setKind] = useState<Kind>('ledger');
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [sheetIx, setSheetIx] = useState(0);
  const [headerIx, setHeaderIx] = useState(0);
  const [map, setMap] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [contactsMode, setContactsMode] = useState(false);
  const def = KINDS.find(k => k.id === kind)!;

  const rows = sheets?.[sheetIx]?.rows ?? [];
  const headers = Array.from(rows[headerIx] ?? []).map((h, i) => (h == null || h === '' ? `עמודה ${i + 1}` : String(h)));
  const data = rows.slice(headerIx + 1);

  const guessMap = (hs: string[], k: Kind) => {
    const m: Record<string, number> = {};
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
  };

  const onFile = async (f?: File) => {
    if (!f) return;
    setResult('');
    let sh;
    try { sh = await readWorkbook(f); } catch (e) { setResult(`לא הצלחתי לקרוא את הקובץ ${f.name}: ${(e as Error).message}. נסי לשמור אותו מחדש באקסל כ-xlsx.`); return; }
    if (!sh.length || !sh[0].rows.length) { setResult(`הקובץ ${f.name} נקרא, אבל לא נמצאו בו שורות.`); return; }
    // כרטסת במבנה המקורי של חשבשבת (מקובצת לפי חשבון): מזהים לבד והופכים לטבלה רגילה
    const flat = flattenHashLedger(sh[0].rows);
    if (flat) {
      sh = [{ name: sh[0].name, rows: flat.rows }, ...sh.slice(1)];
      setSheets(sh); setFileName(f.name); setSheetIx(0); setHeaderIx(0); setKind('ledger');
      setMap(guessMap(flat.rows[0].map(x => String(x ?? '')), 'ledger'));
      setResult(`זיהיתי כרטסת של חשבשבת: ${flat.accounts} חשבונות ו-${flat.rows.length - 1} תנועות. בדקי את התצוגה המקדימה ולחצי ייבוא.`);
      return;
    }
    setSheets(sh); setFileName(f.name); setSheetIx(0);
    const h = detectHeader(sh[0].rows);
    setHeaderIx(h);
    const hs = (sh[0].rows[h] ?? []).map(x => String(x ?? '').trim());
    // אלפון לקוחות / אינדקס אנשי קשר מחשבשבת: מזהים לבד ועוברים ל"פרטי לקוחות"
    if (hs.includes('מפתח חשבון') && (hs.includes('קוד מיון') || hs.includes('שם איש קשר'))) {
      const m = guessMap(hs, 'customers');
      const isContacts = hs.includes('שם איש קשר');
      if (isContacts) {            // באינדקס אנשי קשר הטלפון שייך לאיש הקשר, לא ללקוח
        delete m.phone; delete m.address;
        const mob = hs.indexOf('טלפון נייד'), tel = hs.indexOf('טלפון');
        m.contact_phone = mob >= 0 ? mob : tel;
        if (tel >= 0 && mob >= 0) m.phone2 = tel;
      }
      setKind('customers'); setMap(m); setContactsMode(isContacts);
      setResult(isContacts ? 'זיהיתי אינדקס אנשי קשר של חשבשבת. איש הקשר הראשון של כל חשבון ייכנס לכרטיס הלקוח, והשאר יישמרו כאנשי קשר נוספים.'
        : 'זיהיתי אלפון לקוחות של חשבשבת. ייובאו רק חשבונות לקוחות (קוד מיון 600–699).');
      return;
    }
    setContactsMode(false);
    setMap(guessMap(hs, kind));
  };

  const changeKind = (k: Kind) => { setKind(k); setContactsMode(false); setMap(guessMap(headers, k)); setResult(''); };
  const val = (r: Cell[], key: string) => (map[key] === undefined ? null : r[map[key]] ?? null);
  const missing = def.fields.filter(f => f.required && map[f.key] === undefined);

  const preview = useMemo(() => data.slice(0, 8), [data]);

  const run = async () => {
    setBusy(true); setResult('');
    try { setResult(await doImport()); await ctx.reload(); } catch (e) { setResult('שגיאה: ' + (e as Error).message); }
    setBusy(false);
  };

  async function ensureCustomers(list: { account_key: string; name?: string; phone?: string }[]) {
    const byKey = new Map(ctx.db.customers.filter(c => c.account_key).map(c => [c.account_key!, c.id]));
    const toAdd = new Map<string, Record<string, unknown>>();
    for (const x of list) if (x.account_key && !byKey.has(x.account_key) && !toAdd.has(x.account_key))
      toAdd.set(x.account_key, { account_key: x.account_key, name: x.name || x.account_key, phone: x.phone ?? null, handling_status: 'טרם טופל' });
    if (toAdd.size) {
      const created = await store.insert('customers', [...toAdd.values()]);
      created.forEach(c => byKey.set(c.account_key, c.id));
    }
    return { byKey, added: toAdd.size };
  }

  async function doImport(): Promise<string> {
    const str = (v: Cell) => (v == null ? '' : String(v).trim());
    if (kind === 'customers') {
      const agents = new Map(ctx.db.agents.map(a => [a.name, a.id]));
      const newAgents = [...new Set(data.map(r => str(val(r, 'agent'))).filter(n => n && !agents.has(n)))];
      if (newAgents.length) (await store.insert('agents', newAgents.map(name => ({ name })))).forEach(a => agents.set(a.name, a.id));
      const CF = ['name', 'phone', 'phone2', 'contact_name', 'contact_phone', 'address', 'city', 'email'] as const;
      const clean = (v: Cell) => { const t = str(v).replace(/\x7f/g, '').trim(); return t === '-' || t === '0' ? '' : t; };
      const rowsIn = data.filter(r => {
        if (map.sort === undefined) return true;
        const sc = Number(val(r, 'sort'));
        return sc >= 600 && sc < 700;
      });
      const extras = new Map<string, Record<string, string>>();
      const seen = new Map<string, number>();
      const list: Record<string, string | null>[] = [];
      for (const r of rowsIn) {
        const key = clean(val(r, 'account_key'));
        if (!key) continue;
        const n = (seen.get(key) ?? 0) + 1; seen.set(key, n);
        if (contactsMode && n > 1) {           // איש קשר נוסף לאותו חשבון
          const e = extras.get(key) ?? {};
          e[`איש קשר ${n}`] = [clean(val(r, 'contact_name')), clean(val(r, 'contact_phone')), clean(val(r, 'phone2')), clean(val(r, 'email'))].filter(Boolean).join(' | ');
          extras.set(key, e); continue;
        }
        const x: Record<string, string | null> = { account_key: key };
        for (const k of CF) x[k] = clean(val(r, k)) || null;   // שדה ריק בקובץ לא מוחק מידע קיים
        if (contactsMode) x.name = null;                         // השם באינדקס כולל לפעמים את איש הקשר
        x.agent_id = agents.get(str(val(r, 'agent'))) ?? null;
        const tax = clean(val(r, 'tax_id'));
        if (tax) extras.set(key, { ...(extras.get(key) ?? {}), 'ע.מורשה / ח.פ': tax });
        list.push(x);
      }
      const existing = new Set(ctx.db.customers.map(c => c.account_key));
      const fresh = list.filter(x => !existing.has(x.account_key) && x.name).map(x => ({ ...x, handling_status: 'טרם טופל', extra: extras.get(x.account_key!) ?? null }));
      const old = list.filter(x => existing.has(x.account_key));
      if (fresh.length) await store.insert('customers', fresh);
      let changed = 0, moved = 0;
      for (const x of old) {
        const c = ctx.db.customers.find(cc => cc.account_key === x.account_key)! as unknown as Record<string, unknown>;
        const p: Record<string, unknown> = {};
        for (const k of CF) if (x[k] && x[k] !== c[k]) p[k] = x[k];
        if (x.agent_id && x.agent_id !== c.agent_id) { p.agent_id = x.agent_id; moved++; }
        const ex = extras.get(x.account_key!);
        if (ex) { const cur = (c.extra as Record<string, string> | null) ?? {}; if (Object.entries(ex).some(([k, v]) => cur[k] !== v)) p.extra = { ...cur, ...ex }; }
        if (Object.keys(p).length) { await store.update('customers', c.id as string, p); changed++; }
      }
      const noName = list.filter(x => !existing.has(x.account_key) && !x.name).length;
      return [`נוספו ${fresh.length} לקוחות, עודכנו ${changed} קיימים`, moved && `${moved} שויכו לסוכן אחר`,
        noName && `${noName} מספרי חשבון לא קיימים במערכת ובלי שם, ודולגו`].filter(Boolean).join('. ') + '.';
    }

    const parsed = data.map(r => ({
      account_key: str(val(r, 'account_key')), name: str(val(r, 'name')), phone: str(val(r, 'phone')),
      date: toDate(val(r, 'date')), due: toDate(val(r, 'due')), ref: str(val(r, 'ref')), details: str(val(r, 'details')),
      method: str(val(r, 'method')), amount: toNumber(val(r, 'amount')), debit: toNumber(val(r, 'debit')),
      credit: toNumber(val(r, 'credit')), balance: toNumber(val(r, 'balance')), txid: str(val(r, 'txid')),
    })).filter(x => x.account_key && !/סה"כ|סיכום|יתרת פתיחה/.test(x.details + x.name + x.account_key));

    const { byKey, added } = await ensureCustomers(parsed);
    const sig = (cid: string, dt: string, amt: number, ref: string) => `${cid}|${dt}|${round(amt)}|${ref}`;
    // תנועה עם מספר תנועה מחשבשבת מזוהה לפיו (source = hash:<מספר>); אחרת לפי לקוח+תאריך+סכום+אסמכתא
    const haveD = new Set(ctx.db.debts.map(x => x.source?.startsWith('hash:') ? x.source : sig(x.customer_id, x.doc_date, x.amount, x.ref ?? '')));
    const haveP = new Set(ctx.db.payments.map(x => x.source?.startsWith('hash:') ? x.source : sig(x.customer_id, x.pay_date, x.amount, x.ref ?? '')));
    let tx = '';
    const debts: Record<string, unknown>[] = [];
    const pays: Record<string, unknown>[] = [];
    let skipped = 0, bad = 0;
    const addDebt = (cid: string, dt: string, amt: number, ref: string, desc: string, due?: string | null) => {
      const k = tx ? `hash:${tx}` : sig(cid, dt, amt, ref);
      if (haveD.has(k)) { skipped++; return; }
      haveD.add(k);
      debts.push({ customer_id: cid, doc_date: dt, due_date: due ?? null, amount: round(amt), ref, description: desc, source: tx ? k : 'import' });
    };
    const addPay = (cid: string, dt: string, amt: number, ref: string, method: string, note = '') => {
      const k = tx ? `hash:${tx}` : sig(cid, dt, amt, ref);
      if (haveP.has(k)) { skipped++; return; }
      haveP.add(k);
      pays.push({ customer_id: cid, pay_date: dt, amount: round(amt), ref, method: method || null, note, source: tx ? k : 'import' });
    };

    const todayIso = today().toISOString().slice(0, 10);
    const balances = new Map(ctx.summaries.map(s => [s.customer.id, s.balance]));
    for (const x of parsed) {
      const cid = byKey.get(x.account_key)!;
      tx = kind === 'ledger' ? x.txid : '';
      if (kind === 'balances') {
        if (x.balance == null) { bad++; continue; }
        const diff = round(x.balance - (balances.get(cid) ?? 0));
        if (Math.abs(diff) < 0.01) { skipped++; continue; }
        if (diff > 0) addDebt(cid, todayIso, diff, 'התאמה לחשבשבת', 'יתרה לפי דוח חשבשבת');
        else addPay(cid, todayIso, -diff, 'התאמה לחשבשבת', '', 'יתרה לפי דוח חשבשבת');
        balances.set(cid, x.balance);
        continue;
      }
      if (!x.date) { bad++; continue; }
      if (kind === 'ledger') {
        if (x.debit) x.debit > 0 ? addDebt(cid, x.date, x.debit, x.ref, x.details) : addPay(cid, x.date, -x.debit, x.ref, '', x.details);
        if (x.credit) x.credit > 0 ? addPay(cid, x.date, x.credit, x.ref, '', x.details) : addDebt(cid, x.date, -x.credit, x.ref, x.details);
        if (!x.debit && !x.credit) bad++;
      } else if (kind === 'debts') {
        if (!x.amount) { bad++; continue; }
        x.amount > 0 ? addDebt(cid, x.date, x.amount, x.ref, x.details, x.due) : addPay(cid, x.date, -x.amount, x.ref, '', 'זיכוי');
      } else if (kind === 'payments') {
        if (!x.amount) { bad++; continue; }
        addPay(cid, x.date, Math.abs(x.amount), x.ref, x.method);
      }
    }
    if (debts.length) await store.insert('debts', debts);
    if (pays.length) await store.insert('payments', pays);
    return [`נוספו ${debts.length} חובות ו-${pays.length} תשלומים.`, added && `נפתחו ${added} לקוחות חדשים.`,
      skipped && `${skipped} שורות כבר היו במערכת ודולגו.`, bad && `${bad} שורות בלי תאריך או סכום תקין דולגו.`].filter(Boolean).join(' ');
  }

  return (
    <div className="stack">
      <section className="card">
        <h3>ייבוא מחשבשבת</h3>
        <p className="muted small">מייצאים דוח מחשבשבת לאקסל ומעלים אותו כאן. אפשר לייבא שוב את אותו דוח: שורות שכבר קיימות לא ייכנסו פעמיים.</p>
        <div className="chips">
          {KINDS.map(k => <button key={k.id} className={k.id === kind ? 'chip active' : 'chip'} onClick={() => changeKind(k.id)}>{k.label}</button>)}
        </div>
        <p>{def.help}</p>
        <label className="file">
          <input type="file" accept=".xlsx,.xlsm,.xls,.csv,.txt,.tsv,.prn,.htm,.html" onChange={e => onFile(e.target.files?.[0])} />
          <span>{fileName || 'בחירת קובץ אקסל…'}</span>
        </label>
      </section>

      {sheets && (
        <section className="card">
          <div className="toolbar">
            {sheets.length > 1 && (
              <label>גיליון <select value={sheetIx} onChange={e => { const i = +e.target.value; setSheetIx(i); const h = detectHeader(sheets[i].rows); setHeaderIx(h); setMap(guessMap((sheets[i].rows[h] ?? []).map(x => String(x ?? '')), kind)); }}>
                {sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
              </select></label>
            )}
            <label>שורת כותרות <input type="number" min={1} style={{ width: 70 }} value={headerIx + 1} onChange={e => { const h = Math.max(0, +e.target.value - 1); setHeaderIx(h); setMap(guessMap((rows[h] ?? []).map(x => String(x ?? '')), kind)); }} /></label>
            <span className="muted small">{data.length.toLocaleString()} שורות נתונים</span>
          </div>
          <h4>התאמת עמודות</h4>
          <div className="form two">
            {def.fields.map(f => (
              <label key={f.key}>{f.label}{f.required && ' *'}
                <select value={map[f.key] ?? ''} onChange={e => setMap({ ...map, [f.key]: e.target.value === '' ? (undefined as unknown as number) : +e.target.value })}>
                  <option value="">— לא בשימוש —</option>
                  {headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                </select>
              </label>
            ))}
          </div>
          <h4>תצוגה מקדימה</h4>
          <div className="table-wrap">
            <table className="compact">
              <thead><tr>{def.fields.filter(f => map[f.key] !== undefined).map(f => <th key={f.key}>{f.label}</th>)}</tr></thead>
              <tbody>{preview.map((r, i) => <tr key={i}>{def.fields.filter(f => map[f.key] !== undefined).map(f => <td key={f.key}>{String(r[map[f.key]] ?? '')}</td>)}</tr>)}</tbody>
            </table>
          </div>
          {missing.length > 0 && <p className="error">חסרה התאמה לשדות: {missing.map(f => f.label).join(', ')}</p>}
          <button className="primary" disabled={busy || missing.length > 0} onClick={run}>{busy ? 'מייבא…' : 'ייבוא'}</button>
          {result && <p className="ok">{result}</p>}
        </section>
      )}

      <section className="card">
        <h3>ייצוא לחשבשבת</h3>
        <p className="muted small">דוחות חייבים לאקסל מופקים בלשונית "חייבים לפי תקופה".</p>
      </section>
    </div>
  );
}
