import { useState } from 'react';
import { supabase } from '../lib/store';
import { explain } from '../lib/errors';

/** המסך שנפתח מהקישור במייל (שכחתי סיסמה או הזמנה): בחירת סיסמה חדשה */
export default function NewPassword({ email, onDone }: { email: string; onDone: () => void }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (a.length < 8) { setErr('הסיסמה צריכה להיות באורך 8 תווים לפחות.'); return; }
    if (a !== b) { setErr('שתי הסיסמאות אינן זהות.'); return; }
    setBusy(true); setErr('');
    try {
      const { error } = await supabase!.auth.updateUser({ password: a });
      if (error) throw error;
      onDone();
    } catch (x) {
      const code = (x as { code?: string }).code;
      setErr(code === 'same_password' ? 'זו הסיסמה הקודמת. צריך לבחור סיסמה אחרת.' : code === 'weak_password' ? 'הסיסמה חלשה מדי. כדאי לשלב אותיות ומספרים.' : `הסיסמה לא נשמרה: ${explain(x)}`);
    }
    setBusy(false);
  };
  return (
    <div className="login">
      <div className="login-side"><h1>ניהול גבייה</h1><p>בחירת סיסמה חדשה, ומיד אחר כך נכנסים למערכת.</p></div>
      <div className="login-form">
        <form onSubmit={submit} className="card">
          <h2>סיסמה חדשה</h2>
          <input type="hidden" name="username" autoComplete="username" value={email} />
          <p className="muted" dir="ltr">{email}</p>
          <label>סיסמה חדשה<input type="password" autoComplete="new-password" value={a} onChange={e => setA(e.target.value)} required dir="ltr" /></label>
          <label>אותה סיסמה שוב<input type="password" autoComplete="new-password" value={b} onChange={e => setB(e.target.value)} required dir="ltr" /></label>
          {err && <div className="error" role="alert">{err}</div>}
          <button className="primary" disabled={busy}>שמירת הסיסמה וכניסה</button>
        </form>
      </div>
    </div>
  );
}
