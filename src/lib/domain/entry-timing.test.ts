import { describe, expect, it } from "vitest";

import { ENTRY_DEFAULTS, evaluateEntryTiming, resolveEntryConfig } from "./entry-timing";

const cfg = resolveEntryConfig();

function run(series: number[], patch: Partial<typeof ENTRY_DEFAULTS> = {}, bias = 0.1) {
  return evaluateEntryTiming({
    series1m: series,
    series5m: series,
    direction: "long",
    bias15mPercent: bias,
    config: { ...cfg, ...patch },
  });
}

describe("timing d'entrée pullback / retest", () => {
  it("valide un pullback suivi d'un rebond", () => {
    // impulsion 100 → 100.4, repli à 100.2 (0,2 %), puis rebond
    const result = run([100, 100.1, 100.25, 100.4, 100.2, 100.3]);
    expect(result.allowed).toBe(true);
    expect(result.mode).toBe("pullback");
  });

  it("refuse un repli hors tolérance : failed_retest", () => {
    // Tolérance élargie : il faut un repli très profond pour être rejeté.
    const result = run([100, 100.3, 100.8, 95.5, 95.6], { earlyEntryMode: "off", maxExtensionPercent: 100 });
    expect(result.allowed).toBe(false);
    expect(result.code).toBe("failed_retest");
  });

  it("tolère un rebond imparfait après un repli mesuré", () => {
    // Sévérité réduite : un rebond faible ne bloque plus l'entrée.
    const result = run([100, 100.15, 100.35, 100.2, 100.1]);
    expect(result.allowed).toBe(true);
  });

  it("refuse une cassure déjà trop avancée : too_extended", () => {
    const result = run([100, 100.5, 101.2, 102.4, 103.9]);
    expect(result.allowed).toBe(false);
    expect(result.code).toBe("too_extended");
  });

  it("autorise l'entrée précoce quand 1m et 5m sont alignés sans repli", () => {
    const result = run([100, 100.05, 100.1, 100.15, 100.2]);
    expect(result.allowed).toBe(true);
    expect(result.mode).toBe("early");
  });

  it("bloque quand l'entrée précoce est désactivée et qu'aucun repli n'existe : no_pullback", () => {
    const result = run([100, 100.05, 100.1, 100.15, 100.2], { earlyEntryMode: "off" });
    expect(result.code).toBe("no_pullback");
  });

  it("bloque uniquement si la 15m est fortement opposée : 15m_opposed", () => {
    expect(run([100, 100.1, 100.25, 100.4, 100.2, 100.3], {}, -0.6).allowed).toBe(true);
    expect(run([100, 100.1, 100.25, 100.4, 100.2, 100.3], {}, -1.5).code).toBe("15m_opposed");
  });
});