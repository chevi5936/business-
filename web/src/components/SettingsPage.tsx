import { useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { store, isDemo } from '../lib/store';
import { DEFAULT_EMAIL, DEFAULT_EMAIL_SUBJECT, DEFAULT_WA } from '../lib/calc';
import { DEFAULT_EMAIL_2, DEFAULT_WA_2, readRules, type AgentRules } from '../lib/collector';
import { HANDLING_STATUSES, ROLE_LABEL } from '../lib/types';
import { seedDemo } from '../lib/demo';

export default function SettingsPage({ ctx }: { ctx: Ctx }) {
  const { db, setting, reload, toast } = ctx;
  const [biz, setBiz] = useState(setting('business_name'));
  const [wa, setWa] = useState(setting('tpl_wa', DEFAULT_WA));
  const [wa2, setWa2] = useState(setting('tpl_wa_2', DEFAULT_WA_2));
  const [subj, setSubj] = useState(setting('tpl_email_subject', DEFAULT_EMAIL_SUBJECT));
  const [mail, setMail] = useState(setting('tpl_email', DEFAULT_EMAIL));
  const [mail2, setMail2] = useState(setting('tpl_email_2', DEFAULT_EMAIL_2));
  const [rules, setRules] = useState<AgentRules>(readRules(setting));
  const [agent, setAgent] = useState({ name: '', phone: '', email: '' });
  const [user, setUser] = useState({ email: '', role: 'agent', agent_id: '' });

  const save = async () => {
    await store.upsert('settings', [
      { key: 'business_name', value: biz }, { key: 'tpl_wa', value: wa }, { key: 'tpl_wa_2', value: wa2 },
      { key: 'tpl_email_subject', value: subj }, { key: 'tpl_email', value: mail }, { key: 'tpl_email_2', value: mail2 },
      { key: 'agent_rules', value: JSON.stringify(rules) },
    ], 'key');
    await reload(); toast('ההגדרות נשמרו');
  };
  const num = (k: keyof AgentRules) => (
    <input type="number" min={0} value={rules[k] as number} onChange={e => setRules({ ...rules, [k]: +e.target.value })} />
  );

  return (
    <div className="stack">
      <section className="card">
        <h3>פרטי העסק</h3>
        <label className="form">שם העסק (מופיע בכותרת ובהודעות)<input value={biz} onChange={e => setBiz(e.target.value)} /></label>
      </section>

      <section className="card">
        <h3>סוכנים</h3>
        <table className="compact">
          <thead><tr><th>שם</th><th>טלפון</th><th>אימייל</th><th>לקוחות</th><th /></tr></thead>
          <tbody>
            {db.agents.map(a => (
              <tr key={a.id}>
                <td>{a.name}</td><td className="ltr">{a.phone}</td><td className="ltr">{a.email}</td>
                <td>{db.customers.filter(c => c.agent_id === a.id).length}</td>
                <td><button className="link" onClick={async () => { if (confirm(`למחוק את ${a.name}? הלקוחות שלו יישארו ללא סוכן.`)) { await store.remove('agents', a.id); await reload(); } }}>מחיקה</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <form className="addrow" onSubmit={async e => { e.preventDefault(); await store.insert('agents', [agent]); setAgent({ name: '', phone: '', email: '' }); await reload(); }}>
          <input required placeholder="שם הסוכן" value={agent.name} onChange={e => setAgent({ ...agent, name: e.target.value })} />
          <input placeholder="טלפון" dir="ltr" value={agent.phone} onChange={e => setAgent({ ...agent, phone: e.target.value })} />
          <input placeholder="אימייל" dir="ltr" value={agent.email} onChange={e => setAgent({ ...agent, email: e.target.value })} />
          <button className="primary">+ הוספת סוכן</button>
        </form>
      </section>

      <section className="card">
        <h3>משתמשים והרשאות</h3>
        <p className="muted small"><b>מנהל מערכת</b>: הכל, כולל משתמשים, שיוך לקוחות לסוכנים וייבוא. <b>מזכירות גבייה</b>: רואה את כל הלקוחות, מתעדת שיחות ומעדכנת סטטוסים, בלי לשנות שיוך. <b>סוכן גבייה</b>: רואה רק את הלקוחות שמשויכים אליו. ההרשאות נאכפות גם בשרת.
          {!isDemo && ' כל משתמש צריך גם חשבון כניסה: ב-Supabase, ‏Authentication → Users → Add user, עם אותו אימייל.'}
          {!db.profiles.length && ' כל עוד אין כאן אף משתמש, כל מי שמתחבר הוא מנהלת. הוסיפי קודם את עצמך כמנהל מערכת.'}</p>
        <table className="compact">
          <thead><tr><th>אימייל</th><th>תפקיד</th><th>סוכן</th><th /></tr></thead>
          <tbody>
            {db.profiles.map(p => (
              <tr key={p.email}>
                <td className="ltr">{p.email}</td><td>{ROLE_LABEL[p.role] ?? p.role}</td>
                <td>{db.agents.find(a => a.id === p.agent_id)?.name}</td>
                <td><button className="link" onClick={async () => { if (confirm(`להסיר את ${p.email}?`)) { await store.remove('profiles', p.email); await reload(); } }}>הסרה</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <form className="addrow" onSubmit={async e => {
          e.preventDefault();
          if (user.role === 'agent' && !user.agent_id) { toast('יש לבחור סוכן'); return; }
          await store.upsert('profiles', [{ email: user.email.trim().toLowerCase(), role: user.role, agent_id: user.role === 'agent' ? user.agent_id : null }], 'email');
          setUser({ email: '', role: 'agent', agent_id: '' }); await reload();
        }}>
          <input required type="email" placeholder="אימייל" dir="ltr" value={user.email} onChange={e => setUser({ ...user, email: e.target.value })} />
          <select value={user.role} onChange={e => setUser({ ...user, role: e.target.value })}>
            <option value="agent">{ROLE_LABEL.agent}</option><option value="secretary">{ROLE_LABEL.secretary}</option><option value="admin">{ROLE_LABEL.admin}</option>
          </select>
          {user.role === 'agent' && (
            <select value={user.agent_id} onChange={e => setUser({ ...user, agent_id: e.target.value })}>
              <option value="">בחירת סוכן…</option>
              {db.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}
          <button className="primary">+ הוספת משתמש</button>
        </form>
      </section>

      <section className="card">
        <h3>כללי הסוכן החכם</h3>
        <div className="form two">
          <label>מינימום ימים בין תזכורות ללקוח{num('cooldownDays')}</label>
          <label>"הבטיח לשלם": ימים עד מעקב{num('promiseDays')}</label>
          <label>לא להזכיר על חוב קטן מ-(₪){num('minAmount')}</label>
          <label>תנאי תשלום ללקוח חדש (ימים){num('defaultTerms')}</label>
          <label>תזכורת עדינה כמה ימים לפני יום התשלום הרגיל{num('preReminderDays')}</label>
        </div>
        <p className="muted small">הסוכן לא ישלח ללקוחות בסטטוס:</p>
        <div className="chips">
          {HANDLING_STATUSES.filter(x => x !== 'טרם טופל').map(st => (
            <label key={st} className="check chip">
              <input type="checkbox" checked={rules.excluded.includes(st)}
                onChange={e => setRules({ ...rules, excluded: e.target.checked ? [...rules.excluded, st] : rules.excluded.filter(x => x !== st) })} /> {st}
            </label>
          ))}
        </div>
        <p className="muted small">הסלמה: תזכורת ראשונה עדינה, השנייה תקיפה, ומהשלישית (בלי תשלום בינתיים) הסוכן מציע שיחה טלפונית.</p>
      </section>

      <section className="card">
        <h3>נוסחי תזכורות</h3>
        <p className="muted small">אפשר להשתמש בשדות: {'{שם} {יתרה} {פירוט} {תשלום_אחרון} {סוכן} {עסק}'}</p>
        <div className="grid2">
          <label className="form">וואטסאפ: עדין<textarea rows={7} value={wa} onChange={e => setWa(e.target.value)} /></label>
          <label className="form">וואטסאפ: תקיף<textarea rows={7} value={wa2} onChange={e => setWa2(e.target.value)} /></label>
          <label className="form full">נושא המייל<input value={subj} onChange={e => setSubj(e.target.value)} /></label>
          <label className="form">מייל: עדין<textarea rows={10} value={mail} onChange={e => setMail(e.target.value)} /></label>
          <label className="form">מייל: תקיף<textarea rows={10} value={mail2} onChange={e => setMail2(e.target.value)} /></label>
        </div>
      </section>
      <button className="primary save" onClick={save}>שמירת הגדרות</button>

      {isDemo && (
        <section className="card">
          <h3>מצב הדגמה</h3>
          <p className="muted small">המערכת עדיין לא מחוברת לשרת, ולכן הנתונים נשמרים רק בדפדפן הזה.</p>
          <button onClick={async () => { await seedDemo(); await reload(); toast('נטענו נתוני דוגמה'); }}>טעינת נתוני דוגמה</button>{' '}
          <button className="danger" onClick={async () => { if (confirm('למחוק את כל הנתונים מהדפדפן?')) { localStorage.removeItem('gvia-demo-db'); await reload(); } }}>איפוס</button>
        </section>
      )}
    </div>
  );
}
