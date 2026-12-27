import { describe, expect, it } from "vitest";
import { byDriver, driverKey, driverName, eatingOf, invoiced, withSameTour } from "./tour";
import type { TourStop } from "@/types";

let n = 0;
const stop = (o: Partial<TourStop> = {}): TourStop => ({
  id: `s${++n}`, weekMonday: "2027-01-04", date: "2027-01-07", day: "Thu", stopNum: "", type: "DELIVERY", clientName: "Client", address: "", city: "Köln",
  distance: "~45 km", deliveryTime: "11:45", eatingTime: "12:15", pickup: "—", invoiceAmount: "150", notes: "", sortOrder: n, updatedAt: "", ...o,
});

describe("eatingOf", () => {
  it("keeps the client's time and falls back to 30 minutes after the delivery window", () => {
    expect(eatingOf(stop({ eatingTime: "13:00" }))).toBe("13:00");
    expect(eatingOf(stop({ eatingTime: "" }))).toBe("12:15");
    expect(eatingOf(stop({ eatingTime: "", deliveryTime: "9.30–10.00" }))).toBe("10:30");
    expect(eatingOf(stop({ eatingTime: "", deliveryTime: "morning" }))).toBe("");
    expect(eatingOf(stop({ type: "PICKUP ONLY" }))).toBe("");
  });
});

describe("withSameTour", () => {
  const [a, b, c, d] = [stop(), stop({ distance: "same tour" }), stop({ distance: "same tour" }), stop({ city: "Düsseldorf" })];
  const ids = (day: TourStop[], s: TourStop) => withSameTour(day, s).map((x) => x.id);

  it("takes the rest of the tour along, not the next tour", () => {
    expect(ids([a, b, c, d], a)).toEqual([a.id, b.id, c.id]);
    expect(ids([a, b, c, d], b)).toEqual([b.id, c.id]);
    expect(ids([a, b, c, d], d)).toEqual([d.id]);
  });
  it("leaves a stop alone that was given to another driver", () => {
    const other = { ...b, driverType: "external" as const, driver: "Partner" };
    expect(ids([a, other, c, d], a)).toEqual([a.id, c.id]);
  });
});

describe("drivers and invoices", () => {
  const week = [
    stop({ driverType: "external", driver: "Partner" }), stop({ driverType: "external", driver: "Partner", distance: "same tour", invoiceAmount: "0" }),
    stop({ driverType: "internal", driver: "Own" }), stop({ driverType: "internal", driver: "" }), stop({ invoiceAmount: "90 € + VAT" }), stop({ invoiceAmount: "TO AGREE" }),
  ];
  it("does not invoice internal tours", () => {
    expect(week.map(invoiced)).toEqual([150, 0, 0, 0, 90, 0]);
  });
  it("sums the week per driver, stops without a driver last", () => {
    expect(byDriver(week).map((d) => [d.name, d.stops, d.euros])).toEqual([["Internal", 1, 0], ["Own", 1, 0], ["Partner", 2, 150], ["", 2, 90]]);
  });
  it("has a key and a label for every kind of assignment", () => {
    expect(week.slice(2, 5).map((s) => [driverKey(s), driverName(s)])).toEqual([["internal|Own", "Own"], ["internal|", "Internal"], ["", ""]]);
  });
});
