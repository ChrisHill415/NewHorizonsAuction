import { api, body, checkDatabase, HttpError, requireAdmin, uuid } from '@/lib/server/http';

export async function POST(request: Request) {
  return api(async () => {
    const { db } = await requireAdmin(request);
    const input = await body(request);
    const id = uuid(input.id);
    if (input.action === 'paid' && input.confirmed === true) {
      checkDatabase((await db.from('auction_orders').update({ status: 'paid', paid_at: new Date().toISOString() }).eq('id', id).eq('status', 'unpaid')).error);
    } else if (input.action === 'instructions') {
      if (typeof input.instructions !== 'string' || input.instructions.length > 3000) throw new HttpError(400, 'Keep payment instructions under 3,000 characters.');
      let url: string | null = null;
      if (input.url) {
        try {
          const parsed = new URL(String(input.url));
          if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error();
          url = parsed.href;
        } catch { throw new HttpError(400, 'Use a full HTTPS payment link.'); }
      }
      checkDatabase((await db.from('auction_orders').update({ payment_url: url, payment_instructions: input.instructions.trim() })
        .eq('id', id).eq('status', 'unpaid')).error);
    } else throw new HttpError(400, 'Choose an order action.');
    return { ok: true };
  });
}
