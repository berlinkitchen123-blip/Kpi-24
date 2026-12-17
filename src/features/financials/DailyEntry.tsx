/**
 * Daily Entry — enter each day's P&L data.
 * Saves to Firestore as dayEntries/{YYYY-MM-DD}.
 * Data flows to Financials RS (weekly/monthly/yearly view).
 */
import { useEffect, useMemo, useState } from "react";
import { Save, Loader2, ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Card, Input } from "@/components/ui";
import { Field, useToast } from "@/components/overlay";
import { useAuth, usePermissions } from "@/hooks/useAuth";
import { useDayEntries, useCateringEvents, useUtilityItems, useEmployees, useExpenses } from "@/hooks/useLive";
import { data } from "@/lib/data";
import { fmtEur, fmtPct, todayIso } from "@/lib/format";
import { weekMonday } from "@/lib/kpi";
import type { DayEntry } from "@/types";

const PACK_RATE = 0.03;
const p = (s: string | number) => parseFloat(String(s).replace(",", ".")) || 0;

type Form = Omit<DayEntry, "id" | "updatedAt">;
const empty = (): Form => ({
  lunchRevenue: 0, cateringRevenue: 0, otherRevenue: 0,
  lunchFoodCost: 0, cateringFoodCost: 0, marketingFoodCost: 0, waste: 0,
  totalDelivery: 0, logisticsCost: 0, marketingLogisticsCost: 0,
  kitchenStaffCost: 0, utilitiesRent: 0, marketingCost: 0,
  lunchMeals: 0,
});

/** catRevenue/catFC override form values when catering log has data */
function calc(f: Form, catRevenue: number, catFC: number, catDelivery: number) {
  const useCatRev = catRevenue > 0 ? catRevenue : f.cateringRevenue;
  const useCatFC = catFC > 0 ? catFC : f.cateringFoodCost;
  const totalRev = f.lunchRevenue + useCatRev + f.otherRevenue;
  const totalCOGS = f.lunchFoodCost + useCatFC + (f.marketingFoodCost || 0) + f.waste;
  // Food cost % base includes marketing cost (per business requirement)
  const gm = totalRev - totalCOGS;
  const packPay = totalRev * PACK_RATE;
  // Lunch delivery + catering delivery are always separate — combined only for CM1
  const useTotalDelivery = f.totalDelivery + catDelivery;
  const cm1 = gm - useTotalDelivery - f.logisticsCost - (f.marketingLogisticsCost || 0) - packPay;
  const cm2 = cm1 - f.kitchenStaffCost - f.utilitiesRent;
  return { totalRev, totalCOGS, gm, packPay, cm1, cm2, useCatRev, useCatFC };
}

function shiftDay(date: string, by: number) {
  const d = new Date(date + "T12:00:00"); d.setDate(d.getDate() + by);
  return d.toISOString().slice(0, 10);
}
const dayName = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });

export function DailyEntry() {
  const { cityId } = useAuth();
  const { isManager } = usePermissions();
  const toast = useToast();

  const [date, setDate] = useState(todayIso());
  const dayData = useDayEntries(date, date);

  // Utilities auto from Utilities page — each item only from its own createdAt month,
  // prorated by Mon–Fri working days.
  const utilityItems = useUtilityItems();
  const autoUtilities = useMemo(() => {
    const colMonth = date.slice(0, 7);
    const activeTotal = (utilityItems ?? [])
      .filter((u) => (u.createdAt ?? "").slice(0, 7) <= colMonth)
      .reduce((s, u) => s + u.monthlyCharge, 0);
    if (activeTotal <= 0) return null;
    const [y, m] = date.split("-").map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    let workDays = 0;
    for (let d = 1; d <= lastDay; d++) { const day = new Date(y, m - 1, d).getDay(); if (day >= 1 && day <= 5) workDays++; }
    if (workDays === 0) return null;
    return { value: Math.round((activeTotal / workDays) * 100) / 100, monthlyTotal: activeTotal };
  }, [utilityItems, date]);

  // Kitchen staff auto from Employees page — Mon–Fri, all months
  const employees = useEmployees();
  const staffMonthlyTotal = useMemo(
    () => (employees ?? []).filter((e) => e.active && (e.employeeRole ?? "kitchen") === "kitchen").reduce((s, e) => s + e.monthlySalary, 0),
    [employees],
  );
  const autoStaffFromEmployees = useMemo(() => {
    if (staffMonthlyTotal <= 0) return null;
    const dow = new Date(date + "T12:00:00").getDay();
    if (dow === 0 || dow === 6) return null; // weekend — no staff cost
    const [y, m] = date.split("-").map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    let workDays = 0;
    for (let d = 1; d <= lastDay; d++) { const day = new Date(y, m - 1, d).getDay(); if (day >= 1 && day <= 5) workDays++; }
    if (workDays === 0) return null;
    return { value: Math.round((staffMonthlyTotal / workDays) * 100) / 100, monthlyTotal: staffMonthlyTotal };
  }, [staffMonthlyTotal, date]);

  // Kitchen staff: also check other days this week as fallback
  const weekStart = weekMonday(date);
  const weekEnd = (() => { const d = new Date(weekStart + "T12:00:00"); d.setDate(d.getDate() + 6); return d.toISOString().slice(0, 10); })();
  const weekData = useDayEntries(weekStart, weekEnd);

  const autoStaff = useMemo(() => {
    const other = Object.entries(weekData ?? {}).find(([d, e]) => d !== date && e.kitchenStaffCost > 0);
    return other ? { value: other[1].kitchenStaffCost, from: other[0] } : null;
  }, [weekData, date]);

  // Auto-fetch catering data for this day from Catering Log
  // Fetch last 90 days of expenses + day entries for fuel spread calculation
  const ninetyDaysAgo = (() => { const d = new Date(date + "T12:00:00"); d.setDate(d.getDate() - 90); return d.toISOString().slice(0, 10); })();
  const recentExpenses = useExpenses(ninetyDaysAgo, date);
  // DayEntries for the period — to count revenue days for fuel spread
  const periodDayData = useDayEntries(ninetyDaysAgo, date);
  const DELIVERY_SUBS = ["Vehicle lease", "Vehicle rental", "3rd-party delivery"];
  const autoDelivery = useMemo(() => {
    const allExps = recentExpenses ?? [];
    const allDayData = periodDayData ?? {};
    const today = new Date().toISOString().slice(0, 10);

    // Sort all fuel fill-ups ascending
    const allFuel = allExps.filter((e) => e.category === "fuel").sort((a, b) => a.date.localeCompare(b.date));

    let dailyFuel = 0;
    let fillUpDate: string | undefined;
    let revenueDaysInPeriod = 0;

    for (let i = 0; i < allFuel.length; i++) {
      const start = allFuel[i].date;
      const nextStart = allFuel[i + 1]?.date;
      // Period end = day before next fill-up, or today (open-ended)
      const periodEnd = nextStart
        ? (() => { const d = new Date(nextStart + "T12:00:00"); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })()
        : today;

      if (date >= start && date <= periodEnd) {
        fillUpDate = start;
        // Count days WITH saved revenue in this period (up to and including 'date')
        // Current date always counts (user is opening it to enter revenue)
        let count = 0;
        const d = new Date(start + "T12:00:00"), end = new Date(date + "T12:00:00");
        while (d <= end) {
          const dStr = d.toISOString().slice(0, 10);
          if (dStr === date) {
            count++; // current date always counts
          } else {
            const entry = allDayData[dStr];
            if (entry) {
              const r = (entry.lunchRevenue ?? 0) + (entry.cateringRevenue ?? 0) + (entry.otherRevenue ?? 0);
              if (r > 0) count++;
            }
          }
          d.setDate(d.getDate() + 1);
        }
        revenueDaysInPeriod = count;
        if (count > 0) dailyFuel = Math.round(allFuel[i].amount / count * 100) / 100;
        break;
      }
    }

    // Logistics: today's entries only — keep individual lines for display
    const todayExps = allExps.filter((e) => e.date === date);
    const ldLines = todayExps.filter((e) => e.category === "logistics" && DELIVERY_SUBS.includes(e.subcategory));
    const loLines = todayExps.filter((e) => e.category === "logistics" && !DELIVERY_SUBS.includes(e.subcategory));
    const ld = ldLines.reduce((s, e) => s + e.amount, 0);
    const lo = loLines.reduce((s, e) => s + e.amount, 0);

    // Fuel fill-up line for display
    const fuelLine = allFuel.find((f) => f.date === fillUpDate);

    return {
      totalDelivery: Math.round((dailyFuel + ld) * 100) / 100,
      logisticsCost: Math.round(lo * 100) / 100,
      fillUpDate, dailyFuel, revenueDaysInPeriod,
      fuelLine,       // the actual fill-up expense entry
      ldLines,        // delivery logistics invoice lines (3rd-party delivery etc.)
      loLines,        // other logistics invoice lines
    };
  }, [recentExpenses, periodDayData, date]); // eslint-disable-line react-hooks/exhaustive-deps

  const catMonth = date.slice(0, 7);
  const cateringEvents = useCateringEvents([catMonth]);
  const dayCatering = cateringEvents?.filter((e) => e.date === date) ?? [];
  const catRevenue = dayCatering.reduce((s, e) => s + e.netRevenue, 0);
  const catFC = dayCatering.reduce((s, e) => s + e.foodCost, 0);
  const catDelivery = dayCatering.reduce((s, e) => s + e.deliveryCost, 0);
  const catEvents = dayCatering.length;

  const [form, setForm] = useState<Form>(empty());
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  // Logistics include/exclude toggles (UI only, not saved to Firestore)
  const [inclInternal, setInclInternal] = useState(true); // fuel + vehicle
  const [inclExternal, setInclExternal] = useState(true); // 3rd-party invoices

  useEffect(() => {
    const saved = dayData?.[date];
    if (saved) {
      setForm({ lunchRevenue: saved.lunchRevenue, cateringRevenue: saved.cateringRevenue, otherRevenue: saved.otherRevenue, lunchFoodCost: saved.lunchFoodCost, cateringFoodCost: saved.cateringFoodCost, marketingFoodCost: saved.marketingFoodCost || 0, waste: saved.waste, totalDelivery: saved.totalDelivery, logisticsCost: saved.logisticsCost, marketingLogisticsCost: saved.marketingLogisticsCost || 0, kitchenStaffCost: saved.kitchenStaffCost, utilitiesRent: saved.utilitiesRent, marketingCost: saved.marketingCost, lunchMeals: saved.lunchMeals });
    } else {
      // No saved entry — pre-fill recurring fields from month/week
      const f = empty();
      // Lunch delivery = selected invoice types total − catering events' share
      const internalAmt = inclInternal ? autoDelivery.dailyFuel : 0;
      const externalAmt = inclExternal
        ? (autoDelivery.ldLines ?? []).reduce((s, e) => s + e.amount, 0)
        : 0;
      const selectedTotal = Math.round((internalAmt + externalAmt) * 100) / 100;
      if (selectedTotal > 0)
        f.totalDelivery = Math.max(0, Math.round((selectedTotal - catDelivery) * 100) / 100);
      if (autoDelivery.logisticsCost > 0) f.logisticsCost = autoDelivery.logisticsCost;
      if (autoUtilities) f.utilitiesRent = autoUtilities.value;
      if (autoStaffFromEmployees) f.kitchenStaffCost = autoStaffFromEmployees.value;
      else if (autoStaff) f.kitchenStaffCost = autoStaff.value;
      setForm(f);
    }
    setDirty(false);
  }, [date, inclInternal, inclExternal, JSON.stringify(dayData), JSON.stringify(autoUtilities), JSON.stringify(autoStaff)]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof Form, val: string) => {
    setForm((f) => {
      const updated = { ...f, [k]: p(val) };
      // When marketing logistics changes, re-derive lunch delivery from invoice − catering − marketing
      if (k === "marketingLogisticsCost") {
        const invoiceTotal = autoDelivery.totalDelivery;
        if (invoiceTotal > 0) {
          updated.totalDelivery = Math.max(0, Math.round((invoiceTotal - catDelivery - updated.marketingLogisticsCost) * 100) / 100);
        }
      }
      return updated;
    });
    setDirty(true);
  };

  const save = async () => {
    if (!cityId) return;
    setSaving(true);
    await data.setDayEntry(cityId, date, form);
    setSaving(false); setDirty(false);
    toast(`${date} saved → Financials RS updated`);
  };

  const { totalRev, totalCOGS, gm, packPay, cm1, cm2 } = calc(form, catRevenue, catFC, catDelivery);
  const fcPct = (totalRev + form.marketingCost) > 0 ? totalCOGS / (totalRev + form.marketingCost) : 0;
  const pct = (a: number, b: number) => b > 0 ? fmtPct((a / b) * 100) : "–";
  const isToday = false; // future dates allowed
  const hasSaved = !!dayData?.[date];

  const F = (k: keyof Form, label: string, hint?: string) => (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <Input className="bg-yellow-50 border-yellow-300 focus:border-brand" inputMode="decimal"
          disabled={!isManager} placeholder="0"
          value={form[k] > 0 ? String(form[k]) : ""}
          onChange={(e) => set(k, e.target.value)} />
        {hint && <span className="text-[11px] text-muted whitespace-nowrap">{hint}</span>}
      </div>
    </Field>
  );

  return (
    <div className="mx-auto max-w-xl space-y-4">

      {/* Date navigator */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Daily Entry</h1>
        <div className="flex items-center gap-1">
          <Button size="icon" variant="outline" onClick={() => setDate(shiftDay(date, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <div className="text-center px-2">
            <input type="date" value={date}
              onChange={(e) => setDate(e.target.value)}
              className="border border-line rounded-lg px-2 py-1 text-sm font-semibold focus:border-brand outline-none" />
            <div className="text-[11px] text-muted mt-0.5">{dayName(date)}</div>
          </div>
          <Button size="icon" variant="outline" onClick={() => setDate(shiftDay(date, 1))} disabled={isToday}><ChevronRight className="h-4 w-4" /></Button>
        </div>
        {isManager && (
          <Button onClick={save} disabled={saving || !dirty}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {dirty ? "Save" : hasSaved ? "Saved ✓" : "Save"}
          </Button>
        )}
      </div>

      {!hasSaved && !dirty && <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">No data saved for this day yet.</p>}

      {/* Revenue */}
      <Card className="p-4 space-y-3">
        <h2 className="text-[11px] font-bold tracking-widest uppercase text-brand">Revenue</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {F("lunchRevenue", "Daily Lunch revenue (€)")}
          <Field label="Catering revenue (€)">
            <div className={catRevenue > 0 ? "rounded-lg border border-green-300 bg-green-50 px-3 py-2 text-sm font-semibold text-green-800" : "rounded-lg border border-line bg-slate-50 px-3 py-2 text-sm text-muted"}>
              {catRevenue > 0 ? `${fmtEur(catRevenue)} · ${catEvents} event${catEvents !== 1 ? "s" : ""} (auto)` : "No catering events"}
            </div>
          </Field>
          {F("otherRevenue", "Other revenue (€)")}
        </div>
        <div className="bg-brand/10 rounded-lg px-3 py-2 text-sm font-semibold text-brand">
          Total Revenue: {fmtEur(totalRev, true)}
        </div>
      </Card>

      {/* Cost of Goods */}
      <Card className="p-4 space-y-3">
        <h2 className="text-[11px] font-bold tracking-widest uppercase text-brand">Cost of Goods</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {F("lunchFoodCost", "Lunch food cost (€)")}
          <Field label="Catering food cost (€)">
            <div className={catFC > 0 ? "rounded-lg border border-green-300 bg-green-50 px-3 py-2 text-sm font-semibold text-green-800" : "rounded-lg border border-line bg-slate-50 px-3 py-2 text-sm text-muted"}>
              {catFC > 0 ? `${fmtEur(catFC)} (auto from Catering Log)` : "No catering events"}
            </div>
          </Field>
          {F("marketingFoodCost", "Marketing food cost (€)")}
          {F("waste", "Waste (€)")}
        </div>
        <div className="bg-slate-100 rounded-lg px-3 py-2 text-sm space-y-1">
          <div className="flex justify-between"><span>Total COGS</span><span className="font-semibold">{fmtEur(totalCOGS, true)}</span></div>
          <div className="flex justify-between text-muted text-xs">
            <span>Food cost %</span>
            <span className={fcPct > 0.32 ? "text-warn font-bold" : ""}>{pct(totalCOGS, totalRev)}{fcPct > 0.32 ? " ⚠" : ""}</span>
          </div>
          <div className="flex justify-between font-semibold border-t border-line pt-1">
            <span>Gross Margin</span><span>{fmtEur(gm, true)} <span className="text-muted font-normal text-xs">({pct(gm, totalRev)})</span></span>
          </div>
        </div>
      </Card>

      {/* Operational */}
      <Card className="p-4 space-y-3">
        <h2 className="text-[11px] font-bold tracking-widest uppercase text-brand">Operational Costs</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Lunch Delivery (€)">
            <div className="space-y-1">
              {/* Internal / External toggles */}
              <div className="flex gap-2">
                <button type="button"
                  onClick={() => setInclInternal((v) => !v)}
                  className={`text-[11px] px-2 py-0.5 rounded-full border font-medium transition-colors ${inclInternal ? "bg-green-100 border-green-400 text-green-800" : "bg-slate-100 border-slate-300 text-slate-400 line-through"}`}>
                  ⛽ Internal
                </button>
                <button type="button"
                  onClick={() => setInclExternal((v) => !v)}
                  className={`text-[11px] px-2 py-0.5 rounded-full border font-medium transition-colors ${inclExternal ? "bg-green-100 border-green-400 text-green-800" : "bg-slate-100 border-slate-300 text-slate-400 line-through"}`}>
                  🚚 External
                </button>
              </div>
              <Input className="bg-yellow-50 border-yellow-300 focus:border-brand" inputMode="decimal"
                disabled={!isManager} placeholder="0"
                value={form.totalDelivery > 0 ? String(form.totalDelivery) : ""}
                onChange={(e) => set("totalDelivery", e.target.value)} />
              {/* Invoice breakdown + catering subtraction */}
              {autoDelivery.fuelLine && (
                <p className="text-[11px] text-green-700 bg-green-50 rounded px-2 py-0.5">
                  ⛽ {autoDelivery.fuelLine.supplier || "Fuel"} — {fmtEur(autoDelivery.fuelLine.amount)} fill-up on {autoDelivery.fillUpDate} ÷ {autoDelivery.revenueDaysInPeriod} revenue days = {fmtEur(autoDelivery.dailyFuel)}/day
                </p>
              )}
              {autoDelivery.ldLines?.map((e) => (
                <p key={e.id} className="text-[11px] text-green-700 bg-green-50 rounded px-2 py-0.5">
                  🚚 {e.supplier || e.subcategory} — {fmtEur(e.amount)} ({e.subcategory})
                </p>
              ))}
              {catDelivery > 0 && autoDelivery.totalDelivery > 0 && (
                <p className="text-[11px] text-orange-700 bg-orange-50 rounded px-2 py-0.5">
                  Invoice {fmtEur(autoDelivery.totalDelivery)} −{" "}
                  {dayCatering.filter(e => e.deliveryCost > 0).map(e => `${e.client} ${fmtEur(e.deliveryCost)}`).join(" + ")}{" "}
                  = {fmtEur(Math.max(0, autoDelivery.totalDelivery - catDelivery))} lunch
                </p>
              )}
            </div>
          </Field>
          <Field label="Catering Delivery (€)">
            <div className={catDelivery > 0 ? "rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800" : "rounded-lg border border-line bg-slate-50 px-3 py-2 text-sm text-muted"}>
              {catDelivery > 0
                ? dayCatering.map((e) => `${e.client}: ${fmtEur(e.deliveryCost)}`).filter((_, i) => dayCatering[i].deliveryCost > 0).join(" · ") || `${fmtEur(catDelivery)} · auto from Catering Log`
                : "No catering delivery"}
            </div>
          </Field>
          <Field label="Other Logistics (€)">
            <div className="space-y-1">
              <Input className="bg-yellow-50 border-yellow-300 focus:border-brand" inputMode="decimal"
                disabled={!isManager} placeholder="0"
                value={form.logisticsCost > 0 ? String(form.logisticsCost) : ""}
                onChange={(e) => set("logisticsCost", e.target.value)} />
              {/* Other logistics invoice lines */}
              {autoDelivery.loLines?.map((e) => (
                <p key={e.id} className="text-[11px] text-green-700 bg-green-50 rounded px-2 py-0.5">
                  📄 {e.supplier || e.subcategory} — {fmtEur(e.amount)} ({e.subcategory})
                </p>
              ))}
            </div>
          </Field>

          {/* Kitchen staff — weekly auto */}
          <Field label="Kitchen staff (€)">
            <div className="space-y-1">
              <Input className="bg-yellow-50 border-yellow-300 focus:border-brand" inputMode="decimal"
                disabled={!isManager} placeholder="0"
                value={form.kitchenStaffCost > 0 ? String(form.kitchenStaffCost) : ""}
                onChange={(e) => set("kitchenStaffCost", e.target.value)} />
              {autoStaffFromEmployees && !dayData?.[date] && (
                <p className="text-[11px] text-green-700 bg-green-50 rounded px-2 py-0.5">
                  Auto from Employees — {fmtEur(autoStaffFromEmployees.monthlyTotal)}/mo ÷ working days
                </p>
              )}
              {!autoStaffFromEmployees && autoStaff && !dayData?.[date] && (
                <p className="text-[11px] text-green-700 bg-green-50 rounded px-2 py-0.5">
                  Auto from this week ({autoStaff.from})
                </p>
              )}
            </div>
          </Field>

          {/* Utilities — monthly auto */}
          <Field label="Utilities & rent (€)">
            <div className="space-y-1">
              <Input className="bg-yellow-50 border-yellow-300 focus:border-brand" inputMode="decimal"
                disabled={!isManager} placeholder="0"
                value={form.utilitiesRent > 0 ? String(form.utilitiesRent) : ""}
                onChange={(e) => set("utilitiesRent", e.target.value)} />
              {autoUtilities && !dayData?.[date] && (
                <p className="text-[11px] text-green-700 bg-green-50 rounded px-2 py-0.5">
                  Auto from Utilities page — {fmtEur(autoUtilities.monthlyTotal)}/mo ÷ {new Date(date.slice(0,7)+"-01T12:00:00").toLocaleDateString("en-GB",{month:"short"})}
                </p>
              )}
            </div>
          </Field>

          <Field label="Marketing logistics (€)">
            <div className="space-y-1">
              <Input className="bg-yellow-50 border-yellow-300 focus:border-brand" inputMode="decimal"
                disabled={!isManager} placeholder="0"
                value={form.marketingLogisticsCost > 0 ? String(form.marketingLogisticsCost) : ""}
                onChange={(e) => set("marketingLogisticsCost", e.target.value)} />
              {form.marketingLogisticsCost > 0 && autoDelivery.totalDelivery > 0 && (
                <p className="text-[11px] text-orange-700 bg-orange-50 rounded px-2 py-0.5">
                  Invoice {fmtEur(autoDelivery.totalDelivery)} − catering {fmtEur(catDelivery)} − marketing {fmtEur(form.marketingLogisticsCost)} = {fmtEur(Math.max(0, autoDelivery.totalDelivery - catDelivery - form.marketingLogisticsCost))} lunch
                </p>
              )}
            </div>
          </Field>
          {F("marketingCost", "Marketing (€)")}
        </div>
        <div className="bg-slate-100 rounded-lg px-3 py-2 text-sm space-y-1">
          <div className="flex justify-between text-xs text-muted"><span>Payment &amp; packaging (3%)</span><span>{fmtEur(packPay)}</span></div>
          <div className="flex justify-between font-semibold">
            <span>CM1</span>
            <span className={cm1 < 0 ? "text-warn" : ""}>{fmtEur(cm1, true)} <span className="text-xs font-normal text-muted">({pct(cm1, totalRev)})</span></span>
          </div>
          <div className="flex justify-between font-semibold border-t border-line pt-1">
            <span>CM2 (Operating result)</span>
            <span className={cm2 < 0 ? "text-bad" : "text-good"}>{fmtEur(cm2, true)} <span className="text-xs font-normal text-muted">({pct(cm2, totalRev)})</span></span>
          </div>
        </div>
      </Card>

      {/* KPIs */}
      <Card className="p-4 space-y-3">
        <h2 className="text-[11px] font-bold tracking-widest uppercase text-brand">KPIs</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {F("lunchMeals", "Lunch meals delivered")}
        </div>
        {form.lunchMeals > 0 && totalRev > 0 && (
          <div className="bg-slate-100 rounded-lg px-3 py-2 text-sm flex justify-between">
            <span>Revenue per meal</span>
            <span className="font-semibold">{fmtEur(totalRev / form.lunchMeals)}</span>
          </div>
        )}
      </Card>

      {isManager && dirty && (
        <Button className="w-full" onClick={save} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save {date} → updates Financials RS
        </Button>
      )}
    </div>
  );
}
