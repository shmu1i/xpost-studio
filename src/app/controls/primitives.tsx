import { useId, useState, type ReactNode } from "react";
import { parseColor, toHex, toRgba } from "../lib/color";
import { readJson, writeJson } from "../lib/storage";

export function Section({ id, title, children, defaultOpen = false }: { id: string; title: string; children: ReactNode; defaultOpen?: boolean }) {
  const key = `xps:section:${id}`;
  const [open, setOpen] = useState<boolean>(() => readJson(key, defaultOpen));
  return (
    <section className="border-b border-black/5 dark:border-white/10">
      <button
        type="button"
        className="flex w-full items-center justify-between px-4 py-3 text-left text-[13px] font-semibold tracking-wide text-neutral-800 hover:bg-black/[0.03] dark:text-neutral-100 dark:hover:bg-white/[0.04]"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          writeJson(key, !open);
        }}
      >
        {title}
        <svg viewBox="0 0 20 20" className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M5 8l5 5 5-5" />
        </svg>
      </button>
      {open && <div className="space-y-3 px-4 pb-4">{children}</div>}
    </section>
  );
}

export function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs text-neutral-500 dark:text-neutral-400">
        <span>{label}</span>
        {hint && <span className="tabular-nums">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="flex items-baseline justify-between text-xs text-neutral-500 dark:text-neutral-400">
        <span>{label}</span>
        <span className="tabular-nums text-neutral-700 dark:text-neutral-300">{format ? format(value) : value}</span>
      </label>
      <input id={id} type="range" className="w-full" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-0.5 text-[13px] text-neutral-700 dark:text-neutral-200">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-sky-500" : "bg-neutral-300 dark:bg-neutral-600"}`}
      >
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? "left-[18px]" : "left-0.5"}`} />
      </button>
    </label>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  size = "md",
}: {
  options: { value: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  size?: "sm" | "md";
}) {
  return (
    <div className="flex flex-wrap gap-1 rounded-lg bg-black/[0.05] p-1 dark:bg-white/[0.06]">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onChange(o.value)}
          className={`flex-1 whitespace-nowrap rounded-md px-2 ${size === "sm" ? "py-1 text-[11px]" : "py-1.5 text-xs"} font-medium transition-colors ${
            o.value === value
              ? "bg-white text-neutral-900 shadow-sm dark:bg-neutral-700 dark:text-white"
              : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Select<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className="w-full rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-[13px] dark:border-white/10 dark:bg-neutral-800"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Colour picker with an alpha slider; emits rgba(). */
export function ColorInput({ label, value, onChange, alpha = true }: { label: string; value: string; onChange: (v: string) => void; alpha?: boolean }) {
  const c = parseColor(value);
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-label={label}
        value={toHex(c)}
        onChange={(e) => {
          const n = parseColor(e.target.value);
          onChange(alpha ? toRgba({ ...n, a: c.a }) : e.target.value);
        }}
        className="h-7 w-9 shrink-0 cursor-pointer rounded border border-black/10 bg-transparent p-0 dark:border-white/10"
      />
      <div className="min-w-0 flex-1">
        <div className="flex justify-between text-xs text-neutral-500 dark:text-neutral-400">
          <span>{label}</span>
          {alpha && <span className="tabular-nums">{Math.round(c.a * 100)}%</span>}
        </div>
        {alpha && (
          <input
            type="range"
            aria-label={`${label} opacity`}
            min={0}
            max={100}
            value={Math.round(c.a * 100)}
            onChange={(e) => onChange(toRgba({ ...c, a: Number(e.target.value) / 100 }))}
            className="w-full"
          />
        )}
      </div>
    </div>
  );
}

export function Button({
  children,
  onClick,
  variant = "secondary",
  disabled,
  className = "",
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "ghost";
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  const v =
    variant === "primary"
      ? "bg-sky-500 text-white hover:bg-sky-600 disabled:bg-sky-500/50"
      : variant === "ghost"
        ? "text-neutral-600 hover:bg-black/5 dark:text-neutral-300 dark:hover:bg-white/10"
        : "border border-black/10 bg-white text-neutral-800 hover:bg-neutral-50 dark:border-white/10 dark:bg-neutral-800 dark:text-neutral-100 dark:hover:bg-neutral-700";
  return (
    <button type="button" title={title} disabled={disabled} onClick={onClick} className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed ${v} ${className}`}>
      {children}
    </button>
  );
}
