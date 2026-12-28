// Fundraising progress bar settings and math.

/** The auction's goal in dollars. $70,000 is a TEST goal until Jane confirms the real one. */
export const FUNDRAISING_GOAL = 70_000;

export type CatalogPriceRow = { item_id: string; highest_bid: number | string | null };

/**
 * Adds up the current highest bid on every item, in dollars.
 * Items with no bids count as zero. Uses only public prices from
 * get_catalog_prices, so nobody's private maximum is ever included.
 */
export function totalCurrentBids(rows: CatalogPriceRow[]): number {
  // Add in cents so amounts like $0.10 + $0.20 stay exact.
  return rows.reduce((cents, row) => cents + Math.round(Number(row.highest_bid ?? 0) * 100), 0) / 100;
}

/** Percent of the goal to one decimal, rounded down so 99.99% never shows as 100%. */
export function percentOfGoal(total: number, goal: number): number {
  return goal > 0 ? Math.floor((total * 1000) / goal) / 10 : 0;
}