import { api, body, checkDatabase, HttpError, requireUser, uuid } from '@/lib/server/http';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return api(async () => {
    const { db, user } = await requireUser(request);
    const input = await body(request);
    if (!Number.isSafeInteger(input.amount) || Number(input.amount) < 100 || Number(input.amount) > 99999999) {
      throw new HttpError(400, 'Enter a valid bid amount.');
    }
    const { data, error } = await db.rpc('auction_place_bid', {
      p_item_id: uuid((await context.params).id), p_bidder_id: user.id,
      p_amount: input.amount, p_request_id: uuid(input.requestId),
    });
    checkDatabase(error);
    return { bidId: data };
  });
}
