import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const ADMIN_URL = "https://mitolabs-sofra.pages.dev/admin";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function money(n: unknown): string {
  return `${Number(n ?? 0).toFixed(2)} د.ل`;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function telegramApi(
  token: string,
  method: string,
  payload?: Record<string, unknown>,
) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: payload ? "POST" : "GET",
    headers: payload ? { "Content-Type": "application/json" } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const data = await res.json();
  if (!data?.ok) {
    throw new Error(data?.description || `Telegram API error (${method})`);
  }
  return data.result;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ ok: false, error: "Method not allowed" }, 405);
  }

  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");

  if (!token || !supabaseUrl || !serviceKey) {
    return json({ ok: false, error: "إعدادات الخادم غير مكتملة" }, 500);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "بيانات الطلب غير صالحة" }, 400);
  }

  const action = String(body?.action ?? "");
  const dbAdmin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const requireAdmin = async () => {
    const authHeader = req.headers.get("Authorization") || "";
    const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!jwt || !anonKey) return false;
    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await authClient.auth.getUser(jwt);
    if (error || !data?.user) return false;
    return data.user.app_metadata?.store_admin === true;
  };

  try {
    const { data: settings, error: settingsErr } = await dbAdmin
      .from("store_settings")
      .select("company_name, brand_name, telegram_enabled, telegram_chat_id")
      .eq("id", 1)
      .single();
    if (settingsErr || !settings) {
      throw new Error("تعذّرت قراءة إعدادات المتجر");
    }

    if (action === "fetch_chat_id") {
      if (!(await requireAdmin())) {
        return json({ ok: false, error: "غير مصرّح لك بهذا الإجراء" }, 401);
      }
      const me = await telegramApi(token, "getMe");
      const botUsername = String(me?.username || "");
      const botUrl = botUsername ? `https://t.me/${botUsername}` : "";

      const updates = await telegramApi(token, "getUpdates", { limit: 50 });
      const list = Array.isArray(updates) ? [...updates].reverse() : [];

      let foundChat: { id: number | string; title: string } | null = null;
      let fallbackChat: { id: number | string; title: string } | null = null;

      for (const u of list) {
        const msg = u?.message || u?.edited_message || u?.channel_post;
        const chat = msg?.chat || u?.my_chat_member?.chat;
        if (!chat?.id) continue;
        const title = [chat.first_name, chat.last_name]
          .filter(Boolean)
          .join(" ") || chat.title || chat.username || String(chat.id);
        if (!fallbackChat) fallbackChat = { id: chat.id, title };
        if (typeof msg?.text === "string" && msg.text.trim().startsWith("/start")) {
          foundChat = { id: chat.id, title };
          break;
        }
      }

      const selected = foundChat || fallbackChat;
      if (!selected) {
        return json(
          {
            ok: false,
            error: "لم نجد أي رسالة للبوت بعد. افتح البوت واضغط Start ثم أعد المحاولة.",
            bot_username: botUsername,
            bot_url: botUrl,
          },
          404,
        );
      }

      const chatIdStr = String(selected.id);
      const { error: updErr } = await dbAdmin
        .from("store_settings")
        .update({
          telegram_chat_id: chatIdStr,
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
      if (updErr) throw new Error("تعذّر حفظ Chat ID في الإعدادات");

      return json({
        ok: true,
        chat_id: chatIdStr,
        chat_name: selected.title,
        bot_username: botUsername,
        bot_url: botUrl,
      });
    }

    if (action === "test") {
      if (!(await requireAdmin())) {
        return json({ ok: false, error: "غير مصرّح لك بهذا الإجراء" }, 401);
      }
      const me = await telegramApi(token, "getMe");
      const botUsername = String(me?.username || "");
      const botUrl = botUsername ? `https://t.me/${botUsername}` : "";

      const chatId = String(body?.chat_id ?? settings.telegram_chat_id ?? "").trim();
      if (!chatId) {
        return json(
          {
            ok: false,
            error: "أدخل Chat ID أولاً أو اضغط «ربط تلقائي» بعد الضغط على Start في البوت.",
            bot_username: botUsername,
            bot_url: botUrl,
          },
          400,
        );
      }

      const text = [
        `<b>✅ اختبار إشعارات تلجرام — ${esc(settings.brand_name)}</b>`,
        `تم ربط بوت الإشعارات لمتجر <b>${esc(settings.company_name)}</b> بنجاح!`,
        `ستصلك هنا تنبيهات الطلبيات الجديدة وطلبات توثيق بطاقات العضوية فوراً.`,
        `<a href="${ADMIN_URL}">فتح لوحة التحكم</a>`,
      ].join("\n\n");

      await telegramApi(token, "sendMessage", {
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      });

      return json({
        ok: true,
        chat_id: chatId,
        bot_username: botUsername,
        bot_url: botUrl,
      });
    }

    if (action === "low_stock_alert") {
      if (!(await requireAdmin())) {
        return json({ ok: false, error: "غير مصرّح لك بهذا الإجراء" }, 401);
      }
      if (!settings.telegram_enabled || !String(settings.telegram_chat_id || "").trim()) {
        return json({ ok: true, skipped: true });
      }
      const list = Array.isArray(body?.items) ? body.items : [];
      if (!list.length) return json({ ok: true, skipped: true });
      const alertLines = [
        `<b>⚠️ تنبيه نقص مخزون — وقت الاستيراد</b>`,
        `<i>(بعد عملية بيع خارج المتجر)</i>`,
        `━━━━━━━━━━━━━━`,
        ...list.map((p: Record<string, unknown>) => {
          const stock = Number(p?.stock ?? 0);
          const thr = Number(p?.threshold ?? 10);
          const status = stock === 0 ? "نفد من المخزن" : `متبقي <b>${stock}</b> فقط`;
          return `• <b>${esc(p?.name)}</b>\n  الحالة: ${status} (حد التنبيه: ${thr})`;
        }),
        ``,
        `<a href="${ADMIN_URL}">🔗 مراجعة المخزون في لوحة التحكم</a>`,
      ];
      await telegramApi(token, "sendMessage", {
        chat_id: String(settings.telegram_chat_id).trim(),
        text: alertLines.join("\n"),
        parse_mode: "HTML",
        disable_web_page_preview: true,
      });
      return json({ ok: true, sent: true });
    }

    if (action === "new_order") {
      if (!settings.telegram_enabled || !String(settings.telegram_chat_id || "").trim()) {
        return json({ ok: true, skipped: true });
      }
      const orderId = String(body?.order_id ?? "").trim();
      if (!UUID_RE.test(orderId)) {
        return json({ ok: false, error: "order_id غير صالح" }, 400);
      }

      const { data: order, error: orderErr } = await dbAdmin
        .from("orders")
        .select(
          "id, order_number, customer_name, customer_phone, customer_address, card_number, is_member_pricing, subtotal, delivery_fee, total_amount, notes, created_at",
        )
        .eq("id", orderId)
        .single();
      if (orderErr || !order) {
        return json({ ok: false, error: "الطلب غير موجود" }, 404);
      }

      // Only notify for freshly created orders (within 10 minutes) to prevent replay abuse
      const ageMs = Date.now() - new Date(order.created_at).getTime();
      if (ageMs > 10 * 60 * 1000 || ageMs < -60 * 1000) {
        return json({ ok: true, skipped: true });
      }

      const { data: items } = await dbAdmin
        .from("order_items")
        .select("product_id, product_name, quantity, unit_price, line_total")
        .eq("order_id", order.id);

      const productIds = [...new Set((items || []).map((i) => i.product_id).filter(Boolean))];
      const stockMap = new Map<string, { stock_quantity: number; low_stock_threshold: number; name: string }>();
      if (productIds.length) {
        const { data: prods } = await dbAdmin
          .from("products")
          .select("id, name, stock_quantity, low_stock_threshold")
          .in("id", productIds);
        for (const p of prods || []) {
          stockMap.set(p.id, {
            stock_quantity: Number(p.stock_quantity ?? 0),
            low_stock_threshold: Number(p.low_stock_threshold ?? 10),
            name: String(p.name || ""),
          });
        }
      }

      const priceType = order.is_member_pricing
        ? `عضو موثّق${order.card_number ? ` (بطاقة: ${esc(order.card_number)})` : ""}`
        : "زبون عادي";

      const lowStockProducts: { name: string; stock: number; threshold: number }[] = [];
      const seenLow = new Set<string>();
      const itemLines = (items || []).map((i) => {
        const info = stockMap.get(i.product_id);
        const remText = info ? ` — المتبقي بالمخزن: <b>${info.stock_quantity}</b>` : "";
        if (info && !seenLow.has(i.product_id) && info.stock_quantity <= info.low_stock_threshold) {
          seenLow.add(i.product_id);
          lowStockProducts.push({
            name: info.name || String(i.product_name),
            stock: info.stock_quantity,
            threshold: info.low_stock_threshold,
          });
        }
        return `• ${esc(i.product_name)} × <b>${Number(i.quantity)}</b> (${money(i.line_total)})${remText}`;
      });

      const lines = [
        `<b>🛍️ طلب جديد #${esc(order.order_number)}</b>`,
        `━━━━━━━━━━━━━━`,
        `<b>الاسم:</b> ${esc(order.customer_name)}`,
        `<b>الهاتف:</b> <code>${esc(order.customer_phone)}</code>`,
        `<b>العنوان:</b> ${esc(order.customer_address || "—")}`,
        `<b>نوع السعر:</b> ${priceType}`,
        ``,
        `<b>المنتجات:</b>`,
        ...(itemLines.length ? itemLines : ["• —"]),
        ``,
        `<b>المجموع الفرعي:</b> ${money(order.subtotal)}`,
        `<b>التوصيل:</b> ${Number(order.delivery_fee) ? money(order.delivery_fee) : "مجاني"}`,
        `<b>💰 الإجمالي: ${money(order.total_amount)}</b>`,
      ];
      if (order.notes) {
        lines.push(`<b>ملاحظات:</b> ${esc(order.notes)}`);
      }
      lines.push(``, `<a href="${ADMIN_URL}">🔗 فتح لوحة التحكم</a>`);

      const chatId = String(settings.telegram_chat_id).trim();
      await telegramApi(token, "sendMessage", {
        chat_id: chatId,
        text: lines.join("\n"),
        parse_mode: "HTML",
        disable_web_page_preview: true,
      });

      // Separate low-stock import alert (best-effort, never fails the main notification)
      if (lowStockProducts.length) {
        try {
          const alertLines = [
            `<b>⚠️ تنبيه نقص مخزون — وقت الاستيراد</b>`,
            `━━━━━━━━━━━━━━`,
            ...lowStockProducts.map((p) => {
              const status = p.stock === 0 ? "نفد من المخزن" : `متبقي <b>${p.stock}</b> فقط`;
              return `• <b>${esc(p.name)}</b>\n  الحالة: ${status} (حد التنبيه: ${p.threshold})`;
            }),
            ``,
            `<a href="${ADMIN_URL}">🔗 مراجعة المخزون في لوحة التحكم</a>`,
          ];
          await telegramApi(token, "sendMessage", {
            chat_id: chatId,
            text: alertLines.join("\n"),
            parse_mode: "HTML",
            disable_web_page_preview: true,
          });
        } catch {
          // Non-blocking alert failure
        }
      }

      return json({ ok: true, sent: true, low_stock_alerts: lowStockProducts.length });
    }

    if (action === "new_member") {
      if (!settings.telegram_enabled || !String(settings.telegram_chat_id || "").trim()) {
        return json({ ok: true, skipped: true });
      }
      const memberId = String(body?.member_id ?? "").trim();
      const cardNumber = String(body?.card_number ?? "").trim();
      const phoneNum = String(body?.phone ?? "").trim();

      let query = dbAdmin
        .from("members")
        .select("id, full_name, phone, card_number, status, created_at")
        .eq("status", "pending");

      if (UUID_RE.test(memberId)) {
        query = query.eq("id", memberId);
      } else if (cardNumber) {
        query = query.eq("card_number", cardNumber);
      } else if (phoneNum) {
        query = query.eq("phone", phoneNum);
      } else {
        return json({ ok: false, error: "بيانات العضو مطلوبة" }, 400);
      }

      const { data: member, error: memberErr } = await query.maybeSingle();
      if (memberErr || !member) {
        return json({ ok: false, error: "طلب العضوية غير موجود" }, 404);
      }

      const ageMs = Date.now() - new Date(member.created_at).getTime();
      if (ageMs > 10 * 60 * 1000 || ageMs < -60 * 1000) {
        return json({ ok: true, skipped: true });
      }

      const lines = [
        `<b>🪪 طلب توثيق بطاقة عضوية جديد</b>`,
        `━━━━━━━━━━━━━━`,
        `<b>الاسم:</b> ${esc(member.full_name)}`,
        `<b>الهاتف:</b> <code>${esc(member.phone)}</code>`,
        `<b>رقم البطاقة:</b> <code>${esc(member.card_number)}</code>`,
        ``,
        `يمكنك معاينة صورة البطاقة واعتمادها أو رفضها من لوحة التحكم:`,
        `<a href="${ADMIN_URL}">🔗 فتح لوحة التحكم</a>`,
      ];

      await telegramApi(token, "sendMessage", {
        chat_id: String(settings.telegram_chat_id).trim(),
        text: lines.join("\n"),
        parse_mode: "HTML",
        disable_web_page_preview: true,
      });

      return json({ ok: true, sent: true });
    }

    return json({ ok: false, error: "إجراء غير معروف" }, 400);
  } catch (e) {
    return json(
      { ok: false, error: e instanceof Error ? e.message : "خطأ غير متوقع" },
      500,
    );
  }
});
