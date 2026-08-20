// Panneau d'audit : expose au cockpit les valeurs réellement lues dans
// binance-pairs.json (source de configuration prioritaire au runtime).

import { Panel, Pill, TechnicalDetails } from "@/components/cockpit/primitives";
import {
  BINANCE_CONFIG,
  CONFIG_DIAGNOSTICS,
  CONFIGURED_PAIRS,
  limitsForPair,
  liquidityForPair,
} from "@/lib/domain/pair-config";

export function JsonConfigAudit() {
  const pairs = CONFIGURED_PAIRS.map((pair) => ({
    pair,
    config: BINANCE_CONFIG.pairConfigs[pair]!,
    limits: limitsForPair(pair),
    liquidity: liquidityForPair(pair),
  }));
  const issues = CONFIG_DIAGNOSTICS.errors;
  return (
    <Panel
      title="Configuration JSON (prioritaire)"
      subtitle="Valeurs chargées depuis binance-pairs.json et appliquées au moteur avant toute valeur en base."
      action={
        <Pill tone={issues.length === 0 ? "success" : "warning"} dot>
          {issues.length === 0
            ? `${CONFIGURED_PAIRS.length} paires · source ${CONFIG_DIAGNOSTICS.source}`
            : `${issues.length} anomalie(s)`}
        </Pill>
      }
    >
      {issues.length > 0 ? (
        <ul className="mb-3 space-y-1 text-xs text-destructive">
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-2">Paire</th>
              <th>État</th>
              <th>Stratégies</th>
              <th>Exposition max</th>
              <th>Spread max</th>
              <th>Vol. 1m min</th>
              <th>Profit min</th>
            </tr>
          </thead>
          <tbody>
            {pairs.map((row) => (
              <tr key={row.pair} className="border-t border-border/50">
                <td className="py-2 font-medium">{row.pair}</td>
                <td>
                  <Pill tone={row.config.enabled ? "success" : "neutral"}>
                    {row.config.enabled ? "activée" : "désactivée"}
                  </Pill>
                </td>
                <td className="text-muted-foreground">{row.config.strategies.join(", ") || "—"}</td>
                <td className="tabular-nums">{row.limits.maxExposurePct} %</td>
                <td className="tabular-nums">{row.liquidity.maxSpreadPct} %</td>
                <td className="tabular-nums">{Math.round(row.liquidity.minQuoteVolume1mUsd)}</td>
                <td className="tabular-nums">{row.limits.profitabilityMinUsd}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <TechnicalDetails label="JSON brut chargé au runtime">
        <pre className="overflow-x-auto whitespace-pre-wrap">{JSON.stringify(BINANCE_CONFIG, null, 2)}</pre>
      </TechnicalDetails>
    </Panel>
  );
}
