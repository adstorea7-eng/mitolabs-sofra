import { createPortal } from "react-dom";
import React, { useEffect, useRef } from "react";
import {
  X,
  Minus,
  Plus,
  Trash2,
  ArrowRight,
  Printer,
  MessageCircle,
  LoaderCircle,
} from "lucide-react";
import { money, date, labels } from "./utils/values";
import { Capacitor, registerPlugin } from "@capacitor/core";
export const defaults = {
  company_name: "شركة الروافد العالمية الحديثة",
  brand_name: "Mitolabs - Sofra",
  delivery_fee: 0,
  whatsapp_number: "218935806964",
  telegram_enabled: true,
  telegram_chat_id: "",
  pause_regular_orders: false,
  pause_member_orders: false,
  pause_regular_message:
    "نعتذر، لقد تأخرت عن موعد التسجيل والطلب لهذا الشهر، وقد نفدت الكمية المتاحة وتم إغلاق الطلبات حالياً. يُرجى الانتظار حتى فتح باب الطلب لاستهلاك الشهر القادم.",
  pause_member_message:
    "نعتذر، لقد تأخرت عن موعد التسجيل والطلب لهذا الشهر، وقد نفدت الكمية المتاحة وتم إغلاق الطلبات حالياً. يُرجى الانتظار حتى فتح باب الطلب لاستهلاك الشهر القادم.",
  pause_duration_text: "",
  pause_member_registration: false,
  pause_registration_message:
    "نعتذر، تم إيقاف استقبال طلبات تسجيل العضويات الجديدة حالياً. يُرجى المحاولة لاحقاً.",
};
export function Brand({ settings: s = defaults }) {
  return (
    <a className="brand" href="/">
      <img
        src={s.logo_url || "/rawafed-logo.webp"}
        alt={s.company_name || "شركة الروافد العالمية الحديثة"}
      />
      <div>
        <strong>{s.company_name}</strong>
        <span dir="ltr">{s.brand_name}</span>
      </div>
    </a>
  );
}
export function Modal({ title, close, children, wide = false }) {
  const ref = useRef();
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      el.close();
      document.body.style.overflow = prev;
    };
  }, []);
  return createPortal(
    <dialog
      aria-label={title}
      ref={ref}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="modal-inner">
        <div className="modal-head bar no-print">
          <h2>{title}</h2>
          <button
            aria-label="إغلاق"
            type="button"
            className="icon"
            onClick={close}
          >
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>,
    document.body,
  );
}
export function Field({ label, children, ...attrs }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children || (
        <input required autoComplete="off" maxLength={120} {...attrs} />
      )}
    </label>
  );
}
export function Notice({ error, ok }) {
  return error ? (
    <div role="alert" className="alert">
      {error}
    </div>
  ) : ok ? (
    <div role="status" className="alert good">
      {ok}
    </div>
  ) : null;
}
export function Busy() {
  return (
    <div className="empty">
      <LoaderCircle className="animate-spin" /> جارٍ التحميل…
    </div>
  );
}
export function Back() {
  return (
    <a className="subtle" href="/">
      <ArrowRight size={18} /> العودة للمتجر
    </a>
  );
}
export function Stepper({ qty, max, change }) {
  return (
    <div className="stepper">
      <button
        type="button"
        aria-label="زيادة الكمية"
        disabled={qty >= max}
        onClick={() => change(qty + 1)}
      >
        <Plus />
      </button>
      <b>{qty}</b>
      <button
        type="button"
        aria-label={qty > 1 ? "إنقاص الكمية" : "إزالة"}
        onClick={() => change(qty - 1)}
      >
        {qty > 1 ? <Minus /> : <Trash2 />}
      </button>
    </div>
  );
}
export function Status({ value }) {
  return <span className={"badge " + value}>{labels[value]}</span>;
}
export function Totals({ sum, fee, total = Number(sum) + Number(fee) }) {
  return (
    <div className="totals">
      <div className="bar">
        المجموع<span>{money(sum)}</span>
      </div>
      <div className="bar">
        التوصيل<span>{Number(fee) ? money(fee) : "مجاني"}</span>
      </div>
      <div className="bar total">
        الإجمالي<strong>{money(total)}</strong>
      </div>
    </div>
  );
}
export function Invoice({ order: o, settings: s, close }) {
  const kind = o.is_member_pricing ? "عضو موثّق" : "سعر عادي";
  const details = [
    ["التاريخ", date(o.created_at)],
    ["الاسم", o.customer_name],
    ["الهاتف", o.customer_phone],
    ["البطاقة", o.card_number || "—"],
    ["نوع السعر", kind],
    ["العنوان", o.customer_address || "—"],
  ];
  const text = [
    s.company_name,
    s.brand_name,
    "فاتورة رقم #" + o.order_number,
    ...details.map((x) => x.join(" • ")),
    labels[o.status],
    ...o.items.map(
      (i) =>
        i.product_name +
        " × " +
        i.quantity +
        " × " +
        money(i.unit_price) +
        " = " +
        money(i.line_total),
    ),
    "المجموع " + money(o.subtotal),
    "التوصيل " + money(o.delivery_fee),
    "الإجمالي " + money(o.total_amount),
    o.notes,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <Modal title="الفاتورة الإلكترونية" close={close} wide>
      <article className="invoice stack">
        <div className="bar">
          <Brand settings={s} />
          <div className="text-left">
            <h2>فاتورة #{o.order_number}</h2>
            <Status value={o.status || "pending"} />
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
            {o.items.map((i, n) => (
              <tr key={n}>
                <td>{i.product_name}</td>
                <td>{Number(i.unit_price).toFixed(2)}</td>
                <td>{i.quantity}</td>
                <td>{money(i.line_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {o.notes && <p>ملاحظات الطلب • {o.notes}</p>}
        <Totals sum={o.subtotal} fee={o.delivery_fee} total={o.total_amount} />
        <div className="actions no-print">
          <button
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
            href={
              "https://wa.me/" +
              s.whatsapp_number.replace(/\D/g, "") +
              "?text=" +
              encodeURIComponent(text)
            }
          >
            <MessageCircle />
            إرسال الفاتورة للواتساب
          </a>
        </div>
      </article>
    </Modal>
  );
}
