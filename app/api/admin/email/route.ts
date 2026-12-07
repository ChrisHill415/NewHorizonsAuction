import { api, body, checkDatabase, HttpError, requireAdmin, uuid } from '@/lib/server/http';

export async function POST(request: Request) {
  return api(async () => {
    const { db } = await requireAdmin(request);
    const input = await body(request);
    if (input.action === 'retry') {
      checkDatabase((await db.rpc('auction_retry_email', { p_id: uuid(input.id) })).error);
    } else if (input.action === 'dismiss' && input.confirmed === true) {
      checkDatabase((await db.from('auction_email_jobs').update({ status: 'cancelled', last_error: 'Closed by an organizer after delivery review.' }).eq('id', uuid(input.id)).eq('status', 'review')).error);
    } else if (input.action === 'remind' && input.confirmed === true) {
      checkDatabase((await db.rpc('auction_resend_winner', { p_order_id: uuid(input.id) })).error);
    } else throw new HttpError(400, 'Choose an email action.');
    return { ok: true };
  });
}
