// כרטיס לקוח: פרטי התקשרות (מנהל עורך, אחרים צופים) ולשונית טיפול: תיעוד שיחה, סטטוס, תאריך חזרה ויומן.
import { useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { isDemo, store } from '../lib/store';
import { patchCare } from '../lib/actions';
import { readReply, type Reply } from '../lib/agents';
import { localDay } from '../lib/promises';
import { t } from '../lib/i18n';
import { HANDLING_STATUSES, type Activity } from '../lib/types';
import { fmtDate, isoDay, money, today, type Summary } from '../lib/calc';
import type { Draft } from './CustomerPanel';
import { useAction } from '../lib/useAction';
import { useUnsaved } from '../lib/unsaved';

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
  const { run } = useAction(toast);
  const [typing, setTyping] = useState(false);
  useUnsaved(typing);
  const patch = (p: Record<string, unknown>) => run(async () => { await store.update('customers', c.id, p); await reload(); }, t('common.saved'));
  // משווים לערך שהוצג בשדה, כדי שיציאה משדה בלי לשנות לא תדרוס עדכון שמישהו אחר עשה בינתיים
  const saveField = (el: HTMLInputElement, key: string) => {
    setTyping(false);
    const v = el.value.trim();
    if (v === el.defaultValue) return;
    if (key === 'name' && !v) { el.value = el.defaultValue; toast('שם הלקוח לא יכול להיות ריק.', true); return; }
    void patch({ [key]: v || null });
  };
  const extra = Object.entries(c.extra ?? {}).filter(([, v]) => v);

  return (
    <div className="stack">
      <div className="form two">
        {FIELDS.map(f => (
          <label key={f.key}>{f.label}
            {me.isAdmin
              ? <input key={val(f.key)} defaultValue={val(f.key)} dir={f.ltr ? 'ltr' : undefined} onInput={() => setTyping(true)} onBlur={e => saveField(e.target, f.key)} />
              : <div className="field-view">{val(f.key)
                  ? f.kind === 'tel' ? <a href={`tel:${val(f.key)}`} dir="ltr">{val(f.key)}</a>
                    : f.kind === 'mail' ? <a href={`mailto:${val(f.key)}`} dir="ltr">{val(f.key)}</a>
                    : <span dir={f.ltr ? 'ltr' : undefined}>{val(f.key)}</span>
                  : <span className="missing">חסר</span>}</div>}
          </label>
        ))}
        <label>סוכן אחראי
          <select value={c.agent_id ?? ''} disabled={!me.isAdmin} onChange={e => patch({ agent_id: e.target.value || null })}>
            <option value="">{t('common.no_agent')}</option>
            {db.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        {!db.oldServer && <label>{t('card.track')}
          <select value={c.track ?? ''} disabled={!me.isAdmin} onChange={e => patch({ track: e.target.value || null })}>
            <option value="">{t('card.track_regular')}</option>
            {ctx.rules.tracks.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>}
      </div>
      {extra.length > 0 && (
        <div className="card flat">
          <h3>פרטים נוספים מחשבשבת</h3>
          <table className="compact"><tbody>{extra.map(([k, v]) => <tr key={k}><td>{k}</td><td dir="ltr">{v}</td></tr>)}</tbody></table>
        </div>
      )}
      {!me.isAdmin && <p className="muted small">את פרטי הלקוח, הסוכן האחראי ותהליך הגבייה אפשר לשנות רק בהרשאת מנהל.</p>}
    </div>
  );
}

interface Item { at: string; group: 'contact' | 'money' | 'plan'; label: string; text?: string; by?: string | null }

export function CareTab({ ctx, s, onPromise, onDispute }: { ctx: Ctx; s: Summary; onPromise: (p: NonNullable<Draft['promise']>) => void; onDispute: (x: NonNullable<Draft['dispute']>) => void }) {
  const { reload, toast } = ctx;
  const c = s.customer, id = c.id;
  // null = לא נגעו בשדה, ולכן מוצג ונשאר הערך העדכני מהמסד גם אם מישהו אחר שינה אותו עכשיו
  const [newStatus, setStatus] = useState<string | null>(null);
  const [newFollow, setFollow] = useState<string | null>(null);
  const status = newStatus ?? c.handling_status ?? 'טרם טופל';
  const follow = newFollow ?? c.follow_up_date ?? '';
  const [text, setText] = useState('');
  const [group, setGroup] = useState<'all' | 'contact' | 'money'>('all');
  const { busy, run } = useAction(toast);
  useUnsaved(!!text.trim() || newStatus !== null || newFollow !== null);

  const save = async (kind: 'call' | 'note') => {
    if (kind === 'note' && !text.trim() && newStatus === null && newFollow === null) { toast('אין מה לשמור. אפשר לכתוב הערה, לשנות סטטוס או לקבוע מועד.', true); return; }
    await run(async () => {
      await patchCare(ctx, c, { ...(newStatus !== null ? { handling_status: status } : {}), ...(newFollow !== null ? { follow_up_date: follow || null } : {}) });
      if (text.trim() || kind === 'call') {
        await store.insert('activities', [{ customer_id: id, kind, body: text.trim() || null, created_by: isDemo ? ctx.me.label : ctx.me.email, created_at: new Date().toISOString() }]);
        if (isDemo && kind === 'call') await store.update('customers', id, { last_contact_at: new Date().toISOString() });
      }
      await reload();
      setText(''); setStatus(null); setFollow(null);
    }, kind === 'call' ? t('send.call_saved') : t('common.saved'));
  };

  const items = timeline(ctx, s).filter(x => group === 'all' || x.group === group || x.group === 'plan');

  return (
    <div className="stack">
      <div className="card flat care-form">
        <h3>{t('card.form')}</h3>
        <div className="form two">
          <label>{t('card.handling')}
            <select value={status} onChange={e => setStatus(e.target.value)}>
              {HANDLING_STATUSES.map(x => <option key={x}>{x}</option>)}
            </select>
          </label>
          <label>{t('card.next')}
            <input type="date" value={follow} onChange={e => setFollow(e.target.value)} />
          </label>
          <label className="full">{t('send.what')}
            <textarea rows={3} value={text} onChange={e => setText(e.target.value)} />
          </label>
        </div>
        <div className="actions">
          {c.phone && <a className="btn" href={`tel:${c.phone}`}>{t('send.dial')} <span dir="ltr">{c.phone}</span></a>}
          <span className="spacer" />
          <button disabled={busy} onClick={() => save('note')}>שמירת הערה</button>
          <button className="primary" disabled={busy} onClick={() => save('call')}>שמירת שיחה</button>
        </div>
        <ReplyReader canForm={!ctx.db.oldServer} onPromise={onPromise} onDispute={onDispute} onNote={x => setText(y => [y, x].filter(Boolean).join('\n'))} />
      </div>

      <div className="card flat">
        <div className="row-between"><h3>{t('card.tab_time')}</h3>
          <div className="seg">{(['all', 'contact', 'money'] as const).map(g => <button key={g} aria-pressed={group === g} className={group === g ? 'active' : ''} onClick={() => setGroup(g)}>{t(`card.tl_${g}`)}</button>)}</div></div>
        {items.length ? (
          <ul className="timeline">
            {items.map((x, i) => (
              <li key={i} className={x.group}>
                <span className="tl-date">{when(x.at)}</span>
                <div><b>{x.group === 'plan' && `${t('card.planned')}: `}{x.label}</b>
                  {x.text && <span className="tl-text">{x.text}</span>}
                  {x.by && <span className="muted small"><bdi>{x.by}</bdi></span>}</div>
              </li>
            ))}
          </ul>
        ) : <p className="muted">{t('card.tl_empty')}</p>}
        {c.notes && <p className="muted small">{t('card.legacy_notes')}: {c.notes}</p>}
      </div>
    </div>
  );
}

/** מדביקים תשובה של לקוח, המערכת מזהה מה הוא ביקש ומכינה טופס. השמירה תמיד בידי אדם */
function ReplyReader({ canForm, onPromise, onDispute, onNote }: { canForm: boolean; onPromise: (p: NonNullable<Draft['promise']>) => void; onDispute: (x: NonNullable<Draft['dispute']>) => void; onNote: (x: string) => void }) {
  const [text, setText] = useState('');
  const [r, setR] = useState<Reply | null>(null);
  useUnsaved(!!text.trim());
  const clear = () => { setText(''); setR(null); };
  const quote = `תשובת הלקוח: ${text.trim()}`;
  return (
    <details className="fold">
      <summary>{t('card.reply')}</summary>
      <div className="form reply">
        <p className="muted small">{t('card.reply_help')}</p>
        <textarea rows={3} aria-label={t('card.reply')} value={text} onChange={e => { setText(e.target.value); setR(null); }} />
        <div className="actions">
          <button disabled={!text.trim()} onClick={() => setR(readReply(text))}>{t('card.reply_read')}</button>
          {r && <>
            <span>{r.why}{r.date && ` ${t('common.date')}: ${fmtDate(r.date)}.`}{r.amount && ` ${t('common.amount')}: ${money(r.amount)}.`}</span>
            {canForm && r.intent === 'promise' && <button className="primary" onClick={() => { onPromise({ amount: r.amount, date: r.date, note: quote }); clear(); }}>{t('card.reply_promise')}</button>}
            {canForm && r.reason && <button className="primary" onClick={() => { onDispute({ reason: r.reason, amount: r.amount, description: quote }); clear(); }}>{t('card.reply_dispute')}</button>}
            <button onClick={() => { onNote(quote); clear(); }}>{t('card.reply_note')}</button>
          </>}
        </div>
      </div>
    </details>
  );
}

/** כל מה שקרה עם הלקוח, במקום אחד ולפי סדר: מתוכנן קודם, ואחריו מהחדש לישן */
function timeline(ctx: Ctx, s: Summary): Item[] {
  const { db } = ctx, id = s.customer.id;
  const acts = db.activities.filter(a => a.customer_id === id);
  const calls = acts.filter(a => a.kind === 'call').map(a => Date.parse(a.created_at));
  const now = isoDay(today());
  const past: Item[] = [
    ...acts.map(a => ({ at: a.created_at, group: 'contact' as const, label: t(`time.${a.kind}`), by: a.created_by, text: describe(a) })),
    // שיחה נרשמת גם כתזכורת, ולכן מציגים אותה פעם אחת
    ...db.reminders.filter(r => r.customer_id === id && !(r.channel === 'call' && calls.some(x => Math.abs(x - Date.parse(r.sent_at)) < 300000)))
      .map(r => ({ at: r.sent_at, group: 'contact' as const, label: t(`time.${r.channel}`), by: r.created_by, text: r.body ?? '' })),
    ...s.promises.map(v => ({ at: v.p.created_at, group: 'contact' as const, label: t('time.promise'), by: v.p.taken_by, text: `${t('time.promise_text', { amount: money(v.p.amount), date: fmtDate(v.p.due_date) })}. ${t(`promise.${v.state}`)}.${v.p.note ? ` ${v.p.note}` : ''}` })),
    ...db.debts.filter(x => x.customer_id === id).map(x => ({ at: x.doc_date, group: 'money' as const, label: t('time.debt'), text: [x.ref, money(x.amount), x.description].filter(Boolean).join(', ') })),
    ...db.payments.filter(x => x.customer_id === id).map(x => ({ at: x.pay_date, group: 'money' as const, label: t('time.payment'), text: [money(x.amount), x.method, x.ref].filter(Boolean).join(', ') })),
  ].sort((a, b) => localDay(b.at).localeCompare(localDay(a.at)) || b.at.localeCompare(a.at));
  const plan: Item[] = [
    ...s.promises.filter(v => v.state === 'open' || v.state === 'today').map(v => ({ at: v.p.due_date, group: 'plan' as const, label: t('time.promise'), text: money(v.p.amount) })),
    ...s.disputes.filter(x => x.due_date).map(x => ({ at: x.due_date!, group: 'plan' as const, label: t('time.dispute_target'), text: t(`dispute.r_${x.reason}`), by: x.owner })),
    ...(s.customer.follow_up_date && s.customer.follow_up_date >= now && !s.promises.some(v => v.p.due_date === s.customer.follow_up_date) ? [{ at: s.customer.follow_up_date, group: 'plan' as const, label: t('time.follow_up') }] : []),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return [...plan, ...past];
}

// תאריך ושעה לפי שעון המחשב (הנתונים נשמרים ב-UTC)
function when(at: string): string {
  if (at.length <= 10) return fmtDate(at);
  return `${fmtDate(localDay(at))} ${new Date(at).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}`;
}

function describe(a: Activity): string {
  const move = (x: string) => t('time.from_to', { a: a.old_value ?? x, b: a.new_value ?? x });
  if (a.kind === 'status') return move('—');
  if (a.kind === 'follow_up') return a.new_value ? t('time.follow_set', { date: fmtDate(a.new_value) }) : t('time.follow_off');
  if (a.kind === 'assign') return move(t('common.no_agent'));
  if (a.kind === 'dispute') return [t(`dispute.${(a.new_value ?? 'open') as 'open' | 'waiting' | 'resolved'}`), a.body].filter(Boolean).join('. ');
  return a.body ?? '';
}
