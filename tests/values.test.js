import test from "node:test";
import assert from "node:assert/strict";
import {
  phone,
  memberRow,
  price,
  stockCart,
  itemList,
  INVALID_CARD_MESSAGE,
  resolveCheckoutPricing,
} from "../src/utils/values.js";
import {
  compareVersions,
  parseReleasePayload,
} from "../src/utils/updater.js";
import {
  groupPickupPoints,
  INVALID_CITY_MESSAGE,
  formatCityAddress,
} from "../src/utils/cities.js";
import {
  buildHubMatcher,
  computePickupStats,
  OTHER_HUB_KEY,
} from "../src/utils/pickupStats.js";
test("Libyan phone formats and spreadsheet numbers", () => {
  for (const raw of [
    "+218 91 123 4567",
    "٠٩١١٢٣٤٥٦٧",
    911234567,
    "00218911234567",
  ])
    assert.equal(phone(raw), "0911234567");
  assert.throws(() => phone("12345"));
  assert.equal(
    memberRow("مستخدم تجريبي", "0911234567", "٠٠١٢").card_number,
    "0012",
  );
});
test("cart clamps available quantities and excludes hidden or empty items", () => {
  const items = [
    { id: "b", is_active: true, stock_quantity: 2 },
    { id: "a", is_active: true, stock_quantity: 0 },
    { id: "c", is_active: false, stock_quantity: 99 },
  ];
  assert.deepEqual(itemList(stockCart({ a: 5, b: 6, c: 2, d: 1 }, items)), [
    { product_id: "b", quantity: 2 },
  ]);
});
test("membership selects the correct price", () => {
  const i = { regular_price: 5, member_price: 3.5 };
  assert.equal(price(i, null), 5);
  assert.equal(price(i, true), 3.5);
});
test("checkout pricing matches Supabase card-priority rules", () => {
  // Fake or unapproved card shows warning and uses regular pricing even when phone is approved
  for (const result of [
    { found: false },
    { found: true, status: "pending", card_number: "C-100" },
    { found: true, status: "rejected", card_number: "C-100" },
    { found: true, status: "suspended", card_number: "C-100" },
    // Phone entered into card input must NOT count as an approved card
    {
      found: true,
      status: "approved",
      phone: "0911234567",
      card_number: "REAL-CARD",
    },
  ]) {
    const query = result.phone === "0911234567" ? "0911234567" : "C-100";
    const p = resolveCheckoutPricing({
      cardInput: query,
      cardLookup: { query, result },
      phoneInput: "0911234567",
      phoneLookup: {
        query: "0911234567",
        result: {
          found: true,
          status: "approved",
          phone: "0911234567",
          full_name: "عضو معتمد",
        },
      },
    });
    assert.equal(p.isMemberPricing, false);
    assert.equal(p.status, "invalid_card");
    assert.equal(p.message, INVALID_CARD_MESSAGE);
  }

  // Approved exact card activates member pricing immediately
  const approvedCard = resolveCheckoutPricing({
    cardInput: "٠٠١٢",
    cardLookup: {
      query: "0012",
      result: {
        found: true,
        status: "approved",
        card_number: "0012",
        full_name: "سارة",
      },
    },
  });
  assert.equal(approvedCard.isMemberPricing, true);
  assert.equal(approvedCard.status, "approved");
  assert.equal(approvedCard.memberName, "سارة");

  // Blank card falls back to approved phone
  const approvedPhone = resolveCheckoutPricing({
    cardInput: "   ",
    phoneInput: "+218 91 123 4567",
    phoneLookup: {
      query: "0911234567",
      result: {
        found: true,
        status: "approved",
        phone: "0911234567",
        full_name: "أحمد",
      },
    },
  });
  assert.equal(approvedPhone.isMemberPricing, true);
  assert.equal(approvedPhone.status, "approved");
  assert.equal(approvedPhone.memberName, "أحمد");

  // Blank card with non-member phone uses regular price without error
  const regularGuest = resolveCheckoutPricing({
    cardInput: "",
    phoneInput: "0921112233",
    phoneLookup: { query: "0921112233", result: { found: false } },
  });
  assert.equal(regularGuest.isMemberPricing, false);
  assert.equal(regularGuest.status, "none");
  assert.equal(regularGuest.message, "");
});
test("app updater compares semver and extracts APK download URL", () => {
  assert.equal(compareVersions("v1.0.1", "1.0.0"), 1);
  assert.equal(compareVersions("1.1.0", "1.0.9"), 1);
  assert.equal(compareVersions("v1.0.0", "1.0.0"), 0);
  assert.equal(compareVersions("0.9.9", "1.0.0"), -1);

  const info = parseReleasePayload(
    {
      tag_name: "v1.0.1",
      html_url: "https://github.com/adstorea7-eng/mitolabs-sofra/releases/tag/v1.0.1",
      body: "تحسينات في الأداء",
      assets: [
        {
          name: "Mitolabs-Sofra-v1.0.1.apk",
          browser_download_url:
            "https://github.com/adstorea7-eng/mitolabs-sofra/releases/download/v1.0.1/Mitolabs-Sofra-v1.0.1.apk",
        },
      ],
    },
    "1.0.0",
  );
  assert.equal(info.hasUpdate, true);
  assert.equal(info.latestVersion, "1.0.1");
  assert.equal(info.assetName, "Mitolabs-Sofra-v1.0.1.apk");
  assert.match(info.downloadUrl, /Mitolabs-Sofra-v1\.0\.1\.apk$/);

  const same = parseReleasePayload({ tag_name: "v1.0.0", assets: [] }, "1.0.0");
  assert.equal(same.hasUpdate, false);
});
test("city pickup groups validate and format addresses accurately", () => {
  const rows = [
    { hub_name: "طرابلس", city_name: "طرابلس", is_active: true },
    { hub_name: "صبراتة", city_name: "صبراتة", is_active: true },
    { hub_name: "صبراتة", city_name: "الزاوية", is_active: false },
    { hub_name: "بنغازي", city_name: "بنغازي", is_active: true },
    { hub_name: "بنغازي", city_name: "الكفرة", is_active: true },
  ];
  const groups = groupPickupPoints(rows.filter((r) => r.is_active));
  assert.equal(groups.length, 3);
  assert.equal(formatCityAddress("طرابلس", "", rows), "طرابلس");
  assert.equal(
    formatCityAddress("بنغازي", "قرب المستشفى", rows),
    "بنغازي — قرب المستشفى",
  );
  assert.equal(
    formatCityAddress("الكفرة", "الحي الشرقي", rows),
    "الكفرة — نقطة استلام: بنغازي — الحي الشرقي",
  );
  assert.throws(() => formatCityAddress("الزاوية", "", rows), {
    message: INVALID_CITY_MESSAGE,
  });
  assert.throws(() => formatCityAddress("", "", rows), {
    message: INVALID_CITY_MESSAGE,
  });
});
test("pickup hub stats map sub-cities, normalize Arabic letters, group legacy orders, and sum reserved items", () => {
  const points = [
    { hub_name: "طرابلس", city_name: "طرابلس", sort_order: 10 },
    { hub_name: "صبراتة", city_name: "صبراتة", sort_order: 20 },
    { hub_name: "صبراتة", city_name: "الزاوية", sort_order: 21 },
    { hub_name: "مصراتة", city_name: "مصراتة", sort_order: 30 },
    { hub_name: "مصراتة", city_name: "سرت", sort_order: 31 },
    { hub_name: "غريان - الجبل الغربي", city_name: "غريان - الجبل الغربي", sort_order: 40 },
  ];
  const matcher = buildHubMatcher(points);
  assert.equal(matcher.resolve("سرت — نقطة استلام: مصراتة"), "مصراتة");
  assert.equal(matcher.resolve("سرت"), "مصراتة");
  assert.equal(matcher.resolve("مصراته... زاويه المحجوب"), "مصراتة");
  assert.equal(matcher.resolve("الزاويه"), "صبراتة");
  assert.equal(matcher.resolve("غريان"), "غريان - الجبل الغربي");
  assert.equal(matcher.resolve("قدح جنب خزان قدح"), OTHER_HUB_KEY);

  const now = new Date("2026-12-23T12:00:00Z");
  const orders = [
    {
      status: "preparing",
      total_amount: 100,
      customer_address: "سرت — نقطة استلام: مصراتة",
      created_at: "2026-12-23T10:00:00Z",
      items: [
        { product_name: "دقيق سفرة", quantity: 5 },
        { product_name: "مكرونة", quantity: 3 },
      ],
    },
    {
      status: "pending",
      total_amount: 50,
      customer_address: "مصراته",
      created_at: "2026-12-10T10:00:00Z",
      items: [{ product_name: "دقيق سفرة", quantity: 7 }],
    },
    {
      status: "completed",
      total_amount: 80,
      customer_address: "سرت",
      created_at: "2026-12-05T10:00:00Z",
      items: [{ product_name: "دقيق سفرة", quantity: 2 }],
    },
    {
      status: "cancelled",
      total_amount: 40,
      customer_address: "مصراتة",
      created_at: "2026-12-23T09:00:00Z",
      items: [{ product_name: "دقيق سفرة", quantity: 9 }],
    },
    {
      status: "delivering",
      total_amount: 60,
      customer_address: "قدح جنب خزان قدح",
      created_at: "2026-11-15T10:00:00Z",
      items: [{ product_name: "مكرونة", quantity: 4 }],
    },
  ];

  const allStats = computePickupStats(orders, points, "all", now);
  const misrata = allStats.hubs.find((h) => h.key === "مصراتة");
  assert.equal(misrata.reservedCount, 2);
  assert.equal(misrata.reservedTotal, 150);
  assert.equal(misrata.completedCount, 1);
  assert.equal(misrata.completedTotal, 80);
  assert.equal(misrata.cancelledCount, 1);
  assert.equal(misrata.activeCount, 3);
  assert.equal(misrata.reservedPieces, 15);
  assert.deepEqual(misrata.reservedItems, [
    { name: "دقيق سفرة", quantity: 12 },
    { name: "مكرونة", quantity: 3 },
  ]);
  assert.equal(allStats.other.reservedCount, 1);
  assert.equal(allStats.other.reservedTotal, 60);

  const monthStats = computePickupStats(orders, points, "month", now);
  assert.equal(monthStats.other, null);
  assert.equal(monthStats.totals.activeCount, 3);

  const todayStats = computePickupStats(orders, points, "today", now);
  const misrataToday = todayStats.hubs.find((h) => h.key === "مصراتة");
  assert.equal(misrataToday.reservedCount, 1);
  assert.equal(misrataToday.cancelledCount, 1);
  assert.equal(misrataToday.completedCount, 0);
});
