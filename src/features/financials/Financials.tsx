/**
 * Financials RS — P&L aggregated from daily entries.
 * View: Weekly (7 days) | Monthly (weeks in a month) | Yearly (months in a year)
 */
import { useMemo, useState } from "react";
import ExcelJS from "exceljs";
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
  const s = { lunchRevenue: 0, cateringRevenue: 0, otherRevenue: 0, lunchFoodCost: 0, cateringFoodCost: 0, marketingFoodCost: 0, waste: 0, lunchDelivery: 0, cateringDelivery: 0, logisticsCost: 0, marketingLogisticsCost: 0, kitchenStaffCost: 0, utilitiesRent: 0, marketingCost: 0, lunchMeals: 0, cateringEventCount: 0 };
  // Sum DayEntry fields — totalDelivery in DayEntry maps to lunchDelivery here
  days.forEach((d) => {
    s.lunchRevenue          += v((d as unknown as Record<string,number>).lunchRevenue);
    s.cateringRevenue       += v((d as unknown as Record<string,number>).cateringRevenue);
    s.otherRevenue          += v((d as unknown as Record<string,number>).otherRevenue);
    s.lunchFoodCost         += v((d as unknown as Record<string,number>).lunchFoodCost);
    s.cateringFoodCost      += v((d as unknown as Record<string,number>).cateringFoodCost);
    s.marketingFoodCost     += v((d as unknown as Record<string,number>).marketingFoodCost);
    s.waste                 += v((d as unknown as Record<string,number>).waste);
    s.lunchDelivery         += v((d as unknown as Record<string,number>).totalDelivery); // DayEntry.totalDelivery = lunch only
    s.logisticsCost         += v((d as unknown as Record<string,number>).logisticsCost);
    s.marketingLogisticsCost+= v((d as unknown as Record<string,number>).marketingLogisticsCost);
    // kitchenStaffCost + utilitiesRent: always computed from employee/utility tables below — never from DayEntry
    s.marketingCost         += v((d as unknown as Record<string,number>).marketingCost);
    s.lunchMeals            += v((d as unknown as Record<string,number>).lunchMeals);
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
  // Lunch delivery from expenses = invoice total − catering's share − marketing logistics (same logic as Daily Entry auto-fill)
  if (s.lunchDelivery === 0 && (fuelTotal + logDelivery) > 0)
    s.lunchDelivery = Math.max(0, Math.round((fuelTotal + logDelivery - s.cateringDelivery - s.marketingLogisticsCost) * 100) / 100);
  if (s.logisticsCost === 0 && logOther > 0) s.logisticsCost = Math.round(logOther * 100) / 100;

  // Utilities: always computed from utility table — never from DayEntry.
  // Each item only applies from its own createdAt month onwards, prorated by Mon–Fri days.
  {
    const colMonth = from.slice(0, 7);
    const activeTotal = utilityItems
      .filter((u) => (u.createdAt ?? "").slice(0, 7) <= colMonth)
      .reduce((acc, u) => acc + u.monthlyCharge, 0);
    const monthWorkDays = workingDaysInMonth(colMonth);
    if (activeTotal > 0 && monthWorkDays > 0) {
      const colWorkDays = workingDaysBetween(from, to);
      s.utilitiesRent = Math.round((activeTotal / monthWorkDays) * colWorkDays * 100) / 100;
    }
  }

  // Kitchen staff: always computed from Employees table — never from DayEntry.
  {
    const kitchenStaff = employees.filter((e) => (e.employeeRole ?? "kitchen") === "kitchen");
    const total = kitchenStaff.reduce((acc, e) => acc + effectiveSalary(e, from, to), 0);
    s.kitchenStaffCost = Math.round(total * 100) / 100;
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
  const totalCOGS = s.lunchFoodCost + s.cateringFoodCost + s.marketingFoodCost + s.waste;
  const gm        = totalRev - totalCOGS;
  const packPay   = totalRev * PACK_RATE;
  const delivTot  = s.lunchDelivery + s.cateringDelivery + s.logisticsCost + s.marketingLogisticsCost;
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
  { label: "Marketing food cost", kind: "val", getVal: (c) => c.marketingFoodCost || null },
  { label: "Waste", kind: "val", getVal: (c) => c.waste },
  { label: "Total COGS", kind: "val", getVal: (c) => c.totalCOGS, bold: true },
  { label: "   Food cost %", kind: "pct", getVal: (c) => c.fcPct, warnFn: (c) => (c.fcPct ?? 0) > 0.32, sub: true },
  { label: "Gross Margin", kind: "val", getVal: (c) => c.gm, bold: true },
  { label: "   Gross Margin %", kind: "pct", getVal: (c) => c.gmPct, sub: true },
  { label: "DELIVERY & LOGISTICS", kind: "section" },
  { label: "Lunch delivery", kind: "val", getVal: (c) => c.lunchDelivery },
  { label: "Catering delivery", kind: "val", getVal: (c) => c.cateringDelivery },
  { label: "Other Logistics", kind: "val", getVal: (c) => c.logisticsCost },
  { label: "Marketing logistics", kind: "val", getVal: (c) => c.marketingLogisticsCost || null },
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

  // For the Excel export we always want at least the last 2 full months of data,
  // so extend the data-loading range to 2 months back from today.
  const twoMonthsAgoFrom = useMemo(() => {
    const d = new Date(today + "T12:00:00"); d.setMonth(d.getMonth() - 2); d.setDate(1);
    return d.toISOString().slice(0, 10);
  }, [today]);
  const dataFrom = twoMonthsAgoFrom < rangeFrom ? twoMonthsAgoFrom : rangeFrom;

  const dayData = useDayEntries(dataFrom, rangeTo);
  const allExpenses = useAllExpenses();
  const utilityItems = useUtilityItems();
  const employees = useEmployees();

  // Fetch catering events for the full data range (UI view + 2-month export range)
  const cateringMonths = useMemo(() => {
    const months = new Set<string>();
    const d = new Date(dataFrom.slice(0, 7) + "-01T12:00:00");
    const end = new Date(rangeTo.slice(0, 7) + "-01T12:00:00");
    while (d <= end) { months.add(d.toISOString().slice(0, 7)); d.setMonth(d.getMonth() + 1); }
    return [...months];
  }, [dataFrom, rangeTo]);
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

  // ── Excel Export — ExcelJS (community edition writes real cell styles) ──────
  const exportExcel = async () => {
    // ── Color palette — ARGB format: FF + RRGGBB ───────────────────────────
    const SEC_FG = "FFFFFFFF";   // white text on all section headers
    const INP_BG = "FFFFF7CC";   // yellow fill — user input rows
    const INP_FG = "FF0000FF";   // blue text — user input rows
    const CAT_FG = "FF008000";   // green text — catering-auto rows
    const TOT_FG = "FF000000";   // black bold — total rows
    const PCT_FG = "FF6B7280";   // gray — percentage rows
    const BLK_FG = "FF000000";   // black — regular formula rows

    // Section accent colors — each section gets its own header + total tint
    const C_REV  = { h: "FF1A5276", t: "FFD6EAF8", tFg: "FF0D2D54" }; // Navy  — Revenue
    const C_COGS = { h: "FF922B21", t: "FFFADBD8", tFg: "FF5B1A15" }; // Red   — COGS
    const C_DELV = { h: "FF784212", t: "FFFDEBD0", tFg: "FF5D3209" }; // Amber — Delivery
    const C_FIX  = { h: "FF4A235A", t: "FFE8DAEF", tFg: "FF2C1538" }; // Purple— Fixed Costs
    const C_KPI  = { h: "FF1E8449", t: "FFD5F5E3", tFg: "FF145A32" }; // Green — KPIs

    // Key computed metric highlights
    const GM_BG  = "FFA8D8B9"; // Gross Margin — medium mint
    const CM1_BG = "FF82C99F"; // CM1 — medium green
    const CM2_BG = "FFAED6F1"; // CM2 — steel blue

    // Ultra-pale data row tints — one per section
    const C_REV_ROW  = "FFEBF5FB"; // very light blue
    const C_COGS_ROW = "FFFEF2F1"; // very light red/pink
    const C_DELV_ROW = "FFFEF9EF"; // very light amber
    const C_FIX_ROW  = "FFF5EEF8"; // very light purple
    const C_KPI_ROW  = "FFEBF7EF"; // very light green

    // Legacy alias used in weekly sheet helper (re-mapped below)
    const SEC_BG = C_REV.h;
    const TOT_BG = C_REV.t;

    const wb = new ExcelJS.Workbook();
    // Recalculate all formulas when the file is opened in Excel
    wb.calcProperties = { fullCalcOnLoad: true };

    // ── Build export columns: last 2 full months (weekly view) ──────────────
    // Always exports ~8-10 week columns regardless of the UI period selector.
    const prevMonthStr = (() => {
      const d = new Date(today + "T12:00:00"); d.setMonth(d.getMonth() - 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    })();
    const thisMonthStr = today.slice(0, 7);
    const exportCols2: Col[] = [...getMonthlyCols(prevMonthStr), ...getMonthlyCols(thisMonthStr)];

    // Compute P&L for each export column using already-loaded data
    const exportPLs2: PL[] = exportCols2.map(({ from, to }) => {
      const days = Object.values(dayData ?? {}).filter((d) => d.id >= from && d.id <= to);
      const cats = (cateringEvents ?? []).filter((e) => e.date >= from && e.date <= to);
      const exps = (allExpenses ?? []).filter((e) => e.date >= from && e.date <= to);
      return pl(sumDays(days, cats, exps, utilityItems ?? [], employees ?? [], from, to));
    });
    const exp2From = exportCols2[0].from, exp2To = exportCols2[exportCols2.length - 1].to;
    const exp2Total = pl(sumDays(
      Object.values(dayData ?? {}).filter((d) => d.id >= exp2From && d.id <= exp2To),
      (cateringEvents ?? []).filter((e) => e.date >= exp2From && e.date <= exp2To),
      (allExpenses ?? []).filter((e) => e.date >= exp2From && e.date <= exp2To),
      utilityItems ?? [], employees ?? [], exp2From, exp2To,
    ));

    // Use 2-month export data for the main Financials RS sheet
    const cols2 = exportCols2, colPLs2 = exportPLs2, total2 = exp2Total;

    const N = colPLs2.length;
    const dataFirstCol = 1;          // 0-based: col 0=label, 1..N=data, N+1=Total, N+2=Avg
    const totalColIdx  = dataFirstCol + N;

    // 0-based index → Excel column letter (A, B, …, Z, AA, …)
    const C = (i: number) =>
      i < 26 ? String.fromCharCode(65 + i)
             : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + i % 26);

    const sumFml = (r: number) => `SUM(${C(dataFirstCol)}${r}:${C(totalColIdx - 1)}${r})`;
    const avgFml = (r: number) => N > 0 ? `${C(totalColIdx)}${r}/${N}` : `${C(totalColIdx)}${r}`;
    // Percentage formula: =IF(denRow<>0, numRow/denRow, 0) — no leading =
    const pctFml = (col: number, numRow: number, denRow: number) =>
      `IF(${C(col)}${denRow}<>0,${C(col)}${numRow}/${C(col)}${denRow},0)`;

    const EUR = '#,##0.00 "€"';
    const INT = "#,##0";

    // ── Cell descriptor ────────────────────────────────────────────────────
    type CD = {
      text?: string | number | null;
      formula?: string;        // WITHOUT leading =
      result?: number | null;
      numFmt?: string;
      font: { bold?: boolean; argb: string };
      fill?: { argb: string };
      align: "left" | "right" | "center";
    };

    // Apply a CD to an ExcelJS cell
    const applyCD = (cell: ExcelJS.Cell, d: CD) => {
      if (d.formula) {
        cell.value = { formula: d.formula, result: d.result ?? 0 };
        if (d.numFmt) cell.numFmt = d.numFmt;
      } else {
        cell.value = d.text ?? null;
        if (d.numFmt) cell.numFmt = d.numFmt;
      }
      cell.font   = { name: "Arial", size: 10, bold: d.font.bold, color: { argb: d.font.argb } };
      if (d.fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: d.fill.argb } };
      cell.alignment = { horizontal: d.align, vertical: "middle" };
      cell.border = {
        bottom: { style: "thin",  color: { argb: "FFE2E8F0" } },
        right:  { style: "hair",  color: { argb: "FFD1D5DB" } },
      };
    };

    // ── Cell factories ────────────────────────────────────────────────────
    const lbl    = (t: string, bold = false): CD => ({ text: t, font: { argb: BLK_FG, bold }, align: "left" });
    const lblTot = (t: string, bg = TOT_BG, fg = TOT_FG): CD => ({ text: t, font: { argb: fg, bold: true }, fill: { argb: bg }, align: "left" });
    const hdr    = (t: string | number): CD => ({ text: t, font: { argb: INP_FG, bold: true }, fill: { argb: INP_BG }, align: "center" });
    const sec    = (t: string, bg = SEC_BG): CD => ({ text: t, font: { argb: SEC_FG, bold: true }, fill: { argb: bg }, align: "left" });
    const inp    = (v: number | null): CD => ({ text: v, font: { argb: INP_FG }, fill: { argb: INP_BG }, align: "right", numFmt: EUR });
    const cat    = (v: number | null): CD => ({ text: v, font: { argb: CAT_FG }, align: "right", numFmt: EUR });
    const totV   = (v: number | null, f?: string, bg = TOT_BG): CD => f
      ? ({ formula: f.replace(/^=/, ""), result: v, font: { argb: TOT_FG, bold: true }, fill: { argb: bg }, align: "right", numFmt: EUR })
      : ({ text: v, font: { argb: TOT_FG, bold: true }, fill: { argb: bg }, align: "right", numFmt: EUR });
    // pctV: use real Excel number format so formula bar shows the formula, not a string
    const pctV   = (v: number | null, f?: string): CD => f
      ? ({ formula: f, result: v, font: { argb: PCT_FG }, align: "right", numFmt: "0.0%" })
      : ({ text: v, font: { argb: PCT_FG }, align: "right", numFmt: "0.0%" });
    const blk    = (v: number | null, f?: string): CD => f
      ? ({ formula: f.replace(/^=/, ""), result: v, font: { argb: BLK_FG }, align: "right", numFmt: EUR })
      : ({ text: v, font: { argb: BLK_FG }, align: "right", numFmt: EUR });
    const catI   = (v: number | null): CD => ({ text: v, font: { argb: CAT_FG }, align: "right", numFmt: INT });
    const emp    = (): CD => ({ text: null, font: { argb: BLK_FG }, align: "left" });
    // Tinted data row factories — add bg to normal rows within a section
    const lblR   = (t: string, bg: string): CD => ({ text: t, font: { argb: BLK_FG }, fill: { argb: bg }, align: "left" });
    const inpR   = (v: number | null, bg: string): CD => ({ text: v, font: { argb: INP_FG }, fill: { argb: bg }, align: "right", numFmt: EUR });
    const blkR   = (v: number | null, f: string | undefined, bg: string): CD => f
      ? ({ formula: f.replace(/^=/, ""), result: v, font: { argb: BLK_FG }, fill: { argb: bg }, align: "right", numFmt: EUR })
      : ({ text: v, font: { argb: BLK_FG }, fill: { argb: bg }, align: "right", numFmt: EUR });
    const catR   = (v: number | null, bg: string): CD => ({ text: v, font: { argb: CAT_FG }, fill: { argb: bg }, align: "right", numFmt: EUR });
    const pctR   = (v: number | null, f: string | undefined, bg: string): CD => f
      ? ({ formula: f, result: v, font: { argb: PCT_FG }, fill: { argb: bg }, align: "right", numFmt: "0.0%" })
      : ({ text: v, font: { argb: PCT_FG }, fill: { argb: bg }, align: "right", numFmt: "0.0%" });

    // Convenience alias (old name in the weekly sheet builders)
    const tot = totV;

    // ── Write rows helper ─────────────────────────────────────────────────
    const writeRows = (ws: ExcelJS.Worksheet, rows: CD[][], colWidths: number[]) => {
      rows.forEach((row, ri) => {
        const r = ri + 1;
        ws.getRow(r).height = ri === 0 ? 22 : ri === 1 ? 20 : 18;
        row.forEach((d, ci) => applyCD(ws.getCell(r, ci + 1), d));
      });
      ws.columns = colWidths.map((w) => ({ width: w }));
    };

    const rows: CD[][] = [];
    const ER = () => rows.length + 1;

    // ─── Row 1: Title ───
    rows.push([
      lbl(`BELLA & BONA  ·  Remscheid Site Numbers`, true),
      ...cols2.map((c) => hdr(c.label)),
      hdr("Total"), hdr("Avg / wk"),
    ]);

    // ─── Row 2: Period (Month/Week label) ───
    const periodViewLabel = `Weekly P&L — ${prevMonthStr}  →  ${thisMonthStr}  (last 2 months)`;
    rows.push([
      { text: periodViewLabel, font: { argb: SEC_FG, bold: true }, fill: { argb: SEC_BG }, align: "left" } as CD,
      ...Array(N + 2).fill(null).map(() => ({ text: null, font: { argb: SEC_FG }, fill: { argb: SEC_BG }, align: "left" } as CD)),
    ]);

    // ─── Row 3: empty ───
    rows.push(Array(N + 3).fill(null).map(() => emp()));

    // ─── REVENUE ───
    rows.push([sec("REVENUE", C_REV.h), ...Array(N + 2).fill(null).map(() => sec("", C_REV.h))]);
    // Row 5: Lunch revenue   (Excel row ER() = 5)
    const R_LR = ER();
    rows.push([lblR("Daily Lunch revenue (net)", C_REV_ROW), ...colPLs2.map((p) => inpR(p.lunchRevenue, C_REV_ROW)), tot(total2.lunchRevenue, sumFml(R_LR), C_REV.t), blkR(total2.lunchRevenue / N || null, avgFml(R_LR), C_REV_ROW)]);
    // Row 6: Catering revenue
    const R_CR = ER();
    rows.push([lblR("Catering revenue (net)", C_REV_ROW), ...colPLs2.map((p) => catR(p.cateringRevenue, C_REV_ROW)), tot(total2.cateringRevenue, sumFml(R_CR), C_REV.t), blkR(total2.cateringRevenue / N || null, avgFml(R_CR), C_REV_ROW)]);
    // Row 7: Other revenue
    const R_OR = ER();
    rows.push([lbl("Other revenue"), ...colPLs2.map((p) => inp(p.otherRevenue)), tot(total2.otherRevenue, sumFml(R_OR)), blk(total2.otherRevenue / N || null, avgFml(R_OR))]);
    // Row 8: Total Revenue
    const R_TR = ER();
    rows.push([
      lblTot("Total Revenue", C_REV.t),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs2[i].totalRev, `=${C(col)}${R_LR}+${C(col)}${R_CR}+${C(col)}${R_OR}`, C_REV.t);
      }),
      tot(total2.totalRev, sumFml(R_TR), C_REV.t),
      tot(total2.totalRev / N || null, avgFml(R_TR), C_REV.t),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));

    // ─── COST OF GOODS ───
    rows.push([sec("COST OF GOODS", C_COGS.h), ...Array(N + 2).fill(null).map(() => sec("", C_COGS.h))]);
    const R_LFC = ER();
    rows.push([lblR("Daily Lunch food cost", C_COGS_ROW), ...colPLs2.map((p) => inpR(p.lunchFoodCost, C_COGS_ROW)), tot(total2.lunchFoodCost, sumFml(R_LFC), C_COGS.t), blkR(total2.lunchFoodCost / N || null, avgFml(R_LFC), C_COGS_ROW)]);
    const R_CFC = ER();
    rows.push([lblR("Catering food cost", C_COGS_ROW), ...colPLs2.map((p) => catR(p.cateringFoodCost, C_COGS_ROW)), tot(total2.cateringFoodCost, sumFml(R_CFC), C_COGS.t), blkR(total2.cateringFoodCost / N || null, avgFml(R_CFC), C_COGS_ROW)]);
    const R_MFC = ER();
    rows.push([lblR("Marketing food cost", C_COGS_ROW), ...colPLs2.map((p) => inpR(p.marketingFoodCost || null, C_COGS_ROW)), tot(total2.marketingFoodCost, sumFml(R_MFC), C_COGS.t), blkR(total2.marketingFoodCost / N || null, avgFml(R_MFC), C_COGS_ROW)]);
    const R_WA = ER();
    rows.push([lblR("Waste", C_COGS_ROW), ...colPLs2.map((p) => inpR(p.waste, C_COGS_ROW)), tot(total2.waste, sumFml(R_WA), C_COGS.t), blkR(total2.waste / N || null, avgFml(R_WA), C_COGS_ROW)]);
    const R_TC = ER();
    rows.push([
      lblTot("Total COGS", C_COGS.t),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs2[i].totalCOGS, `=${C(col)}${R_LFC}+${C(col)}${R_CFC}+${C(col)}${R_MFC}+${C(col)}${R_WA}`, C_COGS.t);
      }),
      tot(total2.totalCOGS, sumFml(R_TC), C_COGS.t),
      tot(total2.totalCOGS / N || null, avgFml(R_TC), C_COGS.t),
    ]);
    rows.push([
      lblR("   Food cost % of revenue", C_COGS_ROW),
      ...Array.from({ length: N }, (_, i) => pctR(colPLs2[i].fcPct, pctFml(dataFirstCol + i, R_TC, R_TR), C_COGS_ROW)),
      pctR(total2.fcPct, pctFml(totalColIdx, R_TC, R_TR), C_COGS_ROW),
      pctR(total2.fcPct, undefined, C_COGS_ROW),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));
    const R_GM = ER();
    rows.push([
      lblTot("Gross Margin", GM_BG),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs2[i].gm, `=${C(col)}${R_TR}-${C(col)}${R_TC}`, GM_BG);
      }),
      tot(total2.gm, `=${C(totalColIdx)}${R_TR}-${C(totalColIdx)}${R_TC}`, GM_BG),
      tot(total2.gm / N || null, avgFml(R_GM), GM_BG),
    ]);
    rows.push([
      lblR("   % of revenue", "FFEAF7ED"),
      ...Array.from({ length: N }, (_, i) => pctR(colPLs2[i].gmPct, pctFml(dataFirstCol + i, R_GM, R_TR), "FFEAF7ED")),
      pctR(total2.gmPct, pctFml(totalColIdx, R_GM, R_TR), "FFEAF7ED"),
      pctR(total2.gmPct, undefined, "FFEAF7ED"),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));

    // ─── DELIVERY & LOGISTICS ───
    rows.push([sec("DELIVERY & LOGISTICS", C_DELV.h), ...Array(N + 2).fill(null).map(() => sec("", C_DELV.h))]);
    const R_LD = ER();
    rows.push([lblR("Delivery cost – Daily Lunch", C_DELV_ROW), ...colPLs2.map((p) => inpR(p.lunchDelivery, C_DELV_ROW)), tot(total2.lunchDelivery, sumFml(R_LD), C_DELV.t), blkR(total2.lunchDelivery / N || null, avgFml(R_LD), C_DELV_ROW)]);
    const R_CD = ER();
    rows.push([lblR("Delivery cost – Catering", C_DELV_ROW), ...colPLs2.map((p) => catR(p.cateringDelivery, C_DELV_ROW)), tot(total2.cateringDelivery, sumFml(R_CD), C_DELV.t), blkR(total2.cateringDelivery / N || null, avgFml(R_CD), C_DELV_ROW)]);
    const R_OL = ER();
    rows.push([lblR("Other Logistics", C_DELV_ROW), ...colPLs2.map((p) => blkR(p.logisticsCost, undefined, C_DELV_ROW)), tot(total2.logisticsCost, sumFml(R_OL), C_DELV.t), blkR(total2.logisticsCost / N || null, avgFml(R_OL), C_DELV_ROW)]);
    const R_ML2 = ER();
    rows.push([lblR("Marketing logistics cost", C_DELV_ROW), ...colPLs2.map((p) => inpR(p.marketingLogisticsCost || null, C_DELV_ROW)), tot(total2.marketingLogisticsCost, sumFml(R_ML2), C_DELV.t), blkR(total2.marketingLogisticsCost / N || null, avgFml(R_ML2), C_DELV_ROW)]);
    const R_TD = ER();
    rows.push([
      lblTot("Total Delivery", C_DELV.t),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs2[i].delivTot, `=${C(col)}${R_LD}+${C(col)}${R_CD}+${C(col)}${R_OL}+${C(col)}${R_ML2}`, C_DELV.t);
      }),
      tot(total2.delivTot, sumFml(R_TD), C_DELV.t),
      tot(total2.delivTot / N || null, avgFml(R_TD), C_DELV.t),
    ]);
    rows.push([
      lblR("   % of revenue", C_DELV_ROW),
      ...Array.from({ length: N }, (_, i) => pctR(colPLs2[i].delivPct, pctFml(dataFirstCol + i, R_TD, R_TR), C_DELV_ROW)),
      pctR(total2.delivPct, pctFml(totalColIdx, R_TD, R_TR), C_DELV_ROW),
      pctR(total2.delivPct, undefined, C_DELV_ROW),
    ]);
    const R_PP = ER();
    rows.push([
      lblR("Payment & Packaging (3%)", C_DELV_ROW),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return blkR(colPLs2[i].packPay, `=${C(col)}${R_TR}*0.03`, C_DELV_ROW);
      }),
      blkR(total2.packPay, `=${C(totalColIdx)}${R_TR}*0.03`, C_DELV_ROW),
      blkR(total2.packPay / N || null, avgFml(R_PP), C_DELV_ROW),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));
    const R_CM1 = ER();
    rows.push([
      lblTot("CM1", CM1_BG),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs2[i].cm1, `=${C(col)}${R_GM}-${C(col)}${R_TD}-${C(col)}${R_PP}`, CM1_BG);
      }),
      tot(total2.cm1, `=${C(totalColIdx)}${R_GM}-${C(totalColIdx)}${R_TD}-${C(totalColIdx)}${R_PP}`, CM1_BG),
      tot(total2.cm1 / N || null, avgFml(R_CM1), CM1_BG),
    ]);
    rows.push([
      lblR("   % of revenue", "FFD5EAF7"),
      ...Array.from({ length: N }, (_, i) => pctR(colPLs2[i].cm1Pct, pctFml(dataFirstCol + i, R_CM1, R_TR), "FFD5EAF7")),
      pctR(total2.cm1Pct, pctFml(totalColIdx, R_CM1, R_TR), "FFD5EAF7"),
      pctR(total2.cm1Pct, undefined, "FFD5EAF7"),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));

    // ─── FIXED COSTS ───
    rows.push([sec("FIXED COSTS", C_FIX.h), ...Array(N + 2).fill(null).map(() => sec("", C_FIX.h))]);
    const R_KS = ER();
    rows.push([lblR("Kitchen cost (staff)", C_FIX_ROW), ...colPLs2.map((p) => blkR(p.kitchenStaffCost, undefined, C_FIX_ROW)), tot(total2.kitchenStaffCost, sumFml(R_KS), C_FIX.t), blkR(total2.kitchenStaffCost / N || null, avgFml(R_KS), C_FIX_ROW)]);
    rows.push([
      lblR("   % of revenue", C_FIX_ROW),
      ...Array.from({ length: N }, (_, i) => pctR(colPLs2[i].staffPct, pctFml(dataFirstCol + i, R_KS, R_TR), C_FIX_ROW)),
      pctR(total2.staffPct, pctFml(totalColIdx, R_KS, R_TR), C_FIX_ROW),
      pctR(total2.staffPct, undefined, C_FIX_ROW),
    ]);
    const R_UR = ER();
    rows.push([lblR("Utilities & rent / leasing", C_FIX_ROW), ...colPLs2.map((p) => blkR(p.utilitiesRent, undefined, C_FIX_ROW)), tot(total2.utilitiesRent, sumFml(R_UR), C_FIX.t), blkR(total2.utilitiesRent / N || null, avgFml(R_UR), C_FIX_ROW)]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));
    const R_CM2 = ER();
    rows.push([
      lblTot("CM2", CM2_BG),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs2[i].cm2, `=${C(col)}${R_CM1}-${C(col)}${R_KS}-${C(col)}${R_UR}`, CM2_BG);
      }),
      tot(total2.cm2, `=${C(totalColIdx)}${R_CM1}-${C(totalColIdx)}${R_KS}-${C(totalColIdx)}${R_UR}`, CM2_BG),
      tot(total2.cm2 / N || null, avgFml(R_CM2), CM2_BG),
    ]);
    rows.push([
      lblR("   % of revenue", "FFD6EEF9"),
      ...Array.from({ length: N }, (_, i) => pctR(colPLs2[i].cm2Pct, pctFml(dataFirstCol + i, R_CM2, R_TR), "FFD6EEF9")),
      pctR(total2.cm2Pct, pctFml(totalColIdx, R_CM2, R_TR), "FFD6EEF9"),
      pctR(total2.cm2Pct, undefined, "FFD6EEF9"),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));

    // ─── KPIs ───
    rows.push([sec("KPIs", C_KPI.h), ...Array(N + 2).fill(null).map(() => sec("", C_KPI.h))]);
    const R_ML = ER();
    rows.push([lblR("Lunch meals delivered", C_KPI_ROW), ...colPLs2.map((p) => inpR(p.lunchMeals ? p.lunchMeals : null, C_KPI_ROW)), tot(total2.lunchMeals || null, sumFml(R_ML), C_KPI.t), blkR(total2.lunchMeals / N || null, avgFml(R_ML), C_KPI_ROW)]);
    rows.push([
      lblR("   Revenue per lunch meal", C_KPI_ROW),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return blkR(colPLs2[i].revPerMeal, `=IF(${C(col)}${R_ML}<>0,${C(col)}${R_LR}/${C(col)}${R_ML},0)`, C_KPI_ROW);
      }),
      blkR(total2.revPerMeal, `=IF(${C(totalColIdx)}${R_ML}<>0,${C(totalColIdx)}${R_LR}/${C(totalColIdx)}${R_ML},0)`, C_KPI_ROW),
      blkR(total2.revPerMeal || null, undefined, C_KPI_ROW),
    ]);
    const R_CE = ER();
    rows.push([lblR("Catering events", C_KPI_ROW), ...colPLs2.map((p) => catR(p.cateringEventCount, C_KPI_ROW)), tot(total2.cateringEventCount || null, sumFml(R_CE), C_KPI.t), blkR(total2.cateringEventCount / N || null, avgFml(R_CE), C_KPI_ROW)]);
    const R_MC = ER();
    rows.push([lblR("Marketing Cost", C_KPI_ROW), ...colPLs2.map((p) => blkR(p.marketingCost || null, undefined, C_KPI_ROW)), tot(total2.marketingCost || null, sumFml(R_MC), C_KPI.t), blkR(total2.marketingCost / N || null, avgFml(R_MC), C_KPI_ROW)]);

    // ─── Write Financials RS sheet ───
    const ws1 = wb.addWorksheet("Financials RS");
    writeRows(ws1, rows, [36, ...Array(N).fill(14), 14, 12]);

    // ── Weekly Summary sheet — always added, Mon–Sat single column ──────────
    {
      // Mon–Sat range for the selected week
      const wSat = new Date(selectedWeek + "T12:00:00"); wSat.setDate(wSat.getDate() + 5);
      const weekSat = wSat.toISOString().slice(0, 10);
      const wDays  = Object.values(dayData ?? {}).filter((d) => d.id >= selectedWeek && d.id <= weekSat);
      const wCats  = (cateringEvents ?? []).filter((e) => e.date >= selectedWeek && e.date <= weekSat);
      const wExps  = (allExpenses ?? []).filter((e) => e.date >= selectedWeek && e.date <= weekSat);
      const w = pl(sumDays(wDays, wCats, wExps, utilityItems ?? [], employees ?? [], selectedWeek, weekSat));

      const wRows: CD[][] = [];
      const WER = () => wRows.length + 1;
      const D = "B";

      const wSec  = (t: string) => [sec(t), { ...sec(""), text: null } as CD];
      const wInp  = (label: string, v: number | null) => [lbl(label), inp(v)];
      const wCat  = (label: string, v: number | null) => [lbl(label), cat(v)];
      const wBlk  = (label: string, v: number | null, f?: string) => [lbl(label), blk(v, f)];
      const wTot  = (label: string, v: number | null, f?: string) => [lblTot(label), tot(v, f)];
      const wPct  = (label: string, v: number | null, f?: string) => [lbl(label), pctV(v, f)];
      const wCatI = (label: string, v: number | null) => [lbl(label), catI(v)];
      const wEmp  = () => [emp(), emp()];
      const f = (r: number) => `${D}${r}`;

      // ── Title rows ──
      const weekLabel = `${selectedWeek}  →  ${weekSat}  (Mon – Sat)`;
      wRows.push([
        { text: "BELLA & BONA  ·  Remscheid  —  Weekly P&L", font: { argb: SEC_FG, bold: true }, fill: { argb: SEC_BG }, align: "left" } as CD,
        { text: null, font: { argb: SEC_FG }, fill: { argb: SEC_BG }, align: "left" } as CD,
      ]);
      wRows.push([
        { text: weekLabel, font: { argb: BLK_FG, bold: true }, align: "left" } as CD,
        { text: "Week total2", font: { argb: INP_FG, bold: true }, fill: { argb: INP_BG }, align: "center" } as CD,
      ]);
      wRows.push(wEmp());

      // ── REVENUE ──
      wRows.push(wSec("REVENUE"));
      const W_LR = WER(); wRows.push(wInp("Daily Lunch revenue (net)", w.lunchRevenue));
      const W_CR = WER(); wRows.push(wCat("Catering revenue (net)", w.cateringRevenue));
      const W_OR = WER(); wRows.push(wInp("Other revenue", w.otherRevenue));
      const W_TR = WER(); wRows.push(wTot("Total Revenue", w.totalRev, `=${f(W_LR)}+${f(W_CR)}+${f(W_OR)}`));
      wRows.push(wEmp());

      // ── COST OF GOODS ──
      wRows.push(wSec("COST OF GOODS"));
      const W_LFC = WER(); wRows.push(wInp("Daily Lunch food cost", w.lunchFoodCost));
      const W_CFC = WER(); wRows.push(wCat("Catering food cost", w.cateringFoodCost));
      const W_WA  = WER(); wRows.push(wInp("Waste", w.waste));
      const W_TC  = WER(); wRows.push(wTot("Total COGS", w.totalCOGS, `=${f(W_LFC)}+${f(W_CFC)}+${f(W_WA)}`));
      wRows.push(wPct("   Food cost % of revenue", w.fcPct, `IF(${f(W_TR)}<>0,${f(W_TC)}/${f(W_TR)},0)`));
      wRows.push(wEmp());
      const W_GM  = WER(); wRows.push(wTot("Gross Margin", w.gm, `=${f(W_TR)}-${f(W_TC)}`));
      wRows.push(wPct("   % of revenue", w.gmPct, `IF(${f(W_TR)}<>0,${f(W_GM)}/${f(W_TR)},0)`));
      wRows.push(wEmp());

      // ── DELIVERY & LOGISTICS ──
      wRows.push(wSec("DELIVERY & LOGISTICS"));
      const W_LD  = WER(); wRows.push(wInp("Delivery cost – Daily Lunch", w.lunchDelivery));
      const W_CD  = WER(); wRows.push(wCat("Delivery cost – Catering", w.cateringDelivery));
      const W_OL  = WER(); wRows.push(wBlk("Other Logistics", w.logisticsCost));
      const W_TD  = WER(); wRows.push(wTot("Total Delivery", w.delivTot, `=${f(W_LD)}+${f(W_CD)}+${f(W_OL)}`));
      wRows.push(wPct("   % of revenue", w.delivPct, `IF(${f(W_TR)}<>0,${f(W_TD)}/${f(W_TR)},0)`));
      const W_PP  = WER(); wRows.push(wBlk("Payment & Packaging (3%)", w.packPay, `=${f(W_TR)}*0.03`));
      wRows.push(wEmp());
      const W_CM1 = WER(); wRows.push(wTot("CM1", w.cm1, `=${f(W_GM)}-${f(W_TD)}-${f(W_PP)}`));
      wRows.push(wPct("   % of revenue", w.cm1Pct, `IF(${f(W_TR)}<>0,${f(W_CM1)}/${f(W_TR)},0)`));
      wRows.push(wEmp());

      // ── FIXED COSTS ──
      wRows.push(wSec("FIXED COSTS"));
      const W_KS  = WER(); wRows.push(wBlk("Kitchen cost (staff)", w.kitchenStaffCost));
      wRows.push(wPct("   % of revenue", w.staffPct, `IF(${f(W_TR)}<>0,${f(W_KS)}/${f(W_TR)},0)`));
      const W_UR  = WER(); wRows.push(wBlk("Utilities & rent / leasing", w.utilitiesRent));
      wRows.push(wEmp());
      const W_CM2 = WER(); void W_CM2; wRows.push(wTot("CM2 (Operating result)", w.cm2, `=${f(W_CM1)}-${f(W_KS)}-${f(W_UR)}`));
      wRows.push(wPct("   % of revenue", w.cm2Pct, `IF(${f(W_TR)}<>0,${f(W_CM1)}/${f(W_TR)},0)`));
      wRows.push(wEmp());

      // ── KPIs ──
      wRows.push(wSec("KPIs"));
      const W_ML  = WER(); wRows.push(wInp("Lunch meals delivered", w.lunchMeals || null));
      wRows.push(wBlk("   Revenue per lunch meal", w.revPerMeal, `=IF(${f(W_ML)}<>0,${f(W_LR)}/${f(W_ML)},0)`));
      wRows.push(wCatI("Catering events", w.cateringEventCount || null));
      wRows.push(wBlk("Marketing Cost", w.marketingCost || null));

      // ── Write Weekly Summary sheet ──
      const ws2 = wb.addWorksheet("Weekly Summary");
      writeRows(ws2, wRows, [36, 18]);
    }

    // ── Download ──
    const periodLabel = period === "monthly" ? selectedMonth : period === "weekly" ? selectedWeek : String(selectedYear);
    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `financial_rs_${period}_${periodLabel}.xlsx`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-full space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Financials RS</h1>
        <p className="text-xs text-muted">Data from Daily Entry</p>

        {/* Excel download */}
        <button
          onClick={() => { exportExcel().catch(console.error); }}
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
