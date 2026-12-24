import React, { useState, useEffect } from "react";
import {
  CheckCircle2,
  IdCard,
  ShoppingBasket,
  ArrowLeft,
  AlertTriangle,
  Clock,
  MessageCircle,
} from "lucide-react";
import {
  db,
  lookup,
  rpc,
  useAction,
  upload,
  notifyTelegram,
} from "./api";
import { Modal, Notice, Field, Stepper, Totals, defaults } from "./ui";
import {
  price,
  money,
  memberRow,
  phone,
  itemList,
  readLocal,
} from "./utils/values";
import {
  groupPickupPoints,
  INVALID_CITY_MESSAGE,
  formatCityAddress,
} from "./utils/cities";

const PROFILE_KEY = "customer_profile_v1";

function loadProfile() {
  return readLocal(PROFILE_KEY, {}) || {};
}

function saveProfile(patch) {
  try {
    const prev = loadProfile();
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {}
}

function whatsappHelpHref(settings) {
  const num = String(
    settings?.whatsapp_number || defaults.whatsapp_number,
  ).replace(/\D/g, "");
  return `https://wa.me/${num}?text=${encodeURIComponent("مرحباً، أحتاج مساعدة في التسجيل أو الطلب")}`;
}

export function Membership({ member, settings = defaults, onChange, close }) {
  const saved = loadProfile();
  const [step, setStep] = useState("phone"); // "phone" | "register" | "pending" | "paused" | "done"
  const [enteredPhone, setEnteredPhone] = useState(saved.phone || "");
  const { run, error, busy, setError } = useAction();

  function resetToPhone() {
    setStep("phone");
    setError("");
  }

  const submit = run(async (e) => {
    const f = Object.fromEntries(new FormData(e.currentTarget));

    if (step === "phone") {
      const p = phone(f.phone);
      setEnteredPhone(p);
      saveProfile({ phone: p });

      const existing = await lookup(p);
      if (existing?.found && existing.status === "approved") {
        onChange({
          id: existing.id,
          full_name: existing.full_name,
          phone: p,
          card_number: existing.card_number || null,
          status: "approved",
        });
        saveProfile({
          name: existing.full_name || saved.name || "",
          phone: p,
        });
        close();
        return;
      }

      if (existing?.found && existing.status === "pending") {
        setStep("pending");
        return;
      }

      if (settings?.pause_member_registration) {
        setStep("paused");
        return;
      }

      setStep("register");
      return;
    }

    // Step: register (new / previously rejected or suspended member)
    if (settings?.pause_member_registration) {
      throw Error(
        settings.pause_registration_message ||
          defaults.pause_registration_message,
      );
    }

    const row = memberRow(f.full_name, enteredPhone || f.phone, f.card_number);
    if (!row.card_number) {
      throw Error("أدخل رقم عضوية شركة الروافد المطبوع على البطاقة");
    }

    const url = await upload(f.file, true);
    await rpc("submit_membership_request", {
      p_full_name: row.full_name,
      p_phone: row.phone,
      p_card_number: row.card_number,
      p_card_image_url: url,
    });
    saveProfile({ name: row.full_name, phone: row.phone });
    notifyTelegram({
      action: "new_member",
      card_number: row.card_number || "",
      phone: row.phone,
    });
    setStep("done");
  });

  const waHref = whatsappHelpHref(settings);

  return (
    <Modal title="تسجيل / دخول العضوية" close={close}>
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
      ) : step === "done" ? (
        <div className="empty stack">
          <CheckCircle2 />
          <h3>تم إرسال تسجيلك للمراجعة بنجاح</h3>
          <p>
            بمجرد اعتماد البطاقة من الإدارة، أدخل رقم هاتفك هنا وستتفعل لك أسعار
            الأعضاء مباشرة.
          </p>
          <button type="button" className="primary" onClick={close}>
            حسناً، العودة للمتجر
          </button>
        </div>
      ) : step === "pending" ? (
        <div className="stack">
          <div className="alert good stack gap-2">
            <div className="flex items-center gap-2">
              <Clock size={20} />
              <strong>طلب عضويتك قيد المراجعة حالياً</strong>
            </div>
            <p>
              الرقم <b dir="ltr">{enteredPhone}</b> مُسجّل لدينا وطلبك قيد
              المراجعة من الإدارة. بمجرد الاعتماد أدخل رقم هاتفك هنا وستتفعل لك
              أسعار الأعضاء تلقائياً.
            </p>
          </div>
          <button type="button" className="primary" onClick={close}>
            العودة للمتجر
          </button>
          <button
            type="button"
            className="subtle"
            onClick={resetToPhone}
          >
            تجربة رقم هاتف آخر
          </button>
        </div>
      ) : step === "paused" ? (
        <div className="stack">
          <div role="alert" className="alert pause-banner stack gap-1">
            <strong>
              {settings?.pause_registration_message ||
                defaults.pause_registration_message}
            </strong>
          </div>
          <button type="button" className="outline" onClick={resetToPhone}>
            تجربة رقم هاتف آخر
          </button>
        </div>
      ) : (
        <form key={step} onSubmit={submit} className="stack">
          {step === "phone" ? (
            <>
              <p className="easy-lead">
                أدخل رقم هاتفك فقط — إن كانت عضويتك مفعّلة ستدخل مباشرة، وإن كنت
                جديداً ستكمل تسجيل بطاقتك في خطوة واحدة.
              </p>
              <Field
                label="رقم الهاتف"
                name="phone"
                type="tel"
                inputMode="tel"
                dir="ltr"
                placeholder="09xxxxxxxx"
                defaultValue={enteredPhone}
              />
            </>
          ) : (
            <>
              <div className="alert good bar flex-wrap">
                <span>
                  تسجيل عضوية جديدة للرقم{" "}
                  <b dir="ltr">{enteredPhone}</b>
                </span>
                <button
                  type="button"
                  className="subtle"
                  disabled={busy}
                  onClick={resetToPhone}
                >
                  تغيير الرقم
                </button>
              </div>
              <Field
                label="الاسم الكامل"
                name="full_name"
                minLength={2}
                defaultValue={saved.name || ""}
                placeholder="اكتب اسمك الثلاثي"
              />
              <label className="field">
                <span>رقم عضوية شركة الروافد</span>
                <input
                  name="card_number"
                  dir="auto"
                  required
                  autoComplete="off"
                  maxLength={60}
                  placeholder="أدخل الرقم المطبوع على بطاقة شركة الروافد فقط"
                />
                <small className="field-hint">
                  أدخل الرقم المطبوع على بطاقة شركة الروافد فقط (لا تكتب رقماً
                  من عندك)
                </small>
              </label>
              <Field
                label="صورة إثبات بطاقة الحساسية"
                name="file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
              />
            </>
          )}
          <Notice error={error} />
          <button disabled={busy} className="primary big-cta">
            <IdCard />
            {busy
              ? "جارٍ التحقق…"
              : step === "phone"
                ? "متابعة"
                : "إرسال تسجيل العضوية"}
          </button>
          <a
            className="wa-help-link"
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle size={17} />
            تحتاج مساعدة؟ تواصل معنا عبر واتساب
          </a>
        </form>
      )}
    </Modal>
  );
}

export function MemberFields({ requireCard = false }) {
  return (
    <>
      <Field label="الاسم الكامل" name="full_name" minLength={2} />
      <Field label="رقم الهاتف" type="tel" name="phone" dir="ltr" />
      <label className="field">
        <span>رقم عضوية شركة الروافد</span>
        <input
          name="card_number"
          dir="auto"
          required={requireCard}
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
  membersOnly = false,
  onOpenMember = null,
}) {
  const saved = loadProfile();
  const [checkout, setCheckout] = useState(false),
    [extra, setExtra] = useState(""),
    [phoneInput, setPhoneInput] = useState(member?.phone || saved.phone || ""),
    [cityInput, setCityInput] = useState(saved.city || ""),
    [memberValid, setMemberValid] = useState(true),
    [pickupRows, setPickupRows] = useState([]),
    [pickupLoading, setPickupLoading] = useState(false);
  const { run, error, busy } = useAction();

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
        if (active && !error) {
          const rows = data || [];
          setPickupRows(rows);
          if (
            cityInput &&
            !rows.some((r) => String(r.city_name || "").trim() === cityInput)
          ) {
            setCityInput("");
          }
        }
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

    const order = await rpc("create_order_with_stock", {
      p_customer_name: f.name.trim(),
      p_customer_phone,
      p_customer_address: formattedAddress,
      p_card_number: null,
      p_notes: String(f.notes || "").trim(),
      p_items,
    });
    saveProfile({
      name: f.name.trim(),
      phone: p_customer_phone,
      city: f.city,
      address_detail: String(f.address_detail || "").trim(),
    });
    notifyTelegram({ action: "new_order", order_id: order.order_id });
    onOrder({
      ...order,
      customer_address: order.customer_address || formattedAddress,
      notes: String(f.notes || "").trim(),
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
              <button
                className="primary big-cta"
                onClick={() => setCheckout(true)}
              >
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
                      defaultValue={member?.full_name || saved.name || ""}
                    />
                    <Field
                      label="رقم الهاتف"
                      type="tel"
                      inputMode="tel"
                      name="phone"
                      dir="ltr"
                      autoComplete="tel"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                    />
                    <Field label="اختر المدينة / نقطة الاستلام">
                      <select
                        name="city"
                        required
                        value={cityInput}
                        onChange={(e) => setCityInput(e.target.value)}
                        disabled={pickupLoading}
                      >
                        <option value="" disabled>
                          {pickupLoading
                            ? "جارٍ تحميل المدن المتاحة…"
                            : pickupGroups.length
                              ? "اختر مدينتك من القائمة…"
                              : "لا توجد مدن متاحة حالياً"}
                        </option>
                        {pickupGroups.map((g) => (
                          <optgroup key={g.hub} label={g.label}>
                            {g.cities.map((c) => (
                              <option key={c} value={c}>
                                {c === g.hub
                                  ? `${c} (نقطة استلام رئيسية)`
                                  : `${c} — استلام من ${g.hub}`}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </Field>
                    <Field
                      label="أقرب نقطة دالّة (اختياري)"
                      name="address_detail"
                      required={false}
                      maxLength={200}
                      defaultValue={saved.address_detail || ""}
                      placeholder="المنطقة أو أقرب نقطة دالّة"
                    />
                    <Field label="ملاحظات إضافية (اختياري)">
                      <textarea name="notes" maxLength={500} />
                    </Field>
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
                            تنبيه: عضويتك غير مفعلة حالياً — اضغط بالأسفل وأدخل
                            رقم هاتفك لتفعيل سعر العضو قبل التأكيد
                          </span>
                        </div>
                        {onOpenMember && (
                          <button
                            type="button"
                            className="outline"
                            onClick={onOpenMember}
                          >
                            <IdCard />
                            تفعيل العضوية برقم الهاتف الآن
                          </button>
                        )}
                      </div>
                    )}
                    <Totals sum={sum} fee={fee} />
                  </>
                )}
                <Notice error={error} />
                {pausedHere && (
                  <div role="alert" className="alert pause-banner stack gap-2">
                    <strong>{pauseText}</strong>
                    {pauseDur && (
                      <small>مدة الإيقاف / موعد العودة: {pauseDur}</small>
                    )}
                    {!settings.pause_member_registration &&
                      !member &&
                      onOpenMember && (
                        <button
                          type="button"
                          className="outline"
                          onClick={onOpenMember}
                        >
                          <IdCard />
                          تسجيل العضويات الجديدة مفتوح — سجّل عضويتك الآن
                        </button>
                      )}
                  </div>
                )}
                <button
                  className="primary big-cta"
                  disabled={busy || pausedHere}
                >
                  {busy
                    ? "جارٍ تأكيد الطلب…"
                    : editing
                      ? "حفظ التعديلات"
                      : pausedHere
                        ? "استقبال الطلبات موقوف حالياً"
                        : "تأكيد الطلب الآن"}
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
