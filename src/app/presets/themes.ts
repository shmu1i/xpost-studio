import type { BackdropSettings, CardColors, DeepPartial, Settings } from "../state";

export interface Theme {
  id: string;
  name: string;
  custom?: boolean;
  patch: ThemePatch;
}

/** The subset of settings a theme controls. */
export interface ThemePatch {
  colors: CardColors;
  backdrop: DeepPartial<BackdropSettings> & Pick<BackdropSettings, "type">;
  border: Settings["border"];
  shadow: Pick<Settings["shadow"], "style" | "intensity">;
  font: string;
  glass?: boolean;
}

/** Card colors from five values; rgba strings keep the color pickers' alpha channel. */
const card = (background: string, foreground: string, secondary: string, accent: string, divider: string): CardColors => ({ background, foreground, secondary, accent, divider });

const g = (gradient: string): ThemePatch["backdrop"] => ({ type: "gradient", gradient, pattern: { type: "none" }, noise: 0, vignette: { type: "none" } });
const solid = (color: string): ThemePatch["backdrop"] => ({ type: "solid", solid: color, pattern: { type: "none" }, noise: 0, vignette: { type: "none" } });
const line = (color: string, radius = 20, width = 1): Settings["border"] => ({ width, style: "solid", color, radius });
const doubleBorder = (color: string, radius = 24): Settings["border"] => ({ width: 4, style: "double", color, radius });
const noBorder = (radius = 16, color = "rgba(0,0,0,0.1)"): Settings["border"] => ({ width: 0, style: "solid", color, radius });
const med = { style: "spread", intensity: "medium" } as const;
const soft = { style: "hug", intensity: "low" } as const;

export const BUILT_IN_THEMES: Theme[] = [
  // X's own palettes (light / dim / lights out).
  {
    id: "x-light",
    name: "X Light",
    patch: {
      colors: card("rgba(255, 255, 255, 1)", "rgba(15, 20, 25, 1)", "rgba(83, 100, 113, 1)", "rgba(29, 155, 240, 1)", "rgba(207, 217, 222, 1)"),
      backdrop: g("linear-gradient(150deg, #9ad7ff 0%, #1d9bf0 60%, #1565b8 100%)"),
      border: noBorder(16),
      shadow: med,
      font: "inter",
    },
  },
  {
    id: "x-dim",
    name: "X Dim",
    patch: {
      colors: card("rgba(21, 32, 43, 1)", "rgba(247, 249, 249, 1)", "rgba(139, 152, 165, 1)", "rgba(29, 155, 240, 1)", "rgba(56, 68, 77, 1)"),
      backdrop: g("linear-gradient(160deg, #2a3f55 0%, #15202b 100%)"),
      border: noBorder(16),
      shadow: med,
      font: "inter",
    },
  },
  {
    id: "x-dark",
    name: "X Dark",
    patch: {
      colors: card("rgba(0, 0, 0, 1)", "rgba(231, 233, 234, 1)", "rgba(113, 118, 123, 1)", "rgba(29, 155, 240, 1)", "rgba(47, 51, 54, 1)"),
      backdrop: g("linear-gradient(160deg, #2f3336 0%, #0b0b0b 100%)"),
      border: line("rgba(47, 51, 54, 1)", 16),
      shadow: med,
      font: "inter",
    },
  },

  // Solid light cards.
  {
    id: "linen",
    name: "Linen",
    patch: {
      colors: card("rgba(251, 247, 241, 1)", "rgba(43, 38, 34, 1)", "rgba(111, 99, 89, 1)", "rgba(170, 76, 36, 1)", "rgba(43, 38, 34, 0.1)"),
      backdrop: g("linear-gradient(155deg, #e8cbb8 0%, #b7c1a8 100%)"),
      border: line("rgba(43, 38, 34, 0.12)", 18),
      shadow: { style: "hug", intensity: "medium" },
      font: "inter",
    },
  },
  {
    id: "fjord",
    name: "Fjord",
    patch: {
      colors: card("rgba(246, 248, 251, 1)", "rgba(24, 33, 43, 1)", "rgba(87, 101, 117, 1)", "rgba(43, 104, 173, 1)", "rgba(24, 33, 43, 0.1)"),
      backdrop: g("linear-gradient(200deg, #9fb7cc 0%, #4d6b88 100%)"),
      border: noBorder(22),
      shadow: med,
      font: "ibm-plex-sans",
    },
  },
  {
    id: "matcha",
    name: "Matcha",
    patch: {
      colors: card("rgba(245, 248, 241, 1)", "rgba(31, 42, 29, 1)", "rgba(88, 104, 82, 1)", "rgba(66, 112, 38, 1)", "rgba(31, 42, 29, 0.1)"),
      backdrop: g("radial-gradient(circle at 30% 20%, #dfe8c4 0%, #a8bf8a 55%, #6f8f5e 100%)"),
      border: doubleBorder("rgba(111, 143, 94, 0.4)", 28),
      shadow: med,
      font: "geist",
    },
  },
  {
    id: "lilac",
    name: "Lilac",
    patch: {
      colors: card("rgba(253, 251, 255, 1)", "rgba(42, 36, 51, 1)", "rgba(107, 97, 120, 1)", "rgba(116, 72, 186, 1)", "rgba(42, 36, 51, 0.1)"),
      backdrop: g("linear-gradient(120deg, #e4d9f5 0%, #f5dbe6 55%, #fbeee0 100%)"),
      border: line("rgba(116, 72, 186, 0.18)", 26),
      shadow: soft,
      font: "rubik",
    },
  },

  // Solid dark cards.
  {
    id: "graphite",
    name: "Graphite",
    patch: {
      colors: card("rgba(28, 29, 32, 1)", "rgba(236, 236, 236, 1)", "rgba(156, 158, 165, 1)", "rgba(227, 166, 74, 1)", "rgba(255, 255, 255, 0.1)"),
      backdrop: { ...g("linear-gradient(165deg, #4a4c52 0%, #26272b 100%)"), pattern: { type: "grid", intensity: 10, color: "#ffffff" } },
      border: line("rgba(255, 255, 255, 0.08)", 18),
      shadow: med,
      font: "inter",
    },
  },
  {
    id: "evergreen",
    name: "Evergreen",
    patch: {
      colors: card("rgba(19, 32, 27, 1)", "rgba(230, 239, 233, 1)", "rgba(143, 167, 154, 1)", "rgba(217, 180, 106, 1)", "rgba(230, 239, 233, 0.12)"),
      backdrop: g("linear-gradient(150deg, #5d7a4a 0%, #1f3a2c 60%, #0e1f18 100%)"),
      border: line("rgba(217, 180, 106, 0.22)", 22),
      shadow: med,
      font: "geist",
    },
  },
  {
    id: "plum",
    name: "Plum",
    patch: {
      colors: card("rgba(36, 23, 38, 1)", "rgba(243, 233, 241, 1)", "rgba(179, 155, 176, 1)", "rgba(240, 143, 179, 1)", "rgba(243, 233, 241, 0.12)"),
      backdrop: g("linear-gradient(135deg, #6b3a63 0%, #2e1630 100%)"),
      border: doubleBorder("rgba(240, 143, 179, 0.25)", 26),
      shadow: med,
      font: "inter",
    },
  },
  {
    id: "harbor",
    name: "Harbor",
    patch: {
      colors: card("rgba(20, 33, 58, 1)", "rgba(238, 242, 248, 1)", "rgba(150, 164, 189, 1)", "rgba(255, 154, 118, 1)", "rgba(238, 242, 248, 0.12)"),
      backdrop: g("linear-gradient(210deg, #2f6f8f 0%, #1b3354 55%, #101a2e 100%)"),
      border: noBorder(20),
      shadow: { style: "spread", intensity: "high" },
      font: "open-sans",
    },
  },

  // Frosted glass over vivid backdrops.
  {
    id: "prism",
    name: "Prism",
    patch: {
      colors: card("rgba(255, 255, 255, 0.72)", "rgba(26, 22, 38, 1)", "rgba(76, 69, 96, 1)", "rgba(98, 44, 184, 1)", "rgba(26, 22, 38, 0.12)"),
      backdrop: g("linear-gradient(125deg, #ff7a59 0%, #c04ee0 50%, #3fa7ff 100%)"),
      border: line("rgba(255, 255, 255, 0.6)", 28),
      shadow: med,
      font: "geist",
      glass: true,
    },
  },
  {
    id: "citrus",
    name: "Citrus",
    patch: {
      colors: card("rgba(255, 255, 248, 0.74)", "rgba(28, 38, 22, 1)", "rgba(70, 84, 58, 1)", "rgba(35, 112, 52, 1)", "rgba(28, 38, 22, 0.12)"),
      backdrop: g("linear-gradient(135deg, #fbe36a 0%, #a8dc6b 50%, #2fb59a 100%)"),
      border: line("rgba(255, 255, 255, 0.65)", 24),
      shadow: med,
      font: "rubik",
      glass: true,
    },
  },
  {
    id: "aurora",
    name: "Aurora",
    patch: {
      colors: card("rgba(8, 14, 26, 0.68)", "rgba(234, 250, 246, 1)", "rgba(178, 204, 211, 1)", "rgba(126, 240, 207, 1)", "rgba(234, 250, 246, 0.14)"),
      backdrop: { ...g("radial-gradient(ellipse at 20% 10%, #5ee7c0 0%, #2a8fa8 35%, #2b2a6e 75%, #120f2e 100%)"), noise: 15 },
      border: line("rgba(255, 255, 255, 0.16)", 28),
      shadow: med,
      font: "geist",
      glass: true,
    },
  },
  {
    id: "afterglow",
    name: "Afterglow",
    patch: {
      colors: card("rgba(22, 10, 26, 0.64)", "rgba(251, 243, 238, 1)", "rgba(222, 200, 208, 1)", "rgba(255, 194, 122, 1)", "rgba(251, 243, 238, 0.14)"),
      backdrop: g("radial-gradient(circle at 80% 20%, #ffb25b 0%, #f0566b 40%, #5a2a8a 100%)"),
      border: line("rgba(255, 255, 255, 0.18)", 26),
      shadow: med,
      font: "inter",
      glass: true,
    },
  },

  // Serif and monospace.
  {
    id: "inkwell",
    name: "Inkwell",
    patch: {
      colors: card("rgba(27, 30, 43, 1)", "rgba(239, 232, 218, 1)", "rgba(168, 162, 148, 1)", "rgba(214, 178, 94, 1)", "rgba(239, 232, 218, 0.12)"),
      backdrop: { ...g("linear-gradient(170deg, #3b4262 0%, #1d2134 100%)"), noise: 20 },
      border: line("rgba(214, 178, 94, 0.3)", 10),
      shadow: med,
      font: "merriweather",
    },
  },
  {
    id: "ledger",
    name: "Ledger",
    patch: {
      colors: card("rgba(252, 252, 250, 1)", "rgba(20, 20, 20, 1)", "rgba(98, 98, 94, 1)", "rgba(184, 52, 30, 1)", "rgba(20, 20, 20, 0.14)"),
      backdrop: { ...solid("#e9e8e3"), pattern: { type: "grid", intensity: 14, color: "#9a9a92" } },
      border: line("rgba(20, 20, 20, 0.85)", 4),
      shadow: soft,
      font: "jetbrains-mono",
    },
  },
  {
    id: "console",
    name: "Console",
    patch: {
      colors: card("rgba(16, 20, 18, 1)", "rgba(216, 230, 220, 1)", "rgba(132, 149, 138, 1)", "rgba(155, 227, 139, 1)", "rgba(216, 230, 220, 0.12)"),
      backdrop: { ...g("linear-gradient(180deg, #232a26 0%, #121614 100%)"), pattern: { type: "dots", intensity: 12, color: "#9be38b" } },
      border: line("rgba(155, 227, 139, 0.25)", 8),
      shadow: med,
      font: "jetbrains-mono",
    },
  },

  {
    id: "paper",
    name: "Paper",
    patch: {
      colors: card("rgba(255, 252, 245, 1)", "rgba(41, 37, 36, 1)", "rgba(120, 113, 108, 1)", "rgba(146, 64, 14, 1)", "rgba(15, 20, 25, 0.1)"),
      backdrop: { ...solid("#e7e0d3"), noise: 35 },
      border: line("rgba(120, 113, 108, 0.25)", 8),
      shadow: { style: "hug", intensity: "medium" },
      font: "lora",
    },
  },
  {
    id: "deep-sea",
    name: "Deep Sea",
    patch: {
      colors: card("rgba(8, 8, 21, 0.55)", "rgba(240, 240, 240, 1)", "rgba(150, 155, 160, 1)", "rgba(132, 159, 220, 1)", "rgba(255, 255, 255, 0.12)"),
      backdrop: { ...g("linear-gradient(145deg, #1a1f4e 0%, #141430 73%, #0c0c27 100%)"), pattern: { type: "dots", intensity: 18, color: "#8ea2ff" } },
      border: doubleBorder("rgba(82, 89, 129, 0.38)", 24),
      shadow: med,
      font: "geist",
      glass: true,
    },
  },
];

export function applyTheme(settings: Settings, theme: Theme): Settings {
  const p = theme.patch;
  return {
    ...settings,
    colors: { ...p.colors },
    backdrop: {
      ...settings.backdrop,
      ...p.backdrop,
      pattern: { ...settings.backdrop.pattern, ...(p.backdrop.pattern ?? {}) },
      vignette: { ...settings.backdrop.vignette, ...(p.backdrop.vignette ?? {}) },
      saturation: p.backdrop.saturation ?? 100,
      opacity: p.backdrop.opacity ?? 100,
    } as BackdropSettings,
    border: { ...p.border },
    shadow: { ...settings.shadow, ...p.shadow },
    font: p.font,
    glass: p.glass ?? false,
  };
}

export function themeFromSettings(s: Settings, name: string): Theme {
  return {
    id: `custom-${Date.now().toString(36)}`,
    name,
    custom: true,
    patch: {
      colors: { ...s.colors },
      backdrop: JSON.parse(JSON.stringify(s.backdrop)) as BackdropSettings,
      border: { ...s.border },
      shadow: { style: s.shadow.style, intensity: s.shadow.intensity },
      font: s.font,
      glass: s.glass,
    },
  };
}
