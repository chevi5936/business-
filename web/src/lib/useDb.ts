import { useCallback, useEffect, useMemo, useState } from 'react';
import { isDemo, store } from './store';
import type { DB, Role } from './types';
import { ROLE_LABEL } from './types';
import { summarize } from './calc';
import { readRules } from './collector';
import { riskOf, type Risk } from './insights';
import { seedDemo } from './demo';

export interface Me { email: string; role: Role | null; isAdmin: boolean; isStaff: boolean; agentId: string | null; agentName: string; label: string }

export function useDb(enabled: boolean, email: string, viewAs: string) {
  const [db, setDb] = useState<DB | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      // גרסת הדגמה: בפתיחה הראשונה נטענים נתוני דוגמה אוטומטית
      if (isDemo && import.meta.env.VITE_AUTOSEED && !localStorage.getItem('gvia-demo-db')) await seedDemo();
      setDb(await store.load()); setError(null);
    } catch (e) { setError(String((e as Error).message ?? e)); }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    reload();
    const unsub = store.subscribe(reload);
    const onFocus = () => reload();
    window.addEventListener('focus', onFocus);
    return () => { unsub(); window.removeEventListener('focus', onFocus); };
  }, [enabled, reload]);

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
    // אותו כלל כמו בשרת: כל עוד אין משתמשים מוגדרים, המחובר הוא מנהל
    if (!db.profiles.length) return mk('admin', null);
    const p = db.profiles.find(x => x.email.toLowerCase() === email.toLowerCase());
    return mk(p?.role ?? null, p?.agent_id ?? null);
  }, [db, email, viewAs]);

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
    };
  }, [db, me]);

  const summaries = useMemo(() => (visible ? summarize(visible) : []), [visible]);
  const setting = useCallback((k: string, def = '') => db?.settings.find(s => s.key === k)?.value ?? def, [db]);
  const rules = useMemo(() => readRules(setting), [setting]);
  const risks = useMemo(() => new Map<string, Risk>(summaries.map(s => [s.customer.id, riskOf(s, visible!, rules.defaultTerms, rules.promiseDays)])), [summaries, visible, rules]);
  return { db: visible, summaries, reload, error, setting, me, risks, rules };
}

export type Ctx = ReturnType<typeof useDb> & { db: DB; toast: (m: string) => void };
