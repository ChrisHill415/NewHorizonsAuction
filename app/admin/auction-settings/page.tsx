"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/supabase";
import { AUCTION_SCHEDULE_EDIT_ENABLED } from "@/auction-settings";
import { useBidderAuth } from "../../components/bidder-auth-provider";

type AuctionPhase = "unconfigured" | "closed" | "upcoming" | "open";

type AuctionWindow = {
  starts_at: string | null;
  ends_at: string | null;
  server_now: string;
  phase: AuctionPhase;
  finalized_at: string | null;
  auction_id: string | null;
};

type ApiResult = {
  auctionWindow?: AuctionWindow;
  message?: string;
};

type ScheduleDraft = {
  startsAt: string;
  endsAt: string;
  startChoice: string;
  endChoice: string;
};

const easternInputFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const easternDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "long",
  year: "numeric",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

function getEasternParts(date: Date): Record<string, string> {
  return Object.fromEntries(
    easternInputFormatter
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
}

function formatEasternInput(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = getEasternParts(date);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function localWallTime(value: string): number | null {
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/,
  );
  if (!match) return null;

  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const wallTime = Date.UTC(year, month - 1, day, hour, minute);
  const date = new Date(wallTime);

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute
  ) {
    return null;
  }
  return wallTime;
}

function easternCandidates(value: string): number[] | null {
  const wallTime = localWallTime(value);
  if (wallTime === null) return null;

  const possibleOffsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    const probe = new Date(wallTime + hours * 60 * 60 * 1000);
    const parts = getEasternParts(probe);
    const representedAsUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
    );
    possibleOffsets.add(representedAsUtc - probe.getTime());
  }

  return [...possibleOffsets]
    .map((offset) => wallTime - offset)
    .filter((instant) => {
      const parts = getEasternParts(new Date(instant));
      return (
        `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}` ===
        value
      );
    })
    .sort((a, b) => a - b);
}

function formatEasternOffset(instant: number): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    timeZoneName: "short",
  })
    .formatToParts(new Date(instant))
    .find((part) => part.type === "timeZoneName")?.value ?? "Eastern Time";
}

function localTimeError(
  value: string,
  candidates: number[] | null,
  choice: string,
): string | null {
  if (!value) return "Enter a date and time.";
  if (candidates === null) return "Enter a valid local date and time.";
  if (candidates.length === 0) {
    return "This local time does not exist in Eastern Time because of the daylight-saving transition.";
  }
  if (candidates.length > 1 && !choice) {
    return "Choose the intended daylight-saving-time occurrence.";
  }
  return null;
}

function selectedInstant(candidates: number[], choice: string): string {
  const instant =
    candidates.length === 1
      ? candidates[0]
      : candidates.find((candidate) => String(candidate) === choice);
  if (instant === undefined) {
    throw new Error("Choose which Eastern Time occurrence to use.");
  }
  return new Date(instant).toISOString();
}

const phaseLabels: Record<AuctionPhase, string> = {
  unconfigured: "Unconfigured",
  upcoming: "Upcoming",
  open: "Open",
  closed: "Closed",
};

function formatEasternDate(value: string | null): string {
  if (!value) return "Not configured";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Unavailable"
    : easternDateFormatter.format(date);
}

export default function AuctionSettingsPage() {
  const { user, loading: authLoading } = useBidderAuth();
  const [loadedSchedule, setLoadedSchedule] = useState<{
    userId: string;
    auctionWindow: AuctionWindow;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [scheduleDraft, setScheduleDraft] = useState<ScheduleDraft | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [messageForUser, setMessageForUser] = useState<{
    userId: string | null;
    text: string;
  } | null>(null);

  const currentMessage =
    messageForUser?.userId === (user?.id ?? null) ? messageForUser.text : null;
  const auctionWindow =
    loadedSchedule && user && loadedSchedule.userId === user.id
      ? loadedSchedule.auctionWindow
      : null;
  const pageLoading = authLoading || (Boolean(user) && loading);
  const startCandidates = scheduleDraft
    ? easternCandidates(scheduleDraft.startsAt)
    : null;
  const endCandidates = scheduleDraft
    ? easternCandidates(scheduleDraft.endsAt)
    : null;
  const startInputError = scheduleDraft
    ? localTimeError(
        scheduleDraft.startsAt,
        startCandidates,
        scheduleDraft.startChoice,
      )
    : null;
  const endInputError = scheduleDraft
    ? localTimeError(
        scheduleDraft.endsAt,
        endCandidates,
        scheduleDraft.endChoice,
      )
    : null;
  const scheduleCanBeEdited =
    Boolean(auctionWindow?.starts_at) &&
    !auctionWindow?.finalized_at &&
    Date.parse(auctionWindow?.server_now ?? "") <
      Date.parse(auctionWindow?.starts_at ?? "");

  async function saveSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !user ||
      !loadedSchedule ||
      loadedSchedule.userId !== user.id ||
      !scheduleDraft ||
      !AUCTION_SCHEDULE_EDIT_ENABLED ||
      !scheduleCanBeEdited ||
      startInputError ||
      endInputError ||
      !startCandidates ||
      !endCandidates
    ) {
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      if (!supabase) {
        throw new Error("Supabase is not configured in this environment.");
      }
      const { data, error } = await supabase.auth.getSession();
      if (error || !data.session) {
        throw new Error("Your session has expired. Please sign in again.");
      }
      const response = await fetch("/api/admin/auction-settings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          expectedStartsAt: loadedSchedule.auctionWindow.starts_at,
          expectedEndsAt: loadedSchedule.auctionWindow.ends_at,
          startsAt: selectedInstant(startCandidates, scheduleDraft.startChoice),
          endsAt: selectedInstant(endCandidates, scheduleDraft.endChoice),
        }),
      });
      if (response.redirected) {
        throw new Error(`The schedule update was redirected to ${response.url}.`);
      }
      if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
        throw new Error(`The schedule API returned a non-JSON response (HTTP ${response.status}).`);
      }
      let result: ApiResult;
      try {
        result = (await response.json()) as ApiResult;
      } catch {
        throw new Error(
          `The schedule API returned invalid JSON (HTTP ${response.status}).`,
        );
      }
      if (!response.ok) {
        throw new Error(result.message ?? "The schedule could not be saved.");
      }
      if (!result.auctionWindow) {
        throw new Error("The updated schedule response was incomplete.");
      }
      setLoadedSchedule({
        userId: user.id,
        auctionWindow: result.auctionWindow,
      });
      setScheduleDraft({
        startsAt: formatEasternInput(result.auctionWindow.starts_at),
        endsAt: formatEasternInput(result.auctionWindow.ends_at),
        startChoice: "",
        endChoice: "",
      });
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : "The auction schedule could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (authLoading) return;
    if (!user) return;

    let active = true;
    const userId = user.id;
    const client = supabase;

    async function loadSchedule() {
      setLoading(true);
      setMessageForUser(null);
      setSaveError(null);

      try {
        if (!client) {
          throw new Error("Supabase is not configured in this environment.");
        }

        const { data, error } = await client.auth.getSession();
        if (error || !data.session) {
          throw new Error("Your session has expired. Please sign in again.");
        }

        const requestUrl = new URL(
          "/api/admin/auction-settings",
          window.location.origin,
        );
        const response = await fetch(requestUrl, {
          headers: {
            Authorization: `Bearer ${data.session.access_token}`,
          },
          cache: "no-store",
        });
        if (response.redirected) {
          throw new Error(
            `The auction settings request was redirected to ${response.url}.`,
          );
        }

        const contentType = response.headers.get("content-type") ?? "";
        if (!contentType.toLowerCase().includes("application/json")) {
          throw new Error(
            `The auction settings API returned a non-JSON response (HTTP ${response.status}, ${contentType || "unknown content type"}). Check that ${requestUrl.pathname} is registered and the development server is current.`,
          );
        }

        let result: ApiResult;
        try {
          result = (await response.json()) as ApiResult;
        } catch {
          throw new Error(
            `The auction settings API returned invalid JSON (HTTP ${response.status}).`,
          );
        }
        if (!response.ok) {
          throw new Error(
            result.message ?? "The auction schedule could not be loaded.",
          );
        }
        if (!result.auctionWindow) {
          throw new Error("The auction schedule response was incomplete.");
        }
        if (!active) return;
        setLoadedSchedule({ userId, auctionWindow: result.auctionWindow });
        setScheduleDraft({
          startsAt: formatEasternInput(result.auctionWindow.starts_at),
          endsAt: formatEasternInput(result.auctionWindow.ends_at),
          startChoice: "",
          endChoice: "",
        });
        setMessageForUser(null);
      } catch (error) {
        if (!active) return;
        setMessageForUser({
          userId,
          text:
            error instanceof Error
              ? error.message
              : "The auction schedule could not be loaded.",
        });
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadSchedule();
    return () => {
      active = false;
    };
  }, [authLoading, user]);

  const accessMessage = authLoading
    ? "Checking your sign-in status…"
    : !user
      ? "Sign in with an approved admin account to view auction settings."
      : currentMessage;

  return (
    <main className="mx-auto mb-16 w-full max-w-5xl px-4 sm:px-6">
      <header className="page-heading !mx-0 !max-w-none !px-0">
        <p>Auction settings</p>
        <span>Approved-admin schedule editor · saving disabled pending tests</span>
      </header>

      <div className="mb-6">
        <Link
          className="text-sm font-semibold text-slate-700 underline underline-offset-4"
          href="/admin/items"
        >
          Back to item management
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

      {pageLoading && user && (
        <p className="muted" role="status">
          Loading the current auction schedule…
        </p>
      )}

      {!pageLoading && auctionWindow && user && !currentMessage && (
        <div className="space-y-6">
          <section
            aria-labelledby="schedule-heading"
            className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm sm:p-7"
          >
            <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h1
                  className="font-serif text-2xl font-semibold text-stone-950"
                  id="schedule-heading"
                >
                  Shared auction window
                </h1>
                <p className="mt-2 text-sm text-stone-600">
                  Times are shown in Eastern Time
                  {" ("}America/New_York{")"}.
                </p>
              </div>
              <div className="min-w-36 rounded-lg bg-stone-100 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                  Auction phase
                </p>
                <p className="mt-1 text-lg font-semibold text-stone-950">
                  {phaseLabels[auctionWindow.phase]}
                </p>
              </div>
            </div>

            {auctionWindow.phase === "unconfigured" ? (
              <p className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                The shared auction schedule is not configured.
              </p>
            ) : (
              <dl className="mt-7 grid gap-5 sm:grid-cols-2">
                <div className="rounded-lg border border-stone-200 p-4">
                  <dt className="text-sm font-medium text-stone-600">
                    Starts
                  </dt>
                  <dd className="mt-2 font-semibold text-stone-950">
                    {formatEasternDate(auctionWindow.starts_at)}
                  </dd>
                </div>
                <div className="rounded-lg border border-stone-200 p-4">
                  <dt className="text-sm font-medium text-stone-600">
                    Ends
                  </dt>
                  <dd className="mt-2 font-semibold text-stone-950">
                    {formatEasternDate(auctionWindow.ends_at)}
                  </dd>
                </div>
              </dl>
            )}

            <dl className="mt-5 grid gap-5 border-t border-stone-200 pt-5 sm:grid-cols-2">
              <div>
                <dt className="text-sm font-medium text-stone-600">
                  Finalized
                </dt>
                <dd className="mt-1 font-semibold text-stone-950">
                  {auctionWindow.finalized_at ? "Yes" : "No"}
                </dd>
                {auctionWindow.finalized_at && (
                  <p className="mt-1 text-sm text-stone-600">
                    {formatEasternDate(auctionWindow.finalized_at)}
                  </p>
                )}
              </div>
              <div>
                <dt className="text-sm font-medium text-stone-600">
                  Schedule checked
                </dt>
                <dd className="mt-1 text-sm text-stone-700">
                  {formatEasternDate(auctionWindow.server_now)}
                </dd>
              </div>
            </dl>
          </section>

          <section
            aria-labelledby="schedule-update-heading"
            className="rounded-xl border border-stone-200 bg-stone-50 p-5 sm:p-7"
          >
            <h2
              className="font-serif text-xl font-semibold text-stone-950"
              id="schedule-update-heading"
            >
              Schedule updates
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-stone-700">
              Schedule times are entered as Eastern Time in
              {" ("}America/New_York{")"}. Nonexistent spring-forward times
              are rejected; ambiguous fall-back times require an explicit
              daylight-saving-time choice. Saving remains disabled until the
              proposed database function passes isolated-database review and
              concurrency tests. The existing{" "}
              <code className="rounded bg-white px-1 py-0.5">
                reset_auction()
              </code>{" "}
              operation archives a finalized cycle and creates a new one; it
              is not used for schedule edits here.
            </p>
            {scheduleDraft && auctionWindow?.starts_at && (
              <form className="mt-5 space-y-5" onSubmit={saveSchedule}>
                {saveError && (
                  <p className="notice notice-error" role="alert">
                    {saveError}
                  </p>
                )}
                {(
                  [
                    {
                      key: "startsAt",
                      choiceKey: "startChoice",
                      label: "Auction starts",
                      value: scheduleDraft.startsAt,
                      candidates: startCandidates,
                      error: startInputError,
                    },
                    {
                      key: "endsAt",
                      choiceKey: "endChoice",
                      label: "Auction ends",
                      value: scheduleDraft.endsAt,
                      candidates: endCandidates,
                      error: endInputError,
                    },
                  ] as const
                ).map((field) => (
                  <div className="max-w-xl" key={field.key}>
                    <label
                      className="block text-sm font-medium text-stone-700"
                      htmlFor={field.key}
                    >
                      {field.label} (America/New_York)
                    </label>
                    <input
                      className="mt-1 min-h-11 w-full rounded-md border border-stone-300 bg-white px-3 text-stone-950"
                      disabled={!scheduleCanBeEdited || saving}
                      id={field.key}
                      onChange={(event) =>
                        setScheduleDraft((current) =>
                          current
                            ? {
                                ...current,
                                [field.key]: event.target.value,
                                [field.choiceKey]: "",
                              }
                            : current,
                        )
                      }
                      type="datetime-local"
                      value={field.value}
                      aria-invalid={Boolean(field.error)}
                      aria-describedby={`${field.key}-help`}
                    />
                    <p
                      className={`mt-1 text-sm ${field.error ? "text-red-700" : "text-stone-600"}`}
                      id={`${field.key}-help`}
                    >
                      {field.error ?? "Displayed and interpreted in Eastern Time."}
                    </p>
                    {field.candidates && field.candidates.length > 1 && (
                      <label className="mt-2 block text-sm text-stone-700">
                        Daylight-saving occurrence
                        <select
                          className="mt-1 min-h-11 w-full rounded-md border border-stone-300 bg-white px-3"
                          disabled={!scheduleCanBeEdited || saving}
                          onChange={(event) =>
                            setScheduleDraft((current) =>
                              current
                                ? {
                                    ...current,
                                    [field.choiceKey]: event.target.value,
                                  }
                                : current,
                            )
                          }
                          value={scheduleDraft[field.choiceKey]}
                        >
                          <option value="">Choose an occurrence</option>
                          {field.candidates.map((candidate) => (
                            <option key={candidate} value={String(candidate)}>
                              {formatEasternOffset(candidate)} —{" "}
                              {new Date(candidate).toISOString()}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                ))}
                <button
                  className="inline-flex min-h-11 cursor-not-allowed items-center justify-center rounded-lg bg-stone-300 px-5 py-2.5 text-sm font-semibold text-stone-600"
                  disabled={
                    !AUCTION_SCHEDULE_EDIT_ENABLED ||
                    !scheduleCanBeEdited ||
                    saving ||
                    Boolean(startInputError) ||
                    Boolean(endInputError)
                  }
                  type="submit"
                >
                  {saving ? "Saving…" : "Save schedule (disabled)"}
                </button>
              </form>
            )}
            <p className="mt-3 text-xs text-stone-600">
              Draft field edits stay in this browser. The schedule remains
              unchanged; the server also rejects saves while its independent
              feature gate is off.
            </p>
          </section>
        </div>
      )}
    </main>
  );
}
