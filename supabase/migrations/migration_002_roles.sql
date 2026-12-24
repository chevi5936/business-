-- שדרוג 002: שלושה תפקידים (מנהל / מזכירות / סוכן), יומן טיפול, פרטי קשר, תאריך חזרה וסטטוסים חדשים.
-- מריצים אחרי schema.sql. בטוח להרצה חוזרת. לא מוחק נתונים.

alter table profiles add column if not exists auth_user_id uuid;

-- Refuse ambiguous identities and invalid roles instead of guessing or remapping profiles.
do $$
begin
  if exists (
    select 1 from public.profiles
    where email is null or btrim(email) = ''
       or role is null or role not in ('admin','secretary','agent')
    group by email, role
  ) then
    raise exception 'Preflight failed: profiles contain a blank email or invalid role';
  end if;
  if exists (
    select 1 from public.profiles
    group by lower(email) having count(*) > 1
  ) then
    raise exception 'Preflight failed: profiles contain case-insensitive duplicate emails';
  end if;
  if exists (
    select 1 from public.profiles
    where auth_user_id is not null
    group by auth_user_id having count(*) > 1
  ) then
    raise exception 'Preflight failed: profiles contain duplicate auth_user_id values';
  end if;
  if exists (
    select 1 from public.profiles p
    left join auth.users u on u.id = p.auth_user_id
    where p.auth_user_id is not null and u.id is null
  ) then
    raise exception 'Preflight failed: profiles contain auth_user_id values absent from auth.users';
  end if;
end $$;

-- 1. תפקידים
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('admin','secretary','agent'));

-- Existing profiles are intentionally left unlinked. Never infer links from email.
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint c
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

-- 2. פרטי לקוח נוספים ותאריך חזרה
alter table customers add column if not exists phone2 text;
alter table customers add column if not exists contact_name text;
alter table customers add column if not exists contact_phone text;
alter table customers add column if not exists address text;
alter table customers add column if not exists city text;
alter table customers add column if not exists extra jsonb;            -- פרטי התקשרות נוספים מחשבשבת (פקס, טלפון 3...)
alter table customers add column if not exists follow_up_date date;   -- תאריך לחזור ללקוח
alter table customers add column if not exists last_contact_at timestamptz;

-- 3. סטטוסים חדשים (המרה מהישנים; "משפטי" ו"הסדר תשלומים" נשארים כמו שהם)
update customers set handling_status = case handling_status
  when 'רגיל' then 'טרם טופל'
  when 'בטיפול' then 'הסוכן מדבר עם הלקוח'
  when 'הבטיח לשלם' then 'הובטח תשלום'
  when 'לא עונה' then 'אין מענה'
  when 'מחלוקת' then 'יש מחלוקת על החוב'
  else handling_status end
where handling_status in ('רגיל','בטיפול','הבטיח לשלם','לא עונה','מחלוקת');
update customers set handling_status = 'טרם טופל' where handling_status is null;
alter table customers alter column handling_status set default 'טרם טופל';

-- 4. פונקציות הרשאה
-- The Auth UUID must match exactly one profile. No email matching or empty-table fallback.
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

-- 5. יומן טיפול: כל שיחה, הערה, שינוי סטטוס, תאריך חזרה והעברה בין סוכנים. אי אפשר לערוך או למחוק.
create table if not exists activities (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete cascade,
  kind text not null check (kind in ('call','note','status','follow_up','assign','reminder')),
  body text,
  old_value text,
  new_value text,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists activities_customer_idx on activities(customer_id, created_at desc);

-- מי ומתי נקבעים בשרת, לא בדפדפן
-- SECURITY DEFINER execution uses the function owner's privileges. Install/migrate as the
-- trusted owner of these tables (as in Supabase's postgres migration context); triggers,
-- not the authenticated INSERT policy, are the only path for system-generated activity kinds.
create or replace function public.activities_stamp()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  trusted_email text;
begin
  -- Attribution comes only from the uniquely linked profile for this Auth UUID.
  -- Missing or ambiguous mappings produce NULL; caller/JWT email is never trusted here.
  if auth.uid() is null then
    trusted_email := null;
  else
    select case when count(*) = 1 then max(p.email) else null end
      into trusted_email
      from public.profiles as p
      where p.auth_user_id = auth.uid();
  end if;
  new.created_by := trusted_email;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists activities_stamp on activities;
create trigger activities_stamp before insert on activities for each row execute function activities_stamp();

-- שיחה מעדכנת את "שיחה אחרונה" בכרטיס
create or replace function public.activities_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'call' then
    update public.customers set last_contact_at = new.created_at where id = new.customer_id;
  end if;
  return null;
end $$;
drop trigger if exists activities_touch on activities;
create trigger activities_touch after insert on activities for each row execute function activities_touch();

-- 6. הגנה על שדות: מזכירות וסוכן מעדכנים רק שדות טיפול. שיוך ופרטי לקוח - מנהל בלבד.
create or replace function public.customers_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() and session_user <> 'postgres' and coalesce(auth.jwt()->>'role','') <> 'service_role' and (
       new.agent_id is distinct from old.agent_id or new.name is distinct from old.name
    or new.account_key is distinct from old.account_key or new.phone is distinct from old.phone
    or new.phone2 is distinct from old.phone2 or new.email is distinct from old.email
    or new.contact_name is distinct from old.contact_name or new.contact_phone is distinct from old.contact_phone
    or new.address is distinct from old.address or new.city is distinct from old.city
    or new.extra is distinct from old.extra or new.created_at is distinct from old.created_at) then
    raise exception 'אין הרשאה: רק מנהל יכול לשנות שיוך לסוכן או פרטי לקוח';
  end if;
  return new;
end $$;
drop trigger if exists customers_guard on customers;
create trigger customers_guard before update on customers for each row execute function customers_guard();

-- כל שינוי סטטוס, תאריך חזרה או שיוך נרשם ביומן אוטומטית (גם אם מישהו עוקף את המסך)
create or replace function public.customers_log()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.handling_status is distinct from old.handling_status then
    insert into public.activities(customer_id, kind, old_value, new_value) values (new.id, 'status', old.handling_status, new.handling_status);
  end if;
  if new.follow_up_date is distinct from old.follow_up_date then
    insert into public.activities(customer_id, kind, old_value, new_value) values (new.id, 'follow_up', old.follow_up_date::text, new.follow_up_date::text);
  end if;
  if new.agent_id is distinct from old.agent_id then
    insert into public.activities(customer_id, kind, old_value, new_value) values (new.id, 'assign',
      (select a.name from public.agents as a where a.id = old.agent_id),
      (select a.name from public.agents as a where a.id = new.agent_id));
  end if;
  return null;
end $$;
drop trigger if exists customers_log on customers;
create trigger customers_log after update on customers for each row execute function customers_log();

-- 7. מדיניות גישה
drop policy if exists p_read on agents;
drop policy if exists p_write on agents;
create policy p_read on agents for select to authenticated using (public.my_role() is not null);
create policy p_write on agents for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists p_read on settings;
drop policy if exists p_write on settings;
create policy p_read on settings for select to authenticated using (public.my_role() is not null);
create policy p_write on settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists p_read on profiles;
drop policy if exists p_write on profiles;
create policy p_read on profiles for select to authenticated
  using (public.is_admin() or (public.my_role() is not null and auth_user_id = auth.uid()));
create policy p_write on profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists p_read on customers;
drop policy if exists p_write on customers;
drop policy if exists p_insert on customers;
drop policy if exists p_update on customers;
drop policy if exists p_delete on customers;
create policy p_read on customers for select to authenticated
  using (public.is_staff() or (public.my_role() = 'agent' and agent_id is not null and agent_id = public.my_agent_id()));
create policy p_insert on customers for insert to authenticated with check (public.is_admin());
create policy p_update on customers for update to authenticated
  using (public.is_staff() or (public.my_role() = 'agent' and agent_id is not null and agent_id = public.my_agent_id()))
  with check (public.is_staff() or (public.my_role() = 'agent' and agent_id is not null and agent_id = public.my_agent_id()));
create policy p_delete on customers for delete to authenticated using (public.is_admin());

-- Payments are team-readable, but all write operations are admin-only.
-- Remove known permissive policies first so PostgreSQL cannot OR them with these policies.
drop policy if exists team_all on public.payments;
drop policy if exists p_read on public.payments;
drop policy if exists p_write on public.payments;
drop policy if exists p_insert on public.payments;
drop policy if exists p_update on public.payments;
drop policy if exists p_delete on public.payments;
create policy p_read on public.payments for select to authenticated
  using (public.can_see_customer(customer_id));
create policy p_insert on public.payments for insert to authenticated
  with check (public.is_admin());
create policy p_update on public.payments for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy p_delete on public.payments for delete to authenticated
  using (public.is_admin());

alter table activities enable row level security;
drop policy if exists p_read on activities;
drop policy if exists p_insert on activities;
create policy p_read on activities for select to authenticated using (public.can_see_customer(customer_id));
-- מהמסך אפשר להוסיף רק שיחה, הערה או תזכורת. אין מדיניות עדכון ומחיקה = אי אפשר לשנות את היומן.
create policy p_insert on activities for insert to authenticated
  with check (public.can_see_customer(customer_id) and kind in ('call','note','reminder'));

-- Rebuild application-role table ACLs explicitly; RLS does not filter TRUNCATE/TRIGGER.
-- Do not revoke or add any service_role grants here.
revoke all on table public.agents, public.customers, public.debts, public.payments,
  public.reminders, public.settings, public.profiles, public.activities
  from public, anon, authenticated;
grant select, insert, update, delete on table
  public.agents, public.customers, public.debts, public.payments,
  public.reminders, public.settings, public.profiles to authenticated;
grant select, insert on table public.activities to authenticated;
revoke all on function public.activities_stamp(), public.activities_touch(),
  public.customers_log(), public.customers_guard() from public, anon, authenticated;
grant execute on function public.my_role(), public.is_admin(), public.is_staff(),
  public.my_agent_id(), public.can_see_customer(uuid) to authenticated;

do $$ begin
  begin execute 'alter publication supabase_realtime add table activities';
  exception when duplicate_object then null; end;
end $$;
