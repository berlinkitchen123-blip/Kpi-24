import { useMemo, useState } from "react";
import {
  BarChart, Bar, LineChart, Line, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from "recharts";
import { Card } from "@/components/ui";
import { MonthPicker } from "@/components/MonthPicker";
import { useAllExpenses, useBudgets, useRevenue, useEmployees, useUtilityItems } from "@/hooks/useLive";
import { currentMonth, fmtEur, fmtPct } from "@/lib/format";
import { lastMonths, monthLabel, monthRange } from "@/lib/kpi";
import { EXPENSE_CATEGORIES } from "@/types";

const COLORS = ["#0d9488", "#3b82f6", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#10b981"];

export function Reports() {
  const [month, setMonth] = useState(currentMonth());
  const months12 = useMemo(() => lastMonths(month, 12), [month]);
  const expenses = useAllExpenses();
  const budgets = useBudgets(months12);
  const revenue = useRevenue(months12);
  const employees = useEmployees();
  const utilityItems = useUtilityItems();

  // ---- Spend by month (bar chart) ----
  const spendByMonth = useMemo(() => {
    if (!expenses || !revenue) return [];
    return months12.map((m) => {
      const { from, to } = monthRange(m);
      const spend = expenses.filter((e) => e.date >= from && e.date <= to).reduce((s, e) => s + e.amount, 0);
      const rev = revenue[m]?.amount ?? 0;
      return { label: monthLabel(m, "short"), spend: Math.round(spend), revenue: Math.round(rev) };
    });
  }, [expenses, revenue, months12]);

  // ---- Spend by category (pie chart for current month) ----
  const spendByCategory = useMemo(() => {
    if (!expenses) return [];
    const { from, to } = monthRange(month);
    const map: Record<string, number> = {};
    expenses.filter((e) => e.date >= from && e.date <= to).forEach((e) => {
      map[e.category] = (map[e.category] ?? 0) + e.amount;
    });
    return EXPENSE_CATEGORIES.map((c) => ({ name: c.label, value: Math.round(map[c.id] ?? 0) })).filter((x) => x.value > 0);
  }, [expenses, month]);

  // ---- Budget vs actual (bar chart) ----
  const budgetActual = useMemo(() => {
    if (!expenses || !budgets) return [];
    const { from, to } = monthRange(month);
    const actuals: Record<string, number> = {};
    expenses.filter((e) => e.date >= from && e.date <= to).forEach((e) => {
      actuals[e.category] = (actuals[e.category] ?? 0) + e.amount;
    });
    const bud = budgets[month] ?? {};
    return EXPENSE_CATEGORIES.map((c) => ({
      name: c.label.replace("&", "&").slice(0, 12),
      actual: Math.round(actuals[c.id] ?? 0),
      budget: Math.round(bud[c.id] ?? 0),
    })).filter((x) => x.actual > 0 || x.budget > 0);
  }, [expenses, budgets, month]);

  // ---- Employee salary breakdown ----
  const empData = useMemo(() => {
    if (!employees) return [];
    const map: Record<string, number> = {};
    employees.filter((e) => e.active).forEach((e) => { map[e.contractType] = (map[e.contractType] ?? 0) + e.monthlySalary; });
    const labels: Record<string, string> = { fulltime: "Full-time", parttime: "Part-time", minijob: "Minijob", agency: "Agency" };
    return Object.entries(map).map(([k, v]) => ({ name: labels[k] ?? k, value: Math.round(v) }));
  }, [employees]);

  // ---- Utility fixed charges ----
  const utilData = useMemo(() => {
    if (!utilityItems) return [];
    return utilityItems.map((u) => ({ name: u.name.slice(0, 20), value: u.monthlyCharge }));
  }, [utilityItems]);

  // ---- Revenue trend ----
  const revTrend = useMemo(() => {
    if (!revenue) return [];
    return months12.map((m) => ({ label: monthLabel(m, "short"), revenue: Math.round(revenue[m]?.amount ?? 0), dishes: revenue[m]?.dishesSold ?? 0 }));
  }, [revenue, months12]);

  // ---- Headline KPIs ----
  const { from: mFrom, to: mTo } = monthRange(month);
  const monthExp = useMemo(() => expenses?.filter((e) => e.date >= mFrom && e.date <= mTo) ?? [], [expenses, mFrom, mTo]);
  const totalSpend = monthExp.reduce((s, e) => s + e.amount, 0);
  const monthRevenue = revenue?.[month]?.amount ?? 0;
  const margin = monthRevenue ? monthRevenue - totalSpend : null;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Reports</h1>
        <MonthPicker value={month} onChange={setMonth} />
      </div>

      {/* KPI tiles */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-muted">Month spend</p>
          <p className="mt-1 text-xl font-bold">{fmtEur(totalSpend, true)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">Month revenue</p>
          <p className="mt-1 text-xl font-bold">{monthRevenue ? fmtEur(monthRevenue, true) : "–"}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">Margin</p>
          <p className="mt-1 text-xl font-bold" style={{ color: margin != null ? (margin >= 0 ? "#0d9488" : "#ef4444") : undefined }}>
            {margin != null ? fmtEur(margin, true) : "–"}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">Employees (active)</p>
          <p className="mt-1 text-xl font-bold">{(employees ?? []).filter((e) => e.active).length}</p>
        </Card>
      </div>

      {/* Spend vs Revenue trend */}
      <Card className="p-4">
        <h2 className="mb-4 text-sm font-semibold">Spend vs Revenue — 12 months</h2>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={spendByMonth} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} />
            <YAxis tickFormatter={(v) => `€${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v) => fmtEur(v as number, true)} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="revenue" name="Revenue" fill="#0d9488" radius={[3, 3, 0, 0]} />
            <Bar dataKey="spend" name="Spend" fill="#94a3b8" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </Card>

      {/* Budget vs Actual */}
      <Card className="p-4">
        <h2 className="mb-4 text-sm font-semibold">Budget vs Actual — {monthLabel(month, "long")}</h2>
        {budgetActual.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">No expenses for this month.</p>
        ) : (
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={budgetActual} layout="vertical" margin={{ top: 0, right: 8, left: 60, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
              <XAxis type="number" tickFormatter={(v) => `€${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 10 }} />
              <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={60} />
              <Tooltip formatter={(v) => fmtEur(v as number, true)} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="actual" name="Actual" fill="#0d9488" radius={[0, 3, 3, 0]} />
              <Bar dataKey="budget" name="Budget" fill="#e2e8f0" radius={[0, 3, 3, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Spend by category pie */}
        <Card className="p-4">
          <h2 className="mb-4 text-sm font-semibold">Spend by category — {monthLabel(month, "long")}</h2>
          {spendByCategory.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">No expenses.</p>
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie data={spendByCategory} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={({ name, percent }) => `${name} ${fmtPct((percent ?? 0) * 100)}`} labelLine={false}>
                  {spendByCategory.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(v) => fmtEur(v as number, true)} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </Card>

        {/* Revenue trend line */}
        <Card className="p-4">
          <h2 className="mb-4 text-sm font-semibold">Revenue trend — 12 months</h2>
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={revTrend} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} />
              <YAxis tickFormatter={(v) => `€${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 10 }} />
              <Tooltip formatter={(v) => fmtEur(v as number, true)} />
              <Line type="monotone" dataKey="revenue" name="Revenue" stroke="#0d9488" strokeWidth={2} dot={{ r: 3 }} />
            </LineChart>
          </ResponsiveContainer>
        </Card>

        {/* Employee salary breakdown */}
        {empData.length > 0 && (
          <Card className="p-4">
            <h2 className="mb-4 text-sm font-semibold">Salary by contract type</h2>
            <ResponsiveContainer width="100%" height={180}>
              <PieChart>
                <Pie data={empData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={70} label={({ name, value }) => `${name}: ${fmtEur(value as number, true)}`} labelLine={false}>
                  {empData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(v) => fmtEur(v as number, true)} />
              </PieChart>
            </ResponsiveContainer>
          </Card>
        )}

        {/* Fixed utility costs bar */}
        {utilData.length > 0 && (
          <Card className="p-4">
            <h2 className="mb-4 text-sm font-semibold">Fixed monthly charges</h2>
            <ResponsiveContainer width="100%" height={180}>
              <BarChart data={utilData} layout="vertical" margin={{ top: 0, right: 8, left: 80, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                <XAxis type="number" tickFormatter={(v) => `€${v}`} tick={{ fontSize: 10 }} />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 10 }} width={80} />
                <Tooltip formatter={(v) => `${fmtEur(v as number)}/mo`} />
                <Bar dataKey="value" name="€/mo" fill="#3b82f6" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Card>
        )}
      </div>
    </div>
  );
}
