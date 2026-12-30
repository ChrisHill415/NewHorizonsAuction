"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/supabase";
import { requestApi } from "@/lib/client-api";
import { useBidderAuth } from "./bidder-auth-provider";
import { MyBidsProvider, MyMaxBid, useMyBids } from "./my-max-bids";

const POLL_MS = 5000; // how often to check for a new price

type AuctionWindow = {
  starts_at: string | null;
  ends_at: string | null;
  server_now: string;
  phase: "unconfigured" | "upcoming" | "open" | "closed";
  finalized_at: string | null;
};

const usd = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

// "$1,500" for whole dollars, "$1,500.50" when there are cents
const usdShort = (n: number) => usd(n).replace(/\.00$/, "");

// Jane's wording for a tied bid.
const tieMessage = (n: number) => `You must beat ${usdShort(n)} to be the winning bidder.`;

// e.g. "Sun, Dec 13, 5:00 PM EST"
const eastern = (ms: number) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(ms));

// e.g. "2d 4h 05m", "3h 12m 09s", "45s"
function countdown(ms: number) {
  if (ms <= 0) return "0s";
  const t = Math.floor(ms / 1000);
  const d = Math.floor(t / 86400);
  const h = Math.floor((t % 86400) / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${h}h ${pad(m)}m`;
  if (h > 0) return `${h}h ${pad(m)}m ${pad(s)}s`;
  if (m > 0) return `${m}m ${pad(s)}s`;
  return `${s}s`;
}

type Props = { itemId: string; minimumBid: number; bidIncrement: number };

export function ItemBidBox(props: Props) {
  // Gives the box access to the signed-in bidder's own maximums.
  return (
    <MyBidsProvider>
      <BidBoxInner {...props} />
    </MyBidsProvider>
  );
}

function BidBoxInner({ itemId, minimumBid, bidIncrement }: Props) {
  const { user, loading } = useBidderAuth();
  const { bids: myBids, reload: reloadMyBids } = useMyBids();

  const [loaded, setLoaded] = useState(false);
  const [highestBid, setHighestBid] = useState<number | null>(null);
  const [auction, setAuction] = useState<AuctionWindow | null>(null);
  const [skewMs, setSkewMs] = useState(0); // server clock minus laptop clock
  const [now, setNow] = useState(() => Date.now());
  const [priceFlash, setPriceFlash] = useState(false);

  const [amount, setAmount] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const [tiedAt, setTiedAt] = useState<number | null>(null); // opens the tie pop up
  const inputRef = useRef<HTMLInputElement>(null);

  const lastPrice = useRef<number | null>(null);

  const nextMin =
    highestBid === null
      ? minimumBid
      : (Math.round(highestBid * 100) + Math.round(bidIncrement * 100)) / 100;

  // Load the current price and the auction's start/end times.
  const refresh = useCallback(async () => {
    if (!supabase) return;
    const [price, win] = await Promise.all([
      supabase.rpc("get_bid_price", { p_item_id: itemId }),
      supabase.rpc("get_auction_window"),
    ]);

    if (!price.error) {
      const raw = price.data?.[0]?.highest_bid;
      const value = raw == null ? null : Number(raw);
      // Briefly highlight the price when someone else bids.
      if (lastPrice.current !== null && value !== null && value !== lastPrice.current) {
        setPriceFlash(true);
        setTimeout(() => setPriceFlash(false), 1500);
      }
      lastPrice.current = value;
      setHighestBid(value);
    }

    if (!win.error && win.data?.[0]) {
      const w = win.data[0] as AuctionWindow;
      setAuction(w);
      setSkewMs(Date.parse(w.server_now) - Date.now());
    }
    setLoaded(true);
  }, [itemId]);

  // LIVE PRICES: check every 5 seconds while the tab is visible,
  // and right away when the bidder comes back to the tab.
  useEffect(() => {
    const initialRefresh = window.setTimeout(() => void refresh(), 0);
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    const onReturn = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.clearTimeout(initialRefresh);
      clearInterval(poll);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [refresh]);

  // COUNTDOWN: tick once a second.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  // Work out the phase from the clock so the page flips exactly at
  // opening/closing time. The database still decides if a bid counts.
  const serverNow = now + skewMs;
  const startsAt = auction?.starts_at ? Date.parse(auction.starts_at) : null;
  const endsAt = auction?.ends_at ? Date.parse(auction.ends_at) : null;
  let phase: AuctionWindow["phase"] = auction?.phase ?? "unconfigured";
  if (startsAt && endsAt && phase !== "unconfigured") {
    if (auction?.finalized_at || serverNow >= endsAt) phase = "closed";
    else if (serverNow < startsAt) phase = "upcoming";
    else phase = "open";
  }

  // When the auction opens or closes, reload once to get the latest state.
  const lastPhase = useRef<string | null>(null);
  useEffect(() => {
    if (!auction) return;
    if (lastPhase.current !== null && lastPhase.current !== phase) void refresh();
    lastPhase.current = phase;
  }, [phase, auction, refresh]);

  // Pop up for a tied bid. The same words stay on the page after it closes.
  function showTie(price: number) {
    setTiedAt(price);
    setMessage({ ok: false, text: tieMessage(price) });
  }

  async function placeBid(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    setMessage(null);
    const text = amount.trim().replace(/[$,]/g, "");
    if (!/^\d+(\.\d{1,2})?$/.test(text)) {
      return setMessage({ ok: false, text: "Enter a dollar amount, like 250 or 250.50." });
    }
    const dollars = Number(text);
    // Typed exactly the current price, and someone else holds it.
    if (dollars === highestBid && myBids[itemId]?.outcome !== "leading") return showTie(dollars);
    if (dollars < nextMin) {
      return setMessage({ ok: false, text: `Your bid must be at least ${usd(nextMin)}.` });
    }
    if (!supabase) return setMessage({ ok: false, text: "Bidding is unavailable." });

    setPending(true);
    const { error } = await supabase.rpc("place_bid", {
      p_item_id: itemId,
      p_amount: dollars,
    });

    if (error) {
      setPending(false);
      const m = error.message ?? "";
      const min = m.match(/at least\s+\$?([\d.,]+)/i);
      // Someone else reached this exact price a moment earlier.
      const required = min ? Number(min[1].replace(/,/g, "")) : null;
      if (required !== null && Math.round((required - dollars) * 100) === Math.round(bidIncrement * 100)) {
        showTie(dollars);
      } else setMessage({
        ok: false,
        text:
          error.code === "42501" ? "Please sign in to place a bid."
          : required !== null ? `Someone just bid. Your bid must be at least ${usd(required)}.`
          : /previous maximum/i.test(m) ? "Enter a maximum higher than your last one."
          : /closed/i.test(m) ? "Bidding has closed."
          : /not started/i.test(m) ? "Bidding hasn't opened yet."
          : /schedule is unavailable/i.test(m) ? "The auction dates haven't been set yet."
          : "Your bid couldn't be placed. Please try again.",
      });
    } else {
      // The database already recorded the event atomically with the bid.
      // Nudge delivery now; scheduled processing also handles retries/closing.
      void requestApi('/api/notifications/process', { method: 'POST', authenticated: true }).catch(() => {});
      setAmount("");
      // The bid was accepted, but it may not be winning: ask where we stand.
      const mine = (await reloadMyBids())?.[itemId];
      setPending(false);
      if (!mine) {
        setMessage({ ok: true, text: `Maximum of ${usd(dollars)} submitted. Check My bids to see if you are winning.` });
      } else if (mine.outcome !== "outbid") {
        setMessage({
          ok: true,
          text: `Maximum of ${usd(dollars)} submitted. We'll bid for you only as needed to keep you on top.`,
        });
      } else if (mine.currentCents === mine.maxCents) {
        // Behind, with the price exactly at our maximum: an earlier bidder has
        // the same maximum. If theirs were higher, the price would be too.
        showTie(mine.currentCents / 100);
      } else {
        setMessage({
          ok: false,
          text: `Your maximum of ${usd(dollars)} was submitted, but another bidder's maximum is higher. The current bid is ${usd(mine.currentCents / 100)}.`,
        });
      }
    }
    void refresh();
  }

  return (
    <section className="my-4 grid gap-4 rounded-xl border border-slate-200 bg-white p-5">
      {/* Price */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm text-slate-500">
            {highestBid === null ? "Starting bid" : "Current bid"}
          </p>
          <p
            aria-live="polite"
            className={`text-3xl font-bold transition-colors ${
              priceFlash ? "text-amber-600" : "text-[#0f766e]"
            }`}
          >
            {loaded ? usd(highestBid ?? minimumBid) : "…"}
          </p>
        </div>
        <p className="flex items-center gap-1.5 text-xs text-slate-500">
          <span className="h-2 w-2 animate-pulse rounded-full bg-green-500" />
          Live
        </p>
      </div>

      {/* The signed-in bidder's own maximum (hidden when signed out) */}
      <MyMaxBid itemId={itemId} />

      {/* Countdown / opens soon / closed */}
      {loaded && (
        <PhaseBanner phase={phase} startsAt={startsAt} endsAt={endsAt} serverNow={serverNow} />
      )}

      {/* Bid form: only while bidding is open */}
      {!loaded ? (
        <p role="status" className="text-slate-500">Loading bidding details…</p>
      ) : phase !== "open" ? null : loading ? (
        <p className="text-slate-500">Checking your sign-in…</p>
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
            <span className="block text-sm font-normal text-slate-500">
              Enter {usd(nextMin)} or more. Bids go up by {usd(bidIncrement)}. We bid only as much as needed to keep you
              in the lead, never more than your maximum.
            </span>
          </label>
          <input
            ref={inputRef}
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
          <Link href="/#how-to-bid" className="text-sm">How bidding works</Link>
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

      {tiedAt !== null && (
        <TiePopup
          price={tiedAt}
          nextBid={(Math.round(tiedAt * 100) + Math.round(bidIncrement * 100)) / 100}
          onClose={() => {
            setTiedAt(null);
            inputRef.current?.focus();
          }}
        />
      )}
    </section>
  );
}

function TiePopup({ price, nextBid, onClose }: { price: number; nextBid: number; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="tie-title"
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl bg-white p-6 text-center text-[#14213d] shadow-xl backdrop:bg-black/60"
    >
      <h2 id="tie-title" className="text-xl font-bold leading-snug">{tieMessage(price)}</h2>
      <p className="mt-3 text-slate-600">
        Another bidder reached {usdShort(price)} first. The lowest amount you can enter now is {usdShort(nextBid)}.
      </p>
      <button type="button" className="auction-button mt-5 w-full" onClick={() => ref.current?.close()}>
        OK
      </button>
    </dialog>
  );
}

function PhaseBanner({
  phase,
  startsAt,
  endsAt,
  serverNow,
}: {
  phase: string;
  startsAt: number | null;
  endsAt: number | null;
  serverNow: number;
}) {
  const base = "rounded-lg px-4 py-3 font-semibold";

  if (phase === "upcoming" && startsAt) {
    return (
      <p className={`${base} bg-sky-50 text-sky-800`}>
        Bidding opens soon: {eastern(startsAt)}
        <span className="block text-sm font-normal tabular-nums">
          Opens in {countdown(startsAt - serverNow)}
        </span>
      </p>
    );
  }

  if (phase === "open" && endsAt) {
    const lastHour = endsAt - serverNow < 60 * 60 * 1000;
    return (
      <p className={`${base} ${lastHour ? "bg-orange-50 text-orange-800" : "bg-green-50 text-green-800"}`}>
        Closes in <span className="tabular-nums">{countdown(endsAt - serverNow)}</span>
        <span className="block text-sm font-normal">{eastern(endsAt)}</span>
      </p>
    );
  }

  if (phase === "closed") {
    return <p className={`${base} bg-slate-100 text-slate-700`}>Bidding closed. Thank you for supporting New Horizons!</p>;
  }

  return <p className={`${base} bg-sky-50 text-sky-800`}>Bidding dates will be announced soon.</p>;
}
