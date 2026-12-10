import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { DB, Table } from './types';
import { normStatus } from './types';

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const supabase: SupabaseClient | null = URL && KEY ? createClient(URL, KEY) : null;
export const isDemo = !supabase;

const TABLES: Table[] = ['agents', 'customers', 'debts', 'payments', 'reminders', 'settings', 'profiles', 'activities'];
const KEYCOL: Partial<Record<Table, string>> = { settings: 'key', profiles: 'email' };
const empty = (): DB => ({ agents: [], customers: [], debts: [], payments: [], reminders: [], settings: [], profiles: [], activities: [] });
const uid = () => crypto.randomUUID();
const LS = 'gvia-demo-db';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

async function fetchAll(table: Table): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase!.from(table).select('*').range(from, from + 999);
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
    // יומן הטיפול קיים רק אחרי שדרוג 002 במסד; עד אז ממשיכים בלעדיו
    const res = await Promise.all(TABLES.map(t => (t === 'activities' ? fetchAll(t).catch(() => []) : fetchAll(t))));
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
    const { error } = await supabase.from(table).update(patch).eq('id', id);
    if (error) throw error;
  },

  async remove(table: Table, id: string): Promise<void> {
    const col = KEYCOL[table] ?? 'id';
    if (!supabase) {
      const db = await this.load();
      (db as any)[table] = (db as any)[table].filter((x: Row) => x[col] !== id);
      if (table === 'customers') {
        for (const t of ['debts', 'payments', 'reminders'] as Table[]) (db as any)[t] = (db as any)[t].filter((x: Row) => x.customer_id !== id);
      }
      saveLocal(db);
      return;
    }
    const { error } = await supabase.from(table).delete().eq(col, id);
    if (error) throw error;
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

function normalize(r: Row): Row {
  if ('amount' in r) r.amount = Number(r.amount);
  if ('handling_status' in r) r.handling_status = normStatus(r.handling_status);
  return r;
}
function saveLocal(db: DB) {
  localStorage.setItem(LS, JSON.stringify(db));
}
