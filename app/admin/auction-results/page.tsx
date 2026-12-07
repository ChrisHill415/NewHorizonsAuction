"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/supabase";
import { useBidderAuth } from "../../components/bidder-auth-provider";
import { buildAuctionResultsCsv } from "./csv-export";

type AuctionWindow = {
  starts_at: string | null;
  ends_at: string | null;
  server_now: string;
  phase: "unconfigured" | "closed" | "upcoming" | "open";
  finalized_at: string | null;
  auction_id: string | null;
};

type ApiResult = {
  auctionWindow?: AuctionWindow;
  message?: string;
};

type AuctionResult = {
  auction_id: string;
  item_id: string;
  item_title: string;
  winning_bidder_id: string | null;
  winner_display_name: string | null;
  final_price: string | null;
};

type ResultsApiResponse = {
  results?: AuctionResult[];
  message?: string;
};

const easternDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

function formatEasternDate(value: string | null): string {
  if (!value) return "Not configured";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Unavailable"
    : easternDateFormatter.format(date);
}

function downloadAuctionResultsCsv(
  auctionId: string,
  results: AuctionResult[],
): void {
  const csv = buildAuctionResultsCsv(results);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `auction-results-${auctionId}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export default function AuctionResultsPage() {
  const { user, loading: authLoading } = useBidderAuth();
  const [windowState, setWindowState] = useState<AuctionWindow | null>(null);
  const [results, setResults] = useState<AuctionResult[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading || !user) return;

    let active = true;
    async function loadAuctionState() {
      setLoading(true);
      setError(null);
      setWindowState(null);
      setResults(null);

      try {
        if (!supabase) {
          throw new Error("Supabase is not configured in this environment.");
        }
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (sessionError || !data.session) {
          throw new Error("Your session has expired. Please sign in again.");
        }

        const response = await fetch("/api/admin/auction-settings", {
          headers: {
            Authorization: `Bearer ${data.session.access_token}`,
          },
          cache: "no-store",
        });
        if (response.redirected) {
          throw new Error(`The auction status request was redirected to ${response.url}.`);
        }
        if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
          throw new Error(`The auction status API returned a non-JSON response (HTTP ${response.status}).`);
        }

        let result: ApiResult;
        try {
          result = (await response.json()) as ApiResult;
        } catch {
          throw new Error(`The auction status API returned invalid JSON (HTTP ${response.status}).`);
        }
        if (!response.ok) {
          throw new Error(result.message ?? "The auction status could not be loaded.");
        }
        if (!result.auctionWindow) {
          throw new Error("The auction status response was incomplete.");
        }
        const auctionWindow = result.auctionWindow;
        if (auctionWindow.finalized_at) {
          if (!auctionWindow.auction_id) {
            throw new Error("The finalized auction cycle ID is missing.");
          }
          const resultsResponse = await fetch(
            `/api/admin/auction-results?auctionId=${encodeURIComponent(auctionWindow.auction_id)}`,
            {
              headers: {
                Authorization: `Bearer ${data.session.access_token}`,
              },
              cache: "no-store",
            },
          );
          if (resultsResponse.redirected) {
            throw new Error(
              `The results request was redirected to ${resultsResponse.url}.`,
            );
          }
          if (
            !resultsResponse.headers
              .get("content-type")
              ?.toLowerCase()
              .includes("application/json")
          ) {
            throw new Error(
              `The results API returned a non-JSON response (HTTP ${resultsResponse.status}).`,
            );
          }
          let resultsPayload: ResultsApiResponse;
          try {
            resultsPayload = (await resultsResponse.json()) as ResultsApiResponse;
          } catch {
            throw new Error(
              `The results API returned invalid JSON (HTTP ${resultsResponse.status}).`,
            );
          }
          if (!resultsResponse.ok) {
            throw new Error(
              resultsPayload.message ?? "Finalized results could not be loaded.",
            );
          }
          if (!Array.isArray(resultsPayload.results)) {
            throw new Error("The results API response was incomplete.");
          }
          if (resultsPayload.results.some((row) => row.auction_id !== auctionWindow.auction_id)) {
            throw new Error("The results API returned a different auction cycle.");
          }
          if (active) setResults(resultsPayload.results);
        }
        if (active) setWindowState(auctionWindow);
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "The auction status could not be loaded.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadAuctionState();
    return () => {
      active = false;
    };
  }, [authLoading, user]);

  const accessMessage = authLoading
    ? "Checking your sign-in status…"
    : !user
      ? "Sign in with an approved admin account to view auction results."
      : error;
  const currentAuctionId = windowState?.auction_id;

  return (
    <main className="mx-auto mb-16 w-full max-w-5xl px-4 sm:px-6">
      <header className="page-heading !mx-0 !max-w-none !px-0">
        <p>Auction results</p>
        <span>Approved-admin results · read-only</span>
      </header>

      <div className="mb-6 flex flex-wrap gap-4">
        <Link
          className="text-sm font-semibold text-slate-700 underline underline-offset-4"
          href="/admin/items"
        >
          Back to item management
        </Link>
        <Link
          className="text-sm font-semibold text-slate-700 underline underline-offset-4"
          href="/admin/auction-settings"
        >
          Auction settings
        </Link>
      </div>

      {accessMessage && (
        <p
          className={`notice ${user && !authLoading ? "notice-error" : "muted"}`}
          role={user && !authLoading ? "alert" : "status"}
        >
          {accessMessage}
        </p>
      )}

      {loading && user && (
        <p className="muted" role="status">
          Checking whether this auction has finalized…
        </p>
      )}

      {!loading && windowState && user && !error && (
        <section
          aria-labelledby="results-heading"
          className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm sm:p-7"
        >
          <h1
            className="font-serif text-2xl font-semibold text-stone-950"
            id="results-heading"
          >
            Current auction
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            Results source: the current bidding flow&apos;s finalized records
            in <code>auction_internal.results</code>. Legacy
            <code> public.auction_orders</code> belongs to a separate auction
            order flow and is not used as a fallback.
          </p>

          <dl className="mt-6 grid gap-5 sm:grid-cols-2">
            <div className="rounded-lg border border-stone-200 p-4">
              <dt className="text-sm font-medium text-stone-600">
                Finalized
              </dt>
              <dd className="mt-1 font-semibold text-stone-950">
                {windowState.finalized_at ? "Yes" : "No"}
              </dd>
              {windowState.finalized_at && (
                <p className="mt-1 text-sm text-stone-600">
                  {formatEasternDate(windowState.finalized_at)}
                </p>
              )}
            </div>
            <div className="rounded-lg border border-stone-200 p-4">
              <dt className="text-sm font-medium text-stone-600">
                Auction status checked
              </dt>
              <dd className="mt-1 text-sm text-stone-700">
                {formatEasternDate(windowState.server_now)}
              </dd>
            </div>
          </dl>

          {!windowState.finalized_at ? (
            <p className="mt-6 rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950">
              No finalized results are available yet. This page does not
              trigger auction finalization.
            </p>
          ) : (
            <div className="mt-6">
              {results && currentAuctionId && (
                <button
                  className="mb-4 rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
                  onClick={() =>
                    downloadAuctionResultsCsv(currentAuctionId, results)
                  }
                  type="button"
                >
                  Export results CSV
                </button>
              )}
              {results && results.length === 0 ? (
                <p className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                  The auction is finalized, but its results reader returned no
                  item outcomes.
                </p>
              ) : (
                results && (
                  <div className="overflow-x-auto rounded-lg border border-stone-200">
                    <table className="w-full min-w-[36rem] border-collapse text-left">
                      <thead className="bg-stone-100 text-sm text-stone-700">
                        <tr>
                          <th className="px-4 py-3 font-semibold" scope="col">
                            Item
                          </th>
                          <th className="px-4 py-3 font-semibold" scope="col">
                            Winner
                          </th>
                          <th className="px-4 py-3 font-semibold" scope="col">
                            Status
                          </th>
                          <th className="px-4 py-3 text-right font-semibold" scope="col">
                            Final winning amount
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-200">
                        {results.map((result) => (
                          <tr key={result.item_id}>
                            <th className="px-4 py-4 font-medium text-stone-950" scope="row">
                              <span className="block">{result.item_title}</span>
                              <span className="mt-1 block font-mono text-xs text-stone-500">
                                Item ID: {result.item_id}
                              </span>
                            </th>
                            <td className="px-4 py-4 text-stone-800">
                              {result.winning_bidder_id ? (
                                <>
                                  <span className="block">
                                    {result.winner_display_name || "Winner"}
                                  </span>
                                  <span className="mt-1 block font-mono text-xs text-stone-500">
                                    Winner ID: {result.winning_bidder_id}
                                  </span>
                                </>
                              ) : (
                                <span className="font-medium text-stone-600">
                                  Unsold
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-4 text-stone-800">
                              {result.winning_bidder_id ? "Sold" : "Unsold"}
                            </td>
                            <td className="px-4 py-4 text-right font-semibold text-stone-950">
                              {result.final_price === null
                                ? "No winning bid"
                                : usdFormatter.format(Number(result.final_price))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              )}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
