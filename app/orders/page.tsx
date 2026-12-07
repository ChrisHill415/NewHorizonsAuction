import { Suspense } from 'react';
import { AuctionOrders } from '@/app/components/auction-orders';

export default function OrdersPage() {
  return <Suspense fallback={<main className="auction-shell">Loading orders…</main>}><AuctionOrders /></Suspense>;
}
