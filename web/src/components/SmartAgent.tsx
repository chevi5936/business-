import { useMemo, useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { isDemo, store } from '../lib/store';
import { DAY, mailLink, money, round, sum, today, waLink } from '../lib/calc';
import { LEVEL_LABEL, messageFor, planToday, readRules, type Task } from '../lib/collector';
import { agentName, RiskBadge } from './common';
import { forecast, morningBrief } from '../lib/insights';


export default function SmartAgent({ ctx, open }: { ctx: Ctx; open: (id: string) => void }) {
  const { db, summaries, setting, me, risks } = ctx;
  const rules = readRules(setting);
  const all = useMemo(() => planToday(db, summaries, rules, risks), [db, summaries, rules, risks]);
  const brief = useMemo(() => morningBrief(db, summaries, risks, rules.promiseDays), [db, summaries, risks, rules.promiseDays]);
  const week = useMemo(() => forecast(summaries, risks, 7, rules.defaultTerms), [summaries, risks, rules.defaultTerms]);
  const [agent, setAgent] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [done, setDone] = useState(0);

  const tasks = all.filter(t => !hidden.has(t.summary.customer.id) && (!agent || (t.agentId ?? '-') === agent));
  const total = round(sum(tasks.map(t => t.summary.balance)));
  const name = me.agentName || 'מנהלת';

  return (
    <div className="stack">
      <section className="card hero">
        <div>
          <h2>שלום {name},</h2>
          <p className="lead">
            {tasks.length
              ? <>הכנתי <b>{tasks.length}</b> תזכורות להיום, על חובות בסך <b>{money(total)}</b>. הן מסודרות לפי דחיפות, וכל אחת עם הסבר ונוסח מוכן.</>
              : <>אין היום תזכורות לשלוח. כל החייבים קיבלו תזכורת לאחרונה, עדיין בזמן, או שהם מוחרגים.</>}
            {done > 0 && <> טיפלת כבר ב-{done} היום.</>}
          </p>
          <ul className="brief">
            {brief.map((l, i) => <li key={i}>{l}</li>)}
            <li>תחזית: בשבוע הקרוב צפויים להיכנס כ-<b>{money(Math.round(week.total))}</b> (לפי הרגלי התשלום של כל לקוח).</li>
          </ul>
        </div>
        {me.isStaff && db.agents.length > 0 && (
          <select value={agent} onChange={e => setAgent(e.target.value)}>
            <option value="">כל הסוכנים</option>
            <option value="-">ללא סוכן</option>
            {db.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}
      </section>

      {tasks.map(t => (
        <TaskCard key={t.summary.customer.id} t={t} ctx={ctx} open={open}
          onDone={() => { setHidden(new Set(hidden).add(t.summary.customer.id)); setDone(done + 1); }} />
      ))}
    </div>
  );
}

function TaskCard({ t, ctx, open, onDone }: { t: Task; ctx: Ctx; open: (id: string) => void; onDone: () => void }) {
  const c = t.summary.customer;
  const agent = agentName(ctx.db, c.agent_id);
  const [channel, setChannel] = useState(t.channel);
  const initial = messageFor(t, channel, ctx.setting, agent);
  const [body, setBody] = useState(initial.body);
  const [subject, setSubject] = useState(initial.subject);
  const [expanded, setExpanded] = useState(false);
  const [note, setNote] = useState('');

  const switchTo = (ch: Task['channel']) => {
    setChannel(ch);
    const m = messageFor(t, ch, ctx.setting, agent);
    setBody(m.body); setSubject(m.subject);
  };

  const log = async (ch: Task['channel'], text: string) => {
    await store.insert('reminders', [{ customer_id: c.id, channel: ch, level: t.level, body: text, created_by: ctx.me.email, sent_at: new Date().toISOString() }]);
    await ctx.reload();
    onDone();
  };
  const snooze = async (days: number) => {
    await store.update('customers', c.id, { snooze_until: new Date(today().getTime() + days * DAY).toISOString().slice(0, 10) });
    await ctx.reload();
    ctx.toast(`${c.name} נדחה ב-${days} ימים`);
    onDone();
  };
  const callDone = async (promised: boolean) => {
    const text = `שיחה: ${note || 'בוצעה'}`;
    if (promised) await store.update('customers', c.id, { handling_status: 'הובטח תשלום' });
    // תיעוד השיחה ביומן הטיפול (מעדכן גם "שיחה אחרונה")
    await store.insert('activities', [{ customer_id: c.id, kind: 'call', body: note || (promised ? 'הובטח תשלום' : null), created_by: ctx.me.email, created_at: new Date().toISOString() }]);
    if (isDemo) await store.update('customers', c.id, { last_contact_at: new Date().toISOString() });
    await log('call', text);
  };

  return (
    <article className={`card task lvl${t.level}`}>
      <div className="task-head">
        <div>
          <button className="link name" onClick={() => open(c.id)}>{c.name}</button>
          <span className={`badge ${t.level === 1 ? 'info' : t.level === 2 ? 'warn' : 'bad'}`}>{LEVEL_LABEL[t.level]}</span>
          <RiskBadge r={ctx.risks.get(c.id)} />
          {agent && <span className="muted small"> · {agent}</span>}
        </div>
        <b className="amount">{money(t.summary.balance)}</b>
      </div>
      <ul className="reasons">{t.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>

      <div className="chips small-chips">
        {(['whatsapp', 'email', 'call'] as const).map(ch => (
          <button key={ch} className={channel === ch ? 'chip active' : 'chip'} onClick={() => switchTo(ch)}>
            {ch === 'whatsapp' ? 'וואטסאפ' : ch === 'email' ? 'מייל' : 'שיחה'}
          </button>
        ))}
        <button className="link" onClick={() => setExpanded(!expanded)}>{expanded ? 'הסתרת הנוסח' : 'הצגה ועריכה של הנוסח'}</button>
      </div>

      {expanded && (
        <div className="stack tight">
          {channel === 'email' && <input value={subject} onChange={e => setSubject(e.target.value)} />}
          <textarea rows={7} value={body} onChange={e => setBody(e.target.value)} />
        </div>
      )}

      <div className="actions">
        {channel === 'whatsapp' && (c.phone
          ? <a className="btn wa" href={waLink(c.phone, body)} target="_blank" rel="noreferrer" onClick={() => log('whatsapp', body)}>שליחה בוואטסאפ</a>
          : <span className="muted small">אין טלפון ללקוח</span>)}
        {channel === 'email' && (c.email
          ? <a className="btn primary" href={mailLink(c.email, subject, body)} onClick={() => log('email', body)}>שליחה במייל</a>
          : <span className="muted small">אין מייל ללקוח</span>)}
        {channel === 'call' && (
          <>
            {c.phone && <a className="btn" href={`tel:${c.phone}`}>חיוג {c.phone}</a>}
            <input placeholder="מה סוכם בשיחה?" value={note} onChange={e => setNote(e.target.value)} />
            <button className="primary" onClick={() => callDone(true)}>הבטיח לשלם</button>
            <button onClick={() => callDone(false)}>דיברתי</button>
          </>
        )}
        <span className="spacer" />
        <select defaultValue="" onChange={e => e.target.value && snooze(+e.target.value)}>
          <option value="">דחייה…</option>
          <option value="3">3 ימים</option>
          <option value="7">שבוע</option>
          <option value="14">שבועיים</option>
          <option value="30">חודש</option>
        </select>
      </div>
    </article>
  );
}
