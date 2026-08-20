import { describe, expect, it } from "vitest";

import {
  DEFAULT_AUTO_FAVORED_PROFILE,
  isAutoFavoredProfileComplete,
  normalizeAutoFavoredProfile,
  shouldAutoExecuteOffer,
  softPassLabel,
} from "./copilot-offer";

const armed = { enabled: true, maxNotionalUsd: 50, extraConfidence: 5, maxExecutionsPerHour: 3 };
const base = { tier: "favored", confidence: 90, requiredConfidence: 72, notionalUsd: 40, executionsLastHour: 0 };

describe("mode auto favored", () => {
  it("est désactivé par défaut", () => {
    expect(DEFAULT_AUTO_FAVORED_PROFILE.enabled).toBe(false);
    expect(isAutoFavoredProfileComplete(DEFAULT_AUTO_FAVORED_PROFILE)).toBe(false);
    const verdict = shouldAutoExecuteOffer({ profile: DEFAULT_AUTO_FAVORED_PROFILE, ...base });
    expect(verdict.execute).toBe(false);
    expect(verdict.code).toBe("auto_mode_disabled");
  });

  it("refuse l'exécution si le profil de risque est incomplet", () => {
    const verdict = shouldAutoExecuteOffer({
      profile: { enabled: true, maxNotionalUsd: null, extraConfidence: null, maxExecutionsPerHour: null },
      ...base,
    });
    expect(verdict.code).toBe("risk_profile_incomplete");
  });

  it("refuse hors tier favored, hors marge de confiance, hors taille et hors quota", () => {
    expect(shouldAutoExecuteOffer({ profile: armed, ...base, tier: "standard" }).code).toBe("tier_not_favored");
    expect(shouldAutoExecuteOffer({ profile: armed, ...base, confidence: 74 }).code).toBe("confidence_margin_missing");
    expect(shouldAutoExecuteOffer({ profile: armed, ...base, notionalUsd: 80 }).code).toBe("notional_above_max");
    expect(shouldAutoExecuteOffer({ profile: armed, ...base, executionsLastHour: 3 }).code).toBe("hourly_quota_reached");
  });

  it("autorise uniquement quand tous les garde-fous sont respectés", () => {
    expect(shouldAutoExecuteOffer({ profile: armed, ...base }).execute).toBe(true);
  });

  it("normalise une configuration corrompue vers le mode conseil", () => {
    expect(normalizeAutoFavoredProfile({ enabled: "oui", maxNotionalUsd: -3 })).toEqual(DEFAULT_AUTO_FAVORED_PROFILE);
  });
});

describe("libellés soft-pass", () => {
  it("traduit les codes connus et la réduction de taille volume", () => {
    expect(softPassLabel("rsi_block")).toContain("RSI");
    expect(softPassLabel("volume_soft_block_reduced_size_65pct")).toContain("65");
    expect(softPassLabel("code_inconnu")).toBe("code inconnu");
  });
});