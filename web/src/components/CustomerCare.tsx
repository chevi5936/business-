// כרטיס לקוח: פרטי התקשרות (מנהל עורך, אחרים צופים) ולשונית טיפול: תיעוד שיחה, סטטוס, תאריך חזרה ויומן.
import { useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { isDemo, store } from '../lib/store';
import { HANDLING_STATUSES, type Activity } from '../lib/types';
import { fmtDate } from '../lib/calc';

const FIELDS: { key: string; label: string; ltr?: boolean; kind?: 'tel' | 'mail' }[] = [
  { key: 'name', label: 'שם העסק / הלקוח' },
  { key: 'account_key', label: 'מספר חשבון בחשבשבת', ltr: true },
  { key: 'phone', label: 'טלפון ראשי', ltr: true, kind: 'tel' },
  { key: 'phone2', label: 'טלפון נוסף', ltr: true, kind: 'tel' },
  { key: 'contact_name', label: 'איש קשר' },
  { key: 'contact_phone', label: 'נייד של איש הקשר', ltr: true, kind: 'tel' },
  { key: 'address', label: 'כתובת' },
  { key: 'city', label: 'עיר' },
  { key: 'email', label: 'דוא"ל', ltr: true, kind: 'mail' },
];

export function ContactInfo({ ctx, id }: { ctx: Ctx; id: string }) {
  const { db, me, reload, toast } = ctx;
  const c = db.customers.find(x => x.id === id)!;
  const val = (k: string) => ((c as unknown as Record<string, string | null | undefined>)[k] ?? '').toString();
  const patch = async (p: Record<string, unknown>) => {
    try { await store.update('customers', c.id, p); await reload(); toast('נשמר'); }
    catch (e) { toast('לא נשמר: ' + (e as Error).message); }
  };
  const extra = Object.entries(c.extra ?? {}).filter(([, v]) => v);

  return (
    <div className="stack">
      <div className="form two">
        {FIELDS.map(f => (
          <label key={f.key}>{f.label}
            {me.isAdmin
              ? <input defaultValue={val(f.key)} dir={f.ltr ? 'ltr' : undefined}
                  onBlur={e => e.target.value.trim() !== val(f.key) && patch({ [f.key]: e.target.value.trim() || null })} />
              : <div className="field-view">{val(f.key)
                  ? f.kind === 'tel' ? <a href={`tel:${val(f.key)}`} dir="ltr">{val(f.key)}</a>
                    : f.kind === 'mail' ? <a href={`mailto:${val(f.key)}`} dir="ltr">{val(f.key)}</a>
                    : <span dir={f.ltr ? 'ltr' : undefined}>{val(f.key)}</span>
                  : <span className="missing">חסר</span>}</div>}
          </label>
        ))}
        <label>סוכן אחראי
          <select value={c.agent_id ?? ''} disabled={!me.isAdmin} onChange={e => patch({ agent_id: e.target.value || null })}>
            <option value="">לא משויך</option>
            {db.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      </div>
      {extra.length > 0 && (
        <div className="card flat">
          <h3>פרטים נוספים מחשבשבת</h3>
          <table className="compact"><tbody>{extra.map(([k, v]) => <tr key={k}><td>{k}</td><td dir="ltr">{v}</td></tr>)}</tbody></table>
        </div>
      )}
      {!me.isAdmin && <p className="muted small">את פרטי הלקוח והשיוך לסוכן משנה רק מנהל המערכת. מה שחסר מסומן "חסר" ולא הושלם.</p>}
    </div>
  );
}

const KIND_LABEL: Record<string, string> = {
  call: 'שיחה', note: 'הערה', status: 'שינוי סטטוס', follow_up: 'תאריך חזרה', assign: 'העברה לסוכן', reminder: 'תזכורת',
  whatsapp: 'וואטסאפ', email: 'מייל',
};

export function CareTab({ ctx, id }: { ctx: Ctx; id: string }) {
  const { db, reload, toast } = ctx;
  const c = db.customers.find(x => x.id === id)!;
  const [status, setStatus] = useState(c.handling_status ?? 'טרם טופל');
  const [follow, setFollow] = useState(c.follow_up_date ?? '');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (kind: 'call' | 'note') => {
    if (kind === 'note' && !text.trim()) { toast('כתבי את ההערה'); return; }
    setBusy(true);
    try {
      const p: Record<string, unknown> = {};
      if (status !== c.handling_status) p.handling_status = status;
      if ((follow || null) !== (c.follow_up_date ?? null)) p.follow_up_date = follow || null;
      if (Object.keys(p).length) {
        await store.update('customers', c.id, p);
        // בשרת השינויים נרשמים ביומן אוטומטית. בהדגמה אין שרת, אז רושמים כאן.
        if (isDemo) {
          const rows: Partial<Activity>[] = [];
          if (p.handling_status) rows.push({ kind: 'status', old_value: c.handling_status, new_value: status });
          if ('follow_up_date' in p) rows.push({ kind: 'follow_up', old_value: c.follow_up_date, new_value: follow || null });
          await store.insert('activities', rows.map(r => ({ ...r, customer_id: c.id, created_by: ctx.me.label, created_at: new Date().toISOString() })));
        }
      }
      if (text.trim() || kind === 'call') {
        await store.insert('activities', [{ customer_id: c.id, kind, body: text.trim() || null, created_by: isDemo ? ctx.me.label : ctx.me.email, created_at: new Date().toISOString() }]);
        if (isDemo && kind === 'call') await store.update('customers', c.id, { last_contact_at: new Date().toISOString() });
      }
      setText('');
      await reload();
      toast(kind === 'call' ? 'השיחה נשמרה' : 'נשמר');
    } catch (e) { toast('לא נשמר: ' + (e as Error).message); }
    setBusy(false);
  };

  // יומן: פעולות טיפול + תזכורות שנשלחו
  const items = [
    ...db.activities.filter(a => a.customer_id === id).map(a => ({ at: a.created_at, kind: a.kind, by: a.created_by, text: describe(a) })),
    ...db.reminders.filter(r => r.customer_id === id && !(r.channel === 'call' && db.activities.some(a =>
      a.customer_id === id && a.kind === 'call' && Math.abs(Date.parse(a.created_at) - Date.parse(r.sent_at)) < 300000))).map(r => ({ at: r.sent_at, kind: r.channel as string, by: r.created_by, text: r.body ?? '' })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <div className="stack">
      <div className="card flat care-form">
        <h3>תיעוד שיחה או הערה</h3>
        <div className="form two">
          <label>סטטוס טיפול
            <select value={status} onChange={e => setStatus(e.target.value)}>
              {HANDLING_STATUSES.map(x => <option key={x}>{x}</option>)}
            </select>
          </label>
          <label>לחזור ללקוח בתאריך
            <input type="date" value={follow} onChange={e => setFollow(e.target.value)} />
          </label>
          <label className="full">מה סוכם עם הלקוח?
            <textarea rows={3} value={text} onChange={e => setText(e.target.value)} placeholder="למשל: ישלם 2,000 ₪ ביום חמישי בהעברה בנקאית" />
          </label>
        </div>
        <div className="actions">
          {c.phone && <a className="btn" href={`tel:${c.phone}`}>חיוג {c.phone}</a>}
          <span className="spacer" />
          <button disabled={busy} onClick={() => save('note')}>שמירת הערה</button>
          <button className="primary" disabled={busy} onClick={() => save('call')}>שמירת שיחה</button>
        </div>
        <p className="muted small">שיחה אחרונה: {c.last_contact_at ? when(c.last_contact_at) : 'אין'}</p>
      </div>

      <div className="card flat">
        <h3>היסטוריית טיפול</h3>
        {items.length ? (
          <ul className="timeline">
            {items.map((x, i) => (
              <li key={i}>
                <span className="tl-date">{when(x.at)}</span>
                <b>{KIND_LABEL[x.kind] ?? x.kind}</b>
                {x.text && <span className="tl-text">{x.text}</span>}
                {x.by && <span className="muted small"> · {x.by}</span>}
              </li>
            ))}
          </ul>
        ) : <p className="muted">עדיין אין תיעוד ללקוח הזה.</p>}
        {c.notes && <p className="muted small">הערות מהגרסה הקודמת: {c.notes}</p>}
      </div>
    </div>
  );
}

// תאריך ושעה לפי שעון המחשב (הנתונים נשמרים ב-UTC)
function when(at: string): string {
  if (at.length <= 10) return fmtDate(at);
  const t = new Date(at);
  return t.toLocaleDateString('he-IL') + ' ' + t.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
}

function describe(a: Activity): string {
  if (a.kind === 'status') return `${a.old_value ?? '—'} ← ${a.new_value ?? '—'}`;
  if (a.kind === 'follow_up') return a.new_value ? `לחזור ב-${fmtDate(a.new_value)}` : 'בוטל תאריך החזרה';
  if (a.kind === 'assign') return `${a.old_value ?? 'ללא סוכן'} ← ${a.new_value ?? 'ללא סוכן'}`;
  return a.body ?? '';
}
