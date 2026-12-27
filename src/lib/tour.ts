import type { DriverType, TourStop } from "@/types";

/**
 * When the client eats. The page does not show it: where it is missing, it is 30 minutes after
 * the delivery ("11:45–12:00" → "12:30"). Pickups have none.
 */
export function eatingOf(s: Pick<TourStop, "type" | "eatingTime" | "deliveryTime">): string {
  if (s.type === "PICKUP ONLY") return "";
  const m = [...(s.deliveryTime ?? "").matchAll(/(\d{1,2})[:.](\d{2})/g)].at(-1); // pasted plans can lack fields
  if (s.eatingTime?.trim() || !m) return s.eatingTime ?? "";
  const t = +m[1] * 60 + +m[2] + 30;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

type Assigned = Pick<TourStop, "driver" | "driverType">;
export const DRIVER_LABEL: Record<DriverType, string> = { internal: "Internal", external: "External" };

/** "internal|Ali", "internal|" without a name, or "" while nobody is assigned. */
export const driverKey = (s: Assigned) => (s.driverType ? `${s.driverType}|${s.driver ?? ""}` : "");
/** The name, or "Internal" / "External" as long as there is none. */
export const driverName = (s: Assigned) => (s.driverType ? s.driver || DRIVER_LABEL[s.driverType] : "");

/** Not a trip of its own: the row belongs to the tour above it. */
export const isSameTour = (s: Pick<TourStop, "distance">) => /same tour/i.test(s.distance);

/**
 * The rows that get a new driver together with `stop`: the "same tour" rows right below it,
 * except those that were given somebody else.
 */
export function withSameTour(dayStops: TourStop[], stop: TourStop): TourStop[] {
  const below = dayStops.slice(dayStops.findIndex((s) => s.id === stop.id) + 1);
  const end = below.findIndex((s) => !isSameTour(s));
  return [stop, ...below.slice(0, end < 0 ? undefined : end).filter((s) => driverKey(s) === driverKey(stop))];
}

/** Euros invoiced for a stop. Internal drivers are on the payroll, so their tours are not invoiced. */
export const invoiced = (s: TourStop) => (s.driverType === "internal" ? 0 : +(/\d+/.exec(s.invoiceAmount ?? "")?.[0] ?? 0));

export interface DriverShare { key: string; name: string; type: DriverType | ""; stops: number; euros: number }

/** Stops and invoiced euros per driver: internal, external, then the stops without a driver. */
export function byDriver(stops: TourStop[]): DriverShare[] {
  const shares = new Map<string, DriverShare>();
  for (const s of stops) {
    const key = driverKey(s);
    const d = shares.get(key) ?? { key, name: driverName(s), type: s.driverType ?? "", stops: 0, euros: 0 };
    shares.set(key, { ...d, stops: d.stops + 1, euros: d.euros + invoiced(s) });
  }
  const rank = ["internal", "external", ""];
  return [...shares.values()].sort((a, b) => rank.indexOf(a.type) - rank.indexOf(b.type) || a.name.localeCompare(b.name));
}
