'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { money, type AuctionOrder } from '@/lib/auction';
import { messageOf, requestApi } from '@/lib/client-api';
import { useBidderAuth } from './bidder-auth-provider';

export function AuctionOrders({ detail = false }: { detail?: boolean }) {
  const { user, loading } = useBidderAuth();
  const params = useParams<{ id: string }>();
  const [snapshot, setSnapshot] = useState<{ userId: string; orders: AuctionOrder[] } | null>(null);
  const orders = snapshot?.userId === user?.id ? snapshot?.orders ?? [] : [];
  const loaded = Boolean(user && snapshot?.userId === user.id);
  const [error, setError] = useState('');
  const load = useCallback(() => requestApi<{ orders: AuctionOrder[] }>('/api/orders', { authenticated: true }).then(result => {
    if (user) setSnapshot({ userId: user.id, orders: result.orders });
    setError('');
  }).catch(e => setError(messageOf(e))), [user]);
  useEffect(() => {
    if (!user) return;
    void load();
    const timer = setInterval(() => void load(), 10000);
    return () => clearInterval(timer);
  }, [user, load]);
  const shown = detail ? orders.filter(order => order.id === params.id) : orders;
  return <main className="auction-shell">
    <h1>{detail ? 'Your winning item' : 'Your winning items'}</h1>
    <p>Sign in with the email address you used to bid. Payment instructions will appear on your order.</p>
    {loading ? <p role="status">Checking your session…</p> : !user ?
      <Link className="auction-button" href={`/login?next=${detail ? `/orders/${params.id}` : '/orders'}`}>Sign in to view your order</Link> : <>
        {error && <p className="auction-alert" role="alert">{error} <button onClick={() => void load()}>Refresh</button></p>}
        {!loaded && !error && <p role="status">Loading your orders…</p>}
        {loaded && !shown.length && <p>{detail ? 'Order not found for this account. Check which email you used to bid.' : 'Your winning items will appear here after the auction closes.'}</p>}
        <div className="auction-grid">{shown.map(order => <article className="auction-card" key={order.id}><div className="auction-card-body">
          <h2><Link href={`/orders/${order.id}`}>{order.item_title}</Link></h2>
          <p>Winning amount: <strong>{money(order.amount)}</strong></p>

          {order.status === 'paid' ? <p className="auction-success" role="status">Paid — thank you! The organizer will arrange pickup or delivery.</p> : <>
            <p className="auction-description">{order.payment_instructions || 'Payment instructions are pending. The organizer will update this page and email you when they are ready.'}</p>
            {order.payment_url && <a className="auction-button" href={order.payment_url} target="_blank" rel="noopener noreferrer">Open payment link</a>}
            <p>After paying, allow time for the organizer to confirm receipt.</p>
          </>}
        </div></article>)}</div>
      </>}
  </main>;
}
