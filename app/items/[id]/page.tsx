import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { normalizeSupabaseUrl } from "@/supabase-url";
import { catalogItemPhotoUrl } from "@/item-photos";
import { ItemBidBox } from "@/app/components/item-bid-box";

type Item = {
  id: string;
  title: string;
  description: string;
  retail_value: number;
  minimum_bid: number;
  bid_increment: number;
  image_urls: string[] | null;
  donor_url: string | null;
};

const usd = (n: number) =>
  Number(n).toLocaleString("en-US", { style: "currency", currency: "USD" });

async function getItem(id: string): Promise<Item | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase environment variables.");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;

  const res = await fetch(
    `${normalizeSupabaseUrl(url)}/rest/v1/items?select=*&id=eq.${id}&status=eq.published&limit=1`,
    { headers: { apikey: key }, cache: "no-store" },
  );
  if (!res.ok) throw new Error(`Supabase request failed (${res.status})`);
  const rows = (await res.json()) as Item[];
  return rows[0] ?? null;
}

async function ItemDetails({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const item = await getItem(id);
  if (!item) notFound();

  const photos = (item.image_urls ?? []).map(catalogItemPhotoUrl);

  return (
    <>
      {photos.map((src, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src}
          src={src}
          alt={`${item.title} photo ${i + 1}`}
          className="catalog-item-photo"
        />
      ))}

      <h1>{item.title}</h1>
      <p>Retail value: {usd(item.retail_value)}</p>

      <ItemBidBox
        itemId={item.id}
        minimumBid={Number(item.minimum_bid)}
        bidIncrement={Number(item.bid_increment)}
      />

      <h2>About this item</h2>
      <p className="auction-description">{item.description}</p>
      {item.donor_url && (
        <a href={item.donor_url} target="_blank" rel="noopener noreferrer">
          Visit the donor&apos;s website
        </a>
      )}
    </>
  );
}

export default function ItemPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <main className="auction-shell">
      <Link href="/auctions">← Back to all items</Link>
      <Suspense fallback={<p role="status">Loading item…</p>}>
        <ItemDetails params={params} />
      </Suspense>
    </main>
  );
}