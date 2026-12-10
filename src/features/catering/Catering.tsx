import { useMemo, useState } from "react";
import { PlusCircle, Pencil, Trash2, Loader2, Copy, Check } from "lucide-react";
import { Badge, Button, Card, Input } from "@/components/ui";
import { Field, useToast } from "@/components/overlay";
import { MonthPicker } from "@/components/MonthPicker";
import { useAuth, usePermissions } from "@/hooks/useAuth";
import { useCateringEvents } from "@/hooks/useLive";
import { data } from "@/lib/data";
import { cn, currentMonth, fmtDate, fmtEur } from "@/lib/format";
import { lastMonths } from "@/lib/kpi";
import type { CateringEvent, CateringType } from "@/types";

const TYPES: CateringType[] = ["Buffet", "Finger food", "Lunch boxes", "BBQ", "Other"];

function blank(): Omit<CateringEvent, "id" | "createdAt" | "enteredBy" | "enteredByName"> {
  return { date: new Date().toISOString().slice(0, 10), client: "", cateringType: "Buffet", guests: 0, netRevenue: 0, foodCost: 0, packaging: 0, deliveryCost: 0, serviceStaff: 0, note: "" };
}

const p = (s: string) => parseFloat(String(s).replace(",", ".")) || 0;
const pct = (a: number, b: number) => b > 0 ? `${((a / b) * 100).toFixed(1)} %` : "–";

function buildTeamsReport(date: string, events: CateringEvent[]): string {
  const dateLabel = new Date(date + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const lines: string[] = [];

  lines.push(`📋 CATERING REPORT — ${dateLabel} | Remscheid`);
  lines.push("─".repeat(48));
  lines.push("");

  events.forEach((e, i) => {
    const totalCost = e.foodCost + e.packaging + e.deliveryCost + e.serviceStaff;
    const margin = e.netRevenue - totalCost;
    const fcPct = e.netRevenue > 0 ? (e.foodCost / e.netRevenue) * 100 : 0;
    const marginPct = e.netRevenue > 0 ? (margin / e.netRevenue) * 100 : 0;
    const fcStatus = fcPct > 32 ? "⚠️ OVER TARGET" : "✅";

    lines.push(`EVENT ${i + 1} — ${e.client} · ${e.cateringType} · ${e.guests} pax`);
    lines.push(`  Revenue:          ${fmtEur(e.netRevenue)}`);
    lines.push(`  Food cost:        ${fmtEur(e.foodCost)}  →  ${fcPct.toFixed(1)}%  ${fcStatus}`);
    if (e.packaging > 0) lines.push(`  Packaging:        ${fmtEur(e.packaging)}`);
    if (e.deliveryCost > 0) lines.push(`  Delivery:         ${fmtEur(e.deliveryCost)}`);
    if (e.serviceStaff > 0) lines.push(`  Service staff:    ${fmtEur(e.serviceStaff)}`);
    lines.push(`  Margin:           ${fmtEur(margin)}  (${marginPct.toFixed(1)}%)`);
    if (e.note) lines.push(`  Note:             ${e.note}`);
    lines.push("");
  });

  // Day totals
  if (events.length > 1) {
    const totalPax = events.reduce((s, e) => s + e.guests, 0);
    const totalRev = events.reduce((s, e) => s + e.netRevenue, 0);
    const totalFC = events.reduce((s, e) => s + e.foodCost, 0);
    const totalCost = events.reduce((s, e) => s + e.foodCost + e.packaging + e.deliveryCost + e.serviceStaff, 0);
    const totalMargin = totalRev - totalCost;
    const totalFcPct = totalRev > 0 ? (totalFC / totalRev) * 100 : 0;
    const totalMarginPct = totalRev > 0 ? (totalMargin / totalRev) * 100 : 0;

    lines.push("─".repeat(48));
    lines.push(`DAY TOTAL  (${events.length} events · ${totalPax} pax)`);
    lines.push(`  Total revenue:    ${fmtEur(totalRev)}`);
    lines.push(`  Total food cost:  ${fmtEur(totalFC)}  →  ${totalFcPct.toFixed(1)}%  ${totalFcPct > 32 ? "⚠️" : "✅"}`);
    lines.push(`  Total margin:     ${fmtEur(totalMargin)}  (${totalMarginPct.toFixed(1)}%)`);
    lines.push("");
  }

  // Notes for next time
  lines.push("─".repeat(48));
  lines.push("📌 NOTES FOR NEXT TIME:");
  events.forEach((e) => {
    const fcPct = e.netRevenue > 0 ? (e.foodCost / e.netRevenue) * 100 : 0;
    const revPerPax = e.guests > 0 ? e.netRevenue / e.guests : 0;
    const status = fcPct > 32 ? `⚠️ food cost too high (${fcPct.toFixed(1)}%) — review recipes/portions` : `✅ food cost OK (${fcPct.toFixed(1)}%)`;
    lines.push(`  ${e.client} ${e.cateringType} (${e.guests}pax): ${status} · €${revPerPax.toFixed(0)}/pax revenue`);
  });

  return lines.join("\n");
}
const tone = (fc: number, rev: number): "green" | "amber" | "neutral" => {
  if (!rev) return "neutral";
  const r = fc / rev;
  return r > 0.32 ? "amber" : "green";
};

export function Catering() {
  const { cityId, user } = useAuth();
  const { isManager } = usePermissions();
  const toast = useToast();

  const [month, setMonth] = useState(currentMonth());
  const months = useMemo(() => lastMonths(month, 1), [month]);
  const events = useCateringEvents(months);

  const [showForm, setShowForm] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const copyReport = async (date: string, dayEvents: CateringEvent[]) => {
    const text = buildTeamsReport(date, dayEvents);
    await navigator.clipboard.writeText(text);
    setCopied(date);
    toast("Copied! Paste in Teams.");
    setTimeout(() => setCopied(null), 2500);
  };

  // Group events by date for copy buttons
  const eventsByDate = useMemo(() => {
    const map: Record<string, CateringEvent[]> = {};
    (events ?? []).forEach((e) => { if (!map[e.date]) map[e.date] = []; map[e.date].push(e); });
    return map;
  }, [events]);
  const [editing, setEditing] = useState<CateringEvent | null>(null);
  const [form, setForm] = useState(blank());
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  /** Hardcoded DMRZ pricing formula: (guests × 17.5) + 49 */
  const DMRZ_REVENUE = (guests: number) => Math.round((guests * 17.5 + 49) * 100) / 100;
  const isDMRZ = (client: string) => client.trim().toLowerCase() === "dmrz";

  const set = <K extends keyof typeof form>(k: K, v: typeof form[K]) =>
    setForm((f) => {
      const next = { ...f, [k]: v };
      // Auto-calculate revenue for DMRZ when guests change
      if ((k === "guests" || k === "client") && isDMRZ(k === "client" ? String(v) : f.client)) {
        const guests = k === "guests" ? Number(v) : f.guests;
        if (guests > 0) next.netRevenue = DMRZ_REVENUE(guests);
      }
      return next;
    });

  const openNew = () => { setForm(blank()); setEditing(null); setShowForm(true); };
  const openEdit = (e: CateringEvent) => {
    setForm({ date: e.date, client: e.client, cateringType: e.cateringType, guests: e.guests, netRevenue: e.netRevenue, foodCost: e.foodCost, packaging: e.packaging, deliveryCost: e.deliveryCost, serviceStaff: e.serviceStaff, note: e.note });
    setEditing(e); setShowForm(true);
  };
  const cancel = () => { setShowForm(false); setEditing(null); };

  const save = async () => {
    if (!form.client.trim() || !cityId) return toast("Client name required");
    setSaving(true);
    await data.setCateringEvent(cityId, {
      ...(editing ? { id: editing.id } : {}),
      ...form,
      guests: p(String(form.guests)), netRevenue: p(String(form.netRevenue)),
      foodCost: p(String(form.foodCost)), packaging: p(String(form.packaging)),
      deliveryCost: p(String(form.deliveryCost)), serviceStaff: p(String(form.serviceStaff)),
      enteredBy: user?.uid ?? "", enteredByName: user?.name ?? "",
    });
    setSaving(false);
    toast(editing ? "Event updated" : "Event added");
    cancel();
  };

  const remove = async (e: CateringEvent) => {
    if (!cityId || !confirm(`Remove event for ${e.client}?`)) return;
    setDeleting(e.id);
    await data.deleteCateringEvent(cityId, e.id);
    setDeleting(null);
    toast("Removed");
  };

  // Month totals
  const totals = useMemo(() => {
    const rows = events ?? [];
    return {
      events: rows.length,
      guests: rows.reduce((s, e) => s + e.guests, 0),
      revenue: rows.reduce((s, e) => s + e.netRevenue, 0),
      foodCost: rows.reduce((s, e) => s + e.foodCost, 0),
      delivery: rows.reduce((s, e) => s + e.deliveryCost, 0),
      packaging: rows.reduce((s, e) => s + e.packaging, 0),
      serviceStaff: rows.reduce((s, e) => s + e.serviceStaff, 0),
    };
  }, [events]);

  const totalCost = totals.foodCost + totals.delivery + totals.packaging + totals.serviceStaff;
  const totalMargin = totals.revenue - totalCost;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Catering Log</h1>
        <MonthPicker value={month} onChange={setMonth} />
        {isManager && (
          <Button size="sm" onClick={openNew}><PlusCircle className="h-3.5 w-3.5" /> Add event</Button>
        )}
      </div>

      {/* Month summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        {[
          { label: "Events", value: String(totals.events) },
          { label: "Guests", value: String(totals.guests) },
          { label: "Revenue", value: fmtEur(totals.revenue, true) },
          { label: "Food cost", value: `${fmtEur(totals.foodCost, true)} (${pct(totals.foodCost, totals.revenue)})` },
          { label: "Margin", value: fmtEur(totalMargin, true) },
          { label: "Margin %", value: pct(totalMargin, totals.revenue) },
        ].map(({ label, value }) => (
          <Card key={label} className="p-3">
            <p className="text-xs text-muted">{label}</p>
            <p className="mt-0.5 text-sm font-semibold">{value}</p>
          </Card>
        ))}
      </div>

      {/* Add / Edit form */}
      {showForm && isManager && (
        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-semibold">{editing ? "Edit event" : "New catering event"}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Date">
              <Input type="date" value={form.date} onChange={(e) => set("date", e.target.value)} />
            </Field>
            <Field label="Client">
              <Input placeholder="e.g. DMRZ" value={form.client} onChange={(e) => set("client", e.target.value)} />
            </Field>
            <Field label="Type">
              <select className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-brand" value={form.cateringType} onChange={(e) => set("cateringType", e.target.value as CateringType)}>
                {TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Guests (pax)">
              <Input inputMode="numeric" value={form.guests || ""} placeholder="0" onChange={(e) => set("guests", p(e.target.value))} />
            </Field>
            <Field label="Net revenue (€)">
              <Input inputMode="decimal" value={form.netRevenue || ""} placeholder="0" onChange={(e) => set("netRevenue", p(e.target.value))} />
              {isDMRZ(form.client) && form.guests > 0 && (
                <p className="text-[11px] text-green-700 bg-green-50 rounded px-2 py-0.5 mt-1">
                  DMRZ formula: ({form.guests} × 17.5) + 49 = {fmtEur(DMRZ_REVENUE(form.guests))}
                </p>
              )}
            </Field>
            <Field label="Food cost (€)">
              <Input inputMode="decimal" value={form.foodCost || ""} placeholder="0" onChange={(e) => set("foodCost", p(e.target.value))} />
            </Field>
            <Field label="Packaging (€)">
              <Input inputMode="decimal" value={form.packaging || ""} placeholder="0" onChange={(e) => set("packaging", p(e.target.value))} />
            </Field>
            <Field label="Delivery (€)">
              <Input inputMode="decimal" value={form.deliveryCost || ""} placeholder="0" onChange={(e) => set("deliveryCost", p(e.target.value))} />
            </Field>
            <Field label="Service staff (€)">
              <Input inputMode="decimal" value={form.serviceStaff || ""} placeholder="0" onChange={(e) => set("serviceStaff", p(e.target.value))} />
            </Field>
          </div>
          <Field label="Notes">
            <Input placeholder="e.g. over target, special request…" value={form.note} onChange={(e) => set("note", e.target.value)} />
          </Field>

          {/* Live margin preview */}
          {form.netRevenue > 0 && (() => {
            const totalC = p(String(form.foodCost)) + p(String(form.packaging)) + p(String(form.deliveryCost)) + p(String(form.serviceStaff));
            const margin = p(String(form.netRevenue)) - totalC;
            const fcPct = p(String(form.foodCost)) / p(String(form.netRevenue));
            return (
              <div className="flex gap-4 rounded-lg bg-slate-50 px-4 py-2.5 text-sm">
                <span>Food cost: <strong className={cn(fcPct > 0.32 ? "text-warn" : "text-good")}>{pct(p(String(form.foodCost)), p(String(form.netRevenue)))}</strong></span>
                <span>Margin: <strong>{fmtEur(margin)}</strong> ({pct(margin, p(String(form.netRevenue)))})</span>
                {fcPct > 0.32 && <span className="text-warn font-medium">⚠ Over 32% food cost target</span>}
              </div>
            );
          })()}

          <div className="flex gap-2">
            <Button size="sm" onClick={save} disabled={saving}>{saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save</Button>
            <Button size="sm" variant="outline" onClick={cancel}>Cancel</Button>
          </div>
        </Card>
      )}

      {/* Events table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-sm">
            <thead className="bg-slate-50 text-left text-xs text-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Date</th>
                <th className="px-3 py-2.5 font-medium">Client</th>
                <th className="px-3 py-2.5 font-medium">Type</th>
                <th className="px-3 py-2.5 text-right font-medium">Pax</th>
                <th className="px-3 py-2.5 text-right font-medium">Revenue</th>
                <th className="px-3 py-2.5 text-right font-medium">Food cost</th>
                <th className="px-3 py-2.5 text-right font-medium">FC %</th>
                <th className="px-3 py-2.5 text-right font-medium">Delivery</th>
                <th className="px-3 py-2.5 text-right font-medium">Margin</th>
                <th className="px-3 py-2.5 text-right font-medium">Margin %</th>
                {isManager && <th className="px-4 py-2.5" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {!events ? (
                <tr><td colSpan={11} className="px-4 py-6 text-center text-muted">Loading…</td></tr>
              ) : events.length === 0 ? (
                <tr><td colSpan={11} className="px-4 py-6 text-center text-muted">No events this month.</td></tr>
              ) : (
                events.map((e, idx) => {
                  const totalC = e.foodCost + e.packaging + e.deliveryCost + e.serviceStaff;
                  const margin = e.netRevenue - totalC;
                  const fcTone = tone(e.foodCost, e.netRevenue);
                  const isFirstOfDay = idx === 0 || events[idx - 1].date !== e.date;
                  const dayEvents = eventsByDate[e.date] ?? [];
                  return (
                    <tr key={e.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{fmtDate(e.date)}</span>
                          {isFirstOfDay && (
                            <button
                              title="Copy day report for Teams"
                              onClick={() => copyReport(e.date, dayEvents)}
                              className="rounded p-0.5 text-muted hover:text-brand hover:bg-brand-soft transition-colors"
                            >
                              {copied === e.date
                                ? <Check className="h-3.5 w-3.5 text-good" />
                                : <Copy className="h-3.5 w-3.5" />}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-medium">
                        {e.client}
                        {e.note && <span className="ml-1 text-xs text-muted">· {e.note}</span>}
                      </td>
                      <td className="px-3 py-2.5 text-muted">{e.cateringType}</td>
                      <td className="tabular px-3 py-2.5 text-right">{e.guests}</td>
                      <td className="tabular px-3 py-2.5 text-right font-medium">{fmtEur(e.netRevenue)}</td>
                      <td className="tabular px-3 py-2.5 text-right">{fmtEur(e.foodCost)}</td>
                      <td className="tabular px-3 py-2.5 text-right">
                        <Badge tone={fcTone === "green" ? "green" : "amber"}>{pct(e.foodCost, e.netRevenue)}</Badge>
                      </td>
                      <td className="tabular px-3 py-2.5 text-right text-muted">{fmtEur(e.deliveryCost)}</td>
                      <td className="tabular px-3 py-2.5 text-right font-medium">{fmtEur(margin)}</td>
                      <td className="tabular px-3 py-2.5 text-right">{pct(margin, e.netRevenue)}</td>
                      {isManager && (
                        <td className="px-4 py-2.5">
                          <div className="flex gap-1 justify-end">
                            <Button size="icon" variant="ghost" onClick={() => openEdit(e)}><Pencil className="h-3.5 w-3.5" /></Button>
                            <Button size="icon" variant="ghost" onClick={() => remove(e)} disabled={deleting === e.id}>
                              {deleting === e.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5 text-bad" />}
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
              {/* Totals row */}
              {events && events.length > 0 && (
                <tr className="bg-slate-50 font-semibold text-sm">
                  <td className="px-4 py-2.5" colSpan={3}>Total</td>
                  <td className="tabular px-3 py-2.5 text-right">{totals.guests}</td>
                  <td className="tabular px-3 py-2.5 text-right">{fmtEur(totals.revenue)}</td>
                  <td className="tabular px-3 py-2.5 text-right">{fmtEur(totals.foodCost)}</td>
                  <td className="tabular px-3 py-2.5 text-right">
                    <Badge tone={tone(totals.foodCost, totals.revenue) === "green" ? "green" : "amber"}>{pct(totals.foodCost, totals.revenue)}</Badge>
                  </td>
                  <td className="tabular px-3 py-2.5 text-right">{fmtEur(totals.delivery)}</td>
                  <td className="tabular px-3 py-2.5 text-right">{fmtEur(totalMargin)}</td>
                  <td className="tabular px-3 py-2.5 text-right">{pct(totalMargin, totals.revenue)}</td>
                  {isManager && <td />}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="text-xs text-muted">Food cost target: max 30–32% of net revenue. Rows above 32% show amber badge.</p>
    </div>
  );
}
