import { weekMonday } from "@/lib/kpi";
import type { TourStop } from "@/types";

type Incoming = Partial<TourStop> & { date: string; clientName: string };
type Saved = Omit<TourStop, "id" | "updatedAt"> & { id?: string };

/** Output of scripts/tour-plan.mjs. `from`–`to` is the range it covers; a pasted plain list has none. */
export interface TourPlan { from?: string; to?: string; stops: Incoming[] }

const TEXT = ["date", "day", "stopNum", "type", "clientName", "address", "city", "distance", "deliveryTime", "eatingTime", "pickup", "invoiceAmount", "notes"] as const;
const FIELDS = [...TEXT, "sortOrder"] as const;
type Values = Pick<TourStop, (typeof FIELDS)[number]>;

const values = (s: Partial<TourStop>) =>
  ({ ...Object.fromEntries(TEXT.map((f) => [f, s[f] ?? ""])), sortOrder: s.sortOrder ?? 0 }) as Values;
const name = (s: string) => s.toLowerCase().replace(/[^\p{L}\d]/gu, "");

export function parsePlan(json: string): TourPlan {
  const p = JSON.parse(json);
  const stops = Array.isArray(p) ? p : p?.stops;
  if (!Array.isArray(stops)) throw new Error("This is not a tour plan");
  if (stops.some((s) => !/^\d{4}-\d{2}-\d{2}$/.test(s?.date ?? "") || !s.clientName)) throw new Error("Every stop needs a date and a client name");
  return { from: p.from, to: p.to, stops };
}

/** Mondays of all weeks the plan touches. */
export function planWeeks({ from, to, stops }: TourPlan): string[] {
  const days = stops.map((s) => s.date);
  if (from && to) for (let d = from; d <= to; d = new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10)) days.push(d);
  return [...new Set(days.map(weekMonday))];
}

/**
 * Merge a plan into the rows already there. Every field changed by hand stays, and so do rows
 * typed or deleted by hand. Untouched automatic rows are updated, or removed once they left the plan.
 */
export function mergePlan(plan: TourPlan, existing: TourStop[]) {
  const save: Saved[] = [], remove: string[] = [];
  const left = new Set(existing.filter((e) => e.autoKey));
  let added = 0, kept = 0;

  for (const s of plan.stops) {
    const auto = values(s);
    const old = existing.find((e) => s.autoKey && e.autoKey === s.autoKey)
      ?? existing.find((e) => !e.autoKey && e.date === auto.date && e.type === auto.type && name(e.clientName) === name(auto.clientName));
    if (!old) {
      save.push({ ...auto, weekMonday: weekMonday(auto.date), ...(s.autoKey ? { id: s.autoKey, autoKey: s.autoKey, auto } : {}) });
      added++;
      continue;
    }
    left.delete(old);
    if (old.hidden || !old.auto) { kept++; continue; }
    const now = values(old), base = values(old.auto);
    const next = Object.fromEntries(FIELDS.map((f) => [f, now[f] === base[f] ? auto[f] : now[f]])) as unknown as Values;
    if (FIELDS.some((f) => now[f] !== base[f])) kept++;
    if (FIELDS.some((f) => next[f] !== now[f] || auto[f] !== base[f])) save.push({ ...old, ...next, weekMonday: weekMonday(next.date), auto });
  }

  for (const e of left) {
    if (!plan.from || !plan.to || e.date < plan.from || e.date > plan.to) continue;
    const now = values(e), base = values(e.auto ?? {});
    if (e.hidden || FIELDS.every((f) => now[f] === base[f])) remove.push(e.id);
    else kept++;
  }
  return { save, remove, added, kept };
}
