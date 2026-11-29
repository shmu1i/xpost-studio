import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { LinkCard as LinkCardT, Poll as PollT, Post } from "../../shared/types";
import { compactNumber, formatPostDate, fullNumber, shortDate, toLocalInputValue } from "../lib/format";
import { proxied } from "../lib/media";
import { withAlpha } from "../lib/color";
import type { Settings } from "../state";
import { BookmarkIcon, LikeIcon, ReplyIcon, RepostIcon, VerifiedBadge, XLogo } from "./icons";
import { MediaGrid } from "./MediaGrid";
import { RichText } from "./RichText";
import { segmentsToEditable } from "../lib/editable";

export interface EditHandlers {
  onName: (v: string) => void;
  onHandle: (v: string) => void;
  onText: (v: string) => void;
  onDate: (ms: number) => void;
}

interface Props {
  post: Post;
  parent: Post | null;
  settings: Settings;
  /** Inline editing is only enabled in the live preview, never in export renders. */
  edit?: EditHandlers | null;
}

function Avatar({ src, size, name }: { src: string | null; size: string; name: string }) {
  const url = proxied(src, null);
  return (
    <div
      data-atomic=""
      style={{
        width: size,
        height: size,
        borderRadius: "9999px",
        flexShrink: 0,
        background: "rgba(127,127,127,0.25)",
        position: "relative",
        overflow: "hidden",
      }}
    >
      {url ? (
        <img src={url} alt="" crossOrigin="anonymous" draggable={false} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      ) : (
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: `calc(${size} * 0.42)`, opacity: 0.7 }}>
          {(name || "?").trim().charAt(0).toUpperCase()}
        </div>
      )}
    </div>
  );
}

/** Plain-text inline editor (contentEditable span) that commits on blur. */
function EditableText({ value, onCommit, style, placeholder }: { value: string; onCommit?: (v: string) => void; style?: CSSProperties; placeholder?: string }) {
  if (!onCommit) return <span style={style}>{value}</span>;
  return (
    <span
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      data-placeholder={placeholder}
      className="xps-editable"
      style={{ ...style, outline: "none", cursor: "text", minWidth: "1ch" }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.currentTarget as HTMLElement).blur();
        }
      }}
      onBlur={(e) => onCommit((e.currentTarget.textContent ?? "").replace(/\s+/g, " ").trim())}
    >
      {value}
    </span>
  );
}

function BodyEditor({ post, s, onText }: { post: Post; s: Settings; onText: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = "0px";
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [draft, editing, s.fontSize, s.cardWidth]);
  const textStyle: CSSProperties = { fontSize: "1em", lineHeight: 1.4, color: s.colors.foreground };
  if (editing) {
    return (
      <textarea
        ref={ref}
        autoFocus
        dir="auto"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setEditing(false);
          onText(draft);
        }}
        placeholder="What is happening?!"
        style={{
          ...textStyle,
          width: "100%",
          resize: "none",
          border: `1px dashed ${s.colors.accent}`,
          borderRadius: "0.3em",
          background: "transparent",
          font: "inherit",
          padding: "0.2em",
          margin: "-0.2em",
          outline: "none",
          overflow: "hidden",
          boxSizing: "content-box",
        }}
      />
    );
  }
  return (
    <div
      title="Click to edit text"
      onClick={() => {
        setDraft(segmentsToEditable(post.segments));
        setEditing(true);
      }}
      style={{ cursor: "text", minHeight: "1.4em" }}
    >
      {post.segments.length ? (
        <RichText segments={post.segments} accent={s.colors.accent} style={textStyle} />
      ) : (
        <div data-export-ignore="" style={{ ...textStyle, opacity: 0.45 }}>
          Click to write your post…
        </div>
      )}
    </div>
  );
}

function NameRow({ post, s, edit, size = "0.85em", compact }: { post: Post; s: Settings; edit?: EditHandlers | null; size?: string; compact?: boolean }) {
  const name = (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25em", minWidth: 0, maxWidth: "100%" }}>
      <EditableText value={post.author.name} onCommit={edit?.onName} placeholder="Name" style={{ fontWeight: 700, overflowWrap: "anywhere" }} />
      {s.show.verified && <VerifiedBadge kind={post.author.verified} />}
    </span>
  );
  const handle = (
    <span style={{ color: s.colors.secondary, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
      @<EditableText value={post.author.handle} onCommit={edit?.onHandle} placeholder="handle" />
    </span>
  );
  if (compact) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: "0.3em", fontSize: size, lineHeight: 1.3, minWidth: 0, flexWrap: "nowrap" }}>
        <span style={{ display: "inline-flex", minWidth: 0, flexShrink: 1, maxWidth: "70%" }}>{name}</span>
        {handle}
        {post.createdAt != null && s.show.date && (
          <span style={{ color: s.colors.secondary, whiteSpace: "nowrap", flexShrink: 0 }}>· {shortDate(post.createdAt)}</span>
        )}
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", fontSize: size, lineHeight: 1.3, minWidth: 0 }}>
      {name}
      {handle}
    </div>
  );
}

function QuoteCard({ post, s }: { post: Post; s: Settings }) {
  return (
    <div style={{ marginTop: "0.75em", border: `1px solid ${s.colors.divider}`, borderRadius: "0.8em", padding: "0.65em 0.75em", fontSize: "0.9em" }}>
      <div data-atomic="" style={{ display: "flex", alignItems: "center", gap: "0.4em", minWidth: 0 }}>
        <Avatar src={post.author.avatar} size="1.3em" name={post.author.name} />
        <NameRow post={post} s={s} size="0.9em" compact />
      </div>
      {post.segments.length > 0 && (
        <RichText segments={post.segments} accent={s.colors.accent} style={{ marginTop: "0.35em", lineHeight: 1.4 }} />
      )}
      {s.show.media && post.media.length > 0 && (
        <div style={{ marginTop: "0.6em" }}>
          <MediaGrid media={post.media} divider={s.colors.divider} radius="0.7em" compact />
        </div>
      )}
      {post.poll && <PollView poll={post.poll} s={s} />}
      {post.card && s.show.media && <LinkCardView card={post.card} s={s} />}
    </div>
  );
}

function PollView({ poll, s }: { poll: PollT; s: Settings }) {
  const max = Math.max(...poll.choices.map((c) => c.percentage));
  return (
    <div style={{ marginTop: "0.75em", display: "flex", flexDirection: "column", gap: "0.35em" }}>
      {poll.choices.map((c, i) => {
        const win = c.percentage === max;
        return (
          <div key={i} data-atomic="" style={{ position: "relative", minHeight: "1.9em", display: "flex", alignItems: "center", fontSize: "0.85em" }}>
            <div
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                bottom: 0,
                width: `${Math.max(c.percentage, 1.2)}%`,
                borderRadius: "0.3em",
                background: win ? withAlpha(s.colors.accent, 0.45) : withAlpha(s.colors.secondary, 0.25),
              }}
            />
            <div dir="auto" style={{ position: "relative", flex: 1, padding: "0.25em 0.6em", fontWeight: win ? 700 : 400, overflowWrap: "anywhere" }}>
              {c.label}
            </div>
            <div style={{ position: "relative", padding: "0 0.4em", fontWeight: win ? 700 : 400 }}>{Math.round(c.percentage * 10) / 10}%</div>
          </div>
        );
      })}
      <div style={{ color: s.colors.secondary, fontSize: "0.8em", marginTop: "0.2em" }}>
        {poll.totalVotes != null && `${fullNumber(poll.totalVotes)} votes`}
        {poll.status && ` · ${poll.status}`}
      </div>
    </div>
  );
}

function LinkCardView({ card, s }: { card: LinkCardT; s: Settings }) {
  const img = card.image ? proxied(card.image.url, null) : "";
  const ratio = card.image?.width && card.image?.height ? card.image.height / card.image.width : 1 / 1.91;
  return (
    <div style={{ marginTop: "0.75em", border: `1px solid ${s.colors.divider}`, borderRadius: "0.8em", overflow: "hidden" }}>
      {img && (
        <div data-atomic="" style={{ position: "relative", width: "100%", paddingTop: `${Math.min(ratio, 1) * 100}%`, borderBottom: `1px solid ${s.colors.divider}` }}>
          <img src={img} alt="" crossOrigin="anonymous" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
        </div>
      )}
      <div style={{ padding: "0.6em 0.8em", display: "flex", flexDirection: "column", gap: "0.15em" }}>
        {card.domain && <div style={{ fontSize: "0.75em", color: s.colors.secondary }}>{card.domain}</div>}
        {card.title && (
          <div dir="auto" style={{ fontSize: "0.85em", overflowWrap: "anywhere" }}>
            {card.title}
          </div>
        )}
        {card.description && (
          <div dir="auto" style={{ fontSize: "0.78em", color: s.colors.secondary, lineHeight: 1.35, overflowWrap: "anywhere" }}>
            {card.description}
          </div>
        )}
      </div>
    </div>
  );
}

function CommunityNote({ text, s }: { text: string; s: Settings }) {
  return (
    <div style={{ marginTop: "0.75em", border: `1px solid ${s.colors.divider}`, borderRadius: "0.8em", overflow: "hidden" }}>
      <div style={{ padding: "0.55em 0.8em", fontWeight: 700, fontSize: "0.8em", borderBottom: `1px solid ${s.colors.divider}`, display: "flex", alignItems: "center", gap: "0.4em" }}>
        <svg viewBox="0 0 24 24" width="1.2em" height="1.2em" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
          <circle cx="9" cy="8" r="3.5" />
          <circle cx="17" cy="9.5" r="2.5" />
          <path d="M2.5 19c.5-3.5 3.2-5.5 6.5-5.5s6 2 6.5 5.5M15 14c3 0 5.5 1.5 6 4.5" />
        </svg>
        Readers added context
      </div>
      <div dir="auto" style={{ padding: "0.55em 0.8em", fontSize: "0.85em", lineHeight: 1.4, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        {text}
      </div>
    </div>
  );
}

function ParentPost({ post, s }: { post: Post; s: Settings }) {
  return (
    <div style={{ display: "flex", gap: "0.6em", paddingBottom: "0.5em" }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", flexShrink: 0 }}>
        <Avatar src={post.author.avatar} size="2.4em" name={post.author.name} />
        <div style={{ width: "2px", flex: 1, marginTop: "0.25em", marginBottom: "-0.5em", background: s.colors.divider, minHeight: "1em" }} />
      </div>
      <div style={{ flex: 1, minWidth: 0, paddingBottom: "0.4em" }}>
        <div data-atomic="">
          <NameRow post={post} s={s} size="0.85em" compact />
        </div>
        {post.segments.length > 0 && <RichText segments={post.segments} accent={s.colors.accent} style={{ marginTop: "0.15em", fontSize: "0.92em", lineHeight: 1.4 }} />}
        {s.show.media && post.media.length > 0 && (
          <div style={{ marginTop: "0.6em" }}>
            <MediaGrid media={post.media} divider={s.colors.divider} compact />
          </div>
        )}
        {s.show.quote && post.quote && <QuoteCard post={post.quote} s={s} />}
      </div>
    </div>
  );
}

function Metric({ icon, value, color }: { icon: ReactNode; value: number | null; color: string }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35em", color }}>
      {icon}
      <span>{value != null ? compactNumber(value) : ""}</span>
    </span>
  );
}

function DateEditor({ ms, onDate, color }: { ms: number | null; onDate: (ms: number) => void; color: string }) {
  const [open, setOpen] = useState(false);
  if (open) {
    return (
      <input
        type="datetime-local"
        autoFocus
        defaultValue={toLocalInputValue(ms ?? Date.now())}
        onBlur={(e) => {
          setOpen(false);
          const v = Date.parse(e.target.value);
          if (Number.isFinite(v)) onDate(v);
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        style={{ font: "inherit", color, background: "transparent", border: `1px dashed ${color}`, borderRadius: "0.3em" }}
      />
    );
  }
  const d = ms != null ? formatPostDate(ms) : null;
  return (
    <span onClick={() => setOpen(true)} style={{ cursor: "text" }} title="Click to edit date" {...(d ? {} : { "data-export-ignore": "" })}>
      {d ? `${d.time} · ${d.date}` : "Set date"}
    </span>
  );
}

export function PostCard({ post, parent, settings: s, edit }: Props) {
  const showMetricsRow = s.show.metrics && (s.show.replies || s.show.reposts || s.show.likes || s.show.bookmarks);
  const d = post.createdAt != null ? formatPostDate(post.createdAt) : null;
  const viewsVisible = s.show.metrics && s.show.views && post.metrics.views != null;
  const dateVisible = s.show.date && (d || edit);

  return (
    <div style={{ padding: "1.2em 1.25em 0.9em", color: s.colors.foreground }}>
      {s.show.parent && parent && <ParentPost post={parent} s={s} />}

      <div data-atomic="" style={{ display: "flex", alignItems: "center", gap: "0.6em" }}>
        <Avatar src={post.author.avatar} size="2.4em" name={post.author.name} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <NameRow post={post} s={s} edit={edit} />
        </div>
        {s.show.xLogo && <XLogo size="1.35em" color={s.colors.foreground} style={{ flexShrink: 0, alignSelf: "flex-start", marginTop: "0.15em" }} />}
      </div>

      {post.replyingTo?.handle && !(s.show.parent && parent) && (
        <div style={{ marginTop: "0.6em", fontSize: "0.8em", color: s.colors.secondary }}>
          Replying to <span style={{ color: s.colors.accent }}>@{post.replyingTo.handle}</span>
        </div>
      )}

      {/* An empty body only exists in the editor (as a click target); exports render without edit handlers. */}
      {(edit || post.segments.length > 0) && (
        <div style={{ marginTop: "0.7em" }}>
          {edit ? (
            <BodyEditor post={post} s={s} onText={edit.onText} />
          ) : (
            <RichText segments={post.segments} accent={s.colors.accent} style={{ fontSize: "1em", lineHeight: 1.4 }} />
          )}
        </div>
      )}

      {s.show.media && post.media.length > 0 && (
        <div style={{ marginTop: "0.75em" }}>
          <MediaGrid media={post.media} divider={s.colors.divider} />
        </div>
      )}
      {post.poll && <PollView poll={post.poll} s={s} />}
      {s.show.media && post.card && post.media.length === 0 && <LinkCardView card={post.card} s={s} />}
      {s.show.quote && post.quote && <QuoteCard post={post.quote} s={s} />}
      {post.communityNote && <CommunityNote text={post.communityNote} s={s} />}

      {(dateVisible || viewsVisible) && (
        <div data-atomic="" style={{ marginTop: "0.9em", fontSize: "0.8em", color: s.colors.secondary, display: "flex", flexWrap: "wrap", gap: "0 0.3em" }}>
          {dateVisible && (edit ? <DateEditor ms={post.createdAt} onDate={edit.onDate} color={s.colors.secondary} /> : d && <span>{`${d.time} · ${d.date}`}</span>)}
          {dateVisible && viewsVisible && <span>·</span>}
          {viewsVisible && (
            <span>
              <span style={{ color: s.colors.foreground, fontWeight: 700 }}>{compactNumber(post.metrics.views)}</span> Views
            </span>
          )}
        </div>
      )}

      {showMetricsRow && (
        <div
          data-atomic=""
          style={{
            marginTop: "0.75em",
            paddingTop: "0.7em",
            borderTop: `1px solid ${s.colors.divider}`,
            display: "flex",
            justifyContent: "space-between",
            fontSize: "0.8em",
            color: s.colors.secondary,
          }}
        >
          {s.show.replies && <Metric icon={<ReplyIcon />} value={post.metrics.replies} color={s.colors.secondary} />}
          {s.show.reposts && <Metric icon={<RepostIcon />} value={post.metrics.reposts} color={s.colors.secondary} />}
          {s.show.likes && <Metric icon={<LikeIcon />} value={post.metrics.likes} color={s.colors.secondary} />}
          {s.show.bookmarks && <Metric icon={<BookmarkIcon />} value={post.metrics.bookmarks} color={s.colors.secondary} />}
        </div>
      )}
    </div>
  );
}
