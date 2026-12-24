-- LOCAL rollback for migration_003_auth_user_id.sql only.
-- This deliberately disables application authorization before removing auth_user_id.
-- It never restores email matching or the unsafe empty-profiles administrator rule.
-- Apply only to a local database; this script is not a production rollback plan.

create or replace function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select null::text;
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select false;
$$;
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select false;
$$;
create or replace function public.my_agent_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select null::uuid;
$$;
create or replace function public.can_see_customer(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select false;
$$;

drop policy if exists p_read on public.profiles;
drop policy if exists p_write on public.profiles;
create policy p_read on public.profiles for select to authenticated using (false);
create policy p_write on public.profiles for all to authenticated
  using (false) with check (false);

-- Attribution is unavailable after rollback removes the explicit profile mapping.
create or replace function public.activities_stamp()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.created_by := null;
  new.created_at := now();
  return new;
end $$;

drop index if exists public.profiles_auth_user_id_uidx;
alter table public.profiles drop column if exists auth_user_id;
