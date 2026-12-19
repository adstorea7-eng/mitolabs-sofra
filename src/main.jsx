import React, { lazy, Suspense, useState, useEffect } from "react";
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
const slides = [
  [
    95,
    "سفرة بدون جلوتين",
    "اكتشف تشكيلة سفرة التركية من الدقيق والمكرونة والبسكويت.",
  ],
  [
    78,
    "قرمشة الشوفان",
    "جرّب مقرمشات فيت غرين بحبة البركة أو الريحان أو الباربكيو.",
  ],
  [
    86,
    "لبداية يومك",
    "اختر من رقائق الذرة والجرانولا بنكهات الكاكاو والتوت الأزرق.",
  ],
];
function Hero({ items, open, join, member }) {
  const [index, set] = useState(0);
  const active = slides.filter(([n]) =>
    items.some((p) => p.image_url.endsWith("00" + n + ".webp")),
  );
  const slide = active[index % active.length] || [
    null,
    "منتجاتنا",
    "تسوّق تشكيلة المتجر واكتشف أسعار الأعضاء.",
  ];
  const p =
    items.find((p) => p.image_url.endsWith("00" + slide[0] + ".webp")) ||
    items[0];
  return (
    <section className="hero">
      {p && (
        <button
          className="hero-photo"
          aria-label={p.name}
          onClick={() => open(p)}
        >
          <img key={p.id} fetchPriority="high" alt={p.name} src={p.image_url} />
        </button>
      )}
      <div className="hero-text">
        <div className="kicker">
          <WheatOff size={18} />
          منتجات خالية من الجلوتين
        </div>
        <h1>{slide[1]}</h1>
        <p>{slide[2]}</p>
        <button className="primary join" onClick={join}>
          {member ? <Check /> : <IdCard />}
          {member ? "تم تفعيل أسعار الأعضاء" : "بطاقة الخصم / دخول الأعضاء"}
        </button>
      </div>
      {active.length > 1 && (
        <div className="slide-controls">
          <button
            aria-label="السابق"
            onClick={() => set((index + active.length - 1) % active.length)}
          >
            <ChevronRight />
          </button>
          {active.map(([id], i) => (
            <button
              key={id}
              aria-label={"الشريحة " + (i + 1)}
              onClick={() => set(i)}
              className={"dot " + (index % active.length === i ? "on" : "")}
            />
          ))}
          <button
            aria-label="التالي"
            onClick={() => set((index + 1) % active.length)}
          >
            <ChevronLeft />
          </button>
        </div>
      )}
    </section>
  );
}
function Amount({ p, member }) {
  return (
    <div className="price">
      <strong>{money(price(p, member))}</strong>
      {member && <del>{money(p.regular_price)}</del>}
    </div>
  );
}
function Store({ items, settings, refresh, loading, error }) {
  const [member, updateMember] = useSaved("member", null),
    [cart, setCart] = useSaved("basket", {}),
    [favorites, saveFav] = useSaved("favorites", []);
  const [modal, show] = useState(""),
    [product, select] = useState(null),
    [invoice, setInvoice] = useState(null);
  const [cat, setCat] = useState("الكل"),
    [q, setQ] = useState(""),
    [favoriteOnly, setOnly] = useState(false),
    [sort, setSort] = useState("default");
  const [warn, setWarn] = useState(""),
    [updateState, setUpdateState] = useState(null);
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
    if (member) {
      try {
        const m = await lookup(member.card_number);
        if (m.status !== "approved") updateMember(null);
      } catch {}
    }
  }
  useEffect(() => {
    sync();
  }, [member?.card_number]);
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
            {orderLink}
            <button
              type="button"
              className="nav-link"
              onClick={checkUpdatesManual}
              title="التحقق من التحديثات"
            >
              <RefreshCw />
              التحقق من التحديثات
            </button>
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
                      <Amount p={p} member={member} />
                      {buy(p)}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
      <nav className="mobile-nav">
        <a href="/" className="nav-link">
          <Shop />
          المتجر
        </a>
        {orderLink}
        <button className="nav-link" onClick={() => show("member")}>
          <IdCard />
          العضوية
        </button>
        <button
          type="button"
          className="nav-link"
          onClick={checkUpdatesManual}
        >
          <RefreshCw />
          التحديثات
        </button>
        {cartButton}
      </nav>
      <footer className="wrap bar">
        <span>
          © {new Date().getFullYear()} {settings.company_name}
        </span>
        <div className="actions">
          <button
            type="button"
            className="subtle"
            onClick={checkUpdatesManual}
          >
            <RefreshCw size={16} />
            التحقق من التحديثات (v{APP_VERSION})
          </button>
          <a
            className="subtle"
            href={"https://wa.me/" + settings.whatsapp_number.replace(/\D/g, "")}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle />
            تواصل معنا
          </a>
        </div>
      </footer>
      <UpdateModal
        state={updateState}
        onClose={() => setUpdateState(null)}
        onRetry={checkUpdatesManual}
      />
      {modal === "member" && (
        <Membership member={member} onChange={updateMember} close={close} />
      )}
      {modal === "cart" && (
        <Basket
          close={close}
          member={member}
          cart={cart}
          products={items}
          change={change}
          settings={settings}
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
              <Amount p={selected} member={member} />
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
  const data = useRequest(
    async () => {
      const [settings, items] = await Promise.all([
        check(db.from("store_settings").select().eq("id", 1).single()),
        check(
          db
            .from("products")
            .select()
            .eq("is_active", true)
            .order("created_at", { ascending: false })
            .order("id"),
        ),
      ]);
      return { settings, items };
    },
    [],
    { settings: defaults, items: [] },
  );
  useLive(db, "products,store_settings", data.refresh);
  const { items, settings } = data.value;
  useEffect(() => {
    document.title = settings.company_name + " | " + settings.brand_name;
  }, [settings]);
  return (
    <Suspense fallback={<Busy />}>
      {location.pathname.startsWith("/admin") ? (
        <Admin settings={settings} refresh={data.refresh} />
      ) : location.pathname.startsWith("/my-orders") ? (
        <Orders products={items} settings={settings} refresh={data.refresh} />
      ) : (
        <Store
          items={items}
          settings={settings}
          refresh={data.refresh}
          loading={data.loading}
          error={data.error}
        />
      )}
    </Suspense>
  );
}
createRoot(document.getElementById("root")).render(<App />);
