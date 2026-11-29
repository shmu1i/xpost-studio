// XPost Studio invisible watermark (format XS1), compiled from compose-app/watermark (Kotlin/JS).
// decodeWatermark(rgba, width, height) -> null | { exportId, confidence, cellPx }
// embedWatermark(rgba, width, height, y0, fullHeight, exportId, cellPx)   (modifies rgba in place)
// cellPxFor(scale), stripAlign(cellPx)
export { decodeWatermark, embedWatermark, cellPxFor, stripAlign } from "./xps-watermark-core.mjs";
