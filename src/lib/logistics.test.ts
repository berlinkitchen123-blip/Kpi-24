import { describe, expect, it } from "vitest";
import { logisticsInvoices, lunchDelivery, periodLogistics } from "./logistics";
import type { CateringEvent, DayEntry, Expense } from "@/types";

const tour = (date: string, amount: number, supplier = "Partner A", subcategory = "3rd-party delivery") => ({ date, amount, supplier, subcategory, category: "logistics" }) as Expense;
const day = (id: string, o: Partial<DayEntry> = {}) => ({ id, totalDelivery: 0, logisticsCost: 0, marketingLogisticsCost: 0, ...o }) as DayEntry;
const catering = (date: string, deliveryCost: number) => ({ date, deliveryCost }) as CateringEvent;

describe("lunch delivery", () => {
  it("is the same for several partners as for one", () => {
    const one = logisticsInvoices([tour("2027-01-04", 150), tour("2027-01-04", 120)]);
    const two = logisticsInvoices([tour("2027-01-04", 150), tour("2027-01-04", 120, "Partner B")]);
    expect(two.deliveryTotal).toBe(one.deliveryTotal);
    expect(lunchDelivery(two.deliveryTotal, 100, 50)).toBe(120);
  });
  it("never goes below zero and leaves tolls, parking and repairs out", () => {
    const { deliveryTotal, otherTotal } = logisticsInvoices([tour("2027-01-04", 90), tour("2027-01-04", 12.5, "Garage", "Parking")]);
    expect([deliveryTotal, otherTotal, lunchDelivery(deliveryTotal, 120, 0)]).toEqual([90, 12.5, 0]);
  });
});

describe("periodLogistics", () => {
  const days = [day("2026-12-01", { totalDelivery: 150 }), day("2026-12-08"), day("2026-12-10"), day("2026-12-16", { marketingLogisticsCost: 50 }), day("2026-12-17", { totalDelivery: 150 })];
  const invoices = [tour("2026-12-01", 90), tour("2026-12-03", 120), tour("2026-12-08", 150), tour("2026-12-10", 300), tour("2026-12-10", 120, "Partner B"), tour("2026-12-16", 150), tour("2026-12-17", 300)];
  const events = [catering("2026-12-10", 150), catering("2026-12-16", 100), catering("2026-12-17", 150)];

  it("adds up the days, whether they were typed, saved empty or not saved", () => {
    // 150 typed + 120 not saved + 150 + (420 − 150) + (150 − 100 − 50) + 150 typed
    expect(periodLogistics(days, events, invoices).lunchDelivery).toBe(840);
    const perDay = [...new Set(invoices.map((e) => e.date))].map((d) => periodLogistics(days.filter((x) => x.id === d), events.filter((x) => x.date === d), invoices.filter((x) => x.date === d)).lunchDelivery);
    expect(perDay.reduce((a, b) => a + b, 0)).toBe(840);
  });
  it("counts a partner's invoice that comes in after the day was saved, unless the amount was typed", () => {
    const late = [tour("2027-01-05", 150), tour("2027-01-05", 120, "Partner B")];
    expect(periodLogistics([day("2027-01-05", { totalDelivery: 150, deliveryAuto: true })], [], late).lunchDelivery).toBe(270);
    expect(periodLogistics([day("2027-01-05", { totalDelivery: 150 })], [], late).lunchDelivery).toBe(150);
  });
});
