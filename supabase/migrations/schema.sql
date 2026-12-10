-- מערכת גביה - מבנה מסד הנתונים (Supabase / PostgreSQL)
-- להריץ פעם אחת ב-Supabase: SQL Editor -> New query -> להדביק -> Run

create extension if not exists "pgcrypto";

create table if not exists agents (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  email text,
  created_at timestamptz default now()
);

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  account_key text unique,              -- מפתח חשבון בחשבשבת
  name text not null,
  phone text,
  email text,
  agent_id uuid references agents(id) on delete set null,
  handling_status text default 'רגיל',  -- סטטוס טיפול ידני
  notes text,
  snooze_until date,                    -- הסוכן החכם לא יציע תזכורת עד התאריך הזה
  created_at timestamptz default now()
);

create table if not exists debts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete cascade,
  doc_date date not null,               -- תאריך חשבונית / חוב
  due_date date,                        -- תאריך פירעון
  ref text,                             -- אסמכתא
  amount numeric(14,2) not null,
  description text,
  source text default 'manual',         -- manual / import
  created_at timestamptz default now()
);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete cascade,
  pay_date date not null,
  amount numeric(14,2) not null,
  method text,                          -- מזומן / צ'ק / העברה / אשראי
  ref text,
  note text,
  source text default 'manual',
  created_at timestamptz default now()
);

create table if not exists reminders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete cascade,
  channel text not null,                -- email / whatsapp / call
  level int default 1,                  -- 1 עדין, 2 תקיף, 3 שיחה
  body text,
  created_by text,
  sent_at timestamptz default now()
);

-- משתמשי המערכת: מנהלת (רואה הכל) או סוכן (רואה רק את הלקוחות שלו)
create table if not exists profiles (
  email text primary key,
  role text not null default 'agent' check (role in ('admin','agent')),
  agent_id uuid references agents(id) on delete set null
);

create table if not exists settings (
  key text primary key,
  value text
);

-- עדכון ממבנה קודם (בטוח להרצה חוזרת)
alter table customers add column if not exists snooze_until date;
alter table reminders add column if not exists level int default 1;
alter table reminders add column if not exists created_by text;

create index if not exists debts_customer_idx on debts(customer_id);
create index if not exists payments_customer_idx on payments(customer_id);

-- הרשאות
-- כל עוד אין אף משתמש בטבלת profiles, כל מי שמחובר הוא מנהלת (כדי שאפשר יהיה להתחיל)
create or replace function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from profiles)
      or exists (select 1 from profiles where lower(email) = lower(auth.jwt()->>'email') and role = 'admin');
$$;
create or replace function my_agent_id() returns uuid language sql stable security definer set search_path = public as $$
  select agent_id from profiles where lower(email) = lower(auth.jwt()->>'email');
$$;
create or replace function can_see_customer(cid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select is_admin() or exists (select 1 from customers c where c.id = cid and c.agent_id = my_agent_id());
$$;

do $$
declare t text;
begin
  foreach t in array array['agents','customers','debts','payments','reminders','settings','profiles'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists team_all on %I', t);
    execute format('drop policy if exists p_read on %I', t);
    execute format('drop policy if exists p_write on %I', t);
  end loop;
end $$;

-- סוכנים, הגדרות ומשתמשים: כולם קוראים, רק מנהלת עורכת
create policy p_read on agents for select to authenticated using (true);
create policy p_write on agents for all to authenticated using (is_admin()) with check (is_admin());
create policy p_read on settings for select to authenticated using (true);
create policy p_write on settings for all to authenticated using (is_admin()) with check (is_admin());
create policy p_read on profiles for select to authenticated using (is_admin() or lower(email) = lower(auth.jwt()->>'email'));
create policy p_write on profiles for all to authenticated using (is_admin()) with check (is_admin());

-- לקוחות: מנהלת הכל, סוכן רק את שלו (סוכן יכול לעדכן אבל לא להעביר לקוח לסוכן אחר)
create policy p_read on customers for select to authenticated using (is_admin() or agent_id = my_agent_id());
create policy p_write on customers for all to authenticated
  using (is_admin() or agent_id = my_agent_id())
  with check (is_admin() or agent_id = my_agent_id());

-- חובות, תשלומים ותזכורות: לפי הלקוח
create policy p_read on debts for select to authenticated using (can_see_customer(customer_id));
create policy p_write on debts for all to authenticated using (is_admin()) with check (is_admin());
create policy p_read on payments for select to authenticated using (can_see_customer(customer_id));
create policy p_write on payments for all to authenticated using (can_see_customer(customer_id)) with check (can_see_customer(customer_id));
create policy p_read on reminders for select to authenticated using (can_see_customer(customer_id));
create policy p_write on reminders for all to authenticated using (can_see_customer(customer_id)) with check (can_see_customer(customer_id));

-- גישה לטבלאות למשתמשים מחוברים בלבד (ההגבלה בפועל היא לפי ההרשאות למעלה)
grant usage on schema public to authenticated;
grant select, insert, update, delete on agents, customers, debts, payments, reminders, settings, profiles to authenticated;
grant execute on function is_admin(), my_agent_id(), can_see_customer(uuid) to authenticated;
revoke all on agents, customers, debts, payments, reminders, settings, profiles from anon;

-- סנכרון בזמן אמת בין מכשירים
do $$
declare t text;
begin
  foreach t in array array['agents','customers','debts','payments','reminders','settings','profiles'] loop
    begin
      execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
