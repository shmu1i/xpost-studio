// XPost Studio admin page: export stats, export log, image verification, and exclusions (internal IPs, owner device).
// All data is rendered with textContent / DOM nodes, never as HTML (records contain user agents,
// referers and other client-controlled strings).
import { readMetadata, STAMP_RE } from "./meta.js";

const TOKEN_KEY = "xps:admin-token";
const $ = (id) => document.getElementById(id);

/* ---------------------------------------------------------------- helpers */

/** Tiny DOM builder: h("div", { class: "x", onclick }, "text", child, ...) */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
const svg = (tag, attrs = {}) => {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
};
const show = (el, on = true) => { el.hidden = !on; };
const fmt = new Intl.NumberFormat();
const dateTime = (ms) => new Date(ms).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const postUrl = (id) => `https://x.com/i/status/${encodeURIComponent(id)}`;
const flag = (cc) => (/^[A-Z]{2}$/.test(cc ?? "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) + " " : "");

let token = null;
try { token = sessionStorage.getItem(TOKEN_KEY); } catch { /* storage blocked: sign in each time */ }

class AuthError extends Error {}

async function api(path, params = {}, { method = "GET", body: payload } = {}) {
  const url = new URL(path, location.origin);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== "") url.searchParams.set(k, v);
  const headers = { Authorization: `Bearer ${token}` };
  if (payload !== undefined) headers["Content-Type"] = "application/json";
  // Same-origin, so the owner-device cookie is stored / sent (credentials: "same-origin" is the default).
  const res = await fetch(url, { method, headers, cache: "no-store", body: payload === undefined ? undefined : JSON.stringify(payload) });
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON error */ }
  if (res.status === 401) throw new AuthError(body?.error ?? "Wrong admin token");
  if (!res.ok || !body?.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
  return body;
}

function handleError(e, box) {
  if (e instanceof AuthError) { signOut(e.message); return; }
  box.textContent = e.message || String(e);
  show(box);
}

/* ------------------------------------------------------------------ login */

function setToken(t) {
  token = t;
  try { t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

function signOut(message) {
  setToken(null);
  show($("app"), false);
  show($("signout"), false);
  show($("login"));
  const err = $("login-error");
  err.textContent = message ?? "";
  show(err, !!message);
  $("token").value = "";
  $("token").focus();
}

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const t = $("token").value.trim();
  if (!t) return;
  const btn = e.submitter ?? e.target.querySelector("button");
  btn.disabled = true;
  setToken(t);
  try {
    await api("/api/admin/stats", { days: 1, top: 1 });
    enterApp();
  } catch (err) {
    setToken(null);
    const box = $("login-error");
    box.textContent = err instanceof AuthError ? "That token was not accepted." : err.message;
    show(box);
  } finally {
    btn.disabled = false;
  }
});
$("signout").addEventListener("click", () => signOut());

function enterApp() {
  show($("login"), false);
  show($("app"));
  show($("signout"));
  selectTab(location.hash.slice(1) || "stats");
  loadStats();
  loadExports(true);
  loadSettings();
}

/* ------------------------------------------------------------------- tabs */

function selectTab(name) {
  if (!["stats", "exports", "verify", "settings"].includes(name)) name = "stats";
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const s of document.querySelectorAll(".tab")) show(s, s.id === `tab-${name}`);
  if (location.hash.slice(1) !== name) history.replaceState(null, "", `#${name}`);
}
for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => selectTab(b.dataset.tab));

/* ------------------------------------------------------------------ stats */

$("days").addEventListener("change", () => loadStats());
// Test exports (scripts, headless browsers, internal IPs, X-XPS-Test) and the owner's own exports
// are left out unless these are on. Both start off on every visit.
const includeTests = () => ($("include-tests").checked ? 1 : null);
const includeOwner = () => ($("include-owner").checked ? 1 : null);
const reloadData = () => { loadStats(); loadExports(true); };
$("include-tests").addEventListener("change", reloadData);
$("include-owner").addEventListener("change", reloadData);

async function loadStats() {
  const days = Number($("days").value);
  const errBox = $("stats-error");
  show(errBox, false);
  try {
    const s = await api("/api/admin/stats", { days, top: 10, includeTests: includeTests(), includeOwner: includeOwner() });
    renderTiles(s, days);
    renderChart(s.perDay, days);
    renderBars($("top-posts"), s.topPosts.map((p) => ({
      label: h("a", { href: postUrl(p.postId), target: "_blank", rel: "noopener noreferrer", class: "mono" }, p.postId),
      count: p.count,
      action: h("button", { class: "btn link small", type: "button", title: "Show these exports", onclick: () => filterBy({ postId: p.postId }) }, "exports"),
    })));
    renderBars($("countries"), s.countries.map((c) => ({
      label: flag(c.country) + c.country,
      count: c.count,
      action: c.country !== "unknown" ? h("button", { class: "btn link small", type: "button", onclick: () => filterBy({ country: c.country }) }, "exports") : null,
    })));
    renderBars($("formats"), s.formats.map((f) => ({ label: f.format.toUpperCase(), count: f.count })));
  } catch (e) {
    handleError(e, errBox);
  }
}

function renderTiles(s, days) {
  const avg = s.totalInRange / Math.max(1, days);
  const tile = (k, v) => h("div", { class: "tile" }, h("div", { class: "v" }, v), h("div", { class: "k" }, k));
  $("tiles").replaceChildren(
    tile("All time", fmt.format(s.total)),
    tile(days === 1 ? "Today" : `Last ${days} days`, fmt.format(s.totalInRange)),
    tile("Per day", avg >= 10 ? fmt.format(Math.round(avg)) : (Math.round(avg * 10) / 10).toString()),
  );
}

function renderChart(perDay, days) {
  const n = Math.min(days, 90); // more than 90 bars is unreadable on a phone
  const counts = new Map(perDay.map((d) => [d.day, d.count]));
  const today = new Date();
  const series = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    const key = d.toISOString().slice(0, 10);
    series.push({ key, count: counts.get(key) ?? 0 });
  }
  const max = Math.max(1, ...series.map((s) => s.count));
  const W = 600, H = 160, top = 8, bottom = 22, left = 4;
  const bw = (W - left) / series.length;
  const el = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Exports per day, last ${n} days` });
  el.append(svg("line", { class: "grid", x1: 0, x2: W, y1: H - bottom + 0.5, y2: H - bottom + 0.5 }));
  series.forEach((s, i) => {
    const bh = ((H - top - bottom) * s.count) / max;
    const r = svg("rect", { class: "bar", x: left + i * bw + bw * 0.15, width: Math.max(1, bw * 0.7), y: H - bottom - bh, height: Math.max(s.count ? 1.5 : 0, bh), rx: Math.min(3, bw * 0.2) });
    const t = svg("title");
    t.textContent = `${s.key}: ${s.count}`;
    r.append(t);
    el.append(r);
  });
  const label = (i, anchor) => {
    const t = svg("text", { class: "axis", x: left + i * bw + bw / 2, y: H - 6, "text-anchor": anchor });
    t.textContent = series[i].key.slice(5);
    el.append(t);
  };
  label(0, "start");
  if (series.length > 2) label(series.length - 1, "end");
  const maxT = svg("text", { class: "axis", x: left + 2, y: top + 10, "text-anchor": "start" });
  maxT.textContent = `max ${max}`;
  el.append(maxT);
  $("chart").replaceChildren(el);
}

function renderBars(list, rows) {
  if (!rows.length) { list.replaceChildren(h("li", { class: "empty" }, "Nothing in this range.")); return; }
  const max = Math.max(...rows.map((r) => r.count));
  list.replaceChildren(...rows.map((r) => {
    const fill = h("span", { class: "fill" });
    fill.style.width = `${Math.max(2, (100 * r.count) / max)}%`; // CSSOM, allowed by the CSP (inline style attributes are not)
    return h("li", {},
      h("span", { class: "label" }, r.label, r.action ? " " : null, r.action ?? null),
      h("span", { class: "count" }, fmt.format(r.count)),
      h("span", { class: "track" }, fill),
    );
  }));
}

/* ---------------------------------------------------------------- exports */

let cursor = null;
let filters = {};

$("filters").addEventListener("submit", (e) => {
  e.preventDefault();
  filters = Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, String(v).trim()]).filter(([, v]) => v));
  if (filters.country) filters.country = filters.country.toUpperCase();
  loadExports(true);
});
$("filters").addEventListener("reset", () => { filters = {}; setTimeout(() => loadExports(true)); });
$("more").addEventListener("click", () => loadExports(false));

function filterBy(f) {
  const form = $("filters");
  form.reset();
  for (const [k, v] of Object.entries(f)) form.elements[k].value = v;
  filters = { ...f };
  selectTab("exports");
  loadExports(true);
}

async function loadExports(reset) {
  const list = $("exports-list");
  const errBox = $("exports-error");
  const note = $("exports-note");
  show(errBox, false);
  if (reset) { cursor = null; list.replaceChildren(h("p", { class: "muted" }, h("span", { class: "spinner" }), "Loading…")); }
  const more = $("more");
  more.disabled = true;
  try {
    const r = await api("/api/admin/exports", { limit: 50, cursor, includeTests: includeTests(), includeOwner: includeOwner(), ...filters });
    if (reset) list.replaceChildren();
    if (r.stampValid !== undefined) {
      note.textContent = r.stampValid ? "Stamp signature is valid (issued by this server)." : "Stamp signature is NOT valid: it was not issued by this server, or the key changed.";
      note.className = r.stampValid ? "note" : "error";
      show(note);
    } else show(note, false);
    if (reset && !r.items.length) list.append(h("p", { class: "empty" }, Object.keys(filters).length ? "No exports match these filters." : "No exports yet."));
    list.append(...r.items.map(recordCard));
    cursor = r.nextCursor;
    show(more, !!cursor);
  } catch (e) {
    if (reset) list.replaceChildren();
    handleError(e, errBox);
  } finally {
    more.disabled = false;
  }
}

function recordCard(x) {
  const kv = (k, v) => h("div", {}, h("span", { class: "k" }, k), h("span", { class: "v" }, v ?? "—"));
  const place = [x.city, x.region, x.country].filter(Boolean).join(", ");
  return h("article", { class: "rec" },
    h("div", { class: "rec-head" },
      h("span", { class: "rec-id" }, x.stamp),
      h("span", { class: "chips" },
        x.isOwner ? h("span", { class: "chip ok", title: "Made from one of your own browsers: not counted in the stats" }, "me") : null,
        x.isTest ? h("span", { class: "chip warn", title: "Made by a test (script, headless browser or internal IP): not counted in the stats" }, "test") : null,
      ),
      h("span", { class: "rec-time" }, dateTime(x.createdAt)),
    ),
    h("div", { class: "rec-grid" },
      kv("Post", x.postId ? h("a", { href: postUrl(x.postId), target: "_blank", rel: "noopener noreferrer", class: "mono" }, x.postId) : "manual"),
      kv("Image", `${x.format.toUpperCase()} · ${x.scale}× · ${x.width}×${x.height}`),
      kv("Location", place ? flag(x.country) + place : null),
      kv("IP", x.ip ? h("button", { class: "btn link mono", type: "button", title: "Show exports from this IP", onclick: () => filterBy({ ip: x.ip }) }, x.ip) : null),
      kv("Network", x.asOrganization ? `${x.asOrganization}${x.asn ? ` (AS${x.asn})` : ""}` : null),
      kv("Client", [x.clientLang, x.clientTz, x.viewportWidth ? `${x.viewportWidth}×${x.viewportHeight}` : null].filter(Boolean).join(" · ") || null),
      kv("Theme", x.theme),
      kv("Device", shortUa(x.userAgent)),
    ),
    h("details", {}, h("summary", {}, "All fields"), h("pre", { class: "json" }, JSON.stringify(x, null, 2))),
  );
}

function shortUa(ua) {
  if (!ua) return null;
  const os = /Android [\d.]+/.exec(ua)?.[0] ?? /iPhone OS [\d_]+/.exec(ua)?.[0]?.replace(/_/g, ".") ?? /iPad/.exec(ua)?.[0] ?? /Windows NT [\d.]+/.exec(ua)?.[0] ?? /Mac OS X [\d_]+/.exec(ua)?.[0]?.replace(/_/g, ".") ?? /Linux/.exec(ua)?.[0] ?? "";
  const br = /(Edg|OPR|SamsungBrowser|Firefox|CriOS|FxiOS|Chrome|Version)\/[\d.]+/.exec(ua)?.[0]?.replace("Version/", "Safari/") ?? "";
  const s = [br.replace(/(\/\d+)[\d.]*/, "$1"), os].filter(Boolean).join(" · ");
  return h("span", { title: ua }, s || ua.slice(0, 60));
}

/* ----------------------------------------------------------------- verify */

const drop = $("drop");
const fileInput = $("file");
drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); } });
for (const ev of ["dragenter", "dragover"]) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); });
for (const ev of ["dragleave", "drop"]) drop.addEventListener(ev, () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) verify(f); });
fileInput.addEventListener("change", () => { const f = fileInput.files?.[0]; if (f) verify(f); fileInput.value = ""; });
// Paste an image straight from the clipboard while on the Verify tab.
document.addEventListener("paste", (e) => {
  if ($("tab-verify").hidden) return;
  const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
  if (f) verify(f);
});

let previewUrl = null;
let verifyRun = 0;

async function verify(file) {
  const run = ++verifyRun;
  show($("verify-out"));
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  $("preview").src = previewUrl;
  $("file-name").textContent = file.name || "pasted image";
  $("file-info").textContent = `${file.type || "unknown type"} · ${(file.size / 1024).toFixed(0)} KB`;
  const verdict = $("verdict");
  verdict.replaceChildren();
  const busy = (text) => h("p", { class: "muted" }, h("span", { class: "spinner" }), text);
  $("meta-out").replaceChildren(busy("Reading metadata…"));
  $("wm-out").replaceChildren(busy("Decoding watermark…"));
  $("lookup-out").replaceChildren(busy("Waiting for results…"));

  const buf = await file.arrayBuffer();
  const meta = await readMetadata(buf);
  if (run !== verifyRun) return;
  renderMeta(meta);

  const [wm, img] = await decodeImage(file).catch((e) => [{ error: e.message }, null]);
  if (run !== verifyRun) return;
  if (img) $("file-info").textContent += ` · ${img.width}×${img.height}px`;
  renderWatermark(wm);

  // Look up whatever we found: the metadata stamp (validates its signature) and the watermark id.
  const lookups = [];
  if (meta.stamp) lookups.push(lookup("Metadata stamp", { stamp: meta.stamp }));
  else if (meta.exportId) lookups.push(lookup("Metadata export id", { exportId: meta.exportId }));
  const wmId = wm?.result?.exportId ?? null;
  if (wmId && wmId !== meta.exportId) lookups.push(lookup("Watermark export id", { exportId: wmId }));
  const found = await Promise.all(lookups);
  if (run !== verifyRun) return;
  renderLookup(found, meta, wmId);
  renderVerdict(meta, wm, found);
}

async function decodeImage(file) {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  // Very large images are scaled down for decoding (the watermark survives resizing).
  const MAX = 16_000_000;
  const k = width * height > MAX ? Math.sqrt(MAX / (width * height)) : 1;
  const w = Math.max(1, Math.round(width * k)), hh = Math.max(1, Math.round(height * k));
  const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, hh) : Object.assign(document.createElement("canvas"), { width: w, height: hh });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, w, hh);
  bitmap.close?.();
  const data = ctx.getImageData(0, 0, w, hh).data;
  const wm = await runDecoder(data, w, hh);
  return [{ ...wm, scaled: k < 1 ? { w, h: hh } : null }, { width, height }];
}

function runDecoder(rgba, width, height) {
  return new Promise((resolve) => {
    let worker;
    try { worker = new Worker(new URL("./wm-worker.js", import.meta.url), { type: "module" }); }
    catch (e) { resolve({ error: `Could not start the decoder worker: ${e.message}` }); return; }
    const timer = setTimeout(() => { worker.terminate(); resolve({ error: "The watermark decoder timed out (60 s)." }); }, 60_000);
    worker.onmessage = (e) => { clearTimeout(timer); worker.terminate(); resolve(e.data); };
    worker.onerror = (e) => { clearTimeout(timer); worker.terminate(); resolve({ error: e.message || "Decoder failed", missing: true }); };
    worker.postMessage({ rgba, width, height }, [rgba.buffer]);
  });
}

async function lookup(label, params) {
  try {
    const r = await api("/api/admin/exports", { ...params, limit: 1 });
    return { label, params, record: r.items[0] ?? null, stampValid: r.stampValid };
  } catch (e) {
    if (e instanceof AuthError) signOut(e.message);
    return { label, params, error: e.message };
  }
}

function kvList(rows) {
  return h("dl", { class: "kv" }, ...rows.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));
}

function renderMeta(meta) {
  const out = $("meta-out");
  const rows = [["Format", meta.format]];
  if (meta.stamp) rows.push(["Stamp", h("span", { class: "mono" }, meta.stamp)]);
  if (meta.exportId) rows.push(["Export id", h("span", { class: "mono" }, meta.exportId)]);
  if (meta.software) rows.push(["Software", meta.software]);
  if (meta.source) rows.push(["Source", /^https?:\/\/(x|twitter)\.com\//.test(meta.source) || /^(x|twitter)\.com\//.test(meta.source)
    ? h("a", { href: meta.source.startsWith("http") ? meta.source : `https://${meta.source}`, target: "_blank", rel: "noopener noreferrer" }, meta.source) : meta.source]);
  const children = [kvList(rows)];
  if (!meta.stamp && !meta.exportId) children.push(h("p", { class: "note" }, "No XPost Studio metadata found. It is often stripped when an image is re-saved or shared through social apps."));
  if (meta.fields.length) {
    children.push(h("details", {}, h("summary", {}, `All metadata fields (${meta.fields.length})`),
      h("pre", { class: "json" }, meta.fields.map((f) => `[${f.where}] ${f.key}: ${f.value}`).join("\n"))));
  }
  out.replaceChildren(...children);
}

function renderWatermark(wm) {
  const out = $("wm-out");
  if (wm?.missing) {
    out.replaceChildren(h("p", { class: "note" }, "The watermark decoder is not installed on this deployment, so only metadata can be checked."), h("p", { class: "muted small" }, wm.error));
    return;
  }
  if (wm?.error) { out.replaceChildren(h("p", { class: "error" }, `Decoder error: ${wm.error}`)); return; }
  const r = wm?.result;
  const extra = [];
  if (wm?.scaled) extra.push(h("p", { class: "muted small" }, `Decoded from a downscaled copy (${wm.scaled.w}×${wm.scaled.h}).`));
  if (wm?.ms != null) extra.push(h("p", { class: "muted small" }, `Decoded in ${wm.ms} ms.`));
  if (!r) {
    out.replaceChildren(h("p", {}, h("span", { class: "chip" }, "Not found")), h("p", { class: "muted" }, "No watermark was detected. The image may not come from XPost Studio, or it was edited too heavily."), ...extra);
    return;
  }
  const conf = Number(r.confidence);
  out.replaceChildren(kvList([
    ["Export id", h("span", { class: "mono" }, r.exportId)],
    ["Confidence", Number.isFinite(conf) ? `${Math.round(conf * (conf <= 1 ? 100 : 1))}${conf <= 1 ? "%" : ""}` : String(r.confidence)],
    ...(r.cellPx != null ? [["Cell size", `${r.cellPx}px`]] : []),
  ]), ...extra);
}

function renderLookup(found, meta, wmId) {
  const out = $("lookup-out");
  if (!found.length) {
    out.replaceChildren(h("p", { class: "muted" }, "Nothing to look up: no stamp in the metadata and no watermark."));
    return;
  }
  const blocks = found.map((f) => {
    const head = h("h3", {}, `${f.label} `, h("span", { class: "mono muted small" }, Object.values(f.params)[0]));
    if (f.error) return h("div", {}, head, h("p", { class: "error" }, f.error));
    const chips = [];
    if (f.stampValid !== undefined) chips.push(h("span", { class: `chip ${f.stampValid ? "ok" : "bad"}` }, f.stampValid ? "Signature valid" : "Signature invalid"));
    chips.push(h("span", { class: `chip ${f.record ? "ok" : "warn"}` }, f.record ? "Export found" : "No export record"));
    return h("div", {}, head, h("p", { class: "verdict" }, ...chips), f.record ? recordCard(f.record) : null);
  });
  if (meta.exportId && wmId && meta.exportId !== wmId) {
    blocks.unshift(h("p", { class: "error" }, "The metadata and the watermark point to DIFFERENT exports. The metadata may have been copied from another image."));
  }
  out.replaceChildren(...blocks);
}

function renderVerdict(meta, wm, found) {
  const chips = [];
  const wmId = wm?.result?.exportId ?? null;
  const metaId = meta.exportId;
  if (metaId && wmId) chips.push(metaId === wmId ? h("span", { class: "chip ok" }, "Metadata and watermark agree") : h("span", { class: "chip bad" }, "Metadata and watermark disagree"));
  else if (metaId) chips.push(h("span", { class: "chip warn" }, wm?.missing ? "Metadata only (no decoder)" : "Metadata only, no watermark"));
  else if (wmId) chips.push(h("span", { class: "chip ok" }, "Watermark only (metadata stripped)"));
  else chips.push(h("span", { class: "chip" }, "No XPost Studio marks found"));
  const stampCheck = found.find((f) => f.stampValid !== undefined);
  if (stampCheck) chips.push(h("span", { class: `chip ${stampCheck.stampValid ? "ok" : "bad"}` }, stampCheck.stampValid ? "Stamp signed by server" : "Stamp signature invalid"));
  if (found.length && found.every((f) => !f.record && !f.error)) chips.push(h("span", { class: "chip warn" }, "No matching export in the log"));
  if (meta.stamp && !STAMP_RE.test(meta.stamp)) chips.push(h("span", { class: "chip warn" }, "Malformed stamp"));
  $("verdict").replaceChildren(...chips);
}

/* ------------------------------------------------------------- exclusions */

let whoami = null;

async function loadSettings() {
  loadOwnerDevice();
  loadInternalIps();
}

async function loadOwnerDevice() {
  const box = $("owner-error");
  show(box, false);
  const toggle = $("owner-device");
  try {
    const r = await api("/api/admin/owner-device");
    toggle.checked = r.ownerDevice;
    toggle.disabled = false;
  } catch (e) {
    handleError(e, box);
  }
}

$("owner-device").addEventListener("change", async (e) => {
  const toggle = e.target;
  const box = $("owner-error");
  show(box, false);
  toggle.disabled = true;
  try {
    const r = await api("/api/admin/owner-device", {}, { method: toggle.checked ? "POST" : "DELETE" });
    toggle.checked = r.ownerDevice;
  } catch (err) {
    toggle.checked = !toggle.checked;
    handleError(err, box);
  } finally {
    toggle.disabled = false;
  }
});

async function loadInternalIps() {
  const errBox = $("ips-error");
  show(errBox, false);
  try {
    const [who, list] = await Promise.all([api("/api/admin/whoami-ip"), api("/api/admin/internal-ips")]);
    whoami = who;
    renderWhoami();
    renderIps(list.items);
  } catch (e) {
    handleError(e, errBox);
  }
}

function renderWhoami() {
  const w = whoami;
  const p = $("my-ip");
  if (!w?.ip) {
    p.textContent = "Your current IP is not known (no CF-Connecting-IP header: local development?).";
    $("add-my-ip").disabled = true;
    show($("add-my-64"), false);
    return;
  }
  p.replaceChildren(h("span", {}, "Your current IP: ", h("span", { class: "mono" }, w.ip),
    w.internal ? h("span", {}, " · already internal (", h("span", { class: "mono" }, w.internal), ")") : null));
  $("add-my-ip").disabled = false;
  const b64 = $("add-my-64");
  show(b64, !!w.prefix64);
  if (w.prefix64) b64.textContent = `Add my /64 (${w.prefix64})`;
}

function renderIps(items) {
  const list = $("ips-list");
  if (!items.length) { list.replaceChildren(h("li", { class: "empty" }, "No internal IPs yet.")); return; }
  list.replaceChildren(...items.map((x) => h("li", {},
    h("div", { class: "ip-main" },
      h("span", { class: "mono" }, x.ip),
      h("span", { class: "muted small" }, [x.label, x.createdAt ? `added ${dateTime(x.createdAt)}` : null].filter(Boolean).join(" · ")),
    ),
    h("button", { class: "btn ghost small", type: "button", onclick: (e) => removeIp(x.ip, e.currentTarget) }, "Remove"),
  )));
}

async function addIp(ip, label, btn) {
  const msg = $("ips-msg");
  const errBox = $("ips-error");
  show(msg, false);
  show(errBox, false);
  if (btn) btn.disabled = true;
  try {
    const r = await api("/api/admin/internal-ips", {}, { method: "POST", body: { ip, label: label || null } });
    msg.textContent = `${r.created ? "Added" : "Updated"} ${r.item?.ip ?? ip}. ${fmt.format(r.flagged)} existing export${r.flagged === 1 ? "" : "s"} marked as test.`;
    show(msg);
    await loadInternalIps();
    if (r.flagged) reloadData();
    return true;
  } catch (e) {
    handleError(e, errBox);
    return false;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function removeIp(ip, btn) {
  if (!confirm(`Remove ${ip} from the internal IPs? Exports already marked as tests stay marked.`)) return;
  const msg = $("ips-msg");
  const errBox = $("ips-error");
  show(msg, false);
  show(errBox, false);
  btn.disabled = true;
  try {
    await api(`/api/admin/internal-ips/${encodeURIComponent(ip)}`, {}, { method: "DELETE" });
    msg.textContent = `Removed ${ip}.`;
    show(msg);
    await loadInternalIps();
  } catch (e) {
    btn.disabled = false;
    handleError(e, errBox);
  }
}

$("add-my-ip").addEventListener("click", (e) => whoami?.ip && addIp(whoami.ip, $("ip-form").elements.label.value.trim(), e.currentTarget));
$("add-my-64").addEventListener("click", (e) => whoami?.prefix64 && addIp(whoami.prefix64, $("ip-form").elements.label.value.trim(), e.currentTarget));
$("ip-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const ok = await addIp(form.elements.ip.value.trim(), form.elements.label.value.trim(), e.submitter);
  if (ok) form.reset();
});

/* ------------------------------------------------------------------- boot */

if (token) {
  // Validate the stored token quietly; a 401 sends us back to sign-in.
  enterApp();
} else {
  signOut();
}
window.addEventListener("hashchange", () => token && selectTab(location.hash.slice(1)));
