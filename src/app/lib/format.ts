export function compactNumber(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "";
  if (n < 1000) return String(n);
  const units: [number, string][] = [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ];
  for (const [v, u] of units) {
    if (n >= v) {
      const x = n / v;
      const str = x >= 100 ? Math.floor(x).toString() : (Math.floor(x * 10) / 10).toString();
      return str.replace(/\.0$/, "") + u;
    }
  }
  return String(n);
}

export function fullNumber(n: number | null | undefined): string {
  if (n == null) return "";
  return n.toLocaleString("en-US");
}

/** "10:23 AM · Nov 28, 2026" in the viewer's local time zone, like X's post detail view. */
export function formatPostDate(ms: number): { time: string; date: string } {
  const d = new Date(ms);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return { time, date };
}

/** "Nov 28" (same year) or "Nov 28, 2025", used in quote / parent headers. */
export function shortDate(ms: number): string {
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

export function toLocalInputValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
