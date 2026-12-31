import { money, type EmailJob } from './auction';

const paymentUrl =
  'https://securelink-prod.valorpaytech.com:4430/?redirect=1&uid=867e42f0-f346-11f1-b269-128462456e49';

const checkInstructions =
  'To pay by check, make it payable to New Horizons and mail it to ' +
  '11545 E Ricks Circle, Dallas, TX 75230.';

const htmlEntities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => htmlEntities[character]);
}

type AuctionEmailJob = Pick<
  EmailJob,
  'kind' | 'item_title' | 'amount' | 'item_id' | 'order_id'
> & {
  next_minimum_cents?: number | null;
};

export function auctionEmail(
  job: AuctionEmailJob,
  baseUrl: string,
  _legacyPayPalUrl?: string,
) {
  const winner = job.kind === 'winner';
  const url = winner && job.order_id
    ? `${baseUrl}/orders/${job.order_id}`
    : `${baseUrl}/items/${job.item_id}`;

  const subject = winner
    ? `You won ${job.item_title}!`
    : `You've been outbid on ${job.item_title}`;

  let message: string;
  let label: string;

  if (winner) {
    message = `Congratulations! You won ${job.item_title} with a winning bid of ${money(job.amount)}.`;
    label = job.order_id ? 'View your order' : 'View your item';
  } else {
    message = `You've been outbid on ${job.item_title}. The accepted bid was ${money(job.amount)}.`;
    const nextMinimum = job.next_minimum_cents;

    if (nextMinimum === null) {
      message += ' The bidding limit has been reached.';
    } else if (typeof nextMinimum === 'number' && Number.isSafeInteger(nextMinimum) && nextMinimum > job.amount) {
      message += ` The next minimum bid was ${money(nextMinimum)} when the lead changed.`;
    }

    message += ' Visit the item to see the latest price.';
    label = 'View item and bid again';
  }

  const paymentText = winner
    ? `\n\n${checkInstructions}\n\nOr pay online: ${paymentUrl}`
    : '';

  const paymentHtml = winner
    ? `<p>${escapeHtml(checkInstructions)}</p>
       <p>Or pay online using the button below.</p>
       <p style="margin:24px 0">
         <a href="${escapeHtml(paymentUrl)}" style="display:inline-block;background:#0f766e;color:white;padding:14px 20px;border-radius:6px;text-decoration:none">Pay online</a>
       </p>`
    : '';

  const closing = 'Thank you for supporting New Horizons. Reply to this email if you need help.';

  return {
    subject,
    text: `New Horizons Auction\n\n${message}${paymentText}\n\n${label}: ${url}\n\n${closing}`,
    html: `<!doctype html>
<html>
  <body style="margin:0;background:#eef2f6;font-family:Arial,sans-serif;color:#14213d">
    <main style="max-width:560px;margin:32px auto;padding:32px;background:white;border-radius:12px">
      <p style="color:#0f766e;font-weight:bold">NEW HORIZONS AUCTION</p>
      <h1>${winner ? 'You won!' : "You've been outbid"}</h1>
      <p style="line-height:1.6">${escapeHtml(message)}</p>
      ${paymentHtml}
      <p><a href="${escapeHtml(url)}">${escapeHtml(label)}</a></p>
      <p style="font-size:14px">${escapeHtml(closing)}</p>
    </main>
  </body>
</html>`,
  };
}
