"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "@/supabase";

// Fast path: one request for every price (Alex's get_catalog_prices).
// Fallback: one get_bid_price request per item, checked less often.
const FAST_POLL_MS = 5000;
const FALLBACK_POLL_MS = 15000;

type Prices = Record<string, number | null>;

const PricesContext = createContext<Prices>({});

async function readAllPrices(itemIds: string[], useFallback: { current: boolean }): Promise<Prices | null> {
  if (!supabase) return null;

  if (!useFallback.current) {
    const { data, error } = await supabase.rpc("get_catalog_prices");
    if (!error && Array.isArray(data)) {
      const prices: Prices = {};
      for (const row of data as { item_id: string; highest_bid: number | string | null }[]) {
        prices[row.item_id] = row.highest_bid == null ? null : Number(row.highest_bid);
      }
      return prices;
    }
    // Function not installed yet: switch to one request per item.
    useFallback.current = true;
  }

  const prices: Prices = {};
  // 10 at a time so a big catalog doesn't flood Supabase.
  for (let i = 0; i < itemIds.length; i += 10) {
    const batch = itemIds.slice(i, i + 10);
    const results = await Promise.all(
      batch.map((id) => supabase!.rpc("get_bid_price", { p_item_id: id })),
    );
    results.forEach(({ data, error }, index) => {
      if (error) return;
      const raw = (data as { highest_bid: number | string | null }[] | null)?.[0]?.highest_bid;
      prices[batch[index]] = raw == null ? null : Number(raw);
    });
  }
  return prices;
}

export function LivePricesProvider({
  itemIds,
  initial,
  children,
}: {
  itemIds: string[];
  initial: Prices;
  children: React.ReactNode;
}) {
  const [prices, setPrices] = useState<Prices>(initial);
  const useFallback = useRef(false);
  const idsKey = itemIds.join(",");

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const ids = idsKey ? idsKey.split(",") : [];

    async function load() {
      if (document.visibilityState === "visible") {
        const next = await readAllPrices(ids, useFallback).catch(() => null);
        if (!cancelled && next) setPrices((old) => ({ ...old, ...next }));
      }
      if (!cancelled) {
        timer = setTimeout(load, useFallback.current ? FALLBACK_POLL_MS : FAST_POLL_MS);
      }
    }

    void load();
    const onReturn = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(timer);
        void load();
      }
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [idsKey]);

  return <PricesContext.Provider value={prices}>{children}</PricesContext.Provider>;
}

const money = (amount: number) =>
  amount.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** "Current bid $X" once someone has bid, otherwise "Starting bid $Y". */
export function LiveBid({ itemId, minimumBid }: { itemId: string; minimumBid: number }) {
  const current = useContext(PricesContext)[itemId] ?? null;
  const [flash, setFlash] = useState(false);
  const previous = useRef(current);

  // Briefly highlight the price when it changes.
  useEffect(() => {
    if (previous.current !== current && current !== null) {
      setFlash(true);
      const t = setTimeout(() => setFlash(false), 1500);
      previous.current = current;
      return () => clearTimeout(t);
    }
    previous.current = current;
  }, [current]);

  return (
    <div>
      <p className="text-xs text-slate-500">{current === null ? "Starting bid" : "Current bid"}</p>
      <p
        aria-live="polite"
        className={`text-xl font-semibold transition-colors duration-500 ${
          flash ? "text-amber-600" : "text-[#0f766e]"
        }`}
      >
        {money(current ?? minimumBid)}
      </p>
    </div>
  );
}
/** One-line version for the catalog tiles: "Current Bid: $X" / "Starting Bid: $Y". */
export function LiveBidInline({ itemId, minimumBid }: { itemId: string; minimumBid: number }) {
  const current = useContext(PricesContext)[itemId] ?? null;
  const [flash, setFlash] = useState(false);
  const previous = useRef(current);

  useEffect(() => {
    if (previous.current !== current && current !== null) {
      setFlash(true);
      const t = setTimeout(() => setFlash(false), 1500);
      previous.current = current;
      return () => clearTimeout(t);
    }
    previous.current = current;
  }, [current]);

  return (
    <p aria-live="polite" className="text-sm text-slate-500">
      {current === null ? "Starting Bid: " : "Current Bid: "}
      <span
        className={`font-semibold transition-colors duration-500 ${
          flash ? "text-amber-600" : current === null ? "text-slate-600" : "text-[#0f766e]"
        }`}
      >
        {money(current ?? minimumBid)}
      </span>
    </p>
  );
}
