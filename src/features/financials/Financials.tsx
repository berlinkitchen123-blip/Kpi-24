/**
 * Financials RS — P&L aggregated from daily entries.
 * View: Weekly (7 days) | Monthly (weeks in a month) | Yearly (months in a year)
 */
import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Download } from "lucide-react";
import { Card } from "@/components/ui";
import { useDayEntries, useCateringEvents, useUtilityItems, useEmployees, useAllExpenses } from "@/hooks/useLive";
import { cn, fmtEur, fmtPct } from "@/lib/format";
import { weekMonday } from "@/lib/kpi";
import type { CateringEvent, DayEntry, Expense, UtilityItem } from "@/types";

// Logistics subcategories → Total Delivery vs Other Logistics
const DELIVERY_SUBS = ["Vehicle lease", "Vehicle rental", "3rd-party delivery"];


type Period = "weekly" | "monthly" | "yearly";
const PACK_RATE = 0.03;
const v = (n: number | undefined) => n ?? 0;

/**
 * Sum DayEntry objects for a date range.
 * - Catering figures overridden from CateringEvents if available.
 * - utilitiesRent: if no manual entry, use utilityMonthlyTotal prorated
 *   by the number of days in the column vs total days in its month.
 */
import type { Employee as EmployeeType } from "@/types";

/** Effective salary contribution for one employee in a period.
 *  Always prorated by working days (Mon–Fri) in the column vs the full month.
 *  This ensures weekly columns show the correct slice of the monthly salary
 *  (e.g. a 5-day week out of 23 working days → salary × 5/23), so the
 *  Financial RS is correct for past, present AND future columns. */
function effectiveSalary(emp: EmployeeType, from: string, to: string): number {
  if (!emp.active) return 0;
  const start = emp.startDate || "2000-01-01";
  if (start > to) return 0; // not started yet
  const monthWorkDays = workingDaysInMonth(from.slice(0, 7));
  if (monthWorkDays === 0) return 0;
  // Clamp to effective start: if employee started after `from`, count from their start date
  const effectiveFrom = start > from ? start : from;
  const workedDays = workingDaysBetween(effectiveFrom, to);
  return Math.round(emp.monthlySalary * (workedDays / monthWorkDays) * 100) / 100;
}

function sumDays(
  days: DayEntry[],
  catEvents: CateringEvent[],
  expenses: Expense[],
  utilityItems: UtilityItem[],
  employees: EmployeeType[],
  from: string,
  to: string,
) {
  // lunchDelivery = fuel + logistics invoices (from DayEntry + Expenses)
  // cateringDelivery = from CateringEvents (always separate, never stored in DayEntry)
  const s = { lunchRevenue: 0, cateringRevenue: 0, otherRevenue: 0, lunchFoodCost: 0, cateringFoodCost: 0, waste: 0, lunchDelivery: 0, cateringDelivery: 0, logisticsCost: 0, kitchenStaffCost: 0, utilitiesRent: 0, marketingCost: 0, lunchMeals: 0, cateringEventCount: 0 };
  // Sum DayEntry fields — totalDelivery in DayEntry maps to lunchDelivery here
  days.forEach((d) => {
    s.lunchRevenue    += v((d as unknown as Record<string,number>).lunchRevenue);
    s.cateringRevenue += v((d as unknown as Record<string,number>).cateringRevenue);
    s.otherRevenue    += v((d as unknown as Record<string,number>).otherRevenue);
    s.lunchFoodCost   += v((d as unknown as Record<string,number>).lunchFoodCost);
    s.cateringFoodCost+= v((d as unknown as Record<string,number>).cateringFoodCost);
    s.waste           += v((d as unknown as Record<string,number>).waste);
    s.lunchDelivery   += v((d as unknown as Record<string,number>).totalDelivery); // DayEntry.totalDelivery = lunch only
    s.logisticsCost   += v((d as unknown as Record<string,number>).logisticsCost);
    s.kitchenStaffCost+= v((d as unknown as Record<string,number>).kitchenStaffCost);
    s.utilitiesRent   += v((d as unknown as Record<string,number>).utilitiesRent);
    s.marketingCost   += v((d as unknown as Record<string,number>).marketingCost);
    s.lunchMeals      += v((d as unknown as Record<string,number>).lunchMeals);
  });

  // Catering figures — always from CateringEvents (never stored in DayEntry)
  const catRev = catEvents.reduce((acc, e) => acc + e.netRevenue, 0);
  const catFC  = catEvents.reduce((acc, e) => acc + e.foodCost, 0);
  const catDel = catEvents.reduce((acc, e) => acc + e.deliveryCost, 0);
  if (catRev > 0) s.cateringRevenue = catRev;
  if (catFC  > 0) s.cateringFoodCost = catFC;
  s.cateringDelivery   = Math.round(catDel * 100) / 100;
  s.cateringEventCount = catEvents.length;

  // Lunch delivery from Expenses (fuel + logistics invoices) — fills if not already in DayEntry
  const rangeExp = expenses.filter((e) => e.date >= from && e.date <= to);
  const fuelTotal   = rangeExp.filter((e) => e.category === "fuel").reduce((acc, e) => acc + e.amount, 0);
  const logDelivery = rangeExp.filter((e) => e.category === "logistics" && DELIVERY_SUBS.includes(e.subcategory)).reduce((acc, e) => acc + e.amount, 0);
  const logOther    = rangeExp.filter((e) => e.category === "logistics" && !DELIVERY_SUBS.includes(e.subcategory)).reduce((acc, e) => acc + e.amount, 0);
  // Lunch delivery from expenses = invoice total − catering's share (same logic as Daily Entry auto-fill)
  if (s.lunchDelivery === 0 && (fuelTotal + logDelivery) > 0)
    s.lunchDelivery = Math.max(0, Math.round((fuelTotal + logDelivery - s.cateringDelivery) * 100) / 100);
  if (s.logisticsCost === 0 && logOther > 0) s.logisticsCost = Math.round(logOther * 100) / 100;

  // Utilities: each item only applies from its own createdAt month onwards.
  // Prorated by Mon–Fri working days — same formula as kitchen staff.
  if (s.utilitiesRent === 0) {
    const colMonth = from.slice(0, 7);
    const activeTotal = utilityItems
      .filter((u) => (u.createdAt ?? "").slice(0, 7) <= colMonth)
      .reduce((acc, u) => acc + u.monthlyCharge, 0);
    if (activeTotal > 0) {
      const monthWorkDays = workingDaysInMonth(colMonth);
      if (monthWorkDays > 0) {
        const colWorkDays = workingDaysBetween(from, to);
        s.utilitiesRent = Math.round((activeTotal / monthWorkDays) * colWorkDays * 100) / 100;
      }
    }
  }

  // Kitchen staff from Employees (kitchen role) — start-date aware, all months
  if (s.kitchenStaffCost === 0) {
    const kitchenStaff = employees.filter((e) => (e.employeeRole ?? "kitchen") === "kitchen");
    const total = kitchenStaff.reduce((acc, e) => acc + effectiveSalary(e, from, to), 0);
    if (total > 0) s.kitchenStaffCost = Math.round(total * 100) / 100;
  }

  // Logistics staff → adds to Lunch Delivery — start-date aware
  const logisticsStaff = employees.filter((e) => e.employeeRole === "logistics");
  const logTotal = logisticsStaff.reduce((acc, e) => acc + effectiveSalary(e, from, to), 0);
  if (logTotal > 0) s.lunchDelivery += Math.round(logTotal * 100) / 100;

  return s;
}

/** Count Mon–Fri days in a date range */
function workingDaysBetween(from: string, to: string): number {
  let count = 0;
  const d = new Date(from + "T12:00:00"), end = new Date(to + "T12:00:00");
  while (d <= end) { const day = d.getDay(); if (day >= 1 && day <= 5) count++; d.setDate(d.getDate() + 1); }
  return count;
}

/** Count Mon–Fri days in a full month */
function workingDaysInMonth(monthStr: string): number {
  const [y, mo] = monthStr.split("-").map(Number);
  const last = new Date(y, mo, 0).getDate();
  return workingDaysBetween(`${monthStr}-01`, `${monthStr}-${String(last).padStart(2, "0")}`);
}

function pl(s: ReturnType<typeof sumDays>) {
  const totalRev  = s.lunchRevenue + s.cateringRevenue + s.otherRevenue;
  const totalCOGS = s.lunchFoodCost + s.cateringFoodCost + s.waste;
  const gm        = totalRev - totalCOGS;
  const packPay   = totalRev * PACK_RATE;
  const delivTot  = s.lunchDelivery + s.cateringDelivery + s.logisticsCost;
  const cm1       = gm - delivTot - packPay;
  const cm2       = cm1 - s.kitchenStaffCost - s.utilitiesRent;
  return {
    ...s, totalRev, totalCOGS,
    fcPct:     (totalRev + s.marketingCost) > 0 ? totalCOGS / (totalRev + s.marketingCost) : null,
    gm,        gmPct:    totalRev > 0 ? gm / totalRev : null,
    delivTot,  delivPct: totalRev > 0 ? delivTot / totalRev : null,
    packPay,   packPct:  totalRev > 0 ? packPay / totalRev : null,
    cm1,       cm1Pct:   totalRev > 0 ? cm1 / totalRev : null,
    staffPct:            totalRev > 0 ? s.kitchenStaffCost / totalRev : null,
    cm2,       cm2Pct:   totalRev > 0 ? cm2 / totalRev : null,
    revPerMeal: s.lunchMeals > 0 ? s.lunchRevenue / s.lunchMeals : null,
    cateringEventCount: s.cateringEventCount,
  };
}
type PL = ReturnType<typeof pl>;

const eur = (n: number) => n !== 0 ? fmtEur(n) : "–";
const pct = (n: number | null | undefined) => (n != null) ? fmtPct(n * 100) : "–";
const pad2 = (n: number) => String(n).padStart(2, "0");


interface Col { label: string; from: string; to: string; }

/** Weekly view: Mon–Sun */
function getWeeklyCols(weekStart: string): Col[] {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart + "T12:00:00"); d.setDate(d.getDate() + i);
    const iso = d.toISOString().slice(0, 10);
    return { label: d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" }), from: iso, to: iso };
  });
}

/** Monthly view: one column per week, clamped strictly to 1st–last of month */
function getMonthlyCols(month: string): Col[] {
  const [y, mo] = month.split("-").map(Number);
  const monthFirst = `${month}-01`;
  const monthLast = `${month}-${String(new Date(y, mo, 0).getDate()).padStart(2, "0")}`;
  const cols: Col[] = [];
  const d = new Date(monthFirst + "T12:00:00");
  // Move to Monday of the first week that touches this month
  while (d.getDay() !== 1) d.setDate(d.getDate() - 1);
  while (d.toISOString().slice(0, 10) <= monthLast) {
    const mon = d.toISOString().slice(0, 10);
    const sun = new Date(d); sun.setDate(sun.getDate() + 6);
    // Clamp to month boundaries
    const from = mon < monthFirst ? monthFirst : mon;
    const to = sun.toISOString().slice(0, 10) > monthLast ? monthLast : sun.toISOString().slice(0, 10);
    // Label as date range e.g. "1–6" so there's no ISO week number confusion
    const fromDay = parseInt(from.slice(8));
    const toDay = parseInt(to.slice(8));
    const label = fromDay === toDay ? `${fromDay}` : `${fromDay}–${toDay}`;
    cols.push({ label, from, to });
    d.setDate(d.getDate() + 7);
  }
  return cols;
}

function getYearlyCols(year: number): Col[] {
  return Array.from({ length: 12 }, (_, i) => {
    const mo = i + 1;
    const from = `${year}-${pad2(mo)}-01`;
    const lastDay = new Date(year, mo, 0).getDate();
    const to = `${year}-${pad2(mo)}-${pad2(lastDay)}`;
    return { label: new Date(year, i, 1).toLocaleDateString("en-GB", { month: "short" }), from, to };
  });
}

type RowDef = { label: string; kind: "section" | "val" | "pct" | "eur"; getVal?: (c: PL) => number | null; warnFn?: (c: PL) => boolean; bold?: boolean; sub?: boolean; };
const ROWS: RowDef[] = [
  { label: "REVENUE", kind: "section" },
  { label: "Daily Lunch revenue", kind: "val", getVal: (c) => c.lunchRevenue },
  { label: "Catering revenue", kind: "val", getVal: (c) => c.cateringRevenue },
  { label: "Other revenue", kind: "val", getVal: (c) => c.otherRevenue },
  { label: "Total Revenue", kind: "val", getVal: (c) => c.totalRev, bold: true },
  { label: "COST OF GOODS", kind: "section" },
  { label: "Lunch food cost", kind: "val", getVal: (c) => c.lunchFoodCost },
  { label: "Catering food cost", kind: "val", getVal: (c) => c.cateringFoodCost },
  { label: "Waste", kind: "val", getVal: (c) => c.waste },
  { label: "Total COGS", kind: "val", getVal: (c) => c.totalCOGS, bold: true },
  { label: "   Food cost %", kind: "pct", getVal: (c) => c.fcPct, warnFn: (c) => (c.fcPct ?? 0) > 0.32, sub: true },
  { label: "Gross Margin", kind: "val", getVal: (c) => c.gm, bold: true },
  { label: "   Gross Margin %", kind: "pct", getVal: (c) => c.gmPct, sub: true },
  { label: "DELIVERY & LOGISTICS", kind: "section" },
  { label: "Lunch delivery", kind: "val", getVal: (c) => c.lunchDelivery },
  { label: "Catering delivery", kind: "val", getVal: (c) => c.cateringDelivery },
  { label: "Other Logistics", kind: "val", getVal: (c) => c.logisticsCost },
  { label: "   Delivery %", kind: "pct", getVal: (c) => c.delivPct, sub: true },
  { label: "Payment & Packaging (3%)", kind: "val", getVal: (c) => c.packPay, sub: true },
  { label: "CM1", kind: "val", getVal: (c) => c.cm1, bold: true, warnFn: (c) => c.cm1 < 0 },
  { label: "   CM1 %", kind: "pct", getVal: (c) => c.cm1Pct, sub: true },
  { label: "FIXED COSTS", kind: "section" },
  { label: "Kitchen staff", kind: "val", getVal: (c) => c.kitchenStaffCost },
  { label: "   Staff %", kind: "pct", getVal: (c) => c.staffPct, sub: true },
  { label: "Utilities & rent", kind: "val", getVal: (c) => c.utilitiesRent },
  { label: "CM2 (Operating result)", kind: "val", getVal: (c) => c.cm2, bold: true },
  { label: "   CM2 %", kind: "pct", getVal: (c) => c.cm2Pct, sub: true },
  { label: "KPIS", kind: "section" },
  { label: "Lunch meals", kind: "num" as unknown as "val", getVal: (c) => c.lunchMeals },
  { label: "   Revenue per lunch meal", kind: "eur", getVal: (c) => c.revPerMeal, sub: true },
  { label: "Catering events", kind: "num" as unknown as "val", getVal: (c) => c.cateringEventCount },
  { label: "Marketing cost", kind: "val", getVal: (c) => c.marketingCost },
];

export function Financials() {
  const [period, setPeriod] = useState<Period>("weekly");
  const today = new Date().toISOString().slice(0, 10);
  const [selectedWeek, setSelectedWeek] = useState(() => weekMonday(today));
  const [selectedMonth, setSelectedMonth] = useState(today.slice(0, 7));
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());

  // Compute columns for the selected period
  const cols = useMemo<Col[]>(() => {
    if (period === "weekly") return getWeeklyCols(selectedWeek);
    if (period === "monthly") return getMonthlyCols(selectedMonth);
    return getYearlyCols(selectedYear);
  }, [period, selectedWeek, selectedMonth, selectedYear]);

  // Subscribe to date range covering all columns
  const rangeFrom = cols[0]?.from ?? today;
  const rangeTo = cols[cols.length - 1]?.to ?? today;
  const dayData = useDayEntries(rangeFrom, rangeTo);
  const allExpenses = useAllExpenses();
  const utilityItems = useUtilityItems();
  const employees = useEmployees();

  // Fetch catering events for the same range
  const cateringMonths = useMemo(() => {
    const months = new Set<string>();
    // Iterate by month-start to avoid skipping months in short ranges (e.g. Nov 30 → Dec 6)
    const d = new Date(rangeFrom.slice(0, 7) + "-01T12:00:00");
    const end = new Date(rangeTo.slice(0, 7) + "-01T12:00:00");
    while (d <= end) { months.add(d.toISOString().slice(0, 7)); d.setMonth(d.getMonth() + 1); }
    return [...months];
  }, [rangeFrom, rangeTo]);
  const cateringEvents = useCateringEvents(cateringMonths);

  // Aggregate days into each column
  const colPLs = useMemo<PL[]>(() => {
    if (!dayData) return [];
    return cols.map(({ from, to }) => {
      const days = Object.values(dayData).filter((d) => d.id >= from && d.id <= to);
      const cats = (cateringEvents ?? []).filter((e) => e.date >= from && e.date <= to);
      const exps = (allExpenses ?? []).filter((e) => e.date >= from && e.date <= to);
      return pl(sumDays(days, cats, exps, utilityItems ?? [], employees ?? [], from, to));
    });
  }, [cols, dayData, cateringEvents, allExpenses, utilityItems, employees]);

  // Total column
  const total = useMemo(() => {
    const allDays = Object.values(dayData ?? {}).filter((d) => d.id >= rangeFrom && d.id <= rangeTo);
    const allCats = (cateringEvents ?? []).filter((e) => e.date >= rangeFrom && e.date <= rangeTo);
    const rangeExps = (allExpenses ?? []).filter((e) => e.date >= rangeFrom && e.date <= rangeTo);
    return pl(sumDays(allDays, allCats, rangeExps, utilityItems ?? [], employees ?? [], rangeFrom, rangeTo));
  }, [dayData, cateringEvents, allExpenses, utilityItems, employees, rangeFrom, rangeTo]);

  // ── Excel Export ─────────────────────────────────────────────────────────────
  const exportExcel = () => {
    // Brand colors (ARGB — no #)
    const GREEN   = "FF024930"; // dark green header
    const LIME    = "FFE6FFA9"; // lime section header
    const WHITE   = "FFFFFFFF";
    const RED_FG  = "FFB91C1C";
    const GREEN_FG= "FF15803D";
    const GREY_BG = "FFF8FAFC";

    const wb = XLSX.utils.book_new();
    const colLabels = [...cols.map((c) => c.label), "Total"];
    const allPLs    = [...colPLs, total];

    // Helper to create a styled cell
    const cell = (v: string | number, bold = false, align: "left"|"center"|"right" = "left", bg?: string, fg?: string): XLSX.CellObject => ({
      v,
      t: typeof v === "number" ? "n" : "s",
      s: {
        font: { name: "Arial", sz: 10, bold, color: fg ? { rgb: fg } : undefined },
        fill: bg ? { fgColor: { rgb: bg }, patternType: "solid" } : undefined,
        alignment: { horizontal: align, vertical: "center" },
        border: { bottom: { style: "thin", color: { rgb: "FFE2E8F0" } } },
      },
    });

    const numCell = (v: number | null, bold = false, neg_red = false): XLSX.CellObject => {
      const color = neg_red && v != null && v < 0 ? RED_FG : (neg_red && v != null && v > 0 ? GREEN_FG : undefined);
      return {
        v: v ?? "",
        t: v != null ? "n" : "s",
        z: v != null ? '#,##0.00 "€"' : undefined,
        s: {
          font: { name: "Arial", sz: 10, bold, color: color ? { rgb: color } : undefined },
          alignment: { horizontal: "right" },
          border: { bottom: { style: "thin", color: { rgb: "FFE2E8F0" } } },
        },
      };
    };
    const pctCell = (v: number | null): XLSX.CellObject => ({
      v: v != null ? v : "",
      t: v != null ? "n" : "s",
      z: v != null ? "0.0%" : undefined,
      s: { font: { name: "Arial", sz: 9, color: { rgb: "FF64748B" } }, alignment: { horizontal: "right" }, border: { bottom: { style: "thin", color: { rgb: "FFE2E8F0" } } } },
    });

    // Sheet data
    const rows: XLSX.CellObject[][] = [];

    // Title row
    const titleCols = ["", ...colLabels].map((l, i) =>
      cell(i === 0 ? `Financial RS — ${period === "monthly" ? selectedMonth : period === "weekly" ? selectedWeek : String(selectedYear)}` : l,
           true, i === 0 ? "left" : "center", GREEN, WHITE));
    rows.push(titleCols);

    const sectionRow = (label: string) =>
      ["", ...colLabels].map((_, i) => cell(i === 0 ? label : "", true, "left", LIME));

    const dataRow = (label: string, getV: (p: PL) => number | null, bold = false, pct = false, negRed = false, indent = false) => {
      const lbl = cell((indent ? "   " : "") + label, bold);
      const vals = allPLs.map((p) => pct ? pctCell(getV(p)) : numCell(getV(p), bold, negRed));
      return [lbl, ...vals];
    };

    rows.push(sectionRow("REVENUE"));
    rows.push(dataRow("Daily Lunch revenue", (c) => c.lunchRevenue));
    rows.push(dataRow("Catering revenue", (c) => c.cateringRevenue));
    rows.push(dataRow("Other revenue", (c) => c.otherRevenue));
    rows.push(dataRow("Total Revenue", (c) => c.totalRev, true));
    rows.push(sectionRow("COST OF GOODS"));
    rows.push(dataRow("Lunch food cost", (c) => c.lunchFoodCost));
    rows.push(dataRow("Catering food cost", (c) => c.cateringFoodCost));
    rows.push(dataRow("Waste", (c) => c.waste));
    rows.push(dataRow("Total COGS", (c) => c.totalCOGS, true));
    rows.push(dataRow("Food cost %", (c) => c.fcPct, false, true, false, true));
    rows.push(dataRow("Gross Margin", (c) => c.gm, true));
    rows.push(dataRow("Gross Margin %", (c) => c.gmPct, false, true, false, true));
    rows.push(sectionRow("DELIVERY & LOGISTICS"));
    rows.push(dataRow("Lunch delivery", (c) => c.lunchDelivery));
    rows.push(dataRow("Catering delivery", (c) => c.cateringDelivery));
    rows.push(dataRow("Other Logistics", (c) => c.logisticsCost));
    rows.push(dataRow("Delivery %", (c) => c.delivPct, false, true, false, true));
    rows.push(dataRow("Payment & Packaging (3%)", (c) => c.packPay, false, false, false, true));
    rows.push(dataRow("CM1", (c) => c.cm1, true, false, true));
    rows.push(dataRow("CM1 %", (c) => c.cm1Pct, false, true, false, true));
    rows.push(sectionRow("FIXED COSTS"));
    rows.push(dataRow("Kitchen staff", (c) => c.kitchenStaffCost));
    rows.push(dataRow("Staff %", (c) => c.staffPct, false, true, false, true));
    rows.push(dataRow("Utilities & rent", (c) => c.utilitiesRent));
    rows.push(dataRow("CM2 (Operating result)", (c) => c.cm2, true, false, true));
    rows.push(dataRow("CM2 %", (c) => c.cm2Pct, false, true, false, true));
    rows.push(sectionRow("KPIs"));
    rows.push(dataRow("Lunch meals", (c) => c.lunchMeals));
    rows.push(dataRow("Revenue per lunch meal", (c) => c.revPerMeal, false, false, false, true));
    rows.push(dataRow("Catering events", (c) => c.cateringEventCount));
    rows.push(dataRow("Marketing cost", (c) => c.marketingCost));

    const ws = XLSX.utils.aoa_to_sheet(rows, { cellStyles: true });

    // Column widths
    ws["!cols"] = [{ wch: 32 }, ...colLabels.map(() => ({ wch: 14 }))];

    // Alternate row bg for readability (every other non-section row)
    let dataRowIdx = 0;
    rows.forEach((row, ri) => {
      const isSection = row[0]?.s?.fill?.fgColor?.rgb === LIME.slice(2) || row[0]?.s?.fill?.fgColor?.rgb === LIME;
      if (!isSection && ri > 0) {
        if (dataRowIdx % 2 === 0) {
          row.forEach((_, ci) => {
            const addr = XLSX.utils.encode_cell({ r: ri, c: ci });
            if (ws[addr] && !ws[addr].s?.fill?.fgColor?.rgb) {
              ws[addr].s = { ...(ws[addr].s ?? {}), fill: { fgColor: { rgb: GREY_BG.slice(2) }, patternType: "solid" } };
            }
          });
        }
        dataRowIdx++;
      }
    });

    XLSX.utils.book_append_sheet(wb, ws, "Financial RS");
    const filename = `financial_rs_${period}_${period === "monthly" ? selectedMonth : period === "weekly" ? selectedWeek : String(selectedYear)}.xlsx`;
    XLSX.writeFile(wb, filename, { bookType: "xlsx", cellStyles: true });
  };

  return (
    <div className="mx-auto max-w-full space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Financials RS</h1>
        <p className="text-xs text-muted">Data from Daily Entry</p>

        {/* Excel download */}
        <button
          onClick={exportExcel}
          className="flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors"
        >
          <Download className="h-3.5 w-3.5" />
          Download Excel
        </button>

        {/* Period tabs */}
        <div className="flex rounded-lg border border-line overflow-hidden">
          {(["weekly", "monthly", "yearly"] as Period[]).map((p) => (
            <button key={p} onClick={() => setPeriod(p)}
              className={cn("px-3 py-1.5 text-sm capitalize", period === p ? "bg-brand text-white font-medium" : "text-muted hover:bg-slate-50")}>
              {p}
            </button>
          ))}
        </div>

        {/* Period selector */}
        {period === "weekly" && (
          <input type="date" value={selectedWeek}
            onChange={(e) => setSelectedWeek(weekMonday(e.target.value))}
            className="border border-line rounded-lg px-2 py-1.5 text-sm focus:border-brand outline-none" />
        )}
        {period === "monthly" && (
          <input type="month" value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="border border-line rounded-lg px-2 py-1.5 text-sm focus:border-brand outline-none" />
        )}
        {period === "yearly" && (
          <select value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))}
            className="border border-line rounded-lg px-2 py-1.5 text-sm focus:border-brand outline-none">
            {[2025, 2026, 2027].map((y) => <option key={y}>{y}</option>)}
          </select>
        )}
      </div>

      {/* Legend */}
      <div className="flex gap-4 text-xs text-muted flex-wrap">
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded bg-bad" /> CM2 negative</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded bg-good" /> CM2 positive</span>
        <span className="flex items-center gap-1"><span className="text-warn font-bold">⚠</span> Food cost &gt;32%</span>
        <span>Packaging = 3% of revenue</span>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className="sticky left-0 z-10 bg-surface px-4 py-2.5 text-left w-48 text-xs font-semibold text-muted">Row</th>
              {cols.map((col, i) => (
                <th key={i} className="min-w-[100px] px-3 py-2.5 text-right text-xs">
                  <div className="font-bold text-brand">{col.label}</div>
                  {colPLs[i] && colPLs[i].totalRev === 0 && <div className="text-[10px] text-muted italic font-normal">no data</div>}
                </th>
              ))}
              <th className="min-w-[110px] px-3 py-2.5 text-right text-xs font-bold text-brand border-l border-line">Total</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row, ri) => {
              if (row.kind === "section") {
                return (
                  <tr key={ri} className="bg-brand">
                    <td className="sticky left-0 bg-brand px-4 py-1.5 text-[11px] font-bold tracking-widest uppercase text-white" colSpan={cols.length + 2}>{row.label}</td>
                  </tr>
                );
              }
              return (
                <tr key={ri} className={cn("border-b border-line hover:bg-slate-50", row.sub && "bg-slate-50/50")}>
                  <td className={cn("sticky left-0 px-4 py-1.5 text-xs bg-surface font-medium", row.sub && "bg-slate-50/50 text-muted pl-6")}>
                    {row.label}
                  </td>
                  {cols.map((_, ci) => {
                    const c = colPLs[ci];
                    if (!c) return <td key={ci} className="px-3 py-1.5 text-right text-muted">–</td>;
                    return <Cell key={ci} row={row} c={c} />;
                  })}
                  <td className={cn("px-3 py-1.5 text-right border-l border-line", row.bold ? "font-bold" : "")}>
                    <CellVal row={row} c={total} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function Cell({ row, c }: { row: RowDef; c: PL }) {
  return <td className={cn("tabular px-3 py-1.5 text-right", row.bold ? "font-semibold" : "")}><CellVal row={row} c={c} /></td>;
}

function CellVal({ row, c }: { row: RowDef; c: PL }) {
  const raw = row.getVal?.(c);
  const isWarn = row.warnFn?.(c);
  const isCm2 = row.label.startsWith("CM2 (");
  const isCm1 = row.label === "CM1";

  if (row.kind === "pct") {
    const display = typeof raw === "number" ? pct(raw) : "–";
    return <span className={cn(isWarn ? "text-warn font-bold" : "text-muted text-xs")}>{display}</span>;
  }
  if (row.kind === "eur") {
    return <span className="text-muted text-xs">{typeof raw === "number" && raw > 0 ? fmtEur(raw) : "–"}</span>;
  }
  // Plain number — no € symbol (e.g. meal count)
  if ((row.kind as string) === "num") {
    const n = typeof raw === "number" ? raw : 0;
    return <span className="text-muted">{n > 0 ? n.toLocaleString("de-DE") : "–"}</span>;
  }
  const n = typeof raw === "number" ? raw : 0;
  return (
    <span className={cn(
      isCm2 ? (n < 0 ? "text-bad" : n > 0 ? "text-good" : "") : "",
      isCm1 && n < 0 ? "text-warn" : "",
      row.label === "Total Revenue" ? "text-brand" : "",
      isWarn && !isCm2 && !isCm1 ? "text-warn" : "",
    )}>
      {eur(n)}
    </span>
  );
}
