import { useEffect, useMemo, useRef, useState } from 'react';
import type { Ctx } from '../lib/useDb';
import type { Customer } from '../lib/types';
import { matchCustomer } from '../lib/search';
import { useUnsaved } from '../lib/unsaved';

// מסך הזמנות: משתמש בשרת בוט ההזמנות (order-reader) שרץ במחשב המשרד.
// הלקוחות מגיעים ממאגר הגבייה (כולל הרשאות: סוכן רואה רק את הלקוחות שלו).
// ההזמנה לא נקלטת בחשבשבת אוטומטית: מורידים קובץ, בודקים וקולטים ידנית.

interface Line { sku: string; quantity: string; price: string; discount: string; raw?: string; note?: string; uncertain?: boolean; qty_default?: boolean }
const LS_URL = 'gvia-orders-server';
const DEFAULT_URL = 'http://localhost:3000';
const emptyLine = (): Line => ({ sku: '', quantity: '', price: '', discount: '' });

/** תמונות מהטלפון גדולות: מקטינים לפני השליחה כדי שהקריאה תהיה מהירה. */
async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    if (k === 1 && file.size < 3_000_000) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>(r => c.toBlob(b => r(b ?? file), 'image/jpeg', 0.9));
  } catch { return file; }
}

export default function OrdersPage({ ctx }: { ctx: Ctx }) {
  const { db, toast } = ctx;
  const [server, setServer] = useState(() => localStorage.getItem(LS_URL) || DEFAULT_URL);
  const [pingResult, setPingResult] = useState<{ server: string; status: 'ok' | 'nokey' | 'down' } | null>(null);
  const status = pingResult?.server === server ? pingResult.status : 'checking';
  const [q, setQ] = useState('');
  const [cust, setCust] = useState<Customer | null>(null);
  const [reference, setReference] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [notes, setNotes] = useState('');
  const [issues, setIssues] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const timer = useRef<number | undefined>(undefined);

  const [downloaded, setDownloaded] = useState(false);
  useUnsaved(lines.length > 0 && !downloaded);

  const base = server.replace(/\/+$/, '');
  const api = (p: string, body?: unknown) => fetch(base + p, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  const ping = async () => {
    try {
      const r = await fetch(base + '/api/health');
      const j = await r.json();
      setPingResult({ server, status: j.apiKey ? 'ok' : 'nokey' });
    } catch { setPingResult({ server, status: 'down' }); }
  };
  useEffect(() => { void Promise.resolve().then(ping); }, [server]); // eslint-disable-line react-hooks/exhaustive-deps

  const matches = useMemo(() => {
    if (!q.trim()) return [];
    return db.customers.filter(c => matchCustomer(c, q)).slice(0, 12);
  }, [q, db.customers]);

  const accountKey = cust?.account_key ?? '';

  // בדיקת בעיות (מק"ט חסר, כמות חסרה, כפילויות) בכל שינוי בטבלה
  useEffect(() => {
    window.clearTimeout(timer.current);
    if (!lines.length) {
      timer.current = window.setTimeout(() => setIssues([]), 0);
      return;
    }
    timer.current = window.setTimeout(async () => {
      try {
        const r = await api('/api/check', { accountKey, reference, rows: lines });
        if (r.ok) setIssues((await r.json()).issues ?? []);
      } catch { /* השרת לא זמין: נשאר עם הרשימה הקודמת */ }
    }, 300);
  }, [lines, accountKey, reference]); // eslint-disable-line react-hooks/exhaustive-deps

  const read = async () => {
    if (!files.length) return;
    setBusy('קורא את הטופס… (עד שתי דקות)');
    try {
      const fd = new FormData();
      for (const f of files) {
        const b = await shrink(f);
        fd.append('pages', b, b === f ? f.name : f.name.replace(/\.\w+$/, '') + '.jpg');
      }
      const r = await fetch(base + '/api/read', { method: 'POST', body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'לא הצלחנו לקרוא את הטופס. אפשר לנסות שוב.');
      setLines(j.lines ?? []); setDownloaded(false);
      setNotes(j.general_notes ?? '');
      toast(`נקראו ${j.lines?.length ?? 0} שורות. נא לבדוק מול התמונה.`);
    } catch (e) {
      toast(e instanceof TypeError ? 'אין כרגע חיבור לשרת ההזמנות.' : String((e as Error).message), true);
    } finally { setBusy(''); }
  };

  const merge = async () => {
    setBusy('מאחד שורות…');
    try {
      const r = await api('/api/merge', { rows: lines });
      if (!r.ok) throw new Error('לא הצלחנו לאחד את השורות. אפשר לנסות שוב.');
      setLines((await r.json()).rows ?? lines);
    } catch (e) { toast(e instanceof TypeError ? 'אין כרגע חיבור לשרת ההזמנות.' : String((e as Error).message), true); } finally { setBusy(''); }
  };

  const download = async () => {
    setBusy('יוצר קובץ…');
    try {
      const r = await api('/api/excel', { accountKey, reference, rows: lines });
      if (!r.ok) throw new Error('לא הצלחנו ליצור את הקובץ. אפשר לנסות שוב.');
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${accountKey}_${reference}.xlsx`.replace(/[\\/:*?"<>|]/g, '_');
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      const saved = decodeURIComponent(r.headers.get('X-Saved-To') || '');
      setDownloaded(true);
      toast(saved ? `הקובץ נשמר גם בתיקייה ${saved}` : 'הקובץ ירד למחשב.');
    } catch (e) { toast(e instanceof TypeError ? 'אין כרגע חיבור לשרת ההזמנות.' : String((e as Error).message), true); } finally { setBusy(''); }
  };

  const setLine = (i: number, k: keyof Line, v: string) => { setDownloaded(false); setLines(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v, uncertain: false } : l))); };
  const reset = () => { setFiles([]); setLines([]); setNotes(''); setReference(''); setCust(null); setQ(''); };

  const STATUS = {
    checking: <span className="muted small">בודק חיבור לשרת ההזמנות…</span>,
    ok: <span className="badge good">שרת ההזמנות מחובר</span>,
    nokey: <span className="badge warn">השרת פועל, אבל קריאת הטפסים עוד לא הוגדרה בו</span>,
    down: <span className="badge bad">שרת ההזמנות לא זמין. יש להפעיל את start.bat במחשב המשרד</span>,
  }[status];

  return (
    <div className="stack">
      <div className="page-head"><div className="grow"><h2>הזמנות</h2><p>מטופס מצולם לקובץ קליטה בחשבשבת</p></div></div>
      <section className="card">
        <div className="row-between">
          <h3>הזמנה חדשה מטופס</h3>
          <div className="toolbar">{STATUS}<button className="link" onClick={ping}>לבדוק שוב</button></div>
        </div>
        <p className="muted small">בוחרים לקוח, מעלים תמונה או PDF של טופס ההזמנה, בודקים ומתקנים את השורות, ומורידים קובץ לקליטה בחשבשבת (ייבוא מסמכים למאגר זמני). שום דבר לא נקלט בחשבשבת בלי שתקלטו את הקובץ בעצמכם.</p>

        <div className="form two">
          <div className="label">לקוח *
            {cust ? (
              <div className="toolbar">
                <b>{cust.name}</b>
                <span className="muted">מספר חשבון {cust.account_key || <span className="bad-text">חסר</span>}</span>
                <button className="link" onClick={() => { setCust(null); setQ(''); }}>החלפה</button>
              </div>
            ) : (
              <>
                <input placeholder="חיפוש לפי שם, מספר חשבון, טלפון או עיר" value={q} onChange={e => setQ(e.target.value)} />
                {matches.length > 0 && (
                  <div className="table-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
                    <table><tbody>
                      {matches.map(c => (
                        <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => { setCust(c); setQ(''); }}>
                          <td>{c.name}</td><td className="ltr">{c.account_key}</td><td className="muted">{c.city}</td>
                        </tr>
                      ))}
                    </tbody></table>
                  </div>
                )}
              </>
            )}
          </div>
          <label>מספר אסמכתא *
            <input className="ltr" value={reference} onChange={e => setReference(e.target.value.trim())} placeholder="למשל 45896" />
          </label>
        </div>

        <label className="file">
          <input type="file" multiple accept="image/*,application/pdf" onChange={e => {
            const picked = [...(e.target.files ?? [])];
            e.target.value = '';
            if (!picked.length || (lines.length > 0 && !downloaded && !confirm('השורות שכבר הוזנו יימחקו. להמשיך?'))) return;
            setFiles(picked); setLines([]);
          }} />
          <span>{files.length ? files.map(f => f.name).join(', ') : 'בחירת תמונות או PDF של הטופס (לפי סדר העמודים)…'}</span>
        </label>
        <div className="toolbar" style={{ marginTop: 10 }}>
          <button className="primary" disabled={!files.length || !!busy || status === 'down'} onClick={read}>קריאת הטופס</button>
          <button onClick={() => { setDownloaded(false); setLines(ls => [...ls, emptyLine()]); }} disabled={!!busy}>הוספת שורה ידנית</button>
          {busy && <span className="muted">{busy}</span>}
        </div>
      </section>

      {lines.length > 0 && (
        <section className="card">
          <div className="row-between">
            <h3>שורות ההזמנה ({lines.length})</h3>
            <div className="toolbar">
              <button onClick={merge} disabled={!!busy}>איחוד כפילויות</button>
              <button onClick={() => { if (downloaded || confirm('הקובץ עוד לא ירד. להתחיל הזמנה חדשה ולמחוק את השורות?')) reset(); }} disabled={!!busy}>הזמנה חדשה</button>
            </div>
          </div>
          {notes && <p><b>הערות מהטופס:</b> {notes}</p>}
          {issues.length > 0
            ? <ul className="issues">{issues.map((x, i) => <li key={i}>{x}</li>)}</ul>
            : <p className="ok">✓ לא נמצאו בעיות</p>}
          <p className="muted small">שורה בצהוב: המערכת לא בטוחה בקריאה, כדאי להשוות לתמונה.</p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>#</th><th>מק"ט</th><th>כמות</th><th>מחיר</th><th>הנחה %</th><th>כתוב בטופס</th><th>הערה</th><th></th></tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} style={l.uncertain ? { background: '#fff4d6' } : undefined}>
                    <td>{i + 1}</td>
                    {(['sku', 'quantity', 'price', 'discount'] as const).map(k => (
                      <td key={k}><input className="ltr" style={{ width: k === 'sku' ? 110 : 70, ...((k === 'sku' || k === 'quantity') && (!l[k] || String(l[k]).includes('?')) ? { background: '#fde3e3' } : {}) }}
                        value={l[k] ?? ''} onChange={e => setLine(i, k, e.target.value)} /></td>
                    ))}
                    <td className="ltr muted small">{l.raw}</td>
                    <td className="muted small">{l.note}</td>
                    <td><button className="link" title="מחיקת שורה" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}>✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="toolbar" style={{ marginTop: 10 }}>
            <button className="primary" disabled={!!busy || !accountKey || !reference} onClick={download}>הורדת קובץ לחשבשבת</button>
            {(!accountKey || !reference) && <span className="bad-text small">{!cust ? 'יש לבחור לקוח' : !accountKey ? 'ללקוח אין מספר חשבון' : 'יש להזין מספר אסמכתא'}</span>}
            {issues.length > 0 && accountKey && reference && <span className="muted small">יש בעיות פתוחות. אפשר להוריד, אבל צריך לתקן לפני הקליטה.</span>}
          </div>
        </section>
      )}

      <details className="card">
        <summary>הגדרות חיבור</summary>
        <label>כתובת שרת ההזמנות
          <input className="ltr" value={server} onChange={e => { setServer(e.target.value); localStorage.setItem(LS_URL, e.target.value); }} />
        </label>
        <p className="muted small">ברירת המחדל: {DEFAULT_URL}. כרגע המסך עובד במחשב שבו רץ שרת ההזמנות. בפעם הראשונה הדפדפן עשוי לבקש אישור לגישה לרשת המקומית: יש לאשר.</p>
      </details>
    </div>
  );
}
