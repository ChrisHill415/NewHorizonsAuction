import { Resend } from 'resend';
import { required } from '@/lib/server/config';
import { database } from '@/lib/server/db';
import { api, checkDatabase, HttpError } from '@/lib/server/http';

export async function POST(request: Request) {
  return api(async () => {
    const resend = new Resend(required('RESEND_API_KEY'));
    const payload = await request.text();
    let event;
    try {
      event = resend.webhooks.verify({ payload, headers: {
        id: request.headers.get('svix-id') ?? '', timestamp: request.headers.get('svix-timestamp') ?? '',
        signature: request.headers.get('svix-signature') ?? '',
      }, webhookSecret: required('RESEND_WEBHOOK_SECRET') });
    } catch { throw new HttpError(400, 'Invalid webhook signature.'); }
    const statuses: Record<string, string> = {
      'email.delivered': 'delivered', 'email.bounced': 'bounced', 'email.complained': 'complained',
      'email.failed': 'failed', 'email.delivery_delayed': 'delayed',
      'email.suppressed': 'failed',
    };
    const status = statuses[event.type];
    if (status && 'email_id' in event.data) {
      // Supabase's SMTP messages share this Resend account. They are not
      // auction jobs and must not cause webhook retries.
      if (!('tags' in event.data)) return { received: true };
      const table = event.data.tags?.auction_notification ? 'auction_notification_jobs'
        : event.data.tags?.auction_job ? 'auction_email_jobs' : null;
      if (!table) return { received: true };
      const db = database();
      // A provider can send this before the worker saves the provider ID. Return
      // a retryable failure in that race rather than silently dropping delivery data.
      const { data, error } = await db.from(table).select('id,delivery_status')
        .eq('provider_id', event.data.email_id).maybeSingle();
      checkDatabase(error);
      if (!data) throw new Error('Email acceptance is still being recorded');
      const terminal = ['bounced', 'complained', 'failed'];
      if (!terminal.includes(data.delivery_status ?? '') && !(data.delivery_status === 'delivered' && status === 'delayed')) {
        let update = db.from(table).update({ delivery_status: status })
          .eq('id', data.id).not('delivery_status', 'in', '(bounced,complained,failed)');
        if (status === 'delayed') update = update.neq('delivery_status', 'delivered');
        checkDatabase((await update).error);
      }
    }
    return { received: true };
  });
}
