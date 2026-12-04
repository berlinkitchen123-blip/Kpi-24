/**
 * German payroll estimation — 2026 rates (Steuerklassen 1–6).
 * This is an APPROXIMATION for planning purposes, not a certified payroll system.
 * Rates: RV 9.3% | AV 1.3% | KV 9.0% (incl. avg Zusatzbeitrag) | PV 1.7%
 */

export interface PayrollBreakdown {
  brutto: number;
  rv: number;        // Rentenversicherung
  av: number;        // Arbeitslosenversicherung
  kv: number;        // Krankenversicherung
  pv: number;        // Pflegeversicherung
  totalSV: number;   // Total Sozialversicherung
  lohnsteuer: number; // Income tax
  netto: number;
  note: string;
}

/** Social insurance rates (employee share) 2026 */
const RV_RATE  = 0.093;
const AV_RATE  = 0.013;
const KV_RATE  = 0.090; // 7.3% + ~1.7% Zusatzbeitrag
const PV_RATE  = 0.017; // +0.35% if childless — use base rate for estimate

/** Grundfreibetrag 2024/2025 (monthly) */

/**
 * Rough effective monthly income tax for Steuerklasse 1 (single/default).
 * Uses simplified progressive brackets based on annual gross.
 */
function lohnsteuerKlasse1(monthlyBrutto: number): number {
  const annual = monthlyBrutto * 12;
  if (annual <= 12408) return 0;                              // below Grundfreibetrag
  if (annual <= 17000) return monthlyBrutto * 0.08;           // ~8%
  if (annual <= 25000) return monthlyBrutto * 0.14;           // ~14%
  if (annual <= 40000) return monthlyBrutto * 0.20;           // ~20%
  if (annual <= 60000) return monthlyBrutto * 0.26;           // ~26%
  return monthlyBrutto * 0.32;                                // ~32%
}

/** Steuerklasse multiplier relative to Klasse 1 */
const TAX_CLASS_FACTOR: Record<number, number> = {
  1: 1.00,
  2: 0.85, // Alleinerziehend — slightly lower
  3: 0.55, // Married, higher earner — much lower
  4: 1.00, // Both spouses same bracket
  5: 1.55, // Married, lower earner — higher
  6: 1.80, // Second job — highest
};

export function calcPayroll(brutto: number, taxClass: number, contractType: string): PayrollBreakdown {
  // Minijob: no employee deductions up to €538
  if (contractType === "minijob" || brutto <= 538) {
    return {
      brutto, rv: 0, av: 0, kv: 0, pv: 0, totalSV: 0, lohnsteuer: 0, netto: brutto,
      note: "Minijob — keine AN-Abzüge (employer pays lump sum)",
    };
  }

  const rv = Math.round(brutto * RV_RATE * 100) / 100;
  const av = Math.round(brutto * AV_RATE * 100) / 100;
  const kv = Math.round(brutto * KV_RATE * 100) / 100;
  const pv = Math.round(brutto * PV_RATE * 100) / 100;
  const totalSV = Math.round((rv + av + kv + pv) * 100) / 100;

  const baseTax = lohnsteuerKlasse1(brutto);
  const factor = TAX_CLASS_FACTOR[taxClass] ?? 1.0;
  const lohnsteuer = Math.max(0, Math.round(baseTax * factor * 100) / 100);

  const netto = Math.round((brutto - totalSV - lohnsteuer) * 100) / 100;

  return { brutto, rv, av, kv, pv, totalSV, lohnsteuer, netto, note: `Steuerklasse ${taxClass} · estimate only` };
}
