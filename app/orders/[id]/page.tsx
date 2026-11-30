import { Suspense } from 'react';
import { AuctionOrders } from '@/app/components/auction-orders';

export default function OrderPage() {
  return <Suspense fallback={<main className="auction-shell">Loading order…</main>}><AuctionOrders detail /></Suspense>;
}
