'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { dollarsToCents, money, type AuctionItem } from '@/lib/auction';
import { messageOf, requestApi } from '@/lib/client-api';
import { useBidderAuth } from './bidder-auth-provider';

export function AuctionCatalog({ detail = false }: { detail?: boolean }) {
  const params = useParams<{ id: string }>();
  const { user, loading: authLoading } = useBidderAuth();
  const [items, setItems] = useState<AuctionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(0);
  const [error, setError] = useState('');
  const load = useCallback(() => requestApi<{ items: AuctionItem[] }>('/api/items').then(result => {
    setItems(result.items); setError('');
  }).catch(e => setError(messageOf(e))).finally(() => { setLoading(false); setNow(Date.now()); }), []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 15000);
    return () => clearInterval(timer);
  }, [load]);
  const shown = detail ? items.filter(item => item.id === params.id) : items;
  return <main className="auction-shell">
    {detail && <Link href="/">← Back to catalog</Link>}
    <h1>{detail ? 'Auction item' : 'New Horizons Auction'}</h1>
    <p>Support New Horizons, one bid at a time. All amounts are in US dollars.</p>
    {loading && <p role="status">Loading auction items…</p>}
    {error && <div className="auction-alert" role="alert">{error} <button onClick={() => void load()}>Try again</button></div>}
    {!loading && !error && !shown.length && <p>{detail ? 'This item is unavailable.' : 'There are no auction items published yet. Please check back soon.'}</p>}
    <div className={detail ? 'auction-detail' : 'auction-grid'}>
      {shown.map(item => <ItemCard key={item.id} item={item} signedIn={Boolean(user)} authLoading={authLoading} now={now} reload={load} />)}
    </div>
  </main>;
}

function ItemCard({ item, signedIn, authLoading, now, reload }: { item: AuctionItem; signedIn: boolean; authLoading: boolean; now: number; reload: () => Promise<void> }) {
  const [amount, setAmount] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const request = useRef<{ amount: number; id: string } | null>(null);
  const open = item.status === 'published' && Date.parse(item.closes_at) > now;
  const nextBid = item.current_bid === null ? item.minimum_bid : item.current_bid + item.bid_increment;
  async function bid(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    setError(''); setNotice('');
    try {
      const cents = dollarsToCents(amount);
      if (cents < nextBid) throw new Error(`Bid at least ${money(nextBid)}.`);
      if (!request.current || request.current.amount !== cents) request.current = { amount: cents, id: crypto.randomUUID() };
      setPending(true);
      await requestApi(`/api/items/${item.id}/bid`, { method: 'POST', authenticated: true, data: { amount: cents, requestId: request.current.id } });
      request.current = null;
      setAmount(''); setNotice(`Your bid of ${money(cents)} was accepted.`);
      await reload();
    } catch (e) { setError(messageOf(e)); await reload(); }
    finally { setPending(false); }
  }
  return <article className="auction-card">
    {item.image_url && (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={item.image_url} alt={item.title} className="catalog-item-photo" />
    )}
    <div className="auction-card-body">
      <h2><Link href={`/items/${item.id}`}>{item.title}</Link></h2>
      <p className="auction-description">{item.description}</p>
      <p>{item.current_bid === null ? 'Starting bid' : 'Current bid'} <strong>{money(item.current_bid ?? item.minimum_bid)}</strong></p>
      <p>Bid increment: {money(item.bid_increment)}</p>
      <p>{open ? 'Closes' : 'Bidding closed'}: <time dateTime={item.closes_at}>{new Date(item.closes_at).toLocaleString()}</time></p>
      {open && !authLoading && (signedIn ? <form onSubmit={bid} className="auction-form">
        <label htmlFor={`bid-${item.id}`}>Your bid (USD), at least {money(nextBid)}</label>
        <input id={`bid-${item.id}`} type="number" min={(nextBid / 100).toFixed(2)} max="999999.99" step="0.01" required value={amount} onChange={e => setAmount(e.target.value)} disabled={pending} />
        <button className="auction-button" disabled={pending}>{pending ? 'Placing bid…' : 'Place bid'}</button>
      </form> : <Link className="auction-button" href={`/login?next=/items/${item.id}`}>Sign in to bid</Link>)}
      {notice && <p role="status" className="auction-success">{notice}</p>}
      {error && <p role="alert" className="auction-alert">{error}</p>}
    </div>
  </article>;
}
