import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isDemo, store } from './store';
import { resolveProfileRole } from './auth';
import type { DB, Role } from './types';
import { ROLE_LABEL } from './types';
import { summarize } from './calc';
import { readRules, rulesFor } from './collector';
import { signalsOf, type Signal } from './insights';
import { pendingBank } from './bank';
import { seedDemo } from './demo';
import { coalesce } from './coalesce';
import { explain } from './errors';

export interface Me { email: string; role: Role | null; isAdmin: boolean; isStaff: boolean; agentId: string | null; agentName: string; label: string }

export function useDb(enabled: boolean, email: string, authUserId: string | null, viewAs: string) {
  // הנתונים שמורים יחד עם המשתמש שטען אותם: בהחלפת משתמש לא מציגים אפילו לרגע נתונים של הקודם
  const [loaded, setLoaded] = useState<{ user: string | null; db: DB; at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const user = useRef(authUserId);
  const at = useRef(0);
  useEffect(() => { user.current = authUserId; at.current = 0; }, [authUserId]);
  const db = loaded && loaded.user === authUserId ? loaded.db : null;

  // טעינה שנכשלת לא מוחקת את מה שכבר מוצג: רק נדלקת הודעה, והעבודה ממשיכה
  const load = useCallback(async () => {
    const who = user.current;
    try {
      // גרסת הדגמה: בפתיחה הראשונה נטענים נתוני דוגמה אוטומטית
      if (isDemo && import.meta.env.VITE_AUTOSEED && !localStorage.getItem('gvia-demo-db')) await seedDemo();
      const fresh = await store.load();
      if (who !== user.current) return;
      at.current = Date.now();
      setLoaded({ user: who, db: fresh, at: at.current }); setError(null);
    } catch (e) { if (who === user.current) setError(explain(e)); }
  }, []);
  // oxlint-disable-next-line react/refs -- ה-ref נקרא רק בזמן הטעינה עצמה, לא בזמן הציור
  const reload = useMemo(() => coalesce(load), [load]);

  useEffect(() => {
    if (!enabled) return;
    void Promise.resolve().then(reload);
    const unsub = store.subscribe(reload);
    // שינויים מגיעים לבד בזמן אמת. בחזרה לחלון מרעננים רק אם עברה דקה, ולא בכל מעבר בין חלונות
    const onFocus = () => { if (Date.now() - at.current > 60_000) void reload(); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', reload);
    return () => { unsub(); window.removeEventListener('focus', onFocus); window.removeEventListener('online', reload); };
  }, [enabled, authUserId, reload]);

  const me: Me = useMemo(() => {
    const mk = (role: Role | null, agentId: string | null): Me => {
      const a = db?.agents.find(x => x.id === agentId);
      return { email, role, isAdmin: role === 'admin', isStaff: role === 'admin' || role === 'secretary',
        agentId: role === 'agent' ? a?.id ?? null : null, agentName: a?.name ?? '',
        label: role === 'agent' ? a?.name ?? 'סוכן' : role ? ROLE_LABEL[role] : '' };
    };
    if (!db) return mk(null, null);
    // הדגמה: "צפייה כ..." - '' מנהל, 'secretary' מזכירות, אחרת מזהה סוכן
    if (isDemo) return viewAs === 'secretary' ? mk('secretary', null) : viewAs ? mk('agent', viewAs) : mk('admin', null);
    const profileRole = resolveProfileRole(db.profiles, authUserId);
    return mk(profileRole.role, profileRole.agentId);
  }, [db, email, authUserId, viewAs]);

  // במצב הדגמה מסננים כאן; בשרת האמיתי הסינון נעשה במסד הנתונים עצמו (RLS)
  const visible: DB | null = useMemo(() => {
    if (!db || me.isStaff || !isDemo) return db;
    const ids = new Set(db.customers.filter(c => c.agent_id === me.agentId).map(c => c.id));
    return {
      ...db,
      customers: db.customers.filter(c => ids.has(c.id)),
      debts: db.debts.filter(x => ids.has(x.customer_id)),
      payments: db.payments.filter(x => ids.has(x.customer_id)),
      reminders: db.reminders.filter(x => ids.has(x.customer_id)),
      activities: db.activities.filter(x => ids.has(x.customer_id)),
      promises: db.promises.filter(x => ids.has(x.customer_id)),
      disputes: db.disputes.filter(x => ids.has(x.customer_id)),
      agent_log: db.agent_log.filter(x => x.customer_id && ids.has(x.customer_id)),
      bank_tx: [], bank_matches: [],
    };
  }, [db, me]);

  const summaries = useMemo(() => (visible ? summarize(visible) : []), [visible]);
  const setting = useCallback((k: string, def = '') => db?.settings.find(s => s.key === k)?.value ?? def, [db]);
  const rules = useMemo(() => readRules(setting), [setting]);
  const signals = useMemo(() => new Map<string, Signal[]>(summaries.map(s => [s.customer.id, signalsOf(s, rulesFor(s.customer, rules).terms, rules.promiseDays, rules.bigAmount, rules.untouchedDays)])), [summaries, rules]);
  const pending = useMemo(() => (visible ? pendingBank(visible) : new Map<string, number>()), [visible]);
  return { db: visible, loadedAt: loaded?.at ?? 0, summaries, reload, error, setting, me, signals, pending, rules };
}

export type Ctx = ReturnType<typeof useDb> & { db: DB; toast: (m: string, bad?: boolean) => void };
