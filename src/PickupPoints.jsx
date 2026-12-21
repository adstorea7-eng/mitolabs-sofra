import React, { useState, useMemo } from "react";
import {
  MapPin,
  Plus,
  Pencil,
  Trash2,
  Power,
  Check,
  X,
} from "lucide-react";
import { admin as sb, check, useAction, useRequest } from "./api";
import { Busy, Field, Modal, Notice } from "./ui";

export default function PickupPoints({ revision, reload }) {
  const [ok, setOk] = useState("");
  const [newHub, setNewHub] = useState("");
  const [addingCityHub, setAddingCityHub] = useState("");
  const [newCityName, setNewCityName] = useState("");
  const [editingRow, setEditingRow] = useState(null);
  const [editingHub, setEditingHub] = useState(null);
  const { busy, run, error, setError } = useAction();

  const req = useRequest(
    () =>
      check(
        sb
          .from("pickup_points")
          .select("*")
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true }),
      ),
    [revision],
    [],
  );

  const groups = useMemo(() => {
    const map = new Map();
    for (const r of req.value || []) {
      if (!map.has(r.hub_name)) map.set(r.hub_name, []);
      map.get(r.hub_name).push(r);
    }
    return Array.from(map.entries()).map(([hub, items]) => ({
      hub,
      items,
      anyActive: items.some((i) => i.is_active),
    }));
  }, [req.value]);

  const maxSort = useMemo(
    () => (req.value || []).reduce((m, r) => Math.max(m, r.sort_order || 0), 0),
    [req.value],
  );

  const addHub = run(async (e) => {
    const hub = newHub.trim();
    if (hub.length < 2) throw Error("أدخل اسم نقطة الاستلام");
    await check(
      sb.from("pickup_points").insert({
        hub_name: hub,
        city_name: hub,
        is_active: true,
        sort_order: maxSort + 10,
      }),
    );
    setNewHub("");
    setOk("تمت إضافة نقطة الاستلام «" + hub + "» بنجاح");
    req.refresh();
    reload();
  });

  const addCity = run(async (e) => {
    const city = newCityName.trim();
    if (!addingCityHub || city.length < 2) throw Error("أدخل اسم المدينة");
    await check(
      sb.from("pickup_points").insert({
        hub_name: addingCityHub,
        city_name: city,
        is_active: true,
        sort_order: maxSort + 1,
      }),
    );
    setOk(`تمت إضافة المدينة «${city}» تحت نقطة استلام ${addingCityHub}`);
    setAddingCityHub("");
    setNewCityName("");
    req.refresh();
    reload();
  });

  const toggleCity = (row) =>
    run(async () => {
      await check(
        sb
          .from("pickup_points")
          .update({ is_active: !row.is_active })
          .eq("id", row.id),
      );
      setOk(
        row.is_active
          ? `تم إيقاف «${row.city_name}» مؤقتاً وإخفاؤها من المتجر`
          : `تم تفعيل «${row.city_name}» وإظهارها في المتجر`,
      );
      req.refresh();
      reload();
    });

  const toggleHub = (hub, nextActive) =>
    run(async () => {
      await check(
        sb
          .from("pickup_points")
          .update({ is_active: nextActive })
          .eq("hub_name", hub),
      );
      setOk(
        nextActive
          ? `تم تفعيل جميع مدن نقطة استلام «${hub}»`
          : `تم إيقاف جميع مدن نقطة استلام «${hub}» مؤقتاً`,
      );
      req.refresh();
      reload();
    });

  const deleteCity = (row) =>
    run(async () => {
      if (
        !confirm(
          `هل أنت متأكد من حذف «${row.city_name}» نهائياً؟ (الطلبات السابقة لن تتأثر)`,
        )
      )
        return;
      await check(sb.from("pickup_points").delete().eq("id", row.id));
      setOk(`تم حذف «${row.city_name}»`);
      req.refresh();
      reload();
    });

  const saveEditRow = run(async (e) => {
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const city = String(f.city_name || "").trim();
    const hub = String(f.hub_name || "").trim();
    if (city.length < 2 || hub.length < 2) throw Error("تحقق من الاسم");
    await check(
      sb
        .from("pickup_points")
        .update({ city_name: city, hub_name: hub })
        .eq("id", editingRow.id),
    );
    setEditingRow(null);
    setOk("تم تعديل المدينة بنجاح");
    req.refresh();
    reload();
  });

  const saveEditHub = run(async (e) => {
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const nextHub = String(f.hub_name || "").trim();
    if (nextHub.length < 2) throw Error("أدخل اسماً صحيحاً");
    const oldHub = editingHub;
    await check(
      sb
        .from("pickup_points")
        .update({ hub_name: nextHub })
        .eq("hub_name", oldHub),
    );
    // If there was a main city with the same name as the old hub, rename it too
    await check(
      sb
        .from("pickup_points")
        .update({ city_name: nextHub })
        .eq("hub_name", nextHub)
        .eq("city_name", oldHub),
    );
    setEditingHub(null);
    setOk(`تم تعديل اسم نقطة الاستلام إلى «${nextHub}»`);
    req.refresh();
    reload();
  });

  return (
    <section className="stack">
      <div className="bar flex-wrap">
        <div>
          <h2>نقاط الاستلام والمدن</h2>
          <small>
            أي إضافة أو تعديل أو إيقاف يظهر فوراً في قائمة المدن بالمتجر دون إعادة
            نشر الموقع.
          </small>
        </div>
      </div>

      <form className="panel stack" onSubmit={addHub}>
        <h3>إضافة نقطة استلام رئيسية جديدة</h3>
        <div className="flex flex-wrap gap-2">
          <input
            className="grow"
            placeholder="اسم نقطة الاستلام الجديدة (مثال: البيضاء أو الزاوية)"
            value={newHub}
            onChange={(e) => setNewHub(e.target.value)}
            required
          />
          <button className="primary" disabled={busy}>
            <Plus />
            إضافة نقطة استلام
          </button>
        </div>
      </form>

      <Notice error={req.error || error} ok={ok} />

      {req.loading ? (
        <Busy />
      ) : !groups.length ? (
        <div className="empty panel">
          <MapPin />
          لا توجد نقاط استلام مسجّلة
        </div>
      ) : (
        <div className="stack">
          {groups.map(({ hub, items, anyActive }, idx) => (
            <div key={hub} className="panel stack">
              <div className="bar flex-wrap">
                <div className="flex items-center gap-2">
                  <MapPin size={18} />
                  <strong>
                    {idx + 1}. نقطة استلام {hub}
                  </strong>
                  <span className={"badge " + (anyActive ? "good" : "rejected")}>
                    {anyActive ? "مفعّلة" : "موقوفة"}
                  </span>
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="outline"
                    disabled={busy}
                    onClick={() => {
                      setError("");
                      setEditingHub(hub);
                    }}
                  >
                    <Pencil />
                    تعديل الاسم
                  </button>
                  <button
                    type="button"
                    className={anyActive ? "danger" : "primary"}
                    disabled={busy}
                    onClick={toggleHub(hub, !anyActive)}
                  >
                    <Power />
                    {anyActive ? "إيقاف النقطة" : "تفعيل النقطة"}
                  </button>
                  <button
                    type="button"
                    className="outline"
                    onClick={() => {
                      setError("");
                      setAddingCityHub(addingCityHub === hub ? "" : hub);
                      setNewCityName("");
                    }}
                  >
                    <Plus />
                    إضافة مدينة فرعية
                  </button>
                </div>
              </div>

              {addingCityHub === hub && (
                <form className="flex flex-wrap gap-2" onSubmit={addCity}>
                  <input
                    className="grow"
                    placeholder={`اسم المدينة الجديدة تحت ${hub}`}
                    value={newCityName}
                    onChange={(e) => setNewCityName(e.target.value)}
                    required
                  />
                  <button className="primary" disabled={busy}>
                    <Check />
                    حفظ المدينة
                  </button>
                  <button
                    type="button"
                    className="subtle"
                    onClick={() => setAddingCityHub("")}
                  >
                    <X />
                    إلغاء
                  </button>
                </form>
              )}

              <div className="stack gap-2">
                {items.map((r) => (
                  <div
                    key={r.id}
                    className="bar flex-wrap"
                    style={{
                      padding: "8px 12px",
                      borderRadius: "10px",
                      background: r.is_active ? "#f5f7f3" : "#fff1ed",
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <b>{r.city_name}</b>
                      {r.city_name === r.hub_name && (
                        <small>(رئيسية)</small>
                      )}
                      {!r.is_active && (
                        <span className="badge rejected">موقوفة</span>
                      )}
                    </div>
                    <div className="actions">
                      <button
                        type="button"
                        className="outline"
                        disabled={busy}
                        onClick={() => {
                          setError("");
                          setEditingRow(r);
                        }}
                      >
                        <Pencil />
                        تعديل
                      </button>
                      <button
                        type="button"
                        className={r.is_active ? "outline" : "primary"}
                        disabled={busy}
                        onClick={toggleCity(r)}
                      >
                        <Power />
                        {r.is_active ? "إيقاف" : "تفعيل"}
                      </button>
                      <button
                        type="button"
                        className="danger"
                        disabled={busy}
                        onClick={deleteCity(r)}
                      >
                        <Trash2 />
                        حذف
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {editingRow && (
        <Modal title="تعديل المدينة" close={() => !busy && setEditingRow(null)}>
          <form className="stack" onSubmit={saveEditRow}>
            <Field
              label="اسم المدينة"
              name="city_name"
              defaultValue={editingRow.city_name}
            />
            <Field
              label="نقطة الاستلام الرئيسية"
              name="hub_name"
              defaultValue={editingRow.hub_name}
            />
            <Notice error={error} />
            <button className="primary" disabled={busy}>
              حفظ التعديل
            </button>
          </form>
        </Modal>
      )}

      {editingHub && (
        <Modal
          title="تعديل اسم نقطة الاستلام"
          close={() => !busy && setEditingHub(null)}
        >
          <form className="stack" onSubmit={saveEditHub}>
            <Field
              label="الاسم الجديد لنقطة الاستلام"
              name="hub_name"
              defaultValue={editingHub}
            />
            <Notice error={error} />
            <button className="primary" disabled={busy}>
              حفظ التعديل
            </button>
          </form>
        </Modal>
      )}
    </section>
  );
}
