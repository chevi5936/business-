import { useState } from 'react';
import type { Ctx } from '../lib/useDb';
import { store, isDemo } from '../lib/store';
import { DEFAULT_EMAIL, DEFAULT_EMAIL_SUBJECT, DEFAULT_WA } from '../lib/calc';
import { DEFAULT_EMAIL_2, DEFAULT_WA_2, readRules, type AgentRules, type Track } from '../lib/collector';
import { AGENT_IDS } from '../lib/agents';
import { t, type Key } from '../lib/i18n';
import { HANDLING_STATUSES, ROLE_LABEL } from '../lib/types';
import { seedDemo } from '../lib/demo';
import { explain } from '../lib/errors';
import { useAction } from '../lib/useAction';
import { useUnsaved } from '../lib/unsaved';

function AuditLog() {
  const [rows, setRows] = useState<Record<string, any>[] | null>(null); // oxlint-disable-line typescript/no-explicit-any
  const [err, setErr] = useState('');
  const text = (r: Record<string, any>) => { // oxlint-disable-line typescript/no-explicit-any
    const a = r.old_row ?? {}, b = r.new_row ?? {};
    const keys = r.action === 'update' ? Object.keys(b).filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k])) : ['name', 'email', 'role', 'amount', 'doc_date', 'pay_date', 'ref', 'key'].filter(k => (b[k] ?? a[k]) != null);
    return keys.slice(0, 6).map(k => (r.action === 'update' ? `${k}: ${String(a[k] ?? '')} → ${String(b[k] ?? '')}` : `${k}: ${String(b[k] ?? a[k])}`).slice(0, 140)).join(' | ');
  };
  return (
    <section className="card">
      <h3>{t('settings.audit')}</h3><p className="muted small">{t('settings.audit_sub')}</p>
      <button onClick={async () => { setErr(''); try { setRows(await store.audit()); } catch (e) { setErr(explain(e)); } }}>{t('settings.audit_show')}</button>
      {err && <p className="error" role="alert">{err}</p>}
      {rows && (rows.length ? <div className="scroll-x"><table className="compact">
        <thead><tr><th>{t('common.date')}</th><th>{t('settings.audit_who')}</th><th>{t('settings.audit_what')}</th><th /></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id}><td className="nowrap">{new Date(r.at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}</td><td><bdi>{r.actor ?? t('settings.system')}</bdi></td><td className="nowrap">{t(`settings.${r.action}` as Key)}: {t(`settings.tb_${r.table_name}` as Key)}</td><td className="small" dir="auto">{text(r)}</td></tr>)}</tbody>
      </table></div> : <p>{t('settings.audit_empty')}</p>)}
    </section>
  );
}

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
  const [user, setUser] = useState({ auth_user_id: '', email: '', role: 'agent', agent_id: '' });

  const { busy, run } = useAction(toast);

  const form = JSON.stringify([biz, wa, wa2, subj, mail, mail2, rules]);
  const [saved, setSaved] = useState(form);
  const dirty = form !== saved;
  useUnsaved(dirty);
  const save = () => run(async () => {
    await store.upsert('settings', [
      { key: 'business_name', value: biz }, { key: 'tpl_wa', value: wa }, { key: 'tpl_wa_2', value: wa2 },
      { key: 'tpl_email_subject', value: subj }, { key: 'tpl_email', value: mail }, { key: 'tpl_email_2', value: mail2 },
      { key: 'agent_rules', value: JSON.stringify(rules) },
    ], 'key');
    setSaved(form);
    await reload();
  }, 'ההגדרות נשמרו.');

  return (
    <div className="stack">
      <div className="page-head"><div className="grow"><h2>הגדרות</h2><p>פרטי העסק, הסוכנים, ההרשאות, כללי הגבייה ונוסחי ההודעות</p></div></div>
      <section className="card">
        <h3>פרטי העסק</h3>
        <label className="form">שם העסק (מופיע בכותרת ובהודעות)<input value={biz} onChange={e => setBiz(e.target.value)} /></label>
      </section>

      <section className="card">
        <h3>סוכנים</h3>
        <table className="compact">
          <thead><tr><th>שם</th><th>טלפון</th><th>מייל</th><th>לקוחות</th><th /></tr></thead>
          <tbody>
            {db.agents.map(a => (
              <tr key={a.id}>
                <td>{a.name}</td><td className="ltr">{a.phone}</td><td className="ltr">{a.email}</td>
                <td>{db.customers.filter(c => c.agent_id === a.id).length}</td>
                <td><button className="link" disabled={busy} onClick={() => { if (confirm(`למחוק את ${a.name}? הלקוחות שלו יישארו ללא סוכן.`)) void run(async () => { await store.remove('agents', a.id); await reload(); }, 'הסוכן נמחק.'); }}>מחיקה</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <form className="addrow" onSubmit={async e => {
          e.preventDefault();
          const name = agent.name.trim();
          if (!name) return;
          if (db.agents.some(a => a.name === name)) { toast('כבר קיים סוכן בשם הזה.', true); return; }
          if (await run(async () => { await store.insert('agents', [{ name, phone: agent.phone.trim() || null, email: agent.email.trim() || null }]); await reload(); }, 'הסוכן נוסף.')) setAgent({ name: '', phone: '', email: '' });
        }}>
          <input required placeholder="שם הסוכן" value={agent.name} onChange={e => setAgent({ ...agent, name: e.target.value })} />
          <input placeholder="טלפון" dir="ltr" value={agent.phone} onChange={e => setAgent({ ...agent, phone: e.target.value })} />
          <input placeholder="מייל" dir="ltr" value={agent.email} onChange={e => setAgent({ ...agent, email: e.target.value })} />
          <button className="primary" disabled={busy}>הוספת סוכן</button>
        </form>
      </section>

      <section className="card">
        <h3>משתמשים והרשאות</h3>
        <p className="muted small"><b>מנהל מערכת</b>: גישה לכול, כולל משתמשים, שיוך לקוחות לסוכנים וייבוא. <b>מזכירות גבייה</b>: גישה לכל הלקוחות, תיעוד שיחות, הבטחות, בירורים והתאמות בנק, בלי לשנות שיוך לסוכנים. <b>סוכן גבייה</b>: רואה רק את הלקוחות שמשויכים אליו. ההרשאות נבדקות בשרת, ולא רק במסך.
          {!isDemo && ' כדי להוסיף משתמש, קודם יוצרים אותו במסך המשתמשים של Supabase, ואז מעתיקים לכאן את מזהה המשתמש (User UID).'}
          {!db.profiles.length && ' עדיין לא הוגדרו משתמשים. מי שלא הוגדר כאן לא יכול לראות נתונים.'}</p>
        <p className="muted small">ההרשאה ניתנת לפי מזהה המשתמש בלבד. כתובת המייל מוצגת כאן לנוחות.</p>
        <p className="muted small"><b>מנהל ראשון:</b> את המנהל הראשון מגדירים ישירות במסד הנתונים, ולא מהמסך הזה.</p>
        <table className="compact">
          <thead><tr><th>מייל</th><th>תפקיד</th><th>סוכן</th><th /></tr></thead>
          <tbody>
            {db.profiles.map(p => (
              <tr key={`${p.auth_user_id}:${p.email}`}>
                <td className="ltr">{p.email}</td><td>{ROLE_LABEL[p.role] ?? p.role}</td>
                <td>{db.agents.find(a => a.id === p.agent_id)?.name}</td>
                <td><button className="link" disabled={busy} onClick={() => { if (confirm(`להסיר את ${p.email}?`)) void run(async () => { await store.remove('profiles', p.email); await reload(); }, 'ההרשאה של המשתמש הוסרה.'); }}>הסרה</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <form className="addrow" onSubmit={async e => {
          e.preventDefault();
          const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          if (!uuidPattern.test(user.auth_user_id.trim())) { toast('מזהה המשתמש אינו תקין. צריך להעתיק אותו במלואו מ-Supabase.', true); return; }
          const email = user.email.trim();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('כתובת המייל אינה תקינה.', true); return; }
          if (user.role === 'agent' && !user.agent_id) { toast('צריך לבחור סוכן.', true); return; }
          const existingProfile = db.profiles.find(p => p.email === email);
          if (existingProfile?.auth_user_id && existingProfile.auth_user_id !== user.auth_user_id.trim()) {
            toast('כתובת המייל הזו כבר מוגדרת למשתמש אחר. לא בוצע שינוי.', true);
            return;
          }
          try {
            await store.upsert('profiles', [{
              auth_user_id: user.auth_user_id.trim(),
              email,
              role: user.role,
              agent_id: user.role === 'agent' ? user.agent_id : null,
            }], 'email');
            setUser({ auth_user_id: '', email: '', role: 'agent', agent_id: '' });
            await reload();
            toast('הרשאת המשתמש נשמרה.');
          } catch (e) {
            const error = e as { code?: string; message?: string };
            if (error.code === '23505') toast('המשתמש או כתובת המייל כבר מוגדרים במערכת. לא בוצע שינוי.', true);
            else if (error.code === '23503') toast('המשתמש או הסוכן לא נמצאו. כדאי לבדוק ולנסות שוב.', true);
            else if (error.code === '22P02') toast('אחד הערכים שהוזנו אינו תקין.', true);
            else toast(explain(e), true);
          }
        }}>
          <input required placeholder="מזהה המשתמש (User UID)" dir="ltr" value={user.auth_user_id} onChange={e => setUser({ ...user, auth_user_id: e.target.value })} />
          <input required type="email" placeholder="מייל" dir="ltr" value={user.email} onChange={e => setUser({ ...user, email: e.target.value })} />
          <select value={user.role} onChange={e => setUser({ ...user, role: e.target.value })}>
            <option value="agent">{ROLE_LABEL.agent}</option><option value="secretary">{ROLE_LABEL.secretary}</option>{(isDemo || db.profiles.some(p => p.role === 'admin')) && <option value="admin">{ROLE_LABEL.admin}</option>}
          </select>
          {user.role === 'agent' && (
            <select value={user.agent_id} onChange={e => setUser({ ...user, agent_id: e.target.value })}>
              <option value="">בחירת סוכן…</option>
              {db.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}
          <button className="primary">הוספת הרשאה</button>
        </form>
      </section>

      <section className="card">
        <h3>{t('settings.rules')}</h3>
        <p className="muted small">{t('settings.rules_sub')}</p>
        <div className="form three">
          {([['terms', 'defaultTerms'], ['cooldown', 'cooldownDays'], ['pre', 'preReminderDays'], ['firm', 'firmAfter'], ['call', 'callAfter'], ['escalate', 'escalateDays'], ['promise_days', 'promiseDays'], ['min', 'minAmount'], ['big', 'bigAmount'], ['untouched', 'untouchedDays']] as const)
            .map(([k, f]) => <label key={k}>{t(`settings.${k}`)}<input type="number" min={0} value={rules[f]} onChange={e => setRules({ ...rules, [f]: +e.target.value })} /></label>)}
        </div>
        <p className="muted small">{t('settings.excluded')}</p>
        <div className="chips">
          {HANDLING_STATUSES.filter(x => x !== 'טרם טופל').map(st => (
            <label key={st} className="check chip">
              <input type="checkbox" checked={rules.excluded.includes(st)}
                onChange={e => setRules({ ...rules, excluded: e.target.checked ? [...rules.excluded, st] : rules.excluded.filter(x => x !== st) })} /> {st}
            </label>
          ))}
        </div>
        {!db.oldServer && <>
          <h3>{t('settings.tracks')}</h3>
          <p className="muted small">{t('settings.tracks_sub')}</p>
          {rules.tracks.map(x => {
            const set = (p: Partial<Track>) => setRules({ ...rules, tracks: rules.tracks.map(y => (y.id === x.id ? { ...y, ...p } : y)) });
            const used = db.customers.filter(c => c.track === x.id).length;
            return (
              <fieldset key={x.id} className="track-box">
                <legend>{x.name || t('settings.track_name')}</legend>
                <div className="form three">
                  <label>{t('settings.track_name')}<input value={x.name} onChange={e => set({ name: e.target.value })} /></label>
                  {([['terms', 'terms'], ['cooldown', 'cooldownDays'], ['pre', 'preReminderDays'], ['firm', 'firmAfter'], ['call', 'callAfter'], ['escalate', 'escalateDays']] as const)
                    .map(([k, f]) => <label key={k}>{t(`settings.${k}`)}<input type="number" min={0} value={x[f]} onChange={e => set({ [f]: +e.target.value })} /></label>)}
                </div>
                <button className="link" onClick={() => { if (used) toast(t('settings.track_used', { n: used }), true); else setRules({ ...rules, tracks: rules.tracks.filter(y => y.id !== x.id) }); }}>{t('settings.track_del')}</button>
              </fieldset>
            );
          })}
          <button onClick={() => setRules({ ...rules, tracks: [...rules.tracks, { id: crypto.randomUUID(), name: '', terms: rules.defaultTerms, cooldownDays: rules.cooldownDays, preReminderDays: rules.preReminderDays, firmAfter: rules.firmAfter, callAfter: rules.callAfter, escalateDays: rules.escalateDays }] })}>{t('settings.track_add')}</button>
        </>}
      </section>

      <section className="card">
        <h3>{t('agents.title')}</h3>
        <p><b>{t('agents.mode')}.</b> {t('agents.mode_help')}</p>
        <table className="compact"><tbody>{AGENT_IDS.map(id => {
          const log = db.agent_log.filter(x => x.agent === id), a = log.filter(x => x.decision === 'accepted').length;
          return <tr key={id}><td><b>{t(`agents.${id}`)}</b></td><td>{t(`agents.${id}_role`)}</td><td className="muted small nowrap">{log.length > 0 && t('agents.used', { a, d: log.length - a })}</td></tr>;
        })}</tbody></table>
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
      <button className="primary save" disabled={!dirty || busy} onClick={save}>{busy ? 'שומר…' : dirty ? 'שמירת הגדרות' : 'ההגדרות שמורות'}</button>

      {!db.oldServer && !isDemo && <AuditLog />}

      {isDemo && (
        <section className="card">
          <h3>מצב הדגמה</h3>
          <p className="muted small">המערכת עדיין לא מחוברת לשרת, ולכן הנתונים נשמרים רק בדפדפן הזה.</p>
          <button disabled={busy} onClick={() => run(async () => { await seedDemo(); await reload(); }, 'נתוני הדוגמה נטענו.')}>טעינת נתוני דוגמה</button>{' '}
          <button className="danger" onClick={async () => { if (confirm('למחוק את כל הנתונים מהדפדפן?')) { localStorage.removeItem('gvia-demo-db'); await reload(); } }}>איפוס</button>
        </section>
      )}
    </div>
  );
}
