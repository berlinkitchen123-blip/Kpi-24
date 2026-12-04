import { useState } from "react";
import { PlusCircle, Fuel as FuelIcon } from "lucide-react";
import { Button, Card, Input } from "@/components/ui";
import { Field, useToast } from "@/components/overlay";
import { useAuth, usePermissions } from "@/hooks/useAuth";
import { useAllExpenses } from "@/hooks/useLive";
import { data } from "@/lib/data";
import { fmtDate, fmtEur, todayIso, currentMonth } from "@/lib/format";
import { MonthPicker } from "@/components/MonthPicker";
import { monthRange } from "@/lib/kpi";

const VEHICLES = ["Van 1", "Van 2", "Van 3"];

export function Fuel() {
  const { cityId, user } = useAuth();
  const { isManager } = usePermissions();
  const toast = useToast();
  const allExp = useAllExpenses();
  const [month, setMonth] = useState(currentMonth());
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ date: todayIso(), vehicle: VEHICLES[0], litres: "", pricePerLitre: "", totalEur: "", note: "" });
  const [saving, setSaving] = useState(false);

  const { from, to } = monthRange(month);
  const fuelEntries = allExp?.filter((e) => e.category === "fuel" && e.date >= from && e.date <= to) ?? [];

  const totalSpend = fuelEntries.reduce((s, e) => s + e.amount, 0);

  const save = async () => {
    const amount = parseFloat(form.totalEur.replace(",", "."));
    if (!amount || amount <= 0 || !cityId) return toast("Enter a valid total");
    setSaving(true);
    await data.addExpense(cityId, {
      cityId, date: form.date, amount, vatRate: 19, category: "fuel", subcategory: "Diesel",
      supplier: form.vehicle, paymentMethod: "card", receiptUrl: null,
      enteredBy: user?.uid ?? "", enteredByName: user?.name ?? "",
      status: isManager ? "approved" : "pending",
      note: `${form.litres ? form.litres + " L" : ""}${form.note ? " – " + form.note : ""}`.trim(),
      vehicleId: form.vehicle,
    });
    setSaving(false);
    toast("Fuel entry saved");
    setForm({ date: todayIso(), vehicle: VEHICLES[0], litres: "", pricePerLitre: "", totalEur: "", note: "" });
    setShowForm(false);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Fuel &amp; Vehicles</h1>
        <MonthPicker value={month} onChange={setMonth} />
        <Button size="sm" onClick={() => setShowForm((v) => !v)}>
          <PlusCircle className="h-3.5 w-3.5" /> Add fill-up
        </Button>
      </div>

      {showForm && (
        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-semibold">New fuel entry</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Date">
              <Input type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
            </Field>
            <Field label="Vehicle">
              <select className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-brand" value={form.vehicle} onChange={(e) => setForm((f) => ({ ...f, vehicle: e.target.value }))}>
                {VEHICLES.map((v) => <option key={v}>{v}</option>)}
              </select>
            </Field>
            <Field label="Litres">
              <Input inputMode="decimal" placeholder="e.g. 45" value={form.litres} onChange={(e) => setForm((f) => ({ ...f, litres: e.target.value }))} />
            </Field>
            <Field label="€ / litre">
              <Input inputMode="decimal" placeholder="e.g. 1.79" value={form.pricePerLitre} onChange={(e) => setForm((f) => ({ ...f, pricePerLitre: e.target.value }))} />
            </Field>
            <Field label="Total € (gross)">
              <Input inputMode="decimal" placeholder="e.g. 80.55" value={form.totalEur} onChange={(e) => setForm((f) => ({ ...f, totalEur: e.target.value }))} />
            </Field>
            <Field label="Note">
              <Input placeholder="Motorway, city…" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
            </Field>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={save} disabled={saving}>Save</Button>
            <Button size="sm" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs text-muted">Month spend</p>
          <p className="mt-1 text-xl font-semibold">{fmtEur(totalSpend, true)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">Fill-ups</p>
          <p className="mt-1 text-xl font-semibold">{fuelEntries.length}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">Avg per fill-up</p>
          <p className="mt-1 text-xl font-semibold">{fuelEntries.length ? fmtEur(totalSpend / fuelEntries.length) : "–"}</p>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="border-b border-line px-4 py-3 text-sm font-semibold flex items-center gap-2">
          <FuelIcon className="h-4 w-4 text-muted" /> Fill-up log
        </div>
        {fuelEntries.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted">No fuel entries for this month.</p>
        ) : (
          <ul className="divide-y divide-line">
            {fuelEntries.map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <div className="flex-1 min-w-0">
                  <p className="font-medium">{e.supplier}</p>
                  <p className="text-xs text-muted">{e.note}</p>
                </div>
                <span className="text-muted text-xs">{fmtDate(e.date)}</span>
                <span className="tabular font-semibold">{fmtEur(e.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <p className="text-xs text-muted">Fuel entries are stored as expenses under the "Fuel" category and appear in the Expenses list.</p>
    </div>
  );
}
