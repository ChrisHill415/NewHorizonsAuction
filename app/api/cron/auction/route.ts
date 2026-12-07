import { timingSafeEqual } from 'node:crypto';
import { required } from '@/lib/server/config';
import { api, HttpError } from '@/lib/server/http';
import { runNotificationWorker } from '@/lib/server/worker';

export const maxDuration = 60;

export async function GET(request: Request) {
  return api(async () => {
    const expected = Buffer.from(`Bearer ${required('CRON_SECRET')}`);
    const supplied = Buffer.from(request.headers.get('authorization') ?? '');
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new HttpError(401, 'Unauthorized.');
    return runNotificationWorker();
  });
}
