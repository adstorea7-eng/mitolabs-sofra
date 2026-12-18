import React, { useState } from "react";
import { CheckCircle2, IdCard, ShoppingBasket, ArrowLeft } from "lucide-react";
import { db, lookup, rpc, check, useAction, upload } from "./api";
import { Modal, Notice, Field, Stepper, Totals } from "./ui";
import {
  price,
  money,
  memberRow,
  phone,
  itemList,
  digits,
  labels,
} from "./utils/values";

export function Membership({ member, onChange, close }) {
  const [join, setJoin] = useState(false),
    [done, setDone] = useState(false);
  const { run, error, busy, setError } = useAction();
  const submit = run(async (e) => {
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (join) {
      const row = memberRow(f.full_name, f.phone, f.card_number);
      if (
        (await lookup(row.phone)).found ||
        (await lookup(row.card_number)).found
      )
        throw Error("رقم الهاتف أو البطاقة مسجّل مسبقًا");
      const url = await upload(f.file, true);
      await check(
        db
          .from("members")
          .insert({ ...row, status: "pending", card_image_url: url }),
      );
      setDone(true);
    } else {
      const m = await lookup(f.id);
      if (!m.found)
        throw Error("لم نجد عضوية بهذا الرقم. يمكنك توثيق بطاقة جديدة.");
      if (m.status !== "approved")
        throw Error(
          m.status === "pending"
            ? "بطاقتك قيد المراجعة."
            : "وضع البطاقة • " + labels[m.status] + "، تواصل مع المتجر.",
        );
      onChange(m);
      close();
    }
  });
  return (
    <Modal title="بطاقة الخصم" close={close}>
      {member ? (
        <div className="stack">
          <div className="member-card">
            <IdCard />
            <h2>{member.full_name}</h2>
            <p>{member.card_number}</p>
            <p>تم تفعيل أسعار الأعضاء</p>
          </div>
          <button
            className="outline"
            onClick={() => {
              onChange(null);
              close();
            }}
          >
            تسجيل الخروج من العضوية
          </button>
        </div>
      ) : done ? (
        <div className="empty">
          <CheckCircle2 />
          <h3>تم إرسال البطاقة للمراجعة</h3>بعد الاعتماد، ادخل برقم هاتفك أو
          بطاقتك.
        </div>
      ) : (
        <>
          <div className="tabs">
            <button
              disabled={busy}
              className={!join ? "active" : ""}
              onClick={() => {
                setJoin(false);
                setError("");
              }}
            >
              دخول عضو موثّق
            </button>
            <button
              disabled={busy}
              className={join ? "active" : ""}
              onClick={() => {
                setJoin(true);
                setError("");
              }}
            >
              توثيق بطاقة جديدة
            </button>
          </div>
          <form key={String(join)} onSubmit={submit} className="stack">
            {join ? (
              <>
                <p>ترسل البطاقة للمراجعة مرة واحدة فقط.</p>
                <MemberFields />
                <Field
                  label="صورة البطاقة"
                  name="file"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                />
              </>
            ) : (
              <>
                <p>استخدم رقم الهاتف أو البطاقة لتفعيل أسعار الأعضاء.</p>
                <Field
                  label="رقم الهاتف أو رقم البطاقة"
                  name="id"
                  dir="auto"
                  placeholder="أدخل الرقم هنا"
                />
              </>
            )}
            <Notice error={error} />
            <button disabled={busy} className="primary">
              <IdCard />
              {busy
                ? "جارٍ التحقق…"
                : join
                  ? "إرسال للتوثيق"
                  : "تفعيل أسعار الأعضاء"}
            </button>
          </form>
        </>
      )}
    </Modal>
  );
}
export function MemberFields() {
  return (
    <>
      <Field label="الاسم الكامل" name="full_name" minLength={2} />
      <Field label="رقم الهاتف" type="tel" name="phone" dir="ltr" />
      <Field
        label="رقم البطاقة"
        name="card_number"
        dir="auto"
        minLength={2}
        maxLength={60}
      />
    </>
  );
}

export function Basket({
  close,
  member,
  settings,
  cart,
  products,
  change,
  onOrder,
  editing = null,
}) {
  const [checkout, setCheckout] = useState(false),
    [extra, setExtra] = useState("");
  const { run, error, busy } = useAction();
  const club = editing ? editing.is_member_pricing : !!member;
  const rows = products.filter((p) => cart[p.id] > 0),
    fee = editing?.delivery_fee ?? settings.delivery_fee;
  const sum = rows.reduce((acc, p) => acc + cart[p.id] * price(p, club), 0);
  const submit = run(async (e) => {
    const f = Object.fromEntries(new FormData(e.currentTarget)),
      p_items = itemList(cart);
    if (!p_items.length) throw Error("أضف منتجًا واحدًا على الأقل");
    if (editing) {
      await rpc("update_pending_order", {
        p_order_id: editing.id,
        p_customer_phone: editing.customer_phone,
        p_items,
      });
      onOrder();
      return;
    }
    const p_customer_phone = phone(f.phone);
    if (member && (await lookup(member.card_number)).status !== "approved")
      throw Error("تغيّرت حالة البطاقة. أعد فتح المتجر لتحديث الأسعار.");
    const order = await rpc("create_order_with_stock", {
      p_customer_name: f.name.trim(),
      p_customer_phone,
      p_customer_address: f.address.trim(),
      p_card_number: member?.card_number || digits(f.card) || null,
      p_notes: f.notes.trim(),
      p_items,
    });
    onOrder({
      ...order,
      customer_address: f.address.trim(),
      notes: f.notes.trim(),
      id: order.order_id,
      status: "pending",
    });
  });
  return (
    <Modal
      title={
        editing
          ? "تعديل الطلب #" + editing.order_number
          : checkout
            ? "إتمام الطلب"
            : "سلة المشتريات"
      }
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="stack">
        {editing && (
          <div className="flex gap-2">
            <select
              aria-label="منتج إضافي"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
            >
              <option value="">إضافة منتج آخر</option>
              {products
                .filter((p) => p.stock_quantity > 0 && !cart[p.id])
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            <button
              className="outline"
              disabled={!extra}
              onClick={() => {
                change(extra, 1);
                setExtra("");
              }}
            >
              إضافة
            </button>
          </div>
        )}
        {!rows.length ? (
          <div className="empty">
            <ShoppingBasket />
            <h3>السلة فارغة</h3>
            {!editing && (
              <button className="outline" onClick={close}>
                متابعة التسوّق
              </button>
            )}
          </div>
        ) : (
          <>
            {!checkout &&
              rows.map((p) => (
                <div className="basket-row" key={p.id}>
                  <img src={p.image_url} alt="" />
                  <div>
                    <strong>{p.name}</strong>
                    <p>{money(price(p, club) * cart[p.id])}</p>
                  </div>
                  <Stepper
                    qty={cart[p.id]}
                    max={p.stock_quantity}
                    change={(q) => change(p.id, q)}
                  />
                </div>
              ))}
            {club && <Notice ok="تم تفعيل أسعار الأعضاء" />}
            <Totals sum={sum} fee={fee} />
            {!checkout && !editing ? (
              <button className="primary" onClick={() => setCheckout(true)}>
                إتمام الطلب <ArrowLeft />
              </button>
            ) : (
              <form className="stack" onSubmit={submit}>
                {!editing && (
                  <>
                    <Field
                      label="الاسم الكامل"
                      name="name"
                      minLength={2}
                      autoComplete="name"
                      defaultValue={member?.full_name}
                    />
                    <Field
                      label="رقم الهاتف"
                      type="tel"
                      name="phone"
                      dir="ltr"
                      autoComplete="tel"
                      defaultValue={member?.phone}
                    />
                    <Field
                      label="عنوان التوصيل"
                      name="address"
                      minLength={3}
                      autoComplete="street-address"
                      maxLength={300}
                      placeholder="المدينة، المنطقة، أقرب نقطة دالّة"
                    />
                    {!member && (
                      <Field
                        label="رقم بطاقة الخصم (اختياري)"
                        name="card"
                        required={false}
                        maxLength={60}
                      />
                    )}
                    <Field label="ملاحظات (اختياري)">
                      <textarea name="notes" maxLength={500} />
                    </Field>
                    <small>
                      يُطبّق خصم العضوية تلقائيًا عند تطابق الهاتف أو البطاقة مع
                      عضوية معتمدة.
                    </small>
                  </>
                )}
                <Notice error={error} />
                <button className="primary" disabled={busy}>
                  {busy
                    ? "جارٍ الحفظ…"
                    : editing
                      ? "حفظ التعديلات"
                      : "تأكيد الطلب"}
                </button>
                {!editing && (
                  <button
                    type="button"
                    className="subtle"
                    disabled={busy}
                    onClick={() => setCheckout(false)}
                  >
                    العودة للسلة
                  </button>
                )}
              </form>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
