import { useEffect, useState } from 'react';
import { isDemo, supabase } from './lib/store';
import { useDb, type Ctx } from './lib/useDb';
import Dashboard from './components/Dashboard';
import Customers from './components/Customers';
import Debtors from './components/Debtors';
import CustomerPanel from './components/CustomerPanel';
import ImportPage from './components/ImportPage';
import SettingsPage from './components/SettingsPage';
import SmartAgent from './components/SmartAgent';
import Login from './components/Login';
import OrdersPage from './components/OrdersPage';

const TABS = [
  { id: 'agent', label: 'סוכן חכם: תזכורות היום', admin: false },
  { id: 'dash', label: 'לוח בקרה', admin: false },
  { id: 'debtors', label: 'חייבים לפי תקופה', admin: false },
  { id: 'customers', label: 'לקוחות', admin: false },
  { id: 'orders', label: 'הזמנות', admin: false },
  { id: 'import', label: 'חשבשבת', admin: true },
  { id: 'settings', label: 'הגדרות', admin: true },
] as const;
type TabId = (typeof TABS)[number]['id'];

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(isDemo ? true : null);
  const [email, setEmail] = useState('');
  const [viewAs, setViewAs] = useState(() => localStorage.getItem('gvia-view-as') ?? '');

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => { setAuthed(!!data.session); setEmail(data.session?.user.email ?? ''); });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => { setAuthed(!!s); setEmail(s?.user.email ?? ''); });
    return () => data.subscription.unsubscribe();
  }, []);

  const dbs = useDb(!!authed, email, viewAs);
  const [tab, setTab] = useState<TabId>(() => (location.hash.slice(1) as TabId) || 'agent');
  const [openId, setOpenId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);

  useEffect(() => { location.hash = tab; }, [tab]);
  const toast = (m: string) => { setMsg(m); window.setTimeout(() => setMsg(null), 3500); };

  if (authed === null) return <div className="center">טוען…</div>;
  if (!authed) return <Login />;
  if (dbs.error) return <div className="center error">שגיאה בטעינת הנתונים: {dbs.error}</div>;
  if (!dbs.db) return <div className="center">טוען נתונים…</div>;

  const ctx = { ...dbs, db: dbs.db, toast } as Ctx;
  const { me } = dbs;
  const tabs = TABS.filter(t => me.isAdmin || !t.admin);
  const current = tabs.some(t => t.id === tab) ? tab : 'agent';
  const open = (id: string) => setOpenId(id);

  if (!isDemo && !me.isStaff && !me.agentId) {
    return <div className="center"><div className="card">למשתמש {email} עדיין אין הרשאה במערכת. צריך לבקש מהמנהל להגדיר אותו במסך ההגדרות, בחלק "משתמשים והרשאות". <button className="link" onClick={() => supabase!.auth.signOut()}>יציאה</button></div></div>;
  }

  return (
    <div className="app">
      <header className="top">
        <button className="burger" onClick={() => setMenu(!menu)} aria-label="תפריט">☰</button>
        <h1>{dbs.setting('business_name', 'ניהול גביה')}</h1>
        <nav className={menu ? 'open' : ''}>
          {tabs.map(t => (
            <button key={t.id} className={current === t.id ? 'active' : ''} onClick={() => { setTab(t.id); setMenu(false); }}>{t.label}</button>
          ))}
        </nav>
        <div className="who">
          {isDemo ? (
            <>
              <span className="badge warn" title="הנתונים נשמרים רק בדפדפן הזה">הדגמה</span>
              <select className="viewas" value={viewAs} onChange={e => { setViewAs(e.target.value); localStorage.setItem('gvia-view-as', e.target.value); }}>
                <option value="">צפייה כמנהל</option>
                <option value="secretary">צפייה כמזכירות</option>
                {dbs.db.agents.map(a => <option key={a.id} value={a.id}>צפייה כ{a.name}</option>)}
              </select>
            </>
          ) : <>
            <span className="muted small">{me.label}</span>
            <button className="link" onClick={() => supabase!.auth.signOut()}>יציאה</button>
          </>}
        </div>
      </header>
      <main>
        {current === 'agent' && <SmartAgent ctx={ctx} open={open} />}
        {current === 'dash' && <Dashboard ctx={ctx} open={open} />}
        {current === 'debtors' && <Debtors ctx={ctx} open={open} />}
        {current === 'customers' && <Customers ctx={ctx} open={open} />}
        {current === 'orders' && <OrdersPage ctx={ctx} />}
        {current === 'import' && <ImportPage ctx={ctx} />}
        {current === 'settings' && <SettingsPage ctx={ctx} />}
      </main>
      {openId && <CustomerPanel ctx={ctx} id={openId} onClose={() => setOpenId(null)} />}
      {msg && <div className="toast">{msg}</div>}
    </div>
  );
}
