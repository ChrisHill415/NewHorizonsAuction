import { api, checkDatabase, requireUser } from '@/lib/server/http';

type BidRow = {
  id: string; item_id: string; amount: number; created_at: string;
  auction_items: { title: string; status: string; current_bid: number; current_bidder: string; closes_at: string };
};

export async function GET(request: Request) {
  return api(async () => {
    const { db, user } = await requireUser(request);
    const [history, wins] = await Promise.all([
      db.from('auction_bids').select('id,item_id,amount,created_at,auction_items(title,status,current_bid,current_bidder,closes_at)')
        .eq('bidder_id', user.id).order('created_at', { ascending: false }),
      db.from('auction_orders').select('id,item_id').eq('bidder_id', user.id),
    ]);
    checkDatabase(history.error); checkDatabase(wins.error);
    return { bids: (history.data as unknown as BidRow[]).map(bid => {
      const item = bid.auction_items;
      const winningOrder = wins.data?.find(order => order.item_id === bid.item_id && bid.amount === item.current_bid);
      const leading = item.current_bidder === user.id && bid.amount === item.current_bid;
      const closed = item.status === 'closed' || Date.parse(item.closes_at) <= Date.now();
      return {
        id: bid.id, item_id: bid.item_id, item_title: item.title, amount: bid.amount,
        created_at: bid.created_at, current_bid: item.current_bid,
        outcome: winningOrder ? 'won' : closed ? 'closed' : leading ? 'leading' : 'outbid',
        order_id: winningOrder?.id ?? null,
      };
    }) };
  });
}
