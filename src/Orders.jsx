import React, { useState } from "react";
import { ReceiptText, Search } from "lucide-react";
import { Back, Brand, Notice, Status, Invoice, Busy } from "./ui";
import { Basket } from "./Checkout";
import { db, rpc, useLive, useRequest, useAction } from "./api";
import { date, money, phone, readLocal } from "./utils/values";

export default function Orders({ settings, products, refresh }) {
  const initialPhone =
    readLocal("member_v2", {})?.phone ||
    readLocal("customer_profile_v1", {})?.phone ||
    "";
  const [phoneNum, setPhoneNum] = useState(""),
    [invoice, setInvoice] = useState(null),
    [edit, setEdit] = useState(""),
    [cart, setCart] = useState({});
  const { busy, run, error } = useAction();

  const requests = useRequest(
    () => (phoneNum ? rpc("get_customer_orders", { p_phone: phoneNum }) : []),
    [phoneNum],
    [],
  );
  // Lightweight polling on public order tracking (no Realtime WebSocket)
  useLive(phoneNum ? db : null, "", requests.refresh, 25000);

  const target = requests.value.find(
    (o) => o.id === edit && o.status === "pending",
  );
  function start(o) {
    setEdit(o.id);
    setCart(Object.fromEntries(o.items.map((i) => [i.product_id, i.quantity])));
  }
  const cancel = (o) =>
    run(async () => {
      if (
        !confirm(
          "هل تريد إلغاء الطلب رقم " +
            o.order_number +
            " وإعادة الكميات للمخزون؟",
        )
      )
        return;
      await rpc("cancel_order_restore_stock", {
        p_order_id: o.id,
        p_customer_phone: phoneNum,
        p_by_customer: true,
      });
      requests.refresh();
      refresh();
    });
  const editingProducts = target
    ? products.map((p) => ({
        ...p,
        stock_quantity:
          p.stock_quantity +
          (target.items.find((i) => i.product_id === p.id)?.quantity || 0),
      }))
    : [];

  return (
    <>
      <header>
        <div className="wrap bar">
          <Brand settings={settings} />
          <Back />
        </div>
      </header>
      <main className="wrap narrow stack">
        <h1>طلباتي</h1>
        <form
          className="panel stack"
          onSubmit={run((e) => {
            const f = Object.fromEntries(new FormData(e.currentTarget));
            const n = phone(f.phone);
            if (n === phoneNum) requests.refresh();
            else {
              setEdit("");
              setPhoneNum(n);
            }
          })}
        >
          <p className="easy-lead">
            أدخل رقم هاتفك فقط لعرض طلباتك ومتابعة حالتها.
          </p>
          <label className="field">
            <span>رقم الهاتف</span>
            <input
              type="tel"
              inputMode="tel"
              name="phone"
              required
              dir="ltr"
              placeholder="09xxxxxxxx"
              defaultValue={initialPhone}
            />
          </label>
          <button className="primary big-cta">
            <Search />
            عرض طلباتي
          </button>
        </form>
        <Notice error={error || requests.error} />
        {phoneNum &&
          (requests.loading ? (
            <Busy />
          ) : !requests.error && requests.value.length === 0 ? (
            <div className="empty">
              <ReceiptText />
              لا توجد طلبات لهذا الرقم
            </div>
          ) : (
            requests.value
              .filter((o) => o.customer_phone === phoneNum)
              .map((o) => (
                <article className="panel stack" key={o.id}>
                  <div className="bar">
                    <h2>طلب #{o.order_number}</h2>
                    <Status value={o.status} />
                  </div>
                  <small>{date(o.created_at)}</small>
                  {o.items.map((i) => (
                    <div className="bar" key={i.id}>
                      <span>
                        {i.product_name} × {i.quantity}
                      </span>
                      <b>{money(i.line_total)}</b>
                    </div>
                  ))}
                  <div className="bar total">
                    <strong>{money(o.total_amount)}</strong>
                    <button className="outline" onClick={() => setInvoice(o)}>
                      <ReceiptText />
                      عرض الفاتورة
                    </button>
                  </div>
                  {o.status === "pending" && (
                    <div className="actions">
                      <button className="primary" onClick={() => start(o)}>
                        تعديل الطلب
                      </button>
                      <button
                        className="danger"
                        disabled={busy}
                        onClick={cancel(o)}
                      >
                        إلغاء الطلب
                      </button>
                    </div>
                  )}
                </article>
              ))
          ))}
        {invoice && (
          <Invoice
            order={invoice}
            settings={settings}
            close={() => setInvoice(null)}
          />
        )}
        {target && (
          <Basket
            close={() => setEdit("")}
            settings={settings}
            products={editingProducts}
            cart={cart}
            editing={target}
            change={(id, q) => setCart({ ...cart, [id]: q })}
            onOrder={() => {
              setEdit("");
              requests.refresh();
              refresh();
            }}
          />
        )}
      </main>
    </>
  );
}
