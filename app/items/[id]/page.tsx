import { Suspense } from 'react';
import { AuctionCatalog } from '@/app/components/auction-catalog';

export default function ItemPage() {
  return <Suspense fallback={<main className="auction-shell">Loading item…</main>}><AuctionCatalog detail /></Suspense>;
}
