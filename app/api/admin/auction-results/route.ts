import {
  authorizeApprovedAdminRead,
  jsonResponse,
} from "../items/shared";

type AuctionResult = {
  auction_id: string;
  item_id: string;
  item_title: string;
  winning_bidder_id: string | null;
  winner_display_name: string | null;
  final_price: string | null;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseMoney(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const amount = String(value);
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount)) return null;
  const numericAmount = Number(amount);
  return Number.isFinite(numericAmount) &&
    numericAmount > 0 &&
    numericAmount <= 1_000_000
    ? amount
    : null;
}

function parseResults(data: unknown, auctionId: string): AuctionResult[] {
  if (!Array.isArray(data)) {
    throw new Error("The results reader returned an invalid response.");
  }

  return data.map((row) => {
    if (
      !isRecord(row) ||
      row.auction_id !== auctionId ||
      typeof row.item_id !== "string" ||
      !uuidPattern.test(row.item_id) ||
      typeof row.item_title !== "string" ||
      !row.item_title.trim() ||
      (row.winning_bidder_id !== null &&
        (typeof row.winning_bidder_id !== "string" ||
          !uuidPattern.test(row.winning_bidder_id))) ||
      (row.winner_display_name !== null &&
        typeof row.winner_display_name !== "string")
    ) {
      throw new Error("The results reader returned a malformed row.");
    }

    const unsold = row.winning_bidder_id === null;
    const finalPrice = unsold ? null : parseMoney(row.final_price);
    if (
      (unsold && (row.winner_display_name !== null || row.final_price !== null)) ||
      (!unsold && finalPrice === null)
    ) {
      throw new Error("The results reader returned an inconsistent outcome.");
    }

    return {
      auction_id: auctionId,
      item_id: row.item_id,
      item_title: row.item_title,
      winning_bidder_id: row.winning_bidder_id,
      winner_display_name: row.winner_display_name,
      final_price: finalPrice,
    };
  });
}

export async function GET(request: Request) {
  const authorization = await authorizeApprovedAdminRead(request);
  if (!authorization.ok) return authorization.response;

  const requestedAuctionId = new URL(request.url).searchParams.get("auctionId");
  if (!requestedAuctionId || !uuidPattern.test(requestedAuctionId)) {
    return jsonResponse(
      { message: "A valid auction cycle ID is required." },
      400,
    );
  }
  const auctionId = requestedAuctionId.toLowerCase();

  try {
    const { data, error } = await authorization.client.rpc(
      "admin_auction_results",
      { p_auction_id: auctionId },
    );

    if (error) {
      console.error("Could not load finalized auction results.", error);
      if (error.code === "PT409") {
        return jsonResponse(
          { message: "Finalized results are not available for this auction." },
          409,
        );
      }
      if (error.code === "42501") {
        return jsonResponse(
          { message: "Approved admin access is required to view results." },
          403,
        );
      }
      if (error.code === "PGRST202") {
        return jsonResponse(
          {
            message:
              "The proposed approved-admin results reader is not installed. No results were read.",
          },
          503,
        );
      }
      return jsonResponse(
        { message: "Finalized auction results could not be loaded." },
        503,
      );
    }

    return jsonResponse(
      { auctionId, results: parseResults(data, auctionId) },
      200,
    );
  } catch (error) {
    console.error("Auction results lookup failed.", error);
    return jsonResponse(
      { message: "Finalized auction results could not be verified." },
      503,
    );
  }
}
