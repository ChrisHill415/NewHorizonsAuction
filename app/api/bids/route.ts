import { api, checkDatabase, requireUser } from '@/lib/server/http';

export async function GET(request: Request) {
  return api(async () => {
    const { db, user } = await requireUser(request);
    const history = await db.rpc('auction_bidder_items', { p_bidder_id: user.id });
    checkDatabase(history.error);
    return { bids: history.data ?? [] };
  });
}
