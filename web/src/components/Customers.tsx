import { useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { HANDLING_STATUSES } from '../lib/types';
import { store } from '../lib/store';
import { matchCustomer } from '../lib/search';
import { useAction } from '../lib/useAction';
import { agentName, CustomerTable, Modal } from './common';
import { exportTable } from '../lib/excel';
import { fmtDate } from '../lib/calc';
import { t, tn } from '../lib/i18n';

export default function Customers({ ctx, open, preset = '' }: { ctx: Ctx; open: (id: string) => void; preset?: string }) {
  const { db, summaries } = ctx;
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(preset);
  const [handling, setHandling] = useState('');
  const [agent, setAgent] = useState('');
  const [adding, setAdding] = useState(false);
  const { run } = useAction(ctx.toast, 'הקובץ לא נוצר');

  const rows = summaries.filter(s => {
    const c = s.customer;
    if (!matchCustomer(c, q)) return false;
    if (status && s.status !== status) return false;
    if (handling && c.handling_status !== handling) return false;
    if (agent && (c.agent_id ?? '') !== (agent === '-' ? '' : agent)) return false;
    return true;
  }).sort((a, b) => b.balance - a.balance);

  return (
    <div className="stack">
      <div className="page-head">
        <div className="grow"><h2>לקוחות</h2><p>{tn('common.customers', rows.length)} ברשימה</p></div>
        <button disabled={!rows.length} onClick={() => run(() => exportTable('לקוחות.xlsx', ['לקוח', 'מספר חשבון', 'טלפון', 'מייל', 'סוכן אחראי', 'מצב החשבון', 'סטטוס טיפול', 'מה דורש טיפול', 'יתרה', 'תשלום אחרון', 'מועד הפנייה הבאה'],
          rows.map(s => [s.customer.name, s.customer.account_key ?? '', s.customer.phone ?? '', s.customer.email ?? '', agentName(db, s.customer.agent_id), s.status, s.customer.handling_status ?? '', (ctx.signals.get(s.customer.id) ?? []).map(x => x.label).join(', '), s.balance, fmtDate(s.lastPayment), fmtDate(s.customer.follow_up_date)])))}>{t('common.export')}</button>
        {ctx.me.isAdmin && <button className="primary" onClick={() => setAdding(true)}>+ לקוח חדש</button>}
      </div>
      <div className="toolbar">
        <input placeholder="חיפוש לפי שם, מספר חשבון או טלפון" value={q} onChange={e => setQ(e.target.value)} />
        <select value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">כל מצבי החשבון</option>
          {['חייב', 'שולם חלקית', 'שולם', 'זכות', 'ללא חובות'].map(s => <option key={s}>{s}</option>)}
        </select>
        <select value={handling} onChange={e => setHandling(e.target.value)}>
          <option value="">כל סטטוסי הטיפול</option>
          {HANDLING_STATUSES.map(s => <option key={s}>{s}</option>)}
        </select>
        {ctx.me.isStaff && <select value={agent} onChange={e => setAgent(e.target.value)}>
          <option value="">כל הסוכנים</option>
          <option value="-">ללא סוכן</option>
          {db.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>}
      </div>
      <CustomerTable rows={rows} db={db} open={open} signals={ctx.signals} />
      {adding && <NewCustomer ctx={ctx} onClose={() => setAdding(false)} onCreated={id => { setAdding(false); open(id); }} />}
    </div>
  );
}

function NewCustomer({ ctx, onClose, onCreated }: { ctx: Ctx; onClose: () => void; onCreated: (id: string) => void }) {
  const [f, setF] = useState({ name: '', account_key: '', phone: '', email: '', agent_id: ctx.me.agentId ?? '' });
  const { busy, run } = useAction(ctx.toast);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = f.account_key.trim();
    if (!f.name.trim()) { ctx.toast('צריך להזין את שם הלקוח.', true); return; }
    if (key && ctx.db.customers.some(c => c.account_key === key)) { ctx.toast('הלקוח כבר קיים במערכת.', true); return; }
    let id = '';
    const ok = await run(async () => {
      [{ id }] = await store.insert('customers', [{ name: f.name.trim(), account_key: key || null, phone: f.phone.trim() || null, email: f.email.trim() || null, agent_id: f.agent_id || null, handling_status: 'טרם טופל' }]);
      await ctx.reload();
    }, 'הלקוח נוסף למערכת.');
    if (ok) onCreated(id);
  };
  return (
    <Modal title="לקוח חדש" onClose={onClose}>
      <form className="form" onSubmit={save}>
        <label>שם<input required value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label>מספר חשבון בחשבשבת<input value={f.account_key} onChange={e => setF({ ...f, account_key: e.target.value })} dir="ltr" /></label>
        <label>טלפון נייד<input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} dir="ltr" /></label>
        <label>מייל<input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} dir="ltr" /></label>
        <label>סוכן אחראי
          <select disabled={!ctx.me.isAdmin} value={f.agent_id} onChange={e => setF({ ...f, agent_id: e.target.value })}>
            <option value="">—</option>
            {ctx.db.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <button className="primary" disabled={busy}>שמירה</button>
      </form>
    </Modal>
  );
}
