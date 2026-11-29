// Editor settings model. Everything the renderer needs lives in `Settings`;
// a Theme is a partial patch of Settings (see presets/themes.ts).

export type BackdropType = "none" | "solid" | "gradient";
// Future: | "image"  (BackdropSettings.image will hold { src, fit, blur }).

export type PatternType = "none" | "dots" | "grid" | "stripes" | "waves";
export type VignetteType = "none" | "dark" | "light";
export type ShadowStyle = "none" | "spread" | "hug";
export type Intensity = "low" | "medium" | "high";
export type FrameType = "none" | "macos" | "windows" | "safari" | "card" | "stack";
export type ExportFormat = "png" | "jpeg" | "webp";
export type BorderStyle = "solid" | "dashed" | "dotted" | "double";

export interface BackdropSettings {
  type: BackdropType;
  solid: string;
  gradient: string;
  noise: number; // 0..100
  saturation: number; // 0..200 (%)
  opacity: number; // 0..100 (%)
  pattern: { type: PatternType; intensity: number; color: string };
  vignette: { type: VignetteType; spread: number; intensity: number };
}

export interface CardColors {
  background: string;
  foreground: string;
  secondary: string; // muted text, icons
  accent: string; // links, poll bar of winner, etc.
  divider: string;
}

export interface ShowSettings {
  metrics: boolean;
  replies: boolean;
  reposts: boolean;
  likes: boolean;
  bookmarks: boolean;
  views: boolean;
  date: boolean;
  verified: boolean;
  media: boolean;
  quote: boolean;
  parent: boolean;
  xLogo: boolean;
}

export type CanvasMode = "auto" | "ratio" | "custom";

export interface Settings {
  show: ShowSettings;
  fontSize: number; // 14..28
  cardWidth: number; // 400..1000
  font: string; // font id
  colors: CardColors;
  glass: boolean;
  glassBlur: number;
  backdrop: BackdropSettings;
  padding: number;
  canvas: { mode: CanvasMode; ratio: string; customW: number; customH: number };
  border: { radius: number; width: number; style: BorderStyle; color: string };
  shadow: { style: ShadowStyle; intensity: Intensity; x: number; y: number };
  transform: { zoom: number; rotate: number; tiltX: number; tiltY: number };
  frame: FrameType;
  export: { format: ExportFormat; scale: number; quality: number };
  split: { mode: "ratio" | "height"; ratio: string; maxHeight: number };
}

export const RATIOS: { id: string; label: string; w: number; h: number }[] = [
  { id: "1:1", label: "1:1", w: 1, h: 1 },
  { id: "4:5", label: "4:5", w: 4, h: 5 },
  { id: "4:3", label: "4:3", w: 4, h: 3 },
  { id: "3:2", label: "3:2", w: 3, h: 2 },
  { id: "16:9", label: "16:9", w: 16, h: 9 },
  { id: "9:16", label: "9:16", w: 9, h: 16 },
  { id: "3:1", label: "3:1 X header", w: 3, h: 1 },
];

export const EXPORT_SCALES = [1, 1.5, 3, 4.5];

export const DEFAULT_SETTINGS: Settings = {
  show: {
    metrics: true,
    replies: true,
    reposts: true,
    likes: true,
    bookmarks: true,
    views: true,
    date: true,
    verified: true,
    media: true,
    quote: true,
    parent: false,
    xLogo: true,
  },
  fontSize: 20,
  cardWidth: 600,
  font: "inter",
  colors: {
    background: "rgba(255, 255, 255, 1)",
    foreground: "rgba(15, 20, 25, 1)",
    secondary: "rgba(83, 100, 113, 1)",
    accent: "rgba(29, 155, 240, 1)",
    divider: "rgba(207, 217, 222, 1)",
  },
  glass: false,
  glassBlur: 16,
  backdrop: {
    type: "gradient",
    solid: "#1d9bf0",
    gradient: "linear-gradient(150deg, #9ad7ff 0%, #1d9bf0 60%, #1565b8 100%)",
    noise: 0,
    saturation: 100,
    opacity: 100,
    pattern: { type: "none", intensity: 30, color: "#ffffff" },
    vignette: { type: "none", spread: 50, intensity: 40 },
  },
  padding: 46,
  canvas: { mode: "auto", ratio: "1:1", customW: 1080, customH: 1350 },
  border: { radius: 16, width: 0, style: "solid", color: "rgba(0, 0, 0, 0.12)" },
  shadow: { style: "spread", intensity: "medium", x: 0, y: 12 },
  transform: { zoom: 1, rotate: 0, tiltX: 0, tiltY: 0 },
  frame: "none",
  export: { format: "png", scale: 1.5, quality: 0.92 },
  split: { mode: "ratio", ratio: "4:5", maxHeight: 1600 },
};

/** Deep merge for plain objects (used for theme patches and stored settings). */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    const b = out[k];
    if (typeof v === "object" && v !== null && !Array.isArray(v) && typeof b === "object" && b !== null && !Array.isArray(b)) {
      out[k] = deepMerge(b, v);
    } else if (v !== undefined && (b === undefined || typeof b === typeof v)) {
      out[k] = v;
    }
  }
  return out as T;
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };
