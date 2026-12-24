-- Upgrade an existing migration_002 deployment to exact Auth-UUID authorization.
-- Safe to re-run; never infers or backfills a profile link from email.

alter table public.profiles add column if not exists auth_user_id uuid;

-- Fail before adding constraints or changing authorization if existing identities are ambiguous.
do $$
begin
  if exists (
    select 1 from public.profiles
    where email is null or btrim(email) = ''
       or role is null or role not in ('admin','secretary','agent')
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

-- Ensure the expected role constraint is actually the intended validated CHECK.
-- Do not silently accept a same-named constraint with different semantics.
do $$
declare
  v_constraint_oid oid;
  v_definition text;
  v_normalized_definition text;
  v_role_att smallint;
begin
  select a.attnum into v_role_att
    from pg_catalog.pg_attribute a
    where a.attrelid = 'public.profiles'::pg_catalog.regclass
      and a.attname = 'role' and not a.attisdropped;

  select c.oid
    into v_constraint_oid
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.profiles'::pg_catalog.regclass
      and c.conname = 'profiles_role_check';

  if found then
    -- Compare the stored expression, not pg_get_constraintdef's wrapper/formatting:
    -- PostgreSQL and PGlite may differ on CHECK/parentheses, quotes, and text casts.
    select pg_catalog.pg_get_expr(c.conbin, c.conrelid, false)
      into v_definition
      from pg_catalog.pg_constraint c
      where c.oid = v_constraint_oid;
    v_normalized_definition := lower(
      regexp_replace(v_definition, '[[:space:]()"]|::(character varying|varchar|text)(\[\])?', '', 'g')
    );
    if not exists (
      select 1 from pg_catalog.pg_constraint c
      where c.oid = v_constraint_oid
        and c.contype = 'c'
        and c.convalidated
        and c.conkey = array[v_role_att]::smallint[]
    ) or v_normalized_definition not in (
      'role=anyarray[''admin'',''secretary'',''agent'']',
      'rolein''admin'',''secretary'',''agent'''
    ) then
      raise exception 'Preflight failed: profiles_role_check exists but is not the expected validated role CHECK';
    end if;
  else
    alter table public.profiles
      add constraint profiles_role_check check (role in ('admin','secretary','agent'));
  end if;
end $$;

do $$
declare
  v_constraint pg_catalog.pg_constraint%rowtype;
  v_profile_att smallint;
  v_auth_user_att smallint;
begin
  select a.attnum into v_profile_att
    from pg_catalog.pg_attribute a
    where a.attrelid = 'public.profiles'::pg_catalog.regclass
      and a.attname = 'auth_user_id' and not a.attisdropped;
  select a.attnum into v_auth_user_att
    from pg_catalog.pg_attribute a
    where a.attrelid = 'auth.users'::pg_catalog.regclass
      and a.attname = 'id' and not a.attisdropped;
  if v_profile_att is null or v_auth_user_att is null then
    raise exception 'Preflight failed: required auth_user_id/Auth ID columns are absent';
  end if;

  select c.* into v_constraint
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.profiles'::pg_catalog.regclass
      and c.conname = 'profiles_auth_user_id_fkey';

  if found then
    if v_constraint.contype <> 'f'
       or v_constraint.confrelid <> 'auth.users'::pg_catalog.regclass
       or v_constraint.conkey <> array[v_profile_att]::smallint[]
       or v_constraint.confkey <> array[v_auth_user_att]::smallint[]
       or v_constraint.confdeltype <> 'n'
       or v_constraint.confupdtype <> 'a'
       or v_constraint.confmatchtype <> 's'
       or not v_constraint.convalidated
       or v_constraint.condeferrable
       or v_constraint.condeferred then
      raise exception 'Preflight failed: profiles_auth_user_id_fkey exists with unexpected semantics';
    end if;
  else
    alter table public.profiles
      add constraint profiles_auth_user_id_fkey
      foreign key (auth_user_id) references auth.users(id) on delete set null;
  end if;
end $$;

create unique index if not exists profiles_auth_user_id_uidx
  on public.profiles(auth_user_id) where auth_user_id is not null;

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

-- A single profile mapped to auth.uid() is required; duplicate rows fail closed even
-- if an operator has removed the unique index. SECURITY DEFINER functions have a fixed
-- empty search_path and fully qualified object references; they execute with their owner.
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

-- Maintain only linked users' intended read access; no-profile/ambiguous users cannot read
-- these otherwise broad tables. Profiles are visible only to a valid self or staff.
drop policy if exists p_read on public.agents;
drop policy if exists p_write on public.agents;
create policy p_read on public.agents for select to authenticated
  using (public.my_role() is not null);
create policy p_write on public.agents for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists p_read on public.settings;
drop policy if exists p_write on public.settings;
create policy p_read on public.settings for select to authenticated
  using (public.my_role() is not null);
create policy p_write on public.settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists p_read on public.profiles;
drop policy if exists p_write on public.profiles;
create policy p_read on public.profiles for select to authenticated
  using (public.is_admin() or (public.my_role() is not null and auth_user_id = auth.uid()));
create policy p_write on public.profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Keep the customer policies on role-based helpers and fail closed for absent/ambiguous IDs.
drop policy if exists p_read on public.customers;
drop policy if exists p_write on public.customers;
drop policy if exists p_insert on public.customers;
drop policy if exists p_update on public.customers;
drop policy if exists p_delete on public.customers;
create policy p_read on public.customers for select to authenticated
  using (public.is_staff() or (public.my_role() = 'agent' and agent_id is not null and agent_id = public.my_agent_id()));
create policy p_insert on public.customers for insert to authenticated
  with check (public.is_admin());
create policy p_update on public.customers for update to authenticated
  using (public.is_staff() or (public.my_role() = 'agent' and agent_id is not null and agent_id = public.my_agent_id()))
  with check (public.is_staff() or (public.my_role() = 'agent' and agent_id is not null and agent_id = public.my_agent_id()));
create policy p_delete on public.customers for delete to authenticated
  using (public.is_admin());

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

-- Direct inserts remain restricted to user-entered activity kinds. Definer trigger paths
-- owned by the migration/table owner continue to add system-generated activity kinds.
drop policy if exists p_read on public.activities;
drop policy if exists p_insert on public.activities;
create policy p_read on public.activities for select to authenticated
  using (public.can_see_customer(customer_id));
create policy p_insert on public.activities for insert to authenticated
  with check (public.can_see_customer(customer_id) and kind in ('call','note','reminder'));

-- Trigger functions are SECURITY DEFINER because their controlled trigger paths need
-- owner privileges to write activities/update customers despite ordinary RLS policies.
create or replace function public.activities_stamp()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  trusted_email text;
begin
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

create or replace function public.activities_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'call' then
    update public.customers set last_contact_at = new.created_at where id = new.customer_id;
  end if;
  return null;
end $$;

create or replace function public.customers_log()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.handling_status is distinct from old.handling_status then
    insert into public.activities(customer_id, kind, old_value, new_value)
      values (new.id, 'status', old.handling_status, new.handling_status);
  end if;
  if new.follow_up_date is distinct from old.follow_up_date then
    insert into public.activities(customer_id, kind, old_value, new_value)
      values (new.id, 'follow_up', old.follow_up_date::text, new.follow_up_date::text);
  end if;
  if new.agent_id is distinct from old.agent_id then
    insert into public.activities(customer_id, kind, old_value, new_value)
      values (
        new.id, 'assign',
        (select a.name from public.agents as a where a.id = old.agent_id),
        (select a.name from public.agents as a where a.id = new.agent_id)
      );
  end if;
  return null;
end $$;

create or replace function public.customers_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() and session_user <> 'postgres'
     and coalesce(auth.jwt()->>'role','') <> 'service_role' and (
       new.agent_id is distinct from old.agent_id or new.name is distinct from old.name
    or new.account_key is distinct from old.account_key or new.phone is distinct from old.phone
    or new.phone2 is distinct from old.phone2 or new.email is distinct from old.email
    or new.contact_name is distinct from old.contact_name or new.contact_phone is distinct from old.contact_phone
    or new.address is distinct from old.address or new.city is distinct from old.city
    or new.extra is distinct from old.extra or new.created_at is distinct from old.created_at
  ) then
    raise exception 'אין הרשאה: רק מנהל יכול לשנות שיוך לסוכן או פרטי לקוח';
  end if;
  return new;
end $$;

revoke all on function public.activities_stamp(), public.activities_touch(),
  public.customers_log(), public.customers_guard() from public, anon, authenticated;

-- Rebuild application-role table ACLs explicitly; RLS does not filter TRUNCATE/TRIGGER.
-- Existing service_role grants are deliberately untouched.
revoke all on table public.agents, public.customers, public.debts, public.payments,
  public.reminders, public.settings, public.profiles, public.activities
  from public, anon, authenticated;
grant select, insert, update, delete on table
  public.agents, public.customers, public.debts, public.payments,
  public.reminders, public.settings, public.profiles to authenticated;
grant select, insert on table public.activities to authenticated;
