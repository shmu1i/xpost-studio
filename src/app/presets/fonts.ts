// Fonts loaded from Google Fonts. The CSS is fetched and injected as a same-origin
// <style> element so the DOM-to-image library can read the @font-face rules and
// embed the font files into the exported image.

export interface FontDef {
  id: string;
  label: string;
  family: string;
  /** Google Fonts css2 family spec, e.g. "Inter:wght@400;500;600;700" */
  google: string;
  hebrew?: boolean;
}

export const FONTS: FontDef[] = [
  { id: "inter", label: "Inter", family: "Inter", google: "Inter:ital,wght@0,400;0,500;0,600;0,700;1,400;1,700" },
  { id: "roboto", label: "Roboto", family: "Roboto", google: "Roboto:ital,wght@0,400;0,500;0,700;1,400;1,700", hebrew: false },
  { id: "geist", label: "Geist", family: "Geist", google: "Geist:wght@400;500;600;700" },
  { id: "ubuntu", label: "Ubuntu", family: "Ubuntu", google: "Ubuntu:ital,wght@0,400;0,500;0,700;1,400;1,700" },
  { id: "open-sans", label: "Open Sans", family: "Open Sans", google: "Open Sans:ital,wght@0,400;0,600;0,700;1,400;1,700", hebrew: true },
  { id: "ibm-plex-sans", label: "IBM Plex Sans", family: "IBM Plex Sans", google: "IBM Plex Sans:ital,wght@0,400;0,500;0,600;0,700;1,400" },
  { id: "rubik", label: "Rubik (Hebrew)", family: "Rubik", google: "Rubik:ital,wght@0,400;0,500;0,600;0,700;1,400", hebrew: true },
  { id: "heebo", label: "Heebo (Hebrew)", family: "Heebo", google: "Heebo:wght@400;500;600;700", hebrew: true },
  { id: "lora", label: "Lora (serif)", family: "Lora", google: "Lora:ital,wght@0,400;0,600;0,700;1,400" },
  { id: "merriweather", label: "Merriweather", family: "Merriweather", google: "Merriweather:ital,wght@0,400;0,700;1,400" },
  { id: "jetbrains-mono", label: "JetBrains Mono", family: "JetBrains Mono", google: "JetBrains Mono:ital,wght@0,400;0,600;0,700;1,400" },
];

/** Hebrew/Arabic-capable fallback appended to every stack. */
export const FALLBACK_FAMILY = "Heebo";
const FALLBACK_GOOGLE = "Heebo:wght@400;500;600;700";

export function fontById(id: string): FontDef {
  return FONTS.find((f) => f.id === id) ?? FONTS[0];
}

export function fontStack(id: string): string {
  const f = fontById(id);
  return `"${f.family}", "${FALLBACK_FAMILY}", system-ui, -apple-system, "Segoe UI", "Noto Sans Hebrew", "Arial Hebrew", Arial, sans-serif`;
}

const loaded = new Map<string, Promise<void>>();

async function injectGoogleCss(key: string, spec: string): Promise<void> {
  const href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(spec).replace(/%20/g, "+")}&display=swap`;
  try {
    const res = await fetch(href);
    if (!res.ok) throw new Error(String(res.status));
    const css = await res.text();
    const style = document.createElement("style");
    style.dataset.font = key;
    style.textContent = css;
    document.head.appendChild(style);
  } catch {
    // Fall back to a <link>; preview still works, export may use a fallback font.
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.crossOrigin = "anonymous";
    link.dataset.font = key;
    document.head.appendChild(link);
  }
}

export function ensureFont(id: string): Promise<void> {
  const f = fontById(id);
  if (!loaded.has(f.id)) loaded.set(f.id, injectGoogleCss(f.id, f.google));
  if (!loaded.has("__fallback")) loaded.set("__fallback", injectGoogleCss("__fallback", FALLBACK_GOOGLE));
  return Promise.all([loaded.get(f.id), loaded.get("__fallback")]).then(() => undefined);
}

/** Wait until the faces actually used by the card are ready (call before export). */
export async function waitForFonts(id: string, sampleText: string): Promise<void> {
  await ensureFont(id);
  const f = fontById(id);
  const sample = sampleText.slice(0, 2000) || "Aa";
  try {
    await Promise.all(
      ["400", "500", "600", "700", "italic 400"].flatMap((w) => [
        document.fonts.load(`${w} 20px "${f.family}"`, sample),
        document.fonts.load(`${w} 20px "${FALLBACK_FAMILY}"`, sample),
      ]),
    );
    await document.fonts.ready;
  } catch {
    // ignore
  }
}
