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
    // kitchenStaffCost + utilitiesRent: always computed from employee/utility tables below — never from DayEntry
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

  // ── Excel Export — same format as Numbers_Remscheid.xlsx ──────────────────
  const exportExcel = () => {
    // Exact colors from Numbers_Remscheid.xlsx
    const SEC_BG  = "14532D"; // dark green section header fill
    const SEC_FG  = "FFFFFF"; // white text on section header
    const INP_BG  = "FFF7CC"; // yellow fill — user input rows
    const INP_FG  = "0000FF"; // blue text — user input rows
    const CAT_FG  = "008000"; // green text — catering-auto rows
    const TOT_BG  = "D9F99D"; // lime fill — total / computed bold rows
    const TOT_FG  = "000000"; // black bold — total rows
    const PCT_FG  = "6B7280"; // gray — percentage / sub rows
    const BLK_FG  = "000000"; // black — regular formula rows

    const wb = XLSX.utils.book_new();
    const N = colPLs.length; // number of period columns
    // Columns: A=label, B..B+N-1=data, B+N=Total, B+N+1=Avg/wk
    const dataFirstCol = 1;          // 0-based index of first data col
    const totalColIdx  = dataFirstCol + N;
    void totalColIdx; // used in formula strings

    // Convert 0-based col index to Excel letter
    const C = (idx: number) => XLSX.utils.encode_col(idx);
    // Build Sum formula across all data cols for a given 1-based Excel row
    const sumFml = (excelRow: number) =>
      `=SUM(${C(dataFirstCol)}${excelRow}:${C(totalColIdx - 1)}${excelRow})`;
    // Avg formula = Total / N
    const avgFml = (excelRow: number) =>
      N > 0 ? `=${C(totalColIdx)}${excelRow}/${N}` : `=${C(totalColIdx)}${excelRow}`;
    // Pct formula: cellA / cellB (same col, different rows)
    const pctFml = (col: number, numRow: number, denRow: number) =>
      `=IF(${C(col)}${denRow}<>0,${C(col)}${numRow}/${C(col)}${denRow},0)`;

    type CS = { font?: object; fill?: object; alignment?: object };
    const baseFont = { name: "Arial", sz: 10 };

    const mk = (v: string | number | null, s: CS, f?: string, numFmt?: string): XLSX.CellObject => ({
      v: v ?? "",
      t: typeof v === "number" ? "n" : "s",
      ...(f ? { f, v: v ?? 0, t: "n" } : {}),
      ...(numFmt ? { z: numFmt } : {}),
      s: {
        ...s,
        numFmt,
        border: {
          bottom: { style: "thin", color: { rgb: "E2E8F0" } },
          right: { style: "hair", color: { rgb: "D1D5DB" } },
        },
      },
    });

    const eur  = '#,##0.00 "€"';
    // pctF not used — pct cells are pre-formatted as strings
    const intF = "#,##0";

    // --- Cell factories ---
    const lbl    = (t: string, bold = false) => mk(t, { font: { ...baseFont, bold }, alignment: { horizontal: "left", vertical: "center" } });
    // Total-row label: same lime fill as the data cells, bold black — matches Numbers_Remscheid.xlsx
    const lblTot = (t: string) => mk(t, { font: { ...baseFont, bold: true, color: { rgb: TOT_FG } }, fill: { fgColor: { rgb: TOT_BG }, patternType: "solid" }, alignment: { horizontal: "left", vertical: "center" } });
    const hdr  = (t: string | number) => mk(t, { font: { ...baseFont, bold: true, color: { rgb: INP_FG } }, fill: { fgColor: { rgb: INP_BG }, patternType: "solid" }, alignment: { horizontal: "center", vertical: "center" } }, undefined, typeof t === "number" ? "DD/MM/YYYY" : undefined);
    const sec  = (t: string) => mk(t, { font: { ...baseFont, bold: true, color: { rgb: SEC_FG } }, fill: { fgColor: { rgb: SEC_BG }, patternType: "solid" }, alignment: { horizontal: "left", vertical: "center" } });
    const inp  = (v: number | null) => mk(v, { font: { ...baseFont, color: { rgb: INP_FG } }, fill: { fgColor: { rgb: INP_BG }, patternType: "solid" }, alignment: { horizontal: "right" } }, undefined, eur);
    const cat  = (v: number | null) => mk(v, { font: { ...baseFont, color: { rgb: CAT_FG } }, alignment: { horizontal: "right" } }, undefined, eur);
    const tot  = (v: number | null, f?: string) => mk(v, { font: { ...baseFont, bold: true, color: { rgb: TOT_FG } }, fill: { fgColor: { rgb: TOT_BG }, patternType: "solid" }, alignment: { horizontal: "right" } }, f, eur);
    // pct: store as pre-formatted string "72.2%" — works in all Excel versions without numFmt support
    const pctV = (v: number | null, _f?: string): XLSX.CellObject => ({
      v: v != null ? `${(v * 100).toFixed(1)}%` : "",
      t: "s",
      s: { font: { ...baseFont, color: { rgb: PCT_FG } }, alignment: { horizontal: "right" } },
    });
    const blk  = (v: number | null, f?: string) => mk(v, { font: { ...baseFont, color: { rgb: BLK_FG } }, alignment: { horizontal: "right" } }, f, eur);
    const catI = (v: number | null) => mk(v, { font: { ...baseFont, color: { rgb: CAT_FG } }, alignment: { horizontal: "right" } }, undefined, intF);
    const emp  = () => mk("", {});

    // --- Row builder helpers ---
    // For each period column, plus Total (SUM formula) and Avg (/N formula)
    // "type" controls cell factory for data cols; Total and Avg always use tot/pctV/blk

    const rows: XLSX.CellObject[][] = [];
    // Track current Excel row number (1-based = rows.length + 1 after push)
    const ER = () => rows.length + 1; // Excel row number for the NEXT row to be pushed

    // ─── Row 1: Title ───
    rows.push([
      lbl(`BELLA & BONA  ·  Remscheid Site Numbers`, true),
      ...cols.map((c) => hdr(c.label)),
      hdr("Total"), hdr(`Avg / ${period === "yearly" ? "mo" : "wk"}`),
    ]);

    // ─── Row 2: Period (Month/Week label) ───
    rows.push([
      mk(`${period.charAt(0).toUpperCase() + period.slice(1)} view — ${period === "monthly" ? selectedMonth : period === "weekly" ? selectedWeek : String(selectedYear)}`,
        { font: { ...baseFont, bold: true, color: { rgb: SEC_FG } }, fill: { fgColor: { rgb: SEC_BG }, patternType: "solid" }, alignment: { horizontal: "left" } }),
      ...Array(N + 2).fill(null).map(() => mk("", { fill: { fgColor: { rgb: SEC_BG }, patternType: "solid" } })),
    ]);

    // ─── Row 3: empty ───
    rows.push(Array(N + 3).fill(null).map(() => emp()));

    // ─── REVENUE ───
    rows.push([sec("REVENUE"), ...Array(N + 2).fill(null).map(() => sec(""))]);
    // Row 5: Lunch revenue   (Excel row ER() = 5)
    const R_LR = ER();
    rows.push([lbl("Daily Lunch revenue (net)"), ...colPLs.map((p) => inp(p.lunchRevenue)), tot(total.lunchRevenue, sumFml(R_LR)), blk(total.lunchRevenue / N || null, avgFml(R_LR))]);
    // Row 6: Catering revenue
    const R_CR = ER();
    rows.push([lbl("Catering revenue (net)"), ...colPLs.map((p) => cat(p.cateringRevenue)), tot(total.cateringRevenue, sumFml(R_CR)), blk(total.cateringRevenue / N || null, avgFml(R_CR))]);
    // Row 7: Other revenue
    const R_OR = ER();
    rows.push([lbl("Other revenue"), ...colPLs.map((p) => inp(p.otherRevenue)), tot(total.otherRevenue, sumFml(R_OR)), blk(total.otherRevenue / N || null, avgFml(R_OR))]);
    // Row 8: Total Revenue
    const R_TR = ER();
    rows.push([
      lblTot("Total Revenue"),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs[i].totalRev, `=${C(col)}${R_LR}+${C(col)}${R_CR}+${C(col)}${R_OR}`);
      }),
      tot(total.totalRev, sumFml(R_TR)),
      tot(total.totalRev / N || null, avgFml(R_TR)),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));

    // ─── COST OF GOODS ───
    rows.push([sec("COST OF GOODS"), ...Array(N + 2).fill(null).map(() => sec(""))]);
    const R_LFC = ER();
    rows.push([lbl("Daily Lunch food cost"), ...colPLs.map((p) => inp(p.lunchFoodCost)), tot(total.lunchFoodCost, sumFml(R_LFC)), blk(total.lunchFoodCost / N || null, avgFml(R_LFC))]);
    const R_CFC = ER();
    rows.push([lbl("Catering food cost"), ...colPLs.map((p) => cat(p.cateringFoodCost)), tot(total.cateringFoodCost, sumFml(R_CFC)), blk(total.cateringFoodCost / N || null, avgFml(R_CFC))]);
    const R_WA = ER();
    rows.push([lbl("Waste"), ...colPLs.map((p) => inp(p.waste)), tot(total.waste, sumFml(R_WA)), blk(total.waste / N || null, avgFml(R_WA))]);
    const R_TC = ER();
    rows.push([
      lblTot("Total COGS"),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs[i].totalCOGS, `=${C(col)}${R_LFC}+${C(col)}${R_CFC}+${C(col)}${R_WA}`);
      }),
      tot(total.totalCOGS, sumFml(R_TC)),
      tot(total.totalCOGS / N || null, avgFml(R_TC)),
    ]);
    rows.push([
      lbl("   Food cost % of revenue"),
      ...Array.from({ length: N }, (_, i) => pctV(colPLs[i].fcPct, pctFml(dataFirstCol + i, R_TC, R_TR))),
      pctV(total.fcPct, pctFml(totalColIdx, R_TC, R_TR)),
      pctV(total.fcPct, pctFml(totalColIdx, R_TC, R_TR)),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));
    const R_GM = ER();
    rows.push([
      lblTot("Gross Margin"),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs[i].gm, `=${C(col)}${R_TR}-${C(col)}${R_TC}`);
      }),
      tot(total.gm, `=${C(totalColIdx)}${R_TR}-${C(totalColIdx)}${R_TC}`),
      tot(total.gm / N || null, avgFml(R_GM)),
    ]);
    rows.push([
      lbl("   % of revenue"),
      ...Array.from({ length: N }, (_, i) => pctV(colPLs[i].gmPct, pctFml(dataFirstCol + i, R_GM, R_TR))),
      pctV(total.gmPct, pctFml(totalColIdx, R_GM, R_TR)),
      pctV(total.gmPct, pctFml(totalColIdx, R_GM, R_TR)),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));

    // ─── DELIVERY & LOGISTICS ───
    rows.push([sec("DELIVERY & LOGISTICS"), ...Array(N + 2).fill(null).map(() => sec(""))]);
    const R_LD = ER();
    rows.push([lbl("Delivery cost – Daily Lunch"), ...colPLs.map((p) => inp(p.lunchDelivery)), tot(total.lunchDelivery, sumFml(R_LD)), blk(total.lunchDelivery / N || null, avgFml(R_LD))]);
    const R_CD = ER();
    rows.push([lbl("Delivery cost – Catering"), ...colPLs.map((p) => cat(p.cateringDelivery)), tot(total.cateringDelivery, sumFml(R_CD)), blk(total.cateringDelivery / N || null, avgFml(R_CD))]);
    const R_OL = ER();
    rows.push([lbl("Other Logistics"), ...colPLs.map((p) => blk(p.logisticsCost)), tot(total.logisticsCost, sumFml(R_OL)), blk(total.logisticsCost / N || null, avgFml(R_OL))]);
    const R_TD = ER();
    rows.push([
      lblTot("Total Delivery"),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs[i].delivTot, `=${C(col)}${R_LD}+${C(col)}${R_CD}+${C(col)}${R_OL}`);
      }),
      tot(total.delivTot, sumFml(R_TD)),
      tot(total.delivTot / N || null, avgFml(R_TD)),
    ]);
    rows.push([
      lbl("   % of revenue"),
      ...Array.from({ length: N }, (_, i) => pctV(colPLs[i].delivPct, pctFml(dataFirstCol + i, R_TD, R_TR))),
      pctV(total.delivPct, pctFml(totalColIdx, R_TD, R_TR)),
      pctV(total.delivPct, pctFml(totalColIdx, R_TD, R_TR)),
    ]);
    const R_PP = ER();
    rows.push([
      lbl("Payment & Packaging (3%)"),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return blk(colPLs[i].packPay, `=${C(col)}${R_TR}*0.03`);
      }),
      blk(total.packPay, `=${C(totalColIdx)}${R_TR}*0.03`),
      blk(total.packPay / N || null, avgFml(R_PP)),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));
    const R_CM1 = ER();
    rows.push([
      lblTot("CM1"),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs[i].cm1, `=${C(col)}${R_GM}-${C(col)}${R_TD}-${C(col)}${R_PP}`);
      }),
      tot(total.cm1, `=${C(totalColIdx)}${R_GM}-${C(totalColIdx)}${R_TD}-${C(totalColIdx)}${R_PP}`),
      tot(total.cm1 / N || null, avgFml(R_CM1)),
    ]);
    rows.push([
      lbl("   % of revenue"),
      ...Array.from({ length: N }, (_, i) => pctV(colPLs[i].cm1Pct, pctFml(dataFirstCol + i, R_CM1, R_TR))),
      pctV(total.cm1Pct, pctFml(totalColIdx, R_CM1, R_TR)),
      pctV(total.cm1Pct, pctFml(totalColIdx, R_CM1, R_TR)),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));

    // ─── FIXED COSTS ───
    rows.push([sec("FIXED COSTS"), ...Array(N + 2).fill(null).map(() => sec(""))]);
    const R_KS = ER();
    rows.push([lbl("Kitchen cost (staff)"), ...colPLs.map((p) => blk(p.kitchenStaffCost)), tot(total.kitchenStaffCost, sumFml(R_KS)), blk(total.kitchenStaffCost / N || null, avgFml(R_KS))]);
    rows.push([
      lbl("   % of revenue"),
      ...Array.from({ length: N }, (_, i) => pctV(colPLs[i].staffPct, pctFml(dataFirstCol + i, R_KS, R_TR))),
      pctV(total.staffPct, pctFml(totalColIdx, R_KS, R_TR)),
      pctV(total.staffPct, pctFml(totalColIdx, R_KS, R_TR)),
    ]);
    const R_UR = ER();
    rows.push([lbl("Utilities & rent / leasing"), ...colPLs.map((p) => blk(p.utilitiesRent)), tot(total.utilitiesRent, sumFml(R_UR)), blk(total.utilitiesRent / N || null, avgFml(R_UR))]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));
    const R_CM2 = ER();
    rows.push([
      lblTot("CM2"),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return tot(colPLs[i].cm2, `=${C(col)}${R_CM1}-${C(col)}${R_KS}-${C(col)}${R_UR}`);
      }),
      tot(total.cm2, `=${C(totalColIdx)}${R_CM1}-${C(totalColIdx)}${R_KS}-${C(totalColIdx)}${R_UR}`),
      tot(total.cm2 / N || null, avgFml(R_CM2)),
    ]);
    rows.push([
      lbl("   % of revenue"),
      ...Array.from({ length: N }, (_, i) => pctV(colPLs[i].cm2Pct, pctFml(dataFirstCol + i, R_CM2, R_TR))),
      pctV(total.cm2Pct, pctFml(totalColIdx, R_CM2, R_TR)),
      pctV(total.cm2Pct, pctFml(totalColIdx, R_CM2, R_TR)),
    ]);
    rows.push(Array(N + 3).fill(null).map(() => emp()));

    // ─── KPIs ───
    rows.push([sec("KPIs"), ...Array(N + 2).fill(null).map(() => sec(""))]);
    const R_ML = ER();
    rows.push([lbl("Lunch meals delivered"), ...colPLs.map((p) => inp(p.lunchMeals ? p.lunchMeals : null)), tot(total.lunchMeals || null, sumFml(R_ML)), blk(total.lunchMeals / N || null, avgFml(R_ML))]);
    rows.push([
      lbl("   Revenue per lunch meal"),
      ...Array.from({ length: N }, (_, i) => {
        const col = dataFirstCol + i;
        return blk(colPLs[i].revPerMeal, `=IF(${C(col)}${R_ML}<>0,${C(col)}${R_LR}/${C(col)}${R_ML},0)`);
      }),
      blk(total.revPerMeal, `=IF(${C(totalColIdx)}${R_ML}<>0,${C(totalColIdx)}${R_LR}/${C(totalColIdx)}${R_ML},0)`),
      blk(total.revPerMeal || null),
    ]);
    const R_CE = ER();
    rows.push([lbl("Catering events"), ...colPLs.map((p) => catI(p.cateringEventCount)), tot(total.cateringEventCount || null, sumFml(R_CE)), blk(total.cateringEventCount / N || null, avgFml(R_CE))]);
    const R_MC = ER();
    rows.push([lbl("Marketing Cost"), ...colPLs.map((p) => blk(p.marketingCost || null)), tot(total.marketingCost || null, sumFml(R_MC)), blk(total.marketingCost / N || null, avgFml(R_MC))]);

    // ─── Build sheet ───
    // Write cells directly — aoa_to_sheet strips custom z/s properties
    const ws: XLSX.WorkSheet = {};
    rows.forEach((row, ri) => {
      row.forEach((cell, ci) => {
        ws[XLSX.utils.encode_cell({ r: ri, c: ci })] = cell;
      });
    });
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: (rows[0]?.length ?? 1) - 1 } });
    ws["!cols"] = [
      { wch: 36 },
      ...Array(N).fill({ wch: 14 }),
      { wch: 14 },
      { wch: 12 },
    ];
    ws["!rows"] = [{ hpt: 22 }, { hpt: 20 }, ...Array(rows.length - 2).fill({ hpt: 18 })];

    XLSX.utils.book_append_sheet(wb, ws, "Financials RS");

    // ── Weekly Summary sheet — always added, Mon–Sat single column ──────────
    {
      // Mon–Sat range for the selected week
      const wSat = new Date(selectedWeek + "T12:00:00"); wSat.setDate(wSat.getDate() + 5);
      const weekSat = wSat.toISOString().slice(0, 10);
      const wDays  = Object.values(dayData ?? {}).filter((d) => d.id >= selectedWeek && d.id <= weekSat);
      const wCats  = (cateringEvents ?? []).filter((e) => e.date >= selectedWeek && e.date <= weekSat);
      const wExps  = (allExpenses ?? []).filter((e) => e.date >= selectedWeek && e.date <= weekSat);
      const w = pl(sumDays(wDays, wCats, wExps, utilityItems ?? [], employees ?? [], selectedWeek, weekSat));

      const wRows: XLSX.CellObject[][] = [];
      const WER = () => wRows.length + 1;   // 1-based Excel row for NEXT push
      const D = "B";                         // data column letter

      // Helpers reusing same style factories (mk/sec/lbl/inp/cat/tot/pctV/blk/catI/emp from outer scope)
      const wSec  = (t: string) => [sec(t),  mk("", { font: { ...baseFont, bold: true, color: { rgb: SEC_FG } }, fill: { fgColor: { rgb: SEC_BG }, patternType: "solid" } })];
      const wInp  = (label: string, v: number | null) => [lbl(label), inp(v)];
      const wCat  = (label: string, v: number | null) => [lbl(label), cat(v)];
      const wBlk  = (label: string, v: number | null, f?: string) => [lbl(label), blk(v, f)];
      const wTot  = (label: string, v: number | null, f?: string) => [lblTot(label), tot(v, f)];
      const wPct  = (label: string, v: number | null, f?: string) => [lbl(label), pctV(v, f)];
      const wCatI = (label: string, v: number | null) => [lbl(label), mk(v, { font: { ...baseFont, color: { rgb: CAT_FG } }, alignment: { horizontal: "right" } }, undefined, intF)];
      const wEmp  = () => [emp(), emp()];
      const f = (r: number) => `${D}${r}`;  // e.g. "B5"

      // ── Title rows ──
      const weekLabel = `${selectedWeek}  →  ${weekSat}  (Mon – Sat)`;
      wRows.push([
        mk("BELLA & BONA  ·  Remscheid  —  Weekly P&L", { font: { ...baseFont, bold: true, color: { rgb: SEC_FG } }, fill: { fgColor: { rgb: SEC_BG }, patternType: "solid" }, alignment: { horizontal: "left" } }),
        mk("", { fill: { fgColor: { rgb: SEC_BG }, patternType: "solid" } }),
      ]);
      wRows.push([
        mk(weekLabel, { font: { ...baseFont, bold: true }, alignment: { horizontal: "left" } }),
        mk("Week total", { font: { ...baseFont, bold: true, color: { rgb: INP_FG } }, fill: { fgColor: { rgb: INP_BG }, patternType: "solid" }, alignment: { horizontal: "center" } }),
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
      wRows.push(wPct("   Food cost % of revenue", w.fcPct, `=IF(${f(W_TR)}<>0,${f(W_TC)}/${f(W_TR)},0)`));
      wRows.push(wEmp());
      const W_GM  = WER(); wRows.push(wTot("Gross Margin", w.gm, `=${f(W_TR)}-${f(W_TC)}`));
      wRows.push(wPct("   % of revenue", w.gmPct, `=IF(${f(W_TR)}<>0,${f(W_GM)}/${f(W_TR)},0)`));
      wRows.push(wEmp());

      // ── DELIVERY & LOGISTICS ──
      wRows.push(wSec("DELIVERY & LOGISTICS"));
      const W_LD  = WER(); wRows.push(wInp("Delivery cost – Daily Lunch", w.lunchDelivery));
      const W_CD  = WER(); wRows.push(wCat("Delivery cost – Catering", w.cateringDelivery));
      const W_OL  = WER(); wRows.push(wBlk("Other Logistics", w.logisticsCost));
      const W_TD  = WER(); wRows.push(wTot("Total Delivery", w.delivTot, `=${f(W_LD)}+${f(W_CD)}+${f(W_OL)}`));
      wRows.push(wPct("   % of revenue", w.delivPct, `=IF(${f(W_TR)}<>0,${f(W_TD)}/${f(W_TR)},0)`));
      const W_PP  = WER(); wRows.push(wBlk("Payment & Packaging (3%)", w.packPay, `=${f(W_TR)}*0.03`));
      wRows.push(wEmp());
      const W_CM1 = WER(); wRows.push(wTot("CM1", w.cm1, `=${f(W_GM)}-${f(W_TD)}-${f(W_PP)}`));
      wRows.push(wPct("   % of revenue", w.cm1Pct, `=IF(${f(W_TR)}<>0,${f(W_CM1)}/${f(W_TR)},0)`));
      wRows.push(wEmp());

      // ── FIXED COSTS ──
      wRows.push(wSec("FIXED COSTS"));
      const W_KS  = WER(); wRows.push(wBlk("Kitchen cost (staff)", w.kitchenStaffCost));
      wRows.push(wPct("   % of revenue", w.staffPct, `=IF(${f(W_TR)}<>0,${f(W_KS)}/${f(W_TR)},0)`));
      const W_UR  = WER(); wRows.push(wBlk("Utilities & rent / leasing", w.utilitiesRent));
      wRows.push(wEmp());
      const W_CM2 = WER(); wRows.push(wTot("CM2 (Operating result)", w.cm2, `=${f(W_CM1)}-${f(W_KS)}-${f(W_UR)}`));
      wRows.push(wPct("   % of revenue", w.cm2Pct, `=IF(${f(W_TR)}<>0,${f(W_CM2)}/${f(W_TR)},0)`));
      wRows.push(wEmp());

      // ── KPIs ──
      wRows.push(wSec("KPIs"));
      const W_ML  = WER(); wRows.push(wInp("Lunch meals delivered", w.lunchMeals || null));
      wRows.push(wBlk("   Revenue per lunch meal", w.revPerMeal, `=IF(${f(W_ML)}<>0,${f(W_LR)}/${f(W_ML)},0)`));
      wRows.push(wCatI("Catering events", w.cateringEventCount || null));
      wRows.push(wBlk("Marketing Cost", w.marketingCost || null));

      // ── Build Weekly sheet ──
      const wsW: XLSX.WorkSheet = {};
      wRows.forEach((row, ri) => row.forEach((cell, ci) => { wsW[XLSX.utils.encode_cell({ r: ri, c: ci })] = cell; }));
      wsW["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: wRows.length - 1, c: 1 } });
      wsW["!cols"] = [{ wch: 36 }, { wch: 18 }];
      wsW["!rows"] = [{ hpt: 22 }, { hpt: 20 }, ...Array(wRows.length - 2).fill({ hpt: 18 })];
      XLSX.utils.book_append_sheet(wb, wsW, "Weekly Summary");
    }

    const periodLabel = period === "monthly" ? selectedMonth : period === "weekly" ? selectedWeek : String(selectedYear);
    XLSX.writeFile(wb, `financial_rs_${period}_${periodLabel}.xlsx`, { bookType: "xlsx", cellStyles: true });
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
