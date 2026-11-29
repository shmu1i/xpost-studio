import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Post, TweetError, TweetResponse } from "../shared/types";
import { Stage, type StageLayout } from "./components/Stage";
import type { EditHandlers } from "./components/PostCard";
import { Button, Segmented } from "./controls/primitives";
import { Sidebar } from "./controls/Sidebar";
import { editableToSegments } from "./lib/editable";
import { baseFilename, copyPngToClipboard, downloadBlob, planScale, renderNode } from "./lib/export";
import { parsePostInput } from "./lib/input";
import { readJson, writeJson } from "./lib/storage";
import { exportSplit, waitForImages, zipPages } from "./lib/split";
import { ensureFont, waitForFonts } from "./presets/fonts";
import { applyTheme, themeFromSettings, type Theme } from "./presets/themes";
import { DEFAULT_SETTINGS, deepMerge, EXPORT_SCALES, RATIOS, type DeepPartial, type ExportFormat, type Settings } from "./state";

const SETTINGS_KEY = "xps:settings:v1";
const THEMES_KEY = "xps:themes:v1";

function blankPost(): Post {
  return {
    id: "",
    url: "",
    author: { name: "Your Name", handle: "yourhandle", avatar: null, verified: "blue" },
    createdAt: Date.now(),
    text: "",
    segments: [],
    lang: null,
    isLong: false,
    metrics: { replies: 12, reposts: 34, quotes: 0, likes: 567, bookmarks: 8, views: 12345 },
    media: [],
    quote: null,
    poll: null,
    card: null,
    replyingTo: null,
    communityNote: null,
  };
}

function welcomePost(): Post {
  const p = blankPost();
  const text =
    "Paste an X post link above to turn it into an image.\n\nLong posts are always shown in full: the card grows with the text, and very tall posts can be split into several images.\n\nClick any text on this card to edit it.";
  const seg = editableToSegments(text);
  return { ...p, author: { name: "XPost Studio", handle: "xpoststudio", avatar: null, verified: "blue" }, text: seg.text, segments: seg.segments };
}

type Banner = { tone: "error" | "warn" | "info"; text: string };

function useDarkUi(): [boolean, (v: boolean) => void] {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const set = (v: boolean) => {
    setDark(v);
    document.documentElement.classList.toggle("dark", v);
    try {
      localStorage.setItem("xps:ui-theme", v ? "dark" : "light");
    } catch {
      // ignore
    }
  };
  return [dark, set];
}

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => deepMerge(DEFAULT_SETTINGS, readJson(SETTINGS_KEY, {})));
  const [customThemes, setCustomThemes] = useState<Theme[]>(() => {
    const t = readJson<Theme[]>(THEMES_KEY, []);
    return Array.isArray(t) ? t.filter((x) => x && x.patch && x.name) : [];
  });
  const [activeThemeId, setActiveThemeId] = useState<string | null>(() => readJson<string | null>("xps:active-theme", "x-light"));
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resp, setResp] = useState<TweetResponse | null>(null);
  const [post, setPostState] = useState<Post>(welcomePost);
  const [parent, setParent] = useState<Post | null>(null);
  const [parentLoading, setParentLoading] = useState(false);
  const [layout, setLayout] = useState<StageLayout>({ canvasW: 0, canvasH: 0, cardW: 0, cardH: 0, fit: 1 });
  const [previewMode, setPreviewMode] = useState<"width" | "fit" | "actual">("width");
  const [busy, setBusy] = useState<string | null>(null);
  // While exporting, the stage renders without inline-edit affordances (empty-text
  // placeholders, contentEditable) and its layout is re-measured before capture.
  const [exporting, setExporting] = useState(false);
  const layoutRef = useRef(layout);
  const [toast, setToast] = useState<Banner | null>(null);
  const [dark, setDark] = useDarkUi();
  const [mobileTab, setMobileTab] = useState<"preview" | "style">("preview");
  const stageRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 800, h: 600 });

  // persist settings (debounced, plus a final flush when the page is hidden/unloaded)
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  useEffect(() => {
    const t = setTimeout(() => writeJson(SETTINGS_KEY, settings), 300);
    return () => clearTimeout(t);
  }, [settings]);
  useEffect(() => {
    const flush = () => writeJson(SETTINGS_KEY, settingsRef.current);
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  useEffect(() => {
    void ensureFont(settings.font);
  }, [settings.font]);

  // Keep the theme highlight in sync across reloads (it is cleared when a themed setting is edited).
  useEffect(() => {
    writeJson("xps:active-theme", activeThemeId);
  }, [activeThemeId]);

  const up = useCallback((p: DeepPartial<Settings>) => {
    setSettings((s) => deepMerge(s, p));
    // Any manual style change detaches from the active theme highlight only for theme-owned keys.
    if ("colors" in p || "backdrop" in p || "border" in p || "font" in p || "glass" in p) setActiveThemeId(null);
  }, []);

  const setPost = useCallback((fn: (p: Post) => Post) => setPostState((p) => fn(p)), []);

  const load = useCallback(async (id: string, opts: { pushUrl?: boolean } = {}) => {
    setLoading(true);
    setError(null);
    setParent(null);
    try {
      let res: Response;
      try {
        res = await fetch(`/api/tweet/${id}`);
      } catch {
        throw new Error("Could not reach the server. Check your connection and try again.");
      }
      let data: TweetResponse | TweetError;
      try {
        data = (await res.json()) as TweetResponse | TweetError;
      } catch {
        throw new Error(`The server returned an unexpected response (HTTP ${res.status}). Try again in a moment.`);
      }
      if (!data.ok) throw new Error(data.error);
      setResp(data);
      setPostState(data.post);
      if (opts.pushUrl !== false) {
        const url = new URL(window.location.href);
        url.searchParams.set("id", id);
        window.history.replaceState(null, "", url.toString());
      }
      const parentId = data.post.replyingTo?.statusId;
      if (parentId) {
        setParentLoading(true);
        fetch(`/api/tweet/${parentId}`)
          .then((r) => r.json() as Promise<TweetResponse | TweetError>)
          .then((p) => setParent(p.ok ? p.post : null))
          .catch(() => setParent(null))
          .finally(() => setParentLoading(false));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // ?id= deep link
  useEffect(() => {
    const id = new URL(window.location.href).searchParams.get("id");
    const parsed = id ? parsePostInput(id) : null;
    if (parsed) {
      setInput(parsed);
      void load(parsed, { pushUrl: false });
    }
  }, [load]);

  const submit = () => {
    const id = parsePostInput(input);
    if (!id) {
      setError("That doesn't look like an X post link or id. Expected e.g. https://x.com/user/status/123…");
      return;
    }
    void load(id);
  };

  // preview sizing
  useLayoutEffect(() => {
    const el = previewRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAvail({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setAvail({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const pad = 24;
  const ps = useMemo(() => {
    if (!layout.canvasW || !layout.canvasH) return 1;
    const sw = (avail.w - pad * 2) / layout.canvasW;
    const sh = (avail.h - pad * 2) / layout.canvasH;
    if (previewMode === "actual") return 1;
    if (previewMode === "fit") return Math.max(0.02, Math.min(1, sw, sh));
    return Math.max(0.05, Math.min(1, sw));
  }, [avail, layout.canvasW, layout.canvasH, previewMode]);

  const edit: EditHandlers = useMemo(
    () => ({
      onName: (v) => setPostState((p) => ({ ...p, author: { ...p.author, name: v } })),
      onHandle: (v) => setPostState((p) => ({ ...p, author: { ...p.author, handle: v.replace(/^@/, "") } })),
      onText: (v) =>
        setPostState((p) => {
          const { segments, text } = editableToSegments(v);
          return { ...p, segments, text };
        }),
      onDate: (ms) => setPostState((p) => ({ ...p, createdAt: ms })),
    }),
    [],
  );

  const plan = layout.canvasW ? planScale(layout.canvasW, layout.canvasH, settings.export.scale) : null;
  const filename = baseFilename(post.author.handle, post.id);

  const prepare = async () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    setExporting(true);
    // let React commit and the ResizeObserver report the edit-free layout
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
    const node = stageRef.current;
    if (!node) throw new Error("Nothing to export");
    await waitForFonts(settings.font, post.text + (post.quote?.text ?? "") + post.author.name);
    await waitForImages(node);
    return node;
  };

  const renderCurrent = async (format: ExportFormat) => {
    try {
      const node = await prepare();
      const l = layoutRef.current;
      const p = planScale(l.canvasW, l.canvasH, settings.export.scale);
      const blob = await renderNode(node, {
        width: l.canvasW,
        height: l.canvasH,
      scale: p.scale,
      format,
      quality: settings.export.quality,
        backgroundColor: format === "jpeg" && settings.backdrop.type === "none" ? "#ffffff" : null,
      });
      return { blob, p };
    } finally {
      setExporting(false);
    }
  };

  const scaleNote = (p: ReturnType<typeof planScale>) =>
    p.reduced
      ? ` Scale lowered from ${p.requested}× to ${p.scale}× to stay within ${p.limits.label}'s canvas limit (${p.limits.maxSide.toLocaleString()} px per side, ${(p.limits.maxArea / 1e6).toFixed(0)} MP). For full resolution use Split export.`
      : "";

  const onDownload = async () => {
    setBusy("Rendering…");
    setToast(null);
    try {
      const fmt = settings.export.format;
      const { blob, p } = await renderCurrent(fmt);
      downloadBlob(blob, `${filename}.${fmt === "jpeg" ? "jpg" : fmt}`);
      setToast({ tone: p.reduced ? "warn" : "info", text: `Exported ${p.width} × ${p.height} px at ${p.scale}×.${scaleNote(p)}` });
    } catch (e) {
      setToast({ tone: "error", text: `Export failed: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(null);
    }
  };

  const onCopy = () => {
    setBusy("Copying…");
    setToast(null);
    let info: ReturnType<typeof planScale> | null = null;
    copyPngToClipboard(async () => {
      const { blob, p } = await renderCurrent("png");
      info = p;
      return blob;
    })
      .then(() => {
        const p = info;
        setToast({ tone: p?.reduced ? "warn" : "info", text: p ? `Copied ${p.width} × ${p.height} px PNG to the clipboard.${scaleNote(p)}` : "Copied PNG to the clipboard." });
      })
      .catch((e: unknown) => setToast({ tone: "error", text: `Copy failed: ${e instanceof Error ? e.message : String(e)}` }))
      .finally(() => setBusy(null));
  };

  const onSplit = async () => {
    setBusy("Preparing split…");
    setToast(null);
    try {
      (document.activeElement as HTMLElement | null)?.blur?.();
      await waitForFonts(settings.font, post.text + (post.quote?.text ?? "") + post.author.name);
      const result = await exportSplit({ post, parent: settings.show.parent ? parent : null, settings, baseName: filename, onProgress: setBusy });
      if (result.pages.length === 1) {
        downloadBlob(result.pages[0].blob, result.pages[0].name);
      } else {
        setBusy("Zipping…");
        downloadBlob(await zipPages(result.pages), `${filename}-pages.zip`);
      }
      const p0 = result.pages[0];
      setToast({
        tone: result.forced || result.plan.reduced ? "warn" : "info",
        text:
          `Exported ${result.pages.length} page${result.pages.length > 1 ? "s" : ""} (${p0.width} × ${p0.height} px each, at ${result.plan.scale}×).` +
          (result.forced ? " One block was taller than a page and had to be cut." : "") +
          scaleNote(result.plan),
      });
    } catch (e) {
      setToast({ tone: "error", text: `Split export failed: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(null);
    }
  };

  const banners: Banner[] = [];
  if (error) banners.push({ tone: "error", text: error });
  if (resp?.truncated) banners.push({ tone: "error", text: "The full text of this post could not be loaded. What you see is TRUNCATED. You can paste the rest of the text by clicking the post text." });
  else if (resp?.possiblyTruncated) banners.push({ tone: "warn", text: "This post may be incomplete: the full-text source was unavailable. Compare with the original on X and fix it by clicking the post text." });
  if (resp && resp.warnings.length && (resp.truncated || resp.possiblyTruncated || resp.source !== "fxtwitter")) {
    for (const w of resp.warnings) banners.push({ tone: "info", text: w });
  }
  if (layout.fit < 0.999) {
    const what = settings.canvas.mode === "custom" ? `${settings.canvas.customW}×${settings.canvas.customH}` : RATIOS.find((r) => r.id === settings.canvas.ratio)?.label ?? settings.canvas.ratio;
    banners.push({ tone: "warn", text: `The post is too large for the ${what} canvas, so the card was scaled to ${Math.round(layout.fit * 100)}% to fit (nothing is cut). Use Auto or Split export for full size.` });
  }

  const toneCls = (t: Banner["tone"]) =>
    t === "error"
      ? "border-red-300 bg-red-50 text-red-800 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200"
      : t === "warn"
        ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100"
        : "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-100";

  const sidebar = (
    <Sidebar
      s={settings}
      up={up}
      post={post}
      setPost={setPost}
      hasParent={!!parent}
      parentLoading={parentLoading}
      customThemes={customThemes}
      activeThemeId={activeThemeId}
      onApplyTheme={(t) => {
        setSettings((s) => applyTheme(s, t));
        setActiveThemeId(t.id);
      }}
      onSaveTheme={(name) => {
        const t = themeFromSettings(settings, name);
        const next = [...customThemes, t];
        setCustomThemes(next);
        setActiveThemeId(t.id);
        if (!writeJson(THEMES_KEY, next)) setToast({ tone: "warn", text: "Could not save the theme (browser storage is unavailable). It will last until you reload." });
      }}
      onDeleteTheme={(id) => {
        const next = customThemes.filter((t) => t.id !== id);
        setCustomThemes(next);
        writeJson(THEMES_KEY, next);
      }}
      onBlank={() => {
        setResp(null);
        setParent(null);
        setError(null);
        setPostState(blankPost());
        const url = new URL(window.location.href);
        url.searchParams.delete("id");
        window.history.replaceState(null, "", url.toString());
      }}
      onResetSettings={() => {
        setSettings(DEFAULT_SETTINGS);
        setActiveThemeId("x-light");
      }}
    />
  );

  return (
    <div className="flex h-full flex-col">
      {/* Top bar */}
      <header className="flex flex-wrap items-center gap-2 border-b border-black/5 bg-white px-3 py-2 dark:border-white/10 dark:bg-neutral-900 md:flex-nowrap md:px-4">
        <div className="flex items-center gap-2 pr-2">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-7 w-7" />
          <span className="whitespace-nowrap text-[15px] font-bold tracking-tight">XPost Studio</span>
        </div>
        <form
          className="order-3 flex w-full min-w-0 gap-2 md:order-none md:flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Paste an X post link or id, e.g. https://x.com/user/status/123…"
            className="min-w-0 flex-1 rounded-lg border border-black/10 bg-neutral-50 px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-white/10 dark:bg-neutral-800"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <button type="submit" disabled={loading} className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-600 disabled:opacity-60">
            {loading ? "Loading…" : "Load"}
          </button>
        </form>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" title="Toggle dark mode" onClick={() => setDark(!dark)}>
            {dark ? "Light" : "Dark"}
          </Button>
        </div>
      </header>

      {/* Mobile tabs */}
      <div className="flex border-b border-black/5 bg-white text-sm dark:border-white/10 dark:bg-neutral-900 md:hidden">
        {(["preview", "style"] as const).map((t) => (
          <button key={t} type="button" onClick={() => setMobileTab(t)} className={`flex-1 py-2 font-medium ${mobileTab === t ? "border-b-2 border-sky-500 text-sky-600 dark:text-sky-400" : "text-neutral-500"}`}>
            {t === "preview" ? "Preview & export" : "Style"}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className={`scroll-thin w-full shrink-0 overflow-y-auto border-r border-black/5 bg-white dark:border-white/10 dark:bg-neutral-900 md:block md:w-[340px] ${mobileTab === "style" ? "block" : "hidden"}`}>
          {sidebar}
        </aside>

        <main className={`min-w-0 flex-1 flex-col ${mobileTab === "preview" ? "flex" : "hidden md:flex"}`}>
          {/* Export toolbar */}
          <div className="flex flex-wrap items-center gap-2 border-b border-black/5 bg-white/70 px-3 py-2 backdrop-blur dark:border-white/10 dark:bg-neutral-900/70">
            <div className="w-[170px]">
              <Segmented<ExportFormat>
                size="sm"
                value={settings.export.format}
                onChange={(v) => up({ export: { format: v } })}
                options={[
                  { value: "png", label: "PNG" },
                  { value: "jpeg", label: "JPEG" },
                  { value: "webp", label: "WebP" },
                ]}
              />
            </div>
            <div className="w-[190px]">
              <Segmented<number> size="sm" value={settings.export.scale} onChange={(v) => up({ export: { scale: v } })} options={EXPORT_SCALES.map((x) => ({ value: x, label: `${x}×` }))} />
            </div>
            <Button variant="primary" onClick={onDownload} disabled={!!busy}>
              Download
            </Button>
            <Button onClick={onCopy} disabled={!!busy}>
              Copy PNG
            </Button>
            <Button onClick={onSplit} disabled={!!busy} title="Slice a tall post into several images (zip)">
              Split into images
            </Button>
            <div className="ml-auto flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
              {plan && (
                <span className={`tabular-nums ${plan.reduced ? "text-amber-600 dark:text-amber-400" : ""}`} data-testid="export-size">
                  {plan.width} × {plan.height}px{plan.reduced ? ` (scale ${plan.scale}×, limit)` : ""}
                </span>
              )}
              <div className="w-[150px]">
                <Segmented
                  size="sm"
                  value={previewMode}
                  onChange={setPreviewMode}
                  options={[
                    { value: "width", label: "Width" },
                    { value: "fit", label: "Fit" },
                    { value: "actual", label: "100%" },
                  ]}
                />
              </div>
            </div>
          </div>

          {(banners.length > 0 || toast || busy) && (
            <div className="space-y-1.5 px-3 pt-2">
              {busy && <div className={`rounded-lg border px-3 py-1.5 text-[13px] ${toneCls("info")}`}>{busy}</div>}
              {toast && (
                <div className={`flex items-start justify-between gap-2 rounded-lg border px-3 py-1.5 text-[13px] ${toneCls(toast.tone)}`} data-testid="toast">
                  <span>{toast.text}</span>
                  <button type="button" aria-label="Dismiss" onClick={() => setToast(null)}>
                    ×
                  </button>
                </div>
              )}
              {banners.map((b, i) => (
                <div key={i} className={`rounded-lg border px-3 py-1.5 text-[13px] ${toneCls(b.tone)}`} data-testid={`banner-${b.tone}`}>
                  {b.text}
                </div>
              ))}
            </div>
          )}

          <div ref={previewRef} className="scroll-thin relative min-h-0 flex-1 overflow-auto">
            <div className="flex min-h-full items-start justify-center" style={{ padding: pad }}>
              <div
                className={settings.backdrop.type === "none" || settings.backdrop.opacity < 100 ? "checkerboard" : ""}
                style={{ width: layout.canvasW * ps, height: layout.canvasH * ps, position: "relative", flexShrink: 0, boxShadow: "0 1px 3px rgba(0,0,0,0.12)" }}
              >
                <div style={{ position: "absolute", left: 0, top: 0, transform: `scale(${ps})`, transformOrigin: "0 0" }}>
                  <Stage
                    ref={stageRef}
                    post={post}
                    parent={settings.show.parent ? parent : null}
                    settings={settings}
                    edit={exporting ? null : edit}
                    onLayout={(l) => {
                      layoutRef.current = l;
                      setLayout(l);
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-black/5 px-3 py-1.5 text-[11px] text-neutral-500 dark:border-white/10 dark:text-neutral-400">
            <span data-testid="post-meta">
              {resp ? `Source: ${resp.source}` : "Manual post"} · {[...post.text].length.toLocaleString()} chars
              {post.isLong ? " · long post" : ""}
            </span>
            <span>Preview {Math.round(ps * 100)}% · export is always full size</span>
          </div>
        </main>
      </div>
    </div>
  );
}
