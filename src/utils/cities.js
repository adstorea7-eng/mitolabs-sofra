export const INVALID_CITY_MESSAGE =
  "عذراً، هذه المدينة غير متاحة حالياً — يرجى اختيار مدينة من القائمة المعتمدة";

export function groupPickupPoints(rows = []) {
  const map = new Map();
  for (const r of rows) {
    const hub = String(r.hub_name || "").trim();
    const city = String(r.city_name || "").trim();
    if (!hub || !city) continue;
    if (!map.has(hub)) {
      map.set(hub, { hub, cities: [], rows: [] });
    }
    const g = map.get(hub);
    if (!g.cities.includes(city)) g.cities.push(city);
    g.rows.push(r);
  }
  return Array.from(map.values()).map((g, idx) => ({
    ...g,
    label: `${idx + 1}. نقطة استلام ${g.hub}`,
  }));
}

export function formatCityAddress(city, detail = "", activeRows = []) {
  const c = String(city ?? "").trim();
  const match = activeRows.find(
    (r) => r.is_active !== false && String(r.city_name || "").trim() === c,
  );
  if (!match) throw Error(INVALID_CITY_MESSAGE);
  const hub = String(match.hub_name || "").trim();
  const base = c === hub ? c : `${c} — نقطة استلام: ${hub}`;
  const extra = String(detail ?? "").trim();
  return extra ? `${base} — ${extra}` : base;
}
