import { database, itemFields } from '@/lib/server/db';
import { api, checkDatabase } from '@/lib/server/http';

export async function GET(request: Request) {
  return api(async () => {
    // Read the request to explicitly keep the catalog at request time.
    void request.url;
    const { data, error } = await database().from('auction_items').select(itemFields)
      .in('status', ['published', 'closed']).order('closes_at');
    checkDatabase(error);
    return { items: data };
  });
}
