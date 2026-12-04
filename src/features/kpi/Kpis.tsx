import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  BarChart, Bar, LineChart, Line, ComposedChart,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine,
} from "recharts";
import { Card } from "@/components/ui";
import { MonthPicker } from "@/components/MonthPicker";
import { useMonthKpi, useWeekEntries, useCateringEvents, useRevenue } from "@/hooks/useLive";
import { budgetTone, cn, currentMonth, fmtEur, fmtPct } from "@/lib/format";
import { catLabel } from "@/features/expenses/ExpenseForm";
import { BudgetCard, Kpi, TrendCard } from "@/features/dashboard/KpiOverview";
import { lastMonths, lastMondays, monthLabel, weekLabel } from "@/lib/kpi";
import type { CateringEvent, WeekEntry } from "@/types";

type Period = "weekly" | "monthly" | "yearly";

const PACK_RATE = 0.03;
const p = (v: unknown) => typeof v === "number" ? v : (parseFloat(String(v).replace(",", ".")) || 0);

function cateringForWindow(events: CateringEvent[], from: string, to: string) {
  const week = events.filter((e) => e.date >= from && e.date <= to);
  return {
    revenue: week.reduce((s, e) => s + e.netRevenue, 0),
    foodCost: week.reduce((s, e) => s + e.foodCost, 0),
    delivery: week.reduce((s, e) => s + e.deliveryCost, 0),
    packaging: week.reduce((s, e) => s + e.packaging + e.serviceStaff, 0),
    events: week.length,
  };
}

function calcWeekPL(w: Partial<WeekEntry>, cat: ReturnType<typeof cateringForWindow>) {
  const lr = p(w.lunchRevenue), cr = cat.revenue, or = p(w.otherRevenue);
  const totalRev = lr + cr + or;
  const totalCOGS = p(w.lunchFoodCost) + cat.foodCost + p(w.waste);
  const grossMargin = totalRev - totalCOGS;
  const totalDelivery = p(w.lunchDeliveryCost) + cat.delivery;
  const packPay = totalRev * PACK_RATE;
  const cm1 = grossMargin - totalDelivery - packPay - cat.packaging;
  const cm2 = cm1 - p(w.kitchenStaffCost) - p(w.utilitiesRent);
  return { totalRev, totalCOGS, grossMargin, cm1, cm2, foodCostPct: totalRev > 0 ? totalCOGS / totalRev * 100 : 0 };
}

// ---- Weekly chart data ----
function useWeeklyData(mondays: string[], weekData: Record<string, WeekEntry> | null, cateringEvents: CateringEvent[] | null) {
  return useMemo(() => {
    if (!weekData || !cateringEvents) return [];
    return mondays.map((monday) => {
      const fri = new Date(monday + "T12:00:00"); fri.setDate(fri.getDate() + 6);
      const cat = cateringForWindow(cateringEvents, monday, fri.toISOString().slice(0, 10));
      const w = weekData[monday] ?? {};
      const pl = calcWeekPL(w, cat);
      return { label: weekLabel(monday), ...pl };
    });
  }, [mondays, weekData, cateringEvents]);
}

export function Kpis() {
  const [period, setPeriod] = useState<Period>("monthly");
  const [month, setMonth] = useState(currentMonth());
  const [year] = useState(new Date().getFullYear());
  const k = useMonthKpi(month);
  const isCurrent = month === currentMonth();

  // Weekly data (last 12 weeks)
  const weekMondays = useMemo(() => lastMondays(12), []);
  const weekData = useWeekEntries(weekMondays);
  const cateringMonths = useMemo(() => {
    const s = new Set(weekMondays.map((m) => m.slice(0, 7)));
    return [...s];
  }, [weekMondays]);
  const cateringEventsW = useCateringEvents(cateringMonths);
  const weeklyChartData = useWeeklyData(weekMondays, weekData, cateringEventsW);

  // Yearly data (12 months)
  const months12 = useMemo(() => lastMonths(currentMonth(), 12), []);
  const yearlyRevenue = useRevenue(months12);

  const yearlyData = useMemo(() => {
    if (!yearlyRevenue) return [];
    return months12.map((m) => ({
      label: monthLabel(m, "short"),
      revenue: yearlyRevenue[m]?.amount ?? 0,
      dishes: yearlyRevenue[m]?.dishesSold ?? 0,
    }));
  }, [months12, yearlyRevenue]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">KPIs &amp; Reports</h1>
        {/* Period tabs */}
        <div className="flex rounded-lg border border-line overflow-hidden">
          {(["weekly", "monthly", "yearly"] as Period[]).map((p) => (
            <button
              key={p}
              onClick={() => setPeriod(p)}
              className={cn("px-3 py-1.5 text-sm capitalize", period === p ? "bg-brand text-white font-medium" : "text-muted hover:bg-slate-50")}
            >
              {p}
            </button>
          ))}
        </div>
        {period === "monthly" && <MonthPicker value={month} onChange={setMonth} />}
      </div>

      {/* ---- WEEKLY ---- */}
      {period === "weekly" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {weeklyChartData.slice(-1).map((w) => (
              <>
                <Card key="rev" className="p-4"><p className="text-xs text-muted">Last week revenue</p><p className="mt-1 text-xl font-bold text-brand">{fmtEur(w.totalRev, true)}</p></Card>
                <Card key="fc" className="p-4"><p className="text-xs text-muted">Food cost %</p><p className={cn("mt-1 text-xl font-bold", w.foodCostPct > 32 ? "text-warn" : "text-good")}>{w.foodCostPct.toFixed(1)} %</p></Card>
                <Card key="cm1" className="p-4"><p className="text-xs text-muted">CM1</p><p className={cn("mt-1 text-xl font-bold", w.cm1 < 0 ? "text-warn" : "")}>{fmtEur(w.cm1, true)}</p></Card>
                <Card key="cm2" className="p-4"><p className="text-xs text-muted">CM2 (Operating)</p><p className={cn("mt-1 text-xl font-bold", w.cm2 < 0 ? "text-bad" : "text-good")}>{fmtEur(w.cm2, true)}</p></Card>
              </>
            ))}
          </div>

          <Card className="p-4">
            <h2 className="mb-4 text-sm font-semibold">Revenue — last 12 weeks</h2>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={weeklyChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={(v) => `€${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => fmtEur(v as number, true)} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="totalRev" name="Revenue" fill="#024930" radius={[3, 3, 0, 0]} />
                <Bar dataKey="totalCOGS" name="COGS" fill="#94a3b8" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h2 className="mb-4 text-sm font-semibold">Food cost % — last 12 weeks (target ≤ 32%)</h2>
              <ResponsiveContainer width="100%" height={180}>
                <LineChart data={weeklyChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                  <YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v) => `${(v as number).toFixed(1)}%`} />
                  <ReferenceLine y={32} stroke="#d97706" strokeDasharray="4 4" label={{ value: "32% target", fontSize: 10, fill: "#d97706" }} />
                  <Line type="monotone" dataKey="foodCostPct" name="FC %" stroke="#024930" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </Card>

            <Card className="p-4">
              <h2 className="mb-4 text-sm font-semibold">CM2 — last 12 weeks</h2>
              <ResponsiveContainer width="100%" height={180}>
                <ComposedChart data={weeklyChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                  <YAxis tickFormatter={(v) => `€${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v) => fmtEur(v as number, true)} />
                  <ReferenceLine y={0} stroke="#94a3b8" />
                  <Bar dataKey="cm2" name="CM2" fill="#024930" radius={[3, 3, 0, 0]}>
                    {weeklyChartData.map((entry, i) => (
                      <rect key={i} fill={entry.cm2 < 0 ? "#dc2626" : "#024930"} />
                    ))}
                  </Bar>
                </ComposedChart>
              </ResponsiveContainer>
            </Card>
          </div>

          {/* Weekly table */}
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-muted">
                <tr>
                  {["Week", "Revenue", "COGS", "FC %", "Gross Margin", "CM1", "CM2"].map((h) => (
                    <th key={h} className="px-3 py-2.5 text-right first:text-left font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {weeklyChartData.map((w) => (
                  <tr key={w.label} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-medium">{w.label}</td>
                    <td className="tabular px-3 py-2 text-right">{fmtEur(w.totalRev)}</td>
                    <td className="tabular px-3 py-2 text-right">{fmtEur(w.totalCOGS)}</td>
                    <td className={cn("tabular px-3 py-2 text-right font-medium", w.foodCostPct > 32 ? "text-warn" : "text-good")}>{w.foodCostPct.toFixed(1)}%</td>
                    <td className="tabular px-3 py-2 text-right">{fmtEur(w.grossMargin)}</td>
                    <td className={cn("tabular px-3 py-2 text-right", w.cm1 < 0 ? "text-warn" : "")}>{fmtEur(w.cm1)}</td>
                    <td className={cn("tabular px-3 py-2 text-right font-semibold", w.cm2 < 0 ? "text-bad" : "text-good")}>{fmtEur(w.cm2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* ---- MONTHLY ---- */}
      {period === "monthly" && (
        !k ? <Card className="h-40 animate-pulse" /> : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi label="Cost per dish" primary value={k.dishesSold ? fmtEur(k.costPerDish) : "–"} delta={k.costPerDishPrev != null && k.dishesSold ? k.costPerDish - k.costPerDishPrev : undefined} deltaFmt={(d) => fmtEur(Math.abs(d))} lowerIsBetter sub="vs previous month" />
              <Kpi label="Labour" value={k.labourPct == null ? "–" : fmtPct(k.labourPct)} sub="employees ÷ revenue" />
              <Kpi label="Temp food %" value={k.tempFoodPct == null ? "–" : fmtPct(k.tempFoodPct)} lowerIsBetter sub="of total food spend" />
              <Kpi label="Margin" value={k.revenue ? fmtEur(k.revenue - k.totalSpend, true) : "–"} sub={k.revenue ? fmtPct(((k.revenue - k.totalSpend) / k.revenue) * 100) : "no revenue"} />
              <Kpi label={isCurrent ? "Month-end forecast" : "Total spend"} value={fmtEur(isCurrent ? k.forecast : k.totalSpend, true)} sub={k.totalBudget ? `budget ${fmtEur(k.totalBudget, true)}` : "no budget"} />
              <Kpi label="Dishes sold" value={k.dishesSold.toLocaleString("de-DE")} sub={k.revenue ? `${fmtEur(k.revenue / Math.max(1, k.dishesSold))} avg price` : undefined} />
            </div>

            <Card className="overflow-hidden">
              <div className="border-b border-line px-4 py-3 text-sm font-semibold">Spend by category</div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <thead className="bg-slate-50 text-left text-xs text-muted">
                    <tr>
                      <th className="px-4 py-2 font-medium">Category</th>
                      <th className="px-2 py-2 text-right font-medium">Actual</th>
                      <th className="px-2 py-2 text-right font-medium">Budget</th>
                      <th className="px-4 py-2 text-right font-medium">Used</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {k.byCategory.map((c) => {
                      const tone = c.budget ? budgetTone(c.spent, c.budget) : null;
                      return (
                        <tr key={c.category} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5">
                            <Link className="font-medium hover:underline" to={`/expenses?category=${c.category}${isCurrent ? "" : `&month=${month}`}`}>{catLabel(c.category)}</Link>
                          </td>
                          <td className="tabular px-2 py-2.5 text-right">{fmtEur(c.spent, true)}</td>
                          <td className="tabular px-2 py-2.5 text-right text-muted">{c.budget ? fmtEur(c.budget, true) : "–"}</td>
                          <td className={cn("tabular px-4 py-2.5 text-right font-medium", tone === "red" ? "text-bad" : tone === "amber" ? "text-warn" : "text-good")}>
                            {c.budget ? `${Math.round((c.spent / c.budget) * 100)} %` : "–"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="grid gap-4 lg:grid-cols-2">
              <TrendCard k={k} metric="costPerDish" />
              <TrendCard k={k} metric="tempFoodPct" />
            </div>
            <BudgetCard k={k} />
          </div>
        )
      )}

      {/* ---- YEARLY ---- */}
      {period === "yearly" && (
        <div className="space-y-4">
          <p className="text-sm text-muted">{year} — full year view</p>

          <Card className="p-4">
            <h2 className="mb-4 text-sm font-semibold">Revenue by month — {year}</h2>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={yearlyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={(v) => `€${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => fmtEur(v as number, true)} />
                <Bar dataKey="revenue" name="Revenue" fill="#024930" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Card>

          <Card className="p-4">
            <h2 className="mb-4 text-sm font-semibold">Dishes sold by month — {year}</h2>
            <ResponsiveContainer width="100%" height={180}>
              <LineChart data={yearlyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line type="monotone" dataKey="dishes" name="Dishes" stroke="#024930" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </Card>

          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-muted">
                <tr>
                  {["Month", "Revenue", "Dishes", "Rev/dish"].map((h) => (
                    <th key={h} className="px-3 py-2.5 text-right first:text-left font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {yearlyData.map((row) => (
                  <tr key={row.label} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-medium">{row.label}</td>
                    <td className="tabular px-3 py-2 text-right">{row.revenue ? fmtEur(row.revenue) : "–"}</td>
                    <td className="tabular px-3 py-2 text-right">{row.dishes || "–"}</td>
                    <td className="tabular px-3 py-2 text-right">{row.dishes && row.revenue ? fmtEur(row.revenue / row.dishes) : "–"}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-semibold">
                  <td className="px-3 py-2">Total</td>
                  <td className="tabular px-3 py-2 text-right">{fmtEur(yearlyData.reduce((s, r) => s + r.revenue, 0), true)}</td>
                  <td className="tabular px-3 py-2 text-right">{yearlyData.reduce((s, r) => s + r.dishes, 0).toLocaleString("de-DE")}</td>
                  <td className="px-3 py-2 text-right">–</td>
                </tr>
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  );
}
