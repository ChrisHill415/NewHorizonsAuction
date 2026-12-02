import 'server-only';

export function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing server setting: ${name}`);
  return value;
}

export function siteUrl(): string {
  const url = new URL(required('SITE_URL'));
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('SITE_URL must be the website origin, using HTTPS in production.');
  }
  return url.origin;
}

export function emailSettings() {
  const paypalUrl = process.env.PAYPAL_PAYMENT_URL?.trim() || undefined;
  if (paypalUrl) {
    const url = new URL(paypalUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !['paypal.me', 'www.paypal.me', 'paypal.com', 'www.paypal.com'].includes(url.hostname)) {
      throw new Error('PAYPAL_PAYMENT_URL must be an HTTPS PayPal link.');
    }
  }
  return {
    from: required('EMAIL_FROM'),
    replyTo: required('EMAIL_REPLY_TO'),
    baseUrl: siteUrl(),
    paypalUrl,
  };
}
