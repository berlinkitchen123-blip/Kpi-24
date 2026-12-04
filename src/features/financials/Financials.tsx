/**
 * Financials RS — Weekly P&L, matches Numbers_Remscheid.xlsx "Financials RS" tab.
 * Data is entered in the Weekly Entry form and auto-displayed here.
 */
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Card } from "@/components/ui";
import { useWeekEntries } from "@/hooks/useLive";
import { cn, fmtEur, fmtPct } from "@/lib/format";
import { lastMondays, weekLabel } from "@/lib/kpi";
import type { WeekEntry } from "@/types";

const PACK_RATE = 0.03;
const WEEKS = 6;
const v = (n: number | undefined) => n ?? 0;

function calcPL(w: Partial<WeekEntry>) {
  const lunchRev = v(w.lunchRevenue), catRev = v(w.cateringRevenue), otherRev = v(w.otherRevenue);
  const totalRev = lunchRev + catRev + otherRev;
  const lunchFC = v(w.lunchFoodCost), catFC = v(w.cateringFoodCost), waste = v(w.waste);
  const totalCOGS = lunchFC + catFC + waste;
  const grossMargin = totalRev - totalCOGS;
  const delivery = v(w.totalDelivery), logistics = v(w.logisticsCost);
  const packPay = totalRev * PACK_RATE;
  const cm1 = grossMargin - delivery - logistics - packPay;
  const staff = v(w.kitchenStaffCost), util = v(w.utilitiesRent);
  const cm2 = cm1 - staff - util;
  const meals = v(w.lunchMeals);
  return {
    lunchRev, catRev, otherRev, totalRev,
    lunchFC, catFC, waste, totalCOGS,
    foodCostPct: totalRev > 0 ? totalCOGS / totalRev : null,
    grossMargin, grossMarginPct: totalRev > 0 ? grossMargin / totalRev : null,
    delivery, logistics, deliveryPct: totalRev > 0 ? (delivery + logistics) / totalRev : null,
    packPay, packPct: totalRev > 0 ? packPay / totalRev : null,
    cm1, cm1Pct: totalRev > 0 ? cm1 / totalRev : null,
    staff, staffPct: totalRev > 0 ? staff / totalRev : null,
    util, cm2, cm2Pct: totalRev > 0 ? cm2 / totalRev : null,
    meals, revPerMeal: meals > 0 ? totalRev / meals : null,
    marketing: v(w.marketingCost),
  };
}

type Calc = ReturnType<typeof calcPL>;

const eur = (n: number) => n !== 0 ? fmtEur(n) : "–";
const pct = (n: number | null) => n !== null ? fmtPct(n * 100) : "–";

type RowKind = "section" | "value" | "pct" | "divider";
interface Row { label: string; kind: RowKind; get?: (c: Calc) => number | null; warn?: (c: Calc) => boolean; bold?: boolean; color?: "brand" | "good" | "bad" | "warn"; sub?: boolean; }

const ROWS: Row[] = [
  { label: "REVENUE", kind: "section" },
  { label: "Daily Lunch revenue", kind: "value", get: (c) => c.lunchRev },
  { label: "Catering revenue", kind: "value", get: (c) => c.catRev },
  { label: "Other revenue", kind: "value", get: (c) => c.otherRev },
  { label: "Total Revenue", kind: "value", get: (c) => c.totalRev, bold: true, color: "brand" },
  { label: "COST OF GOODS", kind: "section" },
  { label: "Daily Lunch food cost", kind: "value", get: (c) => c.lunchFC },
  { label: "Catering food cost", kind: "value", get: (c) => c.catFC },
  { label: "Waste", kind: "value", get: (c) => c.waste },
  { label: "Total COGS", kind: "value", get: (c) => c.totalCOGS, bold: true },
  { label: "   Food cost % of revenue", kind: "pct", get: (c) => c.foodCostPct, warn: (c) => (c.foodCostPct ?? 0) > 0.32, sub: true },
  { label: "Gross Margin", kind: "value", get: (c) => c.grossMargin, bold: true },
  { label: "   Gross Margin %", kind: "pct", get: (c) => c.grossMarginPct, sub: true },
  { label: "DELIVERY & LOGISTICS", kind: "section" },
  { label: "Total Delivery cost", kind: "value", get: (c) => c.delivery },
  { label: "Other Logistics", kind: "value", get: (c) => c.logistics },
  { label: "   Delivery % of revenue", kind: "pct", get: (c) => c.deliveryPct, sub: true },
  { label: "Payment & Packaging (3%)", kind: "value", get: (c) => c.packPay, sub: true },
  { label: "CM1 (after delivery)", kind: "value", get: (c) => c.cm1, bold: true, warn: (c) => c.cm1 < 0 },
  { label: "   CM1 %", kind: "pct", get: (c) => c.cm1Pct, sub: true },
  { label: "FIXED COSTS", kind: "section" },
  { label: "Kitchen staff cost", kind: "value", get: (c) => c.staff },
  { label: "   Staff % of revenue", kind: "pct", get: (c) => c.staffPct, sub: true },
  { label: "Utilities & rent / leasing", kind: "value", get: (c) => c.util },
  { label: "CM2 (Operating result)", kind: "value", get: (c) => c.cm2, bold: true, color: "dynamic" as unknown as "brand" },
  { label: "   CM2 %", kind: "pct", get: (c) => c.cm2Pct, sub: true },
  { label: "KPIS", kind: "section" },
  { label: "Lunch meals delivered", kind: "value", get: (c) => c.meals },
  { label: "   Revenue per meal", kind: "pct", get: (c) => c.revPerMeal, sub: true },
  { label: "Marketing cost", kind: "value", get: (c) => c.marketing },
];

export function Financials() {
  const [offset, setOffset] = useState(0);
  const mondays = useMemo(() => {
    const all = lastMondays(WEEKS + offset);
    return all.slice(0, WEEKS);
  }, [offset]);

  const weekData = useWeekEntries(mondays);
  const calcs = useMemo(() => {
    const out: Record<string, Calc> = {};
    mondays.forEach((m) => { out[m] = calcPL(weekData?.[m] ?? {}); });
    return out;
  }, [mondays, weekData]);

  return (
    <div className="mx-auto max-w-full space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Financials RS</h1>
        <p className="text-xs text-muted mr-2">Data entered in <strong>Weekly Entry</strong> tab</p>
        <div className="flex items-center gap-1">
          <Button size="icon" variant="outline" onClick={() => setOffset((o) => o + WEEKS)}><ChevronLeft className="h-4 w-4" /></Button>
          <span className="px-3 text-sm text-muted">{weekLabel(mondays[0])} – {weekLabel(mondays[mondays.length - 1])}</span>
          <Button size="icon" variant="outline" onClick={() => setOffset((o) => Math.max(0, o - WEEKS))} disabled={offset === 0}><ChevronRight className="h-4 w-4" /></Button>
        </div>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className="sticky left-0 z-10 bg-surface px-4 py-3 text-left w-56 text-xs font-semibold text-muted uppercase tracking-wider">Row</th>
              {mondays.map((m) => (
                <th key={m} className="min-w-[110px] px-3 py-3 text-right text-xs">
                  <div className="font-bold text-brand">{weekLabel(m)}</div>
                  <div className="font-normal text-muted">{m.slice(5)}</div>
                  {!weekData?.[m] && <div className="text-[10px] text-muted italic">no data</div>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row, i) => {
              if (row.kind === "section") {
                return (
                  <tr key={i} className="bg-brand">
                    <td className="sticky left-0 bg-brand px-4 py-1.5 text-[11px] font-bold tracking-widest uppercase text-white"
                      colSpan={mondays.length + 1}>{row.label}</td>
                  </tr>
                );
              }

              return (
                <tr key={i} className={cn("border-b border-line hover:bg-slate-50", row.sub && "bg-slate-50/60")}>
                  <td className={cn("sticky left-0 px-4 py-2 text-xs font-medium bg-surface", row.sub && "bg-slate-50/60 text-muted pl-6")}>
                    {row.label}
                  </td>
                  {mondays.map((m) => {
                    const c = calcs[m];
                    const rawVal = row.get?.(c);
                    const isWarn = row.warn?.(c);

                    if (row.kind === "pct") {
                      const rv = rawVal ?? null;
                      const display = row.label.includes("per meal") && rv !== null
                        ? (rv > 0 ? fmtEur(rv) : "–")
                        : pct(typeof rv === "number" ? rv : null);
                      return (
                        <td key={m} className={cn("tabular px-3 py-2 text-right text-xs",
                          isWarn ? "text-warn font-bold" : "text-muted")}>
                          {display}
                        </td>
                      );
                    }

                    const n = typeof rawVal === "number" ? rawVal : 0;
                    const isCm2 = row.label.startsWith("CM2");
                    const isCm1 = row.label.startsWith("CM1");
                    const isTotalRev = row.label === "Total Revenue";
                    return (
                      <td key={m} className={cn("tabular px-3 py-2 text-right",
                        row.bold ? "font-semibold" : "",
                        isCm2 ? (n < 0 ? "text-bad" : "text-good") : "",
                        isCm1 && n < 0 ? "text-warn" : "",
                        isTotalRev ? "text-brand" : "",
                        isWarn && !isCm2 ? "text-warn" : "",
                      )}>
                        {eur(n)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      {/* Legend */}
      <div className="flex flex-wrap gap-4 text-xs text-muted">
        <span>🟩 CM2 positive = profit week</span>
        <span>🟥 CM2 negative = loss week</span>
        <span>⚠️ Food cost % above 32% = over target</span>
        <span>Payment &amp; packaging = 3% of revenue</span>
      </div>
    </div>
  );
}
