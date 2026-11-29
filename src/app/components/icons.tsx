import type { CSSProperties } from "react";
import type { VerifiedKind } from "../../shared/types";

type P = { size?: number | string; color?: string; style?: CSSProperties; className?: string };

export function XLogo({ size = "1em", color = "currentColor", style }: P) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} style={style} aria-label="X" role="img">
      <path
        fill={color}
        d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
      />
    </svg>
  );
}

export const VERIFIED_COLORS: Record<Exclude<VerifiedKind, "none">, string> = {
  blue: "#1d9bf0",
  gold: "#d18800",
  grey: "#829aab",
};

export function VerifiedBadge({ kind, size = "1.1em", style }: { kind: VerifiedKind; size?: number | string; style?: CSSProperties }) {
  if (kind === "none") return null;
  const fill = VERIFIED_COLORS[kind];
  return (
    <svg viewBox="0 0 22 22" width={size} height={size} style={{ flexShrink: 0, ...style }} aria-label="Verified account" role="img">
      <path
        fill={fill}
        fillRule="evenodd"
        clipRule="evenodd"
        d="M20.396 11c-.018-.646-.215-1.275-.57-1.816-.354-.54-.852-.972-1.438-1.246.223-.607.27-1.264.14-1.897-.131-.634-.437-1.218-.882-1.687-.47-.445-1.053-.75-1.687-.882-.633-.13-1.29-.083-1.897.14-.273-.587-.704-1.086-1.245-1.44S11.647 1.62 11 1.604c-.646.017-1.273.213-1.813.568s-.969.854-1.24 1.44c-.608-.223-1.267-.272-1.902-.14-.635.13-1.22.436-1.69.882-.445.47-.749 1.055-.878 1.688-.13.633-.08 1.29.144 1.896-.587.274-1.087.705-1.443 1.245-.356.54-.555 1.17-.574 1.817.02.647.218 1.276.574 1.817.356.54.856.972 1.443 1.245-.224.606-.274 1.263-.144 1.896.13.634.433 1.218.877 1.688.47.443 1.054.747 1.687.878.633.132 1.29.084 1.897-.136.274.586.705 1.084 1.246 1.439.54.354 1.17.551 1.816.569.647-.016 1.276-.213 1.817-.567s.972-.854 1.245-1.44c.604.239 1.266.296 1.903.164.636-.132 1.22-.447 1.68-.907.46-.46.776-1.044.908-1.681s.075-1.299-.165-1.903c.586-.274 1.084-.705 1.439-1.246.354-.54.551-1.17.569-1.816zM9.662 14.85l-3.429-3.428 1.293-1.302 2.072 2.072 4.4-4.794 1.347 1.246z"
      />
    </svg>
  );
}

const stroke = (color: string): React.SVGProps<SVGSVGElement> => ({
  fill: "none",
  stroke: color,
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
});

export function ReplyIcon({ size = "1.2em", color = "currentColor" }: P) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke(color)} aria-hidden>
      <path d="M4 11.5c0-4 3.4-7 8-7h0.5c4.4 0 7.5 3.1 7.5 7 0 4.2-3.5 7-7.6 7H12v3c-4-1.8-8-5.3-8-10z" />
    </svg>
  );
}

export function RepostIcon({ size = "1.2em", color = "currentColor" }: P) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke(color)} aria-hidden>
      <path d="M5 7.5V17a1.5 1.5 0 0 0 1.5 1.5H13" />
      <path d="M2 10.5l3-3 3 3" />
      <path d="M19 16.5V7a1.5 1.5 0 0 0-1.5-1.5H11" />
      <path d="M22 13.5l-3 3-3-3" />
    </svg>
  );
}

export function LikeIcon({ size = "1.2em", color = "currentColor" }: P) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke(color)} aria-hidden>
      <path d="M12 20.2c-1.2-.9-8.6-5.9-8.6-11.2C3.4 6 5.6 3.9 8.2 3.9c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1 2.6 0 4.8 2.1 4.8 5.1 0 5.3-7.4 10.3-8.6 11.2z" />
    </svg>
  );
}

export function BookmarkIcon({ size = "1.2em", color = "currentColor" }: P) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke(color)} aria-hidden>
      <path d="M6 3.5h12a.5.5 0 0 1 .5.5v16.6l-6.5-4.4-6.5 4.4V4a.5.5 0 0 1 .5-.5z" />
    </svg>
  );
}

export function ViewsIcon({ size = "1.2em", color = "currentColor" }: P) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke(color)} aria-hidden>
      <path d="M5 20V11" />
      <path d="M10 20V4" />
      <path d="M15 20v-7" />
      <path d="M20 20V8" />
    </svg>
  );
}

export function PlayBadge({ size = "3.2em" }: { size?: string }) {
  return (
    <svg viewBox="0 0 60 60" width={size} height={size} aria-hidden style={{ filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.35))" }}>
      <circle cx="30" cy="30" r="29" fill="rgba(29, 155, 240, 0.95)" stroke="#fff" strokeWidth="2.5" />
      <path d="M24 18.5v23l18-11.5z" fill="#fff" />
    </svg>
  );
}

export function LockIcon({ size = "0.9em", color = "currentColor" }: P) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke(color)} aria-hidden>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}
