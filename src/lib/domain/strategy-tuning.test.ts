import { describe, expect, it } from "vitest";

import {
  RECOMMENDED_PROFILES,
  applyAdjustments,
  copilotTune,
  defaultSettings,
  liveGuidance,
  specOf,
  stuckRatio,
  type FunnelStats,
} from "./strategy-tuning";
import { buildFunnelStats, classifyRejection } from "./strategy-funnel";

const stats = (patch: Partial<FunnelStats> = {}): FunnelStats => ({
  detected: 20,
  filtered: 16,
  offered: 4,
  executed: 2,
  dominantBlocks: [
    { code: "volume", count: 9 },
    { code: "profitability", count: 5 },
  ],
  ...patch,
});

describe("copilotTune", () => {
  it("ne touche à rien en mode observation", () => {
    const r = copilotTune({ strategy: "pullback", settings: defaultSettings("pullback"), stats: stats(), mode: "observation" });
    expect(r.adjustments).toHaveLength(0);
    expect(r.direction).toBe("hold");
  });

  it("assouplit les filtres responsables quand trop de setups restent filtrés", () => {
    const r = copilotTune({ strategy: "pullback", settings: defaultSettings("pullback"), stats: stats(), mode: "assisted" });
    expect(r.direction).toBe("loosen");
    expect(r.adjustments.some((a) => a.key === "minQuoteVolume1mUsd")).toBe(true);
    for (const a of r.adjustments) expect(a.to).toBeLessThan(a.from);
  });

  it("reste dans les bornes de sécurité", () => {
    const settings = { ...defaultSettings("pullback"), minQuoteVolume1mUsd: specOf("minQuoteVolume1mUsd").safeMin };
    const r = copilotTune({ strategy: "pullback", settings, stats: stats(), mode: "arbiter" });
    const applied = applyAdjustments(settings, r.adjustments);
    expect(applied.minQuoteVolume1mUsd).toBeGreaterThanOrEqual(specOf("minQuoteVolume1mUsd").safeMin);
  });

  it("resserre quand beaucoup d'offres ne se convertissent pas", () => {
    const r = copilotTune({
      strategy: "breakout-atr",
      settings: defaultSettings("breakout-atr"),
      stats: stats({ detected: 10, filtered: 1, offered: 8, executed: 0 }),
      mode: "assisted",
    });
    expect(r.direction).toBe("tighten");
  });

  it("laisse un entonnoir sain intact", () => {
    const r = copilotTune({
      strategy: "swift",
      settings: defaultSettings("swift"),
      stats: stats({ detected: 10, filtered: 3, offered: 7, executed: 4 }),
      mode: "assisted",
    });
    expect(r.direction).toBe("hold");
  });
});

describe("lecture en direct", () => {
  it("qualifie une stratégie trop stricte", () => {
    expect(liveGuidance(defaultSettings("pullback"), stats())[0]!.verdict).toBe("Stratégie trop stricte");
  });

  it("expose un profil recommandé par stratégie", () => {
    expect(RECOMMENDED_PROFILES["ema-rsi-5m"].settings.rsiSoftPass).toBeGreaterThan(0);
    expect(stuckRatio(stats())).toBe(0.8);
  });
});

describe("entonnoir", () => {
  it("classe les motifs de rejet", () => {
    expect(classifyRejection("volume_block")).toBe("volume");
    expect(classifyRejection("profitability_block")).toBe("profitability");
  });

  it("répartit les rejets au prorata de l'activité", () => {
    const out = buildFunnelStats({
      orders: [{ strategyId: "pullback", status: "open" }],
      rejections: [{ reason: "volume_block", count: 10 }],
    });
    expect(out.pullback.filtered).toBe(10);
    expect(out.swift.filtered).toBe(0);
  });
});
