import React, { useMemo, useState } from "react";
import {
  MapPin,
  Package,
  ChevronDown,
  ChevronUp,
  ReceiptText,
} from "lucide-react";
import { admin as sb, check, useRequest } from "./api";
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

export default function PickupStats({ revision, onViewOrders }) {
  const [period, setPeriod] = useState("all");
  const [expanded, setExpanded] = useState({});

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

  const stats = useMemo(
    () => computePickupStats(req.value.orders, req.value.points, period),
    [req.value.orders, req.value.points, period],
  );

  const cards = stats.other ? [...stats.hubs, stats.other] : stats.hubs;

  function toggleExpand(key) {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  return (
    <section className="panel stack pickup-stats-panel">
      <div className="bar flex-wrap">
        <div className="flex items-center gap-2">
          <MapPin size={20} />
          <h2>إحصائيات نقاط الاستلام</h2>
        </div>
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

      <Notice error={req.error} />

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
            return (
              <article
                key={h.key}
                className={`hub-card ${h.isOther ? "hub-card-other" : ""}`}
              >
                <div className="hub-card-head">
                  <strong>
                    <MapPin size={16} />
                    {h.label}
                  </strong>
                  <span className="badge good">
                    الفعّالة: {h.activeCount}
                  </span>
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
