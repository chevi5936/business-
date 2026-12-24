export interface Agent { id: string; name: string; phone?: string | null; email?: string | null }
export interface Customer {
  id: string; account_key?: string | null; name: string; phone?: string | null; email?: string | null;
  agent_id?: string | null; handling_status?: string | null; notes?: string | null; track?: string | null; snooze_until?: string | null; created_at?: string;
  phone2?: string | null; contact_name?: string | null; contact_phone?: string | null; address?: string | null; city?: string | null;
  extra?: Record<string, string> | null; follow_up_date?: string | null; last_contact_at?: string | null;
}
export interface Debt {
  id: string; customer_id: string; doc_date: string; due_date?: string | null; ref?: string | null;
  amount: number; description?: string | null; source?: string | null; import_id?: string | null;
}
export interface Payment {
  id: string; customer_id: string; pay_date: string; amount: number; method?: string | null;
  ref?: string | null; note?: string | null; source?: string | null; import_id?: string | null; created_at?: string;
}
export interface Reminder { id: string; customer_id: string; channel: 'email' | 'whatsapp' | 'call'; level?: number | null; body?: string | null; created_by?: string | null; sent_at: string }
export type Role = 'admin' | 'secretary' | 'agent';
export const ROLE_LABEL: Record<Role, string> = { admin: 'מנהל מערכת', secretary: 'מזכירות גבייה', agent: 'סוכן גבייה' };
export interface Profile { auth_user_id: string | null; email: string; role: Role; agent_id?: string | null }
export interface Activity {
  id: string; customer_id: string; kind: 'call' | 'note' | 'status' | 'follow_up' | 'assign' | 'reminder' | 'promise' | 'dispute';
  body?: string | null; old_value?: string | null; new_value?: string | null; created_by?: string | null; created_at: string;
}
export interface Setting { key: string; value: string }

export type PromiseSource = 'phone' | 'whatsapp' | 'email' | 'meeting' | 'other';
/** הבטחת תשלום. אם קוימה או לא, מחושב תמיד מהתשלומים שנקלטו (lib/promises.ts) ולא נשמר כאן */
export interface PayPromise {
  id: string; customer_id: string; amount: number; due_date: string; source: PromiseSource; note?: string | null;
  taken_by?: string | null; created_at: string; cancelled_at?: string | null; cancel_reason?: string | null; cancelled_by?: string | null;
}
export type DisputeReason = 'no_invoice' | 'amount' | 'goods' | 'credit' | 'paid' | 'other';
export interface Dispute {
  id: string; customer_id: string; debt_id?: string | null; debt_ref?: string | null; reason: DisputeReason; amount?: number | null;
  description?: string | null; doc_link?: string | null; owner?: string | null; due_date?: string | null;
  status: 'open' | 'waiting' | 'resolved'; resolution?: string | null;
  opened_by?: string | null; opened_at: string; closed_by?: string | null; closed_at?: string | null;
}
export interface BankTx {
  id: string; tx_date: string; amount: number; description?: string | null; ref?: string | null; payer_name?: string | null; payer_account?: string | null;
  fingerprint: string; status: 'new' | 'ignored'; note?: string | null; import_id?: string | null;
}
export type Confidence = 'high' | 'medium' | 'low' | 'manual';
export interface BankMatch {
  id: string; bank_tx_id: string; customer_id: string; debt_id?: string | null; amount: number; confidence: Confidence; reasons?: string | null;
  status: 'approved' | 'cancelled'; decided_by?: string | null; decided_at: string;
}
export interface ImportRun {
  id: string; kind: string; file_name?: string | null; total: number; saved: number; summary?: string | null;
  status: 'running' | 'done' | 'failed' | 'undone'; error?: string | null; created_by?: string | null; started_at: string; finished_at?: string | null;
}
export interface AgentDecision {
  id: string; agent: string; customer_id?: string | null; suggestion: string; reason?: string | null;
  decision: 'accepted' | 'dismissed'; decided_by?: string | null; decided_at: string;
}

export interface DB {
  agents: Agent[]; customers: Customer[]; debts: Debt[]; payments: Payment[];
  reminders: Reminder[]; settings: Setting[]; profiles: Profile[]; activities: Activity[];
  promises: PayPromise[]; disputes: Dispute[]; bank_tx: BankTx[]; bank_matches: BankMatch[]; import_runs: ImportRun[]; agent_log: AgentDecision[];
  /** שדרוג 004 עוד לא הורץ במסד: הטבלאות החדשות ריקות, ואי אפשר לכתוב אליהן */
  oldServer?: boolean;
}
export type Table = Exclude<keyof DB, 'oldServer'>;

export const HANDLING_STATUSES = ['טרם טופל', 'הסוכן מדבר עם הלקוח', 'הובטח תשלום', 'שולם', 'אין מענה', 'יש מחלוקת על החוב', 'דורש טיפול נוסף', 'הסדר תשלומים', 'משפטי'];
// סטטוסים מהגרסה הקודמת -> החדשים (גם השרת ממיר אותם בשדרוג 002)
const LEGACY: Record<string, string> = { 'רגיל': 'טרם טופל', 'בטיפול': 'הסוכן מדבר עם הלקוח', 'הבטיח לשלם': 'הובטח תשלום', 'לא עונה': 'אין מענה', 'מחלוקת': 'יש מחלוקת על החוב' };
export const normStatus = (s?: string | null) => (s ? LEGACY[s] ?? s : 'טרם טופל');
export const PAY_METHODS = ['מזומן', "צ'ק", 'העברה בנקאית', 'אשראי', 'ביט/פייבוקס', 'אחר'];
