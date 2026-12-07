import { api, body, checkDatabase, HttpError, requireAdmin, uuid } from '@/lib/server/http';

export async function POST(request: Request) {
  return api(async () => {
    const { db } = await requireAdmin(request);
    const input = await body(request);
    if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 200 ||
        typeof input.description !== 'string' || input.description.length > 10000 ||
        !['draft', 'published'].includes(String(input.status)) ||
        !Number.isSafeInteger(input.minimum_bid) || Number(input.minimum_bid) < 100 || Number(input.minimum_bid) > 99999999 ||
        !Number.isSafeInteger(input.bid_increment) || Number(input.bid_increment) < 100 || Number(input.bid_increment) > 99999999 ||
        typeof input.closes_at !== 'string' || !Number.isFinite(Date.parse(input.closes_at)) || Date.parse(input.closes_at) <= Date.now()) {
      throw new HttpError(400, 'Enter a title, valid dollar amounts, and a future closing time.');
    }
    let image: string | null = null;
    if (input.image_url) {
      try {
        const url = new URL(String(input.image_url));
        if (url.protocol !== 'https:') throw new Error();
        image = url.href;
      } catch { throw new HttpError(400, 'Use an HTTPS image address or upload a photo.'); }
    }
    const { data, error } = await db.rpc('auction_save_item', {
      p_id: input.id ? uuid(input.id) : null, p_title: input.title.trim(), p_description: input.description,
      p_image_url: image, p_minimum_bid: input.minimum_bid, p_bid_increment: input.bid_increment,
      p_closes_at: new Date(input.closes_at).toISOString(), p_status: input.status,
    });
    checkDatabase(error);
    return { id: data };
  });
}
