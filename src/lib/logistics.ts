import type { CateringEvent, DayEntry, Expense } from "@/types";

/** Logistics types that count as delivery. Tolls, parking and repairs are "Other logistics". */
const DELIVERY_TYPES = ["Vehicle lease", "Vehicle rental", "3rd-party delivery"];
/** What a logistics partner's tour is booked as. */
export const PARTNER_TYPE = "3rd-party delivery";

const cents = (n: number) => Math.round(n * 100) / 100;
const total = (list: Expense[]) => cents(list.reduce((s, e) => s + e.amount, 0));

/** The logistics invoices among some expenses. All partners count alike, whoever drove. */
export function logisticsInvoices(expenses: Expense[]) {
  const all = expenses.filter((e) => e.category === "logistics");
  const delivery = all.filter((e) => DELIVERY_TYPES.includes(e.subcategory));
  const other = all.filter((e) => !DELIVERY_TYPES.includes(e.subcategory));
  return { delivery, deliveryTotal: total(delivery), other, otherTotal: total(other) };
}

/** Lunch delivery of one day = invoices of all partners − catering delivery − marketing logistics. */
export const lunchDelivery = (invoices: number, catering: number, marketing: number) => Math.max(0, cents(invoices - catering - marketing));

/** The amount typed in Daily Entry, or 0 when lunch delivery follows the invoices. */
export const typedDelivery = (d?: DayEntry) => (d && !d.deliveryAuto ? d.totalDelivery || 0 : 0);

/**
 * Lunch delivery and other logistics of a period, added up day by day, so that a week, month or year
 * is always the sum of its days: the typed amount, otherwise that day's invoices.
 */
export function periodLogistics(days: DayEntry[], catering: CateringEvent[], expenses: Expense[]) {
  const saved = new Map(days.map((d) => [d.id, d]));
  let lunch = 0, other = 0;
  for (const date of new Set([...saved.keys(), ...expenses.map((e) => e.date)])) {
    const d = saved.get(date);
    const { deliveryTotal, otherTotal } = logisticsInvoices(expenses.filter((e) => e.date === date));
    const cateringShare = catering.filter((e) => e.date === date).reduce((s, e) => s + e.deliveryCost, 0);
    lunch += typedDelivery(d) || lunchDelivery(deliveryTotal, cateringShare, d?.marketingLogisticsCost ?? 0);
    other += d?.logisticsCost || otherTotal;
  }
  return { lunchDelivery: cents(lunch), logisticsCost: cents(other) };
}
