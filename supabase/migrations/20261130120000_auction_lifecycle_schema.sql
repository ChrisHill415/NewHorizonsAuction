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

create table auction_internal.results (
  item_id uuid primary key references public.items(id),
  winning_bidder_id uuid references auth.users(id),
  final_price numeric,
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
  item_id uuid not null references public.items(id),
  recipient_id uuid not null references auth.users(id),
  public_price numeric not null check (
    public_price > 0 and public_price <= 1000000 and public_price = trunc(public_price, 2)
  ),
  created_at timestamptz not null default clock_timestamp()
);

alter table auction_internal.results enable row level security;
alter table auction_internal.notification_events enable row level security;
revoke all on table auction_internal.results, auction_internal.notification_events
from public, anon, authenticated, service_role;

commit;
