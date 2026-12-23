export const OTHER_HUB_KEY = "__other__";
export const OTHER_HUB_LABEL = "مدن أخرى / طلبات سابقة";

export const RESERVED_STATUSES = new Set([
  "pending",
  "confirmed",
  "preparing",
  "delivering",
]);
export const COMPLETED_STATUSES = new Set(["completed"]);
export const CANCELLED_STATUSES = new Set(["cancelled", "rejected"]);

export function normalizeGeo(s) {
  return String(s ?? "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\u064b-\u065f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildHubMatcher(pickupPoints = []) {
  const hubOrder = [];
  const hubByNorm = new Map();
  const aliasMap = new Map();

  const sorted = [...pickupPoints].sort(
    (a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0),
  );

  const registerHub = (rawHub) => {
    const hub = String(rawHub ?? "").trim();
    if (!hub) return "";
    const normHub = normalizeGeo(hub);
    if (!hubByNorm.has(normHub)) {
      hubByNorm.set(normHub, hub);
      hubOrder.push(hub);
    }
    const canonical = hubByNorm.get(normHub);
    if (!aliasMap.has(normHub)) aliasMap.set(normHub, canonical);

    // Also allow prefix segment for multi-part hubs like "غريان - الجبل الغربي" -> "غريان"
    for (const sep of [" - ", " — "]) {
      if (hub.includes(sep)) {
        const firstPart = hub.split(sep)[0].trim();
        const normPart = normalizeGeo(firstPart);
        if (normPart.length >= 3 && !aliasMap.has(normPart)) {
          aliasMap.set(normPart, canonical);
        }
      }
    }
    return canonical;
  };

  for (const row of sorted) {
    const hub = registerHub(row.hub_name);
    if (!hub) continue;
    const city = String(row.city_name ?? "").trim();
    if (city) {
      const normCity = normalizeGeo(city);
      if (normCity) aliasMap.set(normCity, hub);
    }
  }

  const aliases = Array.from(aliasMap.entries()).sort(
    (a, b) => b[0].length - a[0].length,
  );

  const sepClass = "[\\s\\-—/,،.:()]";
  const prefixRegexes = aliases.map(([normName, hub]) => ({
    hub,
    normName,
    prefix: new RegExp(`^${escapeRegExp(normName)}(?:$|${sepClass})`),
    token: new RegExp(`(?:^|${sepClass})${escapeRegExp(normName)}(?:$|${sepClass})`),
  }));

  function resolve(customerAddress) {
    const raw = String(customerAddress ?? "").trim();
    if (!raw) return OTHER_HUB_KEY;

    // Priority 1: Explicit formatted suffix "— نقطة استلام: <hub>"
    const markerMatch = raw.match(/نقطة\s*استلام\s*:\s*([^—]+)/);
    if (markerMatch) {
      const candidate = normalizeGeo(markerMatch[1]);
      if (hubByNorm.has(candidate)) return hubByNorm.get(candidate);
      if (aliasMap.has(candidate)) return aliasMap.get(candidate);
      for (const entry of prefixRegexes) {
        if (entry.prefix.test(candidate)) return entry.hub;
      }
    }

    const normAddr = normalizeGeo(raw);
    if (!normAddr) return OTHER_HUB_KEY;

    // Priority 2: Exact or prefix match (prevents "مصراته... زاويه المحجوب" matching الزاوية)
    for (const entry of prefixRegexes) {
      if (entry.prefix.test(normAddr)) return entry.hub;
    }

    // Priority 3: Standalone token match anywhere in the address
    for (const entry of prefixRegexes) {
      if (entry.token.test(normAddr)) return entry.hub;
    }

    return OTHER_HUB_KEY;
  }

  return { hubs: hubOrder, resolve };
}

function tripoliDateKey(d) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Tripoli",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function filterOrdersByPeriod(orders = [], period = "all", now = new Date()) {
  if (period === "all") return orders;
  const todayKey = tripoliDateKey(now);
  const monthKey = todayKey.slice(0, 7);
  return orders.filter((o) => {
    if (!o?.created_at) return false;
    const key = tripoliDateKey(new Date(o.created_at));
    if (period === "today") return key === todayKey;
    if (period === "month") return key.slice(0, 7) === monthKey;
    return true;
  });
}

function emptyBucket(key, label, isOther = false) {
  return {
    key,
    label,
    isOther,
    reservedCount: 0,
    reservedTotal: 0,
    completedCount: 0,
    completedTotal: 0,
    cancelledCount: 0,
    activeCount: 0,
    activeTotal: 0,
    totalCount: 0,
    reservedPieces: 0,
    _items: new Map(),
    reservedItems: [],
  };
}

export function computePickupStats(
  orders = [],
  pickupPoints = [],
  period = "all",
  now = new Date(),
) {
  const { hubs, resolve } = buildHubMatcher(pickupPoints);
  const filtered = filterOrdersByPeriod(orders, period, now);

  const buckets = new Map();
  for (const hub of hubs) {
    buckets.set(hub, emptyBucket(hub, hub, false));
  }
  const otherBucket = emptyBucket(OTHER_HUB_KEY, OTHER_HUB_LABEL, true);
  const totals = emptyBucket("__total__", "الإجمالي", false);

  for (const o of filtered) {
    const key = resolve(o.customer_address);
    const bucket = buckets.get(key) || otherBucket;
    const amount = Number(o.total_amount || 0);
    const st = String(o.status || "");

    bucket.totalCount += 1;
    totals.totalCount += 1;

    if (RESERVED_STATUSES.has(st)) {
      bucket.reservedCount += 1;
      bucket.reservedTotal += amount;
      bucket.activeCount += 1;
      bucket.activeTotal += amount;
      totals.reservedCount += 1;
      totals.reservedTotal += amount;
      totals.activeCount += 1;
      totals.activeTotal += amount;

      const items = Array.isArray(o.items) ? o.items : [];
      for (const it of items) {
        const name = String(it.product_name || "منتج").trim();
        const qty = Number(it.quantity || 0);
        if (qty <= 0) continue;
        bucket._items.set(name, (bucket._items.get(name) || 0) + qty);
        bucket.reservedPieces += qty;
        totals.reservedPieces += qty;
      }
    } else if (COMPLETED_STATUSES.has(st)) {
      bucket.completedCount += 1;
      bucket.completedTotal += amount;
      bucket.activeCount += 1;
      bucket.activeTotal += amount;
      totals.completedCount += 1;
      totals.completedTotal += amount;
      totals.activeCount += 1;
      totals.activeTotal += amount;
    } else if (CANCELLED_STATUSES.has(st)) {
      bucket.cancelledCount += 1;
      totals.cancelledCount += 1;
    }
  }

  const finalize = (b) => {
    const reservedItems = Array.from(b._items.entries())
      .map(([name, quantity]) => ({ name, quantity }))
      .sort((a, b2) => b2.quantity - a.quantity);
    return { ...b, reservedItems };
  };

  return {
    hubs: Array.from(buckets.values()).map(finalize),
    other: otherBucket.totalCount > 0 ? finalize(otherBucket) : null,
    totals,
  };
}
