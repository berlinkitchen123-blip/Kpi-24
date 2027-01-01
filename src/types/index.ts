// Shared domain types. Every city-scoped record lives under cities/{cityId}/...

export type Role = "manager" | "staff" | "management" | "catering";

/** Roles are set per city: { essen: "manager", dortmund: "management" } */
export type CityRoles = Record<string, Role>;

export interface AppUser {
  uid: string;
  name: string;
  email: string;
  roles: CityRoles;
}

export interface City {
  id: string;
  name: string;
  active: boolean;
}

export const EXPENSE_CATEGORIES = [
  { id: "nonfood", label: "Non-food", subs: ["Packaging", "Cleaning", "Consumables", "Smallwares", "Uniforms", "Equipment", "Office"] },
  { id: "tempfood", label: "Temporary food", subs: ["Spot buy", "Emergency", "Shortage"] },
  { id: "logistics", label: "Logistics", subs: ["Vehicle lease", "Vehicle rental", "3rd-party delivery", "Tolls", "Parking", "Repairs"] },
  { id: "fuel", label: "Fuel", subs: ["Diesel", "Petrol", "EV charging"] },
  { id: "employees", label: "Employees", subs: ["Payroll", "Minijob", "Agency staff", "Overtime", "Recruitment"] },
  { id: "utilities", label: "Utilities", subs: ["Electricity", "Gas", "Water", "Internet"] },
  { id: "fixed", label: "Fixed & other", subs: ["Rent", "Insurance", "Maintenance", "Licences", "Misc"] },
] as const;

export type CategoryId = (typeof EXPENSE_CATEGORIES)[number]["id"];

export type TaskSource = "email" | "teams" | "manual";
export type TaskPriority = "high" | "normal" | "low";
export type TaskStatus = "open" | "done" | "snoozed";

/** Only metadata is stored — never full email or chat text. */
export interface Task {
  id: string;
  title: string;
  source: TaskSource;
  sender: string;
  dueDate: string | null; // YYYY-MM-DD
  priority: TaskPriority;
  link: string | null;
  status: TaskStatus;
  snoozedUntil: string | null; // ISO datetime
  createdAt: string; // ISO datetime
}

export interface SyncState {
  lastSyncedAt: string | null;
}

export type PaymentMethod = "card" | "cash" | "bank" | "invoice";
export type ExpenseStatus = "pending" | "approved";

export interface Expense {
  id: string;
  cityId: string;
  date: string; // YYYY-MM-DD
  amount: number; // gross EUR
  vatRate: number; // 19 | 7 | 0
  category: CategoryId;
  subcategory: string;
  supplier: string;
  paymentMethod: PaymentMethod;
  receiptUrl: string | null;
  enteredBy: string; // uid
  enteredByName: string;
  status: ExpenseStatus;
  note: string;
  vehicleId?: string | null;
  createdAt: string;
}

export type NewExpense = Omit<Expense, "id" | "createdAt">;

/** cities/{cityId}/budgets/{YYYY-MM} — one doc per month, amount per category */
export type Budget = Partial<Record<CategoryId, number>>;

/** cities/{cityId}/revenue/{YYYY-MM} */
export interface Revenue {
  amount: number;
  dishesSold: number;
  plannedFoodCost: number; // planned food ordering (later from NRW Stock Planner)
}

/** cities/{cityId}/meterReadings/{YYYY-MM} — meant to be entered on the 1st of each month */
export interface MeterReading {
  electricityKwh: number;
  waterM3: number;
  readAt: string; // YYYY-MM-DD
  enteredBy: string; // uid
  enteredByName: string;
}

/** cities/{cityId}/config/general */
export interface CityConfig {
  approvalLimit: number;
}

export type ContractType = "fulltime" | "parttime" | "minijob" | "agency";
export type EmployeeRole = "kitchen" | "logistics";

export interface WorkingHours {
  mon: number; tue: number; wed: number; thu: number; fri: number; sat: number; sun: number;
}

/** cities/{cityId}/employees/{id} */
export interface Employee {
  id: string;
  name: string;
  contractType: ContractType;
  employeeRole: EmployeeRole; // kitchen → Kitchen Staff; logistics → Total Delivery
  monthlySalary: number; // gross EUR
  workingHours: WorkingHours;
  birthdate: string; // YYYY-MM-DD
  startDate: string; // YYYY-MM-DD
  active: boolean;
  createdAt: string;
}

/** cities/{cityId}/dayEntries/{YYYY-MM-DD} — one record per day */
export interface DayEntry {
  id: string;             // YYYY-MM-DD
  // ---- REVENUE ----
  lunchRevenue: number;
  cateringRevenue: number;
  otherRevenue: number;
  // ---- COST OF GOODS ----
  lunchFoodCost: number;
  cateringFoodCost: number;
  marketingFoodCost: number;  // food cost for marketing events
  waste: number;
  // ---- OPERATIONAL ----
  totalDelivery: number;      // lunch delivery (catering delivery comes from the catering log)
  deliveryAuto?: boolean;     // totalDelivery was not typed: it follows the logistics invoices, also later ones
  logisticsCost: number;      // other logistics (tolls, repairs, etc.)
  marketingLogisticsCost: number; // delivery/logistics for marketing
  kitchenStaffCost: number;
  utilitiesRent: number;
  marketingCost: number;
  // ---- KPIs ----
  lunchMeals: number;
  updatedAt: string;
}

export type CateringType = "Buffet" | "Finger food" | "Lunch boxes" | "BBQ" | "Other";

/** cities/{cityId}/cateringEvents/{id} */
export interface CateringEvent {
  id: string;
  date: string;           // YYYY-MM-DD
  client: string;
  cateringType: CateringType;
  guests: number;
  netRevenue: number;     // € net
  foodCost: number;       // €
  packaging: number;      // €
  deliveryCost: number;   // €
  serviceStaff: number;   // €
  note: string;
  createdAt: string;
  enteredBy: string;
  enteredByName: string;
}

export type UtilityCategory = "electricity" | "gas" | "water" | "internet" | "rent" | "leasing" | "insurance" | "other";

/** cities/{cityId}/utilityItems/{id} */
export interface UtilityItem {
  id: string;
  name: string;
  monthlyCharge: number; // EUR
  category: UtilityCategory;
  createdAt: string;
}

export interface CategoryKpi {
  category: CategoryId;
  spent: number;
  budget: number;
  perDish: number;
}

export type StopType = "DELIVERY" | "DELIVERY SETUP" | "TESTING" | "PICKUP ONLY";

export type DriverType = "internal" | "external";

/** cities/{cityId}/drivers/{id} — internal drivers and logistics partners, for the tour plan and logistics expenses */
export interface Driver {
  id: string;
  name: string;
  type: DriverType; // internal = own staff, external = logistics partner, invoices every tour
}

/** cities/{cityId}/tourStops/{id} — one row in the weekly driver charge sheet */
export interface TourStop {
  id: string;
  weekMonday: string;    // "2026-12-07"
  date: string;          // "2026-12-09"
  day: string;           // "Wed"
  stopNum: string;       // "1" "2" "" for standalone daily lunch
  type: StopType;
  clientName: string;
  address: string;
  city: string;
  distance: string;      // "~50 km" | "same tour"
  deliveryTime: string;  // "11:00–11:30"
  eatingTime: string;    // "12:30"
  pickup: string;        // "Thu 10.12" | "after delivery" | "—"
  invoiceAmount: string; // "150 € + VAT" | "SAME TOUR" | "TO AGREE"
  notes: string;
  sortOrder: number;
  updatedAt: string;
  driverType?: DriverType | "";  // empty while nobody is assigned
  driver?: string;               // name, if given; kept with the stop, so past weeks stay right when the list changes
  autoKey?: string;          // set on stops filled in by scripts/tour-plan.mjs
  auto?: Partial<TourStop>;  // the values it last filled in, so edits made by hand can be told apart
  hidden?: boolean;          // an automatic stop deleted by hand; kept so the next run does not bring it back
}

/** Headline numbers, calculated from expenses + revenue + budgets. */
export interface KpiSnapshot {
  month: string;
  costPerDish: number;
  costPerDishPrev: number | null;
  labourPct: number | null;
  tempFoodPct: number | null;
  tempFoodPctPrev: number | null;
  electricityPerDish: number;
  nonFoodPerDish: number;
  totalSpend: number;
  totalBudget: number;
  forecast: number;
  dishesSold: number;
  revenue: number;
  byCategory: CategoryKpi[];
  trend: { month: string; label: string; costPerDish: number | null; tempFoodPct: number | null; spend: number }[];
}
