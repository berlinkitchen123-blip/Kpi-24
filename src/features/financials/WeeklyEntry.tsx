/**
 * Weekly Data Entry — fill the yellow cells from Numbers_Remscheid.xlsx.
 * Data saved here flows automatically to Financials RS.
 */
import { useEffect, useState } from "react";
import { Save, Loader2, ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Card, Input } from "@/components/ui";
import { Field, useToast } from "@/components/overlay";
import { useAuth, usePermissions } from "@/hooks/useAuth";
import { useDayEntries } from "@/hooks/useLive";
import { data } from "@/lib/data";
import { fmtEur, fmtPct } from "@/lib/format";
import { weekLabel, weekMonday } from "@/lib/kpi";
import type { DayEntry } from "@/types";

const PACK_RATE = 0.03;

type FormState = Omit<DayEntry, "id" | "updatedAt" | "deliveryAuto">;

function emptyForm(): FormState {
  return {
    lunchRevenue: 0, cateringRevenue: 0, otherRevenue: 0,
    lunchFoodCost: 0, cateringFoodCost: 0, marketingFoodCost: 0, waste: 0,
    totalDelivery: 0, logisticsCost: 0, marketingLogisticsCost: 0,
    kitchenStaffCost: 0, utilitiesRent: 0, marketingCost: 0,
    lunchMeals: 0,
  };
}

function calcPL(f: FormState) {
  const totalRev = f.lunchRevenue + f.cateringRevenue + f.otherRevenue;
  const totalCOGS = f.lunchFoodCost + f.cateringFoodCost + (f.marketingFoodCost || 0) + f.waste;
  const grossMargin = totalRev - totalCOGS;
  const packPay = totalRev * PACK_RATE;
  const cm1 = grossMargin - f.totalDelivery - f.logisticsCost - (f.marketingLogisticsCost || 0) - packPay;
  const cm2 = cm1 - f.kitchenStaffCost - f.utilitiesRent;
  return { totalRev, totalCOGS, grossMargin, packPay, cm1, cm2 };
}

const p = (s: string | number) => parseFloat(String(s).replace(",", ".")) || 0;
const eur = (n: number) => fmtEur(n, true);
const pct = (a: number, b: number) => b > 0 ? fmtPct((a / b) * 100) : "–";

function prevMonday(monday: string) {
  const d = new Date(monday + "T12:00:00"); d.setDate(d.getDate() - 7);
  return d.toISOString().slice(0, 10);
}
function nextMonday(monday: string) {
  const d = new Date(monday + "T12:00:00"); d.setDate(d.getDate() + 7);
  return d.toISOString().slice(0, 10);
}

export function WeeklyEntry() {
  const { cityId } = useAuth();
  const { isManager } = usePermissions();
  const toast = useToast();

  // Current week = this Monday
  const [monday, setMonday] = useState(() => weekMonday(new Date().toISOString().slice(0, 10)));
  const fri = (() => { const d = new Date(monday + "T12:00:00"); d.setDate(d.getDate() + 6); return d.toISOString().slice(0, 10); })();
  const weekData = useDayEntries(monday, fri);

  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  // Load saved data when week changes
  useEffect(() => {
    const saved = weekData?.[monday];
    if (saved) {
      setForm({ lunchRevenue: saved.lunchRevenue, cateringRevenue: saved.cateringRevenue, otherRevenue: saved.otherRevenue, lunchFoodCost: saved.lunchFoodCost, cateringFoodCost: saved.cateringFoodCost, marketingFoodCost: saved.marketingFoodCost || 0, waste: saved.waste, totalDelivery: saved.totalDelivery, logisticsCost: saved.logisticsCost, marketingLogisticsCost: saved.marketingLogisticsCost || 0, kitchenStaffCost: saved.kitchenStaffCost, utilitiesRent: saved.utilitiesRent, marketingCost: saved.marketingCost, lunchMeals: saved.lunchMeals });
    } else {
      setForm(emptyForm());
    }
    setDirty(false);
  }, [monday, JSON.stringify(weekData)]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof FormState, v: string) => {
    setForm((f) => ({ ...f, [k]: p(v) }));
    setDirty(true);
  };

  const save = async () => {
    if (!cityId) return;
    setSaving(true);
    await data.setDayEntry(cityId, monday, form);
    setSaving(false);
    setDirty(false);
    toast(`${weekLabel(monday)} saved → Financials RS updated`);
  };

  const { totalRev, totalCOGS, grossMargin, packPay, cm1, cm2 } = calcPL(form);
  const isNextDisabled = monday >= weekMonday(new Date().toISOString().slice(0, 10));

  const inp = (k: keyof FormState, label: string, hint?: string) => (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <Input
          className="bg-yellow-50 border-yellow-300 focus:border-brand"
          inputMode="decimal"
          disabled={!isManager}
          placeholder="0"
          value={form[k] > 0 ? String(form[k]) : ""}
          onChange={(e) => set(k, e.target.value)}
        />
        {hint && <span className="text-xs text-muted whitespace-nowrap">{hint}</span>}
      </div>
    </Field>
  );

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Weekly Entry</h1>
        <div className="flex items-center gap-1">
          <Button size="icon" variant="outline" onClick={() => setMonday(prevMonday(monday))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="px-3 text-sm font-semibold">{weekLabel(monday)}
            <span className="ml-1 font-normal text-muted">({monday})</span>
          </span>
          <Button size="icon" variant="outline" onClick={() => setMonday(nextMonday(monday))} disabled={isNextDisabled}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        {isManager && (
          <Button onClick={save} disabled={saving || !dirty}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {dirty ? "Save" : "Saved"}
          </Button>
        )}
      </div>

      <p className="text-xs text-muted">Fill all amounts in € net (excl. VAT). Data saves to Financials RS automatically on save.</p>

      {/* REVENUE */}
      <Card className="p-4 space-y-3">
        <h2 className="text-xs font-bold tracking-widest uppercase text-brand">Revenue</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {inp("lunchRevenue", "Daily Lunch revenue (net €)")}
          {inp("cateringRevenue", "Catering revenue (net €)")}
          {inp("otherRevenue", "Other revenue (pantry etc.)")}
        </div>
        <div className="rounded-lg bg-brand-soft px-4 py-2 text-sm font-semibold text-brand">
          Total Revenue: {eur(totalRev)}
        </div>
      </Card>

      {/* COST OF GOODS */}
      <Card className="p-4 space-y-3">
        <h2 className="text-xs font-bold tracking-widest uppercase text-brand">Cost of Goods</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {inp("lunchFoodCost", "Daily Lunch food cost (€)")}
          {inp("cateringFoodCost", "Catering food cost (€)")}
          {inp("waste", "Waste (€)")}
        </div>
        <div className="rounded-lg bg-slate-100 px-4 py-2 text-sm space-y-1">
          <div className="flex justify-between">
            <span>Total COGS</span><span className="font-semibold">{eur(totalCOGS)}</span>
          </div>
          <div className="flex justify-between text-muted">
            <span>Food cost %</span>
            <span className={totalRev > 0 && totalCOGS / totalRev > 0.32 ? "text-warn font-semibold" : ""}>
              {pct(totalCOGS, totalRev)}{totalRev > 0 && totalCOGS / totalRev > 0.32 ? " ⚠ over target" : ""}
            </span>
          </div>
          <div className="flex justify-between font-semibold">
            <span>Gross Margin</span><span>{eur(grossMargin)} ({pct(grossMargin, totalRev)})</span>
          </div>
        </div>
      </Card>

      {/* OPERATIONAL */}
      <Card className="p-4 space-y-3">
        <h2 className="text-xs font-bold tracking-widest uppercase text-brand">Operational Costs</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {inp("totalDelivery", "Total Delivery cost (€)", "(lunch + catering)")}
          {inp("logisticsCost", "Other Logistics cost (€)", "(tolls, repairs…)")}
          {inp("kitchenStaffCost", "Kitchen staff cost (€)")}
          {inp("utilitiesRent", "Utilities & rent / leasing (€)")}
          {inp("marketingCost", "Marketing cost (€)")}
        </div>
        <div className="rounded-lg bg-slate-100 px-4 py-2 text-sm space-y-1">
          <div className="flex justify-between text-muted">
            <span>Payment &amp; packaging (3%)</span><span>{eur(packPay)}</span>
          </div>
          <div className="flex justify-between font-semibold">
            <span>CM1</span>
            <span className={cm1 < 0 ? "text-warn" : ""}>{eur(cm1)} ({pct(cm1, totalRev)})</span>
          </div>
          <div className="flex justify-between font-semibold">
            <span>CM2 (Operating result)</span>
            <span className={cm2 < 0 ? "text-bad" : "text-good"}>{eur(cm2)} ({pct(cm2, totalRev)})</span>
          </div>
        </div>
      </Card>

      {/* KPIs */}
      <Card className="p-4 space-y-3">
        <h2 className="text-xs font-bold tracking-widest uppercase text-brand">KPIs</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {inp("lunchMeals", "Lunch meals delivered")}
        </div>
        {form.lunchMeals > 0 && (
          <div className="rounded-lg bg-slate-100 px-4 py-2 text-sm flex justify-between">
            <span>Revenue per lunch meal</span>
            <span className="font-semibold">{fmtEur(totalRev / form.lunchMeals)}</span>
          </div>
        )}
      </Card>

      {isManager && dirty && (
        <Button className="w-full" onClick={save} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save {weekLabel(monday)} → updates Financials RS
        </Button>
      )}
    </div>
  );
}
