import { after } from 'next/server';
import { api, requireUser } from '@/lib/server/http';
import { runNotificationWorker } from '@/lib/server/worker';

export const maxDuration = 60;

export async function POST(request: Request) {
  return api(async () => {
    await requireUser(request);
    after(async () => {
      try {
        await runNotificationWorker();
      } catch {
        // Events remain durable; cron retries without changing the accepted bid.
        console.error('Auction notification processing failed; scheduled processing will retry.');
      }
    });
    return { queued: true };
  });
}
