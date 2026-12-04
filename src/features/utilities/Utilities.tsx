import { useEffect, useMemo, useState } from "react";
import { Save, Loader2, PlusCircle, Pencil, Trash2, Zap } from "lucide-react";
import { Badge, Button, Card, Input } from "@/components/ui";
import { Field, useToast } from "@/components/overlay";
import { MonthPicker } from "@/components/MonthPicker";
import { useAuth, usePermissions } from "@/hooks/useAuth";
import { useMeterReadings, useUtilityItems } from "@/hooks/useLive";
import { data } from "@/lib/data";
import { currentMonth, fmtEur, todayIso } from "@/lib/format";
import { lastMonths, monthLabel } from "@/lib/kpi";
import { parseAmount } from "@/features/expenses/ExpenseForm";
import type { UtilityCategory, UtilityItem } from "@/types";

const toStr = (n: number | undefined) => (n ? String(n).replace(".", ",") : "");

const CAT_LABELS: Record<UtilityCategory, string> = {
  electricity: "Electricity", gas: "Gas", water: "Water", internet: "Internet",
  rent: "Rent", leasing: "Leasing", insurance: "Insurance", other: "Other",
};

const CAT_TONE: Record<UtilityCategory, "amber" | "brand" | "green" | "neutral"> = {
  electricity: "amber", gas: "amber", water: "brand", internet: "neutral",
  rent: "neutral", leasing: "neutral", insurance: "green", other: "neutral",
};

export function Utilities() {
  const { cityId, user } = useAuth();
  const { isManager } = usePermissions();
  const toast = useToast();
  const [month, setMonth] = useState(currentMonth());
  const history = useMemo(() => lastMonths(month, 6), [month]);
  const readings = useMeterReadings(history);
  const stored = readings?.[month];
  const utilityItems = useUtilityItems();

  // Meter form
  const [meterForm, setMeterForm] = useState({ electricity: "", water: "" });
  const [meterSaving, setMeterSaving] = useState(false);

  useEffect(() => {
    setMeterForm({ electricity: toStr(stored?.electricityKwh), water: toStr(stored?.waterM3) });
  }, [month, JSON.stringify(stored)]); // eslint-disable-line react-hooks/exhaustive-deps

  const elValue = parseAmount(meterForm.electricity || "0");
  const waValue = parseAmount(meterForm.water || "0");
  const meterInvalid = Number.isNaN(elValue) || Number.isNaN(waValue);

  const saveMeter = async () => {
    if (meterInvalid) return toast("Check the numbers");
    setMeterSaving(true);
    await data.setMeterReading(cityId!, month, {
      electricityKwh: elValue, waterM3: waValue,
      readAt: todayIso(), enteredBy: user?.uid ?? "", enteredByName: user?.name ?? "",
    });
    setMeterSaving(false);
    toast(`Meter readings saved for ${month}`);
  };

  // Utility items form
  const [showItemForm, setShowItemForm] = useState(false);
  const [editingItem, setEditingItem] = useState<UtilityItem | null>(null);
  const [itemForm, setItemForm] = useState({ name: "", category: "electricity" as UtilityCategory, monthlyCharge: "" });
  const [itemSaving, setItemSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const openNewItem = () => { setItemForm({ name: "", category: "electricity", monthlyCharge: "" }); setEditingItem(null); setShowItemForm(true); };
  const openEditItem = (item: UtilityItem) => {
    setItemForm({ name: item.name, category: item.category, monthlyCharge: String(item.monthlyCharge) });
    setEditingItem(item); setShowItemForm(true);
  };
  const cancelItem = () => { setShowItemForm(false); setEditingItem(null); };

  const saveItem = async () => {
    if (!itemForm.name.trim() || !cityId) return toast("Name is required");
    const charge = parseFloat(String(itemForm.monthlyCharge).replace(",", "."));
    if (isNaN(charge) || charge < 0) return toast("Enter a valid amount");
    setItemSaving(true);
    await data.setUtilityItem(cityId, {
      ...(editingItem ? { id: editingItem.id } : {}),
      name: itemForm.name.trim(), category: itemForm.category, monthlyCharge: charge,
    });
    setItemSaving(false);
    toast(editingItem ? "Updated" : "Item added");
    cancelItem();
  };

  const removeItem = async (item: UtilityItem) => {
    if (!cityId || !confirm(`Remove "${item.name}"?`)) return;
    setDeleting(item.id);
    await data.deleteUtilityItem(cityId, item.id);
    setDeleting(null);
    toast(`"${item.name}" removed`);
  };

  const totalMonthly = (utilityItems ?? []).reduce((s, i) => s + i.monthlyCharge, 0);
  const sorted = [...history].reverse();

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Utilities</h1>
        <MonthPicker value={month} onChange={setMonth} />
      </div>

      {/* Utility Items */}
      <Card className="overflow-hidden">
        <div className="border-b border-line px-4 py-3 flex items-center gap-2">
          <Zap className="h-4 w-4 text-muted" />
          <h2 className="text-sm font-semibold flex-1">Fixed monthly charges</h2>
          <span className="text-sm font-semibold text-muted">{fmtEur(totalMonthly)}/mo</span>
          {isManager && <Button size="sm" variant="outline" onClick={openNewItem}><PlusCircle className="h-3.5 w-3.5" /> Add item</Button>}
        </div>

        {showItemForm && isManager && (
          <div className="p-4 border-b border-line space-y-3 bg-slate-50">
            <h3 className="text-sm font-semibold">{editingItem ? "Edit item" : "New utility item"}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name">
                <Input placeholder="e.g. Kitchen rent" value={itemForm.name} onChange={(e) => setItemForm((f) => ({ ...f, name: e.target.value }))} />
              </Field>
              <Field label="Category">
                <select className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-brand" value={itemForm.category} onChange={(e) => setItemForm((f) => ({ ...f, category: e.target.value as UtilityCategory }))}>
                  {Object.entries(CAT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="Monthly charge (€)">
                <Input inputMode="decimal" placeholder="e.g. 1200" value={itemForm.monthlyCharge} onChange={(e) => setItemForm((f) => ({ ...f, monthlyCharge: e.target.value }))} />
              </Field>
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={saveItem} disabled={itemSaving}>{itemSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Save</Button>
              <Button size="sm" variant="outline" onClick={cancelItem}>Cancel</Button>
            </div>
          </div>
        )}

        {!utilityItems ? (
          <div className="p-6 text-center text-sm text-muted">Loading…</div>
        ) : utilityItems.length === 0 ? (
          <p className="p-4 text-center text-sm text-muted">No utility items. Add rent, electricity, internet, etc.</p>
        ) : (
          <ul className="divide-y divide-line">
            {utilityItems.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{item.name}</span>
                    <Badge tone={CAT_TONE[item.category]}>{CAT_LABELS[item.category]}</Badge>
                  </div>
                </div>
                <span className="tabular font-semibold">{fmtEur(item.monthlyCharge)}/mo</span>
                {isManager && (
                  <div className="flex gap-1">
                    <Button size="icon" variant="ghost" onClick={() => openEditItem(item)}><Pencil className="h-3.5 w-3.5" /></Button>
                    <Button size="icon" variant="ghost" onClick={() => removeItem(item)} disabled={deleting === item.id}>
                      {deleting === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5 text-bad" />}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Meter readings */}
      <Card className="p-4">
        <h2 className="mb-3 text-sm font-semibold">Electricity &amp; water meter reading</h2>
        <p className="mb-3 text-xs text-muted">Record the meter reading on the 1st of the month.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Electricity (kWh)">
            <Input aria-label="Electricity kWh" inputMode="decimal" disabled={!isManager} value={meterForm.electricity} onChange={(e) => setMeterForm((f) => ({ ...f, electricity: e.target.value }))} />
          </Field>
          <Field label="Water (m³)">
            <Input aria-label="Water m3" inputMode="decimal" disabled={!isManager} value={meterForm.water} onChange={(e) => setMeterForm((f) => ({ ...f, water: e.target.value }))} />
          </Field>
        </div>
        {isManager && (
          <Button size="sm" className="mt-4" onClick={saveMeter} disabled={meterInvalid || meterSaving}>
            {meterSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save reading
          </Button>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">Meter history</h2>
        </div>
        <ul className="divide-y divide-line">
          {sorted.map((m) => {
            const r = readings?.[m];
            return (
              <li key={m} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="flex-1 font-medium">{monthLabel(m, "long")}</span>
                <span className="tabular w-24 text-right text-muted">{r ? `${r.electricityKwh} kWh` : "—"}</span>
                <span className="tabular w-24 text-right text-muted">{r ? `${r.waterM3} m³` : "—"}</span>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
