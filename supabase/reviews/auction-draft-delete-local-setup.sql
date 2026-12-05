-- LOCAL DISPOSABLE TEST DATABASE ONLY.
-- Run only in a freshly initialized local PostgreSQL cluster. This creates a
-- minimal synthetic Supabase-like schema for the proposed deletion migration;
-- it does not connect to or copy data from any Supabase project.

create role anon nologin;
create role authenticated nologin;

create schema auth;
create schema auction_internal;

create function auth.uid()
returns uuid
language sql
stable
as $function$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$function$;

grant usage on schema public, auth to authenticated;
grant execute on function auth.uid() to authenticated;

create table auth.users (
  id uuid primary key
);

create table public.items (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  retail_value numeric,
  minimum_bid numeric,
  bid_increment numeric,
  donor_url text,
  category text,
  status text not null default 'draft',
  created_at timestamptz not null default now()
);

create table public.approved_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.items enable row level security;
alter table public.approved_admins enable row level security;

grant select on public.items to authenticated;
grant select on public.approved_admins to authenticated;

create policy "Local test item reads"
  on public.items
  for select
  to authenticated
  using (true);

create policy "Local test approved-admin reads"
  on public.approved_admins
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create table auction_internal.notification_events (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete no action
);

create table auction_internal.results (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete no action
);

create table public.bidder_max_bids (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete no action
);

create table public.bids (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete no action
);

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000000001');

insert into public.approved_admins (user_id)
values ('00000000-0000-4000-8000-000000000001');

insert into public.items (id, title, status)
values
  ('00000000-0000-4000-8000-000000000011', 'Synthetic notification fixture', 'draft'),
  ('00000000-0000-4000-8000-000000000012', 'Synthetic result fixture', 'draft'),
  ('00000000-0000-4000-8000-000000000013', 'Synthetic max-bid fixture', 'draft'),
  ('00000000-0000-4000-8000-000000000014', 'Synthetic bid fixture', 'draft');

insert into auction_internal.notification_events (item_id)
values ('00000000-0000-4000-8000-000000000011');
insert into auction_internal.results (item_id)
values ('00000000-0000-4000-8000-000000000012');
insert into public.bidder_max_bids (item_id)
values ('00000000-0000-4000-8000-000000000013');
insert into public.bids (item_id)
values ('00000000-0000-4000-8000-000000000014');
