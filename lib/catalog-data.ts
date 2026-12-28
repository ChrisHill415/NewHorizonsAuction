// Server-side catalog data shared by the Home and Auctions pages.
import type { CatalogPriceRow } from "@/lib/fundraising";
import { normalizeSupabaseUrl } from "@/supabase-url";
import { catalogItemPhotoUrl } from "@/item-photos";

export type Item = {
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

export type AuctionWindow = {
  starts_at: string | null;
  ends_at: string | null;
  server_now: string;
  phase: "unconfigured" | "upcoming" | "open" | "closed";
  finalized_at: string | null;
};

// Friendly names shown to bidders. The keys must match the category
// values saved on items (from item-categories.ts).
const CATEGORY_LABELS: Record<string, string> = {
  "Stallion breeding": "Stallion Breedings",
  Saddle: "Saddles",
  "Tack & Gear": "Tack & Gear",
  "Other item": "Other Items",
};

export const categoryLabel = (value: string) => CATEGORY_LABELS[value] ?? value;

function supabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase environment variables.");
  return { base: normalizeSupabaseUrl(url), key };
}

export async function getItems(): Promise<Item[]> {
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

// Every item's price in ONE request (Alex's get_catalog_prices).
// Returns null if it's unavailable, so a failed request never looks like "$0 raised".
export async function getCatalogPrices(): Promise<CatalogPriceRow[] | null> {
  try {
    const { base, key } = supabaseConfig();
    const response = await fetch(`${base}/rest/v1/rpc/get_catalog_prices`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: "{}",
      cache: "no-store",
    });
    if (!response.ok) return null;
    return (await response.json()) as CatalogPriceRow[];
  } catch {
    return null;
  }
}

/** Current bid by item ID. Items with no bids are left out. */
export async function getCurrentBids(): Promise<Map<string, number>> {
  const bids = new Map<string, number>();
  for (const row of (await getCatalogPrices()) ?? []) {
    if (row.highest_bid !== null) bids.set(row.item_id, Number(row.highest_bid));
  }
  return bids;
}

/** The auction's start/end times (Alex's get_auction_window), or null. */
export async function getAuctionWindow(): Promise<AuctionWindow | null> {
  try {
    const { base, key } = supabaseConfig();
    const response = await fetch(`${base}/rest/v1/rpc/get_auction_window`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: "{}",
      cache: "no-store",
    });
    if (!response.ok) return null;
    const rows = (await response.json()) as AuctionWindow[];
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

export const firstPhoto = (item: Item) => {
  const photo = Array.isArray(item.image_urls) ? item.image_urls[0] : undefined;
  return photo ? catalogItemPhotoUrl(photo) : undefined;
};

/** e.g. "Monday, December 7 at 9:00 AM EST" */
export function formatEasternLong(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso)).replace(/, (\d{1,2}:)/, " at $1");
}
