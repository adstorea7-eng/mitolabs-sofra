import React from "react";
import { CheckCircle2, Download, LoaderCircle, RefreshCw } from "lucide-react";
import { Modal, Notice } from "./ui";
import { APP_VERSION } from "./utils/updater";

export function UpdateModal({ state, onClose, onRetry }) {
  if (!state) return null;
  const { status, info, error } = state;
  const title =
    status === "available"
      ? "يتوفر تحديث جديد للتطبيق"
      : "التحقق من التحديثات";

  return (
    <Modal title={title} close={onClose}>
      <div className="stack">
        {status === "checking" && (
          <div className="empty">
            <LoaderCircle className="animate-spin" />
            <p>جارٍ التحقق من توفر تحديث جديد…</p>
          </div>
        )}

        {status === "available" && info && (
          <>
            <div className="update-box stack">
              <div className="bar">
                <span>الإصدار المثبّت حالياً</span>
                <b dir="ltr">v{info.currentVersion}</b>
              </div>
              <div className="bar">
                <span>الإصدار الأحدث</span>
                <strong dir="ltr">v{info.latestVersion}</strong>
              </div>
              {info.notes && <div className="update-notes">{info.notes}</div>}
            </div>
            <p>
              يمكنك تثبيت التحديث الجديد مباشرة فوق التطبيق الحالي دون فقدان
              بياناتك أو إعداداتك.
            </p>
            <a
              className="primary"
              href={info.downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Download />
              تحميل وتحديث الآن
            </a>
            <button type="button" className="subtle" onClick={onClose}>
              لاحقاً
            </button>
          </>
        )}

        {status === "up_to_date" && (
          <>
            <div className="empty">
              <CheckCircle2 />
              <h3>التطبيق محدّث لأحدث إصدار</h3>
              <p dir="ltr">v{info?.currentVersion || APP_VERSION}</p>
            </div>
            <button type="button" className="primary" onClick={onClose}>
              حسناً
            </button>
          </>
        )}

        {status === "error" && (
          <>
            <Notice error={error} />
            <button type="button" className="primary" onClick={onRetry}>
              <RefreshCw />
              إعادة المحاولة
            </button>
            <button type="button" className="subtle" onClick={onClose}>
              إغلاق
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
