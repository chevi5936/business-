import type { Ctx } from '../lib/useDb';
import { ageBuckets, collectedByMonth, d, DAY, money, round, sum, today } from '../lib/calc';
import { CustomerTable } from './common';
import { forecast, type Tone } from '../lib/insights';
import { t, tn } from '../lib/i18n';

const BAR: Record<Tone, string> = { bad: 'bad', warn: 'amber', info: 'blue', good: 'good', muted: 'muted' };
const short = (n: number) => (n >= 1e6 ? `₪${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `₪${Math.round(n / 1000)}K` : money(Math.round(n)));

export default function Dashboard({ ctx, open, go }: { ctx: Ctx; open: (id: string) => void; go: (tab: string, status?: string) => void }) {
  const { db, summaries, signals } = ctx;
  const f7 = forecast(db, summaries, 7);
  const f30 = forecast(db, summaries, 30);
  const debtors = summaries.filter(s => s.balance > 0.001);
  // קיבוץ לפי הסיבות עצמן. ימי הפיגור מקובצים יחד, כי בתווית יש מספר שונה לכל לקוח
  const reasons = new Map<string, { label: string; tone: Tone; n: number; total: number }>();
  for (const s of debtors) for (const x of signals.get(s.customer.id) ?? []) {
    const id = x.id === 'late' ? `late-${x.tone}` : x.id;
    const r = reasons.get(id) ?? { label: x.id === 'late' ? (x.tone === 'bad' ? 'פיגור מעל 90 יום' : 'פיגור עד 90 יום') : x.label, tone: x.tone, n: 0, total: 0 };
    r.n++; r.total = round(r.total + s.balance); reasons.set(id, r);
  }
  const why = [...reasons.values()].sort((a, b) => b.total - a.total);
  const totalOpen = round(sum(debtors.map(s => s.balance)));
  const monthAgo = new Date(today().getTime() - 30 * DAY);
  const collected30 = round(sum(db.payments.filter(p => d(p.pay_date) >= monthAgo).map(p => p.amount)));
  const partial = summaries.filter(s => s.status === 'שולם חלקית').length;
  const ages = ageBuckets(debtors.flatMap(s => s.openDebts));
  const maxAge = Math.max(...ages.map(a => a.total), 1);
  const maxWhy = Math.max(...why.map(g => g.total), 1);
  const months = collectedByMonth(db.payments);
  const maxMonth = Math.max(...months.map(m => m.total), 1);

  if (!db.customers.length) {
    return (
      <div className="card intro">
        <h2>ברוכים הבאים למערכת הגבייה</h2>
        {ctx.me.isAdmin
          ? <><p>עדיין אין כאן לקוחות. אפשר לייבא כרטסת או רשימת לקוחות מחשבשבת, או להוסיף לקוח ידנית.</p>
              <div className="toolbar"><button className="primary" onClick={() => go('import')}>ייבוא מחשבשבת</button><button onClick={() => go('customers')}>הוספת לקוח</button></div></>
          : <p>עדיין לא שויכו אליך לקוחות. השיוך נעשה בהרשאת מנהל.</p>}
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="kpis">
        <button className="kpi" onClick={() => go('debtors')}><span>חובות פתוחים</span><b>{money(Math.round(totalOpen))}</b></button>
        <button className="kpi" onClick={() => go('debtors')}><span>לקוחות חייבים</span><b>{debtors.length.toLocaleString()}</b></button>
        <button className="kpi k-warn" onClick={() => go('customers', 'שולם חלקית')}><span>שילמו חלקית</span><b>{partial}</b></button>
        <div className="kpi k-good"><span>נגבה ב-30 הימים האחרונים</span><b>{money(Math.round(collected30))}</b></div>
      </div>

      <div className="grid2">
        <section className="card">
          <h3>{t('daily.age')}</h3>
          <div className="bars">
            {ages.map(x => (
              <div className="bar-row" key={x.label} title={`${x.label}: ${money(x.total)}`}>
                <span>{x.label}<small>{tn('common.docs', x.n)}</small></span>
                <span className="track">{x.total > 0 && <i style={{ width: `${(x.total / maxAge) * 100}%`, background: x.color }} />}</span>
                <b>{money(Math.round(x.total))}</b>
              </div>
            ))}
          </div>
        </section>
        <section className="card">
          <h3>כמה נגבה בכל חודש</h3>
          <div className="cols">
            {months.map(m => <div key={m.key} title={`${m.label}: ${money(m.total)}`}><span dir="ltr">{short(m.total)}</span><i style={{ height: `${(m.total / maxMonth) * 82}%` }} /></div>)}
          </div>
          <div className="cols-x">{months.map((m, i) => <span key={m.key}>{i === months.length - 1 ? `${m.label}, עד היום` : m.label}</span>)}</div>
        </section>
      </div>

      <div className="grid2">
        <section className="card">
          <h3>{t('reports.by_reason')}</h3>
          <div className="bars">
            {why.map(x => (
              <div className="bar-row" key={x.label} title={`${x.label}: ${money(x.total)}`}>
                <span>{x.label}<small>{tn('common.customers', x.n)}</small></span>
                <span className="track"><i style={{ width: `${(x.total / maxWhy) * 100}%`, background: `var(--${BAR[x.tone]})` }} /></span>
                <b>{money(Math.round(x.total))}</b>
              </div>
            ))}
          </div>
          <p className="muted small">{t('reports.by_reason_sub')}</p>
        </section>
        <section className="card">
          <h3>{t('reports.forecast')}</h3>
          <div className="kpis two">
            {[[7, f7], [30, f30]].map(([n, f]) => <div className="kpi" key={n as number}><span>{t('reports.in_days', { n: n as number })}</span><b>{money(Math.round((f as typeof f7).total))}</b></div>)}
          </div>
          <p>{t('reports.forecast_note')}</p>
          <button onClick={() => go('forecast')}>{t('reports.forecast')}</button>
        </section>
      </div>

      <section className="card">
        <h3>החובות הגדולים</h3>
        <CustomerTable rows={[...debtors].sort((a, b) => b.balance - a.balance).slice(0, 10)} db={db} open={open} signals={ctx.signals} />
      </section>
    </div>
  );
}
