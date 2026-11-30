import 'server-only';
import { Resend } from 'resend';
import type { EmailJob } from '../auction';
import { auctionEmail } from '../email-template';
import { emailSettings, required } from './config';
import { database } from './db';
import { checkDatabase } from './http';

export async function runAuctionWorker() {
  const db = database();
  const closed = await db.rpc('auction_close_due');
  checkDatabase(closed.error);
  const settings = emailSettings();
  const resend = new Resend(required('RESEND_API_KEY'));
  let sent = 0;
  let failed = 0;
  // Bounded work stays inside a serverless invocation. More jobs wait for the next run.
  for (let i = 0; i < 20; i++) {
    const claimed = await db.rpc('auction_claim_email');
    checkDatabase(claimed.error);
    const job = claimed.data?.[0] as EmailJob | undefined;
    if (!job) break;
    try {
      const message = auctionEmail(job, settings.baseUrl);
      const result = await resend.emails.send({
        from: settings.from, replyTo: settings.replyTo, to: job.recipient, ...message,
        tags: [{ name: 'auction_job', value: job.id }],
      }, { idempotencyKey: job.event_key });
      if (result.error || !result.data?.id) throw new Error('Provider did not accept message');
      const saved = await db.from('auction_email_jobs').update({
        status: 'sent', provider_id: result.data.id, sent_at: new Date().toISOString(),
        delivery_status: 'accepted', last_error: null, lock_token: null,
      }).eq('id', job.id).eq('lock_token', job.lock_token);
      checkDatabase(saved.error);
      sent++;
    } catch {
      const exhausted = job.attempts >= 6;
      const saved = await db.from('auction_email_jobs').update({
        status: exhausted ? 'failed' : 'pending', lock_token: null,
        available_at: new Date(Date.now() + Math.min(60 * 2 ** job.attempts, 3600) * 1000).toISOString(),
        last_error: exhausted ? 'Sending failed after several attempts. Check email settings and retry.' : 'Sending did not finish. An automatic retry is scheduled.',
      }).eq('id', job.id).eq('lock_token', job.lock_token);
      checkDatabase(saved.error);
      failed++;
    }
  }
  checkDatabase((await db.from('auction_worker_runs').upsert({ name: 'auction', last_succeeded_at: new Date().toISOString() })).error);
  return { closed: closed.data as number, sent, failed };
}
