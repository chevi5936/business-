import { useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { isoDay, today } from '../lib/calc';
import { t, type Key } from '../lib/i18n';
import type { Dispute } from '../lib/types';
import { DisputeList } from './CareForms';
import { NotReady } from './common';

const late = (x: Dispute) => x.status !== 'resolved' && !!x.due_date && x.due_date < isoDay(today());
const FILTERS: { id: string; label: Key; cls: string; test: (x: Dispute) => boolean }[] = [
  { id: 'active', label: 'dispute.f_active', cls: 'k-warn', test: x => x.status !== 'resolved' },
  { id: 'late', label: 'dispute.f_late', cls: 'k-bad', test: late },
  { id: 'waiting', label: 'dispute.waiting', cls: '', test: x => x.status === 'waiting' },
  { id: 'done', label: 'dispute.f_done', cls: 'k-good', test: x => x.status === 'resolved' },
];

export default function DisputesPage({ ctx, open }: { ctx: Ctx; open: (id: string) => void }) {
  const [id, setId] = useState('active');
  if (ctx.db.oldServer) return <NotReady title={t('dispute.title')} />;
  const rows = ctx.db.disputes.filter(FILTERS.find(f => f.id === id)!.test)
    .sort((a, b) => id === 'done' ? (b.closed_at ?? '').localeCompare(a.closed_at ?? '') : (a.due_date ?? '9').localeCompare(b.due_date ?? '9'));
  return (
    <div className="stack">
      <div className="page-head"><div className="grow"><h2>{t('dispute.title')}</h2><p>{t('dispute.sub')}</p></div></div>
      <div className="kpis">{FILTERS.map(f => {
        const n = ctx.db.disputes.filter(f.test).length;
        return <button key={f.id} aria-pressed={f.id === id} className={`kpi ${n ? f.cls : ''} ${f.id === id ? 'on' : ''}`} onClick={() => setId(f.id)}><span>{t(f.label)}</span><b>{n}</b></button>;
      })}</div>
      <DisputeList ctx={ctx} rows={rows} open={open} />
    </div>
  );
}
