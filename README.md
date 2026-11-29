# XPost Studio

Turn any X (Twitter) post into a beautiful, shareable image — **with the full text, always.**

Paste a link, get a polished screenshot. Long posts (X Premium "note tweets", up to 25,000
characters), X Articles, threads, nested quotes and reply chains are rendered completely —
nothing is cut off, clamped or silently truncated.

**Live:** see the deployment configured in `wrangler.jsonc` (`PUBLIC_ORIGIN`).

## Features

- **Full text, guaranteed** — long posts are fetched in full; if only a truncated version is
  available you get a visible warning, never a silently shortened image. No height caps.
- **Huge exports** — very tall posts export at high resolution, or split into a numbered
  image set that never cuts through a line.
- **Everything in the post** — media grids, video/GIF thumbnails, quotes (nested to any
  depth), reply ancestors, threads, polls, link cards, community notes, X Articles.
- **Right-to-left aware** — Hebrew and Arabic posts render with correct bidi layout.
- **Styling** — themes, solid/gradient backdrops with noise, patterns and vignette, card
  colors, glass, borders, shadows, fonts, frames, aspect ratios, zoom/rotation/tilt.
- **Export** — PNG / JPEG / WebP at up to 4.5×, copy to clipboard.

## Architecture

| Path | What |
|---|---|
| `src/worker/` | Cloudflare Worker: `/api/tweet/:id` (post fetch + normalization, nested quotes, ancestors, threads, articles), `/api/media` (image proxy), `/api/exports` (export log, D1) |
| `src/shared/` | Normalized post types and text/facet handling — see [`API.md`](API.md) |
| `src/app/` | Current web editor (React + Vite) |
| `compose-app/` | Next-generation mobile-first editor (Kotlin Compose Multiplatform for Web, Material 3 Expressive) — in progress |
| `migrations/` | D1 schema |

## Development

```bash
npm install
npx wrangler d1 migrations apply xpost-studio --local
npm run dev        # Worker on :8787 + Vite on :5173
npm run build      # typecheck + production build
npm run deploy     # build + wrangler deploy
```

Compose app (requires JDK 21):

```bash
cd compose-app
./gradlew :composeApp:wasmJsBrowserDevelopmentRun
```

## License

XPost Studio is dual-licensed:

- **[AGPL-3.0](LICENSE)** — free to use, modify and self-host under the AGPL.
- **Commercial license** — for proprietary use or commercial use of the hosted service.
  See [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md).

Bundled fonts are under the SIL Open Font License — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

XPost Studio is not affiliated with X Corp. Posts and media belong to their authors.
