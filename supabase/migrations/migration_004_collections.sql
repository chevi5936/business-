-- שדרוג 004: הבטחות תשלום, בירורים (מחלוקות), תנועות בנק והתאמות, יומן ייבוא, יומן שינויים רגישים.
-- מריצים אחרי 003, רק אחרי גיבוי ואישור. בטוח להרצה חוזרת. לא מוחק ולא משנה חובות, תשלומים או יתרות.
-- חזרה לאחור: rollback_004_collections.local.sql

do $$ begin
  if to_regprocedure('public.can_see_customer(uuid)') is null or to_regclass('public.activities') is null then
    raise exception 'Preflight failed: run migrations 002 and 003 first';
  end if;
  if not exists (select 1 from pg_catalog.pg_attribute where attrelid = 'public.profiles'::regclass and attname = 'auth_user_id' and not attisdropped) then
    raise exception 'Preflight failed: profiles.auth_user_id is missing (migration 003)';
  end if;
end $$;

-- מי ביצע: רק לפי הפרופיל שמקושר ל-Auth UID, אף פעם לא לפי מה שהדפדפן שולח
create or replace function public.actor_email() returns text
language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is not null and count(*) = 1 then max(p.email) end
  from public.profiles as p where p.auth_user_id = auth.uid();
$$;
revoke all on function public.actor_email() from public, anon, authenticated;

-- 1. סוג תהליך הגבייה של הלקוח (הכללים עצמם בהגדרות)
alter table public.customers add column if not exists track text;

-- 2. יומן ייבוא
create table if not exists public.import_runs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('ledger','debts','payments','balances','customers','bank')),
  file_name text,
  total int not null default 0,
  saved int not null default 0,
  summary text,
  status text not null default 'running' check (status in ('running','done','failed','undone')),
  error text,
  created_by text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.debts add column if not exists import_id uuid references public.import_runs(id) on delete set null;
alter table public.payments add column if not exists import_id uuid references public.import_runs(id) on delete set null;
create index if not exists debts_import_idx on public.debts(import_id) where import_id is not null;
create index if not exists payments_import_idx on public.payments(import_id) where import_id is not null;

-- 3. הבטחות תשלום. "קוימה" / "לא קוימה" אינו שדה: הוא מחושב תמיד מהתשלומים שנקלטו.
create table if not exists public.promises (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  due_date date not null,
  source text not null default 'phone' check (source in ('phone','whatsapp','email','meeting','other')),
  note text,
  taken_by text,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancel_reason text,
  cancelled_by text
);
create index if not exists promises_customer_idx on public.promises(customer_id, created_at desc);

-- 4. בירורים
create table if not exists public.disputes (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  debt_id uuid references public.debts(id) on delete set null,
  debt_ref text,
  reason text not null check (reason in ('no_invoice','amount','goods','credit','paid','other')),
  amount numeric(14,2) check (amount is null or amount > 0),
  description text,
  doc_link text,
  owner text,
  due_date date,
  status text not null default 'open' check (status in ('open','waiting','resolved')),
  resolution text,
  opened_by text,
  opened_at timestamptz not null default now(),
  closed_by text,
  closed_at timestamptz,
  constraint disputes_resolution_check check (status <> 'resolved' or btrim(coalesce(resolution,'')) <> '')
);
create index if not exists disputes_customer_idx on public.disputes(customer_id, status);

-- 5. תנועות בנק (צפייה והתאמה בלבד; אישור התאמה אינו רישום תשלום)
create table if not exists public.bank_tx (
  id uuid primary key default gen_random_uuid(),
  tx_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  description text, ref text, payer_name text, payer_account text,
  fingerprint text not null unique,
  status text not null default 'new' check (status in ('new','ignored')),
  note text,
  import_id uuid references public.import_runs(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.bank_matches (
  id uuid primary key default gen_random_uuid(),
  bank_tx_id uuid not null references public.bank_tx(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  debt_id uuid references public.debts(id) on delete set null,
  amount numeric(14,2) not null check (amount > 0),
  confidence text not null check (confidence in ('high','medium','low','manual')),
  reasons text,
  status text not null default 'approved' check (status in ('approved','cancelled')),
  decided_by text,
  decided_at timestamptz not null default now()
);
create index if not exists bank_matches_tx_idx on public.bank_matches(bank_tx_id);

-- 6. החלטות על הצעות של הסוכנים החכמים
create table if not exists public.agent_log (
  id uuid primary key default gen_random_uuid(),
  agent text not null,
  customer_id uuid references public.customers(id) on delete cascade,
  suggestion text not null,
  reason text,
  decision text not null check (decision in ('accepted','dismissed')),
  decided_by text,
  decided_at timestamptz not null default now()
);

-- 7. יומן שינויים רגישים. נכתב רק על ידי טריגרים, נקרא רק על ידי מנהל, ואי אפשר לשנות אותו.
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text,
  table_name text not null,
  action text not null,
  row_id text,
  old_row jsonb,
  new_row jsonb
);
create index if not exists audit_log_at_idx on public.audit_log(at desc);

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o jsonb; n jsonb;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and o = n then return null; end if;
  insert into public.audit_log(actor, table_name, action, row_id, old_row, new_row)
  values (public.actor_email(), tg_table_name, lower(tg_op), coalesce(n->>'id', o->>'id', n->>'key', o->>'key', n->>'email', o->>'email'), o, n);
  return null;
end $$;

do $$ declare t text; begin
  foreach t in array array['profiles','settings','agents','promises','disputes','bank_matches'] loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
  -- שורות שנכנסו בייבוא מתועדות ביומן הייבוא, ולא אחת אחת
  foreach t in array array['debts','payments'] loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('drop trigger if exists audit_manual on public.%I', t);
    execute format('create trigger audit after update or delete on public.%I for each row execute function public.audit_row()', t);
    execute format('create trigger audit_manual after insert on public.%I for each row when (new.source = ''manual'') execute function public.audit_row()', t);
  end loop;
end $$;
drop trigger if exists audit on public.customers;
drop trigger if exists audit_fields on public.customers;
create trigger audit after delete on public.customers for each row execute function public.audit_row();
create trigger audit_fields after update of agent_id, account_key, name, track on public.customers for each row
  when (new.agent_id is distinct from old.agent_id or new.account_key is distinct from old.account_key or new.name is distinct from old.name or new.track is distinct from old.track)
  execute function public.audit_row();

-- 8. חותמות זמן וזהות בצד השרת, ורישום ביומן הטיפול
alter table public.activities drop constraint if exists activities_kind_check;
alter table public.activities add constraint activities_kind_check
  check (kind in ('call','note','status','follow_up','assign','reminder','promise','dispute'));

create or replace function public.promises_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.taken_by := public.actor_email(); new.created_at := now();
    new.cancelled_at := null; new.cancel_reason := null; new.cancelled_by := null;
  elsif new.cancelled_at is not null and old.cancelled_at is null then
    new.cancelled_at := now(); new.cancelled_by := public.actor_email();
  else
    new.cancelled_at := old.cancelled_at; new.cancel_reason := old.cancel_reason; new.cancelled_by := old.cancelled_by;
  end if;
  return new;
end $$;
create or replace function public.disputes_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- החשבונית חייבת להיות של אותו לקוח
  if new.debt_id is not null and not exists (select 1 from public.debts d where d.id = new.debt_id and d.customer_id = new.customer_id) then
    raise exception 'החשבונית שנבחרה אינה של הלקוח הזה';
  end if;
  if tg_op = 'INSERT' then
    new.opened_by := public.actor_email(); new.opened_at := now();
    if new.owner is null then new.owner := new.opened_by; end if;
  end if;
  if new.status = 'resolved' and (tg_op = 'INSERT' or old.status <> 'resolved') then
    new.closed_at := now(); new.closed_by := public.actor_email();
  elsif new.status <> 'resolved' then
    new.closed_at := null; new.closed_by := null;
  end if;
  return new;
end $$;
create or replace function public.disputes_note() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.activities(customer_id, kind, new_value, body) values (new.customer_id, 'dispute', new.status, new.description);
  elsif new.status is distinct from old.status then
    insert into public.activities(customer_id, kind, old_value, new_value, body) values (new.customer_id, 'dispute', old.status, new.status, new.resolution);
  end if;
  return null;
end $$;
create or replace function public.stamp_actor() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'reminders' then new.created_by := public.actor_email(); new.sent_at := now();
  elsif tg_table_name = 'import_runs' then new.created_by := public.actor_email(); new.started_at := now();
  else new.decided_by := public.actor_email(); new.decided_at := now(); end if;
  return new;
end $$;
-- אי אפשר לשייך לתנועת בנק יותר ממה שנכנס בה
create or replace function public.bank_matches_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare total numeric; cap numeric;
begin
  if new.debt_id is not null and not exists (select 1 from public.debts d where d.id = new.debt_id and d.customer_id = new.customer_id) then
    raise exception 'החשבונית שנבחרה אינה של הלקוח הזה';
  end if;
  select b.amount into cap from public.bank_tx b where b.id = new.bank_tx_id for update;
  select coalesce(sum(m.amount),0) into total from public.bank_matches m where m.bank_tx_id = new.bank_tx_id and m.status = 'approved' and m.id <> new.id;
  if new.status = 'approved' and total + new.amount > cap + 0.001 then
    raise exception 'סכום השיוך גדול מסכום התנועה בבנק';
  end if;
  return new;
end $$;

drop trigger if exists stamp on public.promises;
create trigger stamp before insert or update on public.promises for each row execute function public.promises_stamp();
drop trigger if exists stamp on public.disputes;
create trigger stamp before insert or update on public.disputes for each row execute function public.disputes_stamp();
drop trigger if exists note on public.disputes;
create trigger note after insert or update on public.disputes for each row execute function public.disputes_note();
drop trigger if exists stamp on public.reminders;
create trigger stamp before insert on public.reminders for each row execute function public.stamp_actor();
drop trigger if exists stamp on public.import_runs;
create trigger stamp before insert on public.import_runs for each row execute function public.stamp_actor();
drop trigger if exists stamp on public.agent_log;
create trigger stamp before insert on public.agent_log for each row execute function public.stamp_actor();
drop trigger if exists stamp on public.bank_matches;
create trigger stamp before insert or update on public.bank_matches for each row execute function public.stamp_actor();
drop trigger if exists cap on public.bank_matches;
create trigger cap before insert or update on public.bank_matches for each row execute function public.bank_matches_limit();

-- שיוך לתהליך גבייה: מנהל בלבד, כמו שאר פרטי הלקוח
create or replace function public.customers_guard_track() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() and session_user <> 'postgres' and coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception 'אין הרשאה: רק מנהל יכול לשנות את תהליך הגבייה של הלקוח';
  end if;
  return new;
end $$;
drop trigger if exists customers_guard_track on public.customers;
create trigger customers_guard_track before update of track on public.customers for each row
  when (new.track is distinct from old.track) execute function public.customers_guard_track();

-- 9. הרשאות
do $$ declare t text; begin
  foreach t in array array['promises','disputes','bank_tx','bank_matches','import_runs','agent_log','audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('drop policy if exists p_read on public.%I', t);
    execute format('drop policy if exists p_insert on public.%I', t);
    execute format('drop policy if exists p_update on public.%I', t);
  end loop;
end $$;

-- הבטחה: אפשר לרשום ולבטל. סכום ותאריך לא משתנים, כדי שההיסטוריה תישאר אמינה
create policy p_read on public.promises for select to authenticated using (public.can_see_customer(customer_id));
create policy p_insert on public.promises for insert to authenticated with check (public.can_see_customer(customer_id));
create policy p_update on public.promises for update to authenticated using (public.can_see_customer(customer_id)) with check (public.can_see_customer(customer_id));
grant select, insert on public.promises to authenticated;
grant update (cancelled_at, cancel_reason) on public.promises to authenticated;

create policy p_read on public.disputes for select to authenticated using (public.can_see_customer(customer_id));
create policy p_insert on public.disputes for insert to authenticated with check (public.can_see_customer(customer_id));
create policy p_update on public.disputes for update to authenticated using (public.can_see_customer(customer_id)) with check (public.can_see_customer(customer_id));
grant select, insert on public.disputes to authenticated;
grant update (owner, due_date, status, resolution, description, doc_link) on public.disputes to authenticated;

-- בנק: מנהל ומזכירות בלבד
create policy p_read on public.bank_tx for select to authenticated using (public.is_staff());
create policy p_insert on public.bank_tx for insert to authenticated with check (public.is_staff());
create policy p_update on public.bank_tx for update to authenticated using (public.is_staff()) with check (public.is_staff());
grant select, insert on public.bank_tx to authenticated;
grant update (status, note) on public.bank_tx to authenticated;
create policy p_read on public.bank_matches for select to authenticated using (public.is_staff());
create policy p_insert on public.bank_matches for insert to authenticated with check (public.is_staff());
create policy p_update on public.bank_matches for update to authenticated using (public.is_staff()) with check (public.is_staff());
grant select, insert on public.bank_matches to authenticated;
grant update (status) on public.bank_matches to authenticated;

-- סוכן רואה רק מתי עודכנו הנתונים. ייבוא כספי: מנהל. ייבוא בנק: גם מזכירות
create policy p_read on public.import_runs for select to authenticated using (public.my_role() is not null);
create policy p_insert on public.import_runs for insert to authenticated with check (public.is_admin() or (public.is_staff() and kind = 'bank'));
create policy p_update on public.import_runs for update to authenticated
  using (public.is_admin() or (public.is_staff() and kind = 'bank')) with check (public.is_admin() or (public.is_staff() and kind = 'bank'));
grant select, insert on public.import_runs to authenticated;
grant update (saved, summary, status, error, finished_at) on public.import_runs to authenticated;

create policy p_read on public.agent_log for select to authenticated using (public.is_staff() or public.can_see_customer(customer_id));
create policy p_insert on public.agent_log for insert to authenticated with check (public.is_staff() or public.can_see_customer(customer_id));
grant select, insert on public.agent_log to authenticated;

create policy p_read on public.audit_log for select to authenticated using (public.is_admin());
grant select on public.audit_log to authenticated;

-- תזכורת שנרשמה היא תיעוד: אי אפשר לשנות או למחוק אותה (קודם כל סוכן יכול היה)
drop policy if exists team_all on public.reminders;
drop policy if exists p_write on public.reminders;
drop policy if exists p_insert on public.reminders;
create policy p_insert on public.reminders for insert to authenticated with check (public.can_see_customer(customer_id));
revoke update, delete on public.reminders from authenticated;

revoke all on function public.audit_row(), public.promises_stamp(), public.disputes_stamp(), public.disputes_note(),
  public.stamp_actor(), public.bank_matches_limit(), public.customers_guard_track() from public, anon, authenticated;

do $$ declare t text; begin
  foreach t in array array['promises','disputes','bank_tx','bank_matches','import_runs','agent_log'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; end;
  end loop;
end $$;
