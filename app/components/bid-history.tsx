'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { money, type BidHistory } from '@/lib/auction';
import { messageOf, requestApi } from '@/lib/client-api';
import { useBidderAuth } from './bidder-auth-provider';
import { catalogItemPhotoUrl } from '@/item-photos';
import { HowToPay } from './how-to-pay';

export function MyBids() {
  const { user, loading } = useBidderAuth();
  const [snapshot, setSnapshot] = useState<{ userId: string; bids: BidHistory[] } | null>(null);
  const [error, setError] = useState('');
  const bids = snapshot?.userId === user?.id ? snapshot?.bids : null;
  const load = useCallback(() => requestApi<{ bids: BidHistory[] }>('/api/bids', { authenticated: true }).then(result => {
    if (user) setSnapshot({ userId: user.id, bids: result.bids });
    setError('');
  }).catch(e => setError(messageOf(e))), [user]);
  useEffect(() => {
    if (!user) return;
    void load();
    const interval = setInterval(() => void load(), 15000);
    return () => clearInterval(interval);
  }, [user, load]);
  return <main className="auction-shell my-bids-page">
    <h1>My bids</h1>
    <p>Items you’ve bid on, with your latest maximums first.</p>
    {loading ? <p role="status">Checking your session…</p> : !user ? <Link className="auction-button" href="/login?next=/bids">Sign in to view your bids</Link> : <>
      {error && <p className="auction-alert" role="alert">{error} <button onClick={() => void load()}>Try again</button></p>}
      {!bids && !error && <p role="status">Loading your bids…</p>}
      {bids?.length === 0 && <p>You haven’t placed any bids yet. <Link href="/auctions">Browse the auction</Link></p>}
      {bids?.some(bid => bid.outcome === 'won') && <div className="mb-6"><HowToPay heading="You won! How to pay" /></div>}
      <div className="auction-grid">{bids?.map(bid => <article className="auction-card" key={bid.id}>
        {bid.image_url && <Link href={`/items/${bid.item_id}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={catalogItemPhotoUrl(bid.image_url)} alt={bid.item_title} loading="lazy" className="catalog-item-photo" />
        </Link>}
        <div className="auction-card-body">
        <h2><Link href={`/items/${bid.item_id}`}>{bid.item_title}</Link></h2>
        <p>Your maximum bid: <strong>{money(bid.amount)}</strong></p>
        <p>Current bid: {money(bid.current_bid)}</p>
        <p>Last updated <time dateTime={bid.created_at}>{new Date(bid.created_at).toLocaleString()}</time></p>
        <p>{({ won: 'You won this item.', leading: 'You are leading on this item.', outbid: 'You have been outbid on this item.', closed: 'Bidding has ended.' })[bid.outcome]}</p>
        {bid.order_id && <Link className="auction-button" href={`/orders/${bid.order_id}`}>View winning order</Link>}
      </div></article>)}</div>
    </>}
  </main>;
}
