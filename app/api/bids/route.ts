import { api, checkDatabase, requireUser } from '@/lib/server/http';
import { catalogDatabase } from '@/lib/server/db';

export async function GET(request: Request) {
  return api(async () => {
    const { db, user } = await requireUser(request);
    const history = await db.rpc('auction_bidder_items', { p_bidder_id: user.id });
    checkDatabase(history.error);
    const bids = history.data ?? [];
    if (!bids.length) return { bids: [] };

    const items = await catalogDatabase().from('items').select('id,image_urls')
      .in('id', [...new Set<string>(bids.map((bid: { item_id: string }) => bid.item_id))]);
    checkDatabase(items.error);
    const photos = new Map((items.data ?? []).map(item => [item.id, item.image_urls?.[0] ?? null]));
    return { bids: bids.map((bid: { item_id: string }) => ({ ...bid, image_url: photos.get(bid.item_id) ?? null })) };
  });
}
