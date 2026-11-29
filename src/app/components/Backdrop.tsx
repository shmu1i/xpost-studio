import type { CSSProperties } from "react";
import type { BackdropSettings } from "../state";

/**
 * Grain tile as a PNG data URL, generated once. An SVG feTurbulence image does not survive
 * DOM-to-image export (it renders as a flat tint there), a plain bitmap renders identically
 * in the preview and in every export.
 */
let noiseUrl: string | null = null;
function getNoiseUrl(): string {
  if (noiseUrl) return noiseUrl;
  const size = 220;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  const img = ctx.createImageData(size, size);
  // Deterministic PRNG so every export of the same settings is byte-identical.
  let seed = 0x2f6b3a1d;
  const rnd = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.round((rnd() * 0.5 + rnd() * 0.5) * 255);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  noiseUrl = c.toDataURL("image/png");
  return noiseUrl;
}

function wavesSvg(color: string): string {
  return (
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns='http://www.w3.org/2000/svg' width='120' height='40' viewBox='0 0 120 40'><path d='M0 20 Q 15 5 30 20 T 60 20 T 90 20 T 120 20' fill='none' stroke='${color}' stroke-width='2'/></svg>`,
    )
  );
}

function patternStyle(p: BackdropSettings["pattern"]): CSSProperties | null {
  const c = p.color;
  switch (p.type) {
    case "dots":
      return { backgroundImage: `radial-gradient(${c} 1.3px, transparent 1.8px)`, backgroundSize: "18px 18px" };
    case "grid":
      return {
        backgroundImage: `linear-gradient(${c} 1px, transparent 1px), linear-gradient(90deg, ${c} 1px, transparent 1px)`,
        backgroundSize: "28px 28px",
      };
    case "stripes":
      return { backgroundImage: `repeating-linear-gradient(45deg, ${c} 0px, ${c} 2px, transparent 2px, transparent 14px)` };
    case "waves":
      return { backgroundImage: `url("${wavesSvg(c)}")`, backgroundSize: "120px 40px" };
    default:
      return null;
  }
}

/**
 * Backdrop layers: base fill (solid / gradient; image later), pattern, noise, vignette.
 * Rendered absolutely behind the card. All layers are plain CSS so they export as-is.
 */
export function Backdrop({ b }: { b: BackdropSettings }) {
  if (b.type === "none") return null;
  const layer: CSSProperties = { position: "absolute", inset: 0, pointerEvents: "none" };
  const base: CSSProperties = {
    ...layer,
    opacity: b.opacity / 100,
    filter: b.saturation !== 100 ? `saturate(${b.saturation}%)` : undefined,
    background: b.type === "solid" ? b.solid : b.gradient,
  };
  const pattern = patternStyle(b.pattern);
  return (
    <>
      <div style={base} />
      {pattern && <div style={{ ...layer, ...pattern, opacity: b.pattern.intensity / 100 }} />}
      {b.noise > 0 && <div style={{ ...layer, backgroundImage: `url("${getNoiseUrl()}")`, backgroundSize: "220px 220px", opacity: (b.noise / 100) * 0.55, mixBlendMode: "overlay" }} />}
      {b.vignette.type !== "none" && (
        <div
          style={{
            ...layer,
            background: `radial-gradient(ellipse at center, transparent ${Math.max(0, Math.min(95, b.vignette.spread))}%, ${
              b.vignette.type === "dark" ? `rgba(0,0,0,${b.vignette.intensity / 100})` : `rgba(255,255,255,${b.vignette.intensity / 100})`
            } 100%)`,
          }}
        />
      )}
    </>
  );
}
