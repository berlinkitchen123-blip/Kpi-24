/**
 * Tour Planning — weekly driver charge sheet.
 * Every cell is editable; changes auto-save to Firestore.
 * Every stop gets an internal driver or a logistics partner. All partners are calculated alike:
 * the price stands on the first stop of a tour, internal tours are not invoiced.
 * Two PDF downloads: Driver (all or one driver) and Kitchen (with the ready-by time).
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ChefHat, ChevronDown, ChevronUp, ClipboardPaste, Plus, Trash2, Truck, Users, X } from "lucide-react";
import { data } from "@/lib/data";
import { useDrivers, useTourStops } from "@/hooks/useLive";
import { useAuth } from "@/hooks/useAuth";
import { weekMonday } from "@/lib/kpi";
import { byDriver, DRIVER_LABEL, driverKey, driverName, eatingOf, invoiced, isSameTour, withSameTour, type DriverShare } from "@/lib/tour";
import { mergePlan, parsePlan, planWeeks } from "@/lib/tourImport";
import type { DriverType, StopType, TourStop } from "@/types";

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

/** The food is ready 2 h 15 min before the client eats. */
const readyBy = (s: TourStop) => minusMinutes(eatingOf(s), 135);

const STOP_TYPES: StopType[] = ["DELIVERY", "DELIVERY SETUP", "TESTING", "PICKUP ONLY"];

const TYPE_COLORS: Record<StopType, string> = {
  "DELIVERY": "#ef4444",
  "DELIVERY SETUP": "#f97316",
  "TESTING": "#3b82f6",
  "PICKUP ONLY": "#6b7280",
};

const DRIVER_GROUP: Record<DriverType, string> = { internal: "Internal drivers", external: "Logistics partners" };
const NEW_PARTNER = "+";

const DRIVER_COLORS: Record<DriverType | "", string> = {
  internal: "bg-emerald-100 text-emerald-900",
  external: "bg-violet-100 text-violet-900",
  "": "bg-amber-100 text-amber-900", // nobody yet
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

const TYPE_PILL: Record<StopType, string> = {
  "DELIVERY":       "background:#fee2e2;color:#991b1b;",
  "DELIVERY SETUP": "background:#ffedd5;color:#9a3412;",
  "TESTING":        "background:#dbeafe;color:#1e40af;",
  "PICKUP ONLY":    "background:#f1f5f9;color:#475569;",
};

function dayBand(date: string, columns: number): string {
  const d = new Date(date + "T12:00:00");
  const day = d.toLocaleDateString("en-GB", { weekday: "long" }).toUpperCase();
  const dm  = d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  return `<tr class="day-band"><td colspan="${columns}"><span class="day-name">${day}</span><span class="day-date">${dm}</span></td></tr>`;
}

/** The sheet for all drivers, or for `only` one of them. Internal drivers get theirs without prices. */
function buildDriverHTML(stops: TourStop[], weekMon: string, only?: DriverShare): string {
  const sorted = stops.filter((s) => !only || driverKey(s) === only.key)
    .sort((a, b) => a.date !== b.date ? a.date.localeCompare(b.date) : a.sortOrder - b.sortOrder);
  const showDriver = !only && sorted.some((s) => s.driverType);
  const showInvoice = only?.type !== "internal";
  const title = showInvoice ? "Driver Charge Sheet" : "Driver Tour Plan";

  // Group by date, inject a day-band header row before each new date
  let lastDate = "";
  const rows = sorted.map((s) => {
    const band = s.date !== lastDate ? dayBand(s.date, 7 + +showDriver + +showInvoice) : "";
    lastDate = s.date;
    const pill = TYPE_PILL[s.type] ?? "background:#e5e7eb;color:#374151;";
    const cityColor = s.city === "Dortmund" ? "#1d4ed8" : "#b91c1c";
    return `${band}<tr>
      <td class="type-cell"><span class="pill" style="${pill}">${s.type}</span></td>
      <td class="loc"><strong>${s.clientName}</strong><div class="addr">${s.address}</div></td>
      <td class="city" style="color:${cityColor}">${s.city}</td>
      ${showDriver ? `<td class="driver">${driverName(s) || "—"}</td>` : ""}
      <td class="mono center">${s.distance}</td>
      <td class="mono center bold time">${s.deliveryTime || "—"}</td>
      <td class="center pickup">${s.pickup || "—"}</td>
      ${showInvoice ? `<td class="invoice">${(s.driverType !== "internal" && s.invoiceAmount) || "—"}</td>` : ""}
      <td class="notes">${s.notes}</td>
    </tr>`;
  }).join("");

  const totalInvoiced = sorted.reduce((sum, s) => sum + invoiced(s), 0);

  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>${title}${only ? ` ${only.name}` : ""} — NRW ${fmtWeekLabel(weekMon)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm 8mm; }
  * { box-sizing:border-box; margin:0; padding:0; }
  body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size:8pt; color:#111; background:#fff; }

  /* ── Page header ── */
  .ph { display:flex; align-items:stretch; background:#0f172a; color:#fff; border-radius:6px; margin-bottom:8px; overflow:hidden; }
  .ph-logo { padding:10px 14px; border-right:1px solid rgba(255,255,255,.12); display:flex; flex-direction:column; justify-content:center; min-width:110px; }
  .ph-logo .brand { font-size:13pt; font-weight:800; letter-spacing:-.3px; }
  .ph-logo .tagline { font-size:5.5pt; letter-spacing:3px; color:#94a3b8; margin-top:1px; }
  .ph-title { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; padding:10px; }
  .ph-title h1 { font-size:16pt; font-weight:900; letter-spacing:3px; text-transform:uppercase; }
  .ph-title p { font-size:8pt; color:#fbbf24; font-weight:600; letter-spacing:1px; margin-top:3px; }
  .ph-addr { padding:10px 14px; border-left:1px solid rgba(255,255,255,.12); display:flex; flex-direction:column; justify-content:center; min-width:140px; }
  .ph-addr .lbl { font-size:5.5pt; letter-spacing:2px; color:#94a3b8; text-transform:uppercase; }
  .ph-addr .val { font-size:7.5pt; font-weight:600; margin-top:2px; line-height:1.4; }

  /* ── Caption ── */
  .caption { font-size:6.5pt; color:#64748b; margin-bottom:5px; padding:0 2px; }

  /* ── Table ── */
  table { width:100%; border-collapse:collapse; }
  thead tr { background:#1e293b; }
  thead th { color:#cbd5e1; font-size:6pt; font-weight:600; letter-spacing:.8px; text-transform:uppercase; padding:5px 6px; text-align:left; border-bottom:2px solid #334155; white-space:nowrap; }
  thead th.c { text-align:center; }

  tbody tr { border-bottom:1px solid #f1f5f9; }
  tbody tr:nth-child(odd):not(.day-band) { background:#fff; }
  tbody tr:nth-child(even):not(.day-band) { background:#f8fafc; }
  tbody tr:hover { background:#f0f9ff; }
  td { padding:5px 6px; vertical-align:top; }

  /* ── Day band ── */
  .day-band td { background:#334155; padding:4px 8px; border:none; }
  .day-name { font-size:7.5pt; font-weight:800; letter-spacing:1.5px; color:#fff; text-transform:uppercase; margin-right:10px; }
  .day-date { font-size:6.5pt; color:#94a3b8; letter-spacing:.5px; }

  /* ── Type pill ── */
  .pill { display:inline-block; padding:1px 6px; border-radius:9px; font-size:5.5pt; font-weight:700; letter-spacing:.5px; text-transform:uppercase; white-space:nowrap; }
  .type-cell { white-space:nowrap; vertical-align:middle; }

  /* ── Cells ── */
  .loc strong { font-size:7.5pt; font-weight:700; display:block; }
  .addr { font-size:6.5pt; color:#64748b; margin-top:1px; line-height:1.3; }
  .city { font-size:7.5pt; font-weight:700; white-space:nowrap; vertical-align:middle; }
  .driver { font-size:7.5pt; font-weight:700; vertical-align:middle; }
  .mono { font-family: 'Courier New', monospace; }
  .bold { font-weight:700; }
  .center { text-align:center; }
  .time { font-size:9pt; }
  .pickup { font-size:6.5pt; color:#475569; }
  .invoice { font-weight:800; font-size:8pt; color:#15803d; white-space:nowrap; vertical-align:middle; }
  .notes { font-size:6.5pt; color:#374151; line-height:1.4; max-width:180px; }

  /* ── Footer ── */
  .foot { margin-top:6px; display:flex; justify-content:space-between; align-items:center; padding:5px 10px; background:#0f172a; border-radius:4px; color:#fff; font-size:7pt; }
  .foot .total { font-weight:800; font-size:9pt; color:#4ade80; }

  @media print { body { -webkit-print-color-adjust:exact; print-color-adjust:exact; } }
</style></head><body>

<div class="ph">
  <div class="ph-logo">
    <div class="brand">Bella &amp; Bona</div>
    <div class="tagline">Food Creators</div>
  </div>
  <div class="ph-title">
    <h1>${title}</h1>
    <p>${only ? only.name : "NRW Routes"} &nbsp;·&nbsp; ${fmtWeekLabel(weekMon)}</p>
  </div>
  <div class="ph-addr">
    <div class="lbl">Kitchen Pickup</div>
    <div class="val">Adlerstraße 5<br>42859 Remscheid</div>
  </div>
</div>

${showInvoice ? `<p class="caption">Invoice Amount is the agreed charge per route, excl. VAT. Where stops share a tour, charge appears once on the first stop — others read "same tour". Pickups included.</p>` : ""}

<table>
  <thead><tr>
    <th>Type</th>
    <th>Client / Address</th>
    <th>City</th>
    ${showDriver ? "<th>Driver</th>" : ""}
    <th class="c">Distance</th>
    <th class="c">Delivery</th>
    <th class="c">Pickup</th>
    ${showInvoice ? "<th>Invoice</th>" : ""}
    <th>Notes</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>

<div class="foot">
  <span>${sorted.length} stop${sorted.length !== 1 ? "s" : ""} · ${[...new Set(sorted.map(s => s.date))].length} days</span>
  ${showInvoice ? `<span class="total">Total invoiced: ${totalInvoiced} € + VAT</span>` : ""}
</div>

<script>window.onload=()=>window.print();</script>
</body></html>`;
}

function buildKitchenHTML(stops: TourStop[], weekMon: string): string {
  const sorted = [...stops].sort((a, b) => a.date !== b.date ? a.date.localeCompare(b.date) : a.sortOrder - b.sortOrder);

  let lastDate = "";
  const rows = sorted
    .filter((s) => s.type !== "PICKUP ONLY")
    .map((s) => {
      const ready = readyBy(s);
      const band = s.date !== lastDate ? `<tr class="day-band"><td colspan="5"><span class="day-name">${new Date(s.date + "T12:00:00").toLocaleDateString("en-GB",{weekday:"long"}).toUpperCase()}</span><span class="day-date">${new Date(s.date+"T12:00:00").toLocaleDateString("en-GB",{day:"numeric",month:"long",year:"numeric"})}</span></td></tr>` : "";
      lastDate = s.date;
      const pill = TYPE_PILL[s.type] ?? "background:#e5e7eb;color:#374151;";
      return `${band}<tr>
        <td class="type-cell"><span class="pill" style="${pill}">${s.type}</span></td>
        <td class="loc"><strong>${s.clientName}</strong><div class="addr">${s.address}</div></td>
        <td class="city-col">${s.city}</td>
        <td class="mono center t-col ${ready ? "gt" : ""}">${ready || "—"}</td>
        <td class="notes">${s.notes}</td>
      </tr>`;
    }).join("");

  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Kitchen Plan — NRW ${fmtWeekLabel(weekMon)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm 8mm; }
  * { box-sizing:border-box; margin:0; padding:0; }
  body { font-family:'Helvetica Neue',Helvetica,Arial,sans-serif; font-size:8pt; color:#111; background:#fff; }

  /* ── Page header ── */
  .ph { display:flex; align-items:stretch; background:#14532d; color:#fff; border-radius:6px; margin-bottom:8px; overflow:hidden; }
  .ph-logo { padding:10px 14px; border-right:1px solid rgba(255,255,255,.15); display:flex; flex-direction:column; justify-content:center; min-width:110px; }
  .ph-logo .brand { font-size:13pt; font-weight:800; letter-spacing:-.3px; }
  .ph-logo .tagline { font-size:5.5pt; letter-spacing:3px; color:#bbf7d0; margin-top:1px; }
  .ph-title { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; padding:10px; }
  .ph-title h1 { font-size:16pt; font-weight:900; letter-spacing:3px; text-transform:uppercase; }
  .ph-title p { font-size:8pt; color:#bbf7d0; font-weight:600; letter-spacing:1px; margin-top:3px; }
  .ph-addr { padding:10px 14px; border-left:1px solid rgba(255,255,255,.15); display:flex; flex-direction:column; justify-content:center; min-width:140px; }
  .ph-addr .lbl { font-size:5.5pt; letter-spacing:2px; color:#bbf7d0; text-transform:uppercase; }
  .ph-addr .val { font-size:7.5pt; font-weight:600; margin-top:2px; line-height:1.4; }

  /* ── Table ── */
  table { width:100%; border-collapse:collapse; }
  thead tr { background:#1e293b; }
  thead th { color:#cbd5e1; font-size:6pt; font-weight:600; letter-spacing:.8px; text-transform:uppercase; padding:5px 6px; text-align:left; border-bottom:2px solid #334155; white-space:nowrap; }
  thead th.c { text-align:center; }
  thead th.th-green { background:#14532d; color:#bbf7d0; }

  tbody tr { border-bottom:1px solid #f1f5f9; }
  tbody tr:nth-child(odd):not(.day-band) { background:#fff; }
  tbody tr:nth-child(even):not(.day-band) { background:#f0fdf4; }
  td { padding:5px 6px; vertical-align:top; }

  /* ── Day band ── */
  .day-band td { background:#166534; padding:4px 8px; border:none; }
  .day-name { font-size:7.5pt; font-weight:800; letter-spacing:1.5px; color:#fff; text-transform:uppercase; margin-right:10px; }
  .day-date { font-size:6.5pt; color:#bbf7d0; }

  /* ── Cells ── */
  .pill { display:inline-block; padding:1px 6px; border-radius:9px; font-size:5.5pt; font-weight:700; letter-spacing:.5px; text-transform:uppercase; white-space:nowrap; }
  .type-cell { white-space:nowrap; vertical-align:middle; }
  .loc strong { font-size:7.5pt; font-weight:700; display:block; }
  .addr { font-size:6.5pt; color:#64748b; margin-top:1px; line-height:1.3; }
  .city-col { font-size:7.5pt; font-weight:700; color:#0f766e; white-space:nowrap; vertical-align:middle; }
  .mono { font-family:'Courier New',monospace; }
  .center { text-align:center; }
  .t-col { font-size:9pt; color:#9ca3af; vertical-align:middle; }
  .t-col.gt { font-weight:800; color:#15803d; }
  .notes { font-size:6.5pt; color:#374151; line-height:1.4; }

  /* ── Footer ── */
  .foot { margin-top:6px; display:flex; justify-content:space-between; align-items:center; padding:5px 10px; background:#14532d; border-radius:4px; color:#fff; font-size:7pt; }

  @media print { body { -webkit-print-color-adjust:exact; print-color-adjust:exact; } }
</style></head><body>

<div class="ph">
  <div class="ph-logo">
    <div class="brand">Bella &amp; Bona</div>
    <div class="tagline">Food Creators</div>
  </div>
  <div class="ph-title">
    <h1>Kitchen Production Plan</h1>
    <p>NRW &nbsp;·&nbsp; ${fmtWeekLabel(weekMon)}</p>
  </div>
  <div class="ph-addr">
    <div class="lbl">Kitchen</div>
    <div class="val">Adlerstraße 5<br>42859 Remscheid</div>
  </div>
</div>

<table>
  <thead><tr>
    <th>Type</th>
    <th>Client / Address</th>
    <th>City</th>
    <th class="c th-green">Ready By</th>
    <th>Notes / Dietary</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>

<div class="foot">
  <span>${sorted.filter(s=>s.type!=="PICKUP ONLY").length} production stop${sorted.filter(s=>s.type!=="PICKUP ONLY").length !== 1 ? "s" : ""}</span>
</div>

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
  const liveStops = useTourStops(weekMon);
  const stops = useMemo(() => (liveStops ?? []).filter((s) => !s.hidden), [liveStops]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null); // stopId awaiting confirm
  const drivers = useDrivers();
  const [showDrivers, setShowDrivers] = useState(false);
  const [newDriver, setNewDriver] = useState<{ name: string; type: DriverType }>({ name: "", type: "internal" });
  const shares = useMemo(() => byDriver(stops), [stops]);
  const [pdfKey, setPdfKey] = useState("");
  const [naming, setNaming] = useState<string | null>(null); // stopId whose new partner is being typed
  const pdfFor = shares.find((d) => d.key && d.key === pdfKey); // back to all drivers when this one has no stop in the week

  // Navigate weeks
  const prevWeek = () => setWeekMon((w) => addDays(w, -7));
  const nextWeek = () => setWeekMon((w) => addDays(w, 7));

  // Import a tour plan (file or pasted JSON) and merge it into the weeks it covers
  const [importing, setImporting] = useState(false);
  const [importJson, setImportJson] = useState("");
  const [importMsg, setImportMsg] = useState("");
  const [showImport, setShowImport] = useState(false);

  const importPlan = useCallback(async (json: string) => {
    if (!cityId) { setImportMsg("❌ Not logged in (cityId missing)"); return; }
    setImporting(true);
    setImportMsg("");
    try {
      const plan = parsePlan(json);
      const existing = (await Promise.all(planWeeks(plan).map((w) => data.getTourStops(cityId, w)))).flat();
      const r = mergePlan(plan, existing);
      for (const s of r.save) await data.setTourStop(cityId, s);
      for (const id of r.remove) await data.deleteTourStop(cityId, id);
      setImportMsg(`✅ ${plan.stops.length} stops in the plan: ${r.added} new, ${r.save.length - r.added} updated, ${r.remove.length} removed, ${r.kept} kept as you edited them`);
      setImportJson("");
      const first = plan.stops[0];
      if (first && !plan.stops.some((s) => weekMonday(s.date) === weekMon)) setWeekMon(weekMonday(first.date));
    } catch (e: unknown) {
      setImportMsg(`❌ ${(e as Error).message}`);
    } finally {
      setImporting(false);
    }
  }, [cityId, weekMon]);

  // Save only the changed fields of a stop, so two quick edits cannot overwrite each other
  const saveStop = useCallback(async (id: string, fields: Partial<TourStop>) => {
    if (cityId) await data.updateTourStop(cityId, id, fields);
  }, [cityId]);

  // Patch a field on a stop
  const patch = useCallback((stop: TourStop, field: keyof TourStop, val: string) => {
    const fields: Partial<TourStop> = { [field]: val };
    if (field === "date") { fields.day = fmtDay(val); }
    // The page does not show the eating time, so it moves with the delivery
    if (field === "deliveryTime") { fields.eatingTime = eatingOf({ ...stop, deliveryTime: val, eatingTime: "" }); }
    saveStop(stop.id, fields);
  }, [saveStop]);

  // Give a stop, and the "same tour" stops below it, a driver ("internal|Ali", "" for nobody)
  const assignDriver = async (dayStops: TourStop[], stop: TourStop, key: string) => {
    if (key === NEW_PARTNER) return setNaming(stop.id);
    const driverType = key.split("|", 1)[0] as TourStop["driverType"], driver = key.slice(key.indexOf("|") + 1);
    await Promise.all(withSameTour(dayStops, stop).map((s) => saveStop(s.id, { driver, driverType })));
  };

  /** Adds a name to the list unless it is there already, and returns it as it is written there. */
  const saveDriver = (type: DriverType, typed: string) => {
    const name = typed.trim();
    const known = drivers.find((d) => d.type === type && d.name.toLowerCase() === name.toLowerCase());
    if (cityId && name && !known) void data.addDriver(cityId, { name, type });
    return known?.name ?? name;
  };

  const addDriver = (e: FormEvent) => {
    e.preventDefault();
    saveDriver(newDriver.type, newDriver.name);
    setNewDriver((d) => ({ ...d, name: "" }));
  };

  const addPartner = (dayStops: TourStop[], stop: TourStop, typed: string) => {
    setNaming(null);
    const name = saveDriver("external", typed);
    if (name) void assignDriver(dayStops, stop, driverKey({ driverType: "external", driver: name }));
  };

  /** Drivers to pick from for a stop; just "Internal" / "External" as long as the list has no names. */
  const choices = (type: DriverType, stop: TourStop) => {
    const names = drivers.filter((d) => d.type === type).map((d) => d.name);
    if (stop.driverType === type) names.push(stop.driver ?? "");
    return [...new Set(names.length ? names : [""])].map((driver) => ({ driverType: type, driver }));
  };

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
    const stop = stops.find((s) => s.id === id);
    // An automatic stop is only hidden, otherwise the next run would bring it back.
    if (stop?.autoKey) await saveStop(id, { hidden: true });
    else await data.deleteTourStop(cityId, id);
    setConfirmDelete(null);
  }, [cityId, stops, saveStop]);

  // Move a stop up or down within its day
  const moveStop = useCallback(async (stop: TourStop, dir: "up" | "down") => {
    const dayStops = stops.filter((s) => s.date === stop.date).sort((a, b) => a.sortOrder - b.sortOrder);
    const idx = dayStops.findIndex((s) => s.id === stop.id);
    const swapIdx = dir === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= dayStops.length) return;
    const other = dayStops[swapIdx];
    // Swap sortOrders
    await Promise.all([saveStop(stop.id, { sortOrder: other.sortOrder }), saveStop(other.id, { sortOrder: stop.sortOrder })]);
  }, [stops, saveStop]);

  // PDF downloads
  const downloadDriver = () => {
    const w = window.open("", "_blank");
    if (w) { w.document.write(buildDriverHTML(stops, weekMon, pdfFor)); w.document.close(); }
  };
  const downloadKitchen = () => {
    const w = window.open("", "_blank");
    if (w) { w.document.write(buildKitchenHTML(stops, weekMon)); w.document.close(); }
  };

  // Week dates Mon–Sat
  const weekDates = Array.from({ length: 6 }, (_, i) => addDays(weekMon, i));

  return (
    <div data-wide className="mx-auto max-w-full space-y-4 pb-10">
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
          Import plan
        </button>

        <button
          onClick={() => setShowDrivers((v) => !v)}
          className="flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-slate-100 transition-colors"
        >
          <Users className="h-3.5 w-3.5 text-violet-700" />
          Drivers &amp; partners
        </button>

        {/* Downloads */}
        <div className="flex">
          <button
            onClick={downloadDriver}
            className="flex items-center gap-1.5 rounded-l-md border border-r-0 border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-slate-100 transition-colors"
          >
            <Truck className="h-3.5 w-3.5 text-blue-600" />
            Driver PDF
          </button>
          <select
            aria-label="Driver PDF for"
            value={pdfFor?.key ?? ""}
            onChange={(e) => setPdfKey(e.target.value)}
            className="rounded-r-md border border-border bg-background px-2 text-xs font-medium"
          >
            <option value="">All drivers</option>
            {shares.filter((d) => d.key).map((d) => <option key={d.key} value={d.key}>{d.name}</option>)}
          </select>
        </div>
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
          <p className="text-xs text-blue-800 font-medium">Choose the plan file, or paste the JSON and click Import. New stops are added; your own edits, rows and deletions stay.</p>
          <input
            type="file"
            accept=".json,application/json"
            aria-label="Tour plan file"
            disabled={importing}
            className="block text-xs text-blue-800"
            onChange={async (e) => {
              const input = e.target, file = input.files?.[0];
              if (file) await importPlan(await file.text());
              input.value = "";
            }}
          />
          <textarea
            className="w-full h-32 text-xs font-mono rounded border border-blue-300 bg-white p-2 outline-none focus:ring-1 focus:ring-blue-400"
            placeholder='[{"date":"2026-12-15","type":"DELIVERY","clientName":"Check24",...}]'
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
          />
          <div className="flex items-center gap-2">
            <button
              onClick={() => importPlan(importJson)}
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

      {/* Driver list */}
      {showDrivers && (
        <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
          {(["internal", "external"] as const).map((type) => (
            <div key={type} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-28 text-xs font-medium text-muted">{DRIVER_GROUP[type]}</span>
              {drivers.filter((d) => d.type === type).map((d) => (
                <span key={d.id} className={`flex items-center gap-1 rounded-full py-1 pl-3 pr-1.5 font-medium ${DRIVER_COLORS[type]}`}>
                  {d.name}
                  <button onClick={() => cityId && data.deleteDriver(cityId, d.id)} aria-label={`Remove ${d.name}`} className="rounded-full p-0.5 hover:bg-white">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
              {!drivers.some((d) => d.type === type) && <span className="text-xs text-muted">No names yet</span>}
            </div>
          ))}
          <form onSubmit={addDriver} className="flex flex-wrap items-center gap-2">
            <input
              aria-label="Name"
              placeholder="Name"
              value={newDriver.name}
              onChange={(e) => setNewDriver((d) => ({ ...d, name: e.target.value }))}
              className="h-9 w-56 rounded-lg border border-line px-3 text-sm outline-none focus:border-brand"
            />
            <select
              aria-label="Internal or external"
              value={newDriver.type}
              onChange={(e) => setNewDriver((d) => ({ ...d, type: e.target.value as DriverType }))}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-sm"
            >
              <option value="internal">Internal driver</option>
              <option value="external">Logistics partner</option>
            </select>
            <button disabled={!newDriver.name.trim()} className="h-9 rounded-lg bg-brand px-4 text-sm font-medium text-white disabled:opacity-50">Add</button>
          </form>
        </div>
      )}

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
                <table className="w-full text-xs border-collapse [&_td]:border-line [&_td]:px-1.5 [&_th]:px-1.5">
                  <thead>
                    <tr className="bg-muted/40 text-muted text-left">
                      <th className="px-2 py-1.5 w-9 min-w-9">#</th>
                      <th className="px-2 py-1.5 w-36 min-w-[96px]">TYPE</th>
                      <th className="px-2 py-1.5 min-w-[144px]">CLIENT / ADDRESS</th>
                      <th className="px-2 py-1.5 w-40 min-w-[134px]">CITY</th>
                      <th className="px-2 py-1.5 w-44 min-w-[146px]">DRIVER</th>
                      <th className="px-2 py-1.5 w-20 min-w-[74px]">DISTANCE</th>
                      <th className="px-2 py-1.5 w-24 min-w-[92px]">DELIVERY TIME</th>
                      <th className="px-2 py-1.5 w-16 text-green-700" title="2 h 15 min before the client eats">READY BY</th>
                      <th className="px-2 py-1.5 w-40 min-w-[92px]">PICKUP</th>
                      <th className="px-2 py-1.5 w-24 min-w-[82px]">INVOICE</th>
                      <th className="px-2 py-1.5 min-w-[116px]">NOTES</th>
                      <th className="px-2 py-1.5 w-20"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {dayStops.map((stop, idx) => {
                      const typeBg = TYPE_COLORS[stop.type] ?? "#888";
                      // Rows of one tour share a background, a stronger line starts the next tour
                      const tourNo = dayStops.slice(0, idx + 1).filter((s) => !isSameTour(s)).length;
                      return (
                        <tr key={stop.id} className={`${tourNo % 2 ? "bg-white" : "bg-slate-50"} ${idx && !isSameTour(stop) ? "border-t-2 border-slate-400" : ""}`}>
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
                              className="w-full text-xl leading-tight rounded border-0 outline-none focus:ring-1 focus:ring-blue-300 bg-transparent font-extrabold"
                              style={{ color: stop.city === "Dortmund" ? "#1e40af" : "#b91c1c" }}
                            >
                              {[...new Set([...NRW_CITIES, stop.city])].map((c) => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </td>

                          {/* Driver */}
                          <td className="px-2 py-1 border-b border-border">
                            {naming === stop.id ? (
                              <input
                                autoFocus
                                aria-label="New logistics partner"
                                placeholder="Partner name"
                                onBlur={(e) => addPartner(dayStops, stop, e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") e.currentTarget.value = "";
                                  if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
                                }}
                                className="w-full rounded border border-violet-400 px-1.5 py-1.5 text-sm font-semibold outline-none"
                              />
                            ) : <select
                              aria-label={`Driver for ${stop.clientName}`}
                              value={driverKey(stop)}
                              onChange={(e) => assignDriver(dayStops, stop, e.target.value)}
                              className={`w-full text-[13px] rounded px-1.5 py-1.5 border-0 outline-none focus:ring-1 focus:ring-blue-300 font-semibold ${DRIVER_COLORS[stop.driverType ?? ""]}`}
                            >
                              <option value="">No driver</option>
                              {(["internal", "external"] as const).map((type) => (
                                <optgroup key={type} label={DRIVER_GROUP[type]}>
                                  {choices(type, stop).map((d) => <option key={driverKey(d)} value={driverKey(d)}>{driverName(d)}</option>)}
                                </optgroup>
                              ))}
                              <option value={NEW_PARTNER}>+ New partner…</option>
                            </select>}
                            {stop.driver && stop.driverType && <div className="px-1.5 text-[10px] text-muted">{DRIVER_LABEL[stop.driverType]}</div>}
                          </td>

                          {/* Distance */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.distance} onChange={(v) => patch(stop, "distance", v)} placeholder="~50 km" className="text-center" />
                          </td>

                          {/* Delivery Time */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.deliveryTime} onChange={(v) => patch(stop, "deliveryTime", v)} placeholder="11:00–11:30" className="text-center font-bold" />
                          </td>

                          {/* Ready by (read-only, computed) */}
                          <td className="px-2 py-1 border-b border-border text-center font-bold text-green-700">{readyBy(stop) || "—"}</td>

                          {/* Pickup */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.pickup} onChange={(v) => patch(stop, "pickup", v)} placeholder="Thu 10.12" multiline className="text-center field-sizing-content" />
                          </td>

                          {/* Invoice */}
                          <td className="px-2 py-1 border-b border-border">
                            <EditCell value={stop.invoiceAmount} onChange={(v) => patch(stop, "invoiceAmount", v)} placeholder="150 € + VAT" className={stop.driverType === "internal" ? "text-muted line-through" : "font-bold text-green-700"} />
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
      {stops.length > 0 && (
        <div className="rounded-xl bg-slate-900 text-white px-5 py-3 text-sm font-bold">
          <div className="flex items-center justify-between">
            <span>Week total — {stops.length} stop{stops.length !== 1 ? "s" : ""} across {weekDates.filter((d) => stops.some((s) => s.date === d)).length} days</span>
            <span>{shares.reduce((sum, d) => sum + d.euros, 0)} € + VAT</span>
          </div>
          {shares.some((d) => d.key) && (
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              {shares.map((d) => (
                <span key={d.key} className={`rounded-full px-3 py-1 ${DRIVER_COLORS[d.type]}`}>
                  {d.name || "No driver"}: {d.stops} stop{d.stops !== 1 ? "s" : ""}{d.type !== "internal" && `, ${d.euros} €`}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
