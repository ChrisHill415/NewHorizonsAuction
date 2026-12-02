import { money, type EmailJob } from './auction';

const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function auctionEmail(job: Pick<EmailJob, 'kind' | 'item_title' | 'amount' | 'item_id' | 'order_id'>, baseUrl: string, paypalUrl?: string) {
  const winner = job.kind === 'winner';
  const url = winner && job.order_id ? `${baseUrl}/orders/${job.order_id}` : `${baseUrl}/items/${job.item_id}`;
  const subject = winner ? `You won ${job.item_title}!` : `You've been outbid on ${job.item_title}`;
  const message = winner
    ? `Congratulations! You won ${job.item_title} with a winning bid of ${money(job.amount)}.${job.order_id ? ' Sign in with the email you used to bid to view your order and payment instructions.' : ''}`
    : `You've been outbid on ${job.item_title}. The accepted bid was ${money(job.amount)}. Visit the item to see the latest bid and bid again before it closes.`;
  const label = winner ? (job.order_id ? 'View order and payment instructions' : 'View your item') : 'View item and bid again';
  const payment = winner
    ? paypalUrl ? `Pay with PayPal: ${paypalUrl}\nPlease include the item name in your payment note.` : 'PayPal payment link coming soon. We will send payment instructions when it is ready.'
    : '';
  const paymentHtml = winner
    ? paypalUrl ? `<p><a href="${escape(paypalUrl)}" style="display:inline-block;background:#003087;color:white;padding:14px 20px;border-radius:6px;text-decoration:none">Pay with PayPal</a></p><p>Please include the item name in your payment note.</p>` : '<p>PayPal payment link coming soon. We will send payment instructions when it is ready.</p>'
    : '';
  return {
    subject,
    text: `New Horizons Auction\n\n${message}\n\n${label}: ${url}${payment ? `\n\n${payment}` : ''}\n\nThank you for supporting New Horizons. Reply to this email if you need help.`,
    html: `<!doctype html><html><body style="margin:0;background:#eef2f6;font-family:Arial,sans-serif;color:#14213d"><main style="max-width:560px;margin:32px auto;padding:32px;background:white;border-radius:12px"><p style="color:#0f766e;font-weight:bold">NEW HORIZONS AUCTION</p><h1 style="font-size:24px">${winner ? 'You won!' : "You've been outbid"}</h1><p style="line-height:1.6">${escape(message)}</p><p style="margin:28px 0"><a href="${escape(url)}" style="display:inline-block;background:#0f766e;color:white;padding:14px 20px;border-radius:6px;text-decoration:none">${label}</a></p>${paymentHtml}<p style="font-size:14px;line-height:1.6">Thank you for supporting New Horizons. Reply to this email if you need help.</p><p style="font-size:12px;word-break:break-all">Link: <a href="${escape(url)}">${escape(url)}</a></p></main></body></html>`,
  };
}
