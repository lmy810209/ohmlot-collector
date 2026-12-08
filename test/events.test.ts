import { test } from "node:test";
import assert from "node:assert/strict";
import { baselineRows, generateEvents } from "../src/events.ts";
import type { PriceRow } from "../src/lib/parse.ts";

// A minimal, fully-populated row — every test tweaks only the fields it cares about, so a forgotten field
// can never accidentally make two rows "equal" and hide a real diff.
function row(overrides: Partial<PriceRow>): PriceRow {
  return {
    date: "2026-09-24",
    observed_at: "2026-09-24T00:17:00.000Z",
    model_id: "unitree-g1",
    seller: "unitree-official",
    variant: "G1",
    variant_sku: "SKU-1",
    variant_id: 1,
    price_usd: 13500,
    compare_at_price_usd: null,
    on_sale: false,
    available: true,
    availability_status: "in_stock",
    availability_evidence: "variants[0].available=true",
    lead_time_text: null,
    lead_time_days: null,
    purchase_mode: "direct",
    market: "US",
    url: "https://shop.unitree.com/products/unitree-g1",
    flags: [],
    config_hash: "hash-a",
    ...overrides,
  };
}

test("no prior snapshot -> no events (nothing to compare against)", () => {
  assert.deepEqual(generateEvents([], [row({})], "2026-09-24", []), []);
});

test("unchanged row -> no events", () => {
  const r = row({});
  assert.deepEqual(generateEvents([r], [r], "2026-09-24", []), []);
});

test("price_changed (same config on both sides -> a real event)", () => {
  const prev = [row({ price_usd: 13500 })];
  const curr = [row({ price_usd: 14000 })];
  const events = generateEvents(prev, curr, "2026-09-24", []);
  assert.deepEqual(events, [
    { date: "2026-09-24", type: "price_changed", model_id: "unitree-g1", seller: "unitree-official", variant: "G1", from: 13500, to: 14000, source_url: curr[0].url, observation_change: false, reason: null },
  ]);
});

test("price_changed becomes observation_started when config_hash differs (task-events-2.md §1: an endpoint switch can shift the price we read even though nothing in the world changed)", () => {
  const prev = [row({ price_usd: 13500, config_hash: "hash-old" })];
  const curr = [row({ price_usd: 14000, config_hash: "hash-new" })];
  const events = generateEvents(prev, curr, "2026-09-24", []);
  assert.deepEqual(events, [
    {
      date: "2026-09-24", type: "observation_started", model_id: "unitree-g1", seller: "unitree-official", variant: "G1",
      from: 13500, to: 14000, source_url: curr[0].url,
      observation_change: true, reason: "collector config changed for this source (config_hash hash-old -> hash-new)",
    },
  ]);
});

test("availability_changed predating the new schema (task-events-2.md §1) is reclassified observation_started, not availability_changed", () => {
  // Simulates an actual 9/23 row: no availability_status field at all, only the old `available` bool.
  const prev = [{ ...row({}), available: true, availability_status: undefined, config_hash: undefined } as unknown as PriceRow];
  const curr = [row({ available: false, availability_status: "out_of_stock" })];
  const events = generateEvents(prev, curr, "2026-09-24", []);
  assert.deepEqual(events, [
    {
      date: "2026-09-24", type: "observation_started", model_id: "unitree-g1", seller: "unitree-official", variant: "G1",
      from: "in_stock", to: "out_of_stock", source_url: curr[0].url,
      observation_change: true, reason: "field did not exist in the prior snapshot — first observation under this schema, not a change in the world",
    },
  ]);
});

test("availability_changed stays a real event once both sides already have the new schema and config is unchanged", () => {
  const prev = [row({ available: true, availability_status: "in_stock" })];
  const curr = [row({ available: false, availability_status: "out_of_stock" })];
  const events = generateEvents(prev, curr, "2026-09-24", []);
  assert.deepEqual(events, [
    { date: "2026-09-24", type: "availability_changed", model_id: "unitree-g1", seller: "unitree-official", variant: "G1", from: "in_stock", to: "out_of_stock", source_url: curr[0].url, observation_change: false, reason: null },
  ]);
});

test("availability_changed becomes observation_started when config_hash differs even though the schema was already stable on both sides (a future business-rule change, e.g. DeepRobotics's contact_sales_variants)", () => {
  const prev = [row({ availability_status: "in_stock", config_hash: "hash-old" })];
  const curr = [row({ availability_status: "contact_sales", config_hash: "hash-new" })];
  const events = generateEvents(prev, curr, "2026-09-24", []);
  assert.deepEqual(events, [
    {
      date: "2026-09-24", type: "observation_started", model_id: "unitree-g1", seller: "unitree-official", variant: "G1",
      from: "in_stock", to: "contact_sales", source_url: curr[0].url,
      observation_change: true, reason: "collector config changed for this source (config_hash hash-old -> hash-new)",
    },
  ]);
});

test("no availability_changed noise when only the schema changed but the real state didn't", () => {
  const prev = [{ ...row({}), availability_status: undefined, config_hash: undefined } as unknown as PriceRow]; // old shape, still in_stock
  const curr = [row({})]; // new shape, still in_stock
  assert.deepEqual(generateEvents(prev, curr, "2026-09-24", []), []);
});

test("no observation_started noise when config_hash is simply absent on the older side and nothing else differs (config_hash's first day must not flag every unchanged source)", () => {
  const prev = [row({ config_hash: undefined as unknown as string })];
  const curr = [row({ config_hash: "hash-a" })];
  assert.deepEqual(generateEvents(prev, curr, "2026-09-24", []), []);
});

test("discount_started then discount_ended (same config both days)", () => {
  const notOnSale = row({ compare_at_price_usd: null, on_sale: false });
  const onSale = row({ compare_at_price_usd: 529, on_sale: true });
  assert.deepEqual(generateEvents([notOnSale], [onSale], "2026-09-24", []), [
    { date: "2026-09-24", type: "discount_started", model_id: "unitree-g1", seller: "unitree-official", variant: "G1", from: null, to: 529, source_url: onSale.url, observation_change: false, reason: null },
  ]);
  assert.deepEqual(generateEvents([onSale], [notOnSale], "2026-09-24", []), [
    { date: "2026-09-24", type: "discount_ended", model_id: "unitree-g1", seller: "unitree-official", variant: "G1", from: 529, to: null, source_url: onSale.url, observation_change: false, reason: null },
  ]);
});

test("no discount event when either side predates on_sale (avoids a false 'discount' on the schema-change day itself)", () => {
  const prev = [{ ...row({}), on_sale: undefined, config_hash: undefined } as unknown as PriceRow];
  const curr = [row({ compare_at_price_usd: 529, on_sale: true })];
  assert.deepEqual(generateEvents(prev, curr, "2026-09-24", []), []);
});

test("lead_time_changed (same config both days)", () => {
  const prev = [row({ lead_time_text: "up to 90 days after purchase (many orders ship sooner)." })];
  const curr = [row({ lead_time_text: "up to 60 days after purchase (many orders ship sooner)." })];
  const events = generateEvents(prev, curr, "2026-09-24", []);
  assert.deepEqual(events, [
    {
      date: "2026-09-24", type: "lead_time_changed", model_id: "unitree-g1", seller: "unitree-official", variant: "G1",
      from: prev[0].lead_time_text, to: curr[0].lead_time_text, source_url: curr[0].url, observation_change: false, reason: null,
    },
  ]);
});

test("variant_added and variant_removed, keyed by variant_id within one product (seller+url)", () => {
  const prev = [row({ variant: "G1", variant_id: 1 }), row({ variant: "G1 Pro", variant_id: 2 })];
  const curr = [row({ variant: "G1", variant_id: 1 }), row({ variant: "G1 EDU", variant_id: 3 })]; // 2 removed, 3 added
  const events = generateEvents(prev, curr, "2026-09-24", []).sort((a, b) => a.type.localeCompare(b.type));
  assert.deepEqual(events, [
    { date: "2026-09-24", type: "variant_added", model_id: "unitree-g1", seller: "unitree-official", variant: "G1 EDU", from: null, to: 3, source_url: curr[1].url, observation_change: false, reason: null },
    { date: "2026-09-24", type: "variant_removed", model_id: "unitree-g1", seller: "unitree-official", variant: "G1 Pro", from: 2, to: null, source_url: prev[1].url, observation_change: false, reason: null },
  ]);
});

test("no variant_added/removed when either day's rows for that product lack a variant_id (schema-boundary guard)", () => {
  const prev = [{ ...row({ variant_id: 1 }), variant_id: null } as unknown as PriceRow];
  const curr = [row({ variant_id: 1 }), row({ variant: "G1 Pro", variant_id: 2 })];
  assert.deepEqual(generateEvents(prev, curr, "2026-09-24", []), []);
});

test("product_unpublished fires on a real HTTP 404 for that URL, not on a generic fetch error", () => {
  const prev = [row({})];
  const withGoodError = generateEvents(prev, [], "2026-09-24", [`${prev[0].url}: HTTP 404 (cloudflare) ${prev[0].url}`]);
  assert.deepEqual(withGoodError, [
    { date: "2026-09-24", type: "product_unpublished", model_id: "unitree-g1", seller: "unitree-official", variant: "(entire product)", from: prev[0].url, to: null, source_url: prev[0].url, observation_change: false, reason: null },
  ]);

  const withUnrelatedError = generateEvents(prev, [], "2026-09-24", [`${prev[0].url}: HTTP 403 (cloudflare challenge) ${prev[0].url}`]);
  assert.deepEqual(withUnrelatedError, [], "a 403/timeout/challenge is a fetch problem, not evidence the product was unpublished");

  const withNoError = generateEvents(prev, [], "2026-09-24", []);
  assert.deepEqual(withNoError, [], "disappearing with no error logged at all must not be asserted as unpublished");
});

test("a product still present today (even with 0 rows for one variant) does not fire product_unpublished", () => {
  const prev = [row({ variant: "G1" }), row({ variant: "G1 Pro" })];
  const curr = [row({ variant: "G1" })]; // G1 Pro variant vanished, but the product URL itself is still live
  assert.deepEqual(generateEvents(prev, curr, "2026-09-24", [`${prev[0].url}: HTTP 404 ${prev[0].url}`]), []);
});

// ---------- baselineRows: a one-day source failure must not swallow the changes across it ----------

const LOONA = "https://us.keyirobot.com/products/petbot";
const loona = (overrides: Partial<PriceRow>) => row({ model_id: "keyi-loona", seller: "keyi-official", variant: "Premium", variant_id: 7, url: LOONA, ...overrides });

test("baselineRows: a source that failed yesterday is compared against its last real snapshot, not skipped", () => {
  const day1 = [row({}), loona({ price_usd: 404 })];
  const day2 = [row({})]; // KEYi failed on day 2 — no rows for it at all
  const day3 = [row({}), loona({ price_usd: 429 })];
  const events = generateEvents(baselineRows([day2, day1], day3, []), day3, "2026-12-05", []);
  assert.deepEqual(events, [
    { date: "2026-12-05", type: "price_changed", model_id: "keyi-loona", seller: "keyi-official", variant: "Premium", from: 404, to: 429, source_url: LOONA, observation_change: false, reason: null },
  ]);
  // The pre-fix behavior, kept here so the regression is visible: diffing against day 2 alone loses it.
  assert.deepEqual(generateEvents(day2, day3, "2026-12-05", []), []);
});

test("baselineRows: an all-sources-failed day (empty snapshot file) doesn't blind the next day's diff", () => {
  const day1 = [row({ price_usd: 13500 })];
  const day3 = [row({ price_usd: 15900 })];
  const events = generateEvents(baselineRows([[], day1], day3, []), day3, "2026-12-05", []);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "price_changed");
  assert.deepEqual([events[0].from, events[0].to], [13500, 15900]);
});

test("baselineRows: the most recent snapshot that has a product wins, whole — variants never mixed across days", () => {
  const day1 = [row({ variant: "G1", variant_id: 1 }), row({ variant: "G1 Pro", variant_id: 2 })];
  const day2 = [row({ variant: "G1", variant_id: 1 })]; // G1 Pro already gone on day 2
  const base = baselineRows([day2, day1], [row({ variant: "G1", variant_id: 1 })], []);
  assert.deepEqual(base, day2, "day 1's G1 Pro must not leak back in and re-fire variant_removed");
});

test("baselineRows: a product absent from today's rows and errors is never resurrected from old snapshots", () => {
  const day1 = [row({}), loona({})];
  const day2 = [row({})];
  assert.deepEqual(baselineRows([day2, day1], [row({})], []), day2);
});

test("baselineRows: failed yesterday + HTTP 404 today still produces product_unpublished", () => {
  const day1 = [row({}), loona({})];
  const day2 = [row({})];
  const errors = [`${LOONA}.js: HTTP 404 ${LOONA}.js?country=US`];
  const events = generateEvents(baselineRows([day2, day1], day2, errors), day2, "2026-12-05", errors);
  assert.deepEqual(events.map((e) => [e.type, e.model_id]), [["product_unpublished", "keyi-loona"]]);
});

test("baselineRows: no prior snapshots at all -> empty baseline", () => {
  assert.deepEqual(baselineRows([], [row({})], []), []);
});
