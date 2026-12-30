"use client";

// Shows a signed-in bidder THEIR OWN maximum on each item.
// Uses Chris's /api/bids route, which checks the bidder's sign-in on the
// server and only ever returns that bidder's own maximums.
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import Link from "next/link";
import type { BidHistory } from "@/lib/auction";
import { requestApi } from "@/lib/client-api";
import { useBidderAuth } from "./bidder-auth-provider";

const POLL_MS = 15000;

type MyBid = { maxCents: number; currentCents: number; outcome: BidHistory["outcome"] };

type MyBidsValue = {
  bids: Record<string, MyBid>; // keyed by item ID
  /** Fetches the latest bids and returns them, or null if they are unavailable. */
  reload: () => Promise<Record<string, MyBid> | null>;
};

const MyBidsContext = createContext<MyBidsValue>({ bids: {}, reload: async () => null });

export function MyBidsProvider({ children }: { children: React.ReactNode }) {
  const { user } = useBidderAuth();
  const userId = user?.id ?? null;
  const [snapshot, setSnapshot] = useState<{ userId: string; bids: Record<string, MyBid> } | null>(null);

  const reload = useCallback(() => {
    if (!userId) return Promise.resolve(null);
    return requestApi<{ bids: BidHistory[] }>("/api/bids", { authenticated: true })
      .then(({ bids }) => {
        const byItem: Record<string, MyBid> = {};
        for (const bid of bids) {
          byItem[bid.item_id] = {
            maxCents: Number(bid.amount),
            currentCents: Number(bid.current_bid),
            outcome: bid.outcome,
          };
        }
        setSnapshot({ userId, bids: byItem });
        return byItem;
      })
      // Not signed in anymore, or My Bids is unavailable: just show nothing.
      .catch(() => null);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    void reload();
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, POLL_MS);
    const onReturn = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [userId, reload]);

  // Only use data that belongs to whoever is signed in right now,
  // so nothing from a previous account ever shows after switching users.
  const bids = userId && snapshot?.userId === userId ? snapshot.bids : {};

  return <MyBidsContext.Provider value={{ bids, reload }}>{children}</MyBidsContext.Provider>;
}

export const useMyBids = () => useContext(MyBidsContext);

const money = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

const STATUS: Record<BidHistory["outcome"], { text: string; className: string }> = {
  leading: { text: "You're the top bidder", className: "text-green-700" },
  outbid: { text: "You've been outbid", className: "text-red-700" },
  won: { text: "You won this item!", className: "text-green-700" },
  closed: { text: "Bidding closed", className: "text-slate-600" },
};

/** Full version for the item page. Shows nothing if signed out or no bid yet. */
export function MyMaxBid({ itemId }: { itemId: string }) {
  const mine = useMyBids().bids[itemId];
  if (!mine) return null;
  const status = STATUS[mine.outcome];

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
      <p className="text-sm text-slate-600">
        Your maximum bid: <strong className="text-[#14213d]">{money(mine.maxCents)}</strong>
      </p>
      <p className={`text-sm font-semibold ${status.className}`}>{status.text}</p>
      {mine.outcome === "won" && (
        <p className="text-sm"><Link href="/bids#how-to-pay">See how to pay</Link></p>
      )}
      <p className="mt-1 text-xs text-slate-500">Only you can see your maximum.</p>
    </div>
  );
}

/** Small version for catalog tiles. */
export function MyMaxBidBadge({ itemId }: { itemId: string }) {
  const mine = useMyBids().bids[itemId];
  if (!mine) return null;
  const status = STATUS[mine.outcome];

  return (
    <p className="text-xs text-slate-600">
      Your max: <strong className="text-[#14213d]">{money(mine.maxCents)}</strong>
      {" · "}
      <span className={`font-semibold ${status.className}`}>{status.text}</span>
    </p>
  );
}