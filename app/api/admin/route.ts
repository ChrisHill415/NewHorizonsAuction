import { itemFields, orderFields } from '@/lib/server/db';
import { api, checkDatabase, requireAdmin } from '@/lib/server/http';

export async function GET(request: Request) {
  return api(async () => {
    const { db } = await requireAdmin(request);
    const results = await Promise.all([
      db.from('auction_items').select(itemFields).order('created_at', { ascending: false }),
      db.from('auction_orders').select(orderFields + ',winner_name,winner_email').order('created_at', { ascending: false }).limit(200),
      db.from('auction_email_jobs').select('id,kind,recipient,item_title,status,delivery_status,last_error,attempts,created_at').order('created_at', { ascending: false }).limit(200),
      db.from('auction_bids').select('id,item_id,bidder_name,bidder_email,amount,created_at').order('created_at', { ascending: false }).limit(200),
      db.from('auction_worker_runs').select('last_succeeded_at').eq('name', 'auction').maybeSingle(),
    ]);
    for (const result of results) checkDatabase(result.error);
    return {
      items: results[0].data, orders: results[1].data, emails: results[2].data,
      bids: results[3].data,
      lastRun: results[4].data?.last_succeeded_at ?? null,
      configured: {
        email: Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM && process.env.EMAIL_REPLY_TO && process.env.SITE_URL),
        schedule: Boolean(process.env.CRON_SECRET),
        deliveryTracking: Boolean(process.env.RESEND_WEBHOOK_SECRET),
      },
    };
  });
}
