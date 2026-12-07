"""Exercise reset contention and stale bid rejection on the socket-only cluster."""

from pathlib import Path
import sys
from uuid import UUID

from auction_load import LocalDatabase, bid_sql, uuid


def race_reset(db):
    admin, bidder, item = uuid(17_000), uuid(17_001), uuid(17_002)
    db.run(f"""
        insert into auth.users values ('{admin}'), ('{bidder}');
        insert into public.approved_admins values ('{admin}');
        insert into public.items values ('{item}', 'published', 100, 10);
        insert into public.auction_settings (starts_at, ends_at)
        values (clock_timestamp() - interval '1 hour', clock_timestamp() + interval '1 hour');
    """)
    original_id = db.run('select auction_id from public.get_auction_window()')
    reset = f"""
        set local request.jwt.claims = '{{"sub":"{admin}"}}';
        set local role authenticated;
        select public.reset_auction('{original_id}', clock_timestamp() + interval '2 seconds',
          clock_timestamp() + interval '1 hour', 'RESET AUCTION');
    """
    with db.session('held-active-bid', f"""
        begin;
        {bid_sql(item, bidder, 250)}
        select pg_sleep(2);
        commit;
    """) as held_bid:
        db.wait_for_session('held-active-bid', "wait_event = 'PgSleep'")
        with db.session('active-reset', reset) as active_reset:
            db.wait_for_session('active-reset', "wait_event_type = 'Lock'")
            UUID(db.finish(held_bid))
            db.finish(active_reset, 'PT409: Only a finalized auction can be reset')

    db.run('update public.auction_settings set ends_at = clock_timestamp()')
    assert db.run('select auction_internal.finalize_auction()') == 't'

    # Hold the successful reset through the new opening time. A bid that
    # already saw the old cycle must fail even though the next cycle is open.
    with db.session('first-reset', f"""
        begin;
        {reset}
        select pg_sleep(4);
        commit;
    """) as first:
        db.wait_for_session('first-reset', "wait_event = 'PgSleep'")
        with db.session('second-reset', reset) as second, \
                db.session('old-cycle-bid', bid_sql(item, bidder, 400)) as stale_bid:
            db.wait_for_session('second-reset', "wait_event_type = 'Lock'")
            db.wait_for_session('old-cycle-bid', "wait_event_type = 'Lock'")
            assert db.run(f"""
                set local role anon;
                select (select auction_id = '{original_id}' and phase = 'closed' from public.get_auction_window())
                  and (select amount = 100 from public.get_bid_history('{item}'));
            """) == 't'
            next_id = db.finish(first)
            UUID(next_id)
            assert next_id != original_id
            db.finish(second, 'PT409: Auction has changed')
            db.finish(stale_bid, 'PT409: Auction has changed')

    assert db.run(f"""
        select (select auction_id = '{next_id}' and phase = 'open' from public.get_auction_window())
          and not exists (select from public.get_bid_history('{item}'))
          and (select count(*) = 2 from auction_internal.auction_cycles)
          and (select count(*) = 1 from public.bids where auction_id = '{original_id}')
          and (select count(*) = 1 from public.bidder_max_bids where auction_id = '{original_id}')
          and not exists (select from public.bids where auction_id = '{next_id}')
          and not exists (select from public.bidder_max_bids where auction_id = '{next_id}');
    """) == 't'
    UUID(db.run(bid_sql(item, bidder, 150)))
    assert db.run(f"select amount from public.get_bid_history('{item}')") == '100'
    print('PASS: Active reset waited for bidding, one concurrent reset committed, and a stale bid could not cross cycles')


if __name__ == '__main__':
    race_reset(LocalDatabase(Path(sys.argv[1]), database='auction_reset'))
