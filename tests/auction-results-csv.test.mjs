import assert from "node:assert/strict";
import test from "node:test";
import { buildAuctionResultsCsv } from "../app/admin/auction-results/csv-export.ts";

test("exports synthetic sold and unsold fixtures with exact USD amounts", () => {
  const csv = buildAuctionResultsCsv([
    {
      item_title: 'Handmade "blue", vase',
      winning_bidder_id: "11111111-1111-4111-8111-111111111111",
      winner_display_name: "Alex Example",
      final_price: "123.45",
    },
    {
      item_title: "Unclaimed artwork",
      winning_bidder_id: null,
      winner_display_name: null,
      final_price: null,
    },
  ]);

  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes('"Final amount (USD)"'));
  assert.ok(csv.includes('"Handmade ""blue"", vase"'));
  assert.ok(csv.includes('"123.45","Sold"'));
  assert.ok(csv.includes('"Alex Example","11111111-1111-4111-8111-111111111111"'));
  assert.ok(csv.includes('"Unclaimed artwork","","","","Unsold"'));
  assert.ok(csv.endsWith("\r\n"));
});

test("neutralizes formula-like text before CSV quoting", () => {
  const csv = buildAuctionResultsCsv([
    {
      item_title: ' =HYPERLINK("https://example.invalid","open")',
      winning_bidder_id: "22222222-2222-4222-8222-222222222222",
      winner_display_name: "\t=1+1",
      final_price: "1",
    },
    {
      item_title: "\u00a0=1+1",
      winning_bidder_id: "44444444-4444-4444-8444-444444444444",
      winner_display_name: "Safe name",
      final_price: "2",
    },
  ]);

  assert.ok(
    csv.includes(
      `"' =HYPERLINK(""https://example.invalid"",""open"")"`,
    ),
  );
  assert.ok(csv.includes(`"'\t=1+1"`));
  assert.ok(csv.includes(`"'\u00a0=1+1"`));
});

test("returns only requested result fields, not private bid maxima", () => {
  const fixture = {
    item_title: "Synthetic item",
    winning_bidder_id: "33333333-3333-4333-8333-333333333333",
    winner_display_name: "Sample Winner",
    final_price: "250.00",
    private_max_bid: "999999",
  };
  const csv = buildAuctionResultsCsv([fixture]);

  assert.ok(csv.includes('"250.00"'));
  assert.ok(!csv.includes("999999"));
  assert.ok(!csv.toLowerCase().includes("private_max_bid"));
});
