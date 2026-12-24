import { useMemo, useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { isDemo, store } from '../lib/store';
import { flattenHashLedger, detectHeader, readWorkbook, type Sheet } from '../lib/excel';
import { fmtDate, money, summarize } from '../lib/calc';
import { useAction } from '../lib/useAction';
import { t, tn } from '../lib/i18n';
import { explain } from '../lib/errors';
import { applyChanges, guessMap, KINDS, planImport, planSize, planTotals, runImport, type ColumnMap, type ImportPlan, type Kind } from '../lib/importer';
import { useUnsaved } from '../lib/unsaved';

const n = (x: number) => x.toLocaleString();
const same = (a: ImportPlan, b: ImportPlan) => (['agents', 'customers', 'debts', 'payments', 'updates', 'changed', 'conflicts'] as const).every(k => a[k].length === b[k].length);

export default function ImportPage({ ctx, go }: { ctx: Ctx; go: (tab: string) => void }) {
  const [kind, setKind] = useState<Kind>('ledger');
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [sheetIx, setSheetIx] = useState(0);
  const [headerIx, setHeaderIx] = useState(0);
  const [map, setMap] = useState<ColumnMap>({});
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<{ text: string; kind: 'ok' | 'error' | 'info' } | null>(null);
  const [contactsMode, setContactsMode] = useState(false);
  const [fix, setFix] = useState(false); // לעדכן גם תנועות שהשתנו בחשבשבת
  const def = KINDS.find(k => k.id === kind)!;

  const rows = useMemo(() => sheets?.[sheetIx]?.rows ?? [], [sheets, sheetIx]);
  const headers = Array.from(rows[headerIx] ?? []).map((h, i) => (h == null || h === '' ? `עמודה ${i + 1}` : String(h)));
  const data = useMemo(() => rows.slice(headerIx + 1), [rows, headerIx]);

  const onFile = async (f?: File) => {
    if (!f) return;
    setResult(null); setSheets(null); setFix(false); setFileName(f.name); setBusy('קורא את הקובץ…');
    try { await openFile(f); } finally { setBusy(''); }
  };
  const openFile = async (f: File) => {
    let sh;
    try { sh = await readWorkbook(f); } catch (e) { setResult({ text: `לא הצלחנו לקרוא את הקובץ ${f.name}. ${explain(e)} אפשר לשמור אותו מחדש באקסל כ-xlsx ולנסות שוב.`, kind: 'error' }); return; }
    if (!sh.length || !sh[0].rows.length) { setResult({ text: `הקובץ ${f.name} נקרא, אבל לא נמצאו בו שורות.`, kind: 'error' }); return; }
    // כרטסת במבנה המקורי של חשבשבת (מקובצת לפי חשבון): מזהים לבד והופכים לטבלה רגילה
    const flat = flattenHashLedger(sh[0].rows);
    if (flat) {
      sh = [{ name: sh[0].name, rows: flat.rows }, ...sh.slice(1)];
      setSheets(sh); setFileName(f.name); setSheetIx(0); setHeaderIx(0); setKind('ledger');
      setMap(guessMap(flat.rows[0].map(x => String(x ?? '')), 'ledger'));
      setResult({ text: `זוהתה כרטסת של חשבשבת: ${flat.accounts} חשבונות ו-${flat.rows.length - 1} תנועות. למטה מופיע סיכום של מה שייכנס.`, kind: 'info' });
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
      setResult({ kind: 'info', text: isContacts ? 'זוהה אינדקס אנשי קשר של חשבשבת. איש הקשר הראשון של כל חשבון ייכנס לכרטיס הלקוח, והשאר יישמרו כאנשי קשר נוספים.'
        : 'זוהה אלפון לקוחות של חשבשבת. ייובאו רק חשבונות לקוחות (קוד מיון 600–699).' });
      return;
    }
    setContactsMode(false);
    setMap(guessMap(hs, kind));
  };

  const changeKind = (k: Kind) => { setKind(k); setContactsMode(false); setMap(guessMap(headers, k)); setResult(null); };
  const missing = def.fields.filter(f => f.required && map[f.key] === undefined);

  const preview = useMemo(() => data.slice(0, 8), [data]);

  const ready = !!sheets && !missing.length;
  // מה בדיוק ייכנס, מחושב מראש מול הנתונים שכבר במערכת
  const plan = useMemo(() => (ready ? planImport({ kind, data, map, contactsMode }, ctx.db, ctx.summaries) : null), [ready, kind, data, map, contactsMode, ctx.db, ctx.summaries]);

  const run = async () => {
    if (busy || !plan) return;
    setBusy('בודק מול המערכת…'); setResult(null);
    try {
      // קוראים שוב את המערכת רגע לפני הכתיבה, למקרה שמישהו ייבא את אותו דוח ממחשב אחר
      const db = await store.load();
      const now = planImport({ kind, data, map, contactsMode }, db, summarize(db));
      if (!same(now, plan)) {
        await ctx.reload();
        setResult({ text: 'הנתונים במערכת השתנו מאז שהקובץ נפתח. הסיכום עודכן. כדאי לבדוק אותו וללחוץ שוב.', kind: 'error' });
      } else {
        const changes = fix ? now.changed : [];
        const total = planSize(now) + changes.length;
        // יומן הייבוא קיים רק אחרי שדרוג המסד. בלעדיו הייבוא עובד כרגיל, בלי אפשרות ביטול
        const log = db.oldServer ? null : (await store.insert('import_runs', [{ kind, file_name: fileName, total, status: 'running', started_at: new Date().toISOString(), ...(isDemo ? { created_by: ctx.me.label } : {}) }]))[0];
        const close = (p: Record<string, unknown>) => log && store.update('import_runs', log.id, { ...p, finished_at: new Date().toISOString() });
        const text = [...describe(now), changes.length && `עודכנו ${n(changes.length)} תנועות שהשתנו`].filter(Boolean).join(', ');
        try {
          await runImport(now, store, (done, all) => setBusy(`מייבא ${n(done)} מתוך ${n(all)}…`), log?.id);
          await applyChanges(changes, store);
        } catch (e) { await Promise.resolve(close({ status: 'failed', saved: (e as { done?: number }).done ?? 0, error: explain(e), summary: text })).catch(() => {}); throw e; }
        await close({ status: 'done', saved: total, summary: text });
        setFix(false);
        await ctx.reload();
        setResult({ text: `הייבוא הסתיים. ${text}.`, kind: 'ok' });
      }
    } catch (e) {
      const { done = 0, total = 0 } = e as { done?: number; total?: number };
      await ctx.reload();
      setResult({ text: `הייבוא נעצר: ${explain(e)} ${done ? `נכנסו ${n(done)} מתוך ${n(total)} רשומות. אפשר ללחוץ שוב על ייבוא, ומה שכבר נכנס לא ייכנס פעמיים.` : 'לא נכנסו נתונים.'}`, kind: 'error' });
    }
    setBusy('');
  };
  useUnsaved(!!busy);

  return (
    <div className="stack">
      <div className="page-head"><div className="grow"><h2>חשבשבת</h2><p>ייבוא דוחות וייצוא קבצים</p></div></div>
      <section className="card">
        <h3>ייבוא מחשבשבת</h3>
        <p className="muted small">מייצאים דוח מחשבשבת לאקסל ומעלים אותו כאן. אפשר לייבא שוב את אותו דוח: שורות שכבר קיימות לא ייכנסו פעמיים.</p>
        <div className="chips">
          {KINDS.map(k => <button key={k.id} disabled={!!busy} className={k.id === kind ? 'chip active' : 'chip'} onClick={() => changeKind(k.id)}>{k.label}</button>)}
        </div>
        <p>{def.help}</p>
        <label className="file">
          <input type="file" accept=".xlsx,.xlsm,.xls,.csv,.txt,.tsv,.prn,.htm,.html" disabled={!!busy} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; void onFile(f); }} />
          <span>{fileName || 'בחירת קובץ אקסל…'}</span>
        </label>
        {busy && <p className="muted" role="status">{busy}</p>}
        {result && <p className={result.kind === 'info' ? undefined : result.kind} role={result.kind === 'error' ? 'alert' : 'status'}>{result.text}</p>}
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
                <select value={map[f.key] ?? ''} onChange={e => setMap({ ...map, [f.key]: e.target.value === '' ? undefined : +e.target.value })}>
                  <option value="">לא בשימוש</option>
                  {headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                </select>
              </label>
            ))}
          </div>
          <h4>תצוגה מקדימה</h4>
          <div className="table-wrap">
            <table className="compact">
              <thead><tr>{def.fields.filter(f => map[f.key] !== undefined).map(f => <th key={f.key}>{f.label}</th>)}</tr></thead>
              <tbody>{preview.map((r, i) => <tr key={i}>{def.fields.filter(f => map[f.key] !== undefined).map(f => <td key={f.key}>{String(r[map[f.key]!] ?? '')}</td>)}</tr>)}</tbody>
            </table>
          </div>
          {missing.length > 0 && <p className="error">חסרה התאמה לשדות: {missing.map(f => f.label).join(', ')}</p>}
          {plan && <Summary plan={plan} />}
          {plan && plan.changed.length > 0 && (
            <div className="warn-box">
              <h4>{tn('import.changed', plan.changed.length)}</h4><p>{t('import.changed_sub')}</p>
              <table className="compact"><thead><tr><th>{t('common.customer')}</th><th>אסמכתא</th><th>{t('import.was')}</th><th>{t('import.now')}</th></tr></thead>
                <tbody>{plan.changed.slice(0, 20).map(x => <tr key={x.id}><td>{ctx.db.customers.find(c => c.id === x.customer_id)?.name}</td><td>{x.ref}</td><td>{fmtDate(x.before.date)}, {money(x.before.amount)}</td><td>{fmtDate(x.after.date)}, {money(x.after.amount)}</td></tr>)}</tbody></table>
              <label className="check"><input type="checkbox" checked={fix} onChange={e => setFix(e.target.checked)} />{t('import.apply')}</label>
            </div>
          )}
          <button className="primary" disabled={!!busy || !plan || !(planSize(plan) + (fix ? plan.changed.length : 0))} onClick={run}>{busy || (plan && !(planSize(plan) + (fix ? plan.changed.length : 0)) ? 'אין מה לייבא' : 'ייבוא')}</button>
        </section>
      )}

      {!ctx.db.oldServer && <ImportLog ctx={ctx} />}

      <section className="card">
        <h3>ייצוא לאקסל</h3>
        <p className="muted small">דוח החייבים, לפי תקופה וסוכן, יורד לאקסל ממסך החייבים.</p>
        <button onClick={() => go('debtors')}>מעבר לדוח החייבים</button>
      </section>
    </div>
  );
}

function ImportLog({ ctx }: { ctx: Ctx }) {
  const { db } = ctx;
  const { busy, run } = useAction(ctx.toast);
  const rows = db.import_runs.filter(x => x.kind !== 'bank').sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 15);
  return (
    <section className="card">
      <h3>{t('import.log')}</h3>
      {rows.length ? <div className="scroll-x"><table className="compact">
        <thead><tr><th>{t('common.date')}</th><th>{t('import.file')}</th><th>{t('common.status')}</th><th>{t('import.result')}</th><th>{t('import.by')}</th><th /></tr></thead>
        <tbody>{rows.map(x => {
          const debts = db.debts.filter(y => y.import_id === x.id).length, pays = db.payments.filter(y => y.import_id === x.id).length;
          return <tr key={x.id}><td className="nowrap">{new Date(x.started_at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}</td><td>{x.file_name}<br /><small className="muted">{KINDS.find(k => k.id === x.kind)?.label}</small></td>
            <td><span className={`badge ${x.status === 'done' ? 'good' : x.status === 'failed' ? 'bad' : 'muted'}`}>{t(`import.${x.status}`)}</span></td>
            <td>{x.summary}{x.status === 'failed' && <> {t('import.saved_of', { saved: n(x.saved), total: n(x.total) })}. {x.error}</>}</td><td><bdi>{x.created_by}</bdi></td>
            <td>{x.status !== 'undone' && debts + pays > 0 && <button className="link" disabled={busy} onClick={() => { if (confirm(t('import.undo_ask', { file: x.file_name ?? '', debts: n(debts), pays: n(pays) }))) void run(async () => { await store.undoImport(x.id); await ctx.reload(); }, t('import.undo_ok')); }}>{t('import.undo')}</button>}</td></tr>;
        })}</tbody>
      </table></div> : <p className="muted">{t('import.log_empty')}</p>}
    </section>
  );
}

function describe(p: ImportPlan): string[] {
  const t = planTotals(p);
  return [
    p.debts.length && `${n(p.debts.length)} חובות בסך ${money(t.debts)}`,
    p.payments.length && `${n(p.payments.length)} תשלומים בסך ${money(t.payments)}`,
    p.customers.length && `${n(p.customers.length)} לקוחות חדשים`,
    p.updates.length && `עדכון של ${n(p.updates.length)} לקוחות קיימים${p.moved ? ` (${n(p.moved)} מהם עוברים לסוכן אחר)` : ''}`,
    p.agents.length && `${n(p.agents.length)} סוכנים חדשים: ${p.agents.map(a => a.name).join(', ')}`,
  ].filter((x): x is string => !!x);
}

function Summary({ plan }: { plan: ImportPlan }) {
  const adds = describe(plan);
  const skips = [
    plan.known && `${n(plan.known)} שורות כבר נמצאות במערכת`,
    plan.repeated && `${n(plan.repeated)} שורות מופיעות בקובץ יותר מפעם אחת, ולכן נספרות פעם אחת. אם אלה עסקאות נפרדות, צריך להוסיף אותן ידנית בכרטיס הלקוח`,
    plan.bad && `${n(plan.bad)} שורות בלי תאריך או סכום תקין`,
    plan.conflicts.length && tn('import.conflict', plan.conflicts.length),
    plan.noName && `${n(plan.noName)} מספרי חשבון לא קיימים במערכת ואין להם שם בקובץ`,
  ].filter((x): x is string => !!x);
  return (
    <>
      <h4>מה ייכנס למערכת</h4>
      {adds.length ? <ul className="plan">{adds.map(x => <li key={x}>{x}</li>)}</ul> : <p>אין בקובץ שום דבר חדש.</p>}
      {skips.length > 0 && <><h4>מה לא ייכנס</h4><ul className="plan muted">{skips.map(x => <li key={x}>{x}</li>)}</ul></>}
    </>
  );
}
