import { describe, expect, it } from "vitest";

import {
  DEFAULT_VOLUME_HARD_RATIO,
  DEFAULT_VOLUME_SOFT_RATIO,
  evaluateVolumeZone,
  resolveVolumeZoneConfig,
  volumeSizeFactor,
} from "./volume-decision";

const setup = (ratio: number, notionalUsd = 100) =>
  evaluateVolumeZone({
    pair: "SOL-USDC",
    strategy: "pullback",
    quoteVolume1mUsd: 100_000 * ratio,
    minQuoteVolume1mUsd: 100_000,
    notionalUsd,
  });

describe("evaluateVolumeZone — trois zones", () => {
  it("volume à 21 % du seuil : hard_reject (comportement inchangé)", () => {
    const z = setup(0.21);
    expect(z.status).toBe("hard_reject");
    expect(z.sizeFactor).toBe(0);
    expect(z.volumeAdjustedNotionalUsd).toBe(0);
    expect(z.code).toBe("volume_hard_reject_21pct");
  });

  it("volume à 65 % du seuil : soft block avec taille réduite", () => {
    const z = setup(0.65);
    expect(z.status).toBe("soft_block_reduced_size");
    expect(z.sizeFactor).toBeCloseTo(0.75, 3);
    expect(z.volumeAdjustedNotionalUsd).toBeCloseTo(75, 2);
    expect(z.code).toBe("volume_soft_block_reduced_size_65pct");
  });

  it("volume à 90 % du seuil : aucun blocage, taille pleine", () => {
    const z = setup(0.9);
    expect(z.status).toBe("ok");
    expect(z.sizeFactor).toBe(1);
    expect(z.volumeAdjustedNotionalUsd).toBe(100);
  });

  it("bornes exactes : 0,50 = soft block, 0,80 = ok", () => {
    expect(setup(0.5).status).toBe("soft_block_reduced_size");
    expect(setup(0.5).sizeFactor).toBeCloseTo(0.5, 3);
    expect(setup(0.8).status).toBe("ok");
    expect(setup(0.4999).status).toBe("hard_reject");
  });

  it("retient le ratio le plus contraignant (1m, 5m, volume relatif)", () => {
    const z = evaluateVolumeZone({
      pair: "SOL-USDC",
      quoteVolume1mUsd: 95_000,
      minQuoteVolume1mUsd: 100_000,
      quoteVolume5mUsd: 260_000,
      minQuoteVolume5mUsd: 400_000,
      notionalUsd: 200,
    });
    expect(z.ratio).toBeCloseTo(0.65, 4);
    expect(z.status).toBe("soft_block_reduced_size");
    expect(z.volumeAdjustedNotionalUsd).toBeCloseTo(150, 2);
  });

  it("accepte une surcharge de seuils (configurable, jamais codé en dur)", () => {
    const z = evaluateVolumeZone({
      pair: "SOL-USDC",
      quoteVolume1mUsd: 70_000,
      minQuoteVolume1mUsd: 100_000,
      notionalUsd: 100,
      config: { softRatio: 0.7, hardRatio: 0.5, minSizeFactor: 0.5 },
    });
    expect(z.status).toBe("ok");
  });

  it("expose les défauts configurés (80 % / 50 %)", () => {
    const config = resolveVolumeZoneConfig("SOL-USDC", "pullback");
    expect(config.softRatio).toBe(DEFAULT_VOLUME_SOFT_RATIO);
    expect(config.hardRatio).toBe(DEFAULT_VOLUME_HARD_RATIO);
  });

  it("interpole linéairement le facteur de taille", () => {
    const c = { softRatio: 0.8, hardRatio: 0.5, minSizeFactor: 0.5 };
    expect(volumeSizeFactor(0.5, c)).toBeCloseTo(0.5, 4);
    expect(volumeSizeFactor(0.65, c)).toBeCloseTo(0.75, 4);
    expect(volumeSizeFactor(0.8, c)).toBe(1);
  });
});