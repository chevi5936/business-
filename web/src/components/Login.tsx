import { useState } from 'react';
import { authLink, supabase } from '../lib/store';
import { explain } from '../lib/errors';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState(authLink.get('error') ? 'הקישור מהמייל כבר לא תקף. אפשר לבקש קישור חדש ב"שכחתי סיסמה".' : '');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'login' | 'reset'>('login');
  const [sent, setSent] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      if (mode === 'login') {
        const { error } = await supabase!.auth.signInWithPassword({ email: email.trim(), password });
        if (error) setErr(error.code === 'invalid_credentials' ? 'כתובת המייל או הסיסמה אינן נכונות.' : error.code === 'email_not_confirmed' ? 'כתובת המייל עדיין לא אושרה. יש ללחוץ על הקישור שנשלח אליה.' : explain(error));
      } else {
        const { error } = await supabase!.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin });
        if (error) setErr(error.code === 'over_email_send_rate_limit' ? 'נשלחו כבר כמה מיילים. אפשר לנסות שוב בעוד כמה דקות.' : explain(error)); else setSent(true);
      }
    } catch (x) { setErr(explain(x)); }
    setBusy(false);
  };

  return (
    <div className="login">
      <div className="login-side"><h1>ניהול גבייה</h1><p>רשימת הלקוחות לטיפול היום, מצב החובות וכל מה שסוכם עם הלקוחות.</p></div>
      <div className="login-form">
      <form onSubmit={submit} className="card">
        <h2>כניסה למערכת</h2>
        <label>מייל<input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required dir="ltr" /></label>
        {mode === 'login' && <label>סיסמה<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required dir="ltr" /></label>}
        {err && <div className="error" role="alert">{err}</div>}
        {sent && <div className="ok">אם הכתובת רשומה במערכת, נשלח אליה מייל עם קישור לבחירת סיסמה חדשה.</div>}
        <button className="primary" disabled={busy}>{mode === 'login' ? 'כניסה' : 'שליחת קישור לבחירת סיסמה'}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === 'login' ? 'reset' : 'login'); setErr(''); setSent(false); }}>
          {mode === 'login' ? 'שכחתי סיסמה' : 'חזרה לכניסה'}
        </button>
        <p className="muted small">משתמשים חדשים מתווספים על ידי מנהל המערכת.</p>
      </form>
      </div>
    </div>
  );
}
