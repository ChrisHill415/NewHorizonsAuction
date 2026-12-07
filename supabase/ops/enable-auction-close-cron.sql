-- Run only after separate shared-database scheduler approval, as the role
-- that owns the lifecycle tables and can read the existing auction tables.
select cron.schedule(
  'new-horizons-auction-finalize',
  '* * * * *',
  'select auction_internal.finalize_auction();'
);
