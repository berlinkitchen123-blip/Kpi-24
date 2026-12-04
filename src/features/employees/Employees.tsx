import { useState } from "react";
import { PlusCircle, Pencil, Trash2, Loader2, Users } from "lucide-react";
import { Badge, Button, Card, Input } from "@/components/ui";
import { Field, useToast } from "@/components/overlay";
import { useAuth, usePermissions } from "@/hooks/useAuth";
import { useEmployees } from "@/hooks/useLive";
import { data } from "@/lib/data";
import { fmtEur } from "@/lib/format";
import type { ContractType, Employee, EmployeeRole, WorkingHours } from "@/types";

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
    name: "", contractType: "fulltime" as ContractType,
    employeeRole: "kitchen" as EmployeeRole,
    monthlySalary: "",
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
    setForm({ name: e.name, contractType: e.contractType, employeeRole: e.employeeRole ?? "kitchen", monthlySalary: String(e.monthlySalary), workingHours: { ...e.workingHours }, birthdate: e.birthdate, startDate: e.startDate, active: e.active });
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
      name: form.name.trim(), contractType: form.contractType, employeeRole: form.employeeRole,
      monthlySalary: salary,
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
            <Field label="Role">
              <select className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-brand" value={form.employeeRole} onChange={(e) => setForm((f) => ({ ...f, employeeRole: e.target.value as EmployeeRole }))}>
                <option value="kitchen">🍳 Kitchen — costs counted in Kitchen Staff</option>
                <option value="logistics">🚐 Logistics — costs counted in Total Delivery</option>
              </select>
            </Field>
            <Field label="Monthly salary (€ gross)">
              <Input inputMode="decimal" placeholder="e.g. 2800" value={form.monthlySalary} onChange={(e) => setForm((f) => ({ ...f, monthlySalary: e.target.value }))} />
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
                      <Badge tone={e.employeeRole === "logistics" ? "amber" : "brand"}>{e.employeeRole === "logistics" ? "🚐 Logistics" : "🍳 Kitchen"}</Badge>
                      {!e.active && <Badge tone="neutral">Inactive</Badge>}
                    </div>
                    <p className="text-xs text-muted mt-0.5">
                      {fmtEur(e.monthlySalary)}/mo · {weeklyH} h/wk
                      {e.birthdate ? ` · Born ${e.birthdate}` : ""}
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
