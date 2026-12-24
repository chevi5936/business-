// העבודה היום: רשימה אחת של לקוחות שדורשים טיפול, ולכל אחד למה הוא כאן ומה הפעולה המומלצת.
import { useMemo, useRef, useState } from 'react';
import { explain } from '../lib/errors';
import { useUnsaved } from '../lib/unsaved';
import type { Ctx } from '../lib/useDb';
import { isDemo, store } from '../lib/store';
import { ageBuckets, DAY, fmtDate, isoDay, mailLink, mobileOf, money, round, sum, today, waLink } from '../lib/calc';
import { countWaiting, dailyWork, holdReason, LEVEL_LABEL, messageFor, sortWork, type Task, type Work, type WorkSort, type WorkTag } from '../lib/collector';
import { addPromise, inDays, patchCare, sendChecked } from '../lib/actions';
import { forecast, morningBrief } from '../lib/insights';
import { hintsToday, type Hint } from '../lib/agents';
import { bankState } from '../lib/bank';
import { localDay } from '../lib/promises';
import { useAction } from '../lib/useAction';
import { t, tn, type Key } from '../lib/i18n';
import { DisputeList } from './CareForms';
import { agentName, AgeStrip, SignalBadge } from './common';

const PAGE = 25;
const GROUPS: { id: 'all' | WorkTag; cls: string }[] = [
  { id: 'all', cls: '' }, { id: 'broken', cls: 'k-bad' }, { id: 'due_today', cls: 'k-warn' }, { id: 'contact', cls: '' }, { id: 'silent', cls: 'k-warn' },
  { id: 'neglected', cls: 'k-bad' }, { id: 'overdue', cls: 'k-warn' }, { id: 'dispute', cls: '' }, { id: 'escalate', cls: 'k-bad' },
];
const TAG_CLS: Record<WorkTag, string> = { broken: 'bad', overdue: 'warn', due_today: 'info', escalate: 'bad', neglected: 'bad', dispute: 'info', silent: 'warn', contact: 'info' };
const SORTS: WorkSort[] = ['urgency', 'amount', 'quiet', 'type'];
const quietText = (n: number) => (n === Infinity ? t('daily.quiet_never') : n <= 0 ? t('daily.quiet_today') : tn('daily.quiet', n));

export default function SmartAgent({ ctx, open, go }: { ctx: Ctx; open: (id: string) => void; go: (tab: string) => void }) {
  const { db, summaries, me, rules, pending } = ctx;
  const all = useMemo(() => dailyWork(db, summaries, rules, pending), [db, summaries, rules, pending]);
  const hints = useMemo(() => hintsToday(db, summaries, rules, pending, me.isStaff), [db, summaries, rules, pending, me.isStaff]);
  const brief = useMemo(() => morningBrief(db, summaries, rules.promiseDays), [db, summaries, rules.promiseDays]);
  const week = useMemo(() => forecast(db, summaries, 7), [db, summaries]);
  const [view, setView] = useState<'tasks' | 'hints'>('tasks');
  const [agent, setAgent] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<'all' | WorkTag>('all');
  const [sort, setSort] = useState<WorkSort>('urgency');
  const [limit, setLimit] = useState(PAGE);

  const mine = all.filter(w => !hidden.has(w.id) && (!agent || (w.summary.customer.agent_id ?? '-') === agent));
  const inGroup = (id: 'all' | WorkTag) => (id === 'all' ? mine : mine.filter(w => w.tags.includes(id)));
  const shown = sortWork(inGroup(filter), sort);
  const waiting = countWaiting(agent ? summaries.filter(s => (s.customer.agent_id ?? '-') === agent) : summaries, rules);
  const unmatched = db.bank_tx.filter(x => x.status === 'new' && bankState(x, db.bank_matches).left > 0.01);
  // נספר מהנתונים, כדי שהמספר יישאר גם אחרי מעבר מסך או רענון
  const done = useMemo(() => {
    const day = isoDay(today());
    return new Set([
      ...db.reminders.filter(r => r.created_by === me.email && localDay(r.sent_at) === day).map(r => r.customer_id),
      ...db.activities.filter(a => a.kind === 'call' && a.created_by === me.email && localDay(a.created_at) === day).map(a => a.customer_id),
    ]).size;
  }, [db, me.email]);
  const total = round(sum(mine.map(w => w.summary.balance)));
  const [wide] = useState(() => window.innerWidth > 820); // בנייד הסיכום סגור, כדי שהרשימה תופיע מיד
  const [sel, setSel] = useState<string | null>(null); // בנייד הכרטיס נפתח רק אחרי בחירה
  const current = shown.find(w => w.id === sel) ?? shown[0];
  const next = (id: string) => {
    const i = shown.findIndex(w => w.id === id);
    setHidden(h => new Set(h).add(id));
    setSel(s => (s ? (shown[i + 1] ?? shown[i - 1])?.id ?? null : null));
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div className="grow">
          <h2>{me.agentName ? t('daily.hello', { name: me.agentName }) : t('daily.title')}</h2>
          <p>{mine.length ? <>{tn('daily.waiting', mine.length)} <b>{money(total)}</b></> : t('daily.clear')}</p>
        </div>
        <div className="day"><span>{t('daily.done', { done, all: done + mine.length })}</span>
          <div className="day-bar"><i style={{ width: `${done + mine.length ? (done / (done + mine.length)) * 100 : 0}%` }} /></div>
        </div>
        <div className="seg">
          <button aria-pressed={view === 'tasks'} className={view === 'tasks' ? 'active' : ''} onClick={() => setView('tasks')}>{t('daily.tab_tasks')}</button>
          <button aria-pressed={view === 'hints'} className={view === 'hints' ? 'active' : ''} onClick={() => setView('hints')}>{t('daily.tab_hints', { n: hints.length })}</button>
        </div>
        {me.isStaff && db.agents.length > 0 && view === 'tasks' && (
          <select aria-label={t('common.agent')} value={agent} onChange={e => { setAgent(e.target.value); setSel(null); }}>
            <option value="">{t('common.all_agents')}</option>
            <option value="-">{t('common.no_agent')}</option>
            {db.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}
      </div>

      {view === 'hints' ? <Hints ctx={ctx} hints={hints} open={open} go={go} /> : <>
        <div className="kpis tight">
          {GROUPS.map(g => {
            const rows = inGroup(g.id);
            if (!rows.length && g.id !== 'all' && g.id !== 'contact' && filter !== g.id) return null; // קבוצה ריקה לא תופסת מקום
            return (
              <button key={g.id} aria-pressed={filter === g.id} className={`kpi ${rows.length ? g.cls : ''} ${filter === g.id ? 'on' : ''}`} onClick={() => { setFilter(g.id); setLimit(PAGE); setSel(null); }}>
                <span>{t(`daily.f_${g.id}`)}</span><b>{rows.length}</b><small dir="ltr">{money(Math.round(sum(rows.map(w => w.summary.balance))))}</small>
              </button>
            );
          })}
          {me.isStaff && unmatched.length > 0 && <button className="kpi k-warn" onClick={() => go('bank')}><span>{t('daily.f_bank')}</span><b>{unmatched.length}</b><small dir="ltr">{money(Math.round(sum(unmatched.map(x => x.amount))))}</small></button>}
        </div>

        <div className="row-between">
          <details className="fold" open={wide}>
            <summary>{t('daily.brief')}</summary>
            <ul className="brief">
              {brief.map(l => <li key={l}>{l}</li>)}
              {week.total > 0 && <li>{t('daily.week', { total: money(Math.round(week.total)), promised: money(Math.round(week.promised)) })}</li>}
              {waiting > 0 && <li>{tn('daily.hold', waiting)}</li>}
            </ul>
          </details>
          <label className="inline">{t('daily.sort')}<select value={sort} onChange={e => { setSort(e.target.value as WorkSort); setSel(null); }}>{SORTS.map(x => <option key={x} value={x}>{t(`daily.s_${x}`)}</option>)}</select></label>
        </div>

        {current ? (
          <div className="work">
            <div className="queue">
              {shown.slice(0, limit).map(w => {
                const c = w.summary.customer;
                return (
                  <button key={c.id} aria-current={c.id === current.id} className={`q-item ${TAG_CLS[w.tags[0]]} ${c.id === current.id ? 'on' : ''}`} onClick={() => setSel(c.id)}>
                    <b>{c.name}</b><span className="sumv">{money(w.summary.balance)}</span>
                    <small>{w.tags.slice(0, 2).map(x => t(`daily.t_${x}`)).join(', ')}</small><small>{w.task ? t(`send.${w.task.channel}`) : ''}</small>
                  </button>
                );
              })}
              {shown.length > limit && <button className="more" onClick={() => setLimit(limit + PAGE)}>{t('common.more', { n: Math.min(PAGE, shown.length - limit) })}</button>}
            </div>
            <WorkCard key={current.id} w={current} ctx={ctx} open={open} opened={!!sel} back={() => setSel(null)} onDone={() => next(current.id)} />
          </div>
        ) : (
          <div className="card finished">
            <div className="tick" aria-hidden="true">✓</div>
            <h3>{t(mine.length ? 'daily.empty_filter' : 'daily.finished')}</h3>
            <p>{t(mine.length ? 'daily.empty_filter_sub' : 'daily.finished_sub')}</p>
          </div>
        )}
      </>}
    </div>
  );
}

function WorkCard({ w, ctx, open, opened, back, onDone }: { w: Work; ctx: Ctx; open: (id: string) => void; opened: boolean; back: () => void; onDone: () => void }) {
  const s = w.summary, c = s.customer;
  const agent = agentName(ctx.db, c.agent_id);
  return (
    <article className={`focus ${opened ? 'open' : ''}`}>
      <button className="back" onClick={back}>{t('common.back')}</button>
      <header className="f-head">
        <div>
          <button className="link name" title={t('common.open_customer')} onClick={() => open(c.id)}>{c.name}</button>
          <div className="f-tags">
            {w.tags.map(x => <span key={x} className={`badge ${TAG_CLS[x]}`}>{t(`daily.t_${x}`)}</span>)}
            {agent && <span>{agent}</span>}
          </div>
        </div>
        <div className="f-sum"><b>{money(s.disputes.length ? s.billableTotal : s.balance)}</b><span>{s.disputes.length ? t('daily.of_total', { total: money(s.balance) }) : t('daily.open_balance')}</span></div>
      </header>
      <div className="act-bar"><b>{t('daily.action')}:</b> {w.action}</div>
      <div className="f-body">
        <div>
          <h3>{t('daily.why')}</h3>
          <ul className="reasons">{w.why.map(r => <li key={r}>{r}</li>)}{!w.tags.includes('neglected') && <li>{quietText(w.quiet)}.</li>}</ul>
          <h3>{t('daily.age')}</h3>
          <AgeStrip buckets={ageBuckets(s.openDebts)} />
        </div>
        {w.task ? <Contact t={w.task} ctx={ctx} onDone={onDone} /> : (
          <div className="stack">
            <p>{t('daily.nocontact', { why: holdReason(s, ctx.rules, ctx.pending.get(c.id)) ?? quietText(w.quiet) + '.' })}</p>
            {s.disputes.length > 0 && <DisputeList ctx={ctx} rows={s.disputes} />}
            <div className="go"><button className="primary" onClick={() => open(c.id)}>{t('common.open_customer')}</button></div>
          </div>
        )}
      </div>
    </article>
  );
}

/** פנייה ללקוח: הודעה, מייל או שיחה. גם בכרטיס הלקוח וגם במסך העבודה */
export function Contact({ t: task, ctx, onDone }: { t: Task; ctx: Ctx; onDone: () => void }) {
  const s = task.summary, c = s.customer;
  const agent = agentName(ctx.db, c.agent_id);
  const [channel, setChannel] = useState(task.channel);
  // הנוסח מחושב תמיד מהיתרה העדכנית. עריכה ידנית נשמרת רק כל עוד היתרה והערוץ לא השתנו.
  const msgKey = `${channel}|${task.level}|${s.billableTotal}`;
  const [edit, setEdit] = useState<{ key: string; subject: string; body: string } | null>(null);
  const { subject, body } = edit?.key === msgKey ? edit : messageFor(task, channel, ctx.setting, agent);
  const [note, setNote] = useState('');
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  useUnsaved(!!note.trim());
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const mobile = mobileOf(c), waPhone = mobile ?? c.phone, dial = c.phone || c.contact_phone || c.phone2;
  const who = ctx.me.email || ctx.me.label;

  // כל פעולה: פעם אחת בלבד, ואם הרישום נכשל אומרים את זה במקום להיעלם בשקט
  const run = async (action: () => Promise<string | null>, failed = '') => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try {
      const msg = await action();
      await ctx.reload();
      if (msg) { ctx.toast(msg); onDone(); }
    } catch (e) { ctx.toast(failed ? `${failed}: ${explain(e)}` : explain(e), true); }
    lock.current = false; setBusy(false);
  };
  const addReminder = (ch: Task['channel'], text: string) =>
    store.insert('reminders', [{ customer_id: c.id, channel: ch, level: task.level, body: text, created_by: who, sent_at: new Date().toISOString() }]);

  const send = async (ch: 'whatsapp' | 'email', url: string) => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    let stop: string | null = null, ok = false;
    try { stop = await sendChecked(s, ch, url); ok = !stop; } catch (e) { stop = explain(e); }
    lock.current = false; setBusy(false);
    if (!ok) { ctx.toast(stop!, true); await ctx.reload(); return; }
    await run(async () => { await addReminder(ch, body); return t('send.logged', { name: c.name }); }, t('send.opened_not_logged'));
  };
  const snooze = (days: number) => run(async () => {
    const until = isoDay(new Date(today().getTime() + days * DAY));
    await store.update('customers', c.id, { snooze_until: until });
    return t('send.snoozed', { name: c.name, date: fmtDate(until) });
  });
  const callDone = (result: 'promised' | 'talked' | 'no_answer') => {
    const sumPromised = Number(amount || s.balance), due = date || inDays(ctx.rules.promiseDays);
    if (result === 'promised') {
      if (!(sumPromised > 0)) return ctx.toast(t('promise.bad_amount'), true);
      if (sumPromised > s.balance + 0.001) return ctx.toast(t('promise.too_much', { balance: money(s.balance) }), true);
    }
    void run(async () => {
      const now = new Date().toISOString();
      let nextDay: string | undefined = date || undefined;
      if (result === 'promised') await addPromise(ctx, c, { amount: sumPromised, due_date: due, source: 'phone', note: note.trim() });
      else if (result === 'no_answer') {
        nextDay ??= inDays(2);
        // לא מוחקים הבטחת תשלום קיימת רק כי לא ענו לטלפון
        await patchCare(ctx, c, { ...(c.handling_status !== 'הובטח תשלום' ? { handling_status: 'אין מענה' } : {}), follow_up_date: nextDay });
      } else if (nextDay) await patchCare(ctx, c, { follow_up_date: nextDay });

      const text = result === 'no_answer' ? ['לא היה מענה', note.trim()].filter(Boolean).join(': ')
        : note.trim() || (result === 'promised' ? `הבטחת תשלום: ${money(sumPromised)} עד ${fmtDate(due)}` : '');
      await store.insert('activities', [{ customer_id: c.id, kind: 'call', body: text || null, created_by: who, created_at: now }]);
      if (isDemo) await store.update('customers', c.id, { last_contact_at: now });
      // שיחה שלא נענתה אינה תזכורת, ולכן לא מעלה את דרגת התקיפות
      if (result !== 'no_answer') await addReminder('call', `שיחה: ${text || 'בוצעה'}`);
      return result === 'promised' ? t('promise.saved', { amount: money(sumPromised), date: fmtDate(due) })
        : nextDay ? t('send.call_next', { date: fmtDate(nextDay) }) : t('send.call_saved');
    });
  };

  return (
    <div className="say">
      <div className="go">
        <div className="seg">
          {(['whatsapp', 'email', 'call'] as const).map(ch => (
            <button key={ch} aria-pressed={channel === ch} className={channel === ch ? 'active' : ''} onClick={() => setChannel(ch)}>{t(`send.${ch}`)}</button>
          ))}
        </div>
        <span className="badge muted">{LEVEL_LABEL[task.level]}</span>
        <span className="spacer" />
        <select aria-label={t('send.snooze')} defaultValue="" disabled={busy} onChange={e => e.target.value && snooze(+e.target.value)}>
          <option value="">{t('send.snooze')}</option>
          {[3, 7, 14, 30].map(x => <option key={x} value={x}>{t(`send.d${x}` as Key)}</option>)}
        </select>
      </div>

      {channel === 'whatsapp' && (
        <>
          <div className="bubble"><textarea aria-label={t('send.body_label')} rows={8} value={body} onChange={e => setEdit({ key: msgKey, subject, body: e.target.value })} /></div>
          <div className="go">
            {waPhone
              ? <button className="btn wa" disabled={busy} onClick={() => send('whatsapp', waLink(waPhone, body))}>{t('send.send_wa')}</button>
              : <span className="bad-text">{t('send.no_phone')}</span>}
            {waPhone && <span className="muted small">{mobile ? <>{t('send.to')} <span dir="ltr">{waPhone}</span></> : t('send.not_mobile')}</span>}
          </div>
        </>
      )}
      {channel === 'email' && (
        <>
          <div className="letter">
            <input aria-label={t('send.subject_label')} value={subject} onChange={e => setEdit({ key: msgKey, subject: e.target.value, body })} />
            <textarea aria-label={t('send.body_label')} rows={9} value={body} onChange={e => setEdit({ key: msgKey, subject, body: e.target.value })} />
          </div>
          <div className="go">
            {c.email
              ? <><button className="btn primary" disabled={busy} onClick={() => send('email', mailLink(c.email!, subject, body))}>{t('send.send_mail')}</button><span className="muted small" dir="ltr">{c.email}</span></>
              : <span className="bad-text">{t('send.no_mail')}</span>}
          </div>
        </>
      )}
      {channel === 'call' && (
        <>
          <div className="call-box">
            {dial ? <a className="btn" href={`tel:${dial}`}>{t('send.dial')} <span dir="ltr">{dial}</span></a> : <span className="bad-text">{t('send.no_phone')}</span>}
            <label>{t('send.what')}<textarea rows={3} value={note} onChange={e => setNote(e.target.value)} /></label>
            <div className="form two">
              <label>{t('promise.due')} / {t('send.next_date')}<input type="date" min={isoDay(today())} value={date} onChange={e => setDate(e.target.value)} /></label>
              <label>{t('promise.amount')}<input type="number" min="0" step="0.01" dir="ltr" placeholder={String(s.balance)} value={amount} onChange={e => setAmount(e.target.value)} /></label>
            </div>
          </div>
          <div className="go" role="group" aria-label={t('send.answer_result')}>
            <button className="primary" disabled={busy} onClick={() => callDone('promised')}>{t('send.promised')}</button>
            <button disabled={busy} onClick={() => callDone('talked')}>{t('send.talked')}</button>
            <button disabled={busy} onClick={() => callDone('no_answer')}>{t('send.no_answer')}</button>
          </div>
        </>
      )}
    </div>
  );
}

function Hints({ ctx, hints, open, go }: { ctx: Ctx; hints: Hint[]; open: (id: string) => void; go: (tab: string) => void }) {
  const { busy, run } = useAction(ctx.toast);
  const log = async (h: Hint, decision: 'accepted' | 'dismissed') => {
    if (ctx.db.oldServer) return;
    await store.insert('agent_log', [{ agent: h.agent, customer_id: h.customerId ?? null, suggestion: h.text, reason: h.reason, decision, decided_by: ctx.me.email || ctx.me.label, decided_at: new Date().toISOString() }]);
    await ctx.reload();
  };
  const accept = (h: Hint) => { if (h.go === 'customer' && h.customerId) open(h.customerId); else go(h.go === 'bank' ? 'bank' : h.go === 'quality' ? 'quality' : 'forecast'); void run(() => log(h, 'accepted')); };
  return (
    <>
      <p className="muted">{t('hints.sub')}</p>
      {hints.length ? <div className="hint-list">{hints.map(h => {
        const c = h.customerId ? ctx.db.customers.find(x => x.id === h.customerId) : undefined;
        return (
          <article className="card hint" key={h.key}>
            <span className="badge info">{t(`agents.${h.agent}`)}</span>
            <div className="grow"><b>{h.text}</b>{c && <> <button className="link" onClick={() => open(c.id)}>{c.name}</button> <SignalBadge list={ctx.signals.get(c.id)} /></>}<p>{h.reason}</p></div>
            <div className="actions"><button className="primary" disabled={busy} onClick={() => accept(h)}>{t('hints.accept')}</button><button disabled={busy || ctx.db.oldServer} onClick={() => run(() => log(h, 'dismissed'), t('hints.dismissed'))}>{t('hints.dismiss')}</button></div>
          </article>
        );
      })}</div> : <div className="card finished"><h3>{t('hints.none')}</h3></div>}
    </>
  );
}
