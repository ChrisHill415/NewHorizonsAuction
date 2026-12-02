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
  return { closed: closed.data as number, ...await sendQueuedEmails(db, 'auction_email_jobs', 'auction_claim_email', 'auction_job') };
}

// The live catalog uses items/place_bid, whose events belong to auction_internal.
export async function runNotificationWorker() {
  const db = database();
  const closed = await db.rpc('auction_finalize_for_notifications');
  checkDatabase(closed.error);
  return { closed: closed.data as boolean, ...await sendQueuedEmails(db, 'auction_notification_jobs', 'auction_claim_notification', 'auction_notification') };
}

async function sendQueuedEmails(db: ReturnType<typeof database>, table: string, claim: string, tag: string) {
  const settings = emailSettings();
  const resend = new Resend(required('RESEND_API_KEY'));
  let sent = 0;
  let failed = 0;
  // Bounded work stays inside a serverless invocation. More jobs wait for the next run.
  for (let i = 0; i < 20; i++) {
    const claimed = await db.rpc(claim);
    checkDatabase(claimed.error);
    const job = claimed.data?.[0] as EmailJob | undefined;
    if (!job) break;
    try {
      const message = auctionEmail(job, settings.baseUrl, settings.paypalUrl);
      const result = await resend.emails.send({
        from: settings.from, replyTo: settings.replyTo, to: job.recipient, ...message,
        tags: [{ name: tag, value: job.id }],
      }, { idempotencyKey: job.event_key });
      if (result.error || !result.data?.id) throw new Error('Provider did not accept message');
      const saved = await db.from(table).update({
        status: 'sent', provider_id: result.data.id, sent_at: new Date().toISOString(),
        delivery_status: 'accepted', last_error: null, lock_token: null,
      }).eq('id', job.id).eq('lock_token', job.lock_token);
      checkDatabase(saved.error);
      sent++;
    } catch {
      const exhausted = job.attempts >= 6;
      const saved = await db.from(table).update({
        status: exhausted ? 'failed' : 'pending', lock_token: null,
        available_at: new Date(Date.now() + Math.min(60 * 2 ** job.attempts, 3600) * 1000).toISOString(),
        last_error: exhausted ? 'Sending failed after several attempts. Check email settings and retry.' : 'Sending did not finish. An automatic retry is scheduled.',
      }).eq('id', job.id).eq('lock_token', job.lock_token);
      checkDatabase(saved.error);
      failed++;
    }
  }
  if (table === 'auction_email_jobs') {
    checkDatabase((await db.from('auction_worker_runs').upsert({ name: 'auction', last_succeeded_at: new Date().toISOString() })).error);
  }
  return { sent, failed };
}
