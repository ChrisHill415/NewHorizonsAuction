import { orderFields } from '@/lib/server/db';
import { api, checkDatabase, requireUser } from '@/lib/server/http';

export async function GET(request: Request) {
  return api(async () => {
    const { db, user } = await requireUser(request);
    const { data, error } = await db.from('auction_orders').select(orderFields).eq('bidder_id', user.id).order('created_at', { ascending: false });
    checkDatabase(error);
    return { orders: data };
  });
}
