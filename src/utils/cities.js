export const PICKUP_GROUPS = [
  {
    hub: "طرابلس",
    label: "1. نقطة استلام طرابلس",
    cities: ["طرابلس"],
  },
  {
    hub: "صبراتة",
    label: "2. نقطة استلام صبراتة",
    cities: ["صبراتة", "الزاوية"],
  },
  {
    hub: "مصراتة",
    label: "3. نقطة استلام مصراتة",
    cities: ["مصراتة", "زليتن", "الخمس", "سرت"],
  },
  {
    hub: "بنغازي",
    label: "4. نقطة استلام بنغازي",
    cities: ["بنغازي", "اجدابيا", "درنة", "البيضاء", "طبرق", "الكفرة"],
  },
  {
    hub: "سبها",
    label: "5. نقطة استلام سبها",
    cities: ["سبها", "اوباري"],
  },
  {
    hub: "ترهونة",
    label: "6. نقطة استلام ترهونة",
    cities: ["ترهونة", "بني وليد"],
  },
  {
    hub: "غريان - الجبل الغربي",
    label: "7. نقطة استلام غريان - الجبل الغربي",
    cities: ["غريان - الجبل الغربي", "جالو", "الزنتان"],
  },
];

export const CITY_TO_HUB = Object.fromEntries(
  PICKUP_GROUPS.flatMap((g) => g.cities.map((c) => [c, g.hub])),
);

export const INVALID_CITY_MESSAGE =
  "يرجى اختيار المدينة / نقطة الاستلام من القائمة المعتمدة";

export function formatCityAddress(city, detail = "") {
  const c = String(city ?? "").trim();
  const hub = CITY_TO_HUB[c];
  if (!hub) throw Error(INVALID_CITY_MESSAGE);
  const base = c === hub ? c : `${c} — نقطة استلام: ${hub}`;
  const extra = String(detail ?? "").trim();
  return extra ? `${base} — ${extra}` : base;
}
