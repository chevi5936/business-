import { useState } from 'react';
import { useAction } from '../lib/useAction';
import { useUnsaved } from '../lib/unsaved';
import type { Ctx } from '../lib/useDb';
import { store } from '../lib/store';
import { PAY_METHODS, type DisputeReason } from '../lib/types';
import { ageBuckets, fmtDate, isoDay, lastContact, money, today } from '../lib/calc';
import { dailyWork, holdReason, rulesFor, type Task } from '../lib/collector';
import { daysLate } from '../lib/insights';
import { localDay } from '../lib/promises';
import { t } from '../lib/i18n';
import { agentName, AgeStrip, Empty, Modal, SignalBadge, StatusBadge } from './common';
import { CareTab, ContactInfo } from './CustomerCare';
import { DisputeForm, DisputeList, PromiseForm, PromiseTable } from './CareForms';
import { Contact } from './SmartAgent';

const iso = () => isoDay(today());
type Tab = 'care' | 'debts' | 'pays' | 'promises' | 'disputes' | 'remind' | 'info';
export interface Draft { promise?: { amount?: number; date?: string; note?: string }; dispute?: { reason?: DisputeReason; description?: string; amount?: number }; n: number }

export default function CustomerPanel({ ctx, id, onClose }: { ctx: Ctx; id: string; onClose: () => void }) {
  const { db, summaries, reload, toast, me, rules } = ctx;
  const s = summaries.find(x => x.customer.id === id);
  const [tab, setTab] = useState<Tab>('care');
  const [allDebts, setAllDebts] = useState(false);
  const [draft, setDraft] = useState<Draft>({ n: 0 });
  const { busy, run } = useAction(toast);
  if (!s) return null;
  const c = s.customer;

  const debts = db.debts.filter(x => x.customer_id === id).sort((a, b) => b.doc_date.localeCompare(a.doc_date));
  const pays = db.payments.filter(x => x.customer_id === id).sort((a, b) => b.pay_date.localeCompare(a.pay_date));
  const remaining = new Map(s.openDebts.map(x => [x.id, x.remaining]));
  const inDispute = new Set(s.disputes.map(x => x.debt_id));
  const shownDebts = allDebts ? debts : debts.filter(x => remaining.has(x.id));
  const work = dailyWork(db, [s], rules, ctx.pending)[0];
  const pending = ctx.pending.get(id), contact = lastContact(s);
  const hold = holdReason(s, rules, pending);
  const allDisputes = db.disputes.filter(x => x.customer_id === id).sort((a, b) => Number(a.status === 'resolved') - Number(b.status === 'resolved') || b.opened_at.localeCompare(a.opened_at));
  // פנייה ביוזמת המשתמש, גם אם לפי הכללים עוד לא הגיע הזמן
  const r = rulesFor(c, rules);
  const manual: Task = work?.task ?? { summary: s, level: s.asked >= r.firmAfter && daysLate(s, r.terms) > 0 ? 2 : 1, channel: 'whatsapp', reasons: [], dueFollow: false, broken: false, late: 0, agentId: c.agent_id ?? null };
  const tabs: [Tab, string][] = [
    ['care', t('card.tab_time')], ['debts', `${t('card.tab_debts')} (${s.openDebts.length})`], ['pays', `${t('card.tab_pays')} (${pays.length})`],
    ...(db.oldServer ? [] : [['promises', `${t('card.tab_promises')} (${s.promises.length})`], ['disputes', `${t('card.tab_disputes')} (${s.disputes.length})`]] as [Tab, string][]),
    ['remind', t('card.tab_send')], ['info', t('card.tab_info')],
  ];

  return (
    <Modal title={c.name} onClose={onClose} wide>
      <section className="account" aria-label={t('card.account')}>
        <div className="summary-row">
          <div className="main"><span className="muted small">{t('common.balance')}</span><b>{money(s.balance)}</b></div>
          <StatusBadge s={s.status} />
          <SignalBadge list={ctx.signals.get(id)} />
          <dl>
            <div><dt>{t('card.account_no')}</dt><dd dir="ltr">{c.account_key || '—'}</dd></div>
            <div><dt>{t('common.agent')}</dt><dd>{agentName(db, c.agent_id) || t('common.no_agent')}</dd></div>
            <div><dt>{t('card.last_pay')}</dt><dd>{s.lastPayment ? `${fmtDate(s.lastPayment)}, ${money(s.lastPaymentAmount ?? 0)}` : '—'}</dd></div>
            <div><dt>{t('card.habit')}</dt><dd>{s.habit}</dd></div>
            <div><dt>{t('card.handling')}</dt><dd>{c.handling_status}</dd></div>
            <div><dt>{t('card.next')}</dt><dd>{fmtDate(c.follow_up_date)}</dd></div>
            <div><dt>{t('card.last_contact')}</dt><dd>{contact ? fmtDate(localDay(contact)) : '—'}</dd></div>
            <div><dt>{t('card.total_debt')}</dt><dd>{money(s.totalDebt)}</dd></div>
            <div><dt>{t('card.total_paid')}</dt><dd>{money(s.totalPaid)}</dd></div>
          </dl>
        </div>
        {s.openDebts.length > 0 && <AgeStrip buckets={ageBuckets(s.openDebts)} />}
      </section>

      <section className="next-box">
        {work ? <><h3>{t('card.next_action')}: {work.action}</h3><ul className="reasons">{work.why.map(x => <li key={x}>{x}</li>)}</ul>{work.task && tab !== 'remind' && <button className="primary" onClick={() => setTab('remind')}>{t('card.tab_send')}</button>}</>
          : <><h3>{t('card.nothing')}</h3><p>{hold ?? t('daily.finished_sub')}</p></>}
        {!!pending && <p className="small">{t('card.pending', { amount: money(pending) })}</p>}
      </section>

      <div className="tabs">{tabs.map(([k, label]) => <button key={k} aria-current={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>)}</div>

      {tab === 'info' && <ContactInfo ctx={ctx} id={id} />}

      {/* נשאר פתוח ברקע, כדי שטקסט שהוקלד לא יימחק במעבר בין לשוניות הכרטיס */}
      <div hidden={tab !== 'care'}><CareTab ctx={ctx} s={s} onPromise={p => { setDraft(x => ({ promise: p, n: x.n + 1 })); setTab('promises'); }} onDispute={x => { setDraft(y => ({ dispute: x, n: y.n + 1 })); setTab('disputes'); }} /></div>

      {tab === 'promises' && (
        <div className="stack">
          {s.balance > 0.001 && <div className="card flat"><PromiseForm key={draft.n} ctx={ctx} s={s} init={draft.promise} done={() => setDraft(x => ({ n: x.n + 1 }))} /></div>}
          <PromiseTable ctx={ctx} rows={s.promises.map(v => ({ s, v }))} />
          <p className="muted small">{t('promise.in_card')}</p>
        </div>
      )}
      {tab === 'disputes' && (
        <div className="stack">
          <div className="card flat"><DisputeForm key={draft.n} ctx={ctx} s={s} init={draft.dispute} done={() => setDraft(x => ({ n: x.n + 1 }))} /></div>
          <DisputeList ctx={ctx} rows={allDisputes} />
        </div>
      )}

      {tab === 'debts' && (
        <>
          {me.isAdmin && <AddRow kind="debt" busy={busy} onAdd={x => run(async () => { await store.insert('debts', [{ ...x, customer_id: id, source: 'manual' }]); await reload(); }, 'החשבונית נוספה.')} />}
          {debts.length > s.openDebts.length && <button className="link" onClick={() => setAllDebts(!allDebts)}>{allDebts ? t('card.only_open') : t('card.all_debts', { n: debts.length })}</button>}
          {shownDebts.length ? <table className="compact">
            <thead><tr><th>{t('common.date')}</th><th className="hide-sm">{t('card.due')}</th><th>אסמכתא</th><th className="hide-sm">תיאור</th><th className="num">{t('common.amount')}</th><th className="num">{t('card.remaining')}</th><th /></tr></thead>
            <tbody>{shownDebts.map(x => (
              <tr key={x.id}>
                <td>{fmtDate(x.doc_date)}</td><td className="hide-sm">{fmtDate(x.due_date)}</td><td>{x.ref}{inDispute.has(x.id) && <> <span className="badge info">{t('card.in_dispute')}</span></>}</td><td className="hide-sm">{x.description}</td><td className="num">{money(x.amount)}</td>
                <td className="num">{remaining.has(x.id) ? <b className="bad-text">{money(remaining.get(x.id)!)}</b> : <span className="good-text">{t('card.paid')}</span>}</td>
                <td>{me.isAdmin && <button className="link" disabled={busy} onClick={() => { if (confirm(`למחוק את החשבונית בסך ${money(x.amount)} מתאריך ${fmtDate(x.doc_date)}?`)) void run(async () => { await store.remove('debts', x.id); await reload(); }, 'החשבונית נמחקה.'); }}>מחיקה</button>}</td>
              </tr>))}
            </tbody>
          </table> : <Empty>{t('card.no_open')}</Empty>}
        </>
      )}

      {tab === 'pays' && (
        <>
          {me.isAdmin && <AddRow kind="pay" busy={busy} onAdd={x => run(async () => { await store.insert('payments', [{ ...x, customer_id: id, source: 'manual' }]); await reload(); }, 'התשלום נרשם.')} />}
          {pays.length ? <table className="compact">
            <thead><tr><th>{t('common.date')}</th><th className="num">{t('common.amount')}</th><th>אמצעי תשלום</th><th>אסמכתא</th><th className="hide-sm">{t('common.note')}</th>{me.isAdmin && <th />}</tr></thead>
            <tbody>{pays.map(x => (
              <tr key={x.id}>
                <td>{fmtDate(x.pay_date)}</td><td className="num">{money(x.amount)}</td><td>{x.method}</td><td>{x.ref}</td><td className="hide-sm">{x.note}</td>
                {me.isAdmin && <td><button className="link" disabled={busy} onClick={() => { if (confirm(`למחוק את התשלום בסך ${money(x.amount)} מתאריך ${fmtDate(x.pay_date)}?`)) void run(async () => { await store.remove('payments', x.id); await reload(); }, 'התשלום נמחק.'); }}>מחיקה</button></td>}
              </tr>))}
            </tbody>
          </table> : <Empty>{t('card.no_pays')}</Empty>}
        </>
      )}

      {tab === 'remind' && (s.billableTotal > 0.001 && !s.frozen
        ? <div className="stack">{hold && <p className="warn-line">{t('daily.nocontact', { why: hold })}</p>}<Contact t={manual} ctx={ctx} onDone={() => setTab('care')} /></div>
        : <Empty>{hold ?? t('card.no_open')}</Empty>)}
    </Modal>
  );
}

function AddRow({ kind, busy, onAdd }: { kind: 'debt' | 'pay'; busy: boolean; onAdd: (r: Record<string, unknown>) => Promise<boolean> }) {
  const [date, setDate] = useState(iso());
  const [due, setDue] = useState('');
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [text, setText] = useState('');
  const [method, setMethod] = useState(PAY_METHODS[0]);
  useUnsaved(!!(amount || ref || text));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    if (!n) return;
    const ok = await onAdd(kind === 'debt' ? { doc_date: date, due_date: due || null, amount: n, ref, description: text } : { pay_date: date, amount: n, ref, note: text, method });
    if (ok) { setAmount(''); setRef(''); setText(''); setDue(''); } // אם נכשל, מה שהוקלד נשאר
  };
  return (
    <form className="addrow" onSubmit={submit}>
      <label>{t('common.date')}<input type="date" value={date} onChange={e => setDate(e.target.value)} required /></label>
      {kind === 'debt' && <label>{t('card.due')}<input type="date" value={due} onChange={e => setDue(e.target.value)} /></label>}
      <label>{t('common.amount')}<input type="number" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} required /></label>
      {kind === 'pay' && <label>אמצעי תשלום<select value={method} onChange={e => setMethod(e.target.value)}>{PAY_METHODS.map(m => <option key={m}>{m}</option>)}</select></label>}
      <label>אסמכתא<input value={ref} onChange={e => setRef(e.target.value)} /></label>
      <label>{kind === 'debt' ? 'תיאור' : t('common.note')}<input value={text} onChange={e => setText(e.target.value)} /></label>
      <button className="primary" disabled={busy}>{kind === 'debt' ? 'הוספת חשבונית' : 'רישום תשלום'}</button>
    </form>
  );
}
