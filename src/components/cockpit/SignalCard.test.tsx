import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SignalCard } from "./SignalCard";
import { PLACEHOLDER_PRICE } from "@/lib/domain/price-guard";
import type { Signal } from "@/lib/domain/types";

const base: Signal = {
  id: "SIG-1",
  createdAt: "2026-08-01T21:00:00.000Z",
  internalSymbol: "BTC-USDC",
  providerSymbol: "BTC-USDC",
  strategyId: "swift",
  strategyName: "Swift",
  direction: "long",
  entryPrice: 60000,
  takeProfit: 60480,
  stopLoss: 59700,
  currentPrice: 60100,
  targetPrice: 60350,
  confidence: 72,
  expectedDurationMin: 9,
  maxDurationMin: 15,
  simulated: true,
  simulatedOrderId: null,
  notionalUsd: 120,
  status: "confirmed",
  rejectionType: null,
  rejectionReason: null,
  environment: "simulation",
  capitalSnapshotUsd: 1000,
  simulatedPnlUsd: 1.2,
  signalStatus: "approved_for_simulation",
  regime: "NEUTRAL",
  score: 72,
  grossPnlUsd: 1.8,
  tpExtended: false,
} as unknown as Signal;

const NOW = Date.parse("2026-08-01T21:00:07.000Z");

describe("SignalCard (intégration)", () => {
  it("affiche le prix moteur du tick courant et le marqueur de fraîcheur", () => {
    render(
      <SignalCard
        signal={base}
        snapshot={{ price: 60555, updatedAt: "2026-08-01T21:00:04.000Z" }}
        now={NOW}
      />,
    );
    expect(screen.getByTestId("signal-freshness")).toHaveTextContent("rafraîchi à 3s");
    expect(screen.getByText(/60\s?555/)).toBeInTheDocument();
  });

  it("n'affiche jamais 0.000001 et bascule sur « indisponible »", () => {
    render(
      <SignalCard
        signal={{ ...base, takeProfit: PLACEHOLDER_PRICE, stopLoss: 0 } as unknown as Signal}
        snapshot={{ price: 60555, updatedAt: "2026-08-01T21:00:04.000Z" }}
        now={NOW}
      />,
    );
    expect(document.body.textContent).not.toContain("0,000001");
    expect(document.body.textContent).not.toContain("0.000001");
    expect(screen.getAllByText("indisponible").length).toBeGreaterThan(0);
    expect(screen.getByTestId("signal-validity")).toHaveTextContent("TP/SL indisponible car donnée manquante");
  });

  it("bloque l'affichage partiel quand l'entrée est invalide", () => {
    render(
      <SignalCard signal={{ ...base, entryPrice: PLACEHOLDER_PRICE } as unknown as Signal} snapshot={null} now={NOW} />,
    );
    expect(screen.getByTestId("signal-plan-blocked")).toBeInTheDocument();
    expect(screen.queryByText("Take profit")).not.toBeInTheDocument();
  });

  it("affiche le badge « Ordre simulé créé » quand la référence arrive", () => {
    render(<SignalCard signal={{ ...base, simulatedOrderId: "SIM-1" } as unknown as Signal} snapshot={null} now={NOW} />);
    expect(screen.getByText("Ordre simulé créé")).toBeInTheDocument();
    expect(screen.getByText("Simulé")).toBeInTheDocument();
  });
});