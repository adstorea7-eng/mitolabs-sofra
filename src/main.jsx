import React, { lazy, Suspense, useState, useEffect, useRef, useMemo } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/alexandria";
import "./style.css";
import {
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  Heart,
  IdCard,
  ShoppingBasket,
  PackageOpen,
  Search,
  Plus,
  Check,
  WheatOff,
  LayoutGrid,
  Cookie,
  Milk,
  Candy,
  Box,
  Bean,
  Wheat,
  Utensils,
  MessageCircle,
  X,
  ReceiptText,
  RefreshCw,
  Store as Shop,
} from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { db, lookup, check, useRequest, useLive } from "./api";
import { Brand, Busy, Notice, Stepper, Modal, Invoice, defaults } from "./ui";
import { Membership, Basket } from "./Checkout";
import { UpdateModal } from "./UpdateModal";
import { APP_VERSION, checkForAppUpdate } from "./utils/updater";
import { money, price, normalize, stockCart, readLocal } from "./utils/values";
import gallery from "./gallery.json";
const Admin = lazy(() => import("./Admin")),
  Orders = lazy(() => import("./Orders"));
function useSaved(key, start) {
  const [value, set] = useState(() => readLocal(key, start));
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }, [key, value]);
  return [value, set];
}
const categories = {
  الكل: LayoutGrid,
  مكرونة: Utensils,
  دقيق: Wheat,
  "حبوب الإفطار": Milk,
  مقرمشات: Bean,
  "بسكويت وكيك": Cookie,
  "ألواح راوبيري": Candy,
  "علب راوبيري": Box,
};
const curatedSlides = [
  {
    id: "sofra",
    title: "سفرة بدون جلوتين",
    subtitle: "اكتشف تشكيلة سفرة التركية من الدقيق والمكرونة والشربة الخالية من الجلوتين.",
    match: (p) =>
      p.image_url.endsWith("0095.webp") ||
      p.image_url.endsWith("0081.webp") ||
      /سفرة/.test(p.name),
  },
  {
    id: "pasta",
    title: "مكرونة سيفجي الأصلية",
    subtitle: "مكرونة بيني خالية من الجلوتين لقوام مثالي وطعم رائع في كل وجبة.",
    match: (p) =>
      p.image_url.endsWith("0079.webp") || /مكرونة|بيني/.test(p.name),
  },
  {
    id: "anadolu",
    title: "دقيق أناضولو تانم",
    subtitle: "دقيق تركي فاخر خالٍ من الجلوتين للخبز والمعجنات المنزلية اليومية.",
    match: (p) =>
      p.image_url.endsWith("0089.webp") || /أناضولو|اناضولو/.test(p.name),
  },
  {
    id: "soup",
    title: "شربة لسان العصفور",
    subtitle: "شربة لسان العصفور سيفجي الخالية من الجلوتين بطعم أصيل وسهل التحضير.",
    match: (p) => /شربة|لسان العصفور/.test(p.name),
  },
  {
    id: "couscous",
    title: "كسكسي بدون جلوتين",
    subtitle: "كسكسي خالٍ من الجلوتين مثالي للأطباق الليبية التقليدية والعائلية.",
    match: (p) => /كسكسي/.test(p.name),
  },
  {
    id: "snacks",
    title: "شوفان وألواح راوبيري",
    subtitle: "خيارات صحية للفطور والوجبات الخفيفة بنكهات الفواكه والشوكولاتة.",
    match: (p) =>
      p.image_url.endsWith("0086.webp") ||
      p.image_url.endsWith("0078.webp") ||
      /شوفان|راوبيري|مقرمشات/.test(p.name),
  },
];
function buildHeroSlides(items) {
  const used = new Set();
  const result = [];
  for (const s of curatedSlides) {
    const product = items.find((p) => !used.has(p.id) && s.match(p));
    if (product) {
      used.add(product.id);
      result.push({ id: s.id, title: s.title, subtitle: s.subtitle, product });
    }
  }
  if (result.length < 5) {
    for (const product of items) {
      if (result.length >= 6) break;
      if (used.has(product.id)) continue;
      used.add(product.id);
      result.push({
        id: product.id,
        title: product.name.split(" · ")[0],
        subtitle:
          product.description || "منتج مختار خالٍ من الجلوتين من تشكيلة المتجر.",
        product,
      });
    }
  }
  return result;
}
function Hero({ items, open, join, member }) {
  const [index, set] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStartX = useRef(null);
  const active = useMemo(() => buildHeroSlides(items), [items]);
  const count = active.length;
  const safeIndex = count ? index % count : 0;
  const slide = active[safeIndex] || {
    id: "default",
    title: "سفرة بدون جلوتين",
    subtitle: "تسوّق تشكيلة المتجر واكتشف أسعار الأعضاء.",
    product: items[0] || null,
  };
  const p = slide.product;

  const go = (next) => {
    if (!count) return;
    set((next + count) % count);
  };

  useEffect(() => {
    if (count <= 1 || paused) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => {
      set((prev) => (prev + 1) % count);
    }, 4000);
    return () => clearInterval(timer);
  }, [count, paused, safeIndex]);

  const onTouchStart = (e) => {
    touchStartX.current = e.touches?.[0]?.clientX ?? null;
    setPaused(true);
  };
  const onTouchEnd = (e) => {
    const startX = touchStartX.current;
    touchStartX.current = null;
    setPaused(false);
    if (startX === null || count <= 1) return;
    const endX = e.changedTouches?.[0]?.clientX;
    if (typeof endX !== "number") return;
    const dx = endX - startX;
    if (Math.abs(dx) < 38) return;
    // RTL swipe: swiping right advances to next, left goes previous
    go(dx > 0 ? safeIndex + 1 : safeIndex - 1);
  };

  return (
    <section
      className="hero"
      aria-roledescription="carousel"
      aria-label="المنتجات المميزة"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {p && (
        <button
          className="hero-photo"
          aria-label={p.name}
          onClick={() => open(p)}
        >
          <img
            key={p.id}
            className="hero-fade"
            fetchPriority="high"
            alt={p.name}
            src={p.image_url}
          />
        </button>
      )}
      <div className="hero-text">
        <div className="kicker">
          <WheatOff size={18} />
          منتجات خالية من الجلوتين
        </div>
        <h1 key={"t-" + slide.id} className="hero-fade">
          {slide.title}
        </h1>
        <p key={"s-" + slide.id} className="hero-fade">
          {slide.subtitle}
        </p>
        <button className="primary join" onClick={join}>
          {member ? <Check /> : <IdCard />}
          {member ? "تم تفعيل أسعار الأعضاء" : "تسجيل / دخول العضوية"}
        </button>
      </div>
      {count > 1 && (
        <div className="slide-controls" aria-label="التنقل بين الشرائح">
          <button
            type="button"
            aria-label="السابق"
            onClick={() => go(safeIndex - 1)}
          >
            <ChevronRight />
          </button>
          {active.map((s, i) => (
            <button
              type="button"
              key={s.id}
              aria-label={"الشريحة " + (i + 1)}
              aria-current={safeIndex === i ? "true" : undefined}
              onClick={() => go(i)}
              className={"dot " + (safeIndex === i ? "on" : "")}
            />
          ))}
          <button
            type="button"
            aria-label="التالي"
            onClick={() => go(safeIndex + 1)}
          >
            <ChevronLeft />
          </button>
        </div>
      )}
    </section>
  );
}
function Amount({ p, member, highlightMember = false }) {
  const showClub = !!member || highlightMember;
  return (
    <div className="price">
      <strong>{money(price(p, showClub))}</strong>
      {showClub && <del>{money(p.regular_price)}</del>}
    </div>
  );
}
function Store({
  items,
  settings,
  refresh,
  loading,
  error,
  membersOnly = false,
}) {
  const [member, updateMember] = useSaved("member_v2", null),
    [cart, setCart] = useSaved("basket", {}),
    [favorites, saveFav] = useSaved("favorites", []);
  useEffect(() => {
    try {
      localStorage.removeItem("member");
    } catch {}
  }, []);
  const [modal, show] = useState(""),
    [product, select] = useState(null),
    [invoice, setInvoice] = useState(null);
  const [cat, setCat] = useState("الكل"),
    [q, setQ] = useState(""),
    [favoriteOnly, setOnly] = useState(false),
    [sort, setSort] = useState("default");
  const [warn, setWarn] = useState(""),
    [updateState, setUpdateState] = useState(null);
  useEffect(() => {
    if (membersOnly && !member) show("member");
  }, [membersOnly, member]);
  async function checkUpdatesManual() {
    setUpdateState({ status: "checking", info: null, error: "" });
    try {
      const info = await checkForAppUpdate();
      setUpdateState({
        status: info.hasUpdate ? "available" : "up_to_date",
        info,
        error: "",
      });
    } catch {
      setUpdateState({
        status: "error",
        info: null,
        error:
          "تعذّر التحقق من التحديثات الآن. تأكد من اتصال الإنترنت وحاول مرة أخرى.",
      });
    }
  }
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    checkForAppUpdate()
      .then((info) => {
        if (active && info.hasUpdate)
          setUpdateState({ status: "available", info, error: "" });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  async function sync() {
    if (member?.phone) {
      try {
        const m = await lookup(member.phone);
        if (!m.found || m.status !== "approved") updateMember(null);
      } catch {}
    }
  }
  useEffect(() => {
    sync();
  }, [member?.phone]);
  useLive(member ? db : null, "", sync, 45000);
  useEffect(() => {
    if (loading || error) return;
    const limited = stockCart(cart, items);
    if (Object.keys(cart).some((k) => cart[k] !== limited[k])) {
      setCart(limited);
      setWarn("حُدّثت السلة حسب الكميات المتاحة الآن.");
    }
  }, [items, loading, error]);
  function change(id, n) {
    const next = { ...cart },
      p = items.find((i) => i.id === id);
    if (!p || n > p.stock_quantity) return;
    if (n > 0) next[id] = n;
    else delete next[id];
    setCart(next);
  }
  function toggle(id) {
    saveFav(
      favorites.includes(id)
        ? favorites.filter((i) => i !== id)
        : [...favorites, id],
    );
  }
  function open(p) {
    select(p.id);
    show("product");
  }
  const close = () => show("");
  const count = Object.values(cart).reduce((a, b) => a + b, 0);
  const cartSum = items.reduce(
    (acc, p) => acc + (cart[p.id] > 0 ? cart[p.id] * price(p, !!member) : 0),
    0,
  );
  const isNative = Capacitor.isNativePlatform();
  const isMemberContext = membersOnly || !!member;
  const pausedForViewer = isMemberContext
    ? !!settings.pause_member_orders
    : !!settings.pause_regular_orders;
  const pauseMessage = isMemberContext
    ? settings.pause_member_message ||
      "نعتذر، تم إيقاف استقبال طلبات الأعضاء حالياً."
    : settings.pause_regular_message ||
      "نعتذر، تم إيقاف استقبال الطلبات حالياً.";
  const pauseDuration = String(settings.pause_duration_text || "").trim();
  const choices = Array.from(
    new Set([...Object.keys(categories), ...items.map((i) => i.category)]),
  ).filter((c) => c === "الكل" || items.some((p) => p.category === c));
  const list = items.filter(
    (p) =>
      (!favoriteOnly || favorites.includes(p.id)) &&
      (cat === "الكل" || p.category === cat) &&
      normalize([p.name, p.category, p.description].join(" ")).includes(
        normalize(q),
      ),
  );
  if (sort === "low" || sort === "high")
    list.sort(
      (a, b) =>
        (price(a, member) - price(b, member)) * (sort === "low" ? 1 : -1),
    );
  if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name, "ar"));
  const selected = items.find((p) => p.id === product);
  function buy(p, detail = false) {
    return !p.stock_quantity ? (
      <button disabled className="add" aria-label="أضف للسلة">
        غير متوفر
      </button>
    ) : cart[p.id] ? (
      <Stepper
        qty={cart[p.id]}
        max={p.stock_quantity}
        change={(n) => change(p.id, n)}
      />
    ) : (
      <button
        className={detail ? "primary" : "add"}
        aria-label={"أضف للسلة " + p.name}
        onClick={() => change(p.id, 1)}
      >
        <Plus />
        {detail && "أضف للسلة"}
      </button>
    );
  }
  const orderLink = (
    <a className="nav-link" href="/my-orders">
      <ReceiptText />
      طلباتي
    </a>
  );
  const cartButton = (
    <button
      className="cart-button"
      onClick={() => show("cart")}
      aria-label={"السلة " + count}
    >
      <ShoppingBasket />
      <span>السلة</span>
      <b>{count}</b>
    </button>
  );
  function reset() {
    setOnly(false);
    setCat("الكل");
    setQ("");
  }
  return (
    <>
      <header>
        <div className="wrap store-head">
          <Brand settings={settings} />
          <div className="search">
            <Search />
            <input
              aria-label="بحث المنتجات"
              placeholder="ابحث عن منتج..."
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="head-links">
            <button
              type="button"
              className="nav-link"
              onClick={() => show("member")}
            >
              <IdCard />
              {member ? "العضوية مفعّلة" : "تسجيل / دخول العضوية"}
            </button>
            {orderLink}
            {isNative && (
              <button
                type="button"
                className="nav-link"
                onClick={checkUpdatesManual}
                title="التحقق من التحديثات"
              >
                <RefreshCw />
                التحديثات
              </button>
            )}
            <button
              title="المفضلة"
              aria-label="المفضلة"
              className={"icon " + (favoriteOnly ? "liked" : "")}
              onClick={() => setOnly(!favoriteOnly)}
            >
              <Heart fill={favoriteOnly ? "currentColor" : "none"} />
            </button>
            {cartButton}
          </div>
        </div>
      </header>
      <main className="wrap home">
        {pausedForViewer && (
          <div role="alert" className="alert pause-banner stack gap-2 mb-4">
            <strong>{pauseMessage}</strong>
            {pauseDuration && (
              <small>مدة الإيقاف / موعد العودة: {pauseDuration}</small>
            )}
            {!settings.pause_member_registration && !member && (
              <div className="bar flex-wrap">
                <small>
                  تسجيل العضويات الجديدة ما زال مفتوحاً — يمكنك تسجيل بطاقتك
                  الآن:
                </small>
                <button
                  type="button"
                  className="primary"
                  onClick={() => show("member")}
                >
                  <IdCard />
                  تسجيل عضوية جديدة
                </button>
              </div>
            )}
          </div>
        )}
        {!q && !favoriteOnly && (
          <Hero
            items={items}
            open={open}
            join={() => show("member")}
            member={member}
          />
        )}
        <div className="catalog bar">
          <h2>
            {favoriteOnly ? "المفضلة" : q ? "نتائج البحث" : "تسوّق المنتجات"}{" "}
            <small>{list.length} منتج</small>
          </h2>
          <div className="sort">
            <ArrowDownUp />
            <select
              aria-label="ترتيب المنتجات"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <option value="default">ترتيب حسب</option>
              <option value="low">الأقل سعرًا</option>
              <option value="high">الأعلى سعرًا</option>
              <option value="name">الاسم</option>
            </select>
          </div>
        </div>
        <div className="filters">
          {choices.map((c) => {
            const Icon = categories[c] || Box;
            return (
              <button
                className={c === cat ? "chosen" : ""}
                key={c}
                onClick={() => setCat(c)}
              >
                <Icon />
                {c}
              </button>
            );
          })}
        </div>
        {warn && (
          <button
            className="alert flex items-center gap-2 mb-4"
            onClick={() => setWarn("")}
          >
            {warn}
            <X />
          </button>
        )}
        {error ? (
          <div className="stack">
            <Notice error={error} />
            <button onClick={refresh} className="outline">
              إعادة المحاولة
            </button>
          </div>
        ) : loading ? (
          <Busy />
        ) : !list.length ? (
          <div className="empty">
            <PackageOpen />
            لم نجد منتجات هنا
            <button className="outline" onClick={reset}>
              عرض الكل
            </button>
          </div>
        ) : (
          <div className="catalog-grid">
            {list.map((p, i) => {
              const fav = favorites.includes(p.id),
                [name, weight] = p.name.split(" · ");
              return (
                <article key={p.id} className="product">
                  <div className="photo">
                    <button
                      className="block w-full h-full"
                      onClick={() => open(p)}
                    >
                      <img
                        loading={i < 4 ? "eager" : "lazy"}
                        src={p.image_url}
                        alt={p.name}
                      />
                    </button>
                    <button
                      aria-label={fav ? "إزالة من المفضلة" : "إضافة للمفضلة"}
                      className={"fav " + (fav ? "liked" : "")}
                      onClick={() => toggle(p.id)}
                    >
                      <Heart fill={fav ? "currentColor" : "none"} />
                    </button>
                    {p.stock_quantity === 0 && (
                      <span className="badge rejected">غير متوفر</span>
                    )}
                  </div>
                  <div className="info">
                    <div className="bar">
                      <small>{p.category}</small>
                      {weight && <small>{weight}</small>}
                    </div>
                    <button className="product-title" onClick={() => open(p)}>
                      {name}
                    </button>
                    <div className="bar buy">
                      <Amount
                        p={p}
                        member={member}
                        highlightMember={membersOnly}
                      />
                      {buy(p)}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
      {count > 0 && !modal && (
        <div className="floating-cart-wrap">
          <button
            type="button"
            className="primary floating-cart-bar"
            onClick={() => show("cart")}
          >
            <span className="flex items-center gap-2">
              <ShoppingBasket size={20} />
              <strong>عرض السلة وإتمام الطلب ({count})</strong>
            </span>
            <b>{money(cartSum)}</b>
          </button>
        </div>
      )}
      <nav className="mobile-nav">
        <a href="/" className="nav-link">
          <Shop />
          المتجر
        </a>
        <button className="nav-link" onClick={() => show("member")}>
          <IdCard />
          {member ? "عضويتي ✓" : "العضوية"}
        </button>
        {orderLink}
        {isNative && (
          <button
            type="button"
            className="nav-link"
            onClick={checkUpdatesManual}
          >
            <RefreshCw />
            التحديثات
          </button>
        )}
        {cartButton}
      </nav>
      <footer className="wrap bar">
        <span>
          © {new Date().getFullYear()} {settings.company_name}
        </span>
        <div className="actions">
          {isNative && (
            <button
              type="button"
              className="subtle"
              onClick={checkUpdatesManual}
            >
              <RefreshCw size={16} />
              التحقق من التحديثات (v{APP_VERSION})
            </button>
          )}
          <a
            className="subtle"
            href={"https://wa.me/" + settings.whatsapp_number.replace(/\D/g, "")}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle />
            تحتاج مساعدة؟ واتساب
          </a>
        </div>
      </footer>
      <UpdateModal
        state={updateState}
        onClose={() => setUpdateState(null)}
        onRetry={checkUpdatesManual}
      />
      {modal === "member" && (
        <Membership
          member={member}
          settings={settings}
          onChange={updateMember}
          close={close}
        />
      )}
      {modal === "cart" && (
        <Basket
          close={close}
          member={member}
          cart={cart}
          products={items}
          change={change}
          settings={settings}
          membersOnly={membersOnly}
          onOpenMember={() => show("member")}
          onOrder={(o) => {
            setCart({});
            setInvoice(o);
            show("invoice");
            refresh();
          }}
        />
      )}
      {modal === "invoice" && (
        <Invoice order={invoice} settings={settings} close={close} />
      )}
      {modal === "product" && selected && (
        <Modal title={selected.name} close={close}>
          <div className="stack">
            <div className="gallery">
              <img src={selected.image_url} alt={selected.name} />
              {gallery[selected.image_url] && (
                <img
                  src={gallery[selected.image_url]}
                  alt="الجانب الآخر للعبوة"
                />
              )}
            </div>
            <small>
              {selected.category} •{" "}
              {selected.stock_quantity
                ? "المتوفر " + selected.stock_quantity
                : "غير متوفر"}
            </small>
            {selected.description && <p>{selected.description}</p>}
            <div className="bar">
              <Amount
                p={selected}
                member={member}
                highlightMember={membersOnly}
              />
              {buy(selected, true)}
            </div>
            {cart[selected.id] && (
              <button className="outline" onClick={() => show("cart")}>
                عرض السلة
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
function App() {
  const [pathname, setPathname] = useState(location.pathname);
  useEffect(() => {
    if (
      location.pathname === "/" &&
      new URLSearchParams(location.search).get("member") === "1"
    ) {
      history.replaceState(null, "", "/members");
      setPathname("/members");
    }
    const onPop = () => setPathname(location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const data = useRequest(
    async () => {
      const [settings, items] = await Promise.all([
        check(db.from("store_settings").select().eq("id", 1).single()),
        check(
          db
            .from("products")
            .select()
            .eq("is_active", true)
            .gt("stock_quantity", 0)
            .order("created_at", { ascending: false })
            .order("id"),
        ),
      ]);
      return { settings, items };
    },
    [],
    { settings: defaults, items: [] },
  );
  // Public storefronts (/ and /members) use standard lightweight fetch (no Realtime WebSocket)
  // to support 2000+ concurrent shoppers. Realtime stays enabled in /admin only.
  const { items, settings } = data.value;
  useEffect(() => {
    document.title = settings.company_name + " | " + settings.brand_name;
  }, [settings]);
  const isMembers = pathname.startsWith("/members");
  return (
    <Suspense fallback={<Busy />}>
      {pathname.startsWith("/admin") ? (
        <Admin settings={settings} refresh={data.refresh} />
      ) : pathname.startsWith("/my-orders") ? (
        <Orders products={items} settings={settings} refresh={data.refresh} />
      ) : (
        <Store
          items={items}
          settings={settings}
          refresh={data.refresh}
          loading={data.loading}
          error={data.error}
          membersOnly={isMembers}
        />
      )}
    </Suspense>
  );
}
createRoot(document.getElementById("root")).render(<App />);
