import { api, requireAdmin } from '@/lib/server/http';
import { runAuctionWorker } from '@/lib/server/worker';

export const maxDuration = 60;

export async function POST(request: Request) {
  return api(async () => {
    await requireAdmin(request);
    return runAuctionWorker();
  });
}
