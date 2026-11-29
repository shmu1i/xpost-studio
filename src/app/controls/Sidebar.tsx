import { useRef, useState } from "react";
import type { Post, VerifiedKind } from "../../shared/types";
import { FONTS } from "../presets/fonts";
import { GRADIENTS, SOLID_SWATCHES } from "../presets/gradients";
import { BUILT_IN_THEMES, type Theme } from "../presets/themes";
import { RATIOS, type DeepPartial, type Settings } from "../state";
import { Button, ColorInput, Row, Section, Segmented, Select, Slider, Toggle } from "./primitives";

export interface SidebarProps {
  s: Settings;
  up: (p: DeepPartial<Settings>) => void;
  post: Post;
  setPost: (fn: (p: Post) => Post) => void;
  hasParent: boolean;
  parentLoading: boolean;
  customThemes: Theme[];
  onApplyTheme: (t: Theme) => void;
  onSaveTheme: (name: string) => void;
  onDeleteTheme: (id: string) => void;
  onBlank: () => void;
  onResetSettings: () => void;
  activeThemeId: string | null;
}

function ThemeSwatch({ t, active, onClick, onDelete }: { t: Theme; active: boolean; onClick: () => void; onDelete?: () => void }) {
  const bd = t.patch.backdrop;
  const bg = bd.type === "solid" ? bd.solid : bd.type === "gradient" ? bd.gradient : "transparent";
  return (
    <div className="group relative">
      <button
        type="button"
        onClick={onClick}
        title={t.name}
        className={`flex w-full flex-col overflow-hidden rounded-lg border text-left transition-shadow ${active ? "border-sky-500 ring-2 ring-sky-500/40" : "border-black/10 hover:shadow dark:border-white/10"}`}
      >
        <div className="flex h-12 items-center justify-center" style={{ background: bg }}>
          <div className="h-6 w-12 rounded" style={{ background: t.patch.colors.background, border: `1px solid ${t.patch.colors.divider}` }}>
            <div className="mx-1.5 mt-1.5 h-1 w-6 rounded" style={{ background: t.patch.colors.foreground, opacity: 0.8 }} />
            <div className="mx-1.5 mt-1 h-1 w-4 rounded" style={{ background: t.patch.colors.accent }} />
          </div>
        </div>
        <div className="truncate px-1.5 py-1 text-[11px] text-neutral-700 dark:text-neutral-300">{t.name}</div>
      </button>
      {onDelete && (
        <button
          type="button"
          aria-label={`Delete ${t.name}`}
          onClick={onDelete}
          className="absolute -right-1.5 -top-1.5 hidden h-5 w-5 items-center justify-center rounded-full bg-neutral-800 text-[11px] text-white group-focus-within:flex group-hover:flex pointer-coarse:flex"
        >
          ×
        </button>
      )}
    </div>
  );
}

function NumberField({ label, value, onChange }: { label: string; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <label className="block text-xs text-neutral-500 dark:text-neutral-400">
      {label}
      <input
        type="number"
        min={0}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? null : Math.max(0, Number(e.target.value)))}
        className="mt-1 w-full rounded-md border border-black/10 bg-white px-2 py-1 text-[13px] text-neutral-900 dark:border-white/10 dark:bg-neutral-800 dark:text-neutral-100"
      />
    </label>
  );
}

const DIM_MIN = 100;
const DIM_MAX = 8000;

/**
 * Canvas dimension field. Keeps the typed text as a draft so values can be typed digit by
 * digit (clamping on every keystroke turned "" into "100" and then "100800"); valid values
 * apply live, and the field is clamped to 100–8000 when it loses focus.
 */
function DimInput({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (n: number) => Math.min(DIM_MAX, Math.max(DIM_MIN, Math.round(n)));
  return (
    <input
      type="number"
      min={DIM_MIN}
      max={DIM_MAX}
      aria-label={label}
      value={draft ?? String(value)}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== "" && Number.isFinite(n) && n >= DIM_MIN && n <= DIM_MAX) onChange(Math.round(n));
      }}
      onBlur={() => {
        if (draft != null) {
          const n = Number(draft);
          onChange(draft === "" || !Number.isFinite(n) ? value : clamp(n));
        }
        setDraft(null);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
      className="w-24 rounded-md border border-black/10 bg-white px-2 py-1 dark:border-white/10 dark:bg-neutral-800"
    />
  );
}

export function Sidebar(p: SidebarProps) {
  const { s, up, post, setPost } = p;
  const fileRef = useRef<HTMLInputElement>(null);
  const [themeName, setThemeName] = useState("");

  const onAvatar = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      setPost((x) => ({ ...x, author: { ...x.author, avatar: url } }));
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="text-neutral-800 dark:text-neutral-100">
      <Section id="post" title="Post content" defaultOpen>
        <p className="text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
          Click the name, handle, text or date on the card to edit them. In the text, <code>**bold**</code> and <code>__italic__</code> are supported.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => fileRef.current?.click()}>Upload avatar</Button>
          <Button onClick={p.onBlank}>Blank post</Button>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => onAvatar(e.target.files?.[0])} />
        </div>
        <Row label="Verified badge">
          <Segmented<VerifiedKind>
            size="sm"
            value={post.author.verified}
            onChange={(v) => setPost((x) => ({ ...x, author: { ...x.author, verified: v } }))}
            options={[
              { value: "none", label: "None" },
              { value: "blue", label: "Blue" },
              { value: "gold", label: "Gold" },
              { value: "grey", label: "Grey" },
            ]}
          />
        </Row>
        <div className="grid grid-cols-3 gap-2">
          <NumberField label="Replies" value={post.metrics.replies} onChange={(v) => setPost((x) => ({ ...x, metrics: { ...x.metrics, replies: v } }))} />
          <NumberField label="Reposts" value={post.metrics.reposts} onChange={(v) => setPost((x) => ({ ...x, metrics: { ...x.metrics, reposts: v } }))} />
          <NumberField label="Likes" value={post.metrics.likes} onChange={(v) => setPost((x) => ({ ...x, metrics: { ...x.metrics, likes: v } }))} />
          <NumberField label="Bookmarks" value={post.metrics.bookmarks} onChange={(v) => setPost((x) => ({ ...x, metrics: { ...x.metrics, bookmarks: v } }))} />
          <NumberField label="Views" value={post.metrics.views} onChange={(v) => setPost((x) => ({ ...x, metrics: { ...x.metrics, views: v } }))} />
        </div>
      </Section>

      <Section id="display" title="Display" defaultOpen>
        <Toggle label="Metrics" checked={s.show.metrics} onChange={(v) => up({ show: { metrics: v } })} />
        {s.show.metrics && (
          <div className="ml-3 grid grid-cols-2 gap-x-4 border-l border-black/10 pl-3 dark:border-white/10">
            <Toggle label="Replies" checked={s.show.replies} onChange={(v) => up({ show: { replies: v } })} />
            <Toggle label="Reposts" checked={s.show.reposts} onChange={(v) => up({ show: { reposts: v } })} />
            <Toggle label="Likes" checked={s.show.likes} onChange={(v) => up({ show: { likes: v } })} />
            <Toggle label="Bookmarks" checked={s.show.bookmarks} onChange={(v) => up({ show: { bookmarks: v } })} />
            <Toggle label="Views" checked={s.show.views} onChange={(v) => up({ show: { views: v } })} />
          </div>
        )}
        <Toggle label="Date" checked={s.show.date} onChange={(v) => up({ show: { date: v } })} />
        <Toggle label="Verified badge" checked={s.show.verified} onChange={(v) => up({ show: { verified: v } })} />
        <Toggle label="Media" checked={s.show.media} onChange={(v) => up({ show: { media: v } })} />
        <Toggle label="Quoted post" checked={s.show.quote} onChange={(v) => up({ show: { quote: v } })} />
        {(p.hasParent || p.parentLoading) && (
          <Toggle label={p.parentLoading ? "Show parent post (loading…)" : "Show parent post"} checked={s.show.parent} onChange={(v) => up({ show: { parent: v } })} />
        )}
        <Toggle label="X logo" checked={s.show.xLogo} onChange={(v) => up({ show: { xLogo: v } })} />
        <Slider label="Font size" min={14} max={28} value={s.fontSize} onChange={(v) => up({ fontSize: v })} format={(v) => `${v}px`} />
        <Row label="Card width" hint={`${s.cardWidth}px`}>
          <Segmented
            size="sm"
            value={s.cardWidth}
            onChange={(v) => up({ cardWidth: v })}
            options={[
              { value: 560, label: "S 560" },
              { value: 600, label: "M 600" },
              { value: 660, label: "L 660" },
            ]}
          />
          <input type="range" aria-label="Custom card width" className="w-full" min={400} max={1000} step={10} value={s.cardWidth} onChange={(e) => up({ cardWidth: Number(e.target.value) })} />
        </Row>
      </Section>

      <Section id="themes" title="Themes" defaultOpen>
        <div className="grid grid-cols-3 gap-2">
          {BUILT_IN_THEMES.map((t) => (
            <ThemeSwatch key={t.id} t={t} active={p.activeThemeId === t.id} onClick={() => p.onApplyTheme(t)} />
          ))}
        </div>
        {p.customThemes.length > 0 && (
          <>
            <div className="pt-1 text-xs text-neutral-500 dark:text-neutral-400">Your themes</div>
            <div className="grid grid-cols-3 gap-2">
              {p.customThemes.map((t) => (
                <ThemeSwatch key={t.id} t={t} active={p.activeThemeId === t.id} onClick={() => p.onApplyTheme(t)} onDelete={() => p.onDeleteTheme(t.id)} />
              ))}
            </div>
          </>
        )}
        <div className="flex gap-2">
          <input
            value={themeName}
            onChange={(e) => setThemeName(e.target.value)}
            placeholder="Theme name"
            className="min-w-0 flex-1 rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-[13px] dark:border-white/10 dark:bg-neutral-800"
          />
          <Button
            onClick={() => {
              p.onSaveTheme(themeName.trim() || `Custom ${p.customThemes.length + 1}`);
              setThemeName("");
            }}
          >
            Save current
          </Button>
        </div>
      </Section>

      <Section id="backdrop" title="Backdrop">
        <Segmented
          value={s.backdrop.type}
          onChange={(v) => up({ backdrop: { type: v } })}
          options={[
            { value: "none", label: "None" },
            { value: "solid", label: "Solid" },
            { value: "gradient", label: "Gradient" },
          ]}
        />
        {s.backdrop.type === "solid" && (
          <>
            <ColorInput label="Color" value={s.backdrop.solid} alpha={false} onChange={(v) => up({ backdrop: { solid: v } })} />
            <div className="grid grid-cols-8 gap-1.5">
              {SOLID_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={c}
                  onClick={() => up({ backdrop: { solid: c } })}
                  className={`h-7 rounded-md border ${s.backdrop.solid === c ? "border-sky-500 ring-2 ring-sky-500/40" : "border-black/10 dark:border-white/10"}`}
                  style={{ background: c }}
                />
              ))}
            </div>
          </>
        )}
        {s.backdrop.type === "gradient" && (
          <div className="grid grid-cols-6 gap-1.5">
            {GRADIENTS.map((g) => (
              <button
                key={g}
                type="button"
                aria-label="Gradient preset"
                onClick={() => up({ backdrop: { gradient: g } })}
                className={`aspect-square rounded-md border ${s.backdrop.gradient === g ? "border-sky-500 ring-2 ring-sky-500/40" : "border-black/10 dark:border-white/10"}`}
                style={{ background: g }}
              />
            ))}
          </div>
        )}
        {s.backdrop.type !== "none" && (
          <>
            <Slider label="Noise" min={0} max={100} value={s.backdrop.noise} onChange={(v) => up({ backdrop: { noise: v } })} />
            <Slider label="Saturation" min={0} max={200} value={s.backdrop.saturation} onChange={(v) => up({ backdrop: { saturation: v } })} format={(v) => `${v}%`} />
            <Slider label="Opacity" min={0} max={100} value={s.backdrop.opacity} onChange={(v) => up({ backdrop: { opacity: v } })} format={(v) => `${v}%`} />
            <Row label="Pattern">
              <Segmented
                size="sm"
                value={s.backdrop.pattern.type}
                onChange={(v) => up({ backdrop: { pattern: { type: v } } })}
                options={[
                  { value: "none", label: "None" },
                  { value: "dots", label: "Dots" },
                  { value: "grid", label: "Grid" },
                  { value: "stripes", label: "Stripes" },
                  { value: "waves", label: "Waves" },
                ]}
              />
            </Row>
            {s.backdrop.pattern.type !== "none" && (
              <>
                <Slider label="Pattern intensity" min={0} max={100} value={s.backdrop.pattern.intensity} onChange={(v) => up({ backdrop: { pattern: { intensity: v } } })} />
                <ColorInput label="Pattern color" alpha={false} value={s.backdrop.pattern.color} onChange={(v) => up({ backdrop: { pattern: { color: v } } })} />
              </>
            )}
            <Row label="Vignette">
              <Segmented
                size="sm"
                value={s.backdrop.vignette.type}
                onChange={(v) => up({ backdrop: { vignette: { type: v } } })}
                options={[
                  { value: "none", label: "None" },
                  { value: "dark", label: "Dark" },
                  { value: "light", label: "Light" },
                ]}
              />
            </Row>
            {s.backdrop.vignette.type !== "none" && (
              <>
                <Slider label="Vignette spread" min={0} max={95} value={s.backdrop.vignette.spread} onChange={(v) => up({ backdrop: { vignette: { spread: v } } })} />
                <Slider label="Vignette intensity" min={0} max={100} value={s.backdrop.vignette.intensity} onChange={(v) => up({ backdrop: { vignette: { intensity: v } } })} />
              </>
            )}
          </>
        )}
      </Section>

      <Section id="layout" title="Canvas & padding">
        <Slider label="Padding" min={0} max={200} value={s.padding} onChange={(v) => up({ padding: v })} format={(v) => `${v}px`} />
        <Segmented
          value={s.canvas.mode}
          onChange={(v) => up({ canvas: { mode: v } })}
          options={[
            { value: "auto", label: "Auto" },
            { value: "ratio", label: "Aspect ratio" },
            { value: "custom", label: "Custom" },
          ]}
        />
        {s.canvas.mode === "ratio" && (
          <div className="grid grid-cols-4 gap-1.5">
            {RATIOS.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => up({ canvas: { ratio: r.id } })}
                className={`rounded-md border px-1 py-1.5 text-[11px] ${s.canvas.ratio === r.id ? "border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300" : "border-black/10 dark:border-white/10"}`}
              >
                {r.label}
              </button>
            ))}
          </div>
        )}
        {s.canvas.mode === "custom" && (
          <div className="flex items-center gap-2 text-[13px]">
            <DimInput label="Canvas width" value={s.canvas.customW} onChange={(v) => up({ canvas: { customW: v } })} />
            ×
            <DimInput label="Canvas height" value={s.canvas.customH} onChange={(v) => up({ canvas: { customH: v } })} />
            px
          </div>
        )}
        {s.canvas.mode !== "auto" && <p className="text-xs text-neutral-500 dark:text-neutral-400">The card is scaled down to fit and never cropped.</p>}
      </Section>

      <Section id="card" title="Card style">
        <Row label="Font">
          <Select value={s.font} onChange={(v) => up({ font: v })} options={FONTS.map((f) => ({ value: f.id, label: f.label }))} />
        </Row>
        <Row label="Border radius" hint={`${s.border.radius}px`}>
          <Segmented
            size="sm"
            value={s.border.radius}
            onChange={(v) => up({ border: { radius: v } })}
            options={[
              { value: 0, label: "Sharp" },
              { value: 16, label: "Smooth" },
              { value: 32, label: "Round" },
            ]}
          />
          <input type="range" aria-label="Border radius" min={0} max={64} value={s.border.radius} onChange={(e) => up({ border: { radius: Number(e.target.value) } })} className="w-full" />
        </Row>
        <Slider label="Border width" min={0} max={12} value={s.border.width} onChange={(v) => up({ border: { width: v } })} format={(v) => `${v}px`} />
        {s.border.width > 0 && (
          <>
            <Segmented
              size="sm"
              value={s.border.style}
              onChange={(v) => up({ border: { style: v } })}
              options={[
                { value: "solid", label: "Solid" },
                { value: "dashed", label: "Dashed" },
                { value: "dotted", label: "Dotted" },
                { value: "double", label: "Double" },
              ]}
            />
            <ColorInput label="Border color" value={s.border.color} onChange={(v) => up({ border: { color: v } })} />
          </>
        )}
        <Row label="Shadow">
          <Segmented
            size="sm"
            value={s.shadow.style}
            onChange={(v) => up({ shadow: { style: v } })}
            options={[
              { value: "none", label: "None" },
              { value: "spread", label: "Spread" },
              { value: "hug", label: "Hug" },
            ]}
          />
        </Row>
        {s.shadow.style !== "none" && (
          <>
            <Segmented
              size="sm"
              value={s.shadow.intensity}
              onChange={(v) => up({ shadow: { intensity: v } })}
              options={[
                { value: "low", label: "Low" },
                { value: "medium", label: "Med" },
                { value: "high", label: "High" },
              ]}
            />
            <Slider label="Light source X" min={-60} max={60} value={s.shadow.x} onChange={(v) => up({ shadow: { x: v } })} format={(v) => `${v}px`} />
            <Slider label="Light source Y" min={-60} max={60} value={s.shadow.y} onChange={(v) => up({ shadow: { y: v } })} format={(v) => `${v}px`} />
          </>
        )}
        <div className="space-y-2.5 pt-1">
          <ColorInput label="Background" value={s.colors.background} onChange={(v) => up({ colors: { background: v } })} />
          <ColorInput label="Foreground" value={s.colors.foreground} onChange={(v) => up({ colors: { foreground: v } })} />
          <ColorInput label="Secondary" value={s.colors.secondary} onChange={(v) => up({ colors: { secondary: v } })} />
          <ColorInput label="Accent (links)" value={s.colors.accent} onChange={(v) => up({ colors: { accent: v } })} />
          <ColorInput label="Dividers" value={s.colors.divider} onChange={(v) => up({ colors: { divider: v } })} />
        </div>
        <Toggle label="Glass (backdrop blur)" checked={s.glass} onChange={(v) => up({ glass: v })} />
        {s.glass && <Slider label="Blur" min={2} max={40} value={s.glassBlur} onChange={(v) => up({ glassBlur: v })} format={(v) => `${v}px`} />}
      </Section>

      <Section id="frame" title="Frame">
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              ["none", "None"],
              ["macos", "macOS"],
              ["windows", "Windows"],
              ["safari", "Safari"],
              ["card", "Card"],
              ["stack", "Stack"],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              type="button"
              onClick={() => up({ frame: v })}
              className={`rounded-md border px-2 py-1.5 text-xs ${s.frame === v ? "border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300" : "border-black/10 dark:border-white/10"}`}
            >
              {l}
            </button>
          ))}
        </div>
      </Section>

      <Section id="transform" title="Transform">
        <Slider label="Zoom" min={0.5} max={2} step={0.05} value={s.transform.zoom} onChange={(v) => up({ transform: { zoom: v } })} format={(v) => `${v.toFixed(2)}×`} />
        <Slider label="Rotation" min={-90} max={90} value={s.transform.rotate} onChange={(v) => up({ transform: { rotate: v } })} format={(v) => `${v}°`} />
        <Slider label="3D tilt X" min={-30} max={30} value={s.transform.tiltX} onChange={(v) => up({ transform: { tiltX: v } })} format={(v) => `${v}°`} />
        <Slider label="3D tilt Y" min={-30} max={30} value={s.transform.tiltY} onChange={(v) => up({ transform: { tiltY: v } })} format={(v) => `${v}°`} />
        <Button variant="ghost" onClick={() => up({ transform: { zoom: 1, rotate: 0, tiltX: 0, tiltY: 0 } })}>
          Reset transform
        </Button>
      </Section>

      <Section id="split" title="Split export">
        <p className="text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
          Slices a tall post into pages. Cuts always fall between lines or blocks. Each page gets the backdrop and padding. Zoom, rotation and tilt are not applied to split pages.
        </p>
        <Segmented
          value={s.split.mode}
          onChange={(v) => up({ split: { mode: v } })}
          options={[
            { value: "ratio", label: "Page ratio" },
            { value: "height", label: "Max height" },
          ]}
        />
        {s.split.mode === "ratio" ? (
          <div className="grid grid-cols-4 gap-1.5">
            {RATIOS.filter((r) => r.id !== "3:1").map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => up({ split: { ratio: r.id } })}
                className={`rounded-md border px-1 py-1.5 text-[11px] ${s.split.ratio === r.id ? "border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300" : "border-black/10 dark:border-white/10"}`}
              >
                {r.label}
              </button>
            ))}
          </div>
        ) : (
          <Slider label="Max page height" min={600} max={6000} step={50} value={s.split.maxHeight} onChange={(v) => up({ split: { maxHeight: v } })} format={(v) => `${v}px`} />
        )}
      </Section>

      <div className="p-4">
        <Button variant="ghost" onClick={p.onResetSettings}>
          Reset all styling
        </Button>
      </div>
    </div>
  );
}
