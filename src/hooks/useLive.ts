import { useEffect, useMemo, useState } from "react";
import { data } from "@/lib/data";
import { DEFAULT_CONFIG } from "@/lib/data/types";
import { computeKpi, lastMonths, monthRange } from "@/lib/kpi";
import type { Budget, CateringEvent, CityConfig, Driver, Employee, Expense, KpiSnapshot, MeterReading, Revenue, SyncState, Task, TourStop, UtilityItem } from "@/types";
import { useAuth } from "./useAuth";

export function useTasks(cityId: string | null) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  useEffect(() => {
    if (!cityId) return;
    setTasks(null);
    return data.subscribeTasks(cityId, setTasks);
  }, [cityId]);
  return tasks;
}

export function useSync() {
  const [s, setS] = useState<SyncState>({ lastSyncedAt: null });
  useEffect(() => data.subscribeSync(setS), []);
  return s;
}

/** Expenses between two dates. Staff automatically get only their own. */
export function useExpenses(from: string, to: string) {
  const { cityId, role, user } = useAuth();
  const [e, setE] = useState<Expense[] | null>(null);
  const onlyUid = role === "staff" ? user?.uid : undefined;
  useEffect(() => {
    if (!cityId) return;
    setE(null);
    return data.subscribeExpenses(cityId, { from, to, onlyUid }, setE);
  }, [cityId, from, to, onlyUid]);
  return e;
}

// Deliberately wide and constant for the life of the tab: every subscribeExpenses
// call opens a brand-new Firestore realtime stream, and each new stream pays a
// network round trip to the server even when the data is already cached locally
// (persistentLocalCache in lib/firebase/config.ts). Keeping this range fixed means
// one listener is opened per visit to the Expenses screen; switching months there
// is then a pure client-side filter over already-synced data, not a resubscribe.
const ALL_EXPENSES_FROM = "2000-01-01";
const ALL_EXPENSES_TO = "2100-12-31";

/** All expenses ever recorded (one stable live listener), for screens that let
 * the user flip between months/filters and want that to be instant. Staff
 * automatically get only their own. */
export function useAllExpenses() {
  const { cityId, role, user } = useAuth();
  const onlyUid = role === "staff" ? user?.uid : undefined;
  const [e, setE] = useState<Expense[] | null>(null);
  useEffect(() => {
    if (!cityId) return;
    setE(null);
    return data.subscribeExpenses(cityId, { from: ALL_EXPENSES_FROM, to: ALL_EXPENSES_TO, onlyUid }, setE);
  }, [cityId, onlyUid]);
  return e;
}

export function useBudgets(months: string[]) {
  const { cityId } = useAuth();
  const key = months.join(",");
  const [b, setB] = useState<Record<string, Budget> | null>(null);
  useEffect(() => {
    if (!cityId) return;
    return data.subscribeBudgets(cityId, key.split(","), setB);
  }, [cityId, key]);
  return b;
}

export function useRevenue(months: string[]) {
  const { cityId } = useAuth();
  const key = months.join(",");
  const [r, setR] = useState<Record<string, Revenue> | null>(null);
  useEffect(() => {
    if (!cityId) return;
    return data.subscribeRevenue(cityId, key.split(","), setR);
  }, [cityId, key]);
  return r;
}

export function useMeterReadings(months: string[]) {
  const { cityId } = useAuth();
  const key = months.join(",");
  const [r, setR] = useState<Record<string, MeterReading> | null>(null);
  useEffect(() => {
    if (!cityId) return;
    return data.subscribeMeterReadings(cityId, key.split(","), setR);
  }, [cityId, key]);
  return r;
}

export function useConfig() {
  const { cityId } = useAuth();
  const [c, setC] = useState<CityConfig>(DEFAULT_CONFIG);
  useEffect(() => {
    if (!cityId) return;
    return data.subscribeConfig(cityId, setC);
  }, [cityId]);
  return c;
}

/** Subscribe to DayEntries for a date range [from, to] inclusive */
export function useDayEntries(from: string, to: string) {
  const { cityId } = useAuth();
  const [e, setE] = useState<Record<string, import("@/types").DayEntry> | null>(null);
  useEffect(() => {
    if (!cityId || !from || !to) return;
    return data.subscribeDayEntries(cityId, [from, to], setE);
  }, [cityId, from, to]);
  return e;
}

export function useCateringEvents(months: string[]) {
  const { cityId } = useAuth();
  const key = months.join(",");
  const [e, setE] = useState<CateringEvent[] | null>(null);
  useEffect(() => {
    if (!cityId) return;
    return data.subscribeCateringEvents(cityId, key.split(","), setE);
  }, [cityId, key]);
  return e;
}

export function useEmployees() {
  const { cityId } = useAuth();
  const [e, setE] = useState<Employee[] | null>(null);
  useEffect(() => {
    if (!cityId) return;
    return data.subscribeEmployees(cityId, setE);
  }, [cityId]);
  return e;
}

export function useUtilityItems() {
  const { cityId } = useAuth();
  const [items, setItems] = useState<UtilityItem[] | null>(null);
  useEffect(() => {
    if (!cityId) return;
    return data.subscribeUtilityItems(cityId, setItems);
  }, [cityId]);
  return items;
}

/** KPIs for a month, calculated live from expenses, budgets and revenue (6-month window). */
export function useMonthKpi(month: string): KpiSnapshot | undefined {
  const months = useMemo(() => lastMonths(month, 6), [month]);
  const expenses = useExpenses(monthRange(months[0]).from, monthRange(month).to);
  const budgets = useBudgets(months);
  const revenue = useRevenue(months);
  return useMemo(
    () => (expenses && budgets && revenue ? computeKpi(month, months, expenses, budgets, revenue) : undefined),
    [expenses, budgets, revenue, month, months],
  );
}

export function useTourStops(weekMonday: string) {
  const { cityId } = useAuth();
  const [stops, setStops] = useState<TourStop[] | null>(null);
  useEffect(() => {
    if (!cityId) return;
    setStops(null);
    return data.subscribeTourStops(cityId, weekMonday, setStops);
  }, [cityId, weekMonday]);
  return stops;
}

/** Internal drivers and logistics partners. Staff may not read the list. */
export function useDrivers() {
  const { cityId, role } = useAuth();
  const [drivers, setDrivers] = useState<Driver[]>([]);
  useEffect(() => {
    if (!cityId || role === "staff") return;
    return data.subscribeDrivers(cityId, setDrivers);
  }, [cityId, role]);
  return drivers;
}
