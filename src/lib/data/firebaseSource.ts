import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocsFromServer, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where,
  type QueryConstraint, type Timestamp,
} from "firebase/firestore";
import { fb } from "@/lib/firebase/config";
import { blobToDataUrl } from "@/lib/image";
import type { Budget, CateringEvent, City, Driver, Employee, Expense, MeterReading, Revenue, Task, TourStop, UtilityItem, DayEntry } from "@/types";
import { DEFAULT_CONFIG, type DataSource } from "./types";

const iso = (v: unknown): string | null =>
  v == null ? null : typeof v === "string" ? v : (v as Timestamp).toDate().toISOString();

/** Subscribe to several docs and emit a combined map once each has reported. */
function subscribeDocs<T>(paths: [string, string][], cb: (m: Record<string, T>) => void) {
  const { db } = fb();
  const out: Record<string, T> = {};
  const seen = new Set<string>();
  const unsubs = paths.map(([key, path]) =>
    onSnapshot(doc(db, path), (s) => {
      if (s.exists()) out[key] = s.data() as T;
      else delete out[key];
      seen.add(key);
      if (seen.size === paths.length) cb({ ...out });
    }),
  );
  if (paths.length === 0) cb({});
  return () => unsubs.forEach((u) => u());
}

export const firebaseSource: DataSource = {
  kind: "firebase",

  async listCities(cityIds) {
    const { db } = fb();
    const snaps = await Promise.all(cityIds.map((id) => getDoc(doc(db, "cities", id))));
    // Return every requested cityId — even when its doc doesn't exist yet.
    // The city doc is created by an admin script; subcollection writes (tourStops,
    // expenses, etc.) work without it, so we synthesise a City object here.
    return cityIds.map((id, i) => {
      const snap = snaps[i];
      return snap.exists()
        ? { id: snap.id, ...(snap.data() as Omit<City, "id">) }
        : { id, name: id.charAt(0).toUpperCase() + id.slice(1), active: true };
    });
  },

  subscribeTasks(cityId, cb) {
    const { db } = fb();
    const q = query(collection(db, "cities", cityId, "tasks"), orderBy("createdAt", "desc"));
    return onSnapshot(q, (snap) =>
      cb(
        snap.docs.map((d) => {
          const x = d.data();
          return {
            id: d.id, title: x.title, source: x.source, sender: x.sender ?? "", dueDate: x.dueDate ?? null,
            priority: x.priority ?? "normal", link: x.link ?? null, status: x.status ?? "open",
            snoozedUntil: iso(x.snoozedUntil), createdAt: iso(x.createdAt) ?? new Date().toISOString(),
          } satisfies Task;
        }),
      ),
    );
  },
  async addTask(cityId, task) {
    await addDoc(collection(fb().db, "cities", cityId, "tasks"), { ...task, createdAt: serverTimestamp() });
  },
  async updateTask(cityId, id, patch) {
    await updateDoc(doc(fb().db, "cities", cityId, "tasks", id), { ...patch, updatedAt: serverTimestamp() });
  },
  subscribeSync(cb) {
    return onSnapshot(doc(fb().db, "system", "sync"), (s) => cb({ lastSyncedAt: iso(s.data()?.lastSyncedAt) }));
  },

  subscribeExpenses(cityId, q, cb) {
    const c: QueryConstraint[] = [where("date", ">=", q.from), where("date", "<=", q.to)];
    if (q.onlyUid) c.unshift(where("enteredBy", "==", q.onlyUid));
    const qq = query(collection(fb().db, "cities", cityId, "expenses"), ...c, orderBy("date", "desc"));
    return onSnapshot(qq, (snap) =>
      cb(snap.docs.map((d) => ({ ...(d.data() as Expense), id: d.id, createdAt: iso(d.data().createdAt) ?? "" }))),
    );
  },
  async addExpense(cityId, e) {
    const r = await addDoc(collection(fb().db, "cities", cityId, "expenses"), { ...e, createdAt: serverTimestamp() });
    return r.id;
  },
  async updateExpense(cityId, id, patch) {
    const { id: _id, createdAt: _c, ...rest } = patch;
    await updateDoc(doc(fb().db, "cities", cityId, "expenses", id), { ...rest, updatedAt: serverTimestamp() });
  },
  async deleteExpense(cityId, id) {
    await deleteDoc(doc(fb().db, "cities", cityId, "expenses", id));
  },
  /** No Firebase Storage bucket in this project: receipts are stored inline as a
   * compressed base64 data URL (see compressReceipt in lib/image.ts). */
  async uploadReceipt(_cityId, _uid, file, _name) {
    return blobToDataUrl(file);
  },

  subscribeBudgets(cityId, months, cb) {
    return subscribeDocs<Budget>(months.map((m) => [m, `cities/${cityId}/budgets/${m}`]), cb);
  },
  async setBudget(cityId, month, b) {
    await setDoc(doc(fb().db, "cities", cityId, "budgets", month), b);
  },
  subscribeRevenue(cityId, months, cb) {
    return subscribeDocs<Revenue>(months.map((m) => [m, `cities/${cityId}/revenue/${m}`]), cb);
  },
  async setRevenue(cityId, month, r) {
    await setDoc(doc(fb().db, "cities", cityId, "revenue", month), r);
  },

  subscribeMeterReadings(cityId, months, cb) {
    return subscribeDocs<MeterReading>(months.map((m) => [m, `cities/${cityId}/meterReadings/${m}`]), cb);
  },
  async setMeterReading(cityId, month, r) {
    await setDoc(doc(fb().db, "cities", cityId, "meterReadings", month), r);
  },

  subscribeConfig(cityId, cb) {
    return onSnapshot(doc(fb().db, "cities", cityId, "config", "general"), (s) =>
      cb({ ...DEFAULT_CONFIG, ...(s.data() ?? {}) }),
    );
  },
  async setConfig(cityId, c) {
    await setDoc(doc(fb().db, "cities", cityId, "config", "general"), c, { merge: true });
  },

  subscribeDayEntries(cityId, dates, cb) {
    if (dates.length === 0) { cb({}); return () => {}; }
    // Use a range query if dates form a contiguous range (saves listeners)
    const { db } = fb();
    const from = dates[0]; const to = dates[dates.length - 1];
    const q = query(collection(db, "cities", cityId, "dayEntries"), where("id", ">=", from), where("id", "<=", to));
    return onSnapshot(q, (snap) => {
      const out: Record<string, DayEntry> = {};
      snap.docs.forEach((d) => { out[d.id] = { ...(d.data() as DayEntry), id: d.id }; });
      cb(out);
    });
  },
  async setDayEntry(cityId, date, e) {
    await setDoc(doc(fb().db, "cities", cityId, "dayEntries", date), { ...e, id: date, updatedAt: new Date().toISOString() }, { merge: true });
  },

  subscribeCateringEvents(cityId, months, cb) {
    const { db } = fb();
    const from = months[0] + "-01";
    const to = months[months.length - 1] + "-31";
    const q = query(
      collection(db, "cities", cityId, "cateringEvents"),
      where("date", ">=", from), where("date", "<=", to),
      orderBy("date", "desc"),
    );
    return onSnapshot(q, (snap) =>
      cb(snap.docs.map((d) => ({ ...(d.data() as CateringEvent), id: d.id, createdAt: iso(d.data().createdAt) ?? "" }))),
    );
  },
  async setCateringEvent(cityId, e) {
    if (e.id) {
      await setDoc(doc(fb().db, "cities", cityId, "cateringEvents", e.id), { ...e, updatedAt: serverTimestamp() }, { merge: true });
      return e.id;
    }
    const r = await addDoc(collection(fb().db, "cities", cityId, "cateringEvents"), { ...e, createdAt: serverTimestamp() });
    return r.id;
  },
  async deleteCateringEvent(cityId, id) {
    await deleteDoc(doc(fb().db, "cities", cityId, "cateringEvents", id));
  },

  subscribeEmployees(cityId, cb) {
    const q = query(collection(fb().db, "cities", cityId, "employees"), orderBy("name"));
    return onSnapshot(q, (snap) =>
      cb(snap.docs.map((d) => ({ ...(d.data() as Employee), id: d.id, createdAt: iso(d.data().createdAt) ?? "" }))),
    );
  },
  async setEmployee(cityId, e) {
    if (e.id) {
      await setDoc(doc(fb().db, "cities", cityId, "employees", e.id), { ...e, updatedAt: serverTimestamp() }, { merge: true });
      return e.id;
    }
    const r = await addDoc(collection(fb().db, "cities", cityId, "employees"), { ...e, createdAt: serverTimestamp() });
    return r.id;
  },
  async deleteEmployee(cityId, id) {
    await deleteDoc(doc(fb().db, "cities", cityId, "employees", id));
  },

  subscribeUtilityItems(cityId, cb) {
    const q = query(collection(fb().db, "cities", cityId, "utilityItems"), orderBy("name"));
    return onSnapshot(q, (snap) =>
      cb(snap.docs.map((d) => ({ ...(d.data() as UtilityItem), id: d.id, createdAt: iso(d.data().createdAt) ?? "" }))),
    );
  },
  async setUtilityItem(cityId, item) {
    if (item.id) {
      await setDoc(doc(fb().db, "cities", cityId, "utilityItems", item.id), { ...item, updatedAt: serverTimestamp() }, { merge: true });
      return item.id;
    }
    const r = await addDoc(collection(fb().db, "cities", cityId, "utilityItems"), { ...item, createdAt: serverTimestamp() });
    return r.id;
  },
  async deleteUtilityItem(cityId, id) {
    await deleteDoc(doc(fb().db, "cities", cityId, "utilityItems", id));
  },

  subscribeTourStops(cityId, weekMonday, cb) {
    const q = query(
      collection(fb().db, "cities", cityId, "tourStops"),
      where("weekMonday", "==", weekMonday),
      orderBy("sortOrder"),
    );
    return onSnapshot(q, (snap) =>
      cb(snap.docs.map((d) => ({ ...(d.data() as TourStop), id: d.id }))),
    );
  },
  async getTourStops(cityId, weekMonday) {
    // Always the live rows: merging into a stale cache could overwrite an edit.
    const snap = await getDocsFromServer(query(collection(fb().db, "cities", cityId, "tourStops"), where("weekMonday", "==", weekMonday)));
    return snap.docs.map((d) => ({ ...(d.data() as TourStop), id: d.id }));
  },
  async setTourStop(cityId, stop: { id?: string; [k: string]: unknown }) {
    if (stop.id) {
      await setDoc(doc(fb().db, "cities", cityId, "tourStops", stop.id as string), { ...stop, updatedAt: new Date().toISOString() }, { merge: true });
      return stop.id as string;
    }
    const r = await addDoc(collection(fb().db, "cities", cityId, "tourStops"), { ...stop, updatedAt: new Date().toISOString() });
    return r.id;
  },
  async updateTourStop(cityId, id, patch) {
    await updateDoc(doc(fb().db, "cities", cityId, "tourStops", id), { ...patch, updatedAt: new Date().toISOString() });
  },
  async deleteTourStop(cityId, id) {
    await deleteDoc(doc(fb().db, "cities", cityId, "tourStops", id));
  },

  subscribeDrivers(cityId, cb) {
    const q = query(collection(fb().db, "cities", cityId, "drivers"), orderBy("name"));
    return onSnapshot(q, (snap) => cb(snap.docs.map((d) => ({ ...(d.data() as Driver), id: d.id }))));
  },
  async addDriver(cityId, d) {
    await addDoc(collection(fb().db, "cities", cityId, "drivers"), d);
  },
  async deleteDriver(cityId, id) {
    await deleteDoc(doc(fb().db, "cities", cityId, "drivers", id));
  },
};
