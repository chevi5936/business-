// טפסים שמופיעים גם בכרטיס הלקוח וגם במסך העבודה: הבטחת תשלום ובירור.
import { useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { fmtDate, money, today, isoDay, type Summary } from '../lib/calc';
import { addPromise, cancelPromise, inDays, openDispute, updateDispute } from '../lib/actions';
import { isUnmet, isWaiting, localDay, type PromiseState, type PromiseView } from '../lib/promises';
import type { Dispute, DisputeReason, PromiseSource } from '../lib/types';
import { useAction } from '../lib/useAction';
import { useUnsaved } from '../lib/unsaved';
import { t } from '../lib/i18n';
import { Empty } from './common';

const SOURCES: PromiseSource[] = ['phone', 'whatsapp', 'email', 'meeting', 'other'];
export const REASONS: DisputeReason[] = ['no_invoice', 'amount', 'goods', 'credit', 'paid', 'other'];
const TONE: Record<PromiseState, string> = { open: 'info', today: 'warn', kept: 'good', late: 'warn', partial: 'bad', broken: 'bad', cancelled: 'muted' };

export function PromiseBadge({ v }: { v: PromiseView }) {
  const old = v.replaced && (v.state === 'broken' || v.state === 'partial');
  return <><span className={`badge ${TONE[v.state]}`}>{t(`promise.${v.state}`)}</span>{old && <small className="muted"> {t('promise.replaced')}</small>}</>;
}

export function PromiseForm({ ctx, s, init, done }: { ctx: Ctx; s: Summary; init?: { amount?: number; date?: string; note?: string; source?: PromiseSource }; done?: () => void }) {
  const [amount, setAmount] = useState(String(init?.amount ?? s.balance));
  const [due, setDue] = useState(init?.date ?? inDays(ctx.rules.promiseDays));
  const [source, setSource] = useState<PromiseSource>(init?.source ?? 'phone');
  const [note, setNote] = useState(init?.note ?? '');
  const { busy, run } = useAction(ctx.toast);
  useUnsaved(!!note.trim());
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    if (!(n > 0)) return ctx.toast(t('promise.bad_amount'), true);
    if (n > s.balance + 0.001) return ctx.toast(t('promise.too_much', { balance: money(s.balance) }), true);
    if (!due || due < isoDay(today())) return ctx.toast(t('promise.bad_date'), true);
    if (await run(async () => { await addPromise(ctx, s.customer, { amount: n, due_date: due, source, note: note.trim() }); await ctx.reload(); }, t('promise.saved', { amount: money(n), date: fmtDate(due) }))) { setNote(''); done?.(); }
  };
  return (
    <form className="form four" onSubmit={save} aria-label={t('promise.new')}>
      <label>{t('promise.amount')}<input type="number" step="0.01" min="0" dir="ltr" value={amount} onChange={e => setAmount(e.target.value)} required /></label>
      <label>{t('promise.due')}<input type="date" min={isoDay(today())} value={due} onChange={e => setDue(e.target.value)} required /></label>
      <label>{t('promise.source')}<select value={source} onChange={e => setSource(e.target.value as PromiseSource)}>{SOURCES.map(x => <option key={x} value={x}>{t(`promise.s_${x}`)}</option>)}</select></label>
      <label>{t('promise.note')}<input value={note} onChange={e => setNote(e.target.value)} /></label>
      <div className="full actions"><button className="primary" disabled={busy}>{t('promise.new')}</button></div>
    </form>
  );
}

export function PromiseTable({ ctx, rows, open }: { ctx: Ctx; rows: { s: Summary; v: PromiseView }[]; open?: (id: string) => void }) {
  const { busy, run } = useAction(ctx.toast);
  if (!rows.length) return <Empty>{t('promise.empty')}</Empty>;
  return (
    <div className="table-wrap"><table>
      <thead><tr>{open && <th>{t('common.customer')}</th>}<th className="num">{t('promise.amount')}</th><th>{t('common.status')}</th><th>{t('promise.due')}</th><th className="num hide-sm">{t('promise.paid')}</th><th className="hide-sm">{t('promise.source')}</th><th className="hide-sm">{t('promise.by')}</th><th className="hide-sm">{t('promise.note')}</th><th /></tr></thead>
      <tbody>{rows.map(({ s, v }) => (
        <tr key={v.p.id}>
          {open && <td><button className="link" onClick={() => open(s.customer.id)}><b>{s.customer.name}</b></button></td>}
          <td className="num"><b>{money(v.p.amount)}</b></td><td><PromiseBadge v={v} /></td><td>{fmtDate(v.p.due_date)}</td>
          <td className="num hide-sm">{money(v.paid)}</td><td className="hide-sm">{t(`promise.s_${v.p.source}`)}</td>
          <td className="hide-sm small"><bdi>{v.p.taken_by}</bdi><br /><span className="muted">{fmtDate(localDay(v.p.created_at))}</span></td>
          <td className="hide-sm small">{v.p.cancelled_at ? v.p.cancel_reason : v.p.note}</td>
          <td>{(isWaiting(v) || isUnmet(v)) && <button className="link" disabled={busy} onClick={() => {
            const why = prompt(t('promise.cancel_ask'))?.trim();
            if (why) void run(async () => { await cancelPromise(ctx, v.p, why); await ctx.reload(); }, t('promise.cancel_done'));
          }}>{t('promise.cancel')}</button>}</td>
        </tr>))}</tbody>
    </table></div>
  );
}

export function DisputeForm({ ctx, s, init, done }: { ctx: Ctx; s: Summary; init?: { reason?: DisputeReason; description?: string; amount?: number }; done?: () => void }) {
  const [reason, setReason] = useState<DisputeReason>(init?.reason ?? 'no_invoice');
  const [debt, setDebt] = useState('');
  const [amount, setAmount] = useState(init?.amount ? String(init.amount) : '');
  const [desc, setDesc] = useState(init?.description ?? '');
  const [owner, setOwner] = useState('');
  const [due, setDue] = useState(inDays(7));
  const [doc, setDoc] = useState('');
  const { busy, run } = useAction(ctx.toast);
  useUnsaved(!!desc.trim());
  const free = s.openDebts.filter(x => !s.disputes.some(q => q.debt_id === x.id));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!desc.trim()) return ctx.toast(t('dispute.need_desc'), true);
    if (doc.trim() && !/^https:\/\//i.test(doc.trim())) return ctx.toast(t('dispute.bad_link'), true);
    const x = free.find(y => y.id === debt);
    if (await run(async () => {
      await openDispute(ctx, s.customer, { debt_id: x?.id ?? null, debt_ref: x?.ref ?? null, reason, amount: Number(amount) > 0 ? Number(amount) : null, description: desc.trim(), doc_link: doc.trim() || null, owner: owner.trim() || null, due_date: due || null });
      await ctx.reload();
    }, t(x ? 'dispute.opened_ok' : 'dispute.opened_all'))) { setDesc(''); setAmount(''); setDebt(''); setDoc(''); done?.(); }
  };
  return (
    <form className="form four" onSubmit={save} aria-label={t('dispute.new')}>
      <label>{t('dispute.reason')}<select value={reason} onChange={e => setReason(e.target.value as DisputeReason)}>{REASONS.map(x => <option key={x} value={x}>{t(`dispute.r_${x}`)}</option>)}</select></label>
      <label className="wide2">{t('dispute.invoice')}<select value={debt} onChange={e => setDebt(e.target.value)}>
        <option value="">{t('dispute.whole')}</option>
        {free.map(x => <option key={x.id} value={x.id}>{x.ref ? `${x.ref}, ` : ''}{fmtDate(x.doc_date)}, {money(x.remaining)}</option>)}
      </select></label>
      <label>{t('dispute.amount')}<input type="number" step="0.01" min="0" dir="ltr" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label className="full">{t('dispute.desc')}<textarea rows={2} value={desc} onChange={e => setDesc(e.target.value)} /></label>
      <label>{t('dispute.owner')}<input list="owners" value={owner} placeholder={ctx.me.agentName || ctx.me.label} onChange={e => setOwner(e.target.value)} /></label>
      <datalist id="owners">{ctx.db.agents.map(a => <option key={a.id} value={a.name} />)}</datalist>
      <label>{t('dispute.due')}<input type="date" value={due} onChange={e => setDue(e.target.value)} /></label>
      <label className="wide2">{t('dispute.doc')}<input dir="ltr" value={doc} onChange={e => setDoc(e.target.value)} /></label>
      <div className="full actions"><button className="primary" disabled={busy}>{t('dispute.new')}</button></div>
    </form>
  );
}

export function DisputeList({ ctx, rows, open }: { ctx: Ctx; rows: Dispute[]; open?: (id: string) => void }) {
  if (!rows.length) return <Empty>{t('dispute.empty')}</Empty>;
  return <div className="stack">{rows.map(x => <DisputeCard key={x.id} ctx={ctx} x={x} open={open} />)}</div>;
}

function DisputeCard({ ctx, x, open }: { ctx: Ctx; x: Dispute; open?: (id: string) => void }) {
  const [result, setResult] = useState<string | null>(null);
  const { busy, run } = useAction(ctx.toast);
  useUnsaved(!!result?.trim());
  const c = ctx.db.customers.find(y => y.id === x.customer_id);
  const debt = ctx.db.debts.find(y => y.id === x.debt_id);
  const live = x.status !== 'resolved', overdue = live && !!x.due_date && x.due_date < isoDay(today());
  const set = (p: Partial<Dispute>, msg = t('common.saved')) => run(async () => { await updateDispute(ctx, x, p); await ctx.reload(); }, msg);
  return (
    <article className={`card dispute ${live ? '' : 'closed'}`}>
      <div className="row-between">
        <div className="f-tags">
          {open && c && <button className="link" onClick={() => open(c.id)}><b>{c.name}</b></button>}
          <b>{t(`dispute.r_${x.reason}`)}</b>
          <span className={`badge ${x.status === 'open' ? 'warn' : x.status === 'waiting' ? 'info' : 'good'}`}>{t(`dispute.${x.status}`)}</span>
          {overdue && <span className="badge bad">{t('dispute.overdue')}</span>}
        </div>
        <span>{x.debt_id ? <>{t('dispute.invoice')} <bdi>{x.debt_ref}</bdi>{debt && <>, <b>{money(debt.amount)}</b></>}</> : t('dispute.whole')}{x.amount ? <>. {t('dispute.r_amount')}: <b>{money(x.amount)}</b></> : null}</span>
      </div>
      {x.description && <p>{x.description}</p>}
      {x.resolution && <p><b>{t('dispute.result')}:</b> {x.resolution}</p>}
      <p className="muted small">
        {t('dispute.opened')} {fmtDate(localDay(x.opened_at))}{x.opened_by && <> (<bdi>{x.opened_by}</bdi>)</>}. {t('dispute.owner')}: <bdi>{x.owner || t('common.unknown')}</bdi>. {live && x.due_date && <>{t('dispute.due')}: {fmtDate(x.due_date)}. </>}
        {x.closed_at && <>{t('dispute.resolved')} {fmtDate(localDay(x.closed_at))}. </>}
        {x.doc_link && /^https:\/\//i.test(x.doc_link) && <a href={x.doc_link} target="_blank" rel="noreferrer">{t('dispute.doc_open')}</a>}
      </p>
      {live && (result === null ? (
        <div className="actions">
          <button className="primary" disabled={busy} onClick={() => setResult('')}>{t('dispute.resolve')}</button>
          <button disabled={busy} onClick={() => set({ status: x.status === 'open' ? 'waiting' : 'open' })}>{t(x.status === 'open' ? 'dispute.to_waiting' : 'dispute.to_open')}</button>
          <label className="inline">{t('dispute.change_due')}<input type="date" value={x.due_date ?? ''} disabled={busy} onChange={e => e.target.value.length === 10 && set({ due_date: e.target.value })} /></label>
          <label className="inline">{t('dispute.change_owner')}<input key={x.owner} list="owners-all" defaultValue={x.owner ?? ''} disabled={busy} onBlur={e => { const v = e.target.value.trim(); if (v && v !== (x.owner ?? '')) void set({ owner: v }); }} /></label>
          <datalist id="owners-all">{ctx.db.agents.map(a => <option key={a.id} value={a.name} />)}</datalist>
        </div>
      ) : (
        <form className="form" onSubmit={e => { e.preventDefault(); if (!result.trim()) return ctx.toast(t('dispute.resolve_need'), true); void set({ status: 'resolved', resolution: result.trim() }, t('dispute.closed_ok')); }}>
          <label>{t('dispute.resolve_ask')}<textarea autoFocus rows={2} value={result} onChange={e => setResult(e.target.value)} /></label>
          <div className="actions"><button className="primary" disabled={busy}>{t('dispute.resolve')}</button><button type="button" onClick={() => setResult(null)}>{t('common.cancel')}</button></div>
        </form>
      ))}
    </article>
  );
}
