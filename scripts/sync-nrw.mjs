/**
 * NRW Production Sync Script
 *
 * Pulls two live sources into Firestore for NRW / Remscheid:
 *   1. BB Production MySQL  → dayEntries/{date}.lunchRevenue / lunchMeals / marketingCost
 *   2. Notion Catering DB   → cateringEvents/{id} for all NRW events this month
 *
 * Run via GitHub Actions (see .github/workflows/sync-nrw.yml).
 * Required env vars:
 *   BB_DB_HOST, BB_DB_USER, BB_DB_PASSWORD, BB_DB_NAME
 *   NOTION_API_KEY
 *   FIREBASE_SERVICE_ACCOUNT  (JSON string of the service account key)
 *   NRW_CITY_ID               (Firestore cityId for NRW, e.g. "remscheid")
 *   SYNC_DATE                 (optional YYYY-MM-DD, defaults to today)
 */

import { createConnection } from "mysql2/promise";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

// ── Config ────────────────────────────────────────────────────────────────────
const NRW_KITCHEN_ID  = "7db45333-aa9e-11f1-bb08-02be5bcdbea3";
const MARKETING_BRANCHES = ["Bella & Bona NRW", "Marketing NRW"];
const NOTION_DB_ID    = "296a770a-e71a-8017-bdf1-000b0f61c85b";
const NRW_CITIES      = new Set(["Cologne","Dortmund","Duisburg","Düsseldorf","Essen","Bonn","Münster"]);
const CATERING_ACTIVE = new Set(["Confirmed","Delivered","Invoiced","ALL DONE"]);

// ── Init ──────────────────────────────────────────────────────────────────────
const SA = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
initializeApp({ credential: cert(SA) });
const db = getFirestore();

const cityId  = process.env.NRW_CITY_ID;
const date    = process.env.SYNC_DATE ?? new Date().toISOString().slice(0, 10);
const [y, mo] = date.slice(0, 7).split("-").map(Number);
const lastDay = new Date(y, mo, 0).getDate();
const monthStart = `${date.slice(0, 7)}-01`;
const monthEnd   = `${date.slice(0, 7)}-${String(lastDay).padStart(2, "0")}`;

if (!cityId) { console.error("NRW_CITY_ID not set"); process.exit(1); }
console.log(`Syncing NRW data for city=${cityId} date=${date} month=${date.slice(0,7)}`);

// ── 1. BB Production MySQL → Lunch + Marketing ───────────────────────────────
console.log("\n[1/2] Querying BB Production MySQL...");
const conn = await createConnection({
  host:    process.env.BB_DB_HOST,
  user:    process.env.BB_DB_USER,
  password: process.env.BB_DB_PASSWORD,
  database: process.env.BB_DB_NAME,
  ssl: { rejectUnauthorized: false },
  connectTimeout: 15000,
});

try {
  const mbPlaceholders = MARKETING_BRANCHES.map(() => "?").join(",");
  const [rows] = await conn.execute(
    `SELECT
       SUM(CASE WHEN b.name NOT IN (${mbPlaceholders}) AND b.name NOT LIKE 'Catering%'
                THEN od.dishPrice * od.quantity ELSE 0 END) AS lunchRevenue,
       SUM(CASE WHEN b.name NOT IN (${mbPlaceholders}) AND b.name NOT LIKE 'Catering%'
                THEN od.quantity ELSE 0 END)                 AS lunchMeals,
       SUM(CASE WHEN b.name IN (${mbPlaceholders})
                THEN od.dishPrice * od.quantity ELSE 0 END)  AS marketingCost
     FROM orders o
     JOIN branch b ON o.branchId = b.id
     JOIN order_details od ON od.orderId = o.id
     WHERE b.kitchenId = ? AND o.deliveryDate = ? AND o.status != 'cancelled'`,
    [...MARKETING_BRANCHES, ...MARKETING_BRANCHES, ...MARKETING_BRANCHES, NRW_KITCHEN_ID, date],
  );

  const row = rows[0] ?? {};
  const lunchRevenue  = Math.round((Number(row.lunchRevenue)  || 0) * 100) / 100;
  const lunchMeals    = Number(row.lunchMeals) || 0;
  const marketingCost = Math.round((Number(row.marketingCost) || 0) * 100) / 100;

  await db.doc(`cities/${cityId}/dayEntries/${date}`).set(
    { id: date, lunchRevenue, lunchMeals, marketingCost, updatedAt: new Date().toISOString() },
    { merge: true },
  );
  console.log(`  ✓ Lunch: ${lunchMeals} meals / €${lunchRevenue} revenue / €${marketingCost} marketing`);
} finally {
  await conn.end().catch(() => {});
}

// ── 2. Notion → NRW Catering Events (full month) ─────────────────────────────
console.log("\n[2/2] Querying Notion Catering Tracking...");
let synced = 0, skipped = 0, hasMore = true, startCursor;

while (hasMore) {
  const body = {
    filter: { and: [
      { property: "Event Date", date: { on_or_after: monthStart } },
      { property: "Event Date", date: { on_or_before: monthEnd  } },
    ]},
    page_size: 100,
    ...(startCursor ? { start_cursor: startCursor } : {}),
  };

  const resp = await fetch(`https://api.notion.com/v1/databases/${NOTION_DB_ID}/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.NOTION_API_KEY}`,
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    const err = await resp.text();
    console.error("Notion error:", err.slice(0, 300));
    process.exit(1);
  }

  const data = await resp.json();
  hasMore = data.has_more ?? false;
  startCursor = data.next_cursor ?? undefined;

  const batch = db.batch();
  let batchCount = 0;

  for (const page of data.results ?? []) {
    const props = page.properties ?? {};
    const city   = props["City"]?.select?.name ?? "";
    const status = props["Status"]?.status?.name ?? "";
    const evDate = props["Event Date"]?.date?.start ?? "";

    if (!NRW_CITIES.has(city) || !CATERING_ACTIVE.has(status) || !evDate) {
      skipped++; continue;
    }

    const client     = props["Client"]?.title?.[0]?.plain_text ?? "Unknown";
    const netRevenue = props["Total Price (Net)"]?.number ?? 0;
    const guests     = props["Attendees"]?.number ?? 0;
    const eventType  = (props["Event Type"]?.multi_select ?? []).map((s) => s.name).join(", ");
    const location   = props["Location"]?.rich_text?.[0]?.plain_text ?? "";
    const notionId   = page.id.replace(/-/g, "");
    const docId      = `notion_${notionId}`;

    batch.set(
      db.doc(`cities/${cityId}/cateringEvents/${docId}`),
      {
        id: docId, date: evDate, client,
        cateringType: eventType || "Boxes/Bowls (No setup)",
        guests, netRevenue: Math.round((netRevenue || 0) * 100) / 100,
        foodCost: 0, packaging: 0, deliveryCost: 0, serviceStaff: 0,
        note: location, source: "notion", notionId: page.id,
        syncedAt: new Date().toISOString(), createdAt: page.created_time,
        enteredBy: "sync", enteredByName: "GitHub Actions Sync",
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
    batchCount++;
    synced++;

    if (batchCount >= 400) { await batch.commit(); batchCount = 0; }
  }

  if (batchCount > 0) await batch.commit();
}

console.log(`  ✓ Catering: ${synced} NRW events synced, ${skipped} non-NRW skipped`);
console.log("\nSync complete ✓");
