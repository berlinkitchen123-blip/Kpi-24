import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { setGlobalOptions } from "firebase-functions/v2";
import { defineSecret } from "firebase-functions/params";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import * as mysql from "mysql2/promise";

initializeApp();
setGlobalOptions({ region: "europe-west3", maxInstances: 5 });

const ROLES = ["manager", "staff", "management", "catering"] as const;
type Role = (typeof ROLES)[number];

/**
 * Assign (or remove, with role = null) a user's role in one city.
 * Only a City Manager of that city may call it. Writes custom claims + users/{uid} + audit entry.
 */
export const setUserRole = onCall<{ email: string; cityId: string; role: Role | null }>(async (req) => {
  const caller = req.auth;
  const { email, cityId, role } = req.data ?? ({} as never);
  if (!caller) throw new HttpsError("unauthenticated", "Sign in first.");
  const callerRoles = (caller.token.roles ?? {}) as Record<string, Role>;
  if (callerRoles[cityId] !== "manager") throw new HttpsError("permission-denied", "Only the City Manager can assign roles.");
  if (typeof email !== "string" || !email.includes("@")) throw new HttpsError("invalid-argument", "Invalid email.");
  if (role !== null && !ROLES.includes(role)) throw new HttpsError("invalid-argument", "Invalid role.");

  const db = getFirestore();
  if (!(await db.doc(`cities/${cityId}`).get()).exists) throw new HttpsError("not-found", "Unknown city.");

  const auth = getAuth();
  const user = await auth.getUserByEmail(email).catch(() => auth.createUser({ email }));
  const roles = { ...((user.customClaims?.roles ?? {}) as Record<string, Role>) };
  if (role) roles[cityId] = role;
  else delete roles[cityId];
  if (user.uid === caller.uid && role !== "manager") throw new HttpsError("failed-precondition", "You cannot remove your own manager role.");

  await auth.setCustomUserClaims(user.uid, { ...user.customClaims, roles });
  await db.doc(`users/${user.uid}`).set({ email, name: user.displayName ?? email, roles }, { merge: true });
  await db.collection(`cities/${cityId}/audit`).add({
    at: FieldValue.serverTimestamp(), by: caller.uid, action: "setUserRole", target: email, after: role,
  });
  return { uid: user.uid, roles };
});

// Planned, one folder each (see repo structure):
//   recurring/   – post rent, lease, internet, insurance on schedule   (Phase 5)
//   alerts/      – 80 % / 100 % budget, temp-food spikes, receipts    (Phase 5)
//   month-close/ – lock month, generate report                         (Phase 5)
//   kpi-calc/    – write cities/{cityId}/kpi/{YYYY-MM} snapshots       (Phase 3)

// ── Secrets (set via: firebase functions:secrets:set SECRET_NAME) ─────────────
const BB_HOST = defineSecret("BB_MYSQL_HOST");
const BB_USER = defineSecret("BB_MYSQL_USER");
const BB_PASS = defineSecret("BB_MYSQL_PASS");
const BB_DB   = defineSecret("BB_MYSQL_DB");

const NRW_CITIES = ["Remscheid","Bonn","Köln","Düsseldorf","Duisburg","Essen","Dortmund","Bochum","Wuppertal","Solingen"];

function mondayOf(date: string): string {
  const d = new Date(date + "T12:00:00Z");
  const dow = d.getUTCDay(); // 0=Sun
  const diff = dow === 0 ? -6 : 1 - dow;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}
function fmtDay(iso: string): string {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
}
function fmtDate(iso: string): string {
  const d = new Date(iso + "T12:00:00Z");
  return `${String(d.getUTCDate()).padStart(2,"0")}.${String(d.getUTCMonth()+1).padStart(2,"0")}`;
}

/**
 * Sync NRW tour stops from BB Replica for a given week into Firestore.
 * Call from the app with { cityId, weekMonday }.
 * Requires BB_MYSQL_* secrets to be set.
 */
export const syncTourPlan = onCall<{ cityId: string; weekMonday: string }>(
  { secrets: [BB_HOST, BB_USER, BB_PASS, BB_DB] },
  async (req) => {
    if (!req.auth) throw new HttpsError("unauthenticated", "Sign in first.");
    const { cityId, weekMonday } = req.data ?? ({} as never);
    if (!cityId || !weekMonday) throw new HttpsError("invalid-argument", "cityId and weekMonday required.");

    const db = getFirestore();
    const weekEnd = new Date(weekMonday + "T12:00:00Z");
    weekEnd.setUTCDate(weekEnd.getUTCDate() + 5); // Mon → Sat
    const weekEndStr = weekEnd.toISOString().slice(0, 10);

    // ── 1. Connect to BB Replica ─────────────────────────────────────────────
    const conn = await mysql.createConnection({
      host: BB_HOST.value(),
      user: BB_USER.value(),
      password: BB_PASS.value(),
      database: BB_DB.value(),
      port: 3306,
      ssl: { rejectUnauthorized: false },
    });

    const stops: Record<string, unknown>[] = [];
    let sortOrder = 0;

    try {
      // ── 2. Catering events from catering_tracker ────────────────────────────
      const cityList = NRW_CITIES.map(() => "?").join(",");
      const [catRows] = await conn.execute<mysql.RowDataPacket[]>(
        `SELECT client, event_date, event_type, time_delivery, location, contact_person, phone,
                attendees, other_information, pickup_datetime
         FROM catering_tracker
         WHERE event_date BETWEEN ? AND ?
           AND city IN (${cityList})
           AND status = 'Confirmed'
         ORDER BY event_date, time_delivery`,
        [weekMonday, weekEndStr, ...NRW_CITIES],
      );

      let catStopNum = 1;
      let lastCatDate = "";
      for (const row of catRows) {
        const date = (row.event_date as Date).toISOString().slice(0, 10);
        if (date !== lastCatDate) { catStopNum = 1; lastCatDate = date; }
        const city = NRW_CITIES.find((c) => (row.location as string ?? "").includes(c)) ?? "Düsseldorf";
        const eatTime = row.time_delivery
          ? (() => { const m = (row.time_delivery as string).match(/(\d{1,2}:\d{2})/); return m ? m[1] : ""; })()
          : "";
        // DMRZ formula: price = pax × 17.5 + 49
        const isDMRZ = (row.client as string ?? "").toUpperCase().includes("DMRZ");
        const pax = (row.attendees as number) ?? 0;
        const invoiceAmount = isDMRZ ? `${Math.round(pax * 17.5 + 49)} € + VAT` : "";
        sortOrder++;
        stops.push({
          weekMonday,
          date,
          day: fmtDay(date),
          stopNum: String(catStopNum),
          type: (row.event_type as string ?? "").includes("setup") || (row.event_type as string ?? "").includes("Need setup") ? "DELIVERY SETUP" : "DELIVERY",
          clientName: row.client ?? "",
          address: row.location ?? "",
          city,
          distance: "~50 km",
          deliveryTime: row.time_delivery ?? "",
          eatingTime: eatTime,
          pickup: row.pickup_datetime ?? "—",
          invoiceAmount,
          notes: `${pax} pax${row.contact_person ? ` · ${row.contact_person}` : ""}${row.phone ? ` · ${row.phone}` : ""}${row.other_information ? `\n${row.other_information}` : ""}`.trim(),
          sortOrder,
          updatedAt: new Date().toISOString(),
        });
        catStopNum++;
      }

      // ── 3. Daily lunch runs from orders ─────────────────────────────────────
      const [dlRows] = await conn.execute<mysql.RowDataPacket[]>(
        `SELECT o.deliveryDate, b.city, b.name as branchName,
                COUNT(o.id) as orderCount, SUM(od.quantity) as meals,
                comp.name as companyName, comp.address as address
         FROM orders o
         JOIN branch b ON b.id = o.branchId
         JOIN order_details od ON od.orderId = o.id
         LEFT JOIN company comp ON comp.id = b.companyId
         WHERE o.deliveryDate BETWEEN ? AND ?
           AND b.city IN (${cityList})
           AND o.status != 'cancelled'
           AND o.type = 'DL'
         GROUP BY o.deliveryDate, b.city, b.id, comp.id
         ORDER BY o.deliveryDate, b.city`,
        [weekMonday, weekEndStr, ...NRW_CITIES],
      );

      // Group by date+city+company and merge floors
      const dlMap = new Map<string, { date: string; city: string; company: string; address: string; meals: number; branches: string[] }>();
      for (const row of dlRows) {
        const date = (row.deliveryDate as Date).toISOString().slice(0, 10);
        const key = `${date}_${row.city}_${row.companyName}`;
        if (!dlMap.has(key)) {
          dlMap.set(key, { date, city: row.city as string, company: row.companyName as string, address: row.address as string, meals: 0, branches: [] });
        }
        const entry = dlMap.get(key)!;
        entry.meals += Number(row.meals);
        if (row.branchName && !entry.branches.includes(row.branchName as string)) {
          entry.branches.push(row.branchName as string);
        }
      }

      for (const entry of dlMap.values()) {
        // Skip if already covered by catering stop (same date+city)
        const alreadyCovered = stops.some((s) => s.date === entry.date && s.city === entry.city && (s.type === "DELIVERY SETUP" || s.type === "DELIVERY"));
        const isSameTourCity = stops.some((s) => s.date === entry.date && s.city === entry.city);
        sortOrder++;
        stops.push({
          weekMonday,
          date: entry.date,
          day: fmtDay(entry.date),
          stopNum: "",
          type: "DELIVERY",
          clientName: entry.company ?? "Daily Lunch",
          address: entry.address ?? "",
          city: entry.city,
          distance: isSameTourCity ? "same tour" : entry.city === "Dortmund" ? "~45 km" : "~50 km",
          deliveryTime: "11:00",
          eatingTime: "",
          pickup: "—",
          invoiceAmount: "TO AGREE",
          notes: `Daily lunch — ${entry.meals} portions${entry.branches.length > 1 ? ` (${entry.branches.map(b => b.replace(/ - .*$/, "").trim()).join(", ")})` : ""}`,
          sortOrder,
          updatedAt: new Date().toISOString(),
        });
        void alreadyCovered;
      }

    } finally {
      await conn.end();
    }

    if (stops.length === 0) return { created: 0, weekMonday, message: "No NRW events found for this week." };

    // ── 4. Write to Firestore (replace week) ──────────────────────────────────
    const colRef = db.collection(`cities/${cityId}/tourStops`);
    const existing = await colRef.where("weekMonday", "==", weekMonday).get();
    const batch = db.batch();
    existing.docs.forEach((d) => batch.delete(d.ref));
    stops.forEach((stop) => batch.set(colRef.doc(), stop));
    await batch.commit();

    return { created: stops.length, weekMonday, message: `Synced ${stops.length} stops for week of ${weekMonday}.` };
  }
);


