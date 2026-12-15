/**
 * Tour Planning — weekly driver charge sheet.
 * Every cell is editable; changes auto-save to Firestore.
 * Two PDF downloads: Driver (with invoice) and Kitchen (with time calculations).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ChefHat, ChevronDown, ChevronUp, ClipboardPaste, Plus, Trash2, Truck } from "lucide-react";
import { data } from "@/lib/data";
import { useTourStops } from "@/hooks/useLive";
import { useAuth } from "@/hooks/useAuth";
import { weekMonday } from "@/lib/kpi";
import type { StopType, TourStop } from "@/types";

// ── Helpers ──────────────────────────────────────────────────────────────────

function todayMonday() { return weekMonday(new Date().toISOString().slice(0, 10)); }

function addDays(iso: string, n: number) {
  const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

function fmtDate(iso: string) {
  const d = new Date(iso + "T12:00:00");
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function fmtDay(iso: string) {
  return new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short" });
}

function fmtWeekLabel(mon: string) {
  const sat = addDays(mon, 5);
  const d1 = new Date(mon + "T12:00:00"), d2 = new Date(sat + "T12:00:00");
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
  return `${d1.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} – ${d2.toLocaleDateString("en-GB", opts)}`;
}

/** Subtract minutes from "HH:MM" time string */
function minusMinutes(timeStr: string, mins: number): string {
  const m = timeStr.match(/(\d{1,2}):(\d{2})/);
  if (!m) return "";
  const total = parseInt(m[1]) * 60 + parseInt(m[2]) - mins;
  if (total < 0) return "";
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function kitchenTimes(eatingTime: string) {
  if (!eatingTime.trim()) return { leaving: "", dispatch: "", readyBy: "" };
  return {
    leaving: minusMinutes(eatingTime, 75),   // eating − 1h15m
    dispatch: minusMinutes(eatingTime, 105),  // eating − 1h45m
    readyBy: minusMinutes(eatingTime, 135),  // eating − 2h15m
  };
}

const STOP_TYPES: StopType[] = ["DELIVERY", "DELIVERY SETUP", "TESTING", "PICKUP ONLY"];

const TYPE_COLORS: Record<StopType, string> = {
  "DELIVERY": "#ef4444",
  "DELIVERY SETUP": "#f97316",
  "TESTING": "#3b82f6",
  "PICKUP ONLY": "#6b7280",
};

const NRW_CITIES = ["Dortmund", "Düsseldorf", "Köln", "Essen", "Duisburg", "Bonn", "Wuppertal", "Solingen", "Bochum", "Remscheid"];

function emptyStop(weekMonday: string, date: string, sortOrder: number): Omit<TourStop, "id" | "updatedAt"> {
  return {
    weekMonday, date,
    day: fmtDay(date),
    stopNum: "",
    type: "DELIVERY",
    clientName: "",
    address: "",
    city: "Düsseldorf",
    distance: "~50 km",
    deliveryTime: "",
    eatingTime: "",
    pickup: "—",
    invoiceAmount: "",
    notes: "",
    sortOrder,
  };
}

// ── PDF Generation ────────────────────────────────────────────────────────────

function buildDriverHTML(stops: TourStop[], weekMon: string): string {
  // Sort by date then sortOrder so the PDF always reads Mon → Tue → … regardless of Firestore insertion order
  const sorted = [...stops].sort((a, b) => a.date !== b.date ? a.date.localeCompare(b.date) : a.sortOrder - b.sortOrder);
  const rows = sorted.map((s) => `
    <tr>
      <td class="date bold">${fmtDate(s.date)}</td>
      <td class="day">${fmtDay(s.date)}</td>
      <td class="type-badge"><span class="type" style="color:${TYPE_COLORS[s.type] ?? '#888'}">${s.type}</span></td>
      <td class="location"><strong>${s.clientName}</strong><br><span class="addr">${s.address}</span></td>
      <td class="city bold" style="color:${s.city === "Dortmund" ? "#1e40af" : "#b91c1c"}">${s.city}</td>
      <td class="center">${s.distance}</td>
      <td class="center bold">${s.deliveryTime}</td>
      <td class="center bold">${s.eatingTime || "—"}</td>
      <td class="center">${s.pickup || "—"}</td>
      <td class="invoice">${s.invoiceAmount || ""}</td>
      <td class="notes">${s.notes}</td>
    </tr>`).join("");

  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Driver Charge Sheet — NRW ${fmtWeekLabel(weekMon)}</title>
<style>
  @page { size: A4 landscape; margin: 12mm 8mm; }
  * { box-sizing: border-box; font-family: Arial, sans-serif; }
  body { font-size: 8pt; color: #111; }
  .header { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:6px; }
  .logo { font-size:14pt; font-weight:800; }
  .logo sub { font-size:7pt; font-weight:400; letter-spacing:2px; display:block; }
  .title-block { text-align:center; }
  .title-block h1 { font-size:18pt; font-weight:900; letter-spacing:2px; margin:0; }
  .title-block p { color:#ca8a04; font-weight:700; font-size:9pt; margin:2px 0 0; }
  .pickup-box { background:#f0fdf4; border:1px solid #bbf7d0; border-radius:6px; padding:6px 10px; font-size:7.5pt; }
  .pickup-box strong { color:#166534; font-size:8pt; }
  .intro { font-size:7.5pt; color:#374151; margin:4px 0 6px; }
  table { width:100%; border-collapse:collapse; font-size:7.5pt; }
  thead th { background:#1e293b; color:#fff; padding:5px 4px; text-align:left; font-size:7pt; white-space:nowrap; }
  tbody tr { border-bottom:1px solid #e5e7eb; }
  tbody tr:nth-child(even) { background:#f8fafc; }
  td { padding:4px; vertical-align:top; }
  .bold { font-weight:700; }
  .center { text-align:center; }
  .date { font-size:9pt; white-space:nowrap; }
  .day { color:#9ca3af; }
  .badge { display:inline-block; width:16px; height:16px; border-radius:50%; color:#fff; font-size:7pt; font-weight:700; text-align:center; line-height:16px; }
  .type { font-size:6.5pt; font-weight:700; text-transform:uppercase; }
  .location strong { font-size:8pt; }
  .addr { color:#6b7280; font-size:7pt; }
  .city { font-size:8pt; white-space:nowrap; }
  .invoice { font-weight:700; white-space:nowrap; color:#166534; }
  .notes { color:#374151; font-size:7pt; max-width:200px; }
  tfoot td { background:#1e293b; color:#fff; font-weight:700; padding:5px 4px; }
  @media print { body { -webkit-print-color-adjust:exact; print-color-adjust:exact; } }
</style></head><body>
<div class="header">
  <div class="logo">Bella &amp; Bona<sub>F O O D &nbsp; C R E A T O R S</sub></div>
  <div class="title-block">
    <h1>DRIVER CHARGE SHEET</h1>
    <p>NRW ROUTES &middot; ${fmtWeekLabel(weekMon).toUpperCase()}</p>
  </div>
  <div class="pickup-box"><strong>KITCHEN PICKUP (START &amp; END)</strong><br>Adlerstraße 5, 42859 Remscheid</div>
</div>
<p class="intro">Week plan for the logistics partner. <strong>Invoice Amount</strong> is the agreed charge per route or tour, excluding VAT. Where stops share a tour, the charge is shown once on the first stop and the rest read <em>same tour</em> — pickups are included.</p>
<table>
  <thead><tr>
    <th>DATE<br>(2026)</th><th>DAY</th><th>TYPE</th>
    <th>ORDER / LOCATION (ADDRESS)</th><th>CITY</th>
    <th>APPROX.<br>DISTANCE</th><th>DELIVERY<br>TIME</th>
    <th>EATING<br>TIME</th><th>PICKUP</th>
    <th>INVOICE<br>AMOUNT</th><th>NOTES</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>
<script>window.onload=()=>window.print();</script>
</body></html>`;
}

function buildKitchenHTML(stops: TourStop[], weekMon: string): string {
  // Sort by date then sortOrder — same as driver PDF
  const sorted = [...stops].sort((a, b) => a.date !== b.date ? a.date.localeCompare(b.date) : a.sortOrder - b.sortOrder);
  const rows = sorted
    .filter((s) => s.type !== "PICKUP ONLY") // kitchen doesn't need pickup-only rows
    .map((s) => {
      const t = kitchenTimes(s.eatingTime);
      return `<tr>
        <td class="date bold">${fmtDate(s.date)}</td>
        <td class="day">${fmtDay(s.date)}</td>
        <td class="type-badge"><span class="type" style="color:${TYPE_COLORS[s.type] ?? '#888'}">${s.type}</span></td>
        <td class="location"><strong>${s.clientName}</strong><br><span class="addr">${s.address}</span></td>
        <td class="city bold">${s.city}</td>
        <td class="center">${s.eatingTime || "—"}</td>
        <td class="center time-col">${t.readyBy || "—"}</td>
        <td class="center time-col">${t.dispatch || "—"}</td>
        <td class="center time-col">${t.leaving || "—"}</td>
        <td class="notes">${s.notes}</td>
      </tr>`;
    }).join("");

  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Kitchen Plan — NRW ${fmtWeekLabel(weekMon)}</title>
<style>
  @page { size: A4 landscape; margin: 12mm 8mm; }
  * { box-sizing:border-box; font-family:Arial,sans-serif; }
  body { font-size:8pt; color:#111; }
  .header { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:6px; }
  .logo { font-size:14pt; font-weight:800; }
  .logo sub { font-size:7pt; font-weight:400; letter-spacing:2px; display:block; }
  .title-block { text-align:center; }
  .title-block h1 { font-size:18pt; font-weight:900; letter-spacing:2px; margin:0; }
  .title-block p { color:#ca8a04; font-weight:700; font-size:9pt; margin:2px 0 0; }
  .info-box { background:#f0fdf4; border:1px solid #bbf7d0; border-radius:6px; padding:6px 10px; font-size:7.5pt; }
  .info-box strong { color:#166534; }
  .legend { font-size:7pt; color:#374151; margin:4px 0 6px; background:#fefce8; border:1px solid #fde68a; border-radius:4px; padding:4px 8px; }
  table { width:100%; border-collapse:collapse; font-size:7.5pt; }
  thead th { background:#1e293b; color:#fff; padding:5px 4px; text-align:left; font-size:7pt; white-space:nowrap; }
  thead th.time-hdr { background:#166534; }
  tbody tr { border-bottom:1px solid #e5e7eb; }
  tbody tr:nth-child(even) { background:#f8fafc; }
  td { padding:4px; vertical-align:top; }
  .bold { font-weight:700; }
  .center { text-align:center; }
  .date { font-size:9pt; white-space:nowrap; }
  .day { color:#9ca3af; }
  .badge { display:inline-block; width:16px; height:16px; border-radius:50%; color:#fff; font-size:7pt; font-weight:700; text-align:center; line-height:16px; }
  .type { font-size:6.5pt; font-weight:700; text-transform:uppercase; }
  .location strong { font-size:8pt; }
  .addr { color:#6b7280; font-size:7pt; }
  .city { font-size:8pt; white-space:nowrap; }
  .time-col { font-weight:700; color:#166534; font-size:9pt; }
  .notes { color:#374151; font-size:7pt; }
  @media print { body { -webkit-print-color-adjust:exact; print-color-adjust:exact; } }
</style></head><body>
<div class="header">
  <div class="logo">Bella &amp; Bona<sub>F O O D &nbsp; C R E A T O R S</sub></div>
  <div class="title-block">
    <h1>KITCHEN PRODUCTION PLAN</h1>
    <p>NRW &middot; ${fmtWeekLabel(weekMon).toUpperCase()}</p>
  </div>
  <div class="info-box"><strong>KITCHEN</strong><br>Adlerstraße 5, 42859 Remscheid</div>
</div>
<div class="legend">
  <strong>Time logic:</strong> Ready by = Eating − 2h15m &nbsp;|&nbsp; Dispatch = Eating − 1h45m &nbsp;|&nbsp; Leaving = Eating − 1h15m &nbsp;|&nbsp; Example: Eating 12:30 → Ready 10:15 → Dispatch 10:45 → Leaving 11:15
</div>
<table>
  <thead><tr>
    <th>DATE</th><th>DAY</th><th>TYPE</th>
    <th>CLIENT / ADDRESS</th><th>CITY</th>
    <th>EATING TIME</th>
    <th class="time-hdr">READY BY</th>
    <th class="time-hdr">DISPATCH</th>
    <th class="time-hdr">LEAVING</th>
    <th>NOTES / DIETARY</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>
<script>window.onload=()=>window.print();</script>
</body></html>`;
}

// ── Editable cell ─────────────────────────────────────────────────────────────

function EditCell({ value, onChange, className = "", placeholder = "", multiline = false }: {
  value: string; onChange: (v: string) => void;
  className?: string; placeholder?: string; multiline?: boolean;
}) {
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);

  if (multiline) {
    return (
      <textarea
        className={`w-full resize-none bg-transparent border-0 outline-none focus:bg-blue-50 focus:ring-1 focus:ring-blue-300 rounded px-1 py-0.5 text-xs leading-tight ${className}`}
        rows={2}
        value={local}
        placeholder={placeholder}
        onChange={(e) => setLocal(e.target.value)}
        onBlur={() => { if (local !== value) onChange(local); }}
      />
    );
  }

  return (
    <input
      className={`w-full bg-transparent border-0 outline-none focus:bg-blue-50 focus:ring-1 focus:ring-blue-300 rounded px-1 py-0.5 text-xs ${className}`}
      value={local}
      placeholder={placeholder}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => { if (local !== value) onChange(local); }}
    />
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function Tours() {
  const { cityId } = useAuth();
  const [weekMon, setWeekMon] = useState(todayMonday);
  const stops = useTourStops(weekMon) ?? [];
  const saving = useRef(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null); // stopId awaiting confirm

  // Navigate weeks
  const prevWeek = () => setWeekMon((w) => addDays(w, -7));
  const nextWeek = () => setWeekMon((w) => addDays(w, 7));

  // Import week data from JSON (paste from Claude)
  const [importing, setImporting] = useState(false);
  const [importJson, setImportJson] = useState("");
  const [importMsg, setImportMsg] = useState("");
  const [showImport, setShowImport] = useState(false);

  const importStops = useCallback(async () => {
    if (!importJson.trim()) { setImportMsg("❌ Nothing pasted"); return; }
    if (!cityId) { setImportMsg(`❌ Not logged in (cityId missing)`); return; }
    setImporting(true);
    setImportMsg("");
    try {
      const parsed = JSON.parse(importJson) as Record<string, unknown>[];
      if (!Array.isArray(parsed)) throw new Error("JSON must be an array");
      // Delete existing stops for this week
      for (const s of stops) {
        try { await data.deleteTourStop(cityId, s.id); } catch { /* ignore */ }
      }
      // Insert new stops
      let count = 0;
      for (const s of parsed) {
        await data.setTourStop(cityId, { ...(s as Parameters<typeof data.setTourStop>[1]), weekMonday: weekMon });
        count++;
      }
      setImportMsg(`✅ Imported ${count} stops for week ${weekMon} into city "${cityId}"`);
      setImportJson("");
      // Don't close — keep panel open so user can see the message
    } catch (e: unknown) {
      setImportMsg(`❌ ${(e as Error).message}`);
    } finally {
      setImporting(false);
    }
  }, [cityId, importJson, stops, weekMon]);

  // Save a stop (create or update)
  const saveStop = useCallback(async (stop: TourStop) => {
    if (!cityId) return;
    saving.current = true;
    try { await data.setTourStop(cityId, stop); } finally { saving.current = false; }
  }, [cityId]);

  // Patch a field on a stop
  const patch = useCallback((stop: TourStop, field: keyof TourStop, val: string) => {
    const updated = { ...stop, [field]: val };
    if (field === "date") { updated.day = fmtDay(val); }
    saveStop(updated);
  }, [saveStop]);

  // Add a new stop for a given date
  const addStop = useCallback(async (date: string) => {
    if (!cityId) return;
    const dateStops = stops.filter((s) => s.date === date);
    const maxOrder = dateStops.length > 0 ? Math.max(...dateStops.map((s) => s.sortOrder)) : 0;
    await data.setTourStop(cityId, emptyStop(weekMon, date, maxOrder + 1));
  }, [cityId, stops, weekMon]);

  // Delete a stop (inline confirm — no browser dialog)
  const deleteStop = useCallback(async (id: string) => {
    if (!cityId) return;
    await data.deleteTourStop(cityId, id);
    setConfirmDelete(null);
  }, [cityId]);

  // Move a stop up or down within its day
  const moveStop = useCallback(async (stop: TourStop, dir: "up" | "down") => {
    if (!cityId) return;
    const dayStops = stops.filter((s) => s.date === stop.date).sort((a, b) => a.sortOrder - b.sortOrder);
    const idx = dayStops.findIndex((s) => s.id === stop.id);
    const swapIdx = dir === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= dayStops.length) return;
    const other = dayStops[swapIdx];
    // Swap sortOrders
    await data.setTourStop(cityId, { ...stop, sortOrder: other.sortOrder });
    await data.setTourStop(cityId, { ...other, sortOrder: stop.sortOrder });
  }, [cityId, stops]);

  // PDF downloads
  const downloadDriver = () => {
    const w = window.open("", "_blank");
    if (w) { w.document.write(buildDriverHTML(stops, weekMon)); w.document.close(); }
  };
  const downloadKitchen = () => {
    const w = window.open("", "_blank");
    if (w) { w.document.write(buildKitchenHTML(stops, weekMon)); w.document.close(); }
  };

  // Week dates Mon–Sat
  const weekDates = Array.from({ length: 6 }, (_, i) => addDays(weekMon, i));

  return (
    <div className="mx-auto max-w-full space-y-4 pb-10">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">Tour Planning</h1>

        {/* Week navigator */}
        <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5">
          <button onClick={prevWeek} className="text-muted hover:text-foreground px-1">‹</button>
          <span className="text-sm font-medium min-w-[180px] text-center">{fmtWeekLabel(weekMon)}</span>
          <button onClick={nextWeek} className="text-muted hover:text-foreground px-1">›</button>
        </div>

        {/* Import JSON */}
        <button
          onClick={() => setShowImport((v) => !v)}
          className="flex items-center gap-1.5 rounded-md border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 transition-colors"
        >
          <ClipboardPaste className="h-3.5 w-3.5" />
          Import from Claude
        </button>

        {/* Downloads */}
        <button
          onClick={downloadDriver}
          className="flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted transition-colors"
        >
          <Truck className="h-3.5 w-3.5 text-blue-600" />
          Driver PDF
        </button>
        <button
          onClick={downloadKitchen}
          className="flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted transition-colors"
        >
          <ChefHat className="h-3.5 w-3.5 text-green-700" />
          Kitchen PDF
        </button>
      </div>

      {/* Import JSON panel */}
      {showImport && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-2">
          <p className="text-xs text-blue-800 font-medium">Paste the JSON from Claude → click Import. Replaces all stops for this week.</p>
          <textarea
            className="w-full h-32 text-xs font-mono rounded border border-blue-300 bg-white p-2 outline-none focus:ring-1 focus:ring-blue-400"
            placeholder='[{"date":"2026-12-15","type":"DELIVERY","clientName":"Check24",...}]'
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
          />
          <div className="flex items-center gap-2">
            <button
              onClick={importStops}
              disabled={importing || !importJson.trim()}
              className="rounded-md bg-blue-600 text-white px-4 py-1.5 text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              {importing ? "Importing…" : "Import"}
            </button>
            <button onClick={() => { setShowImport(false); setImportMsg(""); }} className="text-xs text-blue-600 hover:underline">Cancel</button>
            {importMsg && <span className="text-xs font-medium text-blue-800">{importMsg}</span>}
          </div>
        </div>
      )}

      {/* Kitchen time reference */}
      <div className="rounded-lg bg-green-50 border border-green-200 px-4 py-2 text-xs text-green-800">
        <strong>Kitchen time formula:</strong> Eating → Ready by (−2h15m) → Dispatch (−1h45m) → Leaving (−1h15m)
        &nbsp;|&nbsp; <span className="font-mono">12:30 → 10:15 → 10:45 → 11:15</span>
      </div>

      {/* Daily table — one section per day */}
      {weekDates.map((date) => {
        const dayStops = stops.filter((s) => s.date === date).sort((a, b) => a.sortOrder - b.sortOrder);
        const dayLabel = `${fmtDay(date)} ${fmtDate(date)}`;

        return (
          <div key={date} className="rounded-xl border border-border bg-card shadow-sm overflow-hidden">
            {/* Day header */}
            <div className="flex items-center justify-between bg-slate-900 text-white px-4 py-2">
              <span className="font-bold tracking-wide text-sm">{dayLabel}</span>
              <button
                onClick={() => addStop(date)}
                className="flex items-center gap-1 text-xs text-slate-300 hover:text-white transition-colors"
              >
                <Plus className="h-3.5 w-3.5" /> Add Stop
              </button>
            </div>

            {dayStops.length === 0 ? (
              <div className="px-4 py-3 text-xs text-muted italic">Nothing confirmed — click Add Stop to begin.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-muted/40 text-muted text-left">
                      <th className="px-2 py-1.5 w-8">#</th>
                      <th className="px-2 py-1.5 w-32">TYPE</th>
                      <th className="px-2 py-1.5 min-w-[180px]">CLIENT / ADDRESS</th>
                      <th className="px-2 py-1.5 w-28">CITY</th>
                      <th className="px-2 py-1.5 w-24">DISTANCE</th>
                      <th className="px-2 py-1.5 w-28">DELIVERY TIME</th>
                      <th className="px-2 py-1.5 w-24">EATING TIME</th>
                      <th className="px-2 py-1.5 w-24 text-green-700">READY BY</th>
                      <th className="px-2 py-1.5 w-24 text-green-700">DISPATCH</th>
                      <th className="px-2 py-1.5 w-24 text-green-700">LEAVING</th>
                      <th className="px-2 py-1.5 w-28">PICKUP</th>
                      <th className="px-2 py-1.5 w-32">INVOICE</th>
                      <th className="px-2 py-1.5 min-w-[160px]">NOTES</th>
                      <th className="px-2 py-1.5 w-20"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {dayStops.map((stop, idx) => {
                      const kt = kitchenTimes(stop.eatingTime);
                      const typeBg = TYPE_COLORS[stop.type] ?? "#888";
                      return (
                        <tr key={stop.id} className={idx % 2 === 0 ? "bg-white" : "bg-slate-50"}>
                          {/* Stop # */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.stopNum} onChange={(v) => patch(stop, "stopNum", v)} placeholder="1" className="text-center font-bold" />
                          </td>

                          {/* Type */}
                          <td className="px-2 py-1 border-b border-border">
                            <select
                              value={stop.type}
                              onChange={(e) => patch(stop, "type", e.target.value as StopType)}
                              className="w-full text-xs rounded border-0 outline-none focus:ring-1 focus:ring-blue-300 bg-transparent"
                              style={{ color: typeBg, fontWeight: 700 }}
                            >
                              {STOP_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                            </select>
                          </td>

                          {/* Client + Address */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.clientName} onChange={(v) => patch(stop, "clientName", v)} placeholder="Client name" className="font-semibold" />
                            <EditCell value={stop.address} onChange={(v) => patch(stop, "address", v)} placeholder="Address…" className="text-muted mt-0.5" />
                          </td>

                          {/* City */}
                          <td className="px-2 py-1 border-b border-border">
                            <select
                              value={stop.city}
                              onChange={(e) => patch(stop, "city", e.target.value)}
                              className="w-full text-xs rounded border-0 outline-none focus:ring-1 focus:ring-blue-300 bg-transparent font-semibold"
                              style={{ color: stop.city === "Dortmund" ? "#1e40af" : "#b91c1c" }}
                            >
                              {NRW_CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </td>

                          {/* Distance */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.distance} onChange={(v) => patch(stop, "distance", v)} placeholder="~50 km" className="text-center" />
                          </td>

                          {/* Delivery Time */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.deliveryTime} onChange={(v) => patch(stop, "deliveryTime", v)} placeholder="11:00–11:30" className="text-center font-bold" />
                          </td>

                          {/* Eating Time */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.eatingTime} onChange={(v) => patch(stop, "eatingTime", v)} placeholder="12:30" className="text-center font-bold" />
                          </td>

                          {/* Kitchen times (read-only, computed) */}
                          <td className="px-2 py-1 border-b border-border text-center font-bold text-green-700">{kt.readyBy || "—"}</td>
                          <td className="px-2 py-1 border-b border-border text-center font-bold text-green-700">{kt.dispatch || "—"}</td>
                          <td className="px-2 py-1 border-b border-border text-center font-bold text-green-700">{kt.leaving || "—"}</td>

                          {/* Pickup */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.pickup} onChange={(v) => patch(stop, "pickup", v)} placeholder="Thu 10.12" className="text-center" />
                          </td>

                          {/* Invoice */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.invoiceAmount} onChange={(v) => patch(stop, "invoiceAmount", v)} placeholder="150 € + VAT" className="font-bold text-green-700" />
                          </td>

                          {/* Notes */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.notes} onChange={(v) => patch(stop, "notes", v)} placeholder="Notes…" multiline className="text-muted" />
                          </td>

                          {/* Move + Delete */}
                          <td className="px-2 py-1 border-b border-border">
                            <div className="flex items-center gap-0.5">
                              <button
                                onClick={() => moveStop(stop, "up")}
                                disabled={idx === 0}
                                className="text-slate-400 hover:text-slate-700 disabled:opacity-20 p-0.5"
                                title="Move up"
                              >
                                <ChevronUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                onClick={() => moveStop(stop, "down")}
                                disabled={idx === dayStops.length - 1}
                                className="text-slate-400 hover:text-slate-700 disabled:opacity-20 p-0.5"
                                title="Move down"
                              >
                                <ChevronDown className="h-3.5 w-3.5" />
                              </button>
                              {confirmDelete === stop.id ? (
                                <>
                                  <button onClick={() => deleteStop(stop.id)} className="text-red-600 text-[10px] font-bold px-1 hover:underline">Yes</button>
                                  <button onClick={() => setConfirmDelete(null)} className="text-slate-500 text-[10px] px-0.5 hover:underline">No</button>
                                </>
                              ) : (
                                <button onClick={() => setConfirmDelete(stop.id)} className="text-red-400 hover:text-red-600 p-0.5" title="Delete">
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}

      {/* Week total */}
      {stops.length > 0 && (() => {
        const pricedStops = stops.filter((s) => s.invoiceAmount && !["SAME TOUR", "TO AGREE", "—", ""].includes(s.invoiceAmount));
        const totalEur = pricedStops.reduce((sum, s) => {
          const m = s.invoiceAmount.match(/(\d+)/);
          return sum + (m ? parseInt(m[1]) : 0);
        }, 0);
        return (
          <div className="rounded-xl bg-slate-900 text-white px-5 py-3 flex items-center justify-between text-sm font-bold">
            <span>Week total — {stops.length} stop{stops.length !== 1 ? "s" : ""} across {weekDates.filter((d) => stops.some((s) => s.date === d)).length} days</span>
            <span>{totalEur} € + VAT</span>
          </div>
        );
      })()}
    </div>
  );
}
