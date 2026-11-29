begin;

-- This repository has a single auction. No schedule is provisioned by migration.
create table public.auction_settings (
  id smallint primary key default 1 check (id = 1),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  finalized_at timestamptz,
  constraint auction_settings_valid_window check (
    isfinite(starts_at) and isfinite(ends_at) and starts_at < ends_at
  ),
  constraint auction_settings_valid_finalization check (
    finalized_at is null or (isfinite(finalized_at) and finalized_at >= ends_at)
  )
);

alter table public.auction_settings enable row level security;
revoke all on table public.auction_settings from public, anon, authenticated, service_role;

create schema auction_internal;
revoke all on schema auction_internal from public, anon, authenticated, service_role;

-- One live cycle, with previous windows retained for accounting and delivery.
create table auction_internal.auction_cycles (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz,
  ends_at timestamptz,
  finalized_at timestamptz,
  reset_at timestamptz,
  reset_by uuid references auth.users(id),
  constraint auction_cycles_valid_archive check (
    (reset_at is null and reset_by is null and starts_at is null
      and ends_at is null and finalized_at is null)
    or (reset_at is not null and reset_by is not null and starts_at is not null
      and ends_at is not null and finalized_at is not null
      and starts_at < ends_at and ends_at <= finalized_at and finalized_at <= reset_at)
  )
);

create unique index auction_cycles_one_current_idx
on auction_internal.auction_cycles ((true)) where reset_at is null;

insert into auction_internal.auction_cycles default values;

create function auction_internal.current_auction_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select id from auction_internal.auction_cycles where reset_at is null;
$$;

revoke all on function auction_internal.current_auction_id()
from public, anon, authenticated, service_role;

create table auction_internal.results (
  auction_id uuid not null references auction_internal.auction_cycles(id),
  item_id uuid not null references public.items(id),
  winning_bidder_id uuid references auth.users(id),
  final_price numeric,
  primary key (auction_id, item_id),
  constraint auction_results_valid_award check (
    (winning_bidder_id is null and final_price is null)
    or (winning_bidder_id is not null and final_price is not null
      and final_price > 0 and final_price <= 1000000 and final_price = trunc(final_price, 2))
  )
);

-- Durable notification events. A separate server-side worker will own delivery.
create table auction_internal.notification_events (
  event_key text primary key,
  event_type text not null check (event_type in ('outbid', 'winner')),
  auction_id uuid not null references auction_internal.auction_cycles(id),
  item_id uuid not null references public.items(id),
  recipient_id uuid not null references auth.users(id),
  public_price numeric not null check (
    public_price > 0 and public_price <= 1000000 and public_price = trunc(public_price, 2)
  ),
  created_at timestamptz not null default clock_timestamp()
);

alter table auction_internal.auction_cycles enable row level security;
alter table auction_internal.results enable row level security;
alter table auction_internal.notification_events enable row level security;
revoke all on table auction_internal.auction_cycles, auction_internal.results, auction_internal.notification_events
from public, anon, authenticated, service_role;

commit;
