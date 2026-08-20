/**
 * Test d'intégration « fraîcheur par tick » : la card Signaux doit toujours
 * refléter le dernier snapshot moteur (prix courant + horodatage), jamais un
 * tick précédent ni une valeur calculée localement.
 */

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SignalCard } from "./SignalCard";
import type { Signal } from "@/lib/domain/types";

const base = {
  id: "SIG-TICK",
  createdAt: "2026-08-01T21:00:00.000Z",
  internalSymbol: "ETH-USDC",
  providerSymbol: "ETH-USDC",
  strategyId: "swift",
  strategyName: "Swift",
  direction: "long",
  entryPrice: 3000,
  takeProfit: 3018,
  stopLoss: 2988,
  currentPrice: 3001,
  targetPrice: 3012,
  confidence: 70,
  expectedDurationMin: 10,
  maxDurationMin: 15,
  simulated: true,
  simulatedOrderId: null,
  notionalUsd: 100,
  status: "confirmed",
  rejectionType: null,
  rejectionReason: null,
  environment: "simulation",
  capitalSnapshotUsd: 1000,
  simulatedPnlUsd: 0.4,
  signalStatus: "approved_for_simulation",
  regime: "NEUTRAL",
  score: 70,
  grossPnlUsd: 0.7,
  tpExtended: false,
} as unknown as Signal;

const TICKS = [
  { price: 3005.5, updatedAt: "2026-08-01T21:00:05.000Z", now: "2026-08-01T21:00:07.000Z", age: "2s" },
  { price: 3011.25, updatedAt: "2026-08-01T21:00:20.000Z", now: "2026-08-01T21:00:24.000Z", age: "4s" },
  { price: 2997.75, updatedAt: "2026-08-01T21:00:35.000Z", now: "2026-08-01T21:00:36.000Z", age: "1s" },
];

describe("SignalCard — synchronisation par tick moteur", () => {
  it("affiche à chaque tick le prix et l'horodatage du snapshot le plus récent", () => {
    const { rerender } = render(
      <SignalCard signal={base} snapshot={{ price: TICKS[0]!.price, updatedAt: TICKS[0]!.updatedAt }} now={Date.parse(TICKS[0]!.now)} />,
    );

    for (const tick of TICKS) {
      rerender(
        <SignalCard
          signal={{ ...base, currentPrice: 1234 } as unknown as Signal}
          snapshot={{ price: tick.price, updatedAt: tick.updatedAt }}
          now={Date.parse(tick.now)}
        />,
      );
      expect(screen.getByTestId("signal-freshness")).toHaveTextContent(`rafraîchi à ${tick.age}`);
      // Le prix courant vient du snapshot moteur, pas du champ figé du signal.
      const body = (document.body.textContent ?? "").replace(/[\s\u202f\u00a0]/g, "");
      expect(body).toContain(String(Math.trunc(tick.price)));
      expect(body).not.toContain("1234");
    }
  });

  it("garde le targetPrice du moteur et ne le recalcule pas depuis le tick", () => {
    render(
      <SignalCard
        signal={{ ...base, targetPrice: 3012 } as unknown as Signal}
        snapshot={{ price: 3050, updatedAt: "2026-08-01T21:00:10.000Z" }}
        now={Date.parse("2026-08-01T21:00:13.000Z")}
      />,
    );
    expect(screen.getByTestId("signal-freshness")).toHaveTextContent("rafraîchi à 3s");
    expect((document.body.textContent ?? "").replace(/[\s\u202f\u00a0]/g, "")).toContain("3012");
  });

  it("bascule sur « rafraîchissement indisponible » quand le moteur ne fournit pas d'horodatage", () => {
    render(
      <SignalCard
        signal={{ ...base, createdAt: null } as unknown as Signal}
        snapshot={{ price: 3005, updatedAt: null }}
        now={Date.parse("2026-08-01T21:00:13.000Z")}
      />,
    );
    expect(screen.getByTestId("signal-freshness")).toHaveTextContent("rafraîchissement indisponible");
  });
});
