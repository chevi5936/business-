import { useEffect, useState } from 'react';
import type { AgeBucket, PayStatus, Summary } from '../lib/calc';
import { fmtDate, money } from '../lib/calc';
import type { DB } from '../lib/types';
import type { Signal } from '../lib/insights';
import { t, tn } from '../lib/i18n';

const PAGE = 100; // עם אלף לקוחות, ציור כל הטבלה בכל הקלדה בחיפוש איטי

const CLS: Record<PayStatus, string> = { 'חייב': 'bad', 'שולם חלקית': 'warn', 'שולם': 'good', 'ללא חובות': 'muted', 'זכות': 'info' };
export const StatusBadge = ({ s }: { s: PayStatus }) => <span className={`badge ${CLS[s]}`}>{s}</span>;

/** הסיבה הדחופה ביותר, ובריחוף כל השאר */
export const SignalBadge = ({ list }: { list?: Signal[] }) => list?.length
  ? <span className={`badge ${list[0].tone}`} title={list.map(x => `${x.label}: ${x.detail}`).join('\n')}>{list[0].label}{list.length > 1 && <small> +{list.length - 1}</small>}</span> : null;

export const How = ({ children }: { children: React.ReactNode }) => <details className="how"><summary>{t('common.how')}</summary><p>{children}</p></details>;

/** מסך שתלוי בשדרוג המסד: מסביר במקום להציג רשימה ריקה או כפתור שלא עובד */
export const NotReady = ({ title }: { title: string }) => (
  <div className="stack"><div className="page-head"><h2>{title}</h2></div><div className="card finished"><h3>{t('common.upgrade_title')}</h3><p>{t('common.upgrade')}</p></div></div>
);
export const Empty = ({ children }: { children: React.ReactNode }) => <p className="muted empty">{children}</p>;

// oxlint-disable-next-line react/only-export-components -- shared non-component helper consumed by multiple pages
export const agentName = (db: DB, id?: string | null) => db.agents.find(a => a.id === id)?.name ?? '';

type SortKey = 'name' | 'key' | 'status' | 'agent' | 'extra' | 'balance' | 'paid' | 'last';

export function CustomerTable({ rows: input, db, open, extra, signals }: {
  rows: Summary[]; db: DB; open: (id: string) => void; signals?: Map<string, Signal[]>;
  extra?: { label: string; value: (s: Summary) => number };
}) {
  const [limit, setLimit] = useState(PAGE);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  if (!input.length) return <Empty>{t('common.none')}</Empty>;
  const val: Record<SortKey, (s: Summary) => string | number> = {
    name: s => s.customer.name, key: s => s.customer.account_key ?? '', status: s => s.status, agent: s => agentName(db, s.customer.agent_id),
    extra: s => extra?.value(s) ?? 0, balance: s => s.balance, paid: s => s.totalPaid, last: s => s.lastPayment ?? '',
  };
  const rows = sort ? [...input].sort((a, b) => {
    const x = val[sort.key](a), y = val[sort.key](b);
    return sort.dir * (typeof x === 'number' ? x - (y as number) : x.localeCompare(y as string, 'he', { numeric: true }));
  }) : input;
  // מספרים ותאריכים מתחילים מהגבוה, טקסט מתחיל מא'
  const th = (key: SortKey, label: string, cls = '') => {
    const on = sort?.key === key, first = ['extra', 'balance', 'paid', 'last'].includes(key) ? -1 : 1;
    return <th className={cls} aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
      <button className="th" onClick={() => setSort(on ? (sort.dir === first ? { key, dir: -first as 1 | -1 } : null) : { key, dir: first })}>{label}<span aria-hidden="true">{on ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</span></button></th>;
  };
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {th('name', t('common.customer'))}{th('key', t('card.account_no'), 'hide-sm')}{th('status', t('card.account'), 'hide-sm')}{signals && <th>מה דורש טיפול</th>}<th className="hide-sm">{t('card.handling')}</th>{th('agent', t('common.agent'), 'hide-sm')}
            {extra && th('extra', extra.label, 'num')}
            {th('balance', t('common.balance'), 'num')}{th('paid', t('card.total_paid'), 'num hide-sm')}{th('last', t('card.last_pay'), 'hide-sm')}<th className="hide-sm">{t('card.habit')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map(s => (
            <tr key={s.customer.id} onClick={() => open(s.customer.id)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') open(s.customer.id); }} className="clickable">
              <td><b>{s.customer.name}</b></td>
              <td className="hide-sm ltr">{s.customer.account_key}</td>
              <td className="hide-sm"><StatusBadge s={s.status} /></td>
              {signals && <td><SignalBadge list={signals.get(s.customer.id)} /></td>}
              <td className="hide-sm">{s.customer.handling_status !== 'טרם טופל' ? s.customer.handling_status : ''}</td>
              <td className="hide-sm nowrap">{agentName(db, s.customer.agent_id)}</td>
              {extra && <td className="num"><b>{money(extra.value(s))}</b></td>}
              <td className="num">{money(s.balance)}</td>
              <td className="num hide-sm">{money(s.totalPaid)}</td>
              <td className="hide-sm">{fmtDate(s.lastPayment)}</td>
              <td className="hide-sm small">{s.habit}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > limit && (
        <div className="toolbar more-rows"><button onClick={() => setLimit(limit + PAGE)}>{t('common.more', { n: Math.min(PAGE, rows.length - limit) })}</button>
          <button className="link" onClick={() => setLimit(rows.length)}>{t('common.show_all', { n: rows.length.toLocaleString() })}</button></div>
      )}
    </div>
  );
}

/** פס אחד שמראה ממה מורכב החוב לפי ותק, עם מקרא וסכומים */
export function AgeStrip({ buckets }: { buckets: AgeBucket[] }) {
  const rows = buckets.filter(b => b.total > 0);
  return (
    <>
      <div className="age-strip" aria-hidden="true">{rows.map(b => <i key={b.label} title={`${b.label}: ${money(b.total)}`} style={{ flexGrow: b.total, background: b.color }} />)}</div>
      <ul className="age-key">{rows.map(b => <li key={b.label}><i style={{ background: b.color }} />{b.label}<span className="muted small">{tn('common.docs', b.n)}</span><b>{money(b.total)}</b></li>)}</ul>
    </>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`modal ${wide ? 'wide' : ''}`}>
        <div className="modal-head"><h2>{title}</h2><button className="x" onClick={onClose} aria-label="סגירה">✕</button></div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
