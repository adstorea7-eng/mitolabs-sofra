import React, { useState, useEffect, useRef, useCallback } from "react";
import { CheckCircle2, IdCard, ShoppingBasket, ArrowLeft } from "lucide-react";
import {
  db,
  lookup,
  rpc,
  check,
  useAction,
  upload,
  message,
  notifyTelegram,
} from "./api";
import { Modal, Notice, Field, Stepper, Totals } from "./ui";
import {
  price,
  money,
  memberRow,
  phone,
  tryPhone,
  itemList,
  digits,
  labels,
  INVALID_CARD_MESSAGE,
  resolveCheckoutPricing,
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
      notifyTelegram({
        action: "new_member",
        card_number: row.card_number,
        phone: row.phone,
      });
      setDone(true);
    } else {
      const m = await lookup(f.id);
      if (!m.found)
        throw Error(
          INVALID_CARD_MESSAGE + ". يمكنك توثيق بطاقة جديدة.",
        );
      if (m.status !== "approved")
        throw Error(
          INVALID_CARD_MESSAGE +
            " (" +
            (m.status === "pending"
              ? "البطاقة قيد المراجعة"
              : labels[m.status]) +
            ").",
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
    [extra, setExtra] = useState(""),
    [phoneInput, setPhoneInput] = useState(member?.phone || ""),
    [cardInput, setCardInput] = useState(""),
    [cardLookup, setCardLookup] = useState(null),
    [phoneLookup, setPhoneLookup] = useState(null),
    [memberValid, setMemberValid] = useState(true);
  const cacheRef = useRef(new Map()),
    cardSeq = useRef(0),
    phoneSeq = useRef(0);
  const { run, error, busy } = useAction();

  const verifyCard = useCallback(async (rawCard) => {
    const card = digits(rawCard);
    if (!card) {
      setCardLookup(null);
      return;
    }
    if (card.length < 2) {
      setCardLookup({ query: card, result: { found: false } });
      return;
    }
    const cacheKey = "c:" + card;
    if (cacheRef.current.has(cacheKey)) {
      setCardLookup({ query: card, result: cacheRef.current.get(cacheKey) });
      return;
    }
    const seq = ++cardSeq.current;
    try {
      const result = await rpc("verify_member_lookup", { p_identifier: card });
      cacheRef.current.set(cacheKey, result);
      if (cardSeq.current === seq) setCardLookup({ query: card, result });
    } catch (e) {
      if (cardSeq.current === seq)
        setCardLookup({ query: card, error: message(e) });
    }
  }, []);

  const verifyPhone = useCallback(async (rawPhone) => {
    const normalized = tryPhone(rawPhone);
    if (!normalized) {
      setPhoneLookup(null);
      return;
    }
    const cacheKey = "p:" + normalized;
    if (cacheRef.current.has(cacheKey)) {
      setPhoneLookup({
        query: normalized,
        result: cacheRef.current.get(cacheKey),
      });
      return;
    }
    const seq = ++phoneSeq.current;
    try {
      const result = await rpc("verify_member_lookup", {
        p_identifier: normalized,
      });
      cacheRef.current.set(cacheKey, result);
      if (phoneSeq.current === seq)
        setPhoneLookup({ query: normalized, result });
    } catch (e) {
      if (phoneSeq.current === seq)
        setPhoneLookup({ query: normalized, error: message(e) });
    }
  }, []);

  useEffect(() => {
    if (!checkout || editing || !member) return;
    let active = true;
    rpc("verify_member_lookup", { p_identifier: member.card_number })
      .then((r) => {
        if (active)
          setMemberValid(
            !!(
              r?.found &&
              r.status === "approved" &&
              r.card_number === member.card_number
            ),
          );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [checkout, editing, member]);

  useEffect(() => {
    if (!checkout || editing || member) return;
    const card = digits(cardInput);
    if (!card) {
      cardSeq.current++;
      setCardLookup(null);
      return;
    }
    if (card.length < 2) {
      cardSeq.current++;
      setCardLookup({ query: card, result: { found: false } });
      return;
    }
    const cacheKey = "c:" + card;
    if (cacheRef.current.has(cacheKey)) {
      setCardLookup({ query: card, result: cacheRef.current.get(cacheKey) });
      return;
    }
    const timer = setTimeout(() => verifyCard(cardInput), 480);
    return () => clearTimeout(timer);
  }, [checkout, editing, member, cardInput, verifyCard]);

  useEffect(() => {
    if (!checkout || editing || member) return;
    if (digits(cardInput)) return;
    const normalized = tryPhone(phoneInput);
    if (!normalized) {
      phoneSeq.current++;
      setPhoneLookup(null);
      return;
    }
    const cacheKey = "p:" + normalized;
    if (cacheRef.current.has(cacheKey)) {
      setPhoneLookup({
        query: normalized,
        result: cacheRef.current.get(cacheKey),
      });
      return;
    }
    const timer = setTimeout(() => verifyPhone(phoneInput), 550);
    return () => clearTimeout(timer);
  }, [checkout, editing, member, cardInput, phoneInput, verifyPhone]);

  const pricing = resolveCheckoutPricing({
    editing,
    member,
    memberValid,
    cardInput: checkout ? cardInput : "",
    cardLookup,
    phoneInput: checkout ? phoneInput : "",
    phoneLookup,
  });
  const club = pricing.isMemberPricing;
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
      p_card_number: member?.card_number || digits(cardInput) || null,
      p_notes: f.notes.trim(),
      p_items,
    });
    notifyTelegram({ action: "new_order", order_id: order.order_id });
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
            {!checkout && (
              <>
                {club && <Notice ok="تم تفعيل أسعار الأعضاء" />}
                <Totals sum={sum} fee={fee} />
              </>
            )}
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
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      onBlur={() => {
                        if (!member && !digits(cardInput))
                          verifyPhone(phoneInput);
                      }}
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
                      <div className="stack card-verify-group">
                        <Field
                          label="رقم بطاقة الخصم (اختياري)"
                          name="card"
                          dir="auto"
                          required={false}
                          maxLength={60}
                          value={cardInput}
                          onChange={(e) => setCardInput(e.target.value)}
                          onBlur={() => verifyCard(cardInput)}
                        />
                        {pricing.status === "checking" && (
                          <small className="card-checking">
                            جارٍ التحقق من رقم البطاقة…
                          </small>
                        )}
                        {pricing.status === "invalid_card" && (
                          <div role="alert" className="alert warn-card">
                            {pricing.message}
                          </div>
                        )}
                        {pricing.status === "error" && (
                          <Notice error={pricing.message} />
                        )}
                      </div>
                    )}
                    {member && pricing.status === "invalid_card" && (
                      <div role="alert" className="alert warn-card">
                        {pricing.message}
                      </div>
                    )}
                    <Field label="ملاحظات (اختياري)">
                      <textarea name="notes" maxLength={500} />
                    </Field>
                    <small>
                      يُطبّق سعر العضو تلقائيًا عند إدخال بطاقة معتمدة، أو بترك
                      خانة البطاقة فارغة لعضو هاتفه معتمد.
                    </small>
                    {club && (
                      <Notice
                        ok={
                          pricing.memberName
                            ? "تم تفعيل أسعار الأعضاء — " + pricing.memberName
                            : "تم تفعيل أسعار الأعضاء"
                        }
                      />
                    )}
                    <Totals sum={sum} fee={fee} />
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
