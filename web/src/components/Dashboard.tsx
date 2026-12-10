import type { Ctx } from '../lib/useDb';
import { d, DAY, money, openInPeriod, periods, round, sum, today } from '../lib/calc';
import { CustomerTable } from './common';
import { agentStats, forecast, GRADE_CLS, GRADE_LABEL, type Grade } from '../lib/insights';
import { fmtDate } from '../lib/calc';

export default function Dashboard({ ctx, open }: { ctx: Ctx; open: (id: string) => void }) {
  const { db, summaries, risks, rules } = ctx;
  const f7 = forecast(summaries, risks, 7, rules.defaultTerms);
  const f30 = forecast(summaries, risks, 30, rules.defaultTerms);
  const stats = agentStats(db, summaries);
  const grades = (['A', 'B', 'C', 'D'] as Grade[]).map(g => {
    const rows = summaries.filter(s => s.balance > 0.001 && risks.get(s.customer.id)?.grade === g);
    return { g, n: rows.length, total: round(sum(rows.map(s => s.balance))) };
  });
  const debtors = summaries.filter(s => s.balance > 0.001);
  const totalOpen = round(sum(debtors.map(s => s.balance)));
  const monthAgo = new Date(today().getTime() - 30 * DAY);
  const collected30 = round(sum(db.payments.filter(p => d(p.pay_date) >= monthAgo).map(p => p.amount)));
  const partial = summaries.filter(s => s.status === 'שולם חלקית').length;
  const ps = periods().slice(1);

  const byAgent = new Map<string, { name: string; n: number; total: number }>();
  for (const s of debtors) {
    const k = s.customer.agent_id ?? '';
    const name = db.agents.find(a => a.id === k)?.name ?? 'ללא סוכן';
    const cur = byAgent.get(k) ?? { name, n: 0, total: 0 };
    cur.n++; cur.total += s.balance;
    byAgent.set(k, cur);
  }

  if (!db.customers.length) {
    return (
      <div className="card intro">
        <h2>ברוכה הבאה למערכת הגביה</h2>
        <p>כדי להתחיל, אפשר לייבא דוח לקוחות או כרטסת מחשבשבת (לשונית "חשבשבת: ייבוא וייצוא"), או להוסיף לקוח ידנית בלשונית "לקוחות".</p>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="kpis">
        <div className="kpi"><span>סה"כ חובות פתוחים</span><b>{money(totalOpen)}</b></div>
        <div className="kpi"><span>לקוחות חייבים</span><b>{debtors.length}</b></div>
        <div className="kpi"><span>שילמו חלקית</span><b>{partial}</b></div>
        <div className="kpi"><span>נגבה ב-30 יום</span><b>{money(collected30)}</b></div>
      </div>

      <div className="grid2">
        <section className="card">
          <h3>חובות פתוחים לפי גיל החוב</h3>
          <table className="compact">
            <tbody>
              {ps.map(p => {
                const rows = debtors.map(s => openInPeriod(s, p)).filter(v => v > 0);
                return <tr key={p.id}><td>{p.label}</td><td className="num">{rows.length} לקוחות</td><td className="num"><b>{money(round(sum(rows)))}</b></td></tr>;
              })}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h3>דירוג סיכון של החייבים</h3>
          <table className="compact">
            <tbody>
              {grades.map(x => (
                <tr key={x.g}><td><span className={`badge ${GRADE_CLS[x.g]}`}>{x.g} · {GRADE_LABEL[x.g]}</span></td><td className="num">{x.n} לקוחות</td><td className="num"><b>{money(x.total)}</b></td></tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">הדירוג מחושב לפי ותק החוב, מהירות התשלום בעבר, תזכורות שלא נענו והבטחות שהופרו. מעבר עם העכבר על התגית מציג את ההסבר.</p>
        </section>
      </div>

      <div className="grid2">
        <section className="card">
          <h3>תחזית גבייה</h3>
          <div className="kpis two">
            <div className="kpi"><span>צפוי ב-7 ימים</span><b>{money(Math.round(f7.total))}</b></div>
            <div className="kpi"><span>צפוי ב-30 יום</span><b>{money(Math.round(f30.total))}</b></div>
          </div>
          <table className="compact">
            <tbody>
              {f30.rows.slice(0, 6).map(r => (
                <tr key={r.summary.customer.id} className="clickable" onClick={() => open(r.summary.customer.id)}>
                  <td>{r.summary.customer.name}</td><td className="num">{fmtDate(r.expected)}</td><td className="num">{money(r.amount)}</td><td className="num muted">{Math.round(r.prob * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">התחזית משקללת את הסכום הפתוח, מתי הלקוח בד"כ משלם, וסיכוי לפי דירוג הסיכון שלו.</p>
        </section>
        <section className="card">
          <h3>ביצועי סוכנים (30 יום)</h3>
          <table className="compact">
            <thead><tr><th>סוכן</th><th className="num">פתוח</th><th className="num">נגבה</th><th className="num">תזכורות</th><th className="num">שיעור גבייה</th></tr></thead>
            <tbody>
              {stats.map(a => (
                <tr key={a.id}><td>{a.name}</td><td className="num">{money(a.open)}</td><td className="num"><b>{money(a.collected30)}</b></td><td className="num">{a.reminders30}</td><td className="num">{Math.round(a.rate * 100)}%</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="card">
        <h3>החייבים הגדולים</h3>
        <CustomerTable rows={debtors.sort((a, b) => b.balance - a.balance).slice(0, 10)} db={db} open={open} risks={ctx.risks} />
      </section>
    </div>
  );
}
