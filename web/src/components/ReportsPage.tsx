// דוחות. לכל מספר יש הסבר איך הוא מחושב, ותחזית אף פעם לא מוצגת כעובדה.
import { useMemo, useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { fmtDate, lastContact, money, d, today } from '../lib/calc';
import { agentStats, backTest, daysBetween, daysLate, forecast, metrics } from '../lib/insights';
import { rulesFor } from '../lib/collector';
import { checkData } from '../lib/quality';
import { localDay } from '../lib/promises';
import { exportTable } from '../lib/excel';
import { useAction } from '../lib/useAction';
import { t, tn } from '../lib/i18n';
import Dashboard from './Dashboard';
import Debtors from './Debtors';
import { agentName, CustomerTable, Empty, How } from './common';

export const REPORTS = ['reports', 'debtors', 'forecast', 'performance', 'quality'] as const;
export type Report = (typeof REPORTS)[number];
const LABEL = { reports: 'reports.overview', debtors: 'reports.aging', forecast: 'reports.forecast', performance: 'reports.performance', quality: 'reports.quality' } as const;

export default function ReportsPage({ ctx, open, go, tab }: { ctx: Ctx; open: (id: string) => void; go: (tab: string, status?: string) => void; tab: Report }) {
  const tabs = REPORTS.filter(x => x !== 'quality' || ctx.me.isStaff);
  return (
    <div className="stack">
      <div className="page-head"><div className="grow"><h2>{t('reports.title')}</h2></div>
        <div className="chips">{tabs.map(x => <button key={x} aria-current={tab === x ? 'page' : undefined} className={tab === x ? 'chip active' : 'chip'} onClick={() => go(x)}>{t(LABEL[x])}</button>)}</div>
      </div>
      {tab === 'reports' && <Dashboard ctx={ctx} open={open} go={go} />}
      {tab === 'debtors' && <Debtors ctx={ctx} open={open} />}
      {tab === 'forecast' && <Forecast ctx={ctx} open={open} />}
      {tab === 'performance' && <Performance ctx={ctx} open={open} />}
      {tab === 'quality' && ctx.me.isStaff && <Quality ctx={ctx} open={open} />}
    </div>
  );
}

function Forecast({ ctx, open }: { ctx: Ctx; open: (id: string) => void }) {
  const { db, summaries } = ctx;
  const [days, setDays] = useState(30);
  const all = useMemo(() => [7, 30, 60].map(n => ({ n, f: forecast(db, summaries, n) })), [db, summaries]);
  const back = useMemo(() => backTest(db), [db]);
  const f = all.find(x => x.n === days)!.f;
  const { run } = useAction(ctx.toast);
  return (
    <>
      <div className="kpis three">{all.map(({ n, f: x }) => (
        <button key={n} aria-pressed={days === n} className={`kpi ${days === n ? 'on' : ''}`} onClick={() => setDays(n)}>
          <span>{t('reports.in_days', { n })}</span><b>{money(Math.round(x.total))}</b>
          <small>{t('reports.from_promises', { v: money(Math.round(x.promised)) })}</small><small>{t('reports.from_pace', { v: money(Math.round(x.pace)) })}</small>
        </button>))}</div>
      <p><b>{t('reports.forecast_note')}</b> {f.unknown > 0 && tn('reports.unknown', f.unknown, { total: money(Math.round(f.unknownTotal)) })}</p>
      <How>{t('reports.forecast_how')}</How>
      <section className="card"><h3>{t('reports.back_title')}</h3>
        <p>{back ? t('reports.back', { day: fmtDate(back.day), expected: money(Math.round(back.expected)), actual: money(Math.round(back.actual)) }) : t('reports.back_none')}</p>
        {back && <How>{t('reports.back_how')}</How>}
      </section>
      {f.rows.length > 0 && <>
        <div className="toolbar"><h3 className="grow">{t('reports.in_days', { n: days })}</h3><button onClick={() => run(() => exportTable(`תחזית ${days} ימים.xlsx`, [t('common.customer'), t('common.agent'), t('common.balance'), t('reports.promise_col'), t('reports.pace_col')], f.rows.map(r => [r.summary.customer.name, agentName(db, r.summary.customer.agent_id), r.summary.balance, r.promised, r.pace])))}>{t('common.export')}</button></div>
        <div className="table-wrap"><table>
          <thead><tr><th>{t('common.customer')}</th><th className="num">{t('common.balance')}</th><th className="num hide-sm">{t('reports.promise_col')}</th><th className="num hide-sm">{t('reports.pace_col')}</th><th className="num">{t('reports.expected_col')}</th></tr></thead>
          <tbody>{f.rows.slice(0, 50).map(r => <tr key={r.summary.customer.id}><td><button className="link" onClick={() => open(r.summary.customer.id)}>{r.summary.customer.name}</button></td><td className="num">{money(r.summary.balance)}</td><td className="num hide-sm">{money(Math.round(r.promised))}</td><td className="num hide-sm">{money(Math.round(r.pace))}</td><td className="num"><b>{money(Math.round(r.promised + r.pace))}</b></td></tr>)}</tbody>
        </table></div>
      </>}
    </>
  );
}

function Performance({ ctx, open }: { ctx: Ctx; open: (id: string) => void }) {
  const { db, summaries, rules } = ctx;
  const m = useMemo(() => metrics(db, summaries, rules.defaultTerms), [db, summaries, rules.defaultTerms]);
  const stats = useMemo(() => agentStats(db, summaries), [db, summaries]);
  const idle = useMemo(() => summaries.map(s => {
    const c = lastContact(s);
    return { s, late: daysLate(s, rulesFor(s.customer, rules).terms), quiet: c ? daysBetween(d(localDay(c)), today()) : Infinity, contact: c };
  }).filter(x => x.late > 0 && x.quiet >= rules.untouchedDays && !isLegal(x.s.customer.handling_status)).sort((a, b) => b.s.balance - a.s.balance), [summaries, rules]);
  const tile = (label: string, v: string | null, how: string) => <div className="kpi"><span>{label}</span><b className={v ? '' : 'none'}>{v ?? t('reports.no_history')}</b>{!v && <small>{t('reports.no_history_sub')}</small>}<How>{how}</How></div>;
  return (
    <>
      <div className="kpis three">
        {tile(t('reports.dso'), m.dso === null ? null : t('reports.days', { n: m.dso }), t('reports.dso_how'))}
        {tile(t('reports.cei'), m.cei === null ? null : `${m.cei}%`, t('reports.cei_how'))}
        {tile(t('reports.avg'), m.avgDays === null ? null : t('reports.days', { n: m.avgDays }), t('reports.avg_how'))}
      </div>
      <section className="card"><h3>{t('reports.agents')}</h3>
        <div className="scroll-x"><table className="compact">
          <thead><tr><th>{t('common.agent')}</th><th className="num">{t('reports.a_open')}</th><th className="num">{t('reports.a_collected')}</th><th className="num">{t('reports.a_contacts')}</th><th className="num">{t('reports.a_answered')}</th><th className="num">{t('reports.a_kept')}</th></tr></thead>
          <tbody>{stats.map(a => <tr key={a.id}><td>{a.name}</td><td className="num">{money(Math.round(a.open))}</td><td className="num"><b>{money(Math.round(a.collected30))}</b></td><td className="num">{a.contacts30}</td><td className="num">{a.answered30}</td><td className="num">{a.decided ? `${a.kept}/${a.decided}` : '—'}</td></tr>)}</tbody>
        </table></div>
        <How>{t('reports.agents_how')}</How>
      </section>
      <section className="card"><h3>{t('reports.untreated')} ({idle.length})</h3><p className="muted small">{t('reports.untreated_sub', { n: rules.untouchedDays })}</p>
        {idle.length ? <div className="scroll-x"><table className="compact">
          <thead><tr><th>{t('common.customer')}</th><th>{t('common.agent')}</th><th className="num">{t('common.balance')}</th><th className="num">{t('reports.late')}</th><th>{t('reports.last_contact')}</th></tr></thead>
          <tbody>{idle.slice(0, 30).map(x => <tr key={x.s.customer.id}><td><button className="link" onClick={() => open(x.s.customer.id)}>{x.s.customer.name}</button></td><td>{agentName(db, x.s.customer.agent_id)}</td><td className="num">{money(x.s.balance)}</td><td className="num">{x.late}</td><td>{x.contact ? fmtDate(localDay(x.contact)) : t('daily.quiet_never')}</td></tr>)}</tbody>
        </table></div> : <p>{t('reports.untreated_none')}</p>}
      </section>
    </>
  );
}
const isLegal = (x?: string | null) => x === 'משפטי';

function Quality({ ctx, open }: { ctx: Ctx; open: (id: string) => void }) {
  const list = useMemo(() => checkData(ctx.db, ctx.summaries), [ctx.db, ctx.summaries]);
  const [id, setId] = useState('');
  const cur = list.find(x => x.id === id);
  return (
    <>
      <p className="muted">{t('reports.quality_sub')}</p>
      {!list.length && <Empty>{t('reports.quality_ok')}</Empty>}
      {list.map(x => (
        <section className="card" key={x.id}>
          <div className="row-between"><h3><span className={`badge ${x.tone}`}>{x.customers.length || '!'}</span> {x.title}</h3>
            {x.customers.length > 0 && <button aria-expanded={id === x.id} onClick={() => setId(id === x.id ? '' : x.id)}>{id === x.id ? t('common.close') : tn('common.customers', x.customers.length)}</button>}</div>
          <p>{x.detail}</p>
          {cur?.id === x.id && <CustomerTable rows={ctx.summaries.filter(s => x.customers.includes(s.customer.id))} db={ctx.db} open={open} />}
        </section>
      ))}
    </>
  );
}
