import React, { useState, useMemo } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import {
  Plus,
  Trash2,
  Store,
  X,
  ReceiptText,
  Printer,
  MessageCircle,
  Copy,
  Check,
} from "lucide-react";
import { admin as sb, check, useAction, useRequest, adminTelegram } from "./api";
import { Brand, Busy, Field, Modal, Notice, defaults } from "./ui";
import { date, money } from "./utils/values";

const todayTripoli = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Tripoli",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const typeLabel = { retail: "قطاعي", wholesale: "جملة" };
const fullTypeLabel = {
  retail: "بيع خارجي — قطاعي",
  wholesale: "بيع خارجي — جملة",
};
const extRef = (sale) =>
  "EXT-" + (1000 + Number(sale?.sale_number || 0));

function formatWhatsAppPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00218")) return digits.slice(2);
  if (digits.startsWith("218")) return digits;
  if (digits.startsWith("09") && digits.length === 10) return "218" + digits.slice(1);
  if (digits.startsWith("9") && digits.length === 9) return "218" + digits;
  return digits;
}

function ExternalInvoice({ sale, settings = defaults, close }) {
  const [copied, setCopied] = useState(false);
  const ref = extRef(sale);
  const typeText = fullTypeLabel[sale.sale_type] || "بيع خارجي";
  const timeText = sale.created_at ? date(sale.created_at) : sale.sale_date;
  const details = [
    ["التاريخ", timeText],
    ["نوع البيع", typeText],
    sale.customer_name && ["الاسم / المحل", sale.customer_name],
    sale.customer_phone && ["الهاتف", sale.customer_phone],
    sale.customer_address && ["العنوان", sale.customer_address],
  ].filter(Boolean);

  const items = Array.isArray(sale.items) ? sale.items : [];
  const invoiceText = [
    settings.company_name,
    settings.brand_name,
    `فاتورة بيع خارجي رقم #${ref}`,
    ...details.map(([k, v]) => `${k} • ${v}`),
    "",
    ...items.map(
      (i) =>
        `${i.product_name} × ${i.quantity} × ${money(i.unit_price)} = ${money(i.line_total)}`,
    ),
    "",
    `إجمالي الكمية: ${sale.total_quantity}`,
    `الإجمالي النهائي: ${money(sale.total_amount)}`,
    sale.note ? `ملاحظات: ${sale.note}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const waTarget = formatWhatsAppPhone(sale.customer_phone);
  const waHref =
    "https://wa.me/" +
    waTarget +
    "?text=" +
    encodeURIComponent(invoiceText);

  async function copyInvoice() {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(invoiceText);
      } else {
        const ta = document.createElement("textarea");
        ta.value = invoiceText;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {}
  }

  return (
    <Modal title="الفاتورة الإلكترونية — بيع خارج المتجر" close={close} wide>
      <article className="invoice stack">
        <div className="bar flex-wrap">
          <Brand settings={settings} />
          <div className="text-left stack gap-1">
            <h2 dir="ltr">فاتورة #{ref}</h2>
            <span
              className={
                "badge " + (sale.sale_type === "wholesale" ? "pending" : "good")
              }
            >
              {typeText}
            </span>
          </div>
        </div>
        <div className="details">
          {details.map(([k, v]) => (
            <div key={k}>
              <small>{k}</small>
              <b dir="auto">{v}</b>
            </div>
          ))}
        </div>
        <table>
          <thead>
            <tr>
              <th>المنتج</th>
              <th>السعر</th>
              <th>الكمية</th>
              <th>المجموع</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i, n) => (
              <tr key={i.id || n}>
                <td>{i.product_name}</td>
                <td>{Number(i.unit_price).toFixed(2)}</td>
                <td>{i.quantity}</td>
                <td>{money(i.line_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {sale.note && <p>ملاحظات • {sale.note}</p>}
        <div className="totals">
          <div className="bar">
            إجمالي الكمية<span>{sale.total_quantity}</span>
          </div>
          <div className="bar total">
            الإجمالي النهائي<strong>{money(sale.total_amount)}</strong>
          </div>
        </div>
        <div className="actions no-print">
          <button
            type="button"
            className="primary"
            onClick={() =>
              Capacitor.isNativePlatform()
                ? registerPlugin("InvoicePrint").print()
                : window.print()
            }
          >
            <Printer />
            طباعة / حفظ PDF
          </button>
          <a
            className="outline"
            target="_blank"
            rel="noopener noreferrer"
            href={waHref}
          >
            <MessageCircle />
            إرسال للواتساب
          </a>
          <button type="button" className="outline" onClick={copyInvoice}>
            {copied ? <Check /> : <Copy />}
            {copied ? "تم النسخ ✓" : "نسخ الفاتورة"}
          </button>
        </div>
      </article>
    </Modal>
  );
}

export default function ExternalSales({
  products,
  settings = defaults,
  revision,
  reload,
}) {
  const [showAdd, setShowAdd] = useState(false);
  const [invoice, setInvoice] = useState(null);
  const [typeFilter, setTypeFilter] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [ok, setOk] = useState("");
  const [lines, setLines] = useState([
    { product_id: "", quantity: 1, unit_price: "" },
  ]);
  const { busy, run, error, setError } = useAction();

  const salesReq = useRequest(
    async () => {
      let q = sb
        .from("external_sales")
        .select("*,items:external_sale_items(*)")
        .order("sale_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(200);
      if (typeFilter !== "all") q = q.eq("sale_type", typeFilter);
      if (fromDate) q = q.gte("sale_date", fromDate);
      if (toDate) q = q.lte("sale_date", toDate);
      return await check(q);
    },
    [revision, typeFilter, fromDate, toDate],
    [],
  );

  const summary = useMemo(() => {
    const list = salesReq.value || [];
    return list.reduce(
      (acc, s) => ({
        count: acc.count + 1,
        qty: acc.qty + Number(s.total_quantity || 0),
        amount: acc.amount + Number(s.total_amount || 0),
      }),
      { count: 0, qty: 0, amount: 0 },
    );
  }, [salesReq.value]);

  function openAdd() {
    setError("");
    setOk("");
    setLines([{ product_id: "", quantity: 1, unit_price: "" }]);
    setShowAdd(true);
  }

  function updateLine(idx, patch) {
    setLines((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
    );
  }

  const saveSale = run(async (e) => {
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const saleType = f.sale_type;
    const p_items = lines
      .filter((l) => l.product_id && Number(l.quantity) > 0)
      .map((l) => ({
        product_id: l.product_id,
        quantity: Number(l.quantity),
        unit_price: Number(l.unit_price),
      }));
    if (!p_items.length) throw Error("اختر منتجاً واحداً على الأقل بكمية صحيحة");
    if (p_items.some((i) => Number.isNaN(i.unit_price) || i.unit_price < 0))
      throw Error("تحقق من أسعار المنتجات");

    const res = await check(
      sb.rpc("admin_create_external_sale", {
        p_sale_type: saleType,
        p_sale_date: f.sale_date || todayTripoli(),
        p_note: f.note || "",
        p_items,
        p_customer_name: f.customer_name || "",
        p_customer_phone: f.customer_phone || "",
        p_customer_address: f.customer_address || "",
      }),
    );

    if (res?.low_stock_items?.length) {
      adminTelegram({
        action: "low_stock_alert",
        items: res.low_stock_items,
      }).catch(() => {});
    }

    setShowAdd(false);
    setOk(
      `تم تسجيل عملية بيع خارجي #${extRef(res)} وخصم الكميات من المخزون بنجاح`,
    );
    setInvoice(res);
    reload();
  });

  const deleteSale = (s) =>
    run(async () => {
      if (
        !confirm(
          `حذف عملية البيع الخارجي #${extRef(s)} واسترجاع الكميات (${s.total_quantity}) إلى المخزون؟`,
        )
      )
        return;
      await check(sb.rpc("admin_delete_external_sale", { p_sale_id: s.id }));
      setOk(`تم حذف البيع الخارجي #${extRef(s)} وإعادة الكمية للمخزون`);
      if (invoice?.id === s.id) setInvoice(null);
      reload();
    });

  return (
    <section className="stack">
      <div className="bar flex-wrap">
        <div>
          <h2>البيع خارج المتجر (قطاعي / جملة)</h2>
          <small>
            تُخصم الكميات مباشرة من المخزون وتُحسب في تقرير منفصل تماماً عن مبيعات
            التطبيق.
          </small>
        </div>
        <button type="button" className="primary" onClick={openAdd}>
          <Plus />
          تسجيل بيع خارجي
        </button>
      </div>

      <div className="metrics">
        <div className="panel">
          <p>عدد العمليات</p>
          <h2>{summary.count}</h2>
        </div>
        <div className="panel">
          <p>إجمالي الكمية المباعة</p>
          <h2>{summary.qty}</h2>
        </div>
        <div className="panel">
          <p>إجمالي القيمة</p>
          <h2>{money(summary.amount)}</h2>
        </div>
        <div className="panel">
          <p>نوع التقرير</p>
          <h2>خارج المتجر</h2>
        </div>
      </div>

      <div className="panel stack">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="نوع البيع">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
            >
              <option value="all">الكل (قطاعي وجملة)</option>
              <option value="retail">قطاعي فقط</option>
              <option value="wholesale">جملة فقط</option>
            </select>
          </Field>
          <Field label="من تاريخ">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </Field>
          <Field label="إلى تاريخ">
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </Field>
        </div>
        {(fromDate || toDate || typeFilter !== "all") && (
          <button
            type="button"
            className="subtle"
            onClick={() => {
              setTypeFilter("all");
              setFromDate("");
              setToDate("");
            }}
          >
            مسح الفلاتر
          </button>
        )}
      </div>

      <Notice error={salesReq.error || (!showAdd && error)} ok={ok} />

      {salesReq.loading ? (
        <Busy />
      ) : !salesReq.value.length ? (
        <div className="empty panel">
          <Store />
          لا توجد عمليات بيع خارج المتجر مطابقة
        </div>
      ) : (
        salesReq.value.map((s) => (
          <article key={s.id} className="panel stack">
            <div className="bar flex-wrap">
              <strong>
                فاتورة #{extRef(s)} • {s.sale_date}
                {s.customer_name ? ` • ${s.customer_name}` : ""}
              </strong>
              <span
                className={
                  "badge " + (s.sale_type === "wholesale" ? "pending" : "good")
                }
              >
                {typeLabel[s.sale_type] || s.sale_type}
              </span>
            </div>
            {(s.customer_phone || s.customer_address) && (
              <div className="actions">
                {s.customer_phone && (
                  <small dir="ltr">{s.customer_phone}</small>
                )}
                {s.customer_address && <small>{s.customer_address}</small>}
              </div>
            )}
            {(s.items || []).map((i) => (
              <div className="bar" key={i.id}>
                <span>
                  {i.product_name} × {i.quantity} × {money(i.unit_price)}
                </span>
                <b>{money(i.line_total)}</b>
              </div>
            ))}
            {s.note && <small>ملاحظة: {s.note}</small>}
            <div className="bar total flex-wrap">
              <span>
                الكمية: <b>{s.total_quantity}</b> • الإجمالي:{" "}
                <strong>{money(s.total_amount)}</strong>
              </span>
              <div className="actions">
                <button
                  type="button"
                  className="outline"
                  onClick={() => setInvoice(s)}
                >
                  <ReceiptText />
                  فاتورة
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={deleteSale(s)}
                >
                  <Trash2 />
                  حذف وإرجاع للمخزون
                </button>
              </div>
            </div>
          </article>
        ))
      )}

      {showAdd && (
        <Modal
          title="تسجيل عملية بيع خارج المتجر"
          close={() => !busy && setShowAdd(false)}
          wide
        >
          <form className="stack" onSubmit={saveSale}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="نوع البيع">
                <select name="sale_type" defaultValue="retail">
                  <option value="retail">قطاعي</option>
                  <option value="wholesale">جملة</option>
                </select>
              </Field>
              <Field
                label="تاريخ البيع"
                type="date"
                name="sale_date"
                defaultValue={todayTripoli()}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field
                label="اسم الزبون / المحل (اختياري)"
                name="customer_name"
                required={false}
                maxLength={120}
              />
              <Field
                label="رقم الهاتف (اختياري)"
                type="tel"
                name="customer_phone"
                dir="ltr"
                required={false}
                maxLength={30}
              />
              <Field
                label="العنوان (اختياري)"
                name="customer_address"
                required={false}
                maxLength={200}
              />
            </div>

            <div className="stack">
              <div className="bar">
                <strong>المنتجات المباعة</strong>
                <button
                  type="button"
                  className="outline"
                  onClick={() =>
                    setLines((prev) => [
                      ...prev,
                      { product_id: "", quantity: 1, unit_price: "" },
                    ])
                  }
                >
                  <Plus />
                  إضافة صنف
                </button>
              </div>
              {lines.map((row, idx) => {
                const selectedProd = products.find(
                  (p) => p.id === row.product_id,
                );
                return (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end panel"
                  >
                    <div className="sm:col-span-6">
                      <Field label="المنتج">
                        <select
                          required
                          value={row.product_id}
                          onChange={(e) => {
                            const pid = e.target.value;
                            const prod = products.find((p) => p.id === pid);
                            updateLine(idx, {
                              product_id: pid,
                              unit_price: prod ? String(prod.regular_price) : "",
                            });
                          }}
                        >
                          <option value="">اختر المنتج</option>
                          {products
                            .filter((p) => p.stock_quantity > 0)
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} (متوفر: {p.stock_quantity})
                              </option>
                            ))}
                        </select>
                      </Field>
                    </div>
                    <div className="sm:col-span-2">
                      <Field label="الكمية">
                        <input
                          required
                          type="number"
                          min="1"
                          max={selectedProd?.stock_quantity || undefined}
                          value={row.quantity}
                          onChange={(e) =>
                            updateLine(idx, { quantity: e.target.value })
                          }
                        />
                      </Field>
                    </div>
                    <div className="sm:col-span-3">
                      <Field label="السعر (د.ل)">
                        <input
                          required
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.unit_price}
                          onChange={(e) =>
                            updateLine(idx, { unit_price: e.target.value })
                          }
                        />
                      </Field>
                    </div>
                    <div className="sm:col-span-1">
                      {lines.length > 1 && (
                        <button
                          type="button"
                          className="icon liked"
                          aria-label="إزالة الصنف"
                          onClick={() =>
                            setLines((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <X />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <Field label="ملاحظة (اختياري)">
              <textarea name="note" maxLength={300} />
            </Field>
            <Notice error={error} />
            <button className="primary" disabled={busy}>
              {busy
                ? "جارٍ الحفظ والخصم…"
                : "حفظ وخصم من المخزون وعرض الفاتورة"}
            </button>
          </form>
        </Modal>
      )}

      {invoice && (
        <ExternalInvoice
          sale={invoice}
          settings={settings}
          close={() => setInvoice(null)}
        />
      )}
    </section>
  );
}
