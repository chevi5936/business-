import { useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { fmtDate, money, openInPeriod, periods, round, sum } from '../lib/calc';
import { exportTable } from '../lib/excel';
import { agentName, CustomerTable } from './common';

export default function Debtors({ ctx, open }: { ctx: Ctx; open: (id: string) => void }) {
  const { db, summaries } = ctx;
  const ps = periods();
  const [pid, setPid] = useState('all');
  const [agent, setAgent] = useState('');
  const p = ps.find(x => x.id === pid)!;

  const value = (s: (typeof summaries)[number]) => (pid === 'all' ? s.balance : openInPeriod(s, p));
  const rows = summaries
    .filter(s => s.balance > 0.001 && value(s) > 0.001)
    .filter(s => !agent || (s.customer.agent_id ?? '') === agent)
    .sort((a, b) => value(b) - value(a));
  const total = round(sum(rows.map(value)));

  const doExport = () => exportTable(`חייבים - ${p.label}.xlsx`,
    ['לקוח', 'מספר חשבון', 'טלפון', 'סוכן', 'סטטוס', 'חוב בתקופה', 'יתרה כוללת', 'שולם', 'תשלום אחרון', 'חוב פתוח ותיק ביותר'],
    rows.map(s => [s.customer.name, s.customer.account_key ?? '', s.customer.phone ?? '', agentName(db, s.customer.agent_id), s.status,
      value(s), s.balance, s.totalPaid, fmtDate(s.lastPayment), fmtDate(s.oldestOpen)]));

  return (
    <div className="stack">
      <div className="page-head"><div className="grow"><p><b>{rows.length}</b> לקוחות, סך הכול <b>{money(total)}</b></p></div></div>
      <div className="chips">
        {ps.map(x => <button key={x.id} className={x.id === pid ? 'chip active' : 'chip'} onClick={() => setPid(x.id)}>{x.label}</button>)}
      </div>
      <div className="toolbar">
        {ctx.me.isStaff && <select value={agent} onChange={e => setAgent(e.target.value)}>
          <option value="">כל הסוכנים</option>
          {db.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>}
        <div className="spacer" />
        <button onClick={doExport} disabled={!rows.length}>ייצוא לאקסל</button>
      </div>
      <p className="muted small">
        {pid === 'all' ? 'כל הלקוחות עם יתרת חוב. בחירת תקופה מציגה חובות לפי תאריך החשבונית.' : `סכום החוב שעדיין פתוח מחשבוניות שנוצרו בתקופה: ${p.label}. התשלומים מקוזזים קודם מהחובות הישנים.`}
      </p>
      <CustomerTable rows={rows} db={db} open={open} extra={pid === 'all' ? undefined : { label: `חוב ב${p.label}`, value }} signals={ctx.signals} />
    </div>
  );
}
