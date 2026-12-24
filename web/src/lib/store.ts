import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { DB, Payment, Reminder, Table } from './types';
import { normStatus } from './types';

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const supabase: SupabaseClient | null = URL && KEY ? createClient(URL, KEY) : null;
export const isDemo = !supabase;
// הקישור מהמייל (איפוס סיסמה / הזמנה) מגיע בכתובת. נשמר כאן לפני שמישהו משנה אותה.
export const authLink = new URLSearchParams(typeof location === 'undefined' ? '' : location.hash.slice(1));

const TABLES: Table[] = ['agents', 'customers', 'debts', 'payments', 'reminders', 'settings', 'profiles', 'activities',
  'promises', 'disputes', 'bank_tx', 'bank_matches', 'import_runs', 'agent_log'];
// טבלאות שנוספו בשדרוגים 002 ו-004. עד שהם מורצים במסד, ממשיכים בלעדיהן
const ADDED = new Set<Table>(['activities', 'promises', 'disputes', 'bank_tx', 'bank_matches', 'import_runs', 'agent_log']);
const KEYCOL: Partial<Record<Table, string>> = { settings: 'key', profiles: 'email' };
const empty = (): DB => ({ agents: [], customers: [], debts: [], payments: [], reminders: [], settings: [], profiles: [], activities: [],
  promises: [], disputes: [], bank_tx: [], bank_matches: [], import_runs: [], agent_log: [] });
const uid = () => crypto.randomUUID();
const LS = 'gvia-demo-db';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

// בלי סדר קבוע המסד רשאי להחזיר שורות בסדר אחר בכל עמוד: חלק יופיעו פעמיים וחלק יחסרו, והיתרות ייצאו שגויות
async function fetchAll(table: Table): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase!.from(table).select('*').order(KEYCOL[table] ?? 'id').range(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export const store = {
  async load(): Promise<DB> {
    if (!supabase) {
      try {
        const db: DB = { ...empty(), ...JSON.parse(localStorage.getItem(LS) || '{}') };
        db.customers.forEach(c => (c.handling_status = normStatus(c.handling_status)));
        return db;
      } catch { return empty(); }
    }
    const db = empty();
    // רק טבלה שעוד לא קיימת במסד נחשבת ריקה. כל תקלה אחרת מדווחת, ולא מוצגת כאילו אין נתונים
    const missing = (t: Table) => (e: { code?: string }) => {
      if (e.code !== '42P01' && e.code !== 'PGRST205') throw e;
      if (t === 'promises') db.oldServer = true;
      return [];
    };
    const res = await Promise.all(TABLES.map(t => (ADDED.has(t) ? fetchAll(t).catch(missing(t)) : fetchAll(t))));
    TABLES.forEach((t, i) => ((db as any)[t] = res[i].map(normalize)));
    return db;
  },

  async insert(table: Table, rows: Row[]): Promise<Row[]> {
    const withIds = rows.map(r => (KEYCOL[table] ? r : { id: r.id ?? uid(), ...r }));
    if (!supabase) {
      const db = await this.load();
      (db as any)[table].push(...withIds);
      saveLocal(db);
      return withIds;
    }
    const out: Row[] = [];
    for (let i = 0; i < withIds.length; i += 500) {
      const { data, error } = await supabase.from(table).insert(withIds.slice(i, i + 500)).select();
      if (error) throw error;
      out.push(...(data ?? []));
    }
    return out;
  },

  async upsert(table: Table, rows: Row[], onConflict: string): Promise<void> {
    if (!supabase) {
      const db = await this.load();
      const list: Row[] = (db as any)[table];
      for (const r of rows) {
        const i = list.findIndex(x => x[onConflict] === r[onConflict]);
        if (i >= 0) list[i] = { ...list[i], ...r };
        else list.push(KEYCOL[table] ? r : { id: uid(), ...r });
      }
      saveLocal(db);
      return;
    }
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase.from(table).upsert(rows.slice(i, i + 500), { onConflict });
      if (error) throw error;
    }
  },

  async update(table: Table, id: string, patch: Row): Promise<void> {
    if (!supabase) {
      const db = await this.load();
      const list: Row[] = (db as any)[table];
      const i = list.findIndex(x => x.id === id);
      if (i >= 0) list[i] = { ...list[i], ...patch };
      saveLocal(db);
      return;
    }
    const { data, error } = await supabase.from(table).update(patch).eq('id', id).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error(NOTHING);
  },

  async remove(table: Table, id: string): Promise<void> {
    const col = KEYCOL[table] ?? 'id';
    if (!supabase) {
      const db = await this.load();
      (db as any)[table] = (db as any)[table].filter((x: Row) => x[col] !== id);
      if (table === 'customers') {
        for (const t of ['debts', 'payments', 'reminders', 'activities', 'promises', 'disputes', 'bank_matches', 'agent_log'] as Table[]) (db as any)[t] = (db as any)[t].filter((x: Row) => x.customer_id !== id);
      }
      if (table === 'agents') db.customers.forEach(c => { if (c.agent_id === id) c.agent_id = null; });
      saveLocal(db);
      return;
    }
    const { data, error } = await supabase.from(table).delete().eq(col, id).select(col);
    if (error) throw error;
    if (!data?.length) throw new Error(NOTHING);
  },

  /** תשלומים ותזכורות של לקוח אחד, ישר מהמסד: בדיקה ברגע השליחה, ולא לפי מה שנטען קודם */
  async latest(customerId: string): Promise<{ payments: Payment[]; reminders: Reminder[] }> {
    if (!supabase) {
      const db = await this.load();
      return { payments: db.payments.filter(x => x.customer_id === customerId), reminders: db.reminders.filter(x => x.customer_id === customerId) };
    }
    const [p, r] = await Promise.all((['payments', 'reminders'] as const).map(t => supabase!.from(t).select('*').eq('customer_id', customerId)));
    if (p.error || r.error) throw p.error ?? r.error;
    return { payments: (p.data ?? []).map(normalize) as Payment[], reminders: (r.data ?? []) as Reminder[] };
  },

  /** ביטול ייבוא: מוחק רק את החובות והתשלומים שנכנסו באותו ייבוא */
  async undoImport(runId: string): Promise<void> {
    if (!supabase) {
      const db = await this.load();
      db.debts = db.debts.filter(x => x.import_id !== runId); db.payments = db.payments.filter(x => x.import_id !== runId);
      saveLocal(db);
    } else for (const t of ['payments', 'debts'] as const) {
      const { error } = await supabase.from(t).delete().eq('import_id', runId);
      if (error) throw error;
    }
    await this.update('import_runs', runId, { status: 'undone', finished_at: new Date().toISOString() });
  },

  /** יומן השינויים הרגישים (מנהל בלבד, קיים רק בשרת) */
  async audit(limit = 200): Promise<Row[]> {
    if (!supabase) return [];
    const { data, error } = await supabase.from('audit_log').select('*').order('at', { ascending: false }).limit(limit);
    if (error) throw error;
    return data ?? [];
  },

  subscribe(onChange: () => void): () => void {
    if (!supabase) {
      const h = (e: StorageEvent) => e.key === LS && onChange();
      window.addEventListener('storage', h);
      return () => window.removeEventListener('storage', h);
    }
    let t: number | undefined;
    const ch = supabase.channel('all-changes');
    for (const table of TABLES) {
      ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        clearTimeout(t);
        t = window.setTimeout(onChange, 2000);
      });
    }
    ch.subscribe();
    return () => { supabase.removeChannel(ch); };
  },
};

// המסד לא מחזיר שגיאה כשהרשאה חוסמת עדכון, הוא פשוט לא משנה כלום
const NOTHING = 'שום דבר לא השתנה. ייתכן שאין הרשאה, או שהרשומה כבר נמחקה.';

function normalize(r: Row): Row {
  if ('amount' in r && r.amount != null) r.amount = Number(r.amount);
  if ('handling_status' in r) r.handling_status = normStatus(r.handling_status);
  return r;
}
function saveLocal(db: DB) {
  localStorage.setItem(LS, JSON.stringify(db));
}
