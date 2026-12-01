"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/supabase";
import { useBidderAuth } from "./bidder-auth-provider";

const usd = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

type Props = { itemId: string; minimumBid: number; bidIncrement: number };

export function ItemBidBox({ itemId, minimumBid, bidIncrement }: Props) {
  const { user, loading } = useBidderAuth();
  const [highestBid, setHighestBid] = useState<number | null>(null);
  const [amount, setAmount] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const nextMin =
    highestBid === null
      ? minimumBid
      : (Math.round(highestBid * 100) + Math.round(bidIncrement * 100)) / 100;

  const loadPrice = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.rpc("get_bid_price", { p_item_id: itemId });
    const raw = data?.[0]?.highest_bid;
    setHighestBid(raw == null ? null : Number(raw));
  }, [itemId]);

  useEffect(() => { void loadPrice(); }, [loadPrice]);

  async function placeBid(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    const text = amount.trim().replace(/[$,]/g, "");
    if (!/^\d+(\.\d{1,2})?$/.test(text)) {
      return setMessage({ ok: false, text: "Enter a dollar amount, like 250 or 250.50." });
    }
    const dollars = Number(text);
    if (dollars < nextMin) {
      return setMessage({ ok: false, text: `Your bid must be at least ${usd(nextMin)}.` });
    }
    if (!supabase) return setMessage({ ok: false, text: "Bidding is unavailable." });

    setPending(true);
    const { error } = await supabase.rpc("place_bid", {
      p_item_id: itemId,
      p_amount: dollars,
    });
    setPending(false);

    if (error) {
      const m = error.message ?? "";
      const min = m.match(/at least\s+\$?([\d.,]+)/i);
      setMessage({
        ok: false,
        text:
          error.code === "42501" ? "Please sign in to place a bid."
          : min ? `Your bid must be at least ${usd(Number(min[1].replace(/,/g, "")))}.`
          : /previous maximum/i.test(m) ? "Enter a maximum higher than your last one."
          : /closed/i.test(m) ? "Bidding has closed."
          : /not started/i.test(m) ? "Bidding hasn't opened yet."
          : "Your bid couldn't be placed. Please try again.",
      });
    } else {
      setAmount("");
      setMessage({ ok: true, text: `Maximum of ${usd(dollars)} submitted.` });
    }
    void loadPrice();
  }

    return (
    <section className="bid-box">
      <div>
        <p className="bid-box-label">
          {highestBid === null ? "Starting bid" : "Current bid"}
        </p>
        <p className="bid-box-amount">{usd(highestBid ?? minimumBid)}</p>
      </div>

      {loading ? (
        <p className="muted">Checking your sign-in…</p>
      ) : !user ? (
        <Link
          className="auction-button"
          href={`/login?next=${encodeURIComponent(`/items/${itemId}`)}`}
        >
          Sign in to bid
        </Link>
      ) : (
        <form onSubmit={placeBid} className="auction-form" noValidate>
          <label htmlFor={`max-bid-${itemId}`}>
            Maximum bid (USD)
            <span className="bid-box-hint">
              Enter {usd(nextMin)} or more. Bids go up by {usd(bidIncrement)}.
            </span>
          </label>
          <input
            id={`max-bid-${itemId}`}
            inputMode="decimal"
            autoComplete="off"
            placeholder={nextMin.toFixed(2)}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            disabled={pending}
          />
          <button className="auction-button" disabled={pending}>
            {pending ? "Placing bid…" : "Place bid"}
          </button>
        </form>
      )}

      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={message.ok ? "auction-success" : "auction-alert"}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}