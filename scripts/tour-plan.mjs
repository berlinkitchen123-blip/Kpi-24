#!/usr/bin/env node
/**
 * NRW driver plan → JSON for kpi-24 "Tour Planning → Import".
 *
 *   node scripts/tour-plan.mjs --bb bb.json --notion notion.json [--tastings tastings.json]
 *        [--rates '{"Dortmund":{"tour":1,"pickup":1}}'] [--from D] [--to D] [--now "D HH:MM"] > plan.json
 *
 * --bb        customers of the NRW kitchen (BB production replica): delivery days, closed dates, times, orders, menus
 * --notion    confirmed catering (Notion "Catering Tracking")
 * --tastings  [{ "date", "time", "title" }] from the Outlook calendar
 *
 * Covers today until Saturday of next week. The plan goes to stdout; a short summary with everything
 * that needs a human look goes to stderr. The repo is public: no customer data or prices in this file.
 */
import { readFileSync } from "node:fs";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };

/** Reads a saved query result, also when the tool wrote text around the JSON. */
function rows(file) {
  if (!file) return [];
  const t = readFileSync(file, "utf8");
  const [a, b] = /^\s*\{/.test(t) ? ["{", "}"] : ["[", "]"];
  const v = JSON.parse(t.slice(t.indexOf(a), t.lastIndexOf(b) + 1));
  if (Array.isArray(v)) return v;
  if (Array.isArray(v.results)) return v.results;
  throw new Error(`${file}: no rows found`);
}

// ── Dates and times ("YYYY-MM-DD", "HH:MM") ──────────────────────────────────
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dow = (d) => new Date(d).getUTCDay();
const add = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const monday = (d) => add(d, -((dow(d) + 6) % 7));
const ddd = (d) => DAYS[dow(d)].slice(0, 3);
const label = (d) => `${ddd(d)} ${d.slice(8)}.${d.slice(5, 7)}`;
const mins = (t) => { const m = /(\d{1,2}):(\d{2})/.exec(t ?? ""); return m ? +m[1] * 60 + +m[2] : null; };
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Public holidays in NRW. */
function holidays(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  const easter = `${y}-0${Math.floor(n / 31)}-${String((n % 31) + 1).padStart(2, "0")}`;
  return [-2, 1, 39, 50, 60].map((k) => add(easter, k))
    .concat(["01-01", "05-01", "10-03", "11-01", "12-25", "12-26"].map((x) => `${y}-${x}`));
}
const holiday = (d) => holidays(+d.slice(0, 4)).includes(d);
const nextWorkday = (d) => { do d = add(d, 1); while ([0, 6].includes(dow(d)) || holiday(d)); return d; };

const [today, clockNow] = arg("now", new Date().toLocaleString("sv-SE", { timeZone: "Europe/Berlin" })).split(" ");
const from = arg("from", today);
const to = arg("to", add(monday(today), 12));

// ── Text ─────────────────────────────────────────────────────────────────────
const clean = (s) => String(s ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/\\([^\w\s])/g, "$1").replace(/\s+/g, " ").trim();
const slug = (s) => clean(s).toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "");
const isPhone = (s) => /\d[\d\s()/–-]{6,}/.test(s);
/** "1:15 PM" → "13:15"; dates like 10.12.2026 are not times. */
const clocks = (s) => [...clean(s).replace(/\d{1,2}\.\d{1,2}\.(\d{4})?/g, " ").matchAll(/(\d{1,2})[:.](\d{2})\s*([ap]m)?/gi)]
  .map(([, h, m, ap]) => hhmm((ap ? (+h % 12) + (/p/i.test(ap) ? 12 : 0) : +h) * 60 + +m));
/** "9:30-10:00" → "09:30–10:00"; anything with words stays as written. */
const timeCell = (s) => (/[a-z]/i.test(clean(s).replace(/[ap]m/gi, "")) ? clean(s) : clocks(s).slice(0, 2).join("–"));
const placeKey = (s) => { const m = clean(s).match(/([\p{L}.\- ]+?\s*\d+\s?[a-z]?)\b.*?\b(\d{5})\b/u); return slug(m ? m[1] + m[2] : s); };

// Town → the city tour it rides on, and the rough distance from Remscheid.
const AREA = { Cologne: "Köln", Frechen: "Köln", Meerbusch: "Düsseldorf", Neuss: "Düsseldorf", Ratingen: "Düsseldorf", NRW: "Remscheid" };
const PLZ = [[/^4[01]/, "Düsseldorf"], [/^5[01]/, "Köln"], [/^53/, "Bonn"], [/^44[1-3]/, "Dortmund"], [/^44/, "Bochum"], [/^45/, "Essen"],
  [/^47/, "Duisburg"], [/^42[67]/, "Solingen"], [/^428/, "Remscheid"], [/^42/, "Wuppertal"], [/^58/, "Hagen"], [/^48/, "Münster"]];
const KM = { Remscheid: 5, Solingen: 15, Wuppertal: 15, Hagen: 35, Köln: 45, Dortmund: 45, Essen: 45, Bochum: 45, Düsseldorf: 50, Duisburg: 55, Bonn: 70, Münster: 125 };
const areaOf = (city, plz) => AREA[clean(city)] ?? (clean(city) || PLZ.find(([re]) => re.test(plz ?? ""))?.[1]);

const RATES = JSON.parse(arg("rates", "{}"));
const check = new Set(); // things Harsh should look at

// ── Daily lunch and tastings: customers registered in the database ───────────
const branches = rows(arg("bb")).filter((b) => !/bella\s*(&|und)?\s*bona/i.test(b.company ?? "")).map((b) => ({
  ...b,
  name: clean(b.name),
  firm: clean(b.company || b.name).replace(/\s*\([^)]*\)$/, ""),
  catering: /^catering\b|\bcatering$/i.test(clean(b.name)),
  area: areaOf(b.city, b.postCode),
  place: placeKey(`${b.address}, ${b.postCode}`),
  orders: new Map((b.orders ?? []).map((o) => [o.d, { n: +o.n, a: +o.a }])),
  closed: new Set([...(b.blackoutDates ?? []), ...(b.kitchenClosed ?? [])]),
}));
if (!branches.length) throw new Error("No customers in the database result, plan not built");

// Signed customers pay by card/wallet and have employees loaded. "payroll" is the default of
// tasting-only prospects, so those only count once they order regularly.
const isLive = (b) => !b.catering && b.users > 0 && (b.paymentType !== "payroll" || b.orders.size > 2);
const hasMenu = (b, d) => (b.menus ?? []).some((m) => m.from <= d && d <= m.to);
const isOpen = (b, d) => (b.days ?? []).includes(DAYS[dow(d)]) && !b.closed.has(d) && !holiday(d) && hasMenu(b, d);
const decided = (b, d) => d < today || (d === today && clockNow >= (b.cutoff ?? "08:30")); // after cut-off only real orders count

function lunch(day) {
  const groups = new Map(); // one stop per company and address (several floors or sister companies together)
  for (const b of branches) {
    if (!b.orders.get(day)?.n && !(isLive(b) && isOpen(b, day) && !decided(b, day))) continue;
    const k = `${b.companyId}|${b.place}`;
    groups.set(k, [...(groups.get(k) ?? []), b]);
  }
  return [...groups.values()].map((g) => {
    const b = g[0];
    const site = branches.filter((x) => x.companyId === b.companyId && x.place === b.place);
    const total = (d) => site.reduce((s, x) => s + (x.orders.get(d)?.n ?? 0), 0);
    const past = [...new Set(site.flatMap((x) => [...x.orders.keys()]))].filter((d) => d < day && d < today).sort();
    const same = past.filter((d) => dow(d) === dow(day)).slice(-4);
    const ref = same.length > 1 ? same : past.slice(-4);
    const usual = past.length > 1 ? Math.round(ref.reduce((s, d) => s + total(d), 0) / ref.length) : 0;

    const by = new Map();
    let n = 0, a = 0;
    for (const x of g) {
      const o = x.orders.get(day);
      if (!o) continue;
      n += o.n; a += o.a;
      const part = x.name.split(/\s+-\s+/)[0];
      by.set(part, (by.get(part) ?? 0) + o.n);
    }
    const portions = `${n} portions${a ? ` (${n - a} dishes + ${a} add-ons)` : ""}${by.size > 1 ? `: ${[...by].map(([p, v]) => `${v} × ${p}`).join(", ")}` : ""}`;
    const tasting = g.every((x) => x.paymentType === "payroll") && past.length < 2;
    const isNew = !tasting && past.length < 2;
    const users = g.reduce((s, x) => s + x.users, 0);
    const text = tasting ? `Testessen — ${portions}`
      : `${isNew ? "NEW customer" : "Daily lunch"} — ${g.every((x) => decided(x, day)) ? portions
        : [n ? `${portions} so far` : "no orders yet", usual ? `~${usual} expected` : users > 4 ? `${users} employees registered` : ""].filter(Boolean).join(", ")}`;

    const info = [...new Set(g.flatMap((x) => String(x.deliveryInfo ?? "").split(/\n+/).map(clean)))].filter(Boolean);
    const isContact = (l) => isPhone(l) || (l.length <= 30 && !/\d/.test(l));
    const first = (k) => g.map((x) => x[k]).filter(Boolean).sort()[0] ?? "";
    return {
      key: `dl_${day}_${b.companyId.slice(0, 8)}_${b.postCode}`, kind: tasting ? "tasting" : "lunch", day, area: b.area, place: b.place, isNew,
      type: tasting ? "TESTING" : "DELIVERY", clientName: b.firm,
      address: [`${clean(b.address)}, ${b.postCode} ${clean(b.city)}`, info.filter(isContact).join(" · ")].filter(Boolean).join(" — "),
      deliveryTime: first("deliver"), eatingTime: first("eat"),
      notes: [text, ...info.filter((l) => !isContact(l))].join(" · "),
      back: g.some((x) => x.packageOption === "reusable") ? undefined : null,
    };
  });
}

// ── Catering from Notion ─────────────────────────────────────────────────────
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** "Next day", "Same day after 1:15 PM", "Friday, January 8th - 16:30-17:30" → { day, when } */
function pickupOf(text, day) {
  const t = clean(text);
  if (!t) return undefined;
  const c = clocks(t);
  const when = c.length > 1 ? `${c[0]}–${c[1]}` : c[0] ? (/after|from|nach|ab\b/i.test(t) ? `after ${c[0]}` : c[0]) : "";
  if (/same day|gleicher tag|after delivery/i.test(t)) return { day, when };
  if (/next day|n(ä|ae)chster tag/i.test(t)) return { day: nextWorkday(day), when };
  const de = t.match(/(\d{1,2})\.(\d{1,2})\./);
  const en = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})/i);
  const md = de ? `${de[2].padStart(2, "0")}-${de[1].padStart(2, "0")}`
    : en ? `${String(MONTHS.indexOf(en[1].toLowerCase()) + 1).padStart(2, "0")}-${en[2].padStart(2, "0")}` : null;
  if (md) { const y = +day.slice(0, 4); const d = `${y}-${md}`; return { day: d >= day ? d : `${y + 1}-${md}`, when }; }
  check.add(`Pickup "${t}" of ${label(day)} is unclear, planned for the next working day`);
  return { day: nextWorkday(day), when };
}

function catering(e) {
  const day = String(e.date ?? "").slice(0, 10);
  const who = clean(e.client).replace(/\s*-\s*\d+\s*%.*$/, "");
  const place = clean(e.location);
  const plz = place.match(/\b\d{5}\b/)?.[0];
  if (!["Confirmed", "Delivered", "Invoiced", "ALL DONE"].includes(e.status) || ["Berlin", "Munich"].includes(clean(e.city))) return null;
  if (/pick\s*-?up|abholung/i.test(place)) return null; // customer collects at the kitchen
  const area = areaOf(e.city, plz);
  if (!area) { if (day >= from && day <= to) check.add(`${who} (${label(day)}): no city in Notion, left out`); return null; }
  if (!place) check.add(`${who} (${label(day)}): no address in Notion`);
  const kinds = [].concat(typeof e.type === "string" && e.type.startsWith("[") ? JSON.parse(e.type) : e.type ?? []);
  const info = clean(e.info);
  const usual = info.match(/default (\d+) pax\s*(\([^)]*\))?/i);
  const pax = e.pax ? `${e.pax} pax${usual && +usual[1] === +e.pax && usual[2] ? ` ${usual[2]}, final number open` : ""}` : "number of guests open";
  // The sheet goes to the logistics partner: no menus, prices or contract terms.
  const extra = info.split(/(?<=[.!?])\s+/).filter((s) => s && !/^(menu|default)\b|€|\beur\b|price|\bfee\b|subsid|discount|invoice|contract|offer/i.test(s)).join(" ");
  return {
    key: `cat_${clean(e.url).match(/[0-9a-f]{32}/)?.[0] ?? `${day}_${slug(who)}`}`, kind: "catering", day, area, place: placeKey(place || who),
    type: /needs? (setup|waiters)|live cooking/i.test(kinds.join()) ? "DELIVERY SETUP" : "DELIVERY", clientName: who,
    address: [place, [e.contact, e.phone].map(clean).filter(Boolean).join(" · ")].filter(Boolean).join(" — "),
    deliveryTime: timeCell(e.deliver), eatingTime: timeCell(e.eat),
    notes: [pax, ...kinds.map((k) => k.replace(/\s*\(([^)]*)\)/, (_, x) => `, ${x.toLowerCase().replace(/^needs?\b/, "needs")}`)), e.ready && `Food ready ${timeCell(e.ready)}`, extra].filter(Boolean).join(" · "),
    back: clean(e.pickup) ? pickupOf(e.pickup, day) : e.packaging === "Disposable" ? null : undefined,
  };
}

// ── Collect all deliveries, one week back (their pickups) and a few days ahead (next delivery) ──
const span = [];
for (let d = add(from, -7); d <= add(to, 4); d = add(d, 1)) span.push(d);
const drops = [...span.flatMap(lunch), ...rows(arg("notion")).map(catering).filter(Boolean)];

// Tastings in the calendar: right time for known ones, a row for those without orders yet.
const FILL = /^(gmbh|mbh|und|the|testessen|tasting|important|very|big|customer|please|see|instructions|below|deutschland|germany|group|k(ö|oe)ln|cologne|d(ü|ue)sseldorf|dortmund|duisburg|essen|bonn|wuppertal|solingen)$/;
const words = (s) => clean(s).toLowerCase().split(/[^\p{L}\d]+/u).filter((w) => w.length > 2);
const likeness = (title, name) => { const v = new Set(words(name)); const w = words(title).filter((x) => v.has(x)); return w.some((x) => !FILL.test(x)) ? w.length : 0; };
const best = (title, list, name) => list.map((x) => [likeness(title, name(x)), x]).filter(([s]) => s).sort((p, q) => q[0] - p[0])[0]?.[1];
for (const t of rows(arg("tastings"))) {
  if (t.date < from || t.date > to) continue;
  const times = t.time ? { deliveryTime: t.time, eatingTime: hhmm(mins(t.time) + 30) } : {};
  const known = best(t.title, drops.filter((s) => s.day === t.date && s.kind !== "catering"), (s) => `${s.clientName} ${s.area}`);
  if (known) { if (known.kind === "tasting") Object.assign(known, times); continue; }
  const b = best(t.title, branches.filter((x) => !x.catering), (x) => `${x.firm} ${x.name} ${x.area}`);
  if (!b) { check.add(`${clean(t.title)} (${label(t.date)}): address not in the database yet, add it by hand`); continue; }
  drops.push({ key: `dl_${t.date}_${b.companyId.slice(0, 8)}_${b.postCode}`, kind: "tasting", day: t.date, area: b.area, place: b.place, type: "TESTING", clientName: b.firm,
    address: `${clean(b.address)}, ${b.postCode} ${clean(b.city)}`, deliveryTime: b.deliver, eatingTime: b.eat, notes: "Testessen — no orders in the database yet", ...times });
}

// ── Pickups: bowls ride back with the next delivery within 3 days, otherwise they need their own row ──
const deliversAt = (place, d) => drops.some((s) => s.place === place && s.day === d);
const collect = new Map();
for (const s of drops) {
  if (s.back === null) { s.pickup = "—"; continue; } // disposable
  const next = s.kind === "lunch" ? [1, 2, 3].map((n) => add(s.day, n)).find((d) => deliversAt(s.place, d)) : undefined;
  const p = s.back ?? { day: next ?? nextWorkday(s.day), when: "" };
  const withDrop = p.day !== s.day && deliversAt(s.place, p.day);
  s.pickup = p.day === s.day ? `same day ${p.when}`.trim() : `${label(p.day)}${withDrop ? " with delivery" : p.when ? ` ${p.when}` : ""}`;
  if (withDrop) continue;
  // Same-day pickup long after the last drop in that city is a second trip.
  const lastDrop = Math.max(...drops.filter((x) => x.day === p.day && x.area === s.area).map((x) => mins(x.deliveryTime) ?? 0));
  const late = p.day === s.day && mins(p.when) !== null && mins(p.when) - lastDrop >= 90;
  const key = `pick_${p.day}_${slug(s.area)}${late ? "_late" : ""}`;
  const r = collect.get(key) ?? { key, late, day: p.day, area: s.area, type: "PICKUP ONLY", of: [], when: new Set() };
  r.of.push(s);
  if (p.when) r.when.add(p.when);
  collect.set(key, r);
}
const pickups = [...collect.values()].map((r) => ({
  ...r, clientName: [...new Set(r.of.map((s) => s.clientName))].join(" & "), address: [...new Set(r.of.map((s) => s.address))].join(" | "),
  deliveryTime: "", eatingTime: "", pickup: [...r.when].join(" / ") || "—",
  notes: `Collect ${r.of.map((s) => `${s.clientName} (from ${label(s.day)})`).join(", ")}`,
}));

// ── One tour per city and day: the price sits on its first stop ──────────────
const stops = [], summary = [], busy = new Map();
for (let d = from; d <= to; d = add(d, 1)) {
  const tours = new Map();
  for (const s of [...drops, ...pickups]) {
    if (s.day !== d) continue;
    const k = s.area + (s.late ? " (2nd trip)" : "");
    tours.set(k, [...(tours.get(k) ?? []), s]);
  }
  if (!tours.size) continue;
  if (dow(d) === 0) { check.add(`${label(d)} is a Sunday: kpi-24 shows Monday to Saturday only`); }
  const start = (s) => mins(s.deliveryTime) ?? mins(s.pickup) ?? 1440;
  const list = [...tours].map(([k, t]) => [k, t.sort((x, y) => (x.type === "PICKUP ONLY") - (y.type === "PICKUP ONLY") || start(x) - start(y) || x.clientName.localeCompare(y.clientName))])
    .sort((x, y) => start(x[1][0]) - start(y[1][0]) || x[0].localeCompare(y[0]));
  for (const [, t] of list) {
    const rate = RATES[t[0].area]?.[t[0].type === "PICKUP ONLY" ? "pickup" : "tour"];
    t.forEach((s, i) => stops.push({
      autoKey: s.key, weekMonday: monday(d), date: d, day: ddd(d), stopNum: t.length > 1 ? String(i + 1) : "", type: s.type,
      clientName: s.clientName, address: s.address, city: s.area,
      distance: i ? "same tour" : KM[s.area] ? `~${KM[s.area]} km` : "", deliveryTime: s.deliveryTime, eatingTime: s.eatingTime, pickup: s.pickup,
      invoiceAmount: i ? "0" : rate === undefined ? "TO AGREE" : String(rate), notes: s.notes, sortOrder: stops.length + 1,
    }));
    t.slice(1).forEach((s, i) => {
      if (t[i].type === "DELIVERY SETUP" && s.type !== "PICKUP ONLY" && s.place !== t[i].place && start(s) - start(t[i]) < 30)
        check.add(`Tight on ${label(d)}: ${t[i].clientName} needs setup at ${t[i].deliveryTime}, ${s.clientName} is due at ${s.deliveryTime} on the same tour`);
    });
    if (rate === undefined) check.add(`No price yet for ${t[0].area}${t[0].type === "PICKUP ONLY" ? ", pickup only" : ""}`);
  }
  busy.set(d, list.filter(([, t]) => t.some((s) => mins(s.deliveryTime) >= 630 && mins(s.deliveryTime) <= 780)).length);
  summary.push(`${label(d)}: ${list.map(([k, t]) => `${k} → ${t.map((s) => `${s.type === "PICKUP ONLY" ? "pickup " : ""}${s.clientName}${s.deliveryTime ? ` ${s.deliveryTime}` : ""}`).join(", ")}`).join(" | ")}`);
}
if (new Set(stops.map((s) => s.autoKey)).size !== stops.length) throw new Error("Two stops share one key, plan not built");

const fresh = new Map();
for (const s of drops) if (s.isNew && s.day >= from && s.day <= to && !fresh.has(s.clientName + s.area)) fresh.set(s.clientName + s.area, `NEW from ${label(s.day)}: ${s.clientName}, ${s.area}`);
const noMenu = [];
for (let d = from; d <= to; d = add(d, 1)) if (![0, 6].includes(dow(d)) && !holiday(d) && !branches.some((b) => hasMenu(b, d))) noMenu.push(label(d));
if (noMenu.length) check.add(`No NRW menu in the OMS for ${noMenu.join(", ")}: no daily lunch planned`);
const vans = Math.max(0, ...busy.values());
if (vans > 1) check.add(`${vans} lunch tours at the same time on ${[...busy].filter(([, n]) => n === vans).map(([d]) => label(d)).join(", ")}: ${vans} vans needed`);

console.log(`{"from":"${from}","to":"${to}","stops":[\n${stops.map((s) => JSON.stringify(s)).join(",\n")}\n]}`);
console.error([`PLAN ${label(from)} – ${label(to)}: ${stops.length} rows`, ...summary, ...(fresh.size + check.size ? ["CHECK"] : []), ...fresh.values(), ...check].join("\n"));
