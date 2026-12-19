export const labels = {
  pending: "قيد الانتظار",
  confirmed: "تم التأكيد",
  preparing: "قيد التجهيز",
  delivering: "قيد التوصيل",
  completed: "مكتمل",
  cancelled: "ملغي",
  approved: "معتمد",
  rejected: "مرفوض",
  suspended: "موقوف",
};
export const nextStatus = {
  pending: "confirmed",
  confirmed: "preparing",
  preparing: "delivering",
  delivering: "completed",
};
export const digits = (x) =>
  String(x ?? "")
    .trim()
    .replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) % 16));
export function phone(x) {
  const n = digits(x)
    .replace(/[ ()+-]/g, "")
    .replace(/^(00218|218)(?=9\d{8}$)/, "0")
    .replace(/^9(\d{8})$/, "09$1");
  if (!/^\d{7,15}$/.test(n)) throw Error("أدخل رقم هاتف صحيحًا");
  return n;
}
export function tryPhone(x) {
  try {
    return phone(x);
  } catch {
    return "";
  }
}
export const INVALID_CARD_MESSAGE =
  "رقم البطاقة غير صالح أو غير مفعّل — سيتم احتساب الطلب بالسعر العادي";
export function resolveCheckoutPricing({
  editing = null,
  member = null,
  memberValid = true,
  cardInput = "",
  cardLookup = null,
  phoneInput = "",
  phoneLookup = null,
}) {
  if (editing) {
    return {
      isMemberPricing: !!editing.is_member_pricing,
      status: editing.is_member_pricing ? "approved" : "none",
      message: "",
      memberName: "",
    };
  }
  if (member) {
    if (!memberValid) {
      return {
        isMemberPricing: false,
        status: "invalid_card",
        message: INVALID_CARD_MESSAGE,
        memberName: "",
      };
    }
    return {
      isMemberPricing: true,
      status: "approved",
      message: "",
      memberName: member.full_name || "",
    };
  }
  const card = digits(cardInput);
  if (card) {
    if (!cardLookup || cardLookup.query !== card) {
      return {
        isMemberPricing: false,
        status: "checking",
        message: "",
        memberName: "",
      };
    }
    if (cardLookup.error) {
      return {
        isMemberPricing: false,
        status: "error",
        message: cardLookup.error,
        memberName: "",
      };
    }
    const r = cardLookup.result;
    if (r?.found && r.status === "approved" && r.card_number === card) {
      return {
        isMemberPricing: true,
        status: "approved",
        message: "",
        memberName: r.full_name || "",
      };
    }
    return {
      isMemberPricing: false,
      status: "invalid_card",
      message: INVALID_CARD_MESSAGE,
      memberName: "",
    };
  }
  const normalizedPhone = tryPhone(phoneInput);
  if (
    normalizedPhone &&
    phoneLookup &&
    phoneLookup.query === normalizedPhone &&
    !phoneLookup.error
  ) {
    const r = phoneLookup.result;
    if (r?.found && r.status === "approved" && r.phone === normalizedPhone) {
      return {
        isMemberPricing: true,
        status: "approved",
        message: "",
        memberName: r.full_name || "",
      };
    }
  }
  return {
    isMemberPricing: false,
    status: "none",
    message: "",
    memberName: "",
  };
}
export function memberRow(name, num, card) {
  const full_name = String(name ?? "").trim(),
    card_number = digits(card);
  if (
    full_name.length < 2 ||
    full_name.length > 120 ||
    card_number.length < 2 ||
    card_number.length > 60
  )
    throw Error("تحقق من الاسم ورقم البطاقة");
  return { full_name, phone: phone(num), card_number };
}
export const money = (n) => Number(n).toFixed(2) + " د.ل";
export const date = (s) =>
  new Date(s).toLocaleString("ar-LY-u-nu-latn", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Tripoli",
  });
export const price = (p, club) =>
  Number(club ? p.member_price : p.regular_price);
export const normalize = (s) =>
  String(s)
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[\u064b-\u065f]/g, "")
    .toLowerCase()
    .trim();
export function readLocal(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
export function stockCart(cart, items) {
  const result = {};
  for (const p of items)
    if (
      p.is_active &&
      Number.isInteger(cart[p.id]) &&
      cart[p.id] > 0 &&
      p.stock_quantity > 0
    )
      result[p.id] = Math.min(p.stock_quantity, cart[p.id]);
  return result;
}
export function itemList(cart) {
  return Object.keys(cart)
    .sort()
    .filter((id) => cart[id] > 0)
    .map((id) => ({ product_id: id, quantity: cart[id] }));
}
export const statuses = Object.keys(labels).slice(0, 6);
