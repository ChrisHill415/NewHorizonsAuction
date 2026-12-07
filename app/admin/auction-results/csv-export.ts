export type AuctionResultForCsv = {
  item_title: string;
  winning_bidder_id: string | null;
  winner_display_name: string | null;
  final_price: string | null;
};

const headers = [
  "Item title",
  "Winner display name",
  "Winner ID",
  "Final amount (USD)",
  "Status",
];

function protectFormulaInjection(value: string): string {
  return /^\s*[=+\-@]/u.test(value) ? `'${value}` : value;
}

function escapeCsvCell(value: string): string {
  return `"${protectFormulaInjection(value).replaceAll('"', '""')}"`;
}

export function buildAuctionResultsCsv(
  results: readonly AuctionResultForCsv[],
): string {
  const rows = results.map((result) => [
    result.item_title,
    result.winning_bidder_id
      ? result.winner_display_name || "Winner"
      : "",
    result.winning_bidder_id ?? "",
    result.final_price ?? "",
    result.winning_bidder_id ? "Sold" : "Unsold",
  ]);

  return `\uFEFF${[headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(","))
    .join("\r\n")}\r\n`;
}
