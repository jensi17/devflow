const DAY_MS = 86_400_000;

/** Monday 00:00 UTC of the week containing `date`. */
export function weekStart(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const daysSinceMonday = (d.getUTCDay() + 6) % 7; // Sunday(0) -> 6, Monday(1) -> 0
  return new Date(d.getTime() - daysSinceMonday * DAY_MS);
}

/** Counts events per week for the last `weeks` weeks (including the current one), oldest first. */
export function weeklyCounts(
  dates: Date[],
  now: Date,
  weeks = 8,
): { weekStart: string; completed: number }[] {
  const current = weekStart(now).getTime();
  const buckets = Array.from({ length: weeks }, (_, i) => current - (weeks - 1 - i) * 7 * DAY_MS);
  const counts = new Map(buckets.map((b) => [b, 0]));
  for (const d of dates) {
    const key = weekStart(d).getTime();
    if (counts.has(key)) counts.set(key, counts.get(key)! + 1);
  }
  return buckets.map((b) => ({
    weekStart: new Date(b).toISOString().slice(0, 10),
    completed: counts.get(b)!,
  }));
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function average(values: number[]): number | null {
  return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;
}

export const round1 = (n: number | null): number | null =>
  n === null ? null : Math.round(n * 10) / 10;

/** success / (success + failure). Cancelled, skipped and unfinished runs say nothing about quality. */
export function passRate(conclusions: (string | null)[]): number | null {
  const ok = conclusions.filter((c) => c === 'success').length;
  const bad = conclusions.filter((c) => c === 'failure').length;
  return ok + bad === 0 ? null : Math.round((ok / (ok + bad)) * 100) / 100;
}

export const daysBetween = (from: Date, to: Date): number =>
  (to.getTime() - from.getTime()) / DAY_MS;
