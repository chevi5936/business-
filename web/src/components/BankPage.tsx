// התאמת תנועות בנק. צפייה והחלטות בלבד: שום תשלום לא נרשם מכאן, והרישום עצמו נעשה בחשבשבת.
import { useMemo, useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { store, isDemo } from '../lib/store';
import { detectHeader, readWorkbook, type Cell } from '../lib/excel';
import { BANK_FIELDS, bankState, pendingBank, planBank, suggest, type Split } from '../lib/bank';
import { fmtDate, money, round, sum } from '../lib/calc';
import { localDay } from '../lib/promises';
import { matchCustomer } from '../lib/search';
import type { BankTx, Confidence } from '../lib/types';
import { useAction } from '../lib/useAction';
import { explain } from '../lib/errors';
import { t, type Key } from '../lib/i18n';
import { Empty, NotReady } from './common';

const TONE: Record<Confidence, string> = { high: 'good', medium: 'info', low: 'warn', manual: 'muted' };
const guess = (hs: string[]) => {
  const m: Record<string, number | undefined> = {}, used = new Set<number>();
  for (const f of BANK_FIELDS) for (const g of f.guess) {
    const i = hs.findIndex((h, ix) => !used.has(ix) && h.includes(g));
    if (i >= 0) { m[f.key] = i; used.add(i); break; }
  }
  return m;
};

export default function BankPage({ ctx, open }: { ctx: Ctx; open: (id: string) => void }) {
  const { db } = ctx;
  const [tab, setTab] = useState<'new' | 'wait' | 'done' | 'ignored'>('new');
  const [limit, setLimit] = useState(30);
  const groups = useMemo(() => {
    const pending = pendingBank(db);
    const g: Record<'new' | 'wait' | 'done' | 'ignored', BankTx[]> = { new: [], wait: [], done: [], ignored: [] };
    for (const x of [...db.bank_tx].sort((a, b) => b.tx_date.localeCompare(a.tx_date))) {
      const st = bankState(x, db.bank_matches);
      if (x.status === 'ignored') g.ignored.push(x);
      else if (st.left > 0.01) g.new.push(x);
      else g[st.live.some(m => pending.has(m.customer_id)) ? 'wait' : 'done'].push(x);
    }
    return g;
  }, [db]);
  if (db.oldServer) return <NotReady title={t('bank.title')} />;
  const rows = groups[tab];
  return (
    <div className="stack">
      <div className="page-head"><div className="grow"><h2>{t('bank.title')}</h2><p>{t('bank.sub')}</p></div></div>
      <BankImport ctx={ctx} />
      <div className="kpis">{(['new', 'wait', 'done', 'ignored'] as const).map(k => (
        <button key={k} aria-pressed={tab === k} className={`kpi ${k === 'new' && groups[k].length ? 'k-warn' : ''} ${tab === k ? 'on' : ''}`} onClick={() => { setTab(k); setLimit(30); }}><span>{t(`bank.f_${k}` as Key)}</span><b>{groups[k].length}</b><small dir="ltr">{money(round(sum(groups[k].map(x => x.amount))))}</small></button>
      ))}</div>
      {rows.length ? rows.slice(0, limit).map(x => <TxCard key={x.id} ctx={ctx} tx={x} open={open} />) : <Empty>{t('bank.empty')}</Empty>}
      {rows.length > limit && <button onClick={() => setLimit(limit + 30)}>{t('common.more', { n: Math.min(30, rows.length - limit) })}</button>}
    </div>
  );
}

function TxCard({ ctx, tx, open }: { ctx: Ctx; tx: BankTx; open: (id: string) => void }) {
  const { db, summaries } = ctx;
  const { busy, run } = useAction(ctx.toast);
  const [manual, setManual] = useState(false);
  const st = bankState(tx, db.bank_matches);
  const hints = useMemo(() => (tx.status === 'new' && st.left > 0.01 && !st.live.length ? suggest(tx, db, summaries) : []), [tx, db, summaries, st.left, st.live.length]);
  const name = (id: string) => db.customers.find(c => c.id === id)?.name ?? t('common.unknown');
  const save = (customer: string, splits: Split[], confidence: Confidence, reasons: string) => run(async () => {
    await store.insert('bank_matches', splits.map(x => ({ bank_tx_id: tx.id, customer_id: customer, debt_id: x.debt_id, amount: x.amount, confidence, reasons, status: 'approved', decided_by: ctx.me.email || ctx.me.label, decided_at: new Date().toISOString() })));
    await ctx.reload();
  }, t('bank.approved'));
  const splitText = (l: Split[]) => l.map(x => `${x.debt_id ? `${t('dispute.invoice')} ${x.ref ?? ''}` : t('bank.on_account')}: ${money(x.amount)}`).join(', ');
  return (
    <article className="card">
      <div className="row-between">
        <div><b className="big-num">{money(tx.amount)}</b> <span className="muted">{fmtDate(tx.tx_date)}</span><div>{[tx.payer_name, tx.description, tx.ref].filter(Boolean).join(', ')}</div></div>
        <div className="actions">
          {st.live.length > 0 && st.left > 0.01 && <span className="badge warn">{t('bank.left', { left: money(st.left) })}</span>}
          {!st.live.length && <button className="link" disabled={busy} onClick={() => run(async () => { await store.update('bank_tx', tx.id, { status: tx.status === 'new' ? 'ignored' : 'new' }); await ctx.reload(); }, t('common.saved'))}>{t(tx.status === 'new' ? 'bank.ignore' : 'bank.restore')}</button>}
          {tx.status === 'new' && st.left > 0.01 && <button onClick={() => setManual(!manual)} aria-expanded={manual}>{t('bank.manual')}</button>}
        </div>
      </div>
      {st.live.length > 0 && <ul className="match-list">{st.live.map(m => (
        <li key={m.id}><span className={`badge ${TONE[m.confidence]}`}>{t(`bank.c_${m.confidence}`)}</span><button className="link" onClick={() => open(m.customer_id)}><b>{name(m.customer_id)}</b></button>
          <span>{m.debt_id ? `${t('dispute.invoice')} ${db.debts.find(x => x.id === m.debt_id)?.ref ?? ''}` : t('bank.on_account')}, {money(m.amount)}</span>
          <span className="muted small"><bdi>{t('bank.by', { who: m.decided_by ?? '', when: fmtDate(localDay(m.decided_at)) })}</bdi></span>
          <button className="link" disabled={busy} onClick={() => run(async () => { await store.update('bank_matches', m.id, { status: 'cancelled' }); await ctx.reload(); }, t('bank.undone'))}>{t('bank.undo')}</button></li>
      ))}</ul>}
      {hints.map(h => (
        <div className="match" key={h.customerId}>
          <span className={`badge ${TONE[h.confidence]}`}>{t(`bank.c_${h.confidence}`)}</span>
          <div className="grow"><button className="link" onClick={() => open(h.customerId)}><b>{name(h.customerId)}</b></button>
            <ul className="reasons">{h.reasons.map(r => <li key={r}>{r}</li>)}</ul><p className="small">{t('bank.allocate')}: {splitText(h.splits)}</p></div>
          <button className={h.confidence === 'low' ? '' : 'primary'} disabled={busy} onClick={() => save(h.customerId, h.splits, h.confidence, h.reasons.join(' '))}>{t('bank.approve')}</button>
        </div>
      ))}
      {tx.status === 'new' && st.left > 0.01 && !st.live.length && !hints.length && <p className="muted">{t('bank.none')}</p>}
      {manual && <Manual ctx={ctx} left={st.left} busy={busy} save={async (c, sp) => { if (await save(c, sp, 'manual', '')) setManual(false); }} />}
    </article>
  );
}

function Manual({ ctx, left, busy, save }: { ctx: Ctx; left: number; busy: boolean; save: (customer: string, splits: Split[]) => void }) {
  const [q, setQ] = useState('');
  const [id, setId] = useState('');
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const s = ctx.summaries.find(x => x.customer.id === id);
  if (!s) {
    const hits = q.trim().length < 2 ? [] : ctx.summaries.filter(x => matchCustomer(x.customer, q)).slice(0, 8);
    return <div className="stack tight"><input type="search" aria-label={t('bank.pick')} placeholder={t('bank.pick')} value={q} onChange={e => setQ(e.target.value)} />
      {hits.map(x => <button key={x.customer.id} onClick={() => setId(x.customer.id)}>{x.customer.name}, {money(x.balance)}</button>)}</div>;
  }
  const splits: Split[] = [...s.openDebts.map(x => ({ debt_id: x.id as string | null, ref: x.ref ?? null })), { debt_id: null, ref: null }]
    .map(x => ({ ...x, amount: round(Number(amounts[x.debt_id ?? '-'] ?? 0)) })).filter(x => x.amount > 0);
  const total = round(sum(splits.map(x => x.amount)));
  const field = (k: string, max: number) => <input type="number" min="0" step="0.01" dir="ltr" aria-label={t('common.amount')} value={amounts[k] ?? ''} placeholder={String(Math.max(0, Math.min(max, round(left - total))))} onChange={e => setAmounts({ ...amounts, [k]: e.target.value })} />;
  return (
    <form className="form" onSubmit={e => { e.preventDefault(); if (!splits.length) return ctx.toast(t('promise.bad_amount'), true); if (total > left + 0.001) return ctx.toast(t('bank.over', { left: money(left) }), true); save(id, splits); }}>
      <div className="row-between"><b>{s.customer.name}</b><button type="button" className="link" onClick={() => { setId(''); setAmounts({}); }}>{t('bank.pick')}</button></div>
      <table className="compact"><tbody>
        {s.openDebts.map(x => <tr key={x.id}><td>{x.ref}</td><td>{fmtDate(x.doc_date)}</td><td className="num">{money(x.remaining)}</td><td>{field(x.id, x.remaining)}</td></tr>)}
        <tr><td colSpan={3}>{t('bank.on_account')}</td><td>{field('-', left)}</td></tr>
      </tbody></table>
      <div className="actions"><button className="primary" disabled={busy}>{t('bank.approve')}</button><span>{t('bank.left', { left: money(round(left - total)) })}</span></div>
    </form>
  );
}

function BankImport({ ctx }: { ctx: Ctx }) {
  const [file, setFile] = useState<{ name: string; rows: Cell[][]; head: number } | null>(null);
  const [map, setMap] = useState<Record<string, number | undefined>>({});
  const [err, setErr] = useState('');
  const { busy, run } = useAction(ctx.toast);
  const pick = async (f?: File) => {
    if (!f) return;
    setErr(''); setFile(null);
    try {
      const rows = (await readWorkbook(f))[0]?.rows ?? [];
      if (rows.length < 2) { setErr('הקובץ נקרא, אבל לא נמצאו בו תנועות.'); return; }
      const head = detectHeader(rows);
      setFile({ name: f.name, rows, head }); setMap(guess((rows[head] ?? []).map(x => String(x ?? '').trim())));
    } catch (e) { setErr(`לא הצלחנו לקרוא את הקובץ. ${explain(e)}`); }
  };
  const ready = !!file && map.date !== undefined && map.amount !== undefined;
  const plan = useMemo(() => (ready ? planBank(file.rows.slice(file.head + 1), map, ctx.db) : null), [ready, file, map, ctx.db]);
  const save = () => run(async () => {
    const [r] = await store.insert('import_runs', [{ kind: 'bank', file_name: file!.name, total: plan!.rows.length, status: 'running', started_at: new Date().toISOString(), ...(isDemo ? { created_by: ctx.me.label } : {}) }]);
    try { await store.insert('bank_tx', plan!.rows.map(x => ({ ...x, import_id: r.id }))); }
    catch (e) { await store.update('import_runs', r.id, { status: 'failed', error: explain(e), finished_at: new Date().toISOString() }); throw e; }
    await store.update('import_runs', r.id, { status: 'done', saved: plan!.rows.length, finished_at: new Date().toISOString() });
    await ctx.reload(); setFile(null);
  }, t('bank.imported', { n: plan?.rows.length ?? 0 }));
  return (
    <section className="card">
      <label className="file slim"><input type="file" accept=".xlsx,.xlsm,.xls,.csv,.txt,.htm,.html" disabled={busy} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; void pick(f); }} /><span>{file?.name ?? t('bank.file')}</span></label>
      <p className="muted small">{t('bank.file_help')}</p>
      {err && <p className="error" role="alert">{err}</p>}
      {file && <>
        <h4>{t('bank.map')}</h4>
        <div className="form four">{BANK_FIELDS.map(f => <label key={f.key}>{f.label}{f.required && ' *'}<select value={map[f.key] ?? ''} onChange={e => setMap({ ...map, [f.key]: e.target.value === '' ? undefined : +e.target.value })}>
          <option value="">{t('bank.unused')}</option>{(file.rows[file.head] ?? []).map((h, i) => <option key={i} value={i}>{String(h ?? '') || `עמודה ${i + 1}`}</option>)}</select></label>)}</div>
        {plan && <ul className="plan">
          <li>{t('bank.in_file', { n: plan.rows.length, total: money(round(sum(plan.rows.map(x => x.amount)))) })}</li>
          {plan.known > 0 && <li className="muted">{t('bank.known', { n: plan.known })}</li>}{plan.skipped > 0 && <li className="muted">{t('bank.skipped', { n: plan.skipped })}</li>}{plan.bad > 0 && <li className="muted">{t('bank.bad', { n: plan.bad })}</li>}
        </ul>}
        <button className="primary" disabled={busy || !plan?.rows.length} onClick={save}>{plan?.rows.length ? t('bank.import', { n: plan.rows.length }) : t('bank.nothing')}</button>
      </>}
    </section>
  );
}
