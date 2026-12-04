import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { normalizeSupabaseUrl } from "@/supabase-url";
import { catalogItemPhotoUrl } from "@/item-photos";
import { ITEM_CATEGORIES } from "@/item-categories";
import { LiveBid, LivePricesProvider } from "./components/live-catalog-prices";

type Item = {
  id: string;
  title: string;
  description: string;
  retail_value: number;
  minimum_bid: number;
  bid_increment: number;
  image_urls: string[] | null;
  donor_url: string | null;
  status: string;
  category: string | null;
  created_at: string;
};

type SearchParams = Promise<{ category?: string; sort?: string }>;

const SORTS = {
  newest: "Newest",
  "price-asc": "Price: low to high",
  "price-desc": "Price: high to low",
} as const;
type SortKey = keyof typeof SORTS;

// Friendly names shown to bidders. The keys must match the category
// values saved on items (from item-categories.ts).
const CATEGORY_LABELS: Record<string, string> = {
  "Stallion breeding": "Stallion Breedings",
  Saddle: "Saddles",
  "Tack & Gear": "Tack & Gear",
  "Other item": "Other Items",
};

const categoryLabel = (value: string) => CATEGORY_LABELS[value] ?? value;

function supabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase environment variables.");
  return { base: normalizeSupabaseUrl(url), key };
}

async function getItems(): Promise<Item[]> {
  const { base, key } = supabaseConfig();
  const response = await fetch(
    `${base}/rest/v1/items?select=*&status=eq.published&order=created_at.desc`,
    { headers: { apikey: key }, cache: "no-store" },
  );
  if (!response.ok) {
    throw new Error(`Supabase request failed (${response.status}): ${await response.text()}`);
  }
  return response.json();
}

// Current bid for every item in ONE request, used for the first page load
// and for sorting. Needs Alex to add the get_catalog_prices() function.
// Until then this returns an empty map; the live prices still fill in
// from the browser right after the page loads.
async function getCurrentBids(): Promise<Map<string, number>> {
  const bids = new Map<string, number>();
  try {
    const { base, key } = supabaseConfig();
    const response = await fetch(`${base}/rest/v1/rpc/get_catalog_prices`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: "{}",
      cache: "no-store",
    });
    if (!response.ok) return bids;
    const rows = (await response.json()) as { item_id: string; highest_bid: number | null }[];
    for (const row of rows) {
      if (row.highest_bid !== null) bids.set(row.item_id, Number(row.highest_bid));
    }
  } catch {
    // Fall back to minimum bids.
  }
  return bids;
}

const money = (amount: number) =>
  Number(amount).toLocaleString("en-US", { style: "currency", currency: "USD" });

// Keeps the chosen category when you change the sort, and vice versa.
function catalogHref(category: string | undefined, sort: SortKey) {
  const params = new URLSearchParams();
  if (category) params.set("category", category);
  if (sort !== "newest") params.set("sort", sort);
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

function ItemCard({ item }: { item: Item }) {
  const photo = Array.isArray(item.image_urls) ? item.image_urls[0] : undefined;
  const photoUrl = photo ? catalogItemPhotoUrl(photo) : undefined;

  return (
    <Link
      href={`/items/${item.id}`}
      className="flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white hover:shadow-md"
    >
      <div className="aspect-square w-full bg-slate-200">
        {photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoUrl} alt={item.title} loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <div
            aria-hidden="true"
            className="flex h-full w-full items-center justify-center text-6xl font-semibold text-[#14213d]/25"
          >
            {item.title.charAt(0)}
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        {item.category && (
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {categoryLabel(item.category)}
          </p>
        )}
        <h2 className="text-lg font-semibold leading-snug text-[#14213d]">{item.title}</h2>

        <div className="mt-auto flex items-end justify-between border-t border-slate-100 pt-3">
          {/* Live: shows "Current bid" once someone bids, and updates as people bid */}
          <LiveBid itemId={item.id} minimumBid={Number(item.minimum_bid)} />
          <div className="text-right">
            <p className="text-xs text-slate-500">Retail value</p>
            <p className="text-sm font-medium text-slate-600">{money(item.retail_value)}</p>
          </div>
        </div>
        <p className="text-sm font-medium text-[#0f766e]">View &amp; bid →</p>
      </div>
    </Link>
  );
}

async function ItemGrid({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const [{ category, sort: rawSort }, items, currentBids] = await Promise.all([
    searchParams,
    getItems(),
    getCurrentBids(),
  ]);
  const sort: SortKey = rawSort && rawSort in SORTS ? (rawSort as SortKey) : "newest";

  if (items.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-slate-300 p-10 text-center text-slate-600">
        No items yet. Published items will show up here.
      </p>
    );
  }

  // The admin form's categories, plus any other category already saved on an item.
  const categories = Array.from(
    new Set<string>([
      ...ITEM_CATEGORIES,
      ...items.map((item) => item.category).filter((c): c is string => Boolean(c)),
    ]),
  );

  const priceOf = (item: Item) => currentBids.get(item.id) ?? Number(item.minimum_bid);

  const shown = items
    .filter((item) => !category || item.category === category)
    .sort((a, b) => {
      if (sort === "price-asc") return priceOf(a) - priceOf(b);
      if (sort === "price-desc") return priceOf(b) - priceOf(a);
      return 0; // newest: already ordered by the database
    });

  const chip = (active: boolean) =>
    `rounded-full border px-4 py-2 text-sm font-medium ${
      active
        ? "border-[#14213d] bg-[#14213d] text-white!"
        : "border-slate-300 bg-white text-[#14213d] hover:border-[#14213d]"
    }`;

  return (
    <>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <nav aria-label="Browse by category" className="flex flex-wrap gap-2">
          <Link href={catalogHref(undefined, sort)} className={chip(!category)}>
            All Items
          </Link>
          {categories.map((c) => (
            <Link key={c} href={catalogHref(c, sort)} className={chip(category === c)}>
              {categoryLabel(c)}
            </Link>
          ))}
        </nav>

        <nav aria-label="Sort items" className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-slate-500">Sort:</span>
          {(Object.keys(SORTS) as SortKey[]).map((key) => (
            <Link
              key={key}
              href={catalogHref(category, key)}
              className={
                sort === key
                  ? "font-semibold text-[#14213d] underline"
                  : "text-slate-600 hover:underline"
              }
            >
              {SORTS[key]}
            </Link>
          ))}
        </nav>
      </div>

      <p className="mb-6 text-slate-600">
        Showing {shown.length} of {items.length} {items.length === 1 ? "item" : "items"}
        {category ? ` in ${categoryLabel(category)}` : ""}
      </p>

      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 p-10 text-center text-slate-600">
          No items in this category yet.{" "}
          <Link href={catalogHref(undefined, sort)} className="underline">
            See all items
          </Link>
        </p>
      ) : (
        // Keeps every tile's price up to date while the page is open.
        <LivePricesProvider
          itemIds={items.map((item) => item.id)}
          initial={Object.fromEntries(currentBids)}
        >
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {shown.map((item) => (
              <ItemCard key={item.id} item={item} />
            ))}
          </div>
        </LivePricesProvider>
      )}
    </>
  );
}

function GridSkeleton() {
  return (
    <>
      <p role="status" className="mb-6 text-slate-600">Loading auction items…</p>
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, index) => (
          <div
            key={index}
            className="aspect-[3/4] animate-pulse rounded-lg border border-slate-200 bg-white"
          />
        ))}
      </div>
    </>
  );
}

export default function Home({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="min-h-screen bg-[#eef2f6]">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
        <h1 className="mb-6 text-2xl font-semibold text-[#14213d] sm:text-3xl">
          New Horizons Auction
        </h1>
        <Suspense fallback={<GridSkeleton />}>
          <ItemGrid searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}