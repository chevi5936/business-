import { useState } from 'react';
import { supabase } from '../lib/store';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'login' | 'reset'>('login');
  const [sent, setSent] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    if (mode === 'login') {
      const { error } = await supabase!.auth.signInWithPassword({ email, password });
      if (error) setErr('אימייל או סיסמה שגויים');
    } else {
      const { error } = await supabase!.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
      if (error) setErr(error.message); else setSent(true);
    }
    setBusy(false);
  };

  return (
    <div className="login">
      <form onSubmit={submit} className="card">
        <h2>כניסה למערכת הגביה</h2>
        <label>אימייל<input type="email" value={email} onChange={e => setEmail(e.target.value)} required dir="ltr" /></label>
        {mode === 'login' && <label>סיסמה<input type="password" value={password} onChange={e => setPassword(e.target.value)} required dir="ltr" /></label>}
        {err && <div className="error">{err}</div>}
        {sent && <div className="ok">נשלח מייל לאיפוס סיסמה.</div>}
        <button className="primary" disabled={busy}>{mode === 'login' ? 'כניסה' : 'שליחת קישור לאיפוס'}</button>
        <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'reset' : 'login')}>
          {mode === 'login' ? 'שכחתי סיסמה' : 'חזרה לכניסה'}
        </button>
        <p className="muted small">משתמשים חדשים נוספים על ידי מנהלת המערכת.</p>
      </form>
    </div>
  );
}
