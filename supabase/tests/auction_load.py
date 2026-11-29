"""Exercise real concurrent RPC transactions on the runner's socket-only cluster."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import os
from pathlib import Path
import statistics
import subprocess
import time
from uuid import UUID


def uuid(number):
    return str(UUID(int=number))


def bid_sql(item, bidder, amount):
    return f"""
        set local request.jwt.claims = '{{"sub":"{bidder}"}}';
        set local role authenticated;
        select public.place_bid('{item}', {amount});
    """


class LocalDatabase:
    def __init__(self, socket, database='auction_lifecycle'):
        socket = socket.resolve()
        if (socket.parent != Path('/tmp').resolve()
                or not socket.name.startswith('newhorizons-auction.')
                or not (socket / 'auction-test-cluster').is_file()
                or not (socket / '.s.PGSQL.55432').is_socket()):
            raise SystemExit('Run through supabase/tests/run_local_tests.sh')
        self.command = [
            'psql', '-XqAt', '-h', str(socket), '-p', '55432', '-U', 'auction_test',
            '-d', database, '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose',
        ]
        self.env = {key: value for key, value in os.environ.items() if not key.startswith('PG')}
        self.env['PGOPTIONS'] = '-c statement_timeout=20000 -c lock_timeout=15000'

    def run(self, sql, expected_error=None):
        result = subprocess.run(self.command + ['-c', sql], env=self.env,
                                capture_output=True, text=True, timeout=25)
        return self.check(result.returncode, result.stdout, result.stderr, expected_error)

    @staticmethod
    def check(code, stdout, stderr, expected_error):
        if expected_error is None and code == 0:
            return stdout.strip()
        if expected_error is not None and code != 0 and expected_error in stderr:
            return expected_error
        raise AssertionError(f'Expected {expected_error or "success"}, exit {code}: {stderr}')

    @contextmanager
    def session(self, name, sql):
        with subprocess.Popen(self.command + ['-c', sql],
                              env={**self.env, 'PGAPPNAME': name}, text=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as process:
            try:
                yield process
            finally:
                if process.poll() is None:
                    process.terminate()

    def finish(self, process, expected_error=None):
        stdout, stderr = process.communicate(timeout=25)
        return self.check(process.returncode, stdout, stderr, expected_error)

    def wait_until(self, condition):
        until = time.monotonic() + 8
        while time.monotonic() < until:
            if self.run('select ' + condition) == 't':
                return
            time.sleep(0.025)
        raise AssertionError(f'Condition never reached: {condition}')

    def wait_for_session(self, name, condition):
        self.wait_until(f"exists (select 1 from pg_stat_activity where application_name = '{name}' and {condition})")


def timed_bid(db, item, bidder, amount, allow_too_low=False):
    start = time.monotonic()
    try:
        result = db.run(bid_sql(item, bidder, amount))
        UUID(result)
        accepted = True
    except AssertionError as error:
        if not allow_too_low or '22023: Bid must be at least 1010' not in str(error):
            raise
        accepted = False
    return accepted, (time.monotonic() - start) * 1000


def report(name, results, elapsed):
    durations = sorted(duration for _, duration in results)
    accepted = sum(accepted for accepted, _ in results)
    p95 = durations[(95 * len(durations) - 1) // 100]
    print(f'{name}: {len(results)} attempts, {accepted} accepted, {len(results) - accepted} expected rejections, '
          f'{len(results) / elapsed:.1f} attempts/s, median {statistics.median(durations):.1f} ms, '
          f'p95 {p95:.1f} ms, max {max(durations):.1f} ms', flush=True)


def contend(db, pairs, contenders, workers):
    first, second, hot_item = uuid(10_000), uuid(10_001), uuid(11_000)
    bidder_ids = [uuid(12_000 + offset) for offset in range(contenders)]
    pair_items = [uuid(13_000 + offset) for offset in range(pairs)]
    users = ', '.join(f"('{bidder}')" for bidder in [first, second, *bidder_ids])
    stock = ', '.join(f"('{item}', 'published', 100, 10)" for item in [hot_item, *pair_items])
    db.run(f"""
        insert into public.auction_settings (starts_at, ends_at)
        values (clock_timestamp() - interval '1 hour', clock_timestamp() + interval '1 hour');
        insert into auth.users values {users};
        insert into public.items values {stock};
        {bid_sql(hot_item, first, 1000)}
        set local request.jwt.claims = '{{"sub":"{first}"}}';
        select public.place_bid(id, 250) from public.items where id <> '{hot_item}';
        set local request.jwt.claims = '{{"sub":"{second}"}}';
        select public.place_bid(id, 150) from public.items where id <> '{hot_item}';
    """)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        start = time.monotonic()
        hot = list(pool.map(lambda bidder: timed_bid(db, hot_item, bidder, 1000, allow_too_low=True), bidder_ids))
        report('Hot item with equal maximums', hot, time.monotonic() - start)
        assert sum(accepted for accepted, _ in hot) == 1

        start = time.monotonic()
        pending = [pool.submit(timed_bid, db, item, bidder, 500)
                   for item in pair_items for bidder in (first, second)]
        raises = [future.result() for future in pending]
        report('Simultaneous raises across items', raises, time.monotonic() - start)
        assert all(accepted for accepted, _ in raises)

    # Each pair has four public records and two private maxima. Only the
    # earlier $500 maximum can lead. A leader switch queues exactly one event.
    db.run(f"""
        do $$
        begin
          if exists (
            select 1 from public.items as item
            cross join lateral (
              select count(*) as n, max(amount) as price from public.bids where item_id = item.id
            ) as bids
            cross join lateral (
              select array_agg(bidder_id order by priority_order) as bidders,
                     array_agg(max_amount order by priority_order) as maxima
              from public.bidder_max_bids where item_id = item.id
            ) as rankings
            cross join lateral (
              select count(*) as n, min(recipient_id::text) as recipient
              from auction_internal.notification_events where item_id = item.id and event_type = 'outbid'
            ) as events
            where (item.id = '{hot_item}' and (
                bids.n <> 2 or bids.price is distinct from 1000 or rankings.bidders[1] is distinct from '{first}'::uuid
                or rankings.maxima is distinct from array[1000, 1000]::numeric[] or events.n <> 0
              )) or (item.id <> '{hot_item}' and (
                bids.n <> 4 or bids.price is distinct from 500
                or rankings.maxima is distinct from array[500, 500]::numeric[]
                or not rankings.bidders @> array['{first}', '{second}']::uuid[]
                or rankings.bidders[1] is distinct from (
                  select bidder_id from public.bids where item_id = item.id order by amount desc limit 1
                )
                or events.n <> case when rankings.bidders[1] = '{first}' then 0 else 1 end
                or (events.n = 1 and events.recipient is distinct from '{first}')
              ))
          ) or exists (
            select 1 from (
              select amount, lag(amount) over (partition by item_id order by created_at, id) as previous
              from public.bids
            ) as history where amount < previous
          ) then
            raise exception 'Incorrect price, priority, public leader, notification, or lost maximum under load';
          end if;
        end;
        $$;
    """)
    return pairs + 1


def race_deadline(db, item_count):
    early_item, blocked_item = uuid(15_000), uuid(15_001)
    early_bidder, waiting_bidder, blocked_bidder = uuid(16_000), uuid(16_001), uuid(16_002)
    db.run(f"""
        insert into auth.users values ('{early_bidder}'), ('{waiting_bidder}'), ('{blocked_bidder}');
        insert into public.items values ('{early_item}', 'published', 100, 10), ('{blocked_item}', 'published', 100, 10);
        {bid_sql(blocked_item, early_bidder, 250)}
        reset role;
        update public.auction_settings set ends_at = clock_timestamp() + interval '3 seconds';
    """)
    with db.session('early-bid', f"begin; {bid_sql(early_item, early_bidder, 250)} select pg_sleep(5); commit;") as early:
        db.wait_for_session('early-bid', "wait_event = 'PgSleep'")
        with db.session('hold-foreign-key', f"""
            begin;
            select id from auth.users where id = '{blocked_bidder}' for update;
            select pg_sleep(5);
            commit;
        """) as user_lock:
            db.wait_for_session('hold-foreign-key', "wait_event = 'PgSleep'")
            with db.session('queued-bid', bid_sql(early_item, waiting_bidder, 350)) as queued, \
                    db.session('queued-write', bid_sql(blocked_item, blocked_bidder, 500)) as write:
                db.wait_for_session('queued-bid', "wait_event_type = 'Lock'")
                db.wait_for_session('queued-write', "wait_event_type = 'Lock'")
                assert db.run('select phase from public.get_auction_window()') == 'open'
                db.wait_until("(select phase = 'closed' from public.get_auction_window())")

                with db.session('first-finalizer', 'select auction_internal.finalize_auction()') as closer, \
                        db.session('second-finalizer', 'select auction_internal.finalize_auction()') as repeat:
                    db.wait_for_session('first-finalizer', "wait_event_type = 'Lock'")
                    db.finish(early)
                    db.finish(queued, 'PT410: Auction is closed')
                    db.finish(user_lock)
                    db.finish(write, 'PT410: Auction is closed')
                    assert sorted((db.finish(closer), db.finish(repeat))) == ['f', 't']

    assert db.run(f"""
        select (select count(*) = {item_count + 2} from auction_internal.results)
          and (select count(*) = {item_count + 2} from auction_internal.notification_events where event_type = 'winner')
          and exists (select 1 from auction_internal.results where item_id = '{early_item}'
            and winning_bidder_id = '{early_bidder}' and final_price = 100)
          and exists (select 1 from auction_internal.results where item_id = '{blocked_item}'
            and winning_bidder_id = '{early_bidder}' and final_price = 100)
          and (select count(*) = 2 from public.bids where item_id in ('{early_item}', '{blocked_item}'))
          and (select count(*) = 2 from public.bidder_max_bids where item_id in ('{early_item}', '{blocked_item}'))
          and not exists (select 1 from auction_internal.notification_events
            where item_id in ('{early_item}', '{blocked_item}') and event_type = 'outbid')
          and not exists (
            select 1 from auction_internal.results as result
            where result.winning_bidder_id is distinct from (
              select bidder_id from public.bidder_max_bids where item_id = result.item_id
              order by max_amount desc, priority_order limit 1
            ) or result.final_price is distinct from (select max(amount) from public.bids where item_id = result.item_id)
          )
    """) == 't'
    print('PASS: Pre-deadline bid included, two lock-delayed bids rolled back, two finalizers produced one result set')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('socket', type=Path)
    parser.add_argument('--pairs', type=int, default=128, choices=range(1, 513), metavar='1-512')
    parser.add_argument('--contenders', type=int, default=64, choices=range(2, 513), metavar='2-512')
    parser.add_argument('--workers', type=int, default=24, choices=range(2, 65), metavar='2-64')
    args = parser.parse_args()
    database = LocalDatabase(args.socket)
    print(f'Local load with {args.workers} concurrent clients; times include psql process and socket connection')
    published = contend(database, args.pairs, args.contenders, args.workers)
    race_deadline(database, published)
