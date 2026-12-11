/**
 * Financials RS — P&L aggregated from daily entries.
 * View: Weekly (7 days) | Monthly (weeks in a month) | Yearly (months in a year)
 */
import { useMemo, useState } from "react";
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

  return (
    <div className="mx-auto max-w-full space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Financials RS</h1>
        <p className="text-xs text-muted">Data from Daily Entry</p>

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
