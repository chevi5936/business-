import { useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { HANDLING_STATUSES } from '../lib/types';
import { store } from '../lib/store';
import { CustomerTable, Modal } from './common';

export default function Customers({ ctx, open }: { ctx: Ctx; open: (id: string) => void }) {
  const { db, summaries } = ctx;
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [handling, setHandling] = useState('');
  const [agent, setAgent] = useState('');
  const [adding, setAdding] = useState(false);

  const rows = summaries.filter(s => {
    const c = s.customer;
    const t = q.trim();
    const digits = t.replace(/\D/g, '');
    const phones = [c.phone, c.phone2, c.contact_phone].map(x => (x ?? '').replace(/\D/g, ''));
    if (t && !(c.name.includes(t) || (c.account_key ?? '').includes(t) || (c.contact_name ?? '').includes(t)
      || (digits.length >= 3 && phones.some(x => x.includes(digits))))) return false;
    if (status && s.status !== status) return false;
    if (handling && c.handling_status !== handling) return false;
    if (agent && (c.agent_id ?? '') !== (agent === '-' ? '' : agent)) return false;
    return true;
  }).sort((a, b) => b.balance - a.balance);

  return (
    <div className="stack">
      <div className="toolbar">
        <input placeholder="חיפוש לפי שם, מפתח או טלפון" value={q} onChange={e => setQ(e.target.value)} />
        <select value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">כל סטטוסי התשלום</option>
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
        {ctx.me.isAdmin && <button className="primary" onClick={() => setAdding(true)}>+ לקוח חדש</button>}
      </div>
      <p className="muted small">{rows.length} לקוחות</p>
      <CustomerTable rows={rows} db={db} open={open} risks={ctx.risks} />
      {adding && <NewCustomer ctx={ctx} onClose={() => setAdding(false)} onCreated={id => { setAdding(false); open(id); }} />}
    </div>
  );
}

function NewCustomer({ ctx, onClose, onCreated }: { ctx: Ctx; onClose: () => void; onCreated: (id: string) => void }) {
  const [f, setF] = useState({ name: '', account_key: '', phone: '', email: '', agent_id: ctx.me.agentId ?? '' });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (f.account_key && ctx.db.customers.some(c => c.account_key === f.account_key)) { ctx.toast('מפתח החשבון כבר קיים'); return; }
    const [row] = await store.insert('customers', [{ ...f, account_key: f.account_key || null, agent_id: f.agent_id || null, handling_status: 'טרם טופל' }]);
    await ctx.reload();
    onCreated(row.id);
  };
  return (
    <Modal title="לקוח חדש" onClose={onClose}>
      <form className="form" onSubmit={save}>
        <label>שם<input required value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label>מפתח חשבון בחשבשבת<input value={f.account_key} onChange={e => setF({ ...f, account_key: e.target.value })} dir="ltr" /></label>
        <label>טלפון נייד<input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} dir="ltr" /></label>
        <label>אימייל<input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} dir="ltr" /></label>
        <label>סוכן מטפל
          <select disabled={!ctx.me.isAdmin} value={f.agent_id} onChange={e => setF({ ...f, agent_id: e.target.value })}>
            <option value="">—</option>
            {ctx.db.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <button className="primary">שמירה</button>
      </form>
    </Modal>
  );
}
