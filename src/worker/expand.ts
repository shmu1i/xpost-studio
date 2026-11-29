import type { Post, ThreadInfo, ThreadItem, UnavailableReason } from "../shared/types";
import { budgetStore, fetchFxThread, resolveTweet, UNAVAILABLE_MESSAGES, vxQuoteIds, type FxThreadEntry, type ResolvedTweet } from "./tweet";

/*
 * Expansion of a resolved post into its quote chain, reply ancestors and self-thread.
 * Every post fetched along the way is cached on its own (Cache API), so overlapping chains
 * (and the per-id /api/tweet lookups of the client) share work.
 */

export const POST_CACHE_SECONDS = 600;
const THREAD_MAX = 100;

export type PostResult =
  | { kind: "ok"; res: ResolvedTweet }
  | { kind: "missing"; reason: UnavailableReason }
  /** Transient failure (upstream down, request budget used up). Not cached. */
  | { kind: "error"; message: string; budget: boolean };

export class Expander {
  private posts = new Map<string, Promise<PostResult>>();
  private threads = new Map<string, Promise<FxThreadEntry[] | null>>();
  private vx = new Map<string, Promise<{ q1: string | null; q2: string | null } | null>>();
  readonly warnings: string[] = [];
  /** False once anything transient happened; the combined response must then not be cached. */
  cacheable = true;

  constructor(
    private readonly origin: string,
    private readonly ctx: ExecutionContext,
    private readonly bypassCache: boolean,
  ) {}

  private warn(msg: string) {
    if (!this.warnings.includes(msg)) this.warnings.push(msg);
  }

  private budgetLeft(): boolean {
    const b = budgetStore.getStore();
    return !b || !b.exhausted;
  }

  /** Cache API calls share the subrequest quota, so they draw from the same budget. */
  private takeBudget(): boolean {
    const b = budgetStore.getStore();
    return !b || b.take();
  }

  private cacheKey(kind: string, id: string): Request {
    return new Request(`${this.origin}/__cache/${kind}/v2/${id}`, { method: "GET" });
  }

  private async cacheGet<T>(kind: string, id: string): Promise<T | null> {
    if (this.bypassCache || !this.takeBudget()) return null;
    try {
      const hit = await caches.default.match(this.cacheKey(kind, id));
      return hit ? ((await hit.json()) as T) : null;
    } catch {
      return null;
    }
  }

  private cachePut(kind: string, id: string, value: unknown) {
    if (!this.takeBudget()) return;
    const res = new Response(JSON.stringify(value), {
      headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${POST_CACHE_SECONDS}` },
    });
    this.ctx.waitUntil(caches.default.put(this.cacheKey(kind, id), res).catch(() => {}));
  }

  /** Resolve one post (fx -> vx -> syndication), cached per id, deduplicated within the request. */
  getPost(id: string, seed?: ResolvedTweet, main = false): Promise<PostResult> {
    let p = this.posts.get(id);
    if (!p) {
      p = seed ? Promise.resolve({ kind: "ok", res: seed } as PostResult) : this.loadPost(id, main);
      this.posts.set(id, p);
    }
    return p;
  }

  private async loadPost(id: string, main: boolean): Promise<PostResult> {
    // The requested post is cached under its own key: it carries the extra cross-check (see resolveTweet).
    const kind = main ? "main" : "post";
    const cached = await this.cacheGet<ResolvedTweet>(kind, id);
    if (cached?.post) return { kind: "ok", res: cached };
    if (!this.budgetLeft()) return { kind: "error", message: "request budget used up", budget: true };
    try {
      const r = await resolveTweet(id, null, main);
      if ("notFound" in r) return { kind: "missing", reason: r.reason };
      if (!r.truncated && !r.possiblyTruncated && !r.articleTruncated) this.cachePut(kind, id, r);
      return { kind: "ok", res: r };
    } catch (e) {
      return { kind: "error", message: e instanceof Error ? e.message : String(e), budget: !this.budgetLeft() };
    }
  }

  /** fx /2/thread for a post, cached per id. Null when unavailable. */
  getThread(id: string): Promise<FxThreadEntry[] | null> {
    let p = this.threads.get(id);
    if (!p) {
      p = (async () => {
        const cached = await this.cacheGet<FxThreadEntry[]>("thread", id);
        if (cached) return cached;
        if (!this.budgetLeft()) return null;
        try {
          const t = await fetchFxThread(id);
          this.cachePut("thread", id, t);
          return t;
        } catch {
          return null;
        }
      })();
      this.threads.set(id, p);
    }
    return p;
  }

  private vxHints(id: string) {
    let p = this.vx.get(id);
    if (!p) {
      p = this.budgetLeft() ? vxQuoteIds(id).catch(() => null) : Promise.resolve(null);
      this.vx.set(id, p);
    }
    return p;
  }

  /* ----------------------------------------------------------- quotes */

  /**
   * Expand `main`'s quote chain to `maxDepth` levels (main = depth 0, main.quote = depth 1).
   * Each level is fetched on its own because fxtwitter only inlines one level. To cut round trips,
   * vxtwitter is asked in parallel: its nested `qrt.qrtURL` reveals the id two levels down, so the
   * ids advance two levels per round trip and the full fetches of known ids run concurrently.
   */
  async quoteChain(main: Post, maxDepth: number): Promise<{ post: Post; reached: number; truncatedAt: number | null }> {
    if (!main.quotedId || maxDepth < 1) {
      return { post: { ...main, quote: maxDepth < 1 ? null : main.quote }, reached: maxDepth < 1 ? 0 : main.quote ? 1 : 0, truncatedAt: maxDepth < 1 && main.quotedId ? 0 : null };
    }
    const ids = new Map<number, Promise<string | null>>();
    const fulls = new Map<number, Promise<PostResult | null>>();
    const vxs = new Map<number, Promise<{ q1: string | null; q2: string | null } | null>>();

    const firstDefined = (ps: Promise<string | null | undefined>[]): Promise<string | null> =>
      new Promise((resolve) => {
        let left = ps.length;
        if (!left) return resolve(null);
        for (const p of ps) {
          p.then(
            (v) => {
              if (v !== undefined) resolve(v);
              else if (--left === 0) resolve(null);
            },
            () => {
              if (--left === 0) resolve(null);
            },
          );
        }
      });

    const idAt = (k: number): Promise<string | null> => {
      if (k === 0) return Promise.resolve(main.id);
      if (k === 1) return Promise.resolve(main.quotedId ?? null);
      let p = ids.get(k);
      if (!p) {
        const sources: Promise<string | null | undefined>[] = [
          // authoritative: the full post one level up says what it quotes
          fullAt(k - 1).then((r) => (r?.kind === "ok" ? (r.res.post.quotedId ?? null) : r?.kind === "missing" || r === null ? null : undefined)),
        ];
        if (maxDepth >= 2) {
          // hints: only positive answers count
          sources.push(vxAt(k - 1).then((h) => h?.q1 ?? undefined));
          if (k >= 3) sources.push(vxAt(k - 2).then((h) => h?.q2 ?? undefined));
        }
        p = firstDefined(sources);
        ids.set(k, p);
      }
      return p;
    };
    const fullAt = (k: number): Promise<PostResult | null> => {
      let p = fulls.get(k);
      if (!p) {
        p = idAt(k).then((id) => (id ? this.getPost(id) : null));
        fulls.set(k, p);
      }
      return p;
    };
    const vxAt = (j: number) => {
      let p = vxs.get(j);
      if (!p) {
        p = j < 1 ? Promise.resolve(null) : idAt(j).then((id) => (id ? this.vxHints(id) : null));
        vxs.set(j, p);
      }
      return p;
    };

    // Kick off every level at once; each waits only on the ids it needs.
    for (let k = 1; k <= maxDepth; k++) void fullAt(k);

    const levels: Post[] = [{ ...main }];
    const seen = new Set([main.id]);
    let truncatedAt: number | null = null;
    for (let k = 1; k <= maxDepth; k++) {
      const parent = levels[k - 1];
      const id = await idAt(k);
      if (!id) break;
      if (seen.has(id)) {
        this.warn("The quote chain loops back on itself; it was cut at the repeat.");
        parent.quote = null;
        break;
      }
      seen.add(id);
      const r = await fullAt(k);
      const inline = parent.quote && parent.quote.id === id ? parent.quote : null;
      if (r?.kind === "ok") {
        let p = r.res.post;
        // Never trade full fx text for a fallback that may be truncated.
        if (p.source !== "fxtwitter" && inline && inline.source === "fxtwitter") p = { ...inline, quotedId: inline.quotedId ?? p.quotedId };
        // fx can call a quote unavailable (tombstone) that a fallback still loads: it is not unavailable then.
        parent.quoteUnavailableReason = null;
        levels.push({ ...p });
        continue;
      }
      if (r?.kind === "missing") {
        parent.quote = null;
        // fx's quote tombstones say "unavailable" even for private or suspended posts: a specific reason wins.
        const specific = r.reason !== "unavailable" && r.reason !== "not_found";
        parent.quoteUnavailableReason = specific || !parent.quoteUnavailableReason ? UNAVAILABLE_MESSAGES[r.reason] : parent.quoteUnavailableReason;
        break;
      }
      // transient error
      this.cacheable = false;
      if (inline) {
        // The inline copy can't say whether it quotes further; a vx hint may know.
        const next = k < maxDepth ? await idAt(k + 1) : null;
        levels.push({ ...inline, quotedId: inline.quotedId ?? next });
        this.warn(
          `Quote level ${k} came from the post above it only, so it may quote further posts that were not loaded (${r?.kind === "error" && r.budget ? "request limit reached" : "upstream error"}).`,
        );
        // Unknown continuation: mark the chain as possibly deeper.
        return this.link(levels, k);
      }
      parent.quote = null;
      if (r?.kind === "error" && r.budget) {
        truncatedAt = k - 1;
        this.warn("Not all quote levels were loaded because the per-request limit was reached. Request the deepest returned quotedId to continue.");
      } else {
        parent.quoteUnavailableReason = "Could not load the quoted post right now. Try again.";
      }
      return this.link(levels, truncatedAt);
    }
    const last = levels[levels.length - 1];
    if (levels.length - 1 === maxDepth && last.quotedId && !last.quoteUnavailableReason) truncatedAt = maxDepth;
    return this.link(levels, truncatedAt);
  }

  private link(levels: Post[], truncatedAt: number | null) {
    const deepest = levels.length - 1;
    // the deepest returned level keeps quotedId but no nested quote (it is beyond the limit or missing)
    levels[deepest] = { ...levels[deepest], quote: null };
    for (let k = deepest - 1; k >= 0; k--) levels[k] = { ...levels[k], quote: levels[k + 1] };
    return { post: levels[0], reached: deepest, truncatedAt };
  }

  /* -------------------------------------------------------- ancestors */

  private item(id: string, post: Post | null, reason: string | null): ThreadItem {
    return { id, url: post?.url || `https://x.com/i/status/${id}`, available: !!post, post, unavailableReason: post ? null : reason };
  }

  /**
   * Walk the reply chain above `main` (nearest first, returned oldest first), up to `max` entries.
   * fx /2/thread returns the whole chain in one call; anything it lacks (tombstones, failure,
   * a chain cut short) is filled in by fetching parents one by one.
   */
  async ancestors(main: Post, max: number): Promise<{ items: ThreadItem[]; truncated: boolean; rootReached: boolean }> {
    let parentId = main.replyingTo?.statusId ?? null;
    if (!parentId) return { items: [], truncated: false, rootReached: true };
    if (max < 1) return { items: [], truncated: true, rootReached: false };

    const entries = await this.getThread(main.id);
    const byId = new Map<string, number>();
    entries?.forEach((e, i) => byId.set(e.kind === "post" ? e.post.id : e.id, i));
    if (!entries) this.warn("The reply chain was loaded post by post (the thread source was unavailable).");

    const chain: ThreadItem[] = [];
    const seen = new Set([main.id]);
    let broken = false;
    while (parentId && chain.length < max) {
      if (seen.has(parentId)) {
        this.warn("The reply chain loops back on itself; it was cut at the repeat.");
        parentId = null;
        break;
      }
      seen.add(parentId);
      const idx = byId.get(parentId);
      const e = idx != null ? entries![idx] : null;
      if (e?.kind === "post") {
        chain.push(this.item(e.post.id, e.post, null));
        parentId = e.post.replyingTo?.statusId ?? null;
        continue;
      }
      const r = await this.getPost(parentId);
      if (r.kind === "ok") {
        chain.push(this.item(parentId, r.res.post, null));
        parentId = r.res.post.replyingTo?.statusId ?? null;
        continue;
      }
      if (r.kind === "error") this.cacheable = false;
      if (r.kind === "error" && r.budget) {
        this.warn("Not all ancestors were loaded because the per-request limit was reached.");
        break; // parentId stays set -> truncated
      }
      const reason = e?.kind === "tombstone" ? e.reason : r.kind === "missing" ? UNAVAILABLE_MESSAGES[r.reason] : "Could not load this post right now.";
      chain.push(this.item(parentId, null, reason));
      // A missing post hides its own parent. fx keeps timeline order, so the entry before it is its parent.
      if (idx != null && idx > 0) {
        const prev = entries![idx - 1];
        parentId = prev.kind === "post" ? prev.post.id : prev.id;
      } else {
        parentId = null;
        broken = true;
      }
    }
    return { items: chain.reverse(), truncated: parentId != null, rootReached: parentId == null && !broken };
  }

  /* ----------------------------------------------------------- thread */

  /** The author's self-thread around `main` (consecutive self-replies, before and after). */
  async thread(main: Post): Promise<ThreadInfo> {
    const same = (p: Post) => p.author.handle.toLowerCase() === main.author.handle.toLowerCase();
    const entries = await this.getThread(main.id);
    const focal = this.item(main.id, main, null);
    if (entries) {
      const f = entries.findIndex((e) => (e.kind === "post" ? e.post.id : e.id) === main.id);
      if (f >= 0) {
        const before: ThreadItem[] = [];
        let childParent = main.replyingTo?.statusId ?? null;
        for (let i = f - 1; i >= 0 && childParent; i--) {
          const e = entries[i];
          const id = e.kind === "post" ? e.post.id : e.id;
          if (id !== childParent) break;
          if (e.kind !== "post" || !same(e.post)) break;
          before.unshift(this.item(id, e.post, null));
          childParent = e.post.replyingTo?.statusId ?? null;
        }
        const after: ThreadItem[] = [];
        let prevId = main.id;
        for (let i = f + 1; i < entries.length; i++) {
          const e = entries[i];
          if (e.kind === "tombstone") {
            after.push(this.item(e.id, null, e.reason));
            prevId = e.id;
            continue;
          }
          if (!same(e.post) || (e.post.replyingTo?.statusId && e.post.replyingTo.statusId !== prevId)) break;
          after.push(this.item(e.post.id, e.post, null));
          prevId = e.post.id;
        }
        let items = [...before, focal, ...after];
        let complete = true;
        if (items.length > THREAD_MAX) {
          items = items.slice(0, THREAD_MAX);
          complete = false;
          this.warn(`The thread was cut to ${THREAD_MAX} posts.`);
        }
        return { items, focalIndex: Math.min(before.length, items.length - 1), complete };
      }
    }
    // Fallback: walk up the author's own replies one by one; later posts can't be discovered.
    this.cacheable = false;
    this.warn("The thread source was unavailable: only the posts before this one could be loaded.");
    const before: ThreadItem[] = [];
    let pid = main.replyingTo?.statusId ?? null;
    const seen = new Set([main.id]);
    while (pid && !seen.has(pid) && before.length < THREAD_MAX - 1 && main.replyingTo?.handle?.toLowerCase() === main.author.handle.toLowerCase()) {
      seen.add(pid);
      const r = await this.getPost(pid);
      if (r.kind !== "ok" || !same(r.res.post)) break;
      before.unshift(this.item(pid, r.res.post, null));
      if (r.res.post.replyingTo?.handle?.toLowerCase() !== main.author.handle.toLowerCase()) break;
      pid = r.res.post.replyingTo?.statusId ?? null;
    }
    return { items: [...before, focal], focalIndex: before.length, complete: false };
  }
}
