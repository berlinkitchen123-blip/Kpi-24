/**
 * Financials RS — Weekly P&L, matches the Numbers_Remscheid.xlsx "Financials RS" tab.
 *
 * Yellow rows = Harsh fills in manually.
 * Green rows  = auto-calculated from Catering Log.
 * Gray rows   = formula (calculated here in JS).
 */
import { useEffect, useMemo, useState } from "react";
import { Save, Loader2, ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Card, Input } from "@/components/ui";
import { useToast } from "@/components/overlay";
import { useAuth, usePermissions } from "@/hooks/useAuth";
import { useCateringEvents, useWeekEntries } from "@/hooks/useLive";
import { data } from "@/lib/data";
import { cn, fmtEur, fmtPct } from "@/lib/format";
import { lastMondays, weekLabel } from "@/lib/kpi";
import type { CateringEvent, WeekEntry } from "@/types";

const WEEKS_SHOWN = 6;
const PACK_RATE = 0.03; // Payment & packaging = 3% of revenue

// ---- Helpers ----------------------------------------------------------------
const p = (v: unknown) => typeof v === "number" ? v : (parseFloat(String(v).replace(",", ".")) || 0);
const fmt = (n: number) => n === 0 ? "–" : fmtEur(n);

function cateringForWeek(events: CateringEvent[], monday: string) {
  const friday = new Date(monday + "T12:00:00"); friday.setDate(friday.getDate() + 6);
  const fri = friday.toISOString().slice(0, 10);
  const week = events.filter((e) => e.date >= monday && e.date <= fri);
  return {
    revenue: week.reduce((s, e) => s + e.netRevenue, 0),
    foodCost: week.reduce((s, e) => s + e.foodCost, 0),
    delivery: week.reduce((s, e) => s + e.deliveryCost, 0),
    packaging: week.reduce((s, e) => s + e.packaging + e.serviceStaff, 0),
    events: week.length,
  };
}

function calcWeek(w: Partial<WeekEntry>, cat: ReturnType<typeof cateringForWeek>) {
  const lr = p(w.lunchRevenue), cr = cat.revenue, or = p(w.otherRevenue);
  const totalRev = lr + cr + or;
  const lfc = p(w.lunchFoodCost), cfc = cat.foodCost, waste = p(w.waste);
  const totalCOGS = lfc + cfc + waste;
  const grossMargin = totalRev - totalCOGS;
  const ld = p(w.lunchDeliveryCost), cd = cat.delivery;
  const totalDelivery = ld + cd;
  const packPay = totalRev * PACK_RATE;
  const catPackStaff = cat.packaging;
  const cm1 = grossMargin - totalDelivery - packPay - catPackStaff;
  const staff = p(w.kitchenStaffCost), util = p(w.utilitiesRent);
  const cm2 = cm1 - staff - util;
  const meals = p(w.lunchMeals);
  return { totalRev, totalCOGS, grossMargin, totalDelivery, packPay, catPackStaff, cm1, staff, util, cm2, meals, cr, lr, or, lfc, cfc, waste, ld, cd };
}

// ---- Row definitions --------------------------------------------------------
interface RowDef { label: string; kind: "section" | "manual" | "auto" | "calc" | "pct" | "kpi"; key?: keyof WeekEntry; calcKey?: string; }

const ROWS: RowDef[] = [
  { label: "REVENUE", kind: "section" },
  { label: "Daily Lunch revenue (net)", kind: "manual", key: "lunchRevenue" },
  { label: "Catering revenue (net)", kind: "auto", calcKey: "cr" },
  { label: "Other revenue", kind: "manual", key: "otherRevenue" },
  { label: "Total Revenue", kind: "calc", calcKey: "totalRev" },
  { label: "COST OF GOODS", kind: "section" },
  { label: "Daily Lunch food cost", kind: "manual", key: "lunchFoodCost" },
  { label: "Catering food cost", kind: "auto", calcKey: "cfc" },
  { label: "Waste", kind: "manual", key: "waste" },
  { label: "Total COGS", kind: "calc", calcKey: "totalCOGS" },
  { label: "Food cost %", kind: "pct", calcKey: "foodCostPct" },
  { label: "Gross Margin", kind: "calc", calcKey: "grossMargin" },
  { label: "Gross Margin %", kind: "pct", calcKey: "grossMarginPct" },
  { label: "DELIVERY", kind: "section" },
  { label: "Delivery – Daily Lunch", kind: "manual", key: "lunchDeliveryCost" },
  { label: "Delivery – Catering", kind: "auto", calcKey: "cd" },
  { label: "Total Delivery", kind: "calc", calcKey: "totalDelivery" },
  { label: "Delivery %", kind: "pct", calcKey: "deliveryPct" },
  { label: "Payment & Packaging (3%)", kind: "calc", calcKey: "packPay" },
  { label: "Catering packaging & staff", kind: "auto", calcKey: "catPackStaff" },
  { label: "CM1", kind: "calc", calcKey: "cm1" },
  { label: "CM1 %", kind: "pct", calcKey: "cm1Pct" },
  { label: "FIXED COSTS", kind: "section" },
  { label: "Kitchen staff cost", kind: "manual", key: "kitchenStaffCost" },
  { label: "Utilities & rent / leasing", kind: "manual", key: "utilitiesRent" },
  { label: "CM2 (Operating result)", kind: "calc", calcKey: "cm2" },
  { label: "CM2 %", kind: "pct", calcKey: "cm2Pct" },
  { label: "KPIS", kind: "section" },
  { label: "Lunch meals delivered", kind: "manual", key: "lunchMeals" },
  { label: "Revenue / lunch meal", kind: "pct", calcKey: "revPerMeal" },
  { label: "Catering events", kind: "auto", calcKey: "catEvents" },
  { label: "Marketing cost", kind: "manual", key: "marketingCost" },
];

// ---- Component --------------------------------------------------------------
export function Financials() {
  const { cityId } = useAuth();
  const { isManager } = usePermissions();
  const toast = useToast();

  // Current window: last WEEKS_SHOWN mondays
  const [offset, setOffset] = useState(0); // 0 = current, positive = further back
  const mondays = useMemo(() => {
    const all = lastMondays(WEEKS_SHOWN + offset);
    return all.slice(offset > 0 ? Math.min(offset, all.length - WEEKS_SHOWN) : 0, (offset > 0 ? Math.min(offset, all.length - WEEKS_SHOWN) : 0) + WEEKS_SHOWN);
  }, [offset]);

  const weekData = useWeekEntries(mondays);

  // For catering events, fetch 2 months around the window
  const cateringMonths = useMemo(() => {
    const months = new Set(mondays.map((m) => m.slice(0, 7)));
    // also include the month before the first monday's month
    const first = mondays[0].slice(0, 7);
    const [y, mo] = first.split("-").map(Number);
    const prev = new Date(y, mo - 2, 1);
    months.add(`${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`);
    return [...months];
  }, [mondays]);

  const cateringEvents = useCateringEvents(cateringMonths);

  // Forms: one per monday
  type FormMap = Record<string, Partial<WeekEntry>>;
  const [forms, setForms] = useState<FormMap>({});
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    if (!weekData) return;
    setForms((prev) => {
      const next: FormMap = { ...prev };
      mondays.forEach((m) => {
        if (!next[m] && weekData[m]) next[m] = { ...weekData[m] };
        else if (!next[m]) next[m] = {};
      });
      return next;
    });
  }, [JSON.stringify(weekData), mondays.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const setField = (monday: string, key: keyof WeekEntry, val: string) =>
    setForms((f) => ({ ...f, [monday]: { ...(f[monday] ?? {}), [key]: val } }));

  const saveWeek = async (monday: string) => {
    if (!cityId) return;
    const f = forms[monday] ?? {};
    setSaving(monday);
    await data.setWeekEntry(cityId, monday, {
      lunchRevenue: p(f.lunchRevenue), lunchFoodCost: p(f.lunchFoodCost), waste: p(f.waste),
      lunchDeliveryCost: p(f.lunchDeliveryCost), kitchenStaffCost: p(f.kitchenStaffCost),
      utilitiesRent: p(f.utilitiesRent), lunchMeals: p(f.lunchMeals), marketingCost: p(f.marketingCost),
      otherRevenue: p(f.otherRevenue),
    });
    setSaving(null);
    toast(`W${monday} saved`);
  };

  // Pre-compute calculated values per week
  const calcs = useMemo(() => {
    const out: Record<string, Record<string, number>> = {};
    mondays.forEach((monday) => {
      const f = forms[monday] ?? weekData?.[monday] ?? {};
      const cat = cateringForWeek(cateringEvents ?? [], monday);
      const c = calcWeek(f, cat);
      out[monday] = {
        cr: c.cr, cfc: c.cfc, cd: c.cd, catPackStaff: c.catPackStaff,
        totalRev: c.totalRev, totalCOGS: c.totalCOGS,
        foodCostPct: c.totalRev > 0 ? c.totalCOGS / c.totalRev : 0,
        grossMargin: c.grossMargin,
        grossMarginPct: c.totalRev > 0 ? c.grossMargin / c.totalRev : 0,
        totalDelivery: c.totalDelivery,
        deliveryPct: c.totalRev > 0 ? c.totalDelivery / c.totalRev : 0,
        packPay: c.packPay,
        cm1: c.cm1, cm1Pct: c.totalRev > 0 ? c.cm1 / c.totalRev : 0,
        cm2: c.cm2, cm2Pct: c.totalRev > 0 ? c.cm2 / c.totalRev : 0,
        revPerMeal: p(f.lunchMeals) > 0 ? c.totalRev / p(f.lunchMeals) : 0,
        catEvents: cateringForWeek(cateringEvents ?? [], monday).events,
      };
    });
    return out;
  }, [forms, weekData, cateringEvents, mondays]);

  const colClass = "min-w-[120px] text-right";

  return (
    <div className="mx-auto max-w-full space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Financials — Weekly P&amp;L</h1>
        <div className="flex items-center gap-1">
          <Button size="icon" variant="outline" onClick={() => setOffset((o) => o + WEEKS_SHOWN)}><ChevronLeft className="h-4 w-4" /></Button>
          <span className="px-3 text-sm text-muted">
            {weekLabel(mondays[0])} – {weekLabel(mondays[mondays.length - 1])}
          </span>
          <Button size="icon" variant="outline" onClick={() => setOffset((o) => Math.max(0, o - WEEKS_SHOWN))} disabled={offset === 0}><ChevronRight className="h-4 w-4" /></Button>
        </div>
      </div>

      <div className="text-xs text-muted flex gap-4">
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-yellow-100 border border-yellow-300" /> Yellow = you fill in</span>
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-green-100 border border-green-300" /> Green = auto from Catering Log</span>
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-slate-100 border border-slate-200" /> Grey = calculated</span>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className="sticky left-0 z-10 bg-surface px-4 py-2.5 text-left text-xs font-semibold w-52">Row</th>
              {mondays.map((monday) => (
                <th key={monday} className={cn(colClass, "px-3 py-2.5 text-xs font-semibold")}>
                  <div>{weekLabel(monday)}</div>
                  <div className="font-normal text-muted">{monday.slice(5)}</div>
                  {isManager && (
                    <Button size="sm" variant="outline" className="mt-1 h-6 px-2 text-[10px]" onClick={() => saveWeek(monday)} disabled={saving === monday}>
                      {saving === monday ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                    </Button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => {
              if (row.kind === "section") {
                return (
                  <tr key={row.label} className="bg-brand text-white">
                    <td className="sticky left-0 bg-brand px-4 py-1.5 text-xs font-bold tracking-widest uppercase" colSpan={mondays.length + 1}>{row.label}</td>
                  </tr>
                );
              }

              const isManual = row.kind === "manual";
              const isAuto = row.kind === "auto";
              const isPct = row.kind === "pct";

              return (
                <tr key={row.label} className={cn("border-b border-line", isManual && "bg-yellow-50", isAuto && "bg-green-50")}>
                  <td className={cn("sticky left-0 px-4 py-1.5 font-medium text-xs", isManual ? "bg-yellow-50" : isAuto ? "bg-green-50" : "bg-surface")}>
                    {row.label}
                  </td>
                  {mondays.map((monday) => {
                    const c = calcs[monday] ?? {};
                    const f = forms[monday] ?? {};

                    if (isManual && row.key) {
                      return (
                        <td key={monday} className="px-2 py-1 bg-yellow-50">
                          <Input
                            className="h-7 w-28 text-right text-xs bg-yellow-50"
                            inputMode="decimal"
                            disabled={!isManager}
                            value={f[row.key] !== undefined ? String(f[row.key]) : ""}
                            placeholder="0"
                            onChange={(e) => setField(monday, row.key!, e.target.value)}
                          />
                        </td>
                      );
                    }

                    if (isAuto && row.calcKey) {
                      const v = c[row.calcKey] ?? 0;
                      return <td key={monday} className={cn(colClass, "px-3 py-1.5 bg-green-50 text-green-800 font-medium")}>{fmt(v)}</td>;
                    }

                    if (isPct && row.calcKey) {
                      const v = c[row.calcKey] ?? 0;
                      const display = row.calcKey === "revPerMeal" ? (v > 0 ? fmtEur(v) : "–") : (v !== 0 ? fmtPct(v * 100) : "–");
                      const warn = (row.calcKey === "foodCostPct" && v > 0.32);
                      return <td key={monday} className={cn(colClass, "px-3 py-1.5 text-muted text-xs", warn && "text-warn font-semibold")}>{display}</td>;
                    }

                    // calc
                    if (row.calcKey) {
                      const v = c[row.calcKey] ?? 0;
                      const isCm2 = row.calcKey === "cm2";
                      const isCm1 = row.calcKey === "cm1";
                      const isTotal = row.calcKey === "totalRev";
                      return (
                        <td key={monday} className={cn(colClass, "px-3 py-1.5 font-semibold",
                          isCm2 && (v < 0 ? "text-bad" : "text-good"),
                          isCm1 && (v < 0 ? "text-warn" : ""),
                          isTotal && "text-brand",
                        )}>
                          {fmt(v)}
                        </td>
                      );
                    }

                    return <td key={monday} className="px-3 py-1.5 text-muted text-right">–</td>;
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <p className="text-xs text-muted">Save each week column separately. Catering data pulls live from the Catering Log.</p>
    </div>
  );
}
