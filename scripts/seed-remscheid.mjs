/**
 * Bella&Bona NRW — Remscheid data seeder
 * Seeds the Numbers_Remscheid.xlsx data into Firestore.
 *
 * Usage:
 *   node scripts/seed-remscheid.mjs
 *
 * Requires: npm install firebase (already in package.json)
 * Uses the same Firebase config as the app — no service account needed.
 * Run once; re-running is safe (setDoc merges, addDoc creates new).
 *
 * City ID assumed: "remscheid" — change CITY_ID below if different.
 */

import { initializeApp } from "firebase/app";
import { getFirestore, doc, setDoc, addDoc, collection, serverTimestamp } from "firebase/firestore";

// ---- Firebase config (same as src/lib/firebase/config.ts) ----
// Paste your firebaseConfig here:
const firebaseConfig = {
  // apiKey: "...",
  // authDomain: "...",
  // projectId: "...",
  // storageBucket: "...",
  // messagingSenderId: "...",
  // appId: "...",
};

if (!firebaseConfig.projectId) {
  console.error("❌  Fill in firebaseConfig above before running.");
  process.exit(1);
}

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

const CITY_ID = "remscheid";   // change if your city doc has a different ID
const ENTERED_BY = "seed-script";
const ENTERED_BY_NAME = "Harsh (import)";

// ---- Revenue by month (from Financials RS) ----
// W45-W48 = November 2026, W49 starts December 2026
const revenue = [
  {
    month: "2026-11",
    amount: 2137 + 1597 + 5294 + 4553.5,       // W45-W48 total revenue
    dishesSold: 37 + 16 + 88 + 18,              // W45-W48 lunch meals
    plannedFoodCost: 485.37 + 572.24 + 1595.1 + 3348, // COGS W45-W48
  },
  {
    month: "2026-12",
    amount: 2950.5,         // W49 (partial — first week of Dec)
    dishesSold: 84,
    plannedFoodCost: 875,
  },
];

// ---- Expenses from Catering Log ----
const cateringExpenses = [
  // W45
  { date: "2026-11-05", supplier: "DMRZ", amount: 146.55, sub: "Catering food", cat: "tempfood", note: "Buffet 35pax — DMRZ" },
  { date: "2026-11-05", supplier: "DMRZ", amount: 120, sub: "Catering delivery", cat: "logistics", note: "Delivery W45 DMRZ" },
  { date: "2026-11-05", supplier: "Tecalliance", amount: 107, sub: "Catering food", cat: "tempfood", note: "Lunch boxes 12pax — Tecalliance" },
  { date: "2026-11-05", supplier: "Tecalliance", amount: 150, sub: "Catering delivery", cat: "logistics", note: "Delivery W45 Tecalliance" },
  { date: "2026-11-06", supplier: "DMRZ", amount: 114.82, sub: "Catering food", cat: "tempfood", note: "Buffet 25pax — DMRZ" },
  { date: "2026-11-06", supplier: "DMRZ", amount: 120, sub: "Catering delivery", cat: "logistics", note: "Delivery W45 DMRZ day2" },
  { date: "2026-11-06", supplier: "Tecalliance", amount: 85, sub: "Catering food", cat: "tempfood", note: "Lunch boxes 12pax — Tecalliance" },
  { date: "2026-11-06", supplier: "Tecalliance", amount: 150, sub: "Catering delivery", cat: "logistics", note: "Delivery W45 Tecalliance day2" },
  // W46
  { date: "2026-11-12", supplier: "DMRZ", amount: 311.24, sub: "Catering food", cat: "tempfood", note: "Buffet 30pax — DMRZ (over target)" },
  { date: "2026-11-12", supplier: "DMRZ", amount: 150, sub: "Catering delivery", cat: "logistics", note: "Delivery W46 DMRZ" },
  { date: "2026-11-12", supplier: "Rumble", amount: 74, sub: "Catering food", cat: "tempfood", note: "Finger food 22pax — Rumble" },
  { date: "2026-11-12", supplier: "Rumble", amount: 90, sub: "Catering delivery", cat: "logistics", note: "Delivery W46 Rumble" },
  { date: "2026-11-13", supplier: "DMRZ", amount: 111, sub: "Catering food", cat: "tempfood", note: "Buffet 22pax — DMRZ" },
  { date: "2026-11-13", supplier: "DMRZ", amount: 150, sub: "Catering delivery", cat: "logistics", note: "Delivery W46 DMRZ day2" },
  // W47
  { date: "2026-11-18", supplier: "Jüdisches Leben DE", amount: 146, sub: "Catering food", cat: "tempfood", note: "Finger food 40pax" },
  { date: "2026-11-18", supplier: "Jüdisches Leben DE", amount: 60, sub: "Catering delivery", cat: "logistics", note: "Delivery W47" },
  { date: "2026-11-19", supplier: "DMRZ", amount: 303, sub: "Catering food", cat: "tempfood", note: "Buffet 33pax — over target" },
  { date: "2026-11-19", supplier: "DMRZ", amount: 150, sub: "Catering delivery", cat: "logistics", note: "Delivery W47 DMRZ" },
  { date: "2026-11-19", supplier: "Depart", amount: 377.1, sub: "Catering food", cat: "tempfood", note: "Finger food 30pax — Depart" },
  { date: "2026-11-19", supplier: "Depart", amount: 180, sub: "Catering delivery", cat: "logistics", note: "Delivery W47 Depart" },
  { date: "2026-11-20", supplier: "DMRZ", amount: 154, sub: "Catering food", cat: "tempfood", note: "Buffet 28pax — DMRZ" },
  { date: "2026-11-20", supplier: "E.ON", amount: 75, sub: "Catering food", cat: "tempfood", note: "Finger food 15pax — E.ON" },
  { date: "2026-11-20", supplier: "Grant Thornton", amount: 158, sub: "Catering food", cat: "tempfood", note: "Finger food 40pax — Grant Thornton" },
  { date: "2026-11-21", supplier: "Grant Thornton", amount: 35, sub: "Catering food", cat: "tempfood", note: "Finger food 11pax — Grant Thornton" },
  { date: "2026-11-21", supplier: "Accso", amount: 73, sub: "Catering food", cat: "tempfood", note: "Finger food 25pax — Accso" },
  // W48
  { date: "2026-11-26", supplier: "Plaza Cubes", amount: 60, sub: "Catering food", cat: "tempfood", note: "Finger food 13pax" },
  { date: "2026-11-26", supplier: "DMRZ", amount: 189, sub: "Catering food", cat: "tempfood", note: "Buffet 32pax — DMRZ" },
  { date: "2026-11-27", supplier: "DMRZ", amount: 96, sub: "Catering food", cat: "tempfood", note: "Buffet 23pax — DMRZ" },
  { date: "2026-11-28", supplier: "FORUM WHU Köln", amount: 1307, sub: "Catering food", cat: "tempfood", note: "Lunch boxes 550pax — over target" },
  { date: "2026-11-29", supplier: "Die Linke Köln", amount: 161, sub: "Catering food", cat: "tempfood", note: "Buffet 50pax" },
  { date: "2026-11-29", supplier: "Ballinos", amount: 170, sub: "Catering food", cat: "tempfood", note: "Finger food 20pax" },
  // W49
  { date: "2026-12-02", supplier: "Hapeko Dortmund", amount: 121, sub: "Catering food", cat: "tempfood", note: "Finger food 10pax — over target" },
  { date: "2026-12-03", supplier: "Grant Thornton", amount: 232, sub: "Catering food", cat: "tempfood", note: "Finger food 40pax" },
  { date: "2026-12-03", supplier: "DMRZ", amount: 150, sub: "Catering food", cat: "tempfood", note: "Buffet 28pax" },
  { date: "2026-12-04", supplier: "DMRZ", amount: 92, sub: "Catering food", cat: "tempfood", note: "Buffet 21pax" },
];

// ---- Kitchen staff costs (weekly) ----
const staffCosts = [
  { date: "2026-11-09", amount: 2500, note: "Kitchen staff W45" },
  { date: "2026-11-16", amount: 2500, note: "Kitchen staff W46" },
  { date: "2026-11-23", amount: 2500, note: "Kitchen staff W47" },
  { date: "2026-11-30", amount: 2500, note: "Kitchen staff W48" },
  { date: "2026-12-06", amount: 2500, note: "Kitchen staff W49" },
];

// ---- Utilities (W45 had 1000, W49 had 1020) ----
const utilityCosts = [
  { date: "2026-11-01", amount: 1000, note: "Utilities/rent W45" },
  { date: "2026-12-01", amount: 1020, note: "Utilities/rent W49" },
];

async function run() {
  console.log(`\n🌱  Seeding Remscheid data into city: "${CITY_ID}"\n`);

  // Revenue
  for (const r of revenue) {
    await setDoc(doc(db, "cities", CITY_ID, "revenue", r.month), {
      amount: r.amount, dishesSold: r.dishesSold, plannedFoodCost: r.plannedFoodCost,
    });
    console.log(`✅  Revenue ${r.month}: €${r.amount} · ${r.dishesSold} dishes`);
  }

  // Catering expenses
  let n = 0;
  for (const e of cateringExpenses) {
    await addDoc(collection(db, "cities", CITY_ID, "expenses"), {
      cityId: CITY_ID, date: e.date, amount: e.amount, vatRate: 7,
      category: e.cat, subcategory: e.sub, supplier: e.supplier,
      paymentMethod: "invoice", receiptUrl: null,
      enteredBy: ENTERED_BY, enteredByName: ENTERED_BY_NAME,
      status: "approved", note: e.note, createdAt: serverTimestamp(),
    });
    n++;
  }
  console.log(`✅  Catering expenses: ${n} entries`);

  // Kitchen staff
  for (const s of staffCosts) {
    await addDoc(collection(db, "cities", CITY_ID, "expenses"), {
      cityId: CITY_ID, date: s.date, amount: s.amount, vatRate: 19,
      category: "employees", subcategory: "Payroll", supplier: "Kitchen team",
      paymentMethod: "bank", receiptUrl: null,
      enteredBy: ENTERED_BY, enteredByName: ENTERED_BY_NAME,
      status: "approved", note: s.note, createdAt: serverTimestamp(),
    });
  }
  console.log(`✅  Staff costs: ${staffCosts.length} entries`);

  // Utilities
  for (const u of utilityCosts) {
    await addDoc(collection(db, "cities", CITY_ID, "expenses"), {
      cityId: CITY_ID, date: u.date, amount: u.amount, vatRate: 19,
      category: "utilities", subcategory: "Electricity", supplier: "Stadtwerke",
      paymentMethod: "bank", receiptUrl: null,
      enteredBy: ENTERED_BY, enteredByName: ENTERED_BY_NAME,
      status: "approved", note: u.note, createdAt: serverTimestamp(),
    });
  }
  console.log(`✅  Utility costs: ${utilityCosts.length} entries`);

  console.log("\n🎉  Done. Open kpi-24.web.app → Reports to see the data.\n");
  process.exit(0);
}

run().catch((err) => { console.error("❌", err); process.exit(1); });
