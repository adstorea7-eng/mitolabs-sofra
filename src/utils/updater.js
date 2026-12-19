export const GITHUB_REPO = "adstorea7-eng/mitolabs-sofra";
export const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
export const APP_VERSION =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "1.0.0";

export function normalizeVersion(v) {
  return String(v ?? "")
    .trim()
    .replace(/^v/i, "")
    .split("-")[0]
    .split("+")[0];
}

export function compareVersions(latest, current) {
  const a = normalizeVersion(latest)
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  const b = normalizeVersion(current)
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

export function parseReleasePayload(data, currentVersion = APP_VERSION) {
  const latestVersion = normalizeVersion(data?.tag_name || data?.name || "");
  if (!latestVersion) {
    return {
      hasUpdate: false,
      currentVersion,
      latestVersion: currentVersion,
      downloadUrl: "",
      releaseUrl: data?.html_url || "",
      notes: "",
      assetName: "",
    };
  }
  const assets = Array.isArray(data?.assets) ? data.assets : [];
  const apk = assets.find(
    (a) =>
      typeof a?.name === "string" &&
      a.name.toLowerCase().endsWith(".apk") &&
      a.browser_download_url,
  );
  return {
    hasUpdate: compareVersions(latestVersion, currentVersion) > 0,
    currentVersion,
    latestVersion,
    downloadUrl: apk?.browser_download_url || data?.html_url || "",
    releaseUrl: data?.html_url || "",
    notes: String(data?.body || "").trim(),
    assetName: apk?.name || "",
  };
}

export async function checkForAppUpdate(currentVersion = APP_VERSION) {
  const res = await fetch(RELEASES_API_URL, {
    headers: { Accept: "application/vnd.github+json" },
    cache: "no-store",
  });
  if (res.status === 404) {
    return {
      hasUpdate: false,
      currentVersion,
      latestVersion: currentVersion,
      downloadUrl: "",
      releaseUrl: "",
      notes: "",
      assetName: "",
    };
  }
  if (!res.ok) throw Error("تعذّر التحقق من التحديثات");
  const data = await res.json();
  return parseReleasePayload(data, currentVersion);
}
