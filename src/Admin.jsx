import React, { useState, useEffect } from "react";
import {
  ChartColumn,
  Package,
  ReceiptText,
  Users,
  Settings,
  LogOut,
  Lock,
  Wallet,
  AlertTriangle,
  Plus,
  Check,
  X,
  FileSpreadsheet,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Pencil,
  Trash2,
  Send,
  Store,
  PauseCircle,
  PlayCircle,
  MapPin,
} from "lucide-react";
import {
  admin as sb,
  check,
  useRequest,
  useLive,
  useAction,
  upload,
  adminTelegram,
} from "./api";
import {
  date,
  money,
  memberRow,
  phone,
  labels,
  nextStatus,
  statuses,
  normalize,
} from "./utils/values";
import { Back, Brand, Busy, Field, Invoice, Modal, Notice, Status } from "./ui";
import { MemberFields } from "./Checkout";
import ExternalSales from "./ExternalSales";
import PickupPoints from "./PickupPoints";
import PickupStats from "./PickupStats";
import {
  buildHubMatcher,
  filterOrdersByPeriod,
  OTHER_HUB_KEY,
  OTHER_HUB_LABEL,
  RESERVED_STATUSES,
} from "./utils/pickupStats";
const tabs = [
  ["نظرة عامة", ChartColumn],
  ["الطلبات", ReceiptText],
  ["العضويات", Users],
  ["المنتجات والمخزون", Package],
  ["البيع خارج المتجر", Store],
  ["نقاط الاستلام", MapPin],
  ["الإعدادات", Settings],
];
const PRESET_MONTHLY_CLOSED =
  "نعتذر، لقد تأخرت عن موعد التسجيل والطلب لهذا الشهر، وقد نفدت الكمية المتاحة وتم إغلاق الطلبات حالياً. يُرجى الانتظار حتى فتح باب الطلب لاستهلاك الشهر القادم.";
const PRESET_TEMP_CLOSED =
  "المتجر مغلق مؤقتاً حالياً، سنعود لاستقبال طلباتكم قريباً.";
function Login({ settings }) {
  const { run, busy, error } = useAction();
  return (
    <main className="login">
      <form
        className="panel stack"
        onSubmit={run((e) =>
          check(
            sb.auth.signInWithPassword(
              Object.fromEntries(new FormData(e.currentTarget)),
            ),
          ),
        )}
      >
        <Brand settings={settings} />
        <h1>دخول الإدارة</h1>
        <Field
          label="البريد الإلكتروني"
          name="email"
          type="email"
          autoComplete="username"
          dir="ltr"
        />
        <Field
          label="كلمة المرور"
          type="password"
          maxLength={200}
          name="password"
          autoComplete="current-password"
          dir="ltr"
        />
        <Notice error={error} />
        <button disabled={busy} className="primary">
          <Lock />
          تسجيل الدخول
        </button>
        <Back />
      </form>
    </main>
  );
}
export default function Admin({ settings, refresh }) {
  const [allowed, allow] = useState(null);
  useEffect(() => {
    const { data } = sb.auth.onAuthStateChange((_event, s) =>
      allow(s?.user?.app_metadata?.store_admin === true),
    );
    return () => data.subscription.unsubscribe();
  }, []);
  if (allowed === null) return <Busy />;
  return allowed ? (
    <Dashboard settings={settings} refresh={refresh} />
  ) : (
    <Login settings={settings} />
  );
}
function Dashboard({ settings, refresh }) {
  const [page, go] = useState(0),
    [revision, tick] = useState(0),
    [onlyLowStock, setOnlyLowStock] = useState(false),
    [orderHubFilter, setOrderHubFilter] = useState(null);
  const stats = useRequest(() => check(sb.rpc("store_stats")), [], {});
  const breakdown = useRequest(
    () => check(sb.rpc("admin_product_stock_breakdown")),
    [revision],
    {},
  );
  const catalog = useRequest(
    () =>
      check(
        sb
          .from("products")
          .select()
          .order("created_at", { ascending: false })
          .order("id"),
      ),
    [],
    [],
  );
  const hubPoints = useRequest(
    () =>
      check(
        sb
          .from("pickup_points")
          .select("id,hub_name,city_name,is_active,sort_order")
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true }),
      ),
    [revision],
    [],
  );
  function reload() {
    tick((v) => v + 1);
    stats.refresh();
    breakdown.refresh();
    catalog.refresh();
    hubPoints.refresh();
    refresh();
  }
  useLive(sb, "orders,members,products,store_settings,pickup_points", reload, 45000);
  const thresholdOf = (i) => Number(i.low_stock_threshold ?? 10);
  const low = catalog.value.filter(
    (i) => i.is_active && i.stock_quantity <= thresholdOf(i),
  );
  const st = stats.value || {};
  const memberCards = [
    ["العدد الكلي للعضويات", st.members_total ?? "—", Users],
    ["المقبولة والموثّقة", st.members_approved ?? "—", Check],
    ["بانتظار الموافقة", st.members_pending ?? "—", AlertTriangle],
    ["المرفوضة", st.members_rejected ?? "—", X],
  ];
  const salesCards = [
    [
      "مبيعات اليوم المكتملة (التطبيق)",
      money(st.today_completed_sales || 0),
      `${st.today_completed_count ?? 0} طلب مكتمل`,
    ],
    [
      "مبيعات الشهر الحالي المكتملة (التطبيق)",
      money(st.month_completed_sales || 0),
      `${st.month_completed_count ?? 0} طلب مكتمل`,
    ],
    [
      "الإجمالي الكلي المكتمل (التطبيق)",
      money(st.all_completed_sales ?? st.sales ?? 0),
      `${st.all_completed_count ?? 0} طلب مكتمل`,
    ],
    [
      "طلبات قيد الانتظار / نواقص المخزون",
      `${st.orders ?? 0} / ${low.length}`,
      "اضغط على التبويب للمراجعة",
    ],
  ];
  const anyPaused =
    !!settings.pause_regular_orders || !!settings.pause_member_orders;
  return (
    <div className="admin">
      <header>
        <div className="bar wrap">
          <Brand settings={settings} />
          <div className="actions">
            <Back />
            <button
              className="icon"
              aria-label="تسجيل الخروج"
              onClick={() => sb.auth.signOut({ scope: "local" })}
            >
              <LogOut />
            </button>
          </div>
        </div>
      </header>
      <main className="wrap stack">
        {low.length > 0 && (
          <div role="alert" className="alert top-stock-alert bar">
            <div className="flex items-center gap-2">
              <AlertTriangle size={20} />
              <strong>
                تنبيه استيراد: يوجد {low.length} منتجات قاربت على النفاد أو نفدت
              </strong>
            </div>
            <button
              type="button"
              className="outline"
              onClick={() => {
                setOnlyLowStock(true);
                go(3);
              }}
            >
              عرض النواقص
            </button>
          </div>
        )}
        {anyPaused && (
          <div role="alert" className="alert pending bar">
            <div className="flex items-center gap-2">
              <PauseCircle size={20} />
              <strong>
                حالة استقبال الطلبات:{" "}
                {settings.pause_regular_orders && settings.pause_member_orders
                  ? "المتجر متوقف بالكامل (العادي + الأعضاء)"
                  : settings.pause_regular_orders
                    ? "طلبات الزبائن العاديين موقوفة"
                    : "طلبات الأعضاء موقوفة"}
              </strong>
            </div>
            <button type="button" className="outline" onClick={() => go(6)}>
              إدارة الإيقاف
            </button>
          </div>
        )}
        <div className="bar">
          <h1>لوحة التحكم</h1>
          <button className="icon" aria-label="تحديث" onClick={reload}>
            <RefreshCw />
          </button>
        </div>
        <div className="filters">
          {tabs.map(([t, Icon], i) => (
            <button
              className={page === i ? "chosen" : ""}
              key={t}
              onClick={() => {
                if (i === 3) setOnlyLowStock(false);
                go(i);
              }}
            >
              <Icon />
              {t}
            </button>
          ))}
        </div>
        <Notice error={stats.error || catalog.error || breakdown.error} />
        {!page && (
          <>
            <div className="panel stack">
              <h2>المبيعات المكتملة — التطبيق فقط (بدون البيع الخارجي)</h2>
              <div className="metrics">
                {salesCards.map(([title, val, sub]) => (
                  <div className="panel" key={title}>
                    <Wallet />
                    <p>{title}</p>
                    <h2>{val}</h2>
                    <small>{sub}</small>
                  </div>
                ))}
              </div>
            </div>
            <div className="panel stack">
              <h2>إحصائيات العضويات</h2>
              <div className="metrics">
                {memberCards.map(([title, n, Icon]) => (
                  <button
                    className="panel"
                    key={title}
                    onClick={() => go(2)}
                  >
                    <Icon />
                    <p>{title}</p>
                    <h2>{n}</h2>
                  </button>
                ))}
              </div>
            </div>
            <PickupStats
              revision={revision}
              onViewOrders={(hubKey, reservedOnly, period) => {
                setOrderHubFilter({
                  hubKey,
                  reservedOnly: !!reservedOnly,
                  period: period || "all",
                });
                go(1);
              }}
            />
            {low.length > 0 && (
              <div className="panel stack">
                <h2>أصناف تحتاج للتوريد</h2>
                {low.map((p) => (
                  <div className="bar" key={p.id}>
                    <span>{p.name}</span>
                    <span
                      className={
                        "badge " +
                        (p.stock_quantity === 0 ? "rejected" : "pending")
                      }
                    >
                      {p.stock_quantity === 0
                        ? "نفد من المخزن — مخفي عن الزبائن"
                        : `قريب ينتهي — متبقي ${p.stock_quantity}`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        {page <= 1 && (
          <AdminOrders
            key={page + "-" + (orderHubFilter?.hubKey || "") + "-" + (orderHubFilter?.reservedOnly ? "r" : "a") + "-" + (orderHubFilter?.period || "")}
            overview={!page}
            settings={settings}
            revision={revision}
            reload={reload}
            pickupPoints={hubPoints.value || []}
            initialHubFilter={page === 1 ? orderHubFilter : null}
            onClearHubFilter={() => setOrderHubFilter(null)}
          />
        )}
        {page === 2 && <Members revision={revision} reload={reload} />}
        {page === 3 && (
          <Products
            rows={catalog.value}
            breakdown={breakdown.value || {}}
            onlyLowInit={onlyLowStock}
            reload={reload}
          />
        )}
        {page === 4 && (
          <ExternalSales
            products={catalog.value}
            settings={settings}
            revision={revision}
            reload={reload}
          />
        )}
        {page === 5 && <PickupPoints revision={revision} reload={reload} />}
        {page === 6 && <Preferences settings={settings} reload={reload} />}
      </main>
    </div>
  );
}
function Pager({ page, total, setPage, size }) {
  return total > size ? (
    <div className="actions justify-center">
      <button
        className="icon"
        disabled={!page}
        onClick={() => setPage(page - 1)}
      >
        <ChevronRight />
      </button>
      {page + 1} / {Math.ceil(total / size)}
      <button
        disabled={(page + 1) * size >= total}
        className="icon"
        onClick={() => setPage(page + 1)}
      >
        <ChevronLeft />
      </button>
    </div>
  ) : null;
}
function AdminOrders({
  overview,
  settings,
  revision,
  reload,
  pickupPoints = [],
  initialHubFilter = null,
  onClearHubFilter,
}) {
  const [filter, setFilter] = useState(
      initialHubFilter?.reservedOnly ? "__reserved__" : "",
    ),
    [hubFilter, setHubFilter] = useState(initialHubFilter?.hubKey || ""),
    [periodFilter, setPeriodFilter] = useState(
      initialHubFilter?.period || "all",
    ),
    [term, setTerm] = useState(""),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(0),
    [invoice, setInvoice] = useState(null),
    [ok, setOk] = useState("");
  const { busy, run, error } = useAction(),
    size = overview ? 5 : 20;
  const matcher = buildHubMatcher(pickupPoints);
  useEffect(() => {
    const id = setTimeout(() => {
      setPage(0);
      setQuery(term.replace(/[^\p{L}\p{N} -]/gu, "").trim());
    }, 250);
    return () => clearTimeout(id);
  }, [term]);
  const orders = useRequest(
    async () => {
      const useClientHubFilter =
        !overview && (!!hubFilter || filter === "__reserved__" || periodFilter !== "all");
      if (useClientHubFilter) {
        const all = [];
        const step = 500;
        let from = 0;
        while (true) {
          const { data, error } = await sb
            .from("orders")
            .select("*,items:order_items(*)")
            .order("created_at", { ascending: false })
            .range(from, from + step - 1);
          if (error) throw error;
          const rows = data || [];
          all.push(...rows);
          if (rows.length < step) break;
          from += step;
        }
        const m = buildHubMatcher(pickupPoints);
        const byPeriod = filterOrdersByPeriod(all, periodFilter);
        const qNorm = normalize(query);
        const filtered = byPeriod.filter((o) => {
          if (hubFilter && m.resolve(o.customer_address) !== hubFilter)
            return false;
          if (filter === "__reserved__") {
            if (!RESERVED_STATUSES.has(o.status)) return false;
          } else if (filter && o.status !== filter) {
            return false;
          }
          if (qNorm) {
            const hay = normalize(
              [
                o.customer_name,
                o.customer_phone,
                o.card_number,
                o.customer_address,
                o.order_number,
              ]
                .filter(Boolean)
                .join(" "),
            );
            if (!hay.includes(qNorm)) return false;
          }
          return true;
        });
        return {
          data: filtered.slice(page * size, (page + 1) * size),
          count: filtered.length,
        };
      }
      let q = sb
        .from("orders")
        .select("*,items:order_items(*)", { count: "exact" })
        .order("created_at", { ascending: false })
        .range(page * size, (page + 1) * size - 1);
      if (filter && filter !== "__reserved__") q = q.eq("status", filter);
      if (query) {
        const ors = [
          "customer_name.ilike.%" + query + "%",
          "customer_phone.ilike.%" + query + "%",
          "card_number.ilike.%" + query + "%",
          "customer_address.ilike.%" + query + "%",
        ];
        if (/^\d+$/.test(query)) ors.push("order_number.eq." + query);
        q = q.or(ors.join(","));
      }
      const { data, count, error } = await q;
      if (error) throw error;
      return { data, count };
    },
    [revision, page, filter, query, hubFilter, periodFilter, pickupPoints.length],
    { data: [], count: 0 },
  );
  const deleteOrder = (o) =>
    run(async () => {
      if (
        !confirm(
          "هل أنت متأكد من حذف هذا الطلب (#" +
            o.order_number +
            ") نهائياً؟ لا يمكن التراجع عن هذا الإجراء. (لن تتغير كميات المخزون لأنها استُرجعت مسبقاً عند الإلغاء).",
        )
      )
        return;
      await check(sb.rpc("admin_delete_cancelled_order", { p_order_id: o.id }));
      setOk("تم حذف الطلب #" + o.order_number + " نهائياً دون تعديل المخزون");
      reload();
    });
  function change(o, cancel) {
    return run(async () => {
      if (cancel) {
        if (!confirm("إلغاء الطلب وإرجاع جميع المنتجات للمخزون؟")) return;
        await check(
          sb.rpc("cancel_order_restore_stock", {
            p_order_id: o.id,
            p_by_customer: false,
          }),
        );
      } else
        await check(
          sb
            .from("orders")
            .update({
              status: nextStatus[o.status],
              updated_at: new Date().toISOString(),
            })
            .eq("id", o.id)
            .eq("status", o.status)
            .select("id")
            .single(),
        );
      reload();
    });
  }
  const resetPin = (p) =>
    run(async () => {
      if (
        !confirm(
          "تصفير الرمز السري للرقم " +
            p +
            "؟ سيتمكن صاحبه من إنشاء رمز جديد عند طلبه القادم.",
        )
      )
        return;
      const res = await check(
        sb.rpc("admin_reset_customer_pin", { p_phone: p }),
      );
      setOk(
        res?.deleted
          ? "تم تصفير الرمز السري للرقم " + p
          : "لا يوجد رمز سري محفوظ لهذا الرقم حالياً",
      );
    });
  return (
    <section className="stack">
      <div className="bar flex-wrap">
        <h2>
          {overview ? "أحدث الطلبات" : "الطلبات (" + orders.value.count + ")"}
        </h2>
        {!overview && (
          <div className="actions grow justify-end">
            <input
              type="search"
              placeholder="بحث بالاسم أو الهاتف أو البطاقة أو المدينة أو رقم الفاتورة"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
            <select
              className="fit"
              value={hubFilter}
              onChange={(e) => {
                setHubFilter(e.target.value);
                setPage(0);
              }}
              aria-label="فلترة حسب نقطة الاستلام"
            >
              <option value="">كل نقاط الاستلام</option>
              {matcher.hubs.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
              <option value={OTHER_HUB_KEY}>{OTHER_HUB_LABEL}</option>
            </select>
            <select
              className="fit"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="">كل الحالات</option>
              <option value="__reserved__">المحجوزة / الجارية فقط</option>
              {statuses.map((k) => (
                <option key={k} value={k}>
                  {labels[k]}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {!overview && (hubFilter || filter === "__reserved__" || periodFilter !== "all") && (
        <div className="alert good bar flex-wrap">
          <span>
            تصفية نشطة:{" "}
            {hubFilter && (
              <b>
                نقطة استلام{" "}
                {hubFilter === OTHER_HUB_KEY ? OTHER_HUB_LABEL : hubFilter}
              </b>
            )}
            {filter === "__reserved__" && <b> • المحجوزة فقط</b>}
            {periodFilter !== "all" && (
              <b> • {periodFilter === "today" ? "اليوم" : "هذا الشهر"}</b>
            )}
          </span>
          <button
            type="button"
            className="outline"
            onClick={() => {
              setHubFilter("");
              setFilter("");
              setPeriodFilter("all");
              setPage(0);
              onClearHubFilter?.();
            }}
          >
            إظهار كل الطلبات
          </button>
        </div>
      )}
      <Notice error={error || orders.error} ok={ok} />
      {orders.loading ? (
        <Busy />
      ) : !orders.value.data.length ? (
        <div className="empty panel">
          <ReceiptText />
          لا توجد طلبات هنا
        </div>
      ) : (
        orders.value.data.map((o) => (
          <article key={o.id} className="panel stack">
            <div className="bar">
              <strong>
                #{o.order_number} • {o.customer_name}
              </strong>
              <Status value={o.status} />
            </div>
            <div className="actions">
              <small>{date(o.created_at)}</small>
              <a dir="ltr" href={"tel:" + o.customer_phone}>
                {o.customer_phone}
              </a>
              <span className="badge">
                {o.is_member_pricing ? "عضو موثّق" : "زبون عادي"}
              </span>
              <span>البطاقة • {o.card_number || "—"}</span>
            </div>
            <p>
              {o.customer_address} {o.notes && " • " + o.notes}
            </p>
            <div className="actions">
              <strong className="me-auto">{money(o.total_amount)}</strong>
              <button className="outline" onClick={() => setInvoice(o)}>
                الفاتورة والطباعة
              </button>
              <button
                type="button"
                className="outline"
                disabled={busy}
                onClick={resetPin(o.customer_phone)}
              >
                <Lock />
                تصفير الرمز السري
              </button>
              {(o.status === "cancelled" || o.status === "rejected") && (
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={deleteOrder(o)}
                >
                  <Trash2 />
                  حذف نهائي
                </button>
              )}
              {nextStatus[o.status] && (
                <>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={change(o, false)}
                  >
                    تحديث إلى «{labels[nextStatus[o.status]]}»
                  </button>
                  <button
                    disabled={busy}
                    className="danger"
                    onClick={change(o, true)}
                  >
                    إلغاء الطلب
                  </button>
                </>
              )}
            </div>
          </article>
        ))
      )}
      {!overview && (
        <Pager
          page={page}
          setPage={setPage}
          total={orders.value.count}
          size={size}
        />
      )}
      {invoice && (
        <Invoice
          order={invoice}
          settings={settings}
          close={() => setInvoice(null)}
        />
      )}
    </section>
  );
}
function CardImage({ path }) {
  const result = useRequest(
    () =>
      check(sb.storage.from("membership-cards").createSignedUrl(path, 1800)),
    [path],
  );
  return result.error ? (
    <Notice error="تعذّر فتح صورة البطاقة" />
  ) : result.value ? (
    <a href={result.value.signedUrl} target="_blank" rel="noreferrer">
      <img
        className="card-scan"
        alt="صورة بطاقة الخصم"
        src={result.value.signedUrl}
      />
    </a>
  ) : (
    <Busy />
  );
}
async function importList(file) {
  if (!file?.size || file.size > 5000000)
    throw Error("اختر ملفًا بحجم أقل من 5 ميغابايت");
  let rows;
  if (file.name.toLowerCase().endsWith(".csv")) {
    const { default: Papa } = await import("papaparse");
    rows = Papa.parse(await file.text(), { skipEmptyLines: "greedy" }).data;
  } else {
    const { readSheet } = await import("read-excel-file/browser");
    rows = await readSheet(file);
  }
  const headers = (rows.shift() || []).map((h) =>
    String(h).toLowerCase().trim(),
  );
  const cols = [
    ["full_name", "name", "الاسم", "الاسم الكامل"],
    ["phone", "الهاتف", "رقم الهاتف"],
    ["card_number", "البطاقة", "رقم البطاقة"],
  ].map((keys) => headers.findIndex((h) => keys.includes(h)));
  if (cols.includes(-1))
    throw Error("لم نجد الأعمدة الثلاثة المطلوبة. استخدم النموذج المرفق.");
  const result = [],
    phones = new Set(),
    cards = new Set();
  rows.forEach((r, i) => {
    if (r.every((v) => v == null || v === "")) return;
    try {
      const row = memberRow(...cols.map((j) => r[j]));
      if (phones.has(row.phone) || cards.has(row.card_number))
        throw Error("رقم هاتف أو بطاقة مكرر");
      phones.add(row.phone);
      cards.add(row.card_number);
      result.push({
        ...row,
        status: "approved",
        reviewed_at: new Date().toISOString(),
      });
    } catch (e) {
      throw Error("الصف " + (i + 2) + " • " + e.message);
    }
  });
  if (!result.length) throw Error("الملف لا يحتوي بيانات");
  return result;
}
function Members({ revision, reload }) {
  const [tab, setTab] = useState("pending"),
    [term, search] = useState(""),
    [page, setPage] = useState(0),
    [modal, show] = useState(""),
    [query, setQuery] = useState(""),
    [ok, success] = useState("");
  const { busy, run, error, setError } = useAction(),
    size = tab === "pending" ? 8 : 40;
  useEffect(() => {
    const id = setTimeout(() => {
      setPage(0);
      setQuery(term.replace(/[^\p{L}\p{N} -]/gu, "").trim());
    }, 250);
    return () => clearTimeout(id);
  }, [term]);
  const members = useRequest(
    async () => {
      let q = sb
        .from("members")
        .select("*", { count: "exact" })
        .order("created_at", { ascending: false })
        .order("id")
        .range(page * size, (page + 1) * size - 1);
      if (tab === "pending") q = q.eq("status", "pending");
      if (tab === "rejected") q = q.in("status", ["rejected", "suspended"]);
      if (query)
        q = q.or(
          "full_name.ilike.%" +
            query +
            "%,phone.ilike.%" +
            query +
            "%,card_number.ilike.%" +
            query +
            "%",
        );
      const { data, count, error } = await q;
      if (error) throw error;
      let pinPhones = [];
      const phoneList = [...new Set((data || []).map((m) => m.phone).filter(Boolean))];
      if (phoneList.length) {
        try {
          pinPhones =
            (await check(
              sb.rpc("admin_phones_with_pins", { p_phones: phoneList }),
            )) || [];
        } catch {}
      }
      return { data, count, pinPhones };
    },
    [page, query, tab, revision],
    { data: [], count: 0, pinPhones: [] },
  );
  const pinSet = new Set(members.value.pinPhones || []);
  const resetPin = (p) =>
    run(async () => {
      if (
        !confirm(
          "تصفير الرمز السري للرقم " +
            p +
            "؟ سيتمكن صاحبه من إنشاء رمز جديد عند طلبه القادم.",
        )
      )
        return;
      const res = await check(
        sb.rpc("admin_reset_customer_pin", { p_phone: p }),
      );
      success(
        res?.deleted
          ? "تم تصفير الرمز السري للرقم " + p
          : "لا يوجد رمز سري محفوظ لهذا الرقم حالياً",
      );
      reload();
    });
  const deleteMember = (m, isSuspendStop = false) =>
    run(async () => {
      const msg = isSuspendStop
        ? "هل أنت متأكد من إيقاف وحذف عضوية «" +
          m.full_name +
          "» (" +
          m.phone +
          ") نهائياً من النظام؟ سيتمكن صاحب الرقم من إرسال طلب توثيق جديد فوراً."
        : "هل أنت متأكد من حذف هذه العضوية " +
          (m.status === "suspended" ? "الموقوفة" : "المرفوضة") +
          " نهائياً من النظام؟ سيتمكن صاحب الرقم من إرسال طلب توثيق جديد فوراً.";
      if (!confirm(msg)) return;
      const res = await check(
        sb.rpc("admin_delete_member", { p_member_id: m.id }),
      );
      if (!res?.ok || !(res?.deleted_count > 0))
        throw Error("تعذّر حذف العضوية — حاول مرة أخرى");
      success(
        isSuspendStop
          ? "تم إيقاف وحذف العضوية نهائياً — يمكن لصاحب الرقم التقديم من جديد الآن"
          : "تم حذف العضوية نهائياً — يمكن لصاحب الرقم التقديم من جديد الآن",
      );
      members.refresh();
      reload();
    });
  function change(id, status) {
    return run(async () => {
      await check(
        sb
          .from("members")
          .update({ status, reviewed_at: new Date().toISOString() })
          .eq("id", id),
      );
      success("تم تحديث حالة العضوية");
      reload();
    });
  }
  function open(s) {
    setError("");
    show(s);
    success("");
  }
  const add = run(async (e) => {
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const rows =
      modal === "manual"
        ? [
            {
              ...memberRow(f.full_name, f.phone, f.card_number),
              status: "approved",
              reviewed_at: new Date().toISOString(),
            },
          ]
        : await importList(f.file);
    if (
      modal === "import" &&
      !confirm(
        "إضافة واعتماد " +
          rows.length +
          " عضوية؟ إذا تكرر رقم مسجل فلن تُحفظ أي إضافة.",
      )
    )
      return;
    await check(sb.from("members").insert(rows));
    success("تمت إضافة " + rows.length + " عضوية");
    setTab("all");
    show("");
    search("");
    setPage(0);
    reload();
  });
  return (
    <>
      <div className="actions">
        <button className="primary" onClick={() => open("manual")}>
          <Plus />
          إضافة عضو
        </button>
        <button className="outline" onClick={() => open("import")}>
          <FileSpreadsheet />
          استيراد Excel / CSV
        </button>
      </div>
      <div className="tabs">
        {[
          ["pending", "طلبات التوثيق المعلقة"],
          ["rejected", "المرفوضة / الموقوفة"],
          ["all", "جميع الأعضاء"],
        ].map(([k, t]) => (
          <button
            key={k}
            className={tab === k ? "active" : ""}
            onClick={() => {
              setPage(0);
              setTab(k);
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="bar">
        <input
          type="search"
          placeholder="بحث بالاسم أو الهاتف أو رقم البطاقة"
          value={term}
          onChange={(e) => search(e.target.value)}
        />
        <b>{members.value.count}</b>
      </div>
      <Notice error={members.error || (!modal && error)} ok={ok} />
      {members.loading ? (
        <Busy />
      ) : !members.value.data.length ? (
        <div className="empty panel">لا توجد عضويات هنا</div>
      ) : (
        <div className={tab === "pending" ? "reviews" : "stack"}>
          {members.value.data.map((m) => (
            <div key={m.id} className="panel stack">
              <div className="bar">
                <strong>{m.full_name}</strong>
                <Status value={m.status} />
              </div>
              <div className="actions">
                <b dir="ltr">{m.phone}</b> •{" "}
                {m.card_number ? `بطاقة ${m.card_number}` : "بدون بطاقة"}
                {pinSet.has(m.phone) && (
                  <span className="badge good">محمي برمز PIN</span>
                )}
              </div>
              {m.status === "pending" && m.card_image_url && (
                <CardImage path={m.card_image_url} />
              )}
              <div className="actions">
                {m.status !== "approved" && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={change(m.id, "approved")}
                  >
                    <Check />
                    {m.status === "pending" ? "اعتماد" : "تفعيل"}
                  </button>
                )}
                {m.status === "pending" ? (
                  <button
                    className="danger"
                    disabled={busy}
                    onClick={change(m.id, "rejected")}
                  >
                    <X />
                    رفض
                  </button>
                ) : (
                  m.status === "approved" && (
                    <button
                      type="button"
                      className="danger"
                      disabled={busy}
                      onClick={deleteMember(m, true)}
                    >
                      <Trash2 />
                      إيقاف وحذف العضوية
                    </button>
                  )
                )}
                {(m.status === "rejected" || m.status === "suspended") && (
                  <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={deleteMember(m, false)}
                  >
                    <Trash2 />
                    حذف نهائي
                  </button>
                )}
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={resetPin(m.phone)}
                >
                  <Lock />
                  تصفير الرمز السري
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <Pager
        page={page}
        setPage={setPage}
        total={members.value.count}
        size={size}
      />
      {modal && (
        <Modal
          title={
            modal === "manual" ? "إضافة عضو معتمد" : "استيراد أعضاء معتمدين"
          }
          close={() => open("")}
        >
          <form className="stack" onSubmit={add}>
            {modal === "manual" ? (
              <MemberFields />
            ) : (
              <>
                <p>
                  استخدم أعمدة الاسم الكامل، رقم الهاتف، رقم البطاقة. احفظ أرقام
                  البطاقات كنص للاحتفاظ بالأصفار في البداية.
                </p>
                <a className="subtle" download href="/members.csv">
                  تنزيل نموذج CSV
                </a>
                <Field
                  label="ملف الأعضاء"
                  type="file"
                  name="file"
                  accept=".xlsx,.csv"
                />
              </>
            )}
            <Notice error={error} />
            <button className="primary" disabled={busy}>
              إضافة واعتماد
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
const fields = [
  ["regular_price", "السعر العادي"],
  ["member_price", "سعر العضو"],
  ["stock_quantity", "المخزون"],
  ["low_stock_threshold", "حد التنبيه"],
];
function Prices({ p }) {
  return fields.map(([k, t]) => (
    <Field
      key={k}
      label={t}
      type="number"
      min={0}
      step={k === "stock_quantity" || k === "low_stock_threshold" ? 1 : "0.01"}
      name={k}
      defaultValue={p[k] ?? (k === "low_stock_threshold" ? 10 : 0)}
    />
  ));
}
function Bulk({ initial, close, reload }) {
  const [snapshot] = useState(initial),
    { run, error, busy } = useAction();
  const save = run(async (e) => {
    const values = new FormData(e.currentTarget),
      changes = [];
    for (const p of snapshot) {
      const row = Object.fromEntries(
        fields.map(([k]) => [k, Number(values.get(k + p.id))]),
      );
      if (
        fields.some(
          ([k]) =>
            row[k] !== Number(p[k] ?? (k === "low_stock_threshold" ? 10 : 0)),
        )
      )
        changes.push({
          id: p.id,
          ...row,
          prior_stock: p.stock_quantity,
          prior_regular: p.regular_price,
          prior_member: p.member_price,
        });
    }
    if (changes.length) await check(sb.rpc("bulk_products", { changes }));
    reload();
    close("تم حفظ التعديل السريع");
  });
  return (
    <Modal title="التعديل السريع" close={() => close("")} wide>
      <form className="stack" onSubmit={save}>
        <p>جميع المنتجات • {snapshot.length} سجلًا، بما فيها المنتجات المخفية</p>
        <div className="scroll">
          <table className="bulk">
            <thead>
              <tr>
                <th>المنتج</th>
                {fields.map(([k, t]) => (
                  <th key={k}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {snapshot.map((p) => (
                <tr key={p.id}>
                  <td>
                    {p.name}
                    {!p.is_active && " • مخفي"}
                  </td>
                  {fields.map(([k, t]) => (
                    <td key={k}>
                      <input
                        aria-label={t + " " + p.name}
                        name={k + p.id}
                        type="number"
                        min={0}
                        step={
                          k === "stock_quantity" || k === "low_stock_threshold"
                            ? 1
                            : "0.01"
                        }
                        defaultValue={
                          p[k] ?? (k === "low_stock_threshold" ? 10 : 0)
                        }
                        required
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Notice error={error} />
        <button disabled={busy} className="primary">
          حفظ جميع التعديلات
        </button>
      </form>
    </Modal>
  );
}
function Products({ rows, breakdown = {}, onlyLowInit = false, reload }) {
  const [p, edit] = useState(null),
    [term, search] = useState(""),
    [bulk, open] = useState(false),
    [onlyLow, setOnlyLow] = useState(onlyLowInit),
    [ok, success] = useState("");
  useEffect(() => {
    setOnlyLow(onlyLowInit);
  }, [onlyLowInit]);
  const { busy, error, run, setError } = useAction();
  const thresholdOf = (i) => Number(i.low_stock_threshold ?? 10);
  const isLow = (i) => i.is_active && i.stock_quantity <= thresholdOf(i);
  const lowCount = rows.filter(isLow).length;
  const save = run(async (e) => {
    const { picture, visible, ...values } = Object.fromEntries(
      new FormData(e.currentTarget),
    );
    const image_url = picture.size ? await upload(picture) : p.image_url;
    const record = {
      ...values,
      regular_price: Number(values.regular_price),
      member_price: Number(values.member_price),
      stock_quantity: Number(values.stock_quantity),
      low_stock_threshold: Number(values.low_stock_threshold ?? 10),
      image_url,
      is_active: !!visible,
      updated_at: new Date().toISOString(),
    };
    if (p.id) {
      const result = await check(
        sb
          .from("products")
          .update(record)
          .eq("id", p.id)
          .eq("stock_quantity", p.stock_quantity)
          .eq("updated_at", p.updated_at)
          .select("id"),
      );
      if (!result.length)
        throw Error("تغيّرت بيانات المنتج. افتحه مجددًا للتعديل.");
    } else await check(sb.from("products").insert(record));
    edit(null);
    success("تم حفظ المنتج");
    reload();
  });
  const remove = (row) =>
    run(async () => {
      if (!confirm("حذف " + row.name + "؟")) return;
      await check(sb.from("products").delete().eq("id", row.id));
      success("تم حذف المنتج");
      reload();
    });
  function start(item) {
    edit(item);
    setError("");
    success("");
  }
  const filtered = rows.filter(
    (i) =>
      (!onlyLow || isLow(i)) &&
      normalize(i.name + " " + i.category).includes(normalize(term)),
  );
  return (
    <>
      <div className="actions">
        <button
          className="primary"
          onClick={() => start({ is_active: true, low_stock_threshold: 10 })}
        >
          <Plus />
          إضافة منتج
        </button>
        <button className="outline" onClick={() => open(true)}>
          التعديل السريع
        </button>
      </div>
      <div className="tabs">
        <button
          className={!onlyLow ? "active" : ""}
          onClick={() => setOnlyLow(false)}
        >
          الكل ({rows.length})
        </button>
        <button
          className={onlyLow ? "active" : ""}
          onClick={() => setOnlyLow(true)}
        >
          نواقص المخزون ({lowCount})
        </button>
      </div>
      <input
        type="search"
        placeholder="ابحث في المخزون"
        value={term}
        onChange={(e) => search(e.target.value)}
      />
      <Notice error={!p && error} ok={ok} />
      {!filtered.length ? (
        <div className="empty panel">لا توجد منتجات مطابقة</div>
      ) : (
        <div className="inventory">
          {filtered.map((i) => {
            const b = breakdown[i.id] || {};
            const soldApp = Number(b.sold || 0);
            const reserved = Number(b.reserved || 0);
            const extSold = Number(b.external_sold || 0);
            const thr = thresholdOf(i);
            const out = i.stock_quantity <= 0;
            const near = !out && i.is_active && i.stock_quantity <= thr;
            return (
              <div key={i.id} className="panel bar">
                <img src={i.image_url} alt="" loading="lazy" />
                <div className="grow stack gap-1">
                  <div className="bar flex-wrap">
                    <strong>{i.name}</strong>
                    {out ? (
                      <span className="badge rejected">
                        نفد من المخزن — مخفي عن الزبائن
                      </span>
                    ) : near ? (
                      <span className="badge pending">
                        قريب ينتهي — وقت الاستيراد
                      </span>
                    ) : !i.is_active ? (
                      <span className="badge">مخفي</span>
                    ) : null}
                  </div>
                  <p>
                    المتبقي بالمخزن: <b>{i.stock_quantity}</b> • المباع فعلياً:{" "}
                    <b>{soldApp}</b> • المحجوز: <b>{reserved}</b>
                    {extSold > 0 && (
                      <>
                        {" "}
                        • خارج المتجر: <b>{extSold}</b>
                      </>
                    )}{" "}
                    • حد التنبيه: <b>{thr}</b>
                  </p>
                  <p>
                    {money(i.regular_price)} / {money(i.member_price)}
                  </p>
                </div>
                <button
                  className="icon"
                  aria-label="تعديل"
                  onClick={() => start(i)}
                >
                  <Pencil />
                </button>
                <button
                  className="icon liked"
                  aria-label="حذف"
                  disabled={busy}
                  onClick={remove(i)}
                >
                  <Trash2 />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {bulk && (
        <Bulk
          initial={rows}
          close={(s) => {
            open(false);
            success(s);
          }}
          reload={reload}
        />
      )}
      {p && (
        <Modal
          title={p.id ? "تعديل المنتج" : "إضافة منتج"}
          close={() => edit(null)}
        >
          <form className="stack" onSubmit={save}>
            <Field label="الاسم والوزن" name="name" defaultValue={p.name} />
            <Field
              label="التصنيف"
              name="category"
              list="categories"
              defaultValue={p.category}
            />
            <datalist id="categories">
              {[...new Set(rows.map((r) => r.category))].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </datalist>
            <Field
              label="الوصف"
              name="description"
              defaultValue={p.description}
              required={false}
              maxLength={400}
            />
            <Field
              label="صورة المنتج"
              type="file"
              name="picture"
              required={!p.id}
              accept="image/jpeg,image/webp,image/png"
            />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Prices p={p} />
            </div>
            <label className="actions">
              <input
                type="checkbox"
                defaultChecked={p.is_active}
                name="visible"
              />
              إظهار في المتجر
            </label>
            <Notice error={error} />
            <button disabled={busy} className="primary">
              حفظ المنتج
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
function Preferences({ settings: s, reload }) {
  const { run, error, busy } = useAction(),
    [ok, saved] = useState(""),
    [tgEnabled, setTgEnabled] = useState(s.telegram_enabled ?? true),
    [tgChatId, setTgChatId] = useState(s.telegram_chat_id || ""),
    [tgBusy, setTgBusy] = useState(""),
    [tgMsg, setTgMsg] = useState({ ok: "", error: "", botUrl: "" }),
    [pauseReg, setPauseReg] = useState(!!s.pause_regular_orders),
    [pauseMem, setPauseMem] = useState(!!s.pause_member_orders),
    [pauseRegMsg, setPauseRegMsg] = useState(
      s.pause_regular_message || PRESET_MONTHLY_CLOSED,
    ),
    [pauseMemMsg, setPauseMemMsg] = useState(
      s.pause_member_message || PRESET_MONTHLY_CLOSED,
    ),
    [pauseDur, setPauseDur] = useState(s.pause_duration_text || "");

  useEffect(() => {
    setTgEnabled(s.telegram_enabled ?? true);
    setTgChatId(s.telegram_chat_id || "");
    setPauseReg(!!s.pause_regular_orders);
    setPauseMem(!!s.pause_member_orders);
    setPauseRegMsg(s.pause_regular_message || PRESET_MONTHLY_CLOSED);
    setPauseMemMsg(s.pause_member_message || PRESET_MONTHLY_CLOSED);
    setPauseDur(s.pause_duration_text || "");
  }, [
    s.telegram_enabled,
    s.telegram_chat_id,
    s.pause_regular_orders,
    s.pause_member_orders,
    s.pause_regular_message,
    s.pause_member_message,
    s.pause_duration_text,
  ]);

  async function runTelegram(action) {
    setTgBusy(action);
    setTgMsg({ ok: "", error: "", botUrl: "" });
    try {
      const payload =
        action === "test"
          ? { action: "test", chat_id: tgChatId.trim() }
          : { action: "fetch_chat_id" };
      const res = await adminTelegram(payload);
      if (action === "fetch_chat_id") {
        setTgChatId(res.chat_id);
        setTgMsg({
          ok: `تم الربط التلقائي بنجاح (${res.chat_name || res.chat_id}) وحُفظ Chat ID.`,
          error: "",
          botUrl: res.bot_url || "",
        });
        reload();
      } else {
        setTgMsg({
          ok: "تم إرسال الإشعار التجريبي على التلجرام بنجاح.",
          error: "",
          botUrl: res.bot_url || "",
        });
      }
    } catch (e) {
      setTgMsg({
        ok: "",
        error: e.message || "تعذّر تنفيذ إجراء التلجرام",
        botUrl: e.bot_url || "",
      });
    } finally {
      setTgBusy("");
    }
  }

  return (
    <form
      className="panel stack"
      onSubmit={run(async (e) => {
        saved("");
        const { logo, ...data } = Object.fromEntries(
          new FormData(e.currentTarget),
        );
        if (logo.size) data.logo_url = await upload(logo);
        data.whatsapp_number = phone(data.whatsapp_number).replace(/^0/, "218");
        data.telegram_enabled = !!tgEnabled;
        data.telegram_chat_id = tgChatId.trim();
        data.pause_regular_orders = !!pauseReg;
        data.pause_member_orders = !!pauseMem;
        data.pause_regular_message = pauseRegMsg.trim() || PRESET_MONTHLY_CLOSED;
        data.pause_member_message = pauseMemMsg.trim() || PRESET_MONTHLY_CLOSED;
        data.pause_duration_text = pauseDur.trim();
        await check(
          sb
            .from("store_settings")
            .update({ ...data, updated_at: new Date().toISOString() })
            .eq("id", 1)
            .select()
            .single(),
        );
        saved("تم تحديث إعدادات المتجر");
        reload();
      })}
    >
      <h2>إعدادات المتجر</h2>
      <Field
        label="اسم الشركة"
        name="company_name"
        defaultValue={s.company_name}
      />
      <Field
        label="اسم العلامة التجارية"
        name="brand_name"
        defaultValue={s.brand_name}
      />
      <Field
        label="رفع شعار جديد"
        type="file"
        name="logo"
        required={false}
        accept="image/jpeg,image/webp,image/png"
      />
      <Field
        label="رقم واتساب مع مفتاح الدولة"
        dir="ltr"
        type="tel"
        name="whatsapp_number"
        defaultValue={s.whatsapp_number}
      />
      <Field
        label="رسوم التوصيل بالدينار الليبي"
        name="delivery_fee"
        type="number"
        step="0.01"
        min="0"
        defaultValue={s.delivery_fee}
      />
      <section className="update-box stack">
        <h3>التحكم في استقبال الطلبات / إيقاف المتجر</h3>
        <div className="actions">
          <button
            type="button"
            className={pauseReg ? "danger" : "outline"}
            onClick={() => setPauseReg(!pauseReg)}
          >
            {pauseReg ? <PauseCircle /> : <PlayCircle />}
            الزبائن العاديون: {pauseReg ? "موقوف" : "مفتوح"}
          </button>
          <button
            type="button"
            className={pauseMem ? "danger" : "outline"}
            onClick={() => setPauseMem(!pauseMem)}
          >
            {pauseMem ? <PauseCircle /> : <PlayCircle />}
            الأعضاء فقط: {pauseMem ? "موقوف" : "مفتوح"}
          </button>
          <button
            type="button"
            className={pauseReg && pauseMem ? "primary" : "danger"}
            onClick={() => {
              const allPaused = pauseReg && pauseMem;
              setPauseReg(!allPaused);
              setPauseMem(!allPaused);
            }}
          >
            {pauseReg && pauseMem ? <PlayCircle /> : <PauseCircle />}
            {pauseReg && pauseMem
              ? "تشغيل المتجر بالكامل"
              : "إيقاف المتجر بالكامل"}
          </button>
        </div>
        <div className="preset-row">
          <small>نصوص جاهزة سريعة:</small>
          <button
            type="button"
            className="outline"
            onClick={() => {
              setPauseRegMsg(PRESET_MONTHLY_CLOSED);
              setPauseMemMsg(PRESET_MONTHLY_CLOSED);
            }}
          >
            انتهاء حصة الشهر / نفاد البضاعة
          </button>
          <button
            type="button"
            className="outline"
            onClick={() => {
              setPauseRegMsg(PRESET_TEMP_CLOSED);
              setPauseMemMsg(PRESET_TEMP_CLOSED);
            }}
          >
            عطلة / إغلاق مؤقت
          </button>
        </div>
        <Field label="رسالة الإيقاف للزبائن العاديين">
          <textarea
            value={pauseRegMsg}
            onChange={(e) => setPauseRegMsg(e.target.value)}
            maxLength={500}
          />
        </Field>
        <Field label="رسالة الإيقاف للأعضاء">
          <textarea
            value={pauseMemMsg}
            onChange={(e) => setPauseMemMsg(e.target.value)}
            maxLength={500}
          />
        </Field>
        <Field
          label="مدة الإيقاف أو موعد العودة (اختياري)"
          placeholder="مثال: لمدة أسبوع أو بداية الشهر القادم"
          name="pause_duration_text"
          required={false}
          maxLength={120}
          value={pauseDur}
          onChange={(e) => setPauseDur(e.target.value)}
        />
        <small>اضغط «حفظ الإعدادات» بالأسفل لتطبيق حالة الإيقاف والرسائل فوراً.</small>
      </section>
      <section className="update-box stack">
        <h3>إشعارات التلجرام</h3>
        <label className="actions">
          <input
            type="checkbox"
            checked={tgEnabled}
            onChange={(e) => setTgEnabled(e.target.checked)}
          />
          تفعيل إشعارات التلجرام للطلبات وتوثيق البطاقات
        </label>
        <Field
          label="Chat ID"
          dir="ltr"
          name="telegram_chat_id"
          required={false}
          maxLength={64}
          placeholder="اضغط «ربط تلقائي» بعد فتح البوت والضغط على Start"
          value={tgChatId}
          onChange={(e) => setTgChatId(e.target.value)}
        />
        <div className="actions">
          <button
            type="button"
            className="outline"
            disabled={!!tgBusy || busy}
            onClick={() => runTelegram("fetch_chat_id")}
          >
            <RefreshCw />
            {tgBusy === "fetch_chat_id" ? "جارٍ الربط…" : "ربط تلقائي"}
          </button>
          <button
            type="button"
            className="outline"
            disabled={!!tgBusy || busy}
            onClick={() => runTelegram("test")}
          >
            <Send />
            {tgBusy === "test" ? "جارٍ الإرسال…" : "إرسال إشعار تجريبي"}
          </button>
        </div>
        <Notice error={tgMsg.error} ok={tgMsg.ok} />
        {tgMsg.botUrl && (
          <small>
            رابط البوت:{" "}
            <a
              className="subtle"
              href={tgMsg.botUrl}
              target="_blank"
              rel="noopener noreferrer"
              dir="ltr"
            >
              {tgMsg.botUrl}
            </a>
          </small>
        )}
      </section>
      <Notice error={error} ok={ok} />
      <button disabled={busy} className="primary">
        حفظ الإعدادات
      </button>
    </form>
  );
}
