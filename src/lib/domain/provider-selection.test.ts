import { describe, expect, it } from "vitest";

import { resolveDataProviders, type DataProvidersConfig } from "./provider-selection";

const config: DataProvidersConfig = {
  enabled: true,
  defaults: { primary: "bitpanda_fusion", fallback: "bitpanda_fusion" },
  environments: {
    simulation: { primary: "binance", fallback: "bitpanda_fusion" },
  },
};

describe("resolveDataProviders", () => {
  it("privilégie la configuration de l'environnement", () => {
    const r = resolveDataProviders({ environmentCode: "simulation", activeProviderCode: "bitpanda_fusion", config });
    expect(r.primary).toBe("binance");
    expect(r.fallback).toBe("bitpanda_fusion");
    expect(r.source).toBe("environment");
  });

  it("retombe sur les defaults pour un environnement non déclaré", () => {
    const r = resolveDataProviders({ environmentCode: "production_enabled", activeProviderCode: "binance", config });
    expect(r.primary).toBe("bitpanda_fusion");
    expect(r.source).toBe("defaults");
  });

  it("retombe sur le provider actif sans configuration", () => {
    const r = resolveDataProviders({
      environmentCode: "simulation",
      activeProviderCode: "binance",
      config: { enabled: true, defaults: {}, environments: {} },
    });
    expect(r.primary).toBe("binance");
    expect(r.fallback).toBe("binance");
    expect(r.source).toBe("active_provider");
  });

  it("n'active jamais Binance par défaut sur un code inconnu", () => {
    const r = resolveDataProviders({
      environmentCode: "inconnu",
      activeProviderCode: "provider_fantome",
      config: { enabled: true, defaults: {}, environments: {} },
    });
    expect(r.primary).toBe("bitpanda_fusion");
  });

  it("respecte le drapeau enabled=false", () => {
    const r = resolveDataProviders({
      environmentCode: "simulation",
      activeProviderCode: "bitpanda_fusion",
      config: { ...config, enabled: false },
    });
    expect(r.primary).toBe("bitpanda_fusion");
    expect(r.enabled).toBe(false);
  });
});