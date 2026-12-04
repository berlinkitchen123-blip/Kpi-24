/**
 * Daily Entry — enter each day's P&L data.
 * Saves to Firestore as dayEntries/{YYYY-MM-DD}.
 * Data flows to Financials RS (weekly/monthly/yearly view).
 */
import { useEffect, useState } from "react";
import { Save, Loader2, ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Card, Input } from "@/components/ui";
import { Field, useToast } from "@/components/overlay";
import { useAuth, usePermissions } from "@/hooks/useAuth";
import { useDayEntries } from "@/hooks/useLive";
import { data } from "@/lib/data";
import { fmtEur, fmtPct, todayIso } from "@/lib/format";
import type { DayEntry } from "@/types";

const PACK_RATE = 0.03;
const p = (s: string | number) => parseFloat(String(s).replace(",", ".")) || 0;

type Form = Omit<DayEntry, "id" | "updatedAt">;
const empty = (): Form => ({
  lunchRevenue: 0, cateringRevenue: 0, otherRevenue: 0,
  lunchFoodCost: 0, cateringFoodCost: 0, waste: 0,
  totalDelivery: 0, logisticsCost: 0,
  kitchenStaffCost: 0, utilitiesRent: 0, marketingCost: 0,
  lunchMeals: 0,
});

function calc(f: Form) {
  const totalRev = f.lunchRevenue + f.cateringRevenue + f.otherRevenue;
  const totalCOGS = f.lunchFoodCost + f.cateringFoodCost + f.waste;
  const gm = totalRev - totalCOGS;
  const packPay = totalRev * PACK_RATE;
  const cm1 = gm - f.totalDelivery - f.logisticsCost - packPay;
  const cm2 = cm1 - f.kitchenStaffCost - f.utilitiesRent;
  return { totalRev, totalCOGS, gm, packPay, cm1, cm2 };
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
  const [form, setForm] = useState<Form>(empty());
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const saved = dayData?.[date];
    setForm(saved ? { lunchRevenue: saved.lunchRevenue, cateringRevenue: saved.cateringRevenue, otherRevenue: saved.otherRevenue, lunchFoodCost: saved.lunchFoodCost, cateringFoodCost: saved.cateringFoodCost, waste: saved.waste, totalDelivery: saved.totalDelivery, logisticsCost: saved.logisticsCost, kitchenStaffCost: saved.kitchenStaffCost, utilitiesRent: saved.utilitiesRent, marketingCost: saved.marketingCost, lunchMeals: saved.lunchMeals } : empty());
    setDirty(false);
  }, [date, JSON.stringify(dayData)]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof Form, val: string) => { setForm((f) => ({ ...f, [k]: p(val) })); setDirty(true); };

  const save = async () => {
    if (!cityId) return;
    setSaving(true);
    await data.setDayEntry(cityId, date, form);
    setSaving(false); setDirty(false);
    toast(`${date} saved → Financials RS updated`);
  };

  const { totalRev, totalCOGS, gm, packPay, cm1, cm2 } = calc(form);
  const fcPct = totalRev > 0 ? totalCOGS / totalRev : 0;
  const pct = (a: number, b: number) => b > 0 ? fmtPct((a / b) * 100) : "–";
  const isToday = date === todayIso();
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
            <input type="date" value={date} max={todayIso()}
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
          {F("cateringRevenue", "Catering revenue (€)")}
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
          {F("cateringFoodCost", "Catering food cost (€)")}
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
          {F("totalDelivery", "Total Delivery (€)", "(lunch + catering)")}
          {F("logisticsCost", "Other Logistics (€)")}
          {F("kitchenStaffCost", "Kitchen staff (€)")}
          {F("utilitiesRent", "Utilities & rent (€)")}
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
