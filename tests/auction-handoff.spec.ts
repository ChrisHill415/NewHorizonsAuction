import { expect, test, type Page } from '@playwright/test';

const errors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const messages: string[] = []; errors.set(page, messages);
  page.on('pageerror', error => messages.push(error.message));
});
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]); });

const itemId = 'd4444444-4444-4444-8444-444444444444';
const orderId = 'e5555555-5555-4555-8555-555555555555';
const jobId = 'f6666666-6666-4666-8666-666666666666';
const user = { id: 'a1111111-1111-4111-8111-111111111111', aud: 'authenticated', role: 'authenticated', email: 'bidder@example.com', app_metadata: { provider: 'email' }, user_metadata: { full_name: 'Alex Bidder' }, created_at: '2026-01-01T00:00:00Z' };
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.signature`;
const session = { access_token: token, refresh_token: 'test-refresh', token_type: 'bearer', expires_in: 3600, user };
const item = { id: itemId, title: 'Grooming Kit', description: 'A complete grooming kit.', image_url: null, minimum_bid: 4000, bid_increment: 1000, current_bid: null as number | null, closes_at: '2099-01-01T18:00:00Z', status: 'published' };
const order = { id: orderId, item_id: itemId, item_title: item.title, winner_name: 'Alex Bidder', winner_email: user.email, amount: 5000, status: 'unpaid', payment_url: null as string | null, payment_instructions: '', created_at: new Date().toISOString() };

async function setup(page: Page) {
  const state = {
    items: [{ ...item }], orders: [{ ...order }],
    bids: [{ id: jobId, item_id: itemId, item_title: item.title, image_url: null as string | null, amount: 5000, current_bid: 5000, created_at: new Date().toISOString(), outcome: 'won', order_id: orderId as string | null }],
    emails: [{ id: jobId, kind: 'winner', recipient: user.email, item_title: item.title, status: 'failed', delivery_status: null, attempts: 6, last_error: 'Sending failed after several attempts.', created_at: new Date().toISOString() }],
    calls: [] as { path: string; data: Record<string, unknown> }[],
    isAdmin: true,
    accountChecks: 0,
    accountCheckFails: false,
    publicPrice: null as number | null,
    phase: 'open',
    // Set to make another bidder hold the lead after place_bid.
    rival: null as { price: number } | null,
    bidError: null as string | null,
  };
  await page.route('http://127.0.0.1:3101/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/rest/v1/rpc/get_bid_price') return route.fulfill({ json: [{ highest_bid: state.publicPrice }] });
    if (path === '/rest/v1/rpc/get_auction_window') return route.fulfill({ json: [{
      starts_at: '2020-01-01T00:00:00Z', ends_at: '2099-01-01T18:00:00Z',
      server_now: new Date().toISOString(), phase: state.phase, finalized_at: null,
    }] });
    if (path === '/rest/v1/rpc/place_bid') {
      state.calls.push({ path, data: route.request().postDataJSON() });
      if (state.bidError) return route.fulfill({ status: 400, json: { code: '22023', message: state.bidError } });
      state.publicPrice = state.rival ? state.rival.price : state.publicPrice === null ? 40 : state.publicPrice + 10;
      state.bids = [{ id: itemId, item_id: itemId, item_title: item.title, image_url: null,
        amount: Number(route.request().postDataJSON().p_amount) * 100,
        current_bid: state.publicPrice * 100, created_at: new Date().toISOString(),
        outcome: state.rival ? 'outbid' : 'leading', order_id: null }];
      return route.fulfill({ json: jobId });
    }
    if (path === '/rest/v1/approved_admins') return route.fulfill({ json: [] });
    return route.fulfill({ json: path.endsWith('/user') ? user : session });
  });
  await page.route('**/api/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') {
      if (path === '/api/account') {
        state.accountChecks++;
        return route.fulfill({ status: state.accountCheckFails ? 503 : 200, json: state.accountCheckFails ? { error: 'Unavailable' } : { isAdmin: state.isAdmin } });
      }
      if (path === '/api/bids') return route.fulfill({ json: { bids: state.bids } });
      if (path === '/api/items') return route.fulfill({ json: { items: state.items } });
      if (path === '/api/orders') return route.fulfill({ json: { orders: state.orders } });
      if (path === '/api/admin') return state.isAdmin ? route.fulfill({ json: {
        ...state, bids: [{ id: jobId, item_id: itemId, bidder_name: 'Alex Bidder', bidder_email: user.email, amount: 5000, created_at: new Date().toISOString() }],
        lastRun: new Date().toISOString(), configured: { email: true, deliveryTracking: true, schedule: true },
      } }) : route.fulfill({ status: 403, json: { error: 'This page is for auction organizers.' } });
    }
    const data = request.postData() ? request.postDataJSON() as Record<string, unknown> : {};
    state.calls.push({ path, data });
    if (path.endsWith('/bid')) state.items[0].current_bid = Number(data.amount);
    if (path === '/api/admin/auction-items') state.items.push({ ...item, ...data, id: crypto.randomUUID() } as typeof item);
    return route.fulfill({ json: { ok: true } });
  });
  return state;
}

async function signIn(page: Page, next = '/', expected = next) {
  await page.goto(next === '/' ? '/login' : `/login?next=${next}`);
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('Local-password-123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(expected);
}

test('outbid item links resume after sign-in, submit proxy maximums in dollars, and trigger notification processing', async ({ page }) => {
  const state = await setup(page);
  state.bids = [];
  await page.goto(`/items/${itemId}`);
  await page.getByRole('link', { name: 'Sign in to bid' }).click();
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('Local-password-123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(`/items/${itemId}`);
  await page.getByLabel('Maximum bid (USD)').fill('100.00');
  await page.getByRole('button', { name: 'Place bid' }).click();
  await expect(page.getByRole('status')).toContainText('Maximum of $100.00 submitted.');
  expect(state.calls[0]).toEqual({ path: '/rest/v1/rpc/place_bid', data: { p_item_id: itemId, p_amount: 100 } });
  await expect.poll(() => state.calls.some(call => call.path === '/api/notifications/process')).toBe(true);
  await expect(page.getByText('Enter $50.00 or more.', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: 'My bids', exact: true }).click();
  await expect(page).toHaveURL('/bids');
  await expect(page.locator('.auction-card')).toHaveCount(1);
  await expect(page.getByRole('link', { name: item.title, exact: true })).toHaveAttribute('href', `/items/${itemId}`);
  await expect(page.getByText('Your maximum bid:', { exact: false })).toContainText('$100.00');
  await expect(page.getByText('Current bid:', { exact: false })).toContainText('$40.00');
  await expect(page.getByText('You are leading on this item.', { exact: true })).toBeVisible();
});

test.describe('tied and losing bids on a phone', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  async function open(page: Page) {
    const state = await setup(page);
    state.bids = [];
    state.publicPrice = 1000;
    await signIn(page, `/items/${itemId}`);
    await expect(page.getByLabel('Maximum bid (USD)')).toBeVisible();
    const bid = async (amount: string) => {
      await page.getByLabel('Maximum bid (USD)').fill(amount);
      await page.getByRole('button', { name: 'Place bid' }).click();
    };
    return { state, bid, popup: page.getByRole('dialog') };
  }

  test('tying another maximum opens the pop up with the tied amount', async ({ page }) => {
    const { state, bid, popup } = await open(page);
    state.rival = { price: 1500 };
    await bid('1500');
    await expect(popup).toContainText('You must beat $1,500 to be the winning bidder.');
    await expect(popup).toContainText('The lowest amount you can enter now is $1,510.');
    await expect(popup).toBeInViewport({ ratio: 1 });
    await popup.getByRole('button', { name: 'OK' }).click();
    await expect(popup).toHaveCount(0);
    await expect(page.getByLabel('Maximum bid (USD)')).toBeFocused();
    await expect(page.getByText('You must beat $1,500 to be the winning bidder.')).toBeVisible();
  });

  test('typing exactly the current price opens the pop up without sending a bid', async ({ page }) => {
    const { state, bid, popup } = await open(page);
    await bid('1000');
    await expect(popup).toContainText('You must beat $1,000 to be the winning bidder.');
    expect(state.calls).toEqual([]);
  });

  test('someone reaching the same price a moment earlier opens the pop up', async ({ page }) => {
    const { state, bid, popup } = await open(page);
    state.bidError = 'Bid must be at least 1210.50';
    await bid('1200.50');
    await expect(popup).toContainText('You must beat $1,200.50 to be the winning bidder.');
  });

  test('a higher rival maximum says you are outbid, with no pop up', async ({ page }) => {
    const { state, bid, popup } = await open(page);
    state.rival = { price: 1510 };
    await bid('1500');
    await expect(page.getByText("another bidder's maximum is higher", { exact: false })).toContainText('The current bid is $1,510.00.');
    await expect(popup).toHaveCount(0);
  });
});

test('winner links require sign-in and explain the card and check options', async ({ page }) => {
  await setup(page);
  await page.goto(`/orders/${orderId}`);
  await page.getByRole('link', { name: 'Sign in to view your order' }).click();
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('Local-password-123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(`/orders/${orderId}`);
  await expect(page.getByText('Winning amount:')).toContainText('$50.00');
  await expect(page.getByRole('heading', { name: 'Mail a check' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pay by card' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open payment link' })).toHaveCount(0);
});

test('organizer can add a draft without technical fields and retry a failed email', async ({ page }) => {
  const state = await setup(page);
  await signIn(page, '/admin');
  await page.getByRole('button', { name: 'Add item', exact: true }).click();
  await page.getByLabel('Item title').fill('Saddle');
  await page.getByLabel('Description', { exact: true }).fill('A donated saddle.');
  await page.getByLabel('Starting bid (USD)').fill('25.50');
  await page.getByLabel('Bid increment (USD)').fill('5');
  await page.getByLabel('Closing date and time').fill('2099-01-01T18:00');
  await page.getByRole('button', { name: 'Save item', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Item saved.');
  expect(state.calls[0].data.minimum_bid).toBe(2550);
  expect(state.calls[0].data.bid_increment).toBe(500);
  expect(state.calls[0].data.status).toBe('draft');
  await page.getByRole('button', { name: 'Emails', exact: true }).click();
  await page.getByRole('button', { name: 'Retry sending' }).click();
  await expect(page.getByRole('status')).toContainText('Retry requested.');
  expect(state.calls.at(-1)?.data).toEqual({ action: 'retry', id: jobId });
});

test('organizer can enter payment instructions and explicitly send a reminder', async ({ page }) => {
  const state = await setup(page);
  await signIn(page, '/admin');
  await page.getByRole('button', { name: 'Winners & payments', exact: true }).click();
  await page.getByText('Payment instructions', { exact: true }).click();
  await page.getByLabel('Instructions', { exact: true }).fill('Please contact the organizer to arrange payment.');
  await page.getByLabel('Payment link (optional)').fill('https://payments.example.com/order');
  await page.getByRole('button', { name: 'Save instructions' }).click();
  await expect(page.getByRole('status')).toContainText('Payment instructions saved.');
  expect(state.calls[0].data.url).toBe('https://payments.example.com/order');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Send payment email', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Payment email queued.');
  expect(state.calls.at(-1)?.data).toEqual({ action: 'remind', id: orderId, confirmed: true });
});

test('external sign-in redirects are ignored and organizer access errors do not reveal dashboard data', async ({ page }) => {
  const state = await setup(page);
  state.isAdmin = false;
  await signIn(page, '//example.com', '/');
  await expect.poll(() => state.accountChecks).toBeGreaterThan(0);
  await expect(page.getByRole('link', { name: 'Manage auction', exact: true })).toHaveCount(0);
  await page.goto('/admin');
  await expect(page.locator('.auction-alert')).toContainText('This page is for auction organizers.');
  await expect(page.getByRole('button', { name: 'Add item', exact: true })).toHaveCount(0);
});

test('original catalog is preserved and My bids replaces My wins for regular bidders', async ({ page }) => {
  const state = await setup(page);
  state.isAdmin = false;
  state.bids[0].image_url = '/images/auction-horse.jpeg';
  await signIn(page);
  await expect.poll(() => state.accountChecks).toBeGreaterThan(0);
  await expect(page.getByText('No items yet. Published items will show up here.', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'My wins', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Manage auction', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'My bids', exact: true }).click();
  await expect(page).toHaveURL('/bids');
  await expect(page.getByRole('heading', { name: 'My bids', exact: true })).toBeVisible();
  const photo = page.getByRole('img', { name: item.title, exact: true });
  await expect(photo).toHaveAttribute('src', '/images/auction-horse.jpeg');
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(photo.locator('..')).toHaveAttribute('href', `/items/${itemId}`);
  await expect(page.getByText('Your maximum bid:', { exact: false })).toContainText('$50.00');
  await expect(page.getByRole('link', { name: 'View winning order' })).toHaveAttribute('href', `/orders/${orderId}`);
});

test('only verified admins see the management link and failed membership checks hide it', async ({ page }) => {
  const state = await setup(page);
  await signIn(page);
  await expect(page.getByRole('link', { name: 'Manage auction', exact: true })).toBeVisible();
  state.accountCheckFails = true;
  await page.reload();
  await expect(page.getByRole('link', { name: 'My bids', exact: true })).toBeVisible();
  await expect.poll(() => state.accountChecks).toBeGreaterThan(1);
  await expect(page.getByRole('link', { name: 'Manage auction', exact: true })).toHaveCount(0);
});

test('My bids requires sign-in and resumes with the empty history state', async ({ page }) => {
  const state = await setup(page); state.bids = [];
  await page.goto('/bids');
  await page.getByRole('link', { name: 'Sign in to view your bids', exact: true }).click();
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('Local-password-123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL('/bids');
  await expect(page.getByText('You haven’t placed any bids yet.', { exact: false })).toBeVisible();
});

test('signed-in catalog, organizer, and winner screens fit mobile', async ({ page }) => {
  await setup(page); await signIn(page);
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of ['/', '/bids', '/admin', `/orders/${orderId}`]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.screenshot({ path: 'test-results/organizer-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/admin');
  await expect(page.getByRole('button', { name: 'Add item', exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/organizer-desktop.png', fullPage: true });
});
