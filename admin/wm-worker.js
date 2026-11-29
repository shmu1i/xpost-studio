// Runs the watermark decoder (Kotlin/JS, ./wm/xps-watermark.mjs) off the main thread.
// Message in:  { rgba: Uint8ClampedArray, width, height }
// Message out: { ok: true, result: null | { exportId, confidence, cellPx }, ms } | { ok: false, error, missing? }
let decoder = null;

self.onmessage = async (e) => {
  const { rgba, width, height } = e.data;
  try {
    if (!decoder) {
      try {
        decoder = await import("./wm/xps-watermark.mjs");
      } catch (err) {
        self.postMessage({ ok: false, missing: true, error: String(err?.message ?? err) });
        return;
      }
    }
    if (typeof decoder.decodeWatermark !== "function") throw new Error("decodeWatermark is not exported by the decoder module");
    const t0 = performance.now();
    const r = await decoder.decodeWatermark(rgba, width, height);
    // Copy fields explicitly: exported Kotlin classes expose them as prototype getters,
    // which structured cloning would drop.
    const result = r == null ? null : { exportId: String(r.exportId), confidence: Number(r.confidence), cellPx: r.cellPx == null ? null : Number(r.cellPx) };
    self.postMessage({ ok: true, result, ms: Math.round(performance.now() - t0) });
  } catch (err) {
    self.postMessage({ ok: false, error: String(err?.message ?? err) });
  }
};
