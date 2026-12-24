import { useCallback, useEffect, useRef, useState } from 'react';
import { authLink, isDemo, supabase } from './lib/store';
import { useDb, type Ctx } from './lib/useDb';
import PromisesPage from './components/PromisesPage';
import DisputesPage from './components/DisputesPage';
import BankPage from './components/BankPage';
import ReportsPage, { REPORTS, type Report } from './components/ReportsPage';
import Customers from './components/Customers';
import CustomerPanel from './components/CustomerPanel';
import ImportPage from './components/ImportPage';
import SettingsPage from './components/SettingsPage';
import SmartAgent from './components/SmartAgent';
import Login from './components/Login';
import OrdersPage from './components/OrdersPage';
import NewPassword from './components/NewPassword';
import ErrorBoundary from './components/ErrorBoundary';
import { Modal } from './components/common';
import { money } from './lib/calc';
import { useRoute } from './lib/route';
import { matchCustomer } from './lib/search';
import { lastImport } from './lib/quality';
import { t, type Key } from './lib/i18n';

const TABS = [
  { id: 'agent', who: 'all' }, { id: 'customers', who: 'all' }, { id: 'promises', who: 'all' }, { id: 'disputes', who: 'all' }, { id: 'bank', who: 'staff' },
  { id: 'reports', who: 'all' }, { id: 'orders', who: 'all' }, { id: 'import', who: 'admin' }, { id: 'settings', who: 'admin' },
] as const;

async function signOut() {
  // בלי אינטרנט היציאה מהשרת נכשלת. גם אז חייבים לצאת מהמחשב הזה
  const { error } = await supabase!.auth.signOut();
  if (error) await supabase!.auth.signOut({ scope: 'local' });
}

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(isDemo ? true : null);
  const [email, setEmail] = useState('');
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [newPass, setNewPass] = useState(() => ['recovery', 'invite'].includes(authLink.get('type') ?? ''));
  const [viewAs, setViewAs] = useState(() => localStorage.getItem('gvia-view-as') ?? '');

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    let authEventVersion = 0;
    const initialVersion = authEventVersion;
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      authEventVersion += 1;
      if (event === 'PASSWORD_RECOVERY') setNewPass(true);
      setAuthed(!!s);
      setEmail(s?.user.email ?? '');
      setAuthUserId(s?.user.id ?? null);
    });
    supabase.auth.getSession().then(({ data: sessionData }) => {
      if (!active || authEventVersion !== initialVersion) return;
      const session = sessionData.session;
      setAuthed(!!session);
      setEmail(session?.user.email ?? '');
      setAuthUserId(session?.user.id ?? null);
    }).catch(() => { if (active) setAuthed(false); });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, []);

  const dbs = useDb(!!authed, email, authUserId, viewAs);
  const { route: { tab, id: openId }, go, open, close } = useRoute(!!authed && !newPass);
  const [preset, setPreset] = useState(''); // סינון שנבחר בלוח הבקרה ועובר למסך הלקוחות
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [menu, setMenu] = useState(false);

  useEffect(() => { window.scrollTo(0, 0); }, [tab]);
  const timer = useRef(0);
  const toast = useCallback((text: string, bad = false) => {
    window.clearTimeout(timer.current);
    setMsg({ text, bad });
    timer.current = window.setTimeout(() => setMsg(null), bad ? 8000 : 3500);
  }, []);

  if (authed === null) return <div className="center">טוען…</div>;
  if (!authed) return <Login />;
  if (newPass) return <NewPassword email={email} onDone={() => { setNewPass(false); toast('הסיסמה החדשה נשמרה.'); }} />;
  if (!dbs.db) return dbs.error
    ? <div className="center"><div className="card"><h3>טעינת הנתונים לא הושלמה</h3><p>{dbs.error}</p><button className="primary" onClick={dbs.reload}>לנסות שוב</button>{' '}{!isDemo && <button onClick={signOut}>יציאה</button>}</div></div>
    : <div className="center">טוען נתונים…</div>;

  const ctx = { ...dbs, db: dbs.db, toast } as Ctx;
  const { me } = dbs;
  const tabs = TABS.filter(x => x.who === 'all' || me.isAdmin || (x.who === 'staff' && me.isStaff));
  // כל הדוחות נמצאים במסך אחד. הכתובות הישנות (dash, debtors) ממשיכות לעבוד
  const wanted = tab === 'dash' ? 'reports' : tab;
  const report = (REPORTS as readonly string[]).includes(wanted) ? wanted as Report : null;
  const current = report ? 'reports' : tabs.some(x => x.id === tab) ? tab : 'agent';
  const goTo = (to: string, status = '') => { if (go(to)) { setPreset(status); setMenu(false); } };
  const synced = lastImport(dbs.db);

  if (!isDemo && !me.isStaff && !me.agentId) {
    return <div className="center"><div className="card">למשתמש <bdi>{email}</bdi> עדיין אין הרשאה במערכת. כדי לקבל גישה צריך לפנות למנהל המערכת. <button className="link" onClick={signOut}>יציאה</button></div></div>;
  }

  return (
    <div className="app">
      <header className="top">
        <button className="burger" onClick={() => setMenu(!menu)} aria-label={t('nav.menu')}>☰</button>
        <h1>{dbs.setting('business_name', 'ניהול גבייה')}</h1>
        <nav className={menu ? 'open' : ''}>
          {tabs.map(x => (
            <button key={x.id} className={current === x.id ? 'active' : ''} aria-current={current === x.id ? 'page' : undefined} onClick={() => goTo(x.id)}>{t(`nav.${x.id}` as Key)}</button>
          ))}
        </nav>
        <Find ctx={ctx} open={open} />
        <div className="who">
          {isDemo ? (
            <>
              <span className="badge warn" title={t('nav.demo_title')}>{t('nav.demo')}</span>
              <select className="viewas" aria-label="צפייה לפי תפקיד" value={viewAs} onChange={e => { setViewAs(e.target.value); localStorage.setItem('gvia-view-as', e.target.value); }}>
                <option value="">צפייה כמנהל</option>
                <option value="secretary">צפייה כמזכירות</option>
                {dbs.db.agents.map(a => <option key={a.id} value={a.id}>צפייה כ{a.name}</option>)}
              </select>
            </>
          ) : <>
            <span className="muted small">{me.label}</span>
            <button className="link" onClick={signOut}>{t('nav.sign_out')}</button>
          </>}
        </div>
      </header>
      {dbs.error && (
        <div className="stale" role="alert">{dbs.error} מוצגים הנתונים מהשעה {new Date(dbs.loadedAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}.
          <button className="link" onClick={dbs.reload}>רענון</button></div>
      )}
      <main><ErrorBoundary key={current}>
        {current === 'agent' && <SmartAgent ctx={ctx} open={open} go={goTo} />}
        {current === 'promises' && <PromisesPage ctx={ctx} open={open} />}
        {current === 'disputes' && <DisputesPage ctx={ctx} open={open} />}
        {current === 'bank' && <BankPage ctx={ctx} open={open} />}
        {current === 'reports' && <ReportsPage ctx={ctx} open={open} go={goTo} tab={report ?? 'reports'} />}
        {current === 'customers' && <Customers key={preset} ctx={ctx} open={open} preset={preset} />}
        {current === 'orders' && <OrdersPage ctx={ctx} />}
        {current === 'import' && <ImportPage ctx={ctx} go={goTo} />}
        {current === 'settings' && <SettingsPage ctx={ctx} />}
      </ErrorBoundary></main>
      {!dbs.db.oldServer && <footer className="synced">{synced ? t('nav.synced', { when: new Date(synced.started_at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) }) : t('nav.synced_never')}</footer>}
      {openId && (dbs.summaries.some(s => s.customer.id === openId)
        ? <CustomerPanel key={openId} ctx={ctx} id={openId} onClose={close} />
        : <Modal title="הלקוח לא נמצא" onClose={close}><p>ייתכן שהלקוח נמחק, או שהוא לא משויך אליך.</p></Modal>)}
      {msg && <div className={msg.bad ? 'toast bad' : 'toast'} role={msg.bad ? 'alert' : 'status'}>{msg.text}</div>}
    </div>
  );
}

/** חיפוש לקוח מכל מסך. מקש / מעביר אליו */
function Find({ ctx, open }: { ctx: Ctx; open: (id: string) => void }) {
  const [q, setQ] = useState('');
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) { e.preventDefault(); box.current?.focus(); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const text = q.trim();
  const hits = text.length < 2 ? [] : ctx.summaries.filter(s => matchCustomer(s.customer, text))
    .sort((a, b) => b.balance - a.balance).slice(0, 8);
  const pick = (id: string) => { setQ(''); open(id); };
  return (
    <div className="find" onKeyDown={e => { if (e.key === 'Escape') setQ(''); }}>
      <input ref={box} type="search" placeholder={t('nav.search')} aria-label={t('nav.search_label')} value={q} onChange={e => setQ(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && hits.length) pick(hits[0].customer.id); }} />
      {text.length >= 2 && (
        <div className="find-list">
          {hits.map(s => <button key={s.customer.id} onClick={() => pick(s.customer.id)}><span>{s.customer.name}</span><b dir="ltr">{money(s.balance)}</b></button>)}
          {!hits.length && <p>{t('nav.search_none')}</p>}
        </div>
      )}
    </div>
  );
}
