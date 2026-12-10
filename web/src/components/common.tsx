import type { PayStatus, Summary } from '../lib/calc';
import { fmtDate, money } from '../lib/calc';
import type { DB } from '../lib/types';
import { GRADE_CLS, GRADE_LABEL, type Risk } from '../lib/insights';

const CLS: Record<PayStatus, string> = { 'חייב': 'bad', 'שולם חלקית': 'warn', 'שולם': 'good', 'ללא חובות': 'muted', 'זכות': 'info' };
export const StatusBadge = ({ s }: { s: PayStatus }) => <span className={`badge ${CLS[s]}`}>{s}</span>;

export const RiskBadge = ({ r }: { r?: Risk }) => r ? <span className={`badge ${GRADE_CLS[r.grade]}`} title={r.reasons.join('\n')}>{r.grade} · {GRADE_LABEL[r.grade]}</span> : null;

export const agentName = (db: DB, id?: string | null) => db.agents.find(a => a.id === id)?.name ?? '';

export function CustomerTable({ rows, db, open, extra, risks }: {
  rows: Summary[]; db: DB; open: (id: string) => void; risks?: Map<string, Risk>;
  extra?: { label: string; value: (s: Summary) => number };
}) {
  if (!rows.length) return <p className="muted empty">אין לקוחות להצגה.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>לקוח</th><th className="hide-sm">מפתח</th><th>סטטוס</th>{risks && <th>דירוג</th>}<th className="hide-sm">טיפול</th><th className="hide-sm">סוכן</th>
            {extra && <th>{extra.label}</th>}
            <th>יתרה</th><th className="hide-sm">שולם</th><th>תשלום אחרון</th><th className="hide-sm">בד"כ משלם</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(s => (
            <tr key={s.customer.id} onClick={() => open(s.customer.id)} className="clickable">
              <td><b>{s.customer.name}</b></td>
              <td className="hide-sm ltr">{s.customer.account_key}</td>
              <td><StatusBadge s={s.status} /></td>
              {risks && <td>{s.balance > 0.001 && <RiskBadge r={risks.get(s.customer.id)} />}</td>}
              <td className="hide-sm">{s.customer.handling_status !== 'טרם טופל' ? s.customer.handling_status : ''}</td>
              <td className="hide-sm">{agentName(db, s.customer.agent_id)}</td>
              {extra && <td className="num"><b>{money(extra.value(s))}</b></td>}
              <td className="num">{money(s.balance)}</td>
              <td className="num hide-sm">{money(s.totalPaid)}</td>
              <td>{fmtDate(s.lastPayment)}</td>
              <td className="hide-sm small">{s.habit}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className={`modal ${wide ? 'wide' : ''}`} onClick={e => e.stopPropagation()}>
        <div className="modal-head"><h2>{title}</h2><button className="x" onClick={onClose} aria-label="סגירה">✕</button></div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
