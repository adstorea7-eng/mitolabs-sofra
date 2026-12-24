import React, { useMemo, useState } from "react";
import {
  MapPin,
  Package,
  ChevronDown,
  ChevronUp,
  ReceiptText,
  Power,
  SlidersHorizontal,
} from "lucide-react";
import { admin as sb, check, useAction, useRequest } from "./api";
import { Busy, Notice } from "./ui";
import { money } from "./utils/values";
import { computePickupStats } from "./utils/pickupStats";

const PERIODS = [
  ["all", "الكل"],
  ["month", "هذا الشهر"],
  ["today", "اليوم"],
];

export async function fetchAllOrdersForHubs() {
  const all = [];
  const step = 500;
  let from = 0;
  while (true) {
    const { data, error } = await sb
      .from("orders")
      .select(
        "id,order_number,status,total_amount,customer_address,created_at,items:order_items(product_name,quantity)",
      )
      .order("created_at", { ascending: false })
      .range(from, from + step - 1);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (rows.length < step) break;
    from += step;
  }
  return all;
}

export default function PickupStats({
  revision,
  onViewOrders,
  onManageCities,
  reload,
}) {
  const [period, setPeriod] = useState("all");
  const [expanded, setExpanded] = useState({});
  const [ok, setOk] = useState("");
  const { busy, run, error } = useAction();

  const req = useRequest(
    async () => {
      const [points, orders] = await Promise.all([
        check(
          sb
            .from("pickup_points")
            .select("id,hub_name,city_name,is_active,sort_order")
            .order("sort_order", { ascending: true })
            .order("created_at", { ascending: true }),
        ),
        fetchAllOrdersForHubs(),
      ]);
      return { points: points || [], orders: orders || [] };
    },
    [revision],
    { points: [], orders: [] },
  );

  const hubStatusMap = useMemo(() => {
    const map = new Map();
    for (const p of req.value.points || []) {
      const hub = String(p.hub_name || "").trim();
      if (!hub) continue;
      if (!map.has(hub)) map.set(hub, { total: 0, active: 0 });
      const entry = map.get(hub);
      entry.total += 1;
      if (p.is_active) entry.active += 1;
    }
    return map;
  }, [req.value.points]);

  const stats = useMemo(
    () => computePickupStats(req.value.orders, req.value.points, period),
    [req.value.orders, req.value.points, period],
  );

  const cards = stats.other ? [...stats.hubs, stats.other] : stats.hubs;

  function toggleExpand(key) {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  const toggleHub = (hubName, nextActive) =>
    run(async () => {
      await check(
        sb
          .from("pickup_points")
          .update({ is_active: nextActive })
          .eq("hub_name", hubName),
      );
      setOk(
        nextActive
          ? `تم تفعيل نقطة استلام «${hubName}» ومدنها في المتجر`
          : `تم إيقاف نقطة استلام «${hubName}» مؤقتاً وإخفاؤها من المتجر`,
      );
      req.refresh();
      reload?.();
    });

  return (
    <section className="panel stack pickup-stats-panel">
      <div className="bar flex-wrap">
        <div className="flex items-center gap-2">
          <MapPin size={20} />
          <h2>إحصائيات نقاط الاستلام</h2>
        </div>
        <div className="actions">
          {onManageCities && (
            <button
              type="button"
              className="outline"
              onClick={onManageCities}
            >
              <SlidersHorizontal size={16} />
              إيقاف مدينة محددة
            </button>
          )}
          <div className="period-pills" role="group" aria-label="فلترة الفترة">
            {PERIODS.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={period === k ? "active" : ""}
                onClick={() => setPeriod(k)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <Notice error={req.error || error} ok={ok} />

      {!req.loading && (
        <div className="hub-totals-bar">
          <span>
            إجمالي الطلبات الفعّالة: <b>{stats.totals.activeCount}</b> (
            {money(stats.totals.activeTotal)})
          </span>
          <span>
            المحجوزة: <b>{stats.totals.reservedCount}</b> (
            {money(stats.totals.reservedTotal)})
          </span>
          <span>
            المكتملة: <b>{stats.totals.completedCount}</b> (
            {money(stats.totals.completedTotal)})
          </span>
          <span>
            الملغاة/المرفوضة: <b>{stats.totals.cancelledCount}</b>
          </span>
        </div>
      )}

      {req.loading ? (
        <Busy />
      ) : !cards.length ? (
        <div className="empty">لا توجد نقاط استلام مسجلة حالياً</div>
      ) : (
        <div className="hub-stats-grid">
          {cards.map((h) => {
            const isOpen = !!expanded[h.key];
            const hs = hubStatusMap.get(h.key);
            const anyActive = hs ? hs.active > 0 : true;
            const pausedCities = hs ? hs.total - hs.active : 0;
            return (
              <article
                key={h.key}
                className={`hub-card ${h.isOther ? "hub-card-other" : ""} ${!anyActive ? "hub-card-paused" : ""}`}
              >
                <div className="hub-card-head">
                  <strong>
                    <MapPin size={16} />
                    {h.label}
                  </strong>
                  <div className="flex items-center gap-1">
                    {!h.isOther && !anyActive && (
                      <span className="badge rejected">موقوفة</span>
                    )}
                    {!h.isOther && anyActive && pausedCities > 0 && (
                      <span className="badge pending">
                        موقوف {pausedCities}
                      </span>
                    )}
                    <span className="badge good">الفعّالة: {h.activeCount}</span>
                  </div>
                </div>

                <div className="hub-metrics">
                  <div className="hub-metric reserved">
                    <small>المحجوزة / الجارية</small>
                    <b>{h.reservedCount} طلب</b>
                    <span>{money(h.reservedTotal)}</span>
                  </div>
                  <div className="hub-metric completed">
                    <small>المكتملة / المسلّمة</small>
                    <b>{h.completedCount} طلب</b>
                    <span>{money(h.completedTotal)}</span>
                  </div>
                  <div className="hub-metric cancelled">
                    <small>الملغاة / المرفوضة</small>
                    <b>{h.cancelledCount} طلب</b>
                    <span>—</span>
                  </div>
                </div>

                <div className="hub-card-actions">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => onViewOrders(h.key, false, period)}
                  >
                    <ReceiptText size={16} />
                    عرض الطلبات
                  </button>
                  <button
                    type="button"
                    className="outline"
                    onClick={() => onViewOrders(h.key, true, period)}
                  >
                    المحجوز فقط ({h.reservedCount})
                  </button>
                </div>

                {!h.isOther && hs && (
                  <button
                    type="button"
                    disabled={busy}
                    className={
                      anyActive
                        ? "hub-power-btn danger"
                        : "hub-power-btn primary"
                    }
                    onClick={toggleHub(h.key, !anyActive)}
                  >
                    <Power size={15} />
                    {anyActive ? `إيقاف ${h.label} مؤقتاً` : `تفعيل ${h.label}`}
                  </button>
                )}

                <button
                  type="button"
                  className="hub-items-toggle"
                  onClick={() => toggleExpand(h.key)}
                  aria-expanded={isOpen}
                >
                  <span className="flex items-center gap-2">
                    <Package size={16} />
                    الأصناف المحجوزة للشحن
                    <small>({h.reservedPieces} قطعة)</small>
                  </span>
                  {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>

                {isOpen && (
                  <div className="hub-items-list">
                    {!h.reservedItems.length ? (
                      <small>لا توجد أصناف محجوزة لهذه النقطة حالياً</small>
                    ) : (
                      h.reservedItems.map((it) => (
                        <div className="hub-item-row" key={it.name}>
                          <span>{it.name}</span>
                          <b>{it.quantity}</b>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
