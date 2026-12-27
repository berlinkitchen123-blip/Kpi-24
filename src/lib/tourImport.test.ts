import { describe, expect, it } from "vitest";
import { mergePlan, parsePlan, planWeeks } from "./tourImport";
import type { TourStop } from "@/types";

const stop = (o: Partial<TourStop> = {}) => ({
  autoKey: "dl_1", weekMonday: "2027-01-04", date: "2027-01-05", day: "Tue", stopNum: "", type: "DELIVERY" as const, clientName: "Client A", address: "Street 1",
  city: "Köln", distance: "~45 km", deliveryTime: "11:45", eatingTime: "12:15", pickup: "—", invoiceAmount: "TO AGREE", notes: "10 portions", sortOrder: 1, ...o,
});
const plan = (stops: ReturnType<typeof stop>[]) => ({ from: "2027-01-04", to: "2027-01-09", stops });
/** A row as it sits in Firestore after an import, optionally edited by hand afterwards. */
const saved = (auto = stop(), edits: Partial<TourStop> = {}): TourStop => ({ ...auto, id: auto.autoKey ?? "x", updatedAt: "", auto: { ...auto }, ...edits });

describe("mergePlan", () => {
  it("adds new stops under a fixed id, so a second run cannot duplicate them", () => {
    const r = mergePlan(plan([stop()]), []);
    expect(r).toMatchObject({ added: 1, kept: 0, remove: [] });
    expect(r.save[0]).toMatchObject({ id: "dl_1", autoKey: "dl_1", weekMonday: "2027-01-04", auto: { notes: "10 portions" } });
    expect(mergePlan(plan([stop()]), [saved()])).toMatchObject({ save: [], remove: [], added: 0 });
  });

  it("updates untouched fields and keeps a price typed by hand", () => {
    const r = mergePlan(plan([stop({ notes: "42 portions" })]), [saved(stop(), { invoiceAmount: "120" })]);
    expect(r.kept).toBe(1);
    expect(r.save[0]).toMatchObject({ id: "dl_1", notes: "42 portions", invoiceAmount: "120", auto: { invoiceAmount: "TO AGREE" } });
    // …and still keeps it on the run after that
    const again = mergePlan(plan([stop({ notes: "44 portions" })]), [r.save[0] as TourStop]);
    expect(again.save[0]).toMatchObject({ notes: "44 portions", invoiceAmount: "120" });
  });

  it("removes a cancelled stop only if nobody edited it and it is inside the plan's range", () => {
    expect(mergePlan(plan([]), [saved()]).remove).toEqual(["dl_1"]);
    expect(mergePlan(plan([]), [saved(stop(), { notes: "call first" })]).remove).toEqual([]);
    expect(mergePlan(plan([]), [saved(stop({ date: "2027-01-12" }))]).remove).toEqual([]);
  });

  it("keeps the driver on an updated stop, and a driver alone does not keep a cancelled one", () => {
    const mine = saved(stop(), { driverType: "internal", driver: "Own" });
    expect(mergePlan(plan([stop({ notes: "42 portions" })]), [mine]).save[0]).toMatchObject({ notes: "42 portions", driverType: "internal", driver: "Own" });
    expect(mergePlan(plan([]), [mine]).remove).toEqual(["dl_1"]);
  });

  it("leaves rows typed by hand alone and does not add the same stop twice", () => {
    const mine = { ...stop({ autoKey: undefined, clientName: "client a", invoiceAmount: "99" }), id: "mine", updatedAt: "" };
    expect(mergePlan(plan([stop()]), [mine])).toMatchObject({ save: [], remove: [], kept: 1 });
    expect(mergePlan(plan([]), [mine]).remove).toEqual([]);
  });

  it("does not bring back a stop deleted by hand", () => {
    expect(mergePlan(plan([stop({ notes: "new" })]), [saved(stop(), { hidden: true })]).save).toEqual([]);
  });
});

describe("parsePlan / planWeeks", () => {
  it("accepts the plan file and a pasted list, refuses anything else", () => {
    expect(parsePlan(JSON.stringify(plan([stop()]))).stops).toHaveLength(1);
    expect(parsePlan(JSON.stringify([stop()])).from).toBeUndefined();
    expect(() => parsePlan("{}")).toThrow("not a tour plan");
    expect(() => parsePlan('[{"clientName":"x"}]')).toThrow("date");
  });
  it("covers every week of the range, also without stops", () => {
    expect(planWeeks({ from: "2026-12-24", to: "2027-01-09", stops: [] })).toEqual(["2026-12-21", "2026-12-28", "2027-01-04"]);
  });
});
