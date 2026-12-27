import type { Budget, CateringEvent, City, CityConfig, Driver, Employee, Expense, MeterReading, Revenue, SyncState, Task, UtilityItem, DayEntry } from "@/types";
import { DEFAULT_CONFIG, type DataSource } from "./types";

// In-memory sample data for the preview. Nothing is persisted; reload resets it.

const now = new Date();
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (offset: number) => {
  const d = new Date(now);
  d.setDate(d.getDate() + offset);
  return ymd(d);
};
const ago = (hours: number) => new Date(now.getTime() - hours * 3600_000).toISOString();

const cities: City[] = [
  { id: "essen", name: "Essen", active: true },
  { id: "dortmund", name: "Dortmund", active: false },
];

let tasks: Task[] = [
  { id: "t1", title: "Confirm Tuesday supplier delivery window", source: "email", sender: "Supplier – Frischedienst", dueDate: day(0), priority: "high", link: "#", status: "open", snoozedUntil: null, createdAt: ago(2) },
  { id: "t2", title: "Approve Van 2 repair quote (brakes)", source: "teams", sender: "Driver – Van 2", dueDate: day(1), priority: "high", link: "#", status: "open", snoozedUntil: null, createdAt: ago(5) },
  { id: "t3", title: "Send September utility meter readings", source: "email", sender: "Facility management", dueDate: day(2), priority: "normal", link: "#", status: "open", snoozedUntil: null, createdAt: ago(20) },
  { id: "t4", title: "Review weekend Minijob shift plan", source: "teams", sender: "Kitchen Lead", dueDate: day(3), priority: "normal", link: "#", status: "open", snoozedUntil: null, createdAt: ago(26) },
  { id: "t5", title: "TÜV appointment for Van 1 – pick a slot", source: "email", sender: "Fleet partner", dueDate: day(9), priority: "low", link: "#", status: "open", snoozedUntil: null, createdAt: ago(48) },
  { id: "t6", title: "Upload missing METRO receipt (12 Sep)", source: "manual", sender: "System", dueDate: day(-2), priority: "high", link: null, status: "open", snoozedUntil: null, createdAt: ago(72) },
  { id: "t7", title: "Reply to insurance renewal offer", source: "email", sender: "Insurance broker", dueDate: day(5), priority: "normal", link: "#", status: "done", snoozedUntil: null, createdAt: ago(96) },
];

let sync: SyncState = { lastSyncedAt: ago(0.3) };
let config: CityConfig = { ...DEFAULT_CONFIG };
let drivers: Driver[] = [];

// ---- Seeded sample expenses for the last 6 months -------------------------------------------
let seed = 42;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const between = (a: number, b: number) => Math.round((a + rnd() * (b - a)) * 100) / 100;

const expenses: Expense[] = [];
const budgets: Record<string, Budget> = {};
const revenue: Record<string, Revenue> = {};
const meterReadings: Record<string, MeterReading> = {};

const dayEntries: Record<string, DayEntry> = {
  "2026-11-04": { id:"2026-11-04",lunchRevenue:180,cateringRevenue:661.5,otherRevenue:0,lunchFoodCost:22,cateringFoodCost:146.55, marketingFoodCost: 0,waste:0,totalDelivery:180,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:200,lunchMeals:24,marketingCost:0,updatedAt:ago(700) },
  "2026-11-05": { id:"2026-11-05",lunchRevenue:88,cateringRevenue:721,otherRevenue:0,lunchFoodCost:10,cateringFoodCost:192, marketingFoodCost: 0,waste:0,totalDelivery:270,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:200,lunchMeals:13,marketingCost:0,updatedAt:ago(680) },
  "2026-11-11": { id:"2026-11-11",lunchRevenue:65,cateringRevenue:574,otherRevenue:0,lunchFoodCost:48,cateringFoodCost:311, marketingFoodCost: 0,waste:0,totalDelivery:150,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:0,lunchMeals:10,marketingCost:0,updatedAt:ago(640) },
  "2026-11-12": { id:"2026-11-12",lunchRevenue:40,cateringRevenue:918,otherRevenue:0,lunchFoodCost:28,cateringFoodCost:185, marketingFoodCost: 0,waste:0,totalDelivery:240,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:0,lunchMeals:6,marketingCost:0,updatedAt:ago(620) },
  "2026-11-18": { id:"2026-11-18",lunchRevenue:310,cateringRevenue:661.5,otherRevenue:0,lunchFoodCost:95,cateringFoodCost:146, marketingFoodCost: 0,waste:0,totalDelivery:160,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:0,lunchMeals:42,marketingCost:0,updatedAt:ago(590) },
  "2026-11-19": { id:"2026-11-19",lunchRevenue:220,cateringRevenue:2188,otherRevenue:0,lunchFoodCost:85,cateringFoodCost:834, marketingFoodCost: 0,waste:0,totalDelivery:430,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:0,lunchMeals:30,marketingCost:0,updatedAt:ago(570) },
  "2026-11-20": { id:"2026-11-20",lunchRevenue:145,cateringRevenue:1625,otherRevenue:0,lunchFoodCost:50,cateringFoodCost:340, marketingFoodCost: 0,waste:0,totalDelivery:320,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:0,lunchMeals:16,marketingCost:0,updatedAt:ago(550) },
  "2026-11-25": { id:"2026-11-25",lunchRevenue:95,cateringRevenue:857,otherRevenue:0,lunchFoodCost:410,cateringFoodCost:285, marketingFoodCost: 0,waste:0,totalDelivery:180,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:0,lunchMeals:8,marketingCost:0,updatedAt:ago(520) },
  "2026-11-26": { id:"2026-11-26",lunchRevenue:84,cateringRevenue:2650,otherRevenue:0,lunchFoodCost:955,cateringFoodCost:1698, marketingFoodCost: 0,waste:0,totalDelivery:60,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:0,lunchMeals:10,marketingCost:0,updatedAt:ago(500) },
  "2026-12-02": { id:"2026-12-02",lunchRevenue:290,cateringRevenue:1037,otherRevenue:0,lunchFoodCost:90,cateringFoodCost:213, marketingFoodCost: 0,waste:0,totalDelivery:280,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:204,lunchMeals:38,marketingCost:0,updatedAt:ago(100) },
  "2026-12-03": { id:"2026-12-03",lunchRevenue:340,cateringRevenue:955,otherRevenue:0,lunchFoodCost:110,cateringFoodCost:242, marketingFoodCost: 0,waste:0,totalDelivery:155,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:204,lunchMeals:46,marketingCost:0,updatedAt:ago(50) },
  "2026-12-04": { id:"2026-12-04",lunchRevenue:274,cateringRevenue:54,otherRevenue:0,lunchFoodCost:80,cateringFoodCost:92, marketingFoodCost: 0,waste:0,totalDelivery:145,logisticsCost:0, marketingLogisticsCost: 0,kitchenStaffCost:500,utilitiesRent:204,lunchMeals:36,marketingCost:0,updatedAt:ago(2) },
};

let cateringEvents: CateringEvent[] = [
  { id: "c1", date: "2026-11-05", client: "DMRZ", cateringType: "Buffet", guests: 35, netRevenue: 661.5, foodCost: 146.55, packaging: 0, deliveryCost: 120, serviceStaff: 0, note: "", createdAt: ago(700), enteredBy: "demo", enteredByName: "Harsh" },
  { id: "c2", date: "2026-11-12", client: "Rumble", cateringType: "Finger food", guests: 22, netRevenue: 484, foodCost: 74, packaging: 0, deliveryCost: 90, serviceStaff: 0, note: "", createdAt: ago(650), enteredBy: "demo", enteredByName: "Harsh" },
  { id: "c3", date: "2026-11-19", client: "Grant Thornton", cateringType: "Finger food", guests: 40, netRevenue: 823, foodCost: 158, packaging: 0, deliveryCost: 100, serviceStaff: 0, note: "", createdAt: ago(600), enteredBy: "demo", enteredByName: "Harsh" },
  { id: "c4", date: "2026-11-28", client: "FORUM WHU Köln", cateringType: "Lunch boxes", guests: 550, netRevenue: 1650, foodCost: 1307, packaging: 0, deliveryCost: 0, serviceStaff: 0, note: "Over target", createdAt: ago(550), enteredBy: "demo", enteredByName: "Harsh" },
];

let employees: Employee[] = [
  { id: "emp1", name: "Ahmad Karimi", contractType: "fulltime", employeeRole: "kitchen" as const, monthlySalary: 2800, workingHours: { mon: 8, tue: 8, wed: 8, thu: 8, fri: 8, sat: 0, sun: 0 }, birthdate: "1990-05-14", startDate: "2026-01-01", active: true, createdAt: ago(720) },
  { id: "emp2", name: "Sara Müller", contractType: "parttime", employeeRole: "kitchen" as const, monthlySalary: 1400, workingHours: { mon: 4, tue: 4, wed: 4, thu: 4, fri: 4, sat: 0, sun: 0 }, birthdate: "1995-08-22", startDate: "2026-03-01", active: true, createdAt: ago(500) },
  { id: "emp3", name: "Tomasz Kowalski", contractType: "minijob", employeeRole: "logistics" as const, monthlySalary: 538, workingHours: { mon: 0, tue: 0, wed: 0, thu: 0, fri: 0, sat: 6, sun: 6 }, birthdate: "1988-11-03", startDate: "2026-06-01", active: true, createdAt: ago(200) },
];

let utilityItems: UtilityItem[] = [
  { id: "ui1", name: "Electricity – Stadtwerke Remscheid", monthlyCharge: 420, category: "electricity", createdAt: ago(720) },
  { id: "ui2", name: "Water – Stadtwerke", monthlyCharge: 85, category: "water", createdAt: ago(720) },
  { id: "ui3", name: "Internet – Telekom", monthlyCharge: 59.99, category: "internet", createdAt: ago(500) },
  { id: "ui4", name: "Kitchen rent", monthlyCharge: 2200, category: "rent", createdAt: ago(720) },
  { id: "ui5", name: "Vehicle leasing", monthlyCharge: 390, category: "leasing", createdAt: ago(720) },
];
let idc = 0;

function add(date: string, amount: number, category: Expense["category"], subcategory: string, supplier: string, pm: Expense["paymentMethod"], opts: Partial<Expense> = {}) {
  expenses.push({
    id: `e${++idc}`, cityId: "essen", date, amount, vatRate: opts.vatRate ?? 19, category, subcategory, supplier,
    paymentMethod: pm, receiptUrl: rnd() < 0.12 ? null : "#receipt", enteredBy: opts.enteredBy ?? "demo-harsh",
    enteredByName: opts.enteredByName ?? "Harsh", status: opts.status ?? "approved", note: opts.note ?? "",
    vehicleId: opts.vehicleId ?? null, createdAt: `${date}T10:00:00.000Z`,
  });
}

for (let back = 5; back >= 0; back--) {
  const first = new Date(now.getFullYear(), now.getMonth() - back, 1);
  const month = `${first.getFullYear()}-${pad(first.getMonth() + 1)}`;
  const lastDay = back === 0 ? now.getDate() : new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const d = (n: number) => `${month}-${pad(Math.min(n, lastDay))}`;
  const progress = lastDay / new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const age = 5 - back; // 0 = oldest

  add(d(1), 5500, "fixed", "Rent", "Vermieter GmbH", "bank", { vatRate: 0 });
  add(d(1), 890, "fixed", "Insurance", "Allianz", "bank", { vatRate: 0 });
  add(d(3), 59.9, "utilities", "Internet", "Telekom", "bank");
  add(d(2), 649, "logistics", "Vehicle lease", "Sixt Leasing", "bank", { vehicleId: "van1" });
  add(d(2), 649, "logistics", "Vehicle lease", "Sixt Leasing", "bank", { vehicleId: "van2" });
  if (lastDay >= 28 || back > 0) {
    add(d(28), between(14800, 15600), "employees", "Payroll", "Lohnabrechnung", "bank", { vatRate: 0 });
    add(d(28), between(1900, 2300), "employees", "Minijob", "Minijob-Zentrale", "bank", { vatRate: 0 });
    add(d(28), between(1600, 2000), "utilities", "Electricity", "Stadtwerke Essen", "bank");
    add(d(28), between(300, 450), "utilities", "Gas", "Stadtwerke Essen", "bank");
    add(d(28), between(120, 170), "utilities", "Water", "Stadtwerke Essen", "bank");
  }
  if (age % 2 === 0) add(d(15), between(700, 1300), "employees", "Agency staff", "Randstad", "invoice");
  for (let i = 0; i < Math.round(12 * progress); i++) {
    const van = i % 2 ? "van2" : "van1";
    add(d(2 + i * 2), between(55, 92), "fuel", "Diesel", i % 3 ? "Shell" : "Aral", "card", {
      vehicleId: van, enteredBy: "demo-driver", enteredByName: "Driver (Van 2)",
    });
  }
  for (let i = 0; i < Math.round(6 * progress); i++) add(d(3 + i * 4), between(8, 35), "logistics", i % 2 ? "Parking" : "Tolls", "Parkhaus / Maut", "card", { enteredBy: "demo-driver", enteredByName: "Driver (Van 2)" });
  add(d(9), between(1500, 2100), "nonfood", "Packaging", "Pacovis", "invoice");
  add(d(12), between(450, 700), "nonfood", "Cleaning", "METRO Essen", "card");
  add(d(18), between(300, 600), "nonfood", "Consumables", "Amazon Business", "card");
  if (age % 3 === 1) add(d(20), between(250, 650), "nonfood", "Smallwares", "METRO Essen", "card");
  // Temporary food: fewer spot buys each month (discipline KPI trending down)
  const spot = Math.max(3, 10 - age);
  for (let i = 0; i < Math.round(spot * progress); i++) add(d(1 + i * 3), between(160, 420), "tempfood", i % 3 ? "Spot buy" : "Shortage", "METRO Essen", "card", { vatRate: 7 });
  if (age === 2) add(d(14), 780, "logistics", "Repairs", "ATU Essen", "card", { vehicleId: "van1" });

  budgets[month] = { employees: 20000, fixed: 6500, utilities: 2600, logistics: 2300, fuel: 1100, nonfood: 3400, tempfood: 1800 };
  const dishes = Math.round((6800 + age * 120) * progress);
  revenue[month] = { amount: Math.round(dishes * 8.9), dishesSold: dishes, plannedFoodCost: Math.round(dishes * 2.35) };
}
// A couple of staff entries waiting for approval this month
add(day(-1), 238.5, "logistics", "Repairs", "Reifen Müller", "cash", { enteredBy: "demo-driver", enteredByName: "Driver (Van 2)", status: "pending", vehicleId: "van2", note: "Tyre puncture" });

// ---- Pub/sub --------------------------------------------------------------------------------
type Listener = () => void;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());
const sub = (push: () => void) => {
  listeners.add(push);
  push();
  return () => void listeners.delete(push);
};

export const demoSource: DataSource = {
  kind: "demo",

  async listCities(ids) {
    return cities.filter((c) => ids.includes(c.id));
  },

  subscribeTasks: (cityId, cb) => sub(() => cb(cityId === "essen" ? [...tasks] : [])),
  async addTask(_c, t) {
    tasks = [{ ...t, id: crypto.randomUUID(), createdAt: new Date().toISOString() }, ...tasks];
    emit();
  },
  async updateTask(_c, id, patch) {
    tasks = tasks.map((t) => (t.id === id ? { ...t, ...patch } : t));
    emit();
  },
  subscribeSync: (cb) => sub(() => cb(sync)),

  subscribeExpenses: (cityId, q, cb) =>
    sub(() =>
      cb(
        expenses
          .filter((e) => e.cityId === cityId && e.date >= q.from && e.date <= q.to && (!q.onlyUid || e.enteredBy === q.onlyUid))
          .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
      ),
    ),
  async addExpense(_c, e) {
    const id = `e${++idc}`;
    expenses.push({ ...e, id, createdAt: new Date().toISOString() });
    emit();
    return id;
  },
  async updateExpense(_c, id, patch) {
    const i = expenses.findIndex((e) => e.id === id);
    if (i >= 0) expenses[i] = { ...expenses[i], ...patch, id };
    emit();
  },
  async deleteExpense(_c, id) {
    const i = expenses.findIndex((e) => e.id === id);
    if (i >= 0) expenses.splice(i, 1);
    emit();
  },
  async uploadReceipt(_c, _u, file) {
    await new Promise((r) => setTimeout(r, 250));
    return URL.createObjectURL(file);
  },

  subscribeBudgets: (cityId, months, cb) =>
    sub(() => cb(cityId === "essen" ? Object.fromEntries(months.filter((m) => budgets[m]).map((m) => [m, { ...budgets[m] }])) : {})),
  async setBudget(_c, m, b) {
    budgets[m] = { ...b };
    emit();
  },
  subscribeRevenue: (cityId, months, cb) =>
    sub(() => cb(cityId === "essen" ? Object.fromEntries(months.filter((m) => revenue[m]).map((m) => [m, { ...revenue[m] }])) : {})),
  async setRevenue(_c, m, r) {
    revenue[m] = { ...r };
    emit();
  },

  subscribeMeterReadings: (cityId, months, cb) =>
    sub(() => cb(cityId === "essen" ? Object.fromEntries(months.filter((m) => meterReadings[m]).map((m) => [m, { ...meterReadings[m] }])) : {})),
  async setMeterReading(_c, m, r) {
    meterReadings[m] = { ...r };
    emit();
  },

  subscribeConfig: (_c, cb) => sub(() => cb({ ...config })),
  async setConfig(_c, c) {
    config = { ...config, ...c };
    emit();
  },

  subscribeDayEntries: (_c, dates, cb) => sub(() => {
    const from = dates[0] ?? ""; const to = dates[dates.length - 1] ?? "";
    cb(Object.fromEntries(Object.entries(dayEntries).filter(([d]) => d >= from && d <= to)));
  }),
  async setDayEntry(_c, date, e) {
    dayEntries[date] = { ...e, id: date, updatedAt: new Date().toISOString() };
    emit();
  },

  subscribeCateringEvents: (_c, months, cb) => sub(() => {
    const from = months[0] + "-01", to = months[months.length - 1] + "-31";
    cb(cateringEvents.filter((e) => e.date >= from && e.date <= to).sort((a, b) => b.date.localeCompare(a.date)));
  }),
  async setCateringEvent(_c, e) {
    const id = e.id ?? `c${++idc}`;
    const i = cateringEvents.findIndex((x) => x.id === id);
    const rec: CateringEvent = { ...e, id, createdAt: e.id ? (cateringEvents[i]?.createdAt ?? new Date().toISOString()) : new Date().toISOString() };
    if (i >= 0) cateringEvents[i] = rec; else cateringEvents.push(rec);
    emit(); return id;
  },
  async deleteCateringEvent(_c, id) {
    const i = cateringEvents.findIndex((x) => x.id === id);
    if (i >= 0) cateringEvents.splice(i, 1);
    emit();
  },

  subscribeEmployees: (_c, cb) => sub(() => cb([...employees])),
  async setEmployee(_c, e) {
    const id = e.id ?? `emp${++idc}`;
    const i = employees.findIndex((x) => x.id === id);
    const rec: Employee = { ...e, id, createdAt: e.id ? (employees[i]?.createdAt ?? new Date().toISOString()) : new Date().toISOString() };
    if (i >= 0) employees[i] = rec; else employees.push(rec);
    emit(); return id;
  },
  async deleteEmployee(_c, id) {
    const i = employees.findIndex((x) => x.id === id);
    if (i >= 0) employees.splice(i, 1);
    emit();
  },

  subscribeUtilityItems: (_c, cb) => sub(() => cb([...utilityItems])),
  async setUtilityItem(_c, item) {
    const id = item.id ?? `ui${++idc}`;
    const i = utilityItems.findIndex((x) => x.id === id);
    const rec: UtilityItem = { ...item, id, createdAt: item.id ? (utilityItems[i]?.createdAt ?? new Date().toISOString()) : new Date().toISOString() };
    if (i >= 0) utilityItems[i] = rec; else utilityItems.push(rec);
    emit(); return id;
  },
  async deleteUtilityItem(_c, id) {
    const i = utilityItems.findIndex((x) => x.id === id);
    if (i >= 0) utilityItems.splice(i, 1);
    emit();
  },

  // Tour stops — in-memory demo
  subscribeTourStops(_c, _w, cb) { cb([]); return () => {}; },
  async getTourStops() { return []; },
  async setTourStop(_c, stop) { return stop.id ?? "demo-stop"; },
  async updateTourStop() {},
  async deleteTourStop() {},

  subscribeDrivers: (_c, cb) => sub(() => cb([...drivers])),
  async addDriver(_c, d) { drivers.push({ ...d, id: `d${++idc}` }); emit(); },
  async deleteDriver(_c, id) { drivers = drivers.filter((d) => d.id !== id); emit(); },
};

/** Demo-only helper to simulate a sync run. */
export function demoTouchSync() {
  sync = { lastSyncedAt: new Date().toISOString() };
  emit();
}
