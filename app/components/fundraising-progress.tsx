"use client";

// Fundraising total and progress bar. To move it (for example to an admin
// page), render <FundraisingProgress initialTotal={...} /> there instead.
import { useEffect, useState } from "react";
import { supabase } from "@/supabase";
import { FUNDRAISING_GOAL, percentOfGoal, totalCurrentBids } from "@/lib/fundraising";

const POLL_MS = 15000;

// Whole dollars, plus cents only when there are some.
const usd = (n: number) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
  });

export function FundraisingProgress({
  initialTotal,
  goal = FUNDRAISING_GOAL,
}: {
  initialTotal: number;
  goal?: number;
}) {
  const [total, setTotal] = useState(initialTotal);

  // Same single price lookup as the catalog: one request for every item.
  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!supabase || document.visibilityState !== "visible") return;
      const { data, error } = await supabase.rpc("get_catalog_prices");
      // On an error, keep showing the last good total.
      if (!cancelled && !error && Array.isArray(data)) setTotal(totalCurrentBids(data));
    }
    const poll = setInterval(() => void load(), POLL_MS);
    const onReturn = () => void load();
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      cancelled = true;
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, []);

  const percent = percentOfGoal(total, goal);

  return (
    <section aria-labelledby="fundraising-title" className="border-b border-slate-200 bg-white px-6 py-12">
      <div className="mx-auto max-w-3xl">
        <h2 id="fundraising-title" className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
          Fundraising progress
        </h2>
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <p className="text-slate-600">
            <strong className="text-3xl font-bold tabular-nums text-[#0f766e] sm:text-4xl">{usd(total)}</strong>{" "}
            in current bids
          </p>
          <p className="text-slate-600">
            Goal: <strong className="tabular-nums text-[#050505]">{usd(goal)}</strong>
          </p>
        </div>
        <div
          role="progressbar"
          aria-labelledby="fundraising-title"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(percent, 100)}
          aria-valuetext={`${usd(total)} in current bids toward a ${usd(goal)} goal`}
          className="mt-4 h-4 overflow-hidden rounded-full bg-slate-200"
        >
          <div
            className="h-full rounded-full bg-[#0f766e] transition-[width] duration-700"
            style={{ width: `${Math.min((total * 100) / goal, 100)}%` }}
          />
        </div>
        <p className="mt-3 text-sm text-slate-600">
            {percent >= 100 ? "Goal reached, thank you! " : `${percent.toFixed(1)}% of goal reached. `}          This is the total of current bids. Payment is collected after the auction closes.
        </p>
      </div>
    </section>
  );
}
