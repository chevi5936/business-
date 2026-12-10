import { useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { store } from '../lib/store';
import { PAY_METHODS } from '../lib/types';
import {
  DEFAULT_EMAIL, DEFAULT_EMAIL_SUBJECT, DEFAULT_WA, fillTemplate, fmtDate, mailLink, money, today, waLink,
} from '../lib/calc';
import { agentName, Modal, RiskBadge, StatusBadge } from './common';
import { CareTab, ContactInfo } from './CustomerCare';
import { GRADE_LABEL } from '../lib/insights';

const iso = () => today().toISOString().slice(0, 10);

export default function CustomerPanel({ ctx, id, onClose }: { ctx: Ctx; id: string; onClose: () => void }) {
  const { db, summaries, reload, toast, setting, me } = ctx;
  const s = summaries.find(x => x.customer.id === id);
  const [tab, setTab] = useState<'info' | 'care' | 'debts' | 'pays' | 'remind'>('care');
  if (!s) return null;
  const c = s.customer;

  const debts = db.debts.filter(x => x.customer_id === id).sort((a, b) => b.doc_date.localeCompare(a.doc_date));
  const pays = db.payments.filter(x => x.customer_id === id).sort((a, b) => b.pay_date.localeCompare(a.pay_date));
  const rems = db.reminders.filter(x => x.customer_id === id).sort((a, b) => b.sent_at.localeCompare(a.sent_at));
  const remaining = new Map(s.openDebts.map(x => [x.id, x.remaining]));

  return (
    <Modal title={c.name} onClose={onClose} wide>
      <div className="summary-row">
        <StatusBadge s={s.status} />
        <div><span className="muted small">יתרה</span><b>{money(s.balance)}</b></div>
        <div><span className="muted small">סה"כ חובות</span><b>{money(s.totalDebt)}</b></div>
        <div><span className="muted small">שולם</span><b>{money(s.totalPaid)}</b></div>
        <div><span className="muted small">תשלום אחרון</span><b>{fmtDate(s.lastPayment)}</b></div>
        <div><span className="muted small">בד"כ משלם</span><b className="small">{s.habit}</b></div>
        <div><span className="muted small">סטטוס טיפול</span><b>{c.handling_status}</b></div>
        <div><span className="muted small">לחזור ללקוח</span><b>{fmtDate(c.follow_up_date)}</b></div>
        <div><span className="muted small">סוכן אחראי</span><b>{agentName(db, c.agent_id) || 'לא משויך'}</b></div>
      </div>
      {s.balance > 0.001 && ctx.risks.get(c.id) && (() => { const r = ctx.risks.get(c.id)!; return (
        <div className="risk-box">
          <RiskBadge r={r} /> <b>ציון סיכון {r.score}/100</b> <span className="muted small">({GRADE_LABEL[r.grade]})</span>
          <ul>{r.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </div>); })()}
      <div className="tabs">
        <button className={tab === 'care' ? 'active' : ''} onClick={() => setTab('care')}>טיפול ושיחות</button>
        <button className={tab === 'info' ? 'active' : ''} onClick={() => setTab('info')}>פרטי התקשרות</button>
        <button className={tab === 'debts' ? 'active' : ''} onClick={() => setTab('debts')}>חובות ({debts.length})</button>
        <button className={tab === 'pays' ? 'active' : ''} onClick={() => setTab('pays')}>תשלומים ({pays.length})</button>
        <button className={tab === 'remind' ? 'active' : ''} onClick={() => setTab('remind')}>תזכורת</button>
      </div>

      {tab === 'info' && <ContactInfo ctx={ctx} id={id} />}

      {tab === 'care' && <CareTab ctx={ctx} id={id} />}

      {tab === 'debts' && (
        <>
          {me.isAdmin && <AddRow kind="debt" onAdd={async r => { await store.insert('debts', [{ ...r, customer_id: id, source: 'manual' }]); await reload(); toast('החוב נוסף'); }} />}
          <table className="compact">
            <thead><tr><th>תאריך</th><th>אסמכתא</th><th>תיאור</th><th>סכום</th><th>נותר לתשלום</th><th /></tr></thead>
            <tbody>{debts.map(x => (
              <tr key={x.id}>
                <td>{fmtDate(x.doc_date)}</td><td>{x.ref}</td><td>{x.description}</td><td className="num">{money(x.amount)}</td>
                <td className="num">{remaining.has(x.id) ? <b className="bad-text">{money(remaining.get(x.id)!)}</b> : <span className="good-text">שולם</span>}</td>
                <td>{me.isAdmin && <button className="link" onClick={async () => { if (confirm('למחוק את החוב?')) { await store.remove('debts', x.id); await reload(); } }}>מחיקה</button>}</td>
              </tr>))}
            </tbody>
          </table>
        </>
      )}

      {tab === 'pays' && (
        <>
          <AddRow kind="pay" onAdd={async r => { await store.insert('payments', [{ ...r, customer_id: id, source: 'manual' }]); await reload(); toast('התשלום נרשם'); }} />
          <table className="compact">
            <thead><tr><th>תאריך</th><th>סכום</th><th>אמצעי</th><th>אסמכתא</th><th>הערה</th><th /></tr></thead>
            <tbody>{pays.map(x => (
              <tr key={x.id}>
                <td>{fmtDate(x.pay_date)}</td><td className="num">{money(x.amount)}</td><td>{x.method}</td><td>{x.ref}</td><td>{x.note}</td>
                <td><button className="link" onClick={async () => { if (confirm('למחוק את התשלום?')) { await store.remove('payments', x.id); await reload(); } }}>מחיקה</button></td>
              </tr>))}
            </tbody>
          </table>
        </>
      )}

      {tab === 'remind' && (
        <Remind ctx={ctx} id={id} business={setting('business_name')} agent={agentName(db, c.agent_id)}
          waTpl={setting('tpl_wa', DEFAULT_WA)} mailSubj={setting('tpl_email_subject', DEFAULT_EMAIL_SUBJECT)} mailTpl={setting('tpl_email', DEFAULT_EMAIL)}
          history={rems} />
      )}
    </Modal>
  );
}

function AddRow({ kind, onAdd }: { kind: 'debt' | 'pay'; onAdd: (r: Record<string, unknown>) => Promise<void> }) {
  const [date, setDate] = useState(iso());
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [text, setText] = useState('');
  const [method, setMethod] = useState(PAY_METHODS[0]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    if (!n) return;
    if (kind === 'debt') await onAdd({ doc_date: date, amount: n, ref, description: text });
    else await onAdd({ pay_date: date, amount: n, ref, note: text, method });
    setAmount(''); setRef(''); setText('');
  };
  return (
    <form className="addrow" onSubmit={submit}>
      <input type="date" value={date} onChange={e => setDate(e.target.value)} required />
      <input type="number" step="0.01" placeholder="סכום" value={amount} onChange={e => setAmount(e.target.value)} required />
      {kind === 'pay' && <select value={method} onChange={e => setMethod(e.target.value)}>{PAY_METHODS.map(m => <option key={m}>{m}</option>)}</select>}
      <input placeholder="אסמכתא" value={ref} onChange={e => setRef(e.target.value)} />
      <input placeholder={kind === 'debt' ? 'תיאור' : 'הערה'} value={text} onChange={e => setText(e.target.value)} />
      <button className="primary">{kind === 'debt' ? '+ הוספת חוב' : '+ רישום תשלום'}</button>
    </form>
  );
}

function Remind({ ctx, id, business, agent, waTpl, mailSubj, mailTpl, history }: {
  ctx: Ctx; id: string; business: string; agent: string; waTpl: string; mailSubj: string; mailTpl: string;
  history: { id: string; channel: string; sent_at: string; body?: string | null }[];
}) {
  const s = ctx.summaries.find(x => x.customer.id === id)!;
  const c = s.customer;
  const [wa, setWa] = useState(() => fillTemplate(waTpl, s, agent, business));
  const [subj, setSubj] = useState(() => fillTemplate(mailSubj, s, agent, business));
  const [mail, setMail] = useState(() => fillTemplate(mailTpl, s, agent, business));

  const log = async (channel: 'email' | 'whatsapp', body: string) => {
    await store.insert('reminders', [{ customer_id: id, channel, body, level: 1, created_by: ctx.me.email, sent_at: new Date().toISOString() }]);
    await ctx.reload();
  };

  return (
    <div className="grid2">
      <div className="card flat">
        <h3>וואטסאפ</h3>
        <textarea rows={9} value={wa} onChange={e => setWa(e.target.value)} />
        {c.phone
          ? <a className="btn wa" href={waLink(c.phone, wa)} target="_blank" rel="noreferrer" onClick={() => log('whatsapp', wa)}>פתיחה בוואטסאפ ושליחה</a>
          : <p className="muted small">אין מספר טלפון ללקוח.</p>}
      </div>
      <div className="card flat">
        <h3>מייל</h3>
        <input value={subj} onChange={e => setSubj(e.target.value)} />
        <textarea rows={8} value={mail} onChange={e => setMail(e.target.value)} />
        {c.email
          ? <a className="btn" href={mailLink(c.email, subj, mail)} onClick={() => log('email', mail)}>פתיחה בתוכנת המייל ושליחה</a>
          : <p className="muted small">אין כתובת מייל ללקוח.</p>}
      </div>
      <div className="full">
        <h3>היסטוריית תזכורות</h3>
        {history.length ? <ul className="plain">{history.map(h => <li key={h.id}>{fmtDate(h.sent_at)} · {h.channel === 'email' ? 'מייל' : h.channel === 'call' ? 'שיחה' : 'וואטסאפ'}{h.body && h.channel === 'call' ? ` (${h.body.replace('שיחה: ', '')})` : ''}</li>)}</ul> : <p className="muted small">אין עדיין.</p>}
      </div>
    </div>
  );
}
