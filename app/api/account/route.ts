import { api, checkDatabase, requireUser } from '@/lib/server/http';

export async function GET(request: Request) {
  return api(async () => {
    const { db, user } = await requireUser(request);
    const { data, error } = await db.from('auction_admins').select('user_id').eq('user_id', user.id).maybeSingle();
    checkDatabase(error);
    return { isAdmin: Boolean(data) };
  });
}
