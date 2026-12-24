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
  auth_user_id uuid references auth.users(id) on delete set null,
  role text not null default 'agent' check (role in ('admin','secretary','agent')),
  agent_id uuid references agents(id) on delete set null
);

-- Existing profiles stay unlinked until an administrator explicitly verifies and links them.
alter table profiles add column if not exists auth_user_id uuid;
do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.profiles'::pg_catalog.regclass
      and c.conname = 'profiles_auth_user_id_fkey'
  ) then
    alter table public.profiles
      add constraint profiles_auth_user_id_fkey
      foreign key (auth_user_id) references auth.users(id) on delete set null;
  end if;
end $$;
create unique index if not exists profiles_auth_user_id_uidx
  on profiles(auth_user_id) where auth_user_id is not null;

-- Refuse case variants before creating the case-insensitive uniqueness guarantee.
do $$
begin
  if exists (
    select 1 from public.profiles
    group by lower(email) having count(*) > 1
  ) then
    raise exception 'Preflight failed: profiles contain case-insensitive duplicate emails';
  end if;
end $$;

-- A same-named but differently defined index must not silently bypass enforcement.
do $$
declare
  v_index_oid oid;
  v_index pg_catalog.pg_index%rowtype;
  v_expression text;
  v_normalized_expression text;
begin
  select c.oid into v_index_oid
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'profiles_email_lower_uidx';

  if found then
    select i.* into v_index
      from pg_catalog.pg_index i
      where i.indexrelid = v_index_oid;
    if not found then
      raise exception 'Preflight failed: profiles_email_lower_uidx exists but is not an index';
    end if;

    if v_index.indrelid <> 'public.profiles'::pg_catalog.regclass
       or v_index.indisunique is not true
       or v_index.indisvalid is not true
       or v_index.indisready is not true
       or v_index.indimmediate is not true
       or v_index.indpred is not null
       or v_index.indnatts <> 1
       or v_index.indkey[0] <> 0
       or v_index.indclass[0] is distinct from (
         select opc.oid
           from pg_catalog.pg_opclass opc
           join pg_catalog.pg_am am on am.oid = opc.opcmethod
           where opc.opcnamespace = 'pg_catalog'::pg_catalog.regnamespace
             and opc.opcname = 'text_ops' and opc.opcintype = 'text'::pg_catalog.regtype
             and opc.opcdefault and am.amname = 'btree'
       )
       or v_index.indcollation[0] is distinct from (
         select a.attcollation
           from pg_catalog.pg_attribute a
           where a.attrelid = 'public.profiles'::pg_catalog.regclass
             and a.attname = 'email' and not a.attisdropped
       )
       or (select c.relam from pg_catalog.pg_class c where c.oid = v_index_oid)
          is distinct from (select am.oid from pg_catalog.pg_am am where am.amname = 'btree')
       or v_index.indexprs is null then
      raise exception 'Preflight failed: profiles_email_lower_uidx exists with unexpected index properties';
    end if;

    v_expression := pg_catalog.pg_get_expr(v_index.indexprs, v_index.indrelid, false);
    v_normalized_expression := lower(
      regexp_replace(v_expression, '[[:space:]()"]|::(character varying|varchar|text)(\[\])?', '', 'g')
    );
    if v_normalized_expression not in ('loweremail', 'pg_catalog.loweremail') then
      raise exception 'Preflight failed: profiles_email_lower_uidx is not the expected lower(email) index';
    end if;
  else
    create unique index profiles_email_lower_uidx
      on public.profiles (pg_catalog.lower(email));
  end if;
end $$;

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
-- Role resolution is by the exact Auth UUID only; unlinked or ambiguous identities fail closed.
create or replace function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is not null and count(*) = 1 and bool_and(p.role in ('admin','secretary','agent'))
      then max(p.role)
    else null
  end
  from public.profiles as p
  where p.auth_user_id = auth.uid();
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() = 'admin', false);
$$;
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() in ('admin','secretary'), false);
$$;
create or replace function public.my_agent_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is not null and count(*) = 1 and bool_and(p.role = 'agent')
      then (array_agg(p.agent_id))[1]
    else null::uuid
  end
  from public.profiles as p
  where p.auth_user_id = auth.uid();
$$;
create or replace function public.can_see_customer(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    public.is_staff()
    or (
      public.my_role() = 'agent'
      and exists (
        select 1 from public.customers as c
        where c.id = cid and c.agent_id is not null and c.agent_id = public.my_agent_id()
      )
    ),
    false
  );
$$;
revoke all on function public.my_role(), public.is_admin(), public.is_staff(),
  public.my_agent_id(), public.can_see_customer(uuid) from public, anon;
grant execute on function public.my_role(), public.is_admin(), public.is_staff(),
  public.my_agent_id(), public.can_see_customer(uuid) to authenticated;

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

-- A schema refresh must not leave the role-specific customer policies from migration 002
-- permissively OR-ed with the base policies below.
drop policy if exists p_insert on customers;
drop policy if exists p_update on customers;
drop policy if exists p_delete on customers;

-- Payments are readable by the assigned team, but writes remain admin-only.
drop policy if exists team_all on payments;
drop policy if exists p_read on payments;
drop policy if exists p_write on payments;
drop policy if exists p_insert on payments;
drop policy if exists p_update on payments;
drop policy if exists p_delete on payments;

-- סוכנים והגדרות זמינים רק לזהות מקושרת; רק מנהלת עורכת.
create policy p_read on agents for select to authenticated using (public.my_role() is not null);
create policy p_write on agents for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy p_read on settings for select to authenticated using (public.my_role() is not null);
create policy p_write on settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy p_read on profiles for select to authenticated
  using (public.is_admin() or (public.my_role() is not null and auth_user_id = auth.uid()));
create policy p_write on profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- לקוחות: מנהלת הכל, סוכן רק את שלו (סוכן יכול לעדכן אבל לא להעביר לקוח לסוכן אחר)
create policy p_read on customers for select to authenticated
  using (public.is_admin() or (public.my_role() = 'agent' and agent_id = public.my_agent_id()));
create policy p_write on customers for all to authenticated
  using (public.is_admin() or (public.my_role() = 'agent' and agent_id = public.my_agent_id()))
  with check (public.is_admin() or (public.my_role() = 'agent' and agent_id = public.my_agent_id()));

-- חובות, תשלומים ותזכורות: לפי הלקוח
create policy p_read on debts for select to authenticated using (public.can_see_customer(customer_id));
create policy p_write on debts for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy p_read on payments for select to authenticated using (public.can_see_customer(customer_id));
create policy p_insert on payments for insert to authenticated with check (public.is_admin());
create policy p_update on payments for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy p_delete on payments for delete to authenticated using (public.is_admin());
create policy p_read on reminders for select to authenticated using (public.can_see_customer(customer_id));
create policy p_write on reminders for all to authenticated using (public.can_see_customer(customer_id)) with check (public.can_see_customer(customer_id));

-- גישה לטבלאות למשתמשים מחוברים בלבד (ההגבלה בפועל היא לפי ההרשאות למעלה)
grant usage on schema public to authenticated;
revoke all on table agents, customers, debts, payments, reminders, settings, profiles
  from public, anon, authenticated;
grant select, insert, update, delete on table
  agents, customers, debts, payments, reminders, settings, profiles to authenticated;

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
