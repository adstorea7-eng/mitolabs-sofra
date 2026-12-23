import React, { useState, useEffect } from "react";
import {
  CheckCircle2,
  IdCard,
  ShoppingBasket,
  ArrowLeft,
  Lock,
  AlertTriangle,
} from "lucide-react";
import {
  db,
  lookup,
  rpc,
  check,
  useAction,
  upload,
  notifyTelegram,
} from "./api";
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
import {
  groupPickupPoints,
  INVALID_CITY_MESSAGE,
  formatCityAddress,
} from "./utils/cities";

export function Membership({ member, onChange, close }) {
  const [join, setJoin] = useState(false),
    [done, setDone] = useState(false),
    [step, setStep] = useState("phone"),
    [pinStatus, setPinStatus] = useState(null),
    [loginPhone, setLoginPhone] = useState("");
  const { run, error, busy, setError } = useAction();

  function resetLogin() {
    setStep("phone");
    setPinStatus(null);
    setError("");
  }

  const submit = run(async (e) => {
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (join) {
      const row = memberRow(f.full_name, f.phone, f.card_number);
      const existing = await lookup(row.phone);
      if (existing?.found && existing.status === "approved")
        throw Error("هذا الرقم موثّق بالفعل — يمكنك الدخول مباشرة");
      if (existing?.found && existing.status === "pending")
        throw Error("لديك طلب توثيق قيد المراجعة حالياً");
      if (existing?.found && existing.status === "suspended")
        throw Error("هذا الرقم موقوف حالياً — تواصل مع إدارة المتجر");
      const url = await upload(f.file, true);
      await rpc("submit_membership_request", {
        p_full_name: row.full_name,
        p_phone: row.phone,
        p_card_number: row.card_number,
        p_card_image_url: url,
      });
      notifyTelegram({
        action: "new_member",
        card_number: row.card_number || "",
        phone: row.phone,
      });
      setDone(true);
      return;
    }

    if (step === "phone") {
      const p = phone(f.phone);
      const st = await rpc("check_phone_pin_status", { p_phone: p });
      setLoginPhone(p);
      setPinStatus(st);
      setStep("pin");
      return;
    }

    const pin = digits(f.pin);
    if (!/^[0-9]{4,6}$/.test(pin))
      throw Error("الرمز السري يجب أن يتكون من 4 إلى 6 أرقام فقط");
    if (!pinStatus?.has_pin && pin !== digits(f.pin_confirm))
      throw Error("الرمز السري وتأكيده غير متطابقين");

    const m = await rpc("verify_member_with_pin", {
      p_phone: loginPhone,
      p_pin: pin,
    });
    if (!m.found)
      throw Error(
        "لم نجد عضوية معتمدة بهذا الرقم. يمكنك توثيق بطاقة جديدة من التبويب المجاور.",
      );
    if (m.status !== "approved")
      throw Error(
        "حالة العضوية: " +
          (m.status === "pending"
            ? "قيد المراجعة"
            : labels[m.status] || m.status),
      );
    // Keep strictly the profile tied to loginPhone
    onChange({
      id: m.id,
      full_name: m.full_name,
      phone: loginPhone,
      card_number: m.card_number || null,
      status: "approved",
    });
    close();
  });

  return (
    <Modal title="بطاقة الخصم / دخول الأعضاء" close={close}>
      {member ? (
        <div className="stack">
          <div className="member-card">
            <IdCard />
            <h2>{member.full_name}</h2>
            <p dir="ltr">{member.phone}</p>
            <p>{member.card_number || "عضو موثّق"}</p>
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
          <h3>تم إرسال البطاقة للمراجعة</h3>بعد الاعتماد، ادخل برقم هاتفك
          ورمزك السري.
        </div>
      ) : (
        <>
          <div className="tabs">
            <button
              disabled={busy}
              className={!join ? "active" : ""}
              onClick={() => {
                setJoin(false);
                resetLogin();
              }}
            >
              دخول عضو موثّق
            </button>
            <button
              disabled={busy}
              className={join ? "active" : ""}
              onClick={() => {
                setJoin(true);
                resetLogin();
              }}
            >
              توثيق بطاقة جديدة
            </button>
          </div>
          <form
            key={String(join) + "-" + step}
            onSubmit={submit}
            className="stack"
          >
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
            ) : step === "phone" ? (
              <>
                <p>
                  أدخل رقم هاتفك للتحقق من الرمز السري وتفعيل أسعار الأعضاء.
                </p>
                <Field
                  label="رقم الهاتف"
                  name="phone"
                  type="tel"
                  dir="ltr"
                  placeholder="09xxxxxxxx"
                  defaultValue={loginPhone}
                />
              </>
            ) : (
              <>
                <div className="alert good flex items-center gap-2">
                  <Lock size={18} />
                  <span>
                    {pinStatus?.has_pin
                      ? "أدخل رمزك السري للرقم "
                      : "حماية حسابك (لأول مرة فقط) للرقم "}
                    <b dir="ltr">{loginPhone}</b>
                  </span>
                </div>
                <Field
                  label={
                    pinStatus?.has_pin
                      ? "الرمز السري (4 إلى 6 أرقام)"
                      : "أنشئ رمزاً سرياً جديداً (4 إلى 6 أرقام)"
                  }
                  name="pin"
                  type="password"
                  inputMode="numeric"
                  dir="ltr"
                  minLength={4}
                  maxLength={6}
                  placeholder="••••"
                />
                {!pinStatus?.has_pin && (
                  <Field
                    label="تأكيد الرمز السري"
                    name="pin_confirm"
                    type="password"
                    inputMode="numeric"
                    dir="ltr"
                    minLength={4}
                    maxLength={6}
                    placeholder="••••"
                  />
                )}
              </>
            )}
            <Notice error={error} />
            <button disabled={busy} className="primary">
              {join ? <IdCard /> : <Lock />}
              {busy
                ? "جارٍ التحقق…"
                : join
                  ? "إرسال للتوثيق"
                  : step === "phone"
                    ? "متابعة"
                    : pinStatus?.has_pin
                      ? "تفعيل أسعار الأعضاء"
                      : "حفظ الرمز وتفعيل العضوية"}
            </button>
            {!join && step === "pin" && (
              <button
                type="button"
                className="subtle"
                disabled={busy}
                onClick={resetLogin}
              >
                تغيير رقم الهاتف
              </button>
            )}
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
      <label className="field">
        <span>رقم عضوية شركة الروافد</span>
        <input
          name="card_number"
          dir="auto"
          autoComplete="off"
          maxLength={60}
          placeholder="أدخل الرقم المطبوع على بطاقة شركة الروافد فقط"
        />
        <small className="field-hint">
          أدخل الرقم المطبوع على بطاقة شركة الروافد فقط (لا تكتب رقماً من عندك)
        </small>
      </label>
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
  editingPin = "",
  membersOnly = false,
  onOpenMember = null,
}) {
  const [checkout, setCheckout] = useState(false),
    [extra, setExtra] = useState(""),
    [phoneInput, setPhoneInput] = useState(member?.phone || ""),
    [memberValid, setMemberValid] = useState(true),
    [pinPrompt, setPinPrompt] = useState(null),
    [pendingForm, setPendingForm] = useState(null),
    [pickupRows, setPickupRows] = useState([]),
    [pickupLoading, setPickupLoading] = useState(false);
  const { run, error, busy, setError } = useAction();

  useEffect(() => {
    if (!checkout || editing) return;
    let active = true;
    setPickupLoading(true);
    db.from("pickup_points")
      .select("id, hub_name, city_name, is_active, sort_order")
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (active && !error) setPickupRows(data || []);
      })
      .finally(() => {
        if (active) setPickupLoading(false);
      });
    return () => {
      active = false;
    };
  }, [checkout, editing]);

  useEffect(() => {
    if (!checkout || editing || !member?.phone) return;
    let active = true;
    lookup(member.phone)
      .then((r) => {
        if (active) setMemberValid(!!(r?.found && r.status === "approved"));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [checkout, editing, member?.phone]);

  const pickupGroups = groupPickupPoints(pickupRows);
  const club = editing ? editing.is_member_pricing : !!(member && memberValid);
  const effectiveIsMember = club || (!editing && membersOnly && !!member);
  const pausedHere =
    !editing &&
    (effectiveIsMember
      ? !!settings.pause_member_orders
      : !!settings.pause_regular_orders);
  const pauseText = effectiveIsMember
    ? settings.pause_member_message ||
      "نعتذر، تم إيقاف استقبال طلبات الأعضاء حالياً."
    : settings.pause_regular_message ||
      "نعتذر، تم إيقاف استقبال الطلبات حالياً.";
  const pauseDur = String(settings.pause_duration_text || "").trim();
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
        p_pin: editingPin,
      });
      onOrder();
      return;
    }
    const p_customer_phone = phone(f.phone);
    if (!f.city) throw Error(INVALID_CITY_MESSAGE);
    const formattedAddress = formatCityAddress(
      f.city,
      f.address_detail,
      pickupRows,
    );
    if (member?.phone && (await lookup(member.phone)).status !== "approved")
      throw Error("تغيّرت حالة العضوية. أعد فتح المتجر لتحديث الأسعار.");
    const status = await rpc("check_phone_pin_status", {
      p_phone: p_customer_phone,
    });
    setPendingForm({
      customer_name: f.name.trim(),
      customer_phone: p_customer_phone,
      customer_address: formattedAddress,
      notes: f.notes.trim(),
      items: p_items,
    });
    setPinPrompt(status);
  });

  const confirmWithPin = run(async (e) => {
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const pin = digits(f.pin);
    if (!/^[0-9]{4,6}$/.test(pin))
      throw Error("الرمز السري يجب أن يتكون من 4 إلى 6 أرقام فقط");
    if (!pinPrompt?.has_pin && pin !== digits(f.pin_confirm))
      throw Error("الرمز السري وتأكيده غير متطابقين");

    const order = await rpc("create_order_with_stock", {
      p_customer_name: pendingForm.customer_name,
      p_customer_phone: pendingForm.customer_phone,
      p_customer_address: pendingForm.customer_address,
      p_card_number: null,
      p_notes: pendingForm.notes,
      p_items: pendingForm.items,
      p_pin: pin,
    });
    notifyTelegram({ action: "new_order", order_id: order.order_id });
    setPinPrompt(null);
    setPendingForm(null);
    onOrder({
      ...order,
      customer_address: order.customer_address || pendingForm.customer_address,
      notes: pendingForm.notes,
      id: order.order_id,
      status: "pending",
    });
  });

  if (pinPrompt && pendingForm) {
    const isFirst = !pinPrompt.has_pin;
    return (
      <Modal
        title={
          isFirst
            ? "حماية حسابك (لأول مرة فقط)"
            : "أدخل رمزك السري لتأكيد الطلب"
        }
        close={() => {
          if (!busy) {
            setPinPrompt(null);
            setError("");
          }
        }}
      >
        <form onSubmit={confirmWithPin} className="stack">
          <div className="alert good flex items-center gap-2">
            <Lock size={18} />
            <span>
              {isFirst ? (
                <>
                  أنشئ رمزاً سرياً خاصاً برقم{" "}
                  <b dir="ltr">{pendingForm.customer_phone}</b> لحماية طلباتك
                  وعضويتك.
                </>
              ) : (
                <>
                  أدخل الرمز السري المحفوظ للرقم{" "}
                  <b dir="ltr">{pendingForm.customer_phone}</b> لإتمام الطلب.
                </>
              )}
            </span>
          </div>
          <Field
            label={
              isFirst
                ? "الرمز السري الجديد (4 إلى 6 أرقام)"
                : "الرمز السري (4 إلى 6 أرقام)"
            }
            name="pin"
            type="password"
            inputMode="numeric"
            dir="ltr"
            minLength={4}
            maxLength={6}
            placeholder="••••"
          />
          {isFirst && (
            <Field
              label="تأكيد الرمز السري"
              name="pin_confirm"
              type="password"
              inputMode="numeric"
              dir="ltr"
              minLength={4}
              maxLength={6}
              placeholder="••••"
            />
          )}
          <Notice error={error} />
          <button className="primary" disabled={busy}>
            <Lock />
            {busy
              ? "جارٍ التأكيد…"
              : isFirst
                ? "حفظ الرمز وتأكيد الطلب"
                : "تأكيد الطلب"}
          </button>
          <button
            type="button"
            className="subtle"
            disabled={busy}
            onClick={() => {
              setPinPrompt(null);
              setError("");
            }}
          >
            العودة لبيانات الطلب
          </button>
        </form>
      </Modal>
    );
  }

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
                    />
                    <Field label="المدينة / نقطة الاستلام">
                      <select
                        name="city"
                        required
                        defaultValue=""
                        disabled={pickupLoading}
                      >
                        <option value="" disabled>
                          {pickupLoading
                            ? "جارٍ تحميل المدن المتاحة…"
                            : pickupGroups.length
                              ? "اختر المدينة / نقطة الاستلام…"
                              : "لا توجد مدن متاحة حالياً"}
                        </option>
                        {pickupGroups.map((g) => (
                          <optgroup key={g.hub} label={g.label}>
                            {g.cities.map((c) => (
                              <option key={c} value={c}>
                                {c === g.hub
                                  ? `${c} (نقطة استلام رئيسية)`
                                  : `${c} — نقطة استلام: ${g.hub}`}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </Field>
                    <Field
                      label="تفاصيل إضافية للعنوان / أقرب نقطة دالّة (اختياري)"
                      name="address_detail"
                      required={false}
                      maxLength={200}
                      placeholder="المنطقة، الشارع، أو أقرب نقطة دالّة"
                    />
                    <Field label="ملاحظات (اختياري)">
                      <textarea name="notes" maxLength={500} />
                    </Field>
                    <small>
                      يتم التحقق من العضوية وحماية حسابك تلقائياً عبر{" "}
                      <b>رقم الهاتف + الرمز السري</b> في الخطوة التالية.
                    </small>
                    {club && (
                      <Notice
                        ok={
                          member?.full_name
                            ? `تم تفعيل أسعار الأعضاء — ${member.full_name} (${member.card_number || "عضو موثّق"})`
                            : "تم تفعيل أسعار الأعضاء"
                        }
                      />
                    )}
                    {membersOnly && !member && !club && (
                      <div role="alert" className="alert pending stack gap-2">
                        <div className="flex items-center gap-2">
                          <AlertTriangle size={18} />
                          <span>
                            تنبيه: عضويتك غير مفعلة حالياً — سجّل دخولك برقمك
                            ورمزك السري هنا قبل التأكيد للحصول على سعر العضو
                          </span>
                        </div>
                        {onOpenMember && (
                          <button
                            type="button"
                            className="outline"
                            onClick={onOpenMember}
                          >
                            <IdCard />
                            تسجيل دخول العضوية الآن
                          </button>
                        )}
                      </div>
                    )}
                    <Totals sum={sum} fee={fee} />
                  </>
                )}
                <Notice error={error} />
                {pausedHere && (
                  <div role="alert" className="alert pause-banner stack gap-1">
                    <strong>{pauseText}</strong>
                    {pauseDur && (
                      <small>مدة الإيقاف / موعد العودة: {pauseDur}</small>
                    )}
                  </div>
                )}
                <button className="primary" disabled={busy || pausedHere}>
                  {busy
                    ? "جارٍ التحقق…"
                    : editing
                      ? "حفظ التعديلات"
                      : pausedHere
                        ? "استقبال الطلبات موقوف حالياً"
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
