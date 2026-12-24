import { useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { fmtDate, money, round, sum, type Summary } from '../lib/calc';
import { isUnmet, isWaiting, localDay, type PromiseView } from '../lib/promises';
import { exportTable } from '../lib/excel';
import { useAction } from '../lib/useAction';
import { t, type Key } from '../lib/i18n';
import { PromiseTable } from './CareForms';
import { agentName, Empty, NotReady } from './common';

const FILTERS: { id: string; label: Key; cls: string; test: (v: PromiseView) => boolean }[] = [
  { id: 'unmet', label: 'promise.f_unmet', cls: 'k-bad', test: isUnmet },
  { id: 'today', label: 'promise.f_today', cls: 'k-warn', test: v => v.state === 'today' },
  { id: 'open', label: 'promise.f_open', cls: '', test: v => v.state === 'open' },
  { id: 'done', label: 'promise.f_done', cls: 'k-good', test: v => v.state === 'kept' || v.state === 'late' },
  { id: 'all', label: 'common.all', cls: '', test: () => true },
];

export default function PromisesPage({ ctx, open }: { ctx: Ctx; open: (id: string) => void }) {
  const [agent, setAgent] = useState('');
  const all: { s: Summary; v: PromiseView }[] = ctx.summaries.filter(s => !agent || (s.customer.agent_id ?? '-') === agent).flatMap(s => s.promises.map(v => ({ s, v })))
    .sort((a, b) => (isUnmet(b.v) || isWaiting(b.v) ? 1 : 0) - (isUnmet(a.v) || isWaiting(a.v) ? 1 : 0) || a.v.p.due_date.localeCompare(b.v.p.due_date));
  const [pick, setPick] = useState('');
  // נפתח על הקבוצה הדחופה ביותר שיש בה משהו
  const filter = FILTERS.find(f => f.id === pick) ?? FILTERS.find(f => all.some(x => f.test(x.v))) ?? FILTERS[4];
  const rows = all.filter(x => filter.test(x.v));
  const { run } = useAction(ctx.toast);
  if (ctx.db.oldServer) return <NotReady title={t('promise.title')} />;
  const decided = all.filter(x => !isWaiting(x.v) && x.v.state !== 'cancelled');
  return (
    <div className="stack">
      <div className="page-head">
        <div className="grow"><h2>{t('promise.title')}</h2><p>{t('promise.sub')}{decided.length > 0 && <>. {t('promise.rate', { kept: decided.filter(x => x.v.state === 'kept').length, all: decided.length })}</>}</p></div>
        {ctx.me.isStaff && <select aria-label={t('common.agent')} value={agent} onChange={e => setAgent(e.target.value)}><option value="">{t('common.all_agents')}</option><option value="-">{t('common.no_agent')}</option>{ctx.db.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        <button disabled={!rows.length} onClick={() => run(() => exportTable('הבטחות תשלום.xlsx', [t('common.customer'), t('common.agent'), t('promise.amount'), t('promise.due'), t('common.status'), t('promise.paid'), t('promise.source'), t('promise.by'), t('promise.made'), t('promise.note')],
          rows.map(({ s, v }) => [s.customer.name, agentName(ctx.db, s.customer.agent_id), v.p.amount, fmtDate(v.p.due_date), t(`promise.${v.state}`), v.paid, t(`promise.s_${v.p.source}`), v.p.taken_by ?? '', fmtDate(localDay(v.p.created_at)), v.p.note ?? ''])))}>{t('common.export')}</button>
      </div>
      <div className="kpis">{FILTERS.map(f => {
        const x = all.filter(y => f.test(y.v));
        return <button key={f.id} aria-pressed={filter.id === f.id} className={`kpi ${x.length ? f.cls : ''} ${filter.id === f.id ? 'on' : ''}`} onClick={() => setPick(f.id)}><span>{t(f.label)}</span><b>{x.length}</b><small dir="ltr">{money(round(sum(x.map(y => y.v.p.amount))))}</small></button>;
      })}</div>
      {rows.length || !all.length ? <PromiseTable ctx={ctx} rows={rows} open={open} /> : <Empty>{t('promise.empty_filter')}</Empty>}
    </div>
  );
}
