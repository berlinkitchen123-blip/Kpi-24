import { useState } from "react";
import { PlusCircle, Pencil, Trash2, Loader2, Users } from "lucide-react";
import { Badge, Button, Card, Input } from "@/components/ui";
import { Field, useToast } from "@/components/overlay";
import { useAuth, usePermissions } from "@/hooks/useAuth";
import { useEmployees } from "@/hooks/useLive";
import { data } from "@/lib/data";
import { fmtEur } from "@/lib/format";
import { calcPayroll } from "@/lib/germanPayroll";
import type { ContractType, Employee, TaxClass, WorkingHours } from "@/types";

const CONTRACT_LABELS: Record<ContractType, string> = {
  fulltime: "Full-time", parttime: "Part-time", minijob: "Minijob", agency: "Agency staff",
};

const CONTRACT_TONE: Record<ContractType, "green" | "brand" | "amber" | "neutral"> = {
  fulltime: "green", parttime: "brand", minijob: "amber", agency: "neutral",
};

const DAYS: { key: keyof WorkingHours; label: string }[] = [
  { key: "mon", label: "Mo" }, { key: "tue", label: "Tu" }, { key: "wed", label: "We" },
  { key: "thu", label: "Th" }, { key: "fri", label: "Fr" }, { key: "sat", label: "Sa" }, { key: "sun", label: "Su" },
];

const BLANK_HOURS: WorkingHours = { mon: 0, tue: 0, wed: 0, thu: 0, fri: 0, sat: 0, sun: 0 };

function emptyForm() {
  return {
    name: "", contractType: "fulltime" as ContractType, monthlySalary: "",
    taxClass: 1 as TaxClass,
    workingHours: { ...BLANK_HOURS },
    birthdate: "", startDate: "", active: true,
  };
}

export function Employees() {
  const { cityId } = useAuth();
  const { isManager } = usePermissions();
  const toast = useToast();
  const employees = useEmployees();

  const [editing, setEditing] = useState<Employee | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const openNew = () => { setForm(emptyForm()); setEditing(null); setShowForm(true); };
  const openEdit = (e: Employee) => {
    setForm({ name: e.name, contractType: e.contractType, monthlySalary: String(e.monthlySalary), taxClass: (e.taxClass ?? 1) as TaxClass, workingHours: { ...e.workingHours }, birthdate: e.birthdate, startDate: e.startDate, active: e.active });
    setEditing(e);
    setShowForm(true);
  };
  const cancel = () => { setShowForm(false); setEditing(null); };

  const totalWeeklyHours = Object.values(form.workingHours).reduce((s, h) => s + h, 0);

  const save = async () => {
    if (!form.name.trim() || !cityId) return toast("Name is required");
    const salary = parseFloat(String(form.monthlySalary).replace(",", "."));
    if (isNaN(salary) || salary < 0) return toast("Enter a valid salary");
    setSaving(true);
    await data.setEmployee(cityId, {
      ...(editing ? { id: editing.id } : {}),
      name: form.name.trim(), contractType: form.contractType, monthlySalary: salary,
      taxClass: form.taxClass,
      workingHours: form.workingHours, birthdate: form.birthdate, startDate: form.startDate, active: form.active,
    });
    setSaving(false);
    toast(editing ? "Employee updated" : "Employee added");
    cancel();
  };

  const remove = async (e: Employee) => {
    if (!cityId || !confirm(`Remove ${e.name}?`)) return;
    setDeleting(e.id);
    await data.deleteEmployee(cityId, e.id);
    setDeleting(null);
    toast(`${e.name} removed`);
  };

  const totalSalary = (employees ?? []).filter((e) => e.active).reduce((s, e) => s + e.monthlySalary, 0);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Employees</h1>
        {isManager && <Button size="sm" onClick={openNew}><PlusCircle className="h-3.5 w-3.5" /> Add employee</Button>}
      </div>

      {showForm && isManager && (
        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-semibold">{editing ? "Edit employee" : "New employee"}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Full name">
              <Input placeholder="e.g. Ahmad Karimi" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </Field>
            <Field label="Contract type">
              <select className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-brand" value={form.contractType} onChange={(e) => setForm((f) => ({ ...f, contractType: e.target.value as ContractType }))}>
                {Object.entries(CONTRACT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field label="Monthly salary (€ gross / Brutto)">
              <Input inputMode="decimal" placeholder="e.g. 2800" value={form.monthlySalary} onChange={(e) => setForm((f) => ({ ...f, monthlySalary: e.target.value }))} />
            </Field>
            <Field label="Steuerklasse (tax class)">
              <select className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-brand" value={form.taxClass} onChange={(e) => setForm((f) => ({ ...f, taxClass: Number(e.target.value) as TaxClass }))}>
                <option value={1}>Klasse 1 — Single / Default</option>
                <option value={2}>Klasse 2 — Single parent</option>
                <option value={3}>Klasse 3 — Married, higher earner</option>
                <option value={4}>Klasse 4 — Married, equal</option>
                <option value={5}>Klasse 5 — Married, lower earner</option>
                <option value={6}>Klasse 6 — Second job</option>
              </select>
            </Field>
            <Field label="Birthdate">
              <Input type="date" value={form.birthdate} onChange={(e) => setForm((f) => ({ ...f, birthdate: e.target.value }))} />
            </Field>
            <Field label="Start date">
              <Input type="date" value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
            </Field>
            <Field label="Status">
              <select className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-brand" value={form.active ? "active" : "inactive"} onChange={(e) => setForm((f) => ({ ...f, active: e.target.value === "active" }))}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </Field>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium text-muted">Working hours / day &nbsp;·&nbsp; total: <strong>{totalWeeklyHours} h/week</strong></p>
            <div className="flex gap-2 flex-wrap">
              {DAYS.map(({ key, label }) => (
                <div key={key} className="flex flex-col items-center gap-1">
                  <label className="text-[11px] text-muted">{label}</label>
                  <Input className="w-14 text-center" inputMode="numeric" value={form.workingHours[key] || ""} placeholder="0"
                    onChange={(e) => setForm((f) => ({ ...f, workingHours: { ...f.workingHours, [key]: parseFloat(e.target.value) || 0 } }))} />
                </div>
              ))}
            </div>
          </div>

          {/* Live payroll preview */}
          {(() => {
            const salary = parseFloat(String(form.monthlySalary).replace(",", "."));
            if (!salary || salary <= 0) return null;
            const p = calcPayroll(salary, form.taxClass, form.contractType);
            return (
              <div className="rounded-lg bg-slate-50 border border-line px-4 py-3 text-xs space-y-1">
                <div className="font-semibold text-sm mb-2">Payroll estimate (Gehaltsabrechnung)</div>
                <div className="flex justify-between"><span>Brutto</span><span className="font-semibold">{fmtEur(p.brutto)}</span></div>
                {p.totalSV > 0 && <>
                  <div className="flex justify-between text-muted"><span>RV (Rente) {(9.3).toFixed(1)}%</span><span>− {fmtEur(p.rv)}</span></div>
                  <div className="flex justify-between text-muted"><span>AV (Arbeitsl.) {(1.3).toFixed(1)}%</span><span>− {fmtEur(p.av)}</span></div>
                  <div className="flex justify-between text-muted"><span>KV (Kranken) {(9.0).toFixed(1)}%</span><span>− {fmtEur(p.kv)}</span></div>
                  <div className="flex justify-between text-muted"><span>PV (Pflege) {(1.7).toFixed(1)}%</span><span>− {fmtEur(p.pv)}</span></div>
                  <div className="flex justify-between border-t border-line pt-1 text-muted"><span>Total SV</span><span>− {fmtEur(p.totalSV)}</span></div>
                  <div className="flex justify-between text-muted"><span>Lohnsteuer (Kl.{form.taxClass})</span><span>− {fmtEur(p.lohnsteuer)}</span></div>
                </>}
                <div className="flex justify-between border-t border-line pt-1 font-bold text-brand"><span>Netto</span><span>{fmtEur(p.netto)}</span></div>
                <p className="text-muted italic pt-1">{p.note}</p>
              </div>
            );
          })()}

          <div className="flex gap-2">
            <Button size="sm" onClick={save} disabled={saving}>{saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Save</Button>
            <Button size="sm" variant="outline" onClick={cancel}>Cancel</Button>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Card className="p-4">
          <p className="text-xs text-muted">Active employees</p>
          <p className="mt-1 text-xl font-semibold">{(employees ?? []).filter((e) => e.active).length}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">Total monthly salary</p>
          <p className="mt-1 text-xl font-semibold">{fmtEur(totalSalary, true)}</p>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="border-b border-line px-4 py-3 text-sm font-semibold flex items-center gap-2">
          <Users className="h-4 w-4 text-muted" /> Team
        </div>
        {!employees ? (
          <div className="p-6 text-center text-sm text-muted">Loading…</div>
        ) : employees.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted">No employees yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {employees.map((e) => {
              const weeklyH = Object.values(e.workingHours).reduce((s, h) => s + h, 0);
              return (
                <li key={e.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium">{e.name}</span>
                      <Badge tone={CONTRACT_TONE[e.contractType]}>{CONTRACT_LABELS[e.contractType]}</Badge>
                      {!e.active && <Badge tone="neutral">Inactive</Badge>}
                    </div>
                    {(() => {
                      const p = calcPayroll(e.monthlySalary, e.taxClass ?? 1, e.contractType);
                      return (
                        <p className="text-xs text-muted mt-0.5">
                          <span className="text-ink font-medium">Brutto {fmtEur(p.brutto)}</span>
                          {p.totalSV > 0 && <> → <span className="text-good font-medium">Netto {fmtEur(p.netto)}</span> <span>(SV {fmtEur(p.totalSV)} + Steuer {fmtEur(p.lohnsteuer)})</span></>}
                          {p.totalSV === 0 && <> → <span className="text-good font-medium">Netto {fmtEur(p.netto)}</span> <span className="text-amber-600">(Minijob)</span></>}
                          {" · "}{weeklyH} h/wk · Kl.{e.taxClass ?? 1}</p>
                      );
                    })()}
                    <p className="text-xs text-muted mt-0.5">
                      {e.birthdate ? `Born ${e.birthdate}` : ""}
                      {e.startDate ? ` · Since ${e.startDate}` : ""}
                    </p>
                    <div className="flex gap-2 mt-1 flex-wrap">
                      {DAYS.filter(({ key }) => e.workingHours[key] > 0).map(({ key, label }) => (
                        <span key={key} className="text-[10px] bg-slate-100 rounded px-1.5 py-0.5">{label} {e.workingHours[key]}h</span>
                      ))}
                    </div>
                  </div>
                  {isManager && (
                    <div className="flex gap-1">
                      <Button size="icon" variant="ghost" onClick={() => openEdit(e)}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button size="icon" variant="ghost" onClick={() => remove(e)} disabled={deleting === e.id}>
                        {deleting === e.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5 text-bad" />}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
