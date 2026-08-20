import { describe, expect, it } from "vitest";

import {
  executionModeTrace,
  executionPathFor,
  isSimulated,
  resolveExecutionMode,
  SIMULATION_GUARD_CODE,
} from "./execution-mode";
import { simulationGuard } from "../providers/exchange";

describe("resolveExecutionMode", () => {
  it("garde la simulation pour les environnements sans envoi d'ordre", () => {
    expect(resolveExecutionMode("simulation")).toBe("simulation");
    expect(resolveExecutionMode("development")).toBe("simulation");
    expect(resolveExecutionMode("production_readonly")).toBe("simulation");
  });

  it("n'active le live que sur un environnement autorisant l'envoi", () => {
    expect(resolveExecutionMode("production_enabled")).toBe("live");
  });

  it("retombe en simulation sur une valeur inconnue, vide ou nulle", () => {
    expect(resolveExecutionMode("production")).toBe("simulation");
    expect(resolveExecutionMode("")).toBe("simulation");
    expect(resolveExecutionMode(null)).toBe("simulation");
    expect(resolveExecutionMode(undefined)).toBe("simulation");
  });
});

describe("traçabilité", () => {
  it("dérive le chemin d'exécution du mode", () => {
    expect(executionPathFor("simulation", false)).toBe("simulated_decision");
    expect(executionPathFor("simulation", true)).toBe("simulated_execution");
    expect(executionPathFor("live", false)).toBe("live_order_sent");
    expect(executionPathFor("live", true)).toBe("live_fill");
  });

  it("produit un bloc additif cohérent", () => {
    const trace = executionModeTrace({ environmentCode: "simulation", executed: true });
    expect(trace).toMatchObject({
      executionMode: "simulation",
      executionPath: "simulated_execution",
      simulated: true,
      environmentCode: "simulation",
      liveTradingEnabled: false,
    });
  });

  it("marque simulated=false uniquement en live", () => {
    expect(isSimulated("live")).toBe(false);
    expect(isSimulated("simulation")).toBe(true);
  });
});

describe("simulationGuard", () => {
  it("rejette tout envoi en simulation", () => {
    const result = simulationGuard("simulation", "BTC-USD");
    expect(result?.ok).toBe(false);
    expect(result?.rejectionCode).toBe(SIMULATION_GUARD_CODE);
  });

  it("laisse passer en live", () => {
    expect(simulationGuard("live", "BTC-USD")).toBeNull();
  });
});