import { lazy, Suspense } from "react";
import { BrowserRouter, HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { Layout } from "@/components/Layout";
import { NAV } from "@/components/nav";
import { Home } from "@/features/dashboard/Home";
import { Login } from "@/features/Login";
import { Placeholder } from "@/features/Placeholder";
import { ToastProvider } from "@/components/overlay";
import type { ReactElement } from "react";

// A tab left open across a deploy still has the old JS in memory; when it tries
// to lazy-load a route chunk, it asks for an old hashed filename that no longer
// exists (the new deploy only ships the new hashes), and Firebase Hosting's SPA
// rewrite answers with index.html instead of a 404 — which fails as "not a JS
// module". Reload once to pick up the new app shell instead of leaving the user
// stuck on a screen that can never load.
function lazyRetry<T>(factory: () => Promise<T>): () => Promise<T> {
  return () =>
    factory().catch((err) => {
      const key = "chunk-reload-retried";
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, "1");
        window.location.reload();
        return new Promise<T>(() => {}); // page is reloading; never resolve
      }
      throw err;
    });
}

// Everything except Home (the index route, always needed first) is code-split per
// route: each is its own chunk, fetched only when that screen is actually opened.
const Settings = lazy(lazyRetry(() => import("@/features/settings/Settings").then((m) => ({ default: m.Settings }))));
const QuickAdd = lazy(lazyRetry(() => import("@/features/expenses/QuickAdd").then((m) => ({ default: m.QuickAdd }))));
const ExpensesList = lazy(lazyRetry(() => import("@/features/expenses/ExpensesList").then((m) => ({ default: m.ExpensesList }))));
const Suppliers = lazy(lazyRetry(() => import("@/features/expenses/Suppliers").then((m) => ({ default: m.Suppliers }))));
const SupplierInsights = lazy(lazyRetry(() => import("@/features/expenses/SupplierInsights").then((m) => ({ default: m.SupplierInsights }))));
const Budgets = lazy(lazyRetry(() => import("@/features/budgets/Budgets").then((m) => ({ default: m.Budgets }))));
const Kpis = lazy(lazyRetry(() => import("@/features/kpi/Kpis").then((m) => ({ default: m.Kpis }))));
const Approvals = lazy(lazyRetry(() => import("@/features/approvals/Approvals").then((m) => ({ default: m.Approvals }))));
const Utilities = lazy(lazyRetry(() => import("@/features/utilities/Utilities").then((m) => ({ default: m.Utilities }))));
const Financials = lazy(lazyRetry(() => import("@/features/financials/Financials").then((m) => ({ default: m.Financials }))));
const DailyEntry = lazy(lazyRetry(() => import("@/features/financials/DailyEntry").then((m) => ({ default: m.DailyEntry }))));
const Catering = lazy(lazyRetry(() => import("@/features/catering/Catering").then((m) => ({ default: m.Catering }))));
const Fuel = lazy(lazyRetry(() => import("@/features/fuel/Fuel").then((m) => ({ default: m.Fuel }))));
const Employees = lazy(lazyRetry(() => import("@/features/employees/Employees").then((m) => ({ default: m.Employees }))));
const Reports = lazy(lazyRetry(() => import("@/features/reports/Reports").then((m) => ({ default: m.Reports }))));
const Tours = lazy(lazyRetry(() => import("@/features/tours/Tours").then((m) => ({ default: m.Tours }))));

const SCREENS: Record<string, ReactElement> = {
  "/settings": <Settings />,
  "/add": <QuickAdd />,
  "/expenses": <ExpensesList />,
  "/suppliers": <Suppliers />,
  "/budgets": <Budgets />,
  "/kpis": <Kpis />,
  "/approvals": <Approvals />,
  "/utilities": <Utilities />,
  "/daily-entry": <DailyEntry />,
  "/financials": <Financials />,
  "/catering": <Catering />,
  "/tours": <Tours />,
  "/fuel": <Fuel />,
  "/employees": <Employees />,
  "/reports": <Reports />,
};

const RouteFallback = () => <div className="p-10 text-center text-sm text-muted">Loading…</div>;

// Single-file preview has no server routing, so it uses hash URLs.
const Router = import.meta.env.MODE === "preview" ? HashRouter : BrowserRouter;

function Gate() {
  const { user, loading, role, cityId } = useAuth();
  if (loading) return <div className="p-10 text-center text-sm text-muted">Loading…</div>;
  if (!user) return <Login />;
  if (cityId && !role) return <div className="p-10 text-center text-sm">No access to this city. Ask the City Manager for a role.</div>;

  const allowed = NAV.filter((n) => role && n.roles.includes(role));
  // Catering-only role: redirect home to /catering
  const homeEl = role === "catering" ? <Navigate to="/catering" replace /> : <Home />;
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={homeEl} />
          {allowed
            .filter((n) => n.path !== "/")
            .map((n) => <Route key={n.path} path={n.path.slice(1)} element={SCREENS[n.path] ?? <Placeholder />} />)}
          {allowed.some((n) => n.path === "/suppliers") && <Route path="suppliers/insights" element={<SupplierInsights />} />}
          <Route path="*" element={<Navigate to={role === "catering" ? "/catering" : "/"} replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <Router>
          <Gate />
        </Router>
      </ToastProvider>
    </AuthProvider>
  );
}
