'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { dollarsToCents, money, type AuctionItem, type AuctionOrder, type EmailJob } from '@/lib/auction';
import { messageOf, requestApi } from '@/lib/client-api';
import { useBidderAuth } from './bidder-auth-provider';

type Bid = { id: string; item_id: string; bidder_name: string; bidder_email: string; amount: number; created_at: string };
type Dashboard = {
  items: AuctionItem[]; orders: AuctionOrder[]; emails: EmailJob[]; bids: Bid[];
  lastRun: string | null;
  configured: { email: boolean; schedule: boolean; deliveryTracking: boolean };
};

export function AuctionAdmin() {
  const { user, loading } = useBidderAuth();
  const [snapshot, setSnapshot] = useState<{ userId: string; data: Dashboard } | null>(null);
  const data = snapshot?.userId === user?.id ? snapshot?.data : null;
  const [sampledAt, setSampledAt] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState('Items');
  const [editing, setEditing] = useState<AuctionItem | null>(null);
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => requestApi<Dashboard>('/api/admin', { authenticated: true }).then(result => {
    if (user) setSnapshot({ userId: user.id, data: result });
    setError(''); setSampledAt(Date.now());
  }).catch(e => setError(messageOf(e))), [user]);
  useEffect(() => {
    if (!user) return;
    void load();
    const timer = setInterval(() => void load(), 30000);
    return () => clearInterval(timer);
  }, [user, load]);
  async function action(path: string, payload: unknown, success: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await requestApi(path, { method: 'POST', authenticated: true, data: payload });
      setNotice(success); await load();
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  const stale = !data?.lastRun || sampledAt - Date.parse(data.lastRun) > 5 * 60000;
  return <main className="auction-shell admin-shell">
    <h1>Manage auction</h1>
    <p>Add items, follow bids, and help your winners from this page.</p>
    {loading ? <p role="status">Checking your session…</p> : !user ? <Link className="auction-button" href="/login?next=/admin">Sign in as an organizer</Link> : <>
      {error && <p role="alert" className="auction-alert">{error} <button onClick={() => void load()}>Try again</button></p>}
      {notice && <p role="status" className="auction-success">{notice}</p>}
      {data && <>
        <section className="admin-health" aria-label="Service status">
          <p><strong>Email:</strong> {data.configured.email ? 'Settings entered — verify delivery before launch' : 'Setup required — contact your website administrator'}</p>
          <p><strong>Delivery tracking:</strong> {data.configured.deliveryTracking ? 'Webhook settings entered' : 'Setup required to see delivery and bounce reports'}</p>
          <p><strong>Automatic processing:</strong> {!data.configured.schedule || stale ? 'Needs attention — scheduled processing has not checked in recently' : 'Running'}</p>
          <p>Last completed run: {data.lastRun ? new Date(data.lastRun).toLocaleString() : 'No runs yet'}</p>
          <button className="auction-button secondary" disabled={busy} onClick={() => void action('/api/admin/run', {}, 'Processing finished. Email delivery updates may take a moment.')}>{busy ? 'Working…' : 'Process pending work now'}</button>
          <p>Payment processing will be added later. You can enter payment instructions on individual orders.</p>
        </section>
        <nav className="admin-tabs" aria-label="Auction management">{['Items', 'Bids', 'Winners & payments', 'Emails', 'Help'].map(name => <button key={name} aria-current={section === name ? 'page' : undefined} onClick={() => setSection(name)}>{name}</button>)}</nav>
        {section === 'Items' && <section>
          <div className="admin-section-heading"><h2>Items</h2><button className="auction-button" onClick={() => { setEditing(null); setCreating(true); }}>Add item</button></div>
          {(creating || editing) && <ItemEditor key={editing?.id ?? 'new'} item={editing} cancel={() => { setCreating(false); setEditing(null); }} saved={async () => { setCreating(false); setEditing(null); setNotice('Item saved.'); await load(); }} />}
          {!data.items.length && <p>Add your first item, then publish it when you are ready to accept bids.</p>}
          <div className="auction-grid">{data.items.map(item => <article className="auction-card" key={item.id}><div className="auction-card-body">
            <h3>{item.title}</h3><p>{item.status} · {money(item.current_bid ?? item.minimum_bid)}</p>
            <p>Closes {new Date(item.closes_at).toLocaleString()}</p>
            <p>{item.status === 'draft' ? 'Only organizers can see this draft.' : <Link href={`/items/${item.id}`}>View item</Link>}</p>
            <button className="auction-button secondary" disabled={item.status === 'closed' || item.current_bid !== null} onClick={() => { setCreating(false); setEditing(item); }}>Edit item</button>
            {(item.current_bid !== null || item.status === 'closed') && <p>Editing is locked after the first bid or auction close.</p>}
          </div></article>)}</div>
        </section>}
        {section === 'Bids' && <section><h2>Recent bids</h2><p>The latest 200 bids are shown. Bidder details are visible only to organizers.</p>
          {!data.bids.length && <p>No bids yet.</p>}
          <div className="admin-table-scroll"><table><thead><tr><th>Item</th><th>Bidder</th><th>Amount</th><th>Time</th></tr></thead><tbody>{data.bids.map(bid => <tr key={bid.id}><td>{data.items.find(item => item.id === bid.item_id)?.title ?? 'Auction item'}</td><td>{bid.bidder_name}<br />{bid.bidder_email}</td><td>{money(bid.amount)}</td><td>{new Date(bid.created_at).toLocaleString()}</td></tr>)}</tbody></table></div>
        </section>}
        {section === 'Winners & payments' && <section><h2>Winners & payments</h2><p>The latest 200 orders are shown. Confirm that you received a payment before marking an order paid.</p>
          {!data.orders.length && <p>Winning orders appear here automatically after items close.</p>}
          <div className="auction-grid">{data.orders.map(order => <article className="auction-card" key={order.id}><div className="auction-card-body">
            <h3>{order.item_title}</h3><p>{order.winner_name}<br />{order.winner_email}</p><p><strong>{money(order.amount)}</strong> · {order.status === 'paid' ? 'Paid' : 'Awaiting payment'}</p>
            {order.status !== 'paid' && <>
              <PaymentEditor order={order} save={(instructions, url) => action('/api/admin/orders', { id: order.id, action: 'instructions', instructions, url }, 'Payment instructions saved. Use Send payment email to notify the winner.')} />
              <button className="auction-button secondary" disabled={busy} onClick={() => { if (window.confirm('Send another winner email? This intentionally sends a new message, even if the winner already received one.')) void action('/api/admin/email', { id: order.id, action: 'remind', confirmed: true }, 'Payment email queued. It will be sent by automatic processing.'); }}>Send payment email</button>
              <button className="auction-button secondary" disabled={busy} onClick={() => { if (window.confirm('Have you confirmed the full payment was received? This marks the order paid.')) void action('/api/admin/orders', { id: order.id, action: 'paid', confirmed: true }, 'Order marked paid.'); }}>Mark paid</button>
            </>}
          </div></article>)}</div>
        </section>}
        {section === 'Emails' && <section><h2>Email activity</h2><p>The latest 200 messages are shown. “Accepted” means Resend accepted the message; “Delivered” confirms the recipient’s mail server accepted it.</p>
          {!data.emails.length && <p>Outbid and winner emails will appear here.</p>}
          <div className="admin-table-scroll"><table><thead><tr><th>Message</th><th>Recipient</th><th>Status</th><th>Action</th></tr></thead><tbody>{data.emails.map(email => <tr key={email.id}>
            <td>{email.kind === 'winner' ? 'Winner' : 'Outbid'}: {email.item_title}<br />{new Date(email.created_at).toLocaleString()}</td><td>{email.recipient}</td>
            <td>{email.delivery_status ?? email.status}{email.last_error && <p>{email.last_error}</p>}</td>
            <td>{email.status === 'failed' && <button disabled={busy} onClick={() => void action('/api/admin/email', { id: email.id, action: 'retry' }, 'Retry requested. Old messages may need delivery review first.')}>Retry sending</button>}
              {email.status === 'review' && <><p>Ask your website administrator to check Resend before sending again.</p><button disabled={busy} onClick={() => { if (window.confirm('Have you checked Resend and confirmed this message should not be sent again?')) void action('/api/admin/email', { id: email.id, action: 'dismiss', confirmed: true }, 'Message closed without another send.'); }}>Close without resending</button></>}
              {['bounced', 'complained', 'failed'].includes(email.delivery_status ?? '') && <p>Contact the bidder another way. Verify their email address before sending again.</p>}
            </td></tr>)}</tbody></table></div>
        </section>}
        {section === 'Help' && <section className="admin-help"><h2>Running your auction</h2>
          <ol><li>Add an item, upload a photo, and enter the starting bid and bid increment in dollars.</li><li>Set its closing date and time. Dates use the time zone of this device.</li><li>Save as a draft to review, or choose Published to accept bids immediately.</li><li>Automatic processing closes items and sends winner emails, even when this page is closed.</li><li>Use Winners & payments to add instructions, send reminders, and record received payments.</li></ol>
          <p>Items cannot be edited after a bid has been accepted. There is no automatic card charging. Pickup, shipping, taxes, refunds, and payment disputes are handled by your organization.</p>
          <h3>If something needs attention</h3><p>Choose Process pending work now, then check Emails. If processing keeps failing or has not checked in for five minutes, contact your website administrator. Password resets use the Forgot password link on the sign-in page.</p>
          <p>Before launch, complete a rehearsal with two bidders and confirm actual emails arrive. Keep the organization’s domain, hosting, Supabase, and Resend accounts active.</p>
        </section>}
      </>}
    </>}
  </main>;
}

function ItemEditor({ item, cancel, saved }: { item: AuctionItem | null; cancel: () => void; saved: () => Promise<void> }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const localDate = item ? new Date(Date.parse(item.closes_at) - new Date(item.closes_at).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setPending(true);
    const form = new FormData(event.currentTarget);
    try {
      let photoUrl = String(form.get('image_url') ?? '');
      const photo = form.get('photo');
      if (photo instanceof File && photo.size) {
        const upload = new FormData(); upload.set('photo', photo);
        photoUrl = (await requestApi<{ url: string }>('/api/admin/photos', { method: 'POST', form: upload, authenticated: true })).url;
      }
      await requestApi('/api/admin/auction-items', { method: 'POST', authenticated: true, data: {
        id: item?.id, title: form.get('title'), description: form.get('description'), image_url: photoUrl || null,
        minimum_bid: dollarsToCents(String(form.get('minimum_bid'))), bid_increment: dollarsToCents(String(form.get('bid_increment'))),
        closes_at: new Date(String(form.get('closes_at'))).toISOString(), status: form.get('status'),
      } });
      await saved();
    } catch (e) { setError(messageOf(e)); }
    finally { setPending(false); }
  }
  return <form className="auction-form admin-editor" onSubmit={save}>
    <h3>{item ? `Edit ${item.title}` : 'New item'}</h3>
    <fieldset disabled={pending}>
      <label>Item title<input name="title" required maxLength={200} defaultValue={item?.title} /></label>
      <label>Description<textarea name="description" maxLength={10000} rows={4} defaultValue={item?.description} /></label>
      <label>Photo (JPEG, PNG, WebP, up to 4 MB)<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" /></label>
      <label>Or photo URL<input name="image_url" type="url" defaultValue={item?.image_url ?? ''} placeholder="https://…" /></label>
      <label>Starting bid (USD)<input name="minimum_bid" type="number" min="1" max="999999.99" step="0.01" required defaultValue={item ? item.minimum_bid / 100 : ''} /></label>
      <label>Bid increment (USD)<input name="bid_increment" type="number" min="1" max="999999.99" step="0.01" required defaultValue={item ? item.bid_increment / 100 : ''} /></label>
      <label>Closing date and time (this device’s time zone)<input name="closes_at" type="datetime-local" required defaultValue={localDate} /></label>
      <label>Visibility<select name="status" defaultValue={item?.status ?? 'draft'}><option value="draft">Draft — organizers only</option><option value="published">Published — bidding opens immediately</option></select></label>
      <div className="admin-actions"><button className="auction-button">{pending ? 'Saving…' : 'Save item'}</button><button className="auction-button secondary" type="button" onClick={cancel}>Cancel</button></div>
    </fieldset>
    {error && <p className="auction-alert" role="alert">{error}</p>}
  </form>;
}

function PaymentEditor({ order, save }: { order: AuctionOrder; save: (instructions: string, url: string) => Promise<void> }) {
  const [pending, setPending] = useState(false);
  return <details><summary>Payment instructions</summary><form className="auction-form" onSubmit={async event => {
    event.preventDefault(); const form = new FormData(event.currentTarget); setPending(true);
    try { await save(String(form.get('instructions')), String(form.get('url'))); } finally { setPending(false); }
  }}><label>Instructions<textarea name="instructions" rows={3} maxLength={3000} defaultValue={order.payment_instructions} /></label>
    <label>Payment link (optional)<input type="url" name="url" placeholder="https://…" defaultValue={order.payment_url ?? ''} /></label>
    <button className="auction-button secondary" disabled={pending}>{pending ? 'Saving…' : 'Save instructions'}</button></form></details>;
}
