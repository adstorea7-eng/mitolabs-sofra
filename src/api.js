import { createClient } from "@supabase/supabase-js";
import { useEffect, useRef, useState, useCallback } from "react";
import { compressCardImage } from "./utils/compressImage";
import { digits, tryPhone } from "./utils/values";
const url = import.meta.env.VITE_SUPABASE_URL,
  key = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const db = createClient(url, key, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    storageKey: "mitolabs-public",
  },
});
export const admin = location.pathname.startsWith("/admin")
  ? createClient(url, key, {
      auth: { storageKey: "mitolabs-admin", detectSessionInUrl: false },
    })
  : null;
export const check = async (query) => {
  const { data, error } = await query;
  if (error) throw error;
  return data;
};
export const rpc = (name, params) => check(db.rpc(name, params));
export function notifyTelegram(payload) {
  try {
    db.functions
      .invoke("send-telegram-notification", { body: payload })
      .catch(() => {});
  } catch {}
}
export async function adminTelegram(payload) {
  if (!admin) throw Error("تعذّر الاتصال بجلسة الإدارة");
  const { data: sessionData } = await admin.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw Error("أعد تسجيل الدخول إلى لوحة التحكم");
  const res = await fetch(`${url}/functions/v1/send-telegram-notification`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {}
  if (!res.ok || !data?.ok) {
    const err = Error(data?.error || "تعذّر تنفيذ إجراء التلجرام");
    err.bot_url = data?.bot_url || "";
    err.bot_username = data?.bot_username || "";
    throw err;
  }
  return data;
}
export async function lookup(id) {
  const value = digits(id);
  let result = await rpc("verify_member_lookup", { p_identifier: value });
  const normalizedPhone = tryPhone(value);
  if (
    !result.found &&
    /^[+() 0-9-]{9,}$/.test(value) &&
    normalizedPhone &&
    value !== normalizedPhone
  )
    result = await rpc("verify_member_lookup", {
      p_identifier: normalizedPhone,
    });
  return result;
}
export async function upload(file, card = false) {
  if (
    !file?.size ||
    !["image/jpeg", "image/webp", "image/png"].includes(file.type) ||
    file.size > 12582912
  )
    throw Error("اختر صورة JPG أو PNG أو WebP بحجم أقل من 12 ميغابايت");
  let img;
  try {
    img = card
      ? await compressCardImage(file)
      : await compressCardImage(file, 1300, 0.88);
  } catch {
    throw Error("تعذّرت قراءة الصورة");
  }
  if (img.size > (card ? 1500000 : 4000000))
    throw Error("الصورة كبيرة بعد الضغط، اختر صورة أصغر");
  const store = (card ? db : admin).storage.from(
    card ? "membership-cards" : "product-images",
  );
  const name =
    crypto.randomUUID() + (img.type === "image/webp" ? ".webp" : ".jpg");
  await check(store.upload(name, img));
  return card ? name : store.getPublicUrl(name).data.publicUrl;
}
export function message(e) {
  if (e.code === "23505") return "رقم الهاتف أو البطاقة مسجّل مسبقًا";
  if (e.code === "23503")
    return "هذا المنتج مرتبط بطلب سابق. يمكنك إخفاؤه من المتجر.";
  if (e.code === "invalid_credentials")
    return "تحقق من البريد الإلكتروني وكلمة المرور";
  if (/[ء-ي]/.test(e.message)) return e.message;
  if (/fetch|network/i.test(e.message))
    return "تعذّر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.";
  return "تعذّر تنفيذ العملية. تحقق من البيانات وحاول مرة أخرى.";
}
export function useAction() {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    lock = useRef(false);
  function run(fn) {
    return async (ev) => {
      ev?.preventDefault();
      if (lock.current) return;
      lock.current = true;
      setBusy(true);
      setError("");
      try {
        await fn(ev);
      } catch (e) {
        setError(message(e));
      } finally {
        lock.current = false;
        setBusy(false);
      }
    };
  }
  return { error, busy, run, setError };
}
export function useLive(client, tables, fn, ms = 30000) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!client) return;
    let queued, channel;
    const reload = () => {
      clearTimeout(queued);
      queued = setTimeout(() => ref.current(), 220);
    };
    if (tables) {
      channel = client.channel("watch-" + crypto.randomUUID());
      for (const t of tables.split(","))
        channel.on(
          "postgres_changes",
          { event: "*", schema: "public", table: t },
          reload,
        );
      channel.subscribe();
    }
    const tick = setInterval(() => {
      if (!document.hidden) reload();
    }, ms);
    window.addEventListener("focus", reload);
    window.addEventListener("online", reload);
    return () => {
      clearInterval(tick);
      clearTimeout(queued);
      if (channel) client.removeChannel(channel);
      window.removeEventListener("focus", reload);
      window.removeEventListener("online", reload);
    };
  }, [client, tables, ms]);
}
export function useRequest(fn, dependencies, initial = null) {
  const [value, setValue] = useState(initial),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const n = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++n.current;
    try {
      const result = await fn();
      if (n.current === seq) {
        setValue(result);
        setError("");
      }
    } catch (e) {
      if (seq === n.current) setError(message(e));
    } finally {
      if (n.current === seq) setLoading(false);
    }
  }, dependencies);
  useEffect(() => {
    refresh();
    return () => {
      n.current++;
    };
  }, [refresh]);
  return { value, error, loading, refresh };
}
