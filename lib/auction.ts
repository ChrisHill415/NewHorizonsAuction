export type AuctionItem = {
  id: string;
  title: string;
  description: string;
  image_url: string | null;
  minimum_bid: number;
  bid_increment: number;
  current_bid: number | null;
  closes_at: string;
  status: 'draft' | 'published' | 'closed';
};

export type AuctionOrder = {
  id: string;
  item_id: string;
  item_title: string;
  amount: number;
  status: 'unpaid' | 'paid';
  payment_url: string | null;
  payment_instructions: string;
  winner_name?: string;
  winner_email?: string;
  created_at: string;
};

export type BidHistory = {
  id: string;
  item_id: string;
  item_title: string;
  image_url: string | null;
  amount: number;
  current_bid: number;
  created_at: string;
  outcome: 'won' | 'leading' | 'outbid' | 'closed';
  order_id: string | null;
};

export type EmailJob = {
  id: string;
  event_key: string;
  kind: 'outbid' | 'winner';
  recipient: string;
  item_id: string;
  order_id: string | null;
  item_title: string;
  amount: number;
  status: 'pending' | 'processing' | 'sent' | 'failed' | 'review' | 'cancelled';
  attempts: number;
  lock_token: string;
  first_attempt_at: string | null;
  delivery_status: string | null;
  last_error: string | null;
  created_at: string;
};

export const money = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export function dollarsToCents(input: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(input)) throw new Error('Enter dollars with no more than two decimal places.');
  const [whole, fraction = ''] = input.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents < 100 || cents > 99999999) {
    throw new Error('Enter an amount from $1.00 to $999,999.99.');
  }
  return cents;
}
