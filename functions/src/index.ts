import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { setGlobalOptions } from "firebase-functions/v2";
import { HttpsError, onCall } from "firebase-functions/v2/https";

initializeApp();
setGlobalOptions({ region: "europe-west3", maxInstances: 5 });

const ROLES = ["manager", "staff", "management"] as const;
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

// ─────────────────────────────────────────────────────────────────────────────
// NRW Production Sync
//
// Syncs two live sources into Firestore for a given city + date:
//   1. BB Production MySQL → dayEntries/{date}.lunchRevenue / lunchMeals / marketingCost
//   2. Notion Catering Tracking → cateringEvents/{id} for all NRW events in that month
//
// Secrets (set via Firebase console → Functions → Secrets):
//   BB_DB_PASSWORD  — the BB Production MySQL password
//   NOTION_API_KEY  — your Notion integration token
//
// Called from the kpi-24 frontend via Firebase callable function.
// ─────────────────────────────────────────────────────────────────────────────

import { defineSecret } from "firebase-functions/params";
import type { RowDataPacket } from "mysql2";

const BB_DB_PASSWORD = defineSecret("BB_DB_PASSWORD");
const NOTION_API_KEY = defineSecret("NOTION_API_KEY");

/** NRW kitchen ID in BB Production DB */
const NRW_KITCHEN_ID = "7db45333-aa9e-11f1-bb08-02be5bcdbea3";

/** Branches whose orders go to Marketing Cost (testing / internal) */
const MARKETING_BRANCHES = ["Bella & Bona NRW", "Marketing NRW"];

/** Notion Catering Tracking database ID */
const NOTION_CATERING_DB = "296a770a-e71a-8017-bdf1-000b0f61c85b";

/** NRW city names as stored in Notion */
const NRW_CITIES = new Set(["Cologne", "Dortmund", "Duisburg", "Düsseldorf", "Essen", "Bonn", "Münster"]);

/** Statuses that count as confirmed/done catering */
const CATERING_ACTIVE = new Set(["Confirmed", "Delivered", "Invoiced", "ALL DONE"]);

interface SyncRequest {
  cityId: string;
  date?: string; // YYYY-MM-DD, defaults to today
}

interface SyncResult {
  date: string;
  lunch: { lunchRevenue: number; lunchMeals: number; marketingCost: number };
  catering: { synced: number; skipped: number };
}

export const syncNrwData = onCall<SyncRequest>(
  { secrets: [BB_DB_PASSWORD, NOTION_API_KEY] },
  async (req): Promise<SyncResult> => {
    if (!req.auth) throw new HttpsError("unauthenticated", "Sign in first.");

    const { cityId, date = new Date().toISOString().slice(0, 10) } = req.data;
    if (!cityId) throw new HttpsError("invalid-argument", "cityId required.");

    const monthStr = date.slice(0, 7);
    const [y, mo] = monthStr.split("-").map(Number);
    const lastDay = new Date(y, mo, 0).getDate();
    const monthStart = `${monthStr}-01`;
    const monthEnd = `${monthStr}-${String(lastDay).padStart(2, "0")}`;
    const db = getFirestore();

    // ── 1. BB Production MySQL → Lunch + Marketing ──────────────────────────
    const mysql = await import("mysql2/promise");
    const conn = await mysql.createConnection({
      host: "bellabona-ecommerce.ccs6xrohrm1e.eu-central-1.rds.amazonaws.com",
      user: "Harsh",
      password: BB_DB_PASSWORD.value(),
      database: "bellabona",
      ssl: { rejectUnauthorized: false },
      connectTimeout: 15000,
    });

    let lunchRevenue = 0, lunchMeals = 0, marketingCost = 0;

    try {
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT
           SUM(CASE WHEN b.name NOT IN (${MARKETING_BRANCHES.map(() => "?").join(",")})
                     AND b.name NOT LIKE 'Catering%'
                THEN od.dishPrice * od.quantity ELSE 0 END) AS lunchRevenue,
           SUM(CASE WHEN b.name NOT IN (${MARKETING_BRANCHES.map(() => "?").join(",")})
                     AND b.name NOT LIKE 'Catering%'
                THEN od.quantity ELSE 0 END)                 AS lunchMeals,
           SUM(CASE WHEN b.name IN (${MARKETING_BRANCHES.map(() => "?").join(",")})
                THEN od.dishPrice * od.quantity ELSE 0 END)  AS marketingCost
         FROM orders o
         JOIN branch b ON o.branchId = b.id
         JOIN order_details od ON od.orderId = o.id
         WHERE b.kitchenId = ?
           AND o.deliveryDate = ?
           AND o.status != 'cancelled'`,
        // params: each set repeated for the three CASE blocks, then kitchenId + date
        [
          ...MARKETING_BRANCHES, ...MARKETING_BRANCHES, ...MARKETING_BRANCHES,
          NRW_KITCHEN_ID, date,
        ],
      );

      const row = rows[0] ?? {};
      lunchRevenue  = Math.round((Number(row.lunchRevenue)  || 0) * 100) / 100;
      lunchMeals    = Number(row.lunchMeals)  || 0;
      marketingCost = Math.round((Number(row.marketingCost) || 0) * 100) / 100;

      await db.doc(`cities/${cityId}/dayEntries/${date}`).set(
        { id: date, lunchRevenue, lunchMeals, marketingCost, updatedAt: new Date().toISOString() },
        { merge: true },
      );
    } finally {
      await conn.end().catch(() => undefined);
    }

    // ── 2. Notion → NRW Catering Events (full month) ────────────────────────
    let syncedCount = 0, skippedCount = 0;

    // Fetch all events in the month; filter NRW cities + active statuses client-side
    let hasMore = true;
    let startCursor: string | undefined;
    const batch = db.batch();
    let batchCount = 0;

    while (hasMore) {
      const body: Record<string, unknown> = {
        filter: {
          and: [
            { property: "Event Date", date: { on_or_after: monthStart } },
            { property: "Event Date", date: { on_or_before: monthEnd } },
          ],
        },
        page_size: 100,
      };
      if (startCursor) body.start_cursor = startCursor;

      const resp = await fetch(`https://api.notion.com/v1/databases/${NOTION_CATERING_DB}/query`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${NOTION_API_KEY.value()}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      if (!resp.ok) {
        const err = await resp.text();
        throw new HttpsError("internal", `Notion error: ${err.slice(0, 200)}`);
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = (await resp.json()) as any;
      hasMore = data.has_more ?? false;
      startCursor = data.next_cursor ?? undefined;

      for (const page of data.results ?? []) {
        const props = page.properties ?? {};
        const city: string = props["City"]?.select?.name ?? "";
        const status: string = props["Status"]?.status?.name ?? "";
        const eventDate: string = props["Event Date"]?.date?.start ?? "";

        // Skip non-NRW or non-active
        if (!NRW_CITIES.has(city) || !CATERING_ACTIVE.has(status) || !eventDate) {
          skippedCount++;
          continue;
        }

        const client: string   = props["Client"]?.title?.[0]?.plain_text ?? "Unknown";
        const netRevenue       = props["Total Price (Net)"]?.number ?? 0;
        const guests: number   = props["Attendees"]?.number ?? 0;
        const eventType: string = (props["Event Type"]?.multi_select ?? []).map((s: { name: string }) => s.name).join(", ");
        const location: string = props["Location"]?.rich_text?.[0]?.plain_text ?? "";
        const notionId: string = page.id.replace(/-/g, "");

        const docId = `notion_${notionId}`;
        batch.set(
          db.doc(`cities/${cityId}/cateringEvents/${docId}`),
          {
            id: docId,
            date: eventDate,
            client,
            cateringType: eventType || "Boxes/Bowls (No setup)",
            guests,
            netRevenue: Math.round((netRevenue || 0) * 100) / 100,
            foodCost: 0,
            packaging: 0,
            deliveryCost: 0,
            serviceStaff: 0,
            note: location,
            source: "notion",
            notionId: page.id,
            syncedAt: new Date().toISOString(),
            createdAt: page.created_time,
            enteredBy: "sync",
            enteredByName: "Production Sync",
          },
          { merge: true },
        );
        batchCount++;
        syncedCount++;

        // Firestore batch limit = 500
        if (batchCount >= 400) {
          await batch.commit();
          batchCount = 0;
        }
      }
    }

    if (batchCount > 0) await batch.commit();

    return {
      date,
      lunch: { lunchRevenue, lunchMeals, marketingCost },
      catering: { synced: syncedCount, skipped: skippedCount },
    };
  },
);
