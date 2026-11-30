-- Use only in databases created by run_local_tests.sh.
\ir require_disposable.sql

select format('create role %I%s', name, attributes)
from (values ('anon', ''), ('authenticated', ''), ('service_role', ' bypassrls'))
  as roles(name, attributes)
where not exists (select 1 from pg_roles where rolname = roles.name)
\gexec

-- Model Supabase's public schema defaults to exercise explicit revocation.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to service_role;

create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;

create table public.approved_admins (user_id uuid primary key references auth.users(id));
alter table public.approved_admins enable row level security;

create table public.items (
  id uuid primary key,
  status text,
  minimum_bid numeric,
  bid_increment numeric
);
