import {
  authorizeApprovedAdminRead,
  jsonResponse,
} from "../items/shared";
import { AUCTION_SCHEDULE_EDIT_ENABLED } from "@/auction-settings";

type AuctionPhase = "unconfigured" | "closed" | "upcoming" | "open";

type AuctionWindow = {
  starts_at: string | null;
  ends_at: string | null;
  server_now: string;
  phase: AuctionPhase;
  finalized_at: string | null;
  auction_id: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function nullableTimestamp(value: unknown): value is string | null {
  return value === null || isTimestamp(value);
}

function parseAuctionWindow(data: unknown): AuctionWindow {
  if (!Array.isArray(data) || data.length !== 1 || !isRecord(data[0])) {
    throw new Error("The auction schedule response was missing or malformed.");
  }

  const [row] = data;
  const phase = row.phase;
  if (
    phase !== "unconfigured" &&
    phase !== "closed" &&
    phase !== "upcoming" &&
    phase !== "open"
  ) {
    throw new Error("The auction schedule returned an unknown phase.");
  }

  if (
    !nullableTimestamp(row.starts_at) ||
    !nullableTimestamp(row.ends_at) ||
    !isTimestamp(row.server_now) ||
    !nullableTimestamp(row.finalized_at) ||
    (row.auction_id !== null && typeof row.auction_id !== "string")
  ) {
    throw new Error("The auction schedule response was missing or malformed.");
  }

  if (
    phase !== "unconfigured" &&
    (row.starts_at === null || row.ends_at === null)
  ) {
    throw new Error("The configured auction schedule is incomplete.");
  }

  return {
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    server_now: row.server_now,
    phase,
    finalized_at: row.finalized_at,
    auction_id: row.auction_id,
  };
}

export async function GET(request: Request) {
  const authorization = await authorizeApprovedAdminRead(request);
  if (!authorization.ok) return authorization.response;

  try {
    const { data, error } =
      await authorization.client.rpc("get_auction_window");

    if (error) {
      console.error("Could not load the shared auction schedule.", error);
      return jsonResponse(
        { message: "The current auction schedule could not be loaded." },
        503,
      );
    }

    return jsonResponse({ auctionWindow: parseAuctionWindow(data) }, 200);
  } catch (error) {
    console.error("Auction schedule lookup failed.", error);
    return jsonResponse(
      { message: "The current auction schedule could not be verified." },
      503,
    );
  }
}

function isOffsetTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-](\d{2}):(\d{2}))$/,
  );
  if (!match) return false;

  const [
    ,
    yearText,
    monthText,
    dayText,
    hourText,
    minuteText,
    secondText,
    ,
    offsetHourText,
    offsetMinuteText,
  ] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const offsetHour = Number(offsetHourText ?? 0);
  const offsetMinute = Number(offsetMinuteText ?? 0);
  const wallTime = new Date(
    Date.UTC(year, month - 1, day, hour, minute, second),
  );

  return (
    Number.isFinite(Date.parse(value)) &&
    wallTime.getUTCFullYear() === year &&
    wallTime.getUTCMonth() === month - 1 &&
    wallTime.getUTCDate() === day &&
    wallTime.getUTCHours() === hour &&
    wallTime.getUTCMinutes() === minute &&
    wallTime.getUTCSeconds() === second &&
    offsetHour <= 23 &&
    offsetMinute <= 59
  );
}

export async function POST(request: Request) {
  const authorization = await authorizeApprovedAdminRead(request);
  if (!authorization.ok) return authorization.response;

  if (!AUCTION_SCHEDULE_EDIT_ENABLED) {
    return jsonResponse(
      {
        message:
          "Schedule saving is disabled until the proposed database function passes isolated-database review and concurrency tests.",
      },
      503,
    );
  }

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return jsonResponse({ message: "The schedule data must be valid JSON." }, 400);
  }

  if (!isRecord(input)) {
    return jsonResponse({ message: "The schedule data is invalid." }, 400);
  }

  const timestamps = [
    input.expectedStartsAt,
    input.expectedEndsAt,
    input.startsAt,
    input.endsAt,
  ];
  if (!timestamps.every(isOffsetTimestamp)) {
    return jsonResponse(
      {
        message:
          "Each schedule time must be a valid ISO timestamp with an explicit timezone offset.",
      },
      400,
    );
  }

  try {
    const { error } = await authorization.client.rpc(
      "admin_update_auction_schedule",
      {
        p_expected_starts_at: input.expectedStartsAt,
        p_expected_ends_at: input.expectedEndsAt,
        p_starts_at: input.startsAt,
        p_ends_at: input.endsAt,
      },
    );

    if (error) {
      console.error("Could not update the auction schedule.", error);
      const status =
        error.code === "PT409"
          ? 409
          : error.code === "42501"
            ? 403
            : error.code === "22023"
              ? 400
              : 503;
      return jsonResponse(
        {
          message:
            status === 409
              ? "The auction schedule changed or can no longer be edited. Reload and review the current schedule."
              : status === 400
                ? "The schedule times are invalid; ensure the end is after the future start."
                : status === 403
                  ? "Approved admin access is required to update the schedule."
                  : "The auction schedule could not be updated.",
        },
        status,
      );
    }

    const { data, error: windowError } =
      await authorization.client.rpc("get_auction_window");
    if (windowError) {
      console.error("Could not verify the updated auction schedule.", windowError);
      return jsonResponse(
        { message: "The updated schedule could not be verified." },
        503,
      );
    }

    return jsonResponse({ auctionWindow: parseAuctionWindow(data) }, 200);
  } catch (error) {
    console.error("Auction schedule update failed.", error);
    return jsonResponse(
      { message: "The auction schedule could not be verified after saving." },
      503,
    );
  }
}
