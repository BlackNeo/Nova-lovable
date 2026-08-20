import { Panel, Pill, TechnicalDetails } from "@/components/cockpit/primitives";
import { REJECTION_LABELS } from "@/lib/domain/store";
import { REGIME_LABELS, pairLabel } from "@/lib/domain/regime";
import { buildSignalView, freshnessLabel } from "@/lib/domain/signal-view";
import { priceOrNA, time, usd } from "@/lib/format";
import type { Signal } from "@/lib/domain/types";

export interface SignalCardProps {
  signal: Signal;
  snapshot?: { price?: number | null; updatedAt?: string | null } | null | undefined;
  onPreview?: ((signal: Signal) => void) | undefined;
  now?: number | undefined;
}

export function SignalCard({ signal: s, snapshot, onPreview, now }: SignalCardProps) {
  const view = buildSignalView(s, snapshot, now);

  return (
    <Panel className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-display text-lg font-semibold">
            {pairLabel(s.providerSymbol)}{" "}
            <span className="text-xs font-normal text-muted-foreground">{s.providerSymbol}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            {s.strategyName} · {time(s.createdAt)}
          </p>
          <p className="text-[11px] text-muted-foreground" data-testid="signal-freshness">
            {freshnessLabel(view.ageSeconds)}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          {view.badges.map((badge) => (
            <Pill key={badge.label} tone={badge.tone}>
              {badge.label}
            </Pill>
          ))}
          {s.regime ? (
            <Pill
              tone={s.regime.startsWith("BULL") ? "success" : s.regime.startsWith("BEAR") ? "danger" : "neutral"}
            >
              {REGIME_LABELS[s.regime as keyof typeof REGIME_LABELS] ?? s.regime}
            </Pill>
          ) : null}
          <Pill tone={s.direction === "long" ? "success" : "danger"} dot>
            {s.direction === "long" ? "Position acheteuse" : "Position vendeuse"}
          </Pill>
          {s.status === "rejected" && s.rejectionType ? (
            <Pill tone="warning">{REJECTION_LABELS[s.rejectionType]}</Pill>
          ) : null}
        </div>
      </div>

      {view.planUsable ? (
        <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          <Cell label="Prix d'entrée" value={priceOrNA(view.entryPrice)} />
          <Cell label="Prix actuel" value={priceOrNA(view.currentPrice)} />
          <Cell label="Objectif attendu" value={priceOrNA(view.targetPrice)} />
          <Cell
            label="Take profit"
            value={priceOrNA(view.takeProfit)}
            tone={view.takeProfit ? (s.direction === "long" ? "up" : "down") : "muted"}
          />
          <Cell
            label="Stop loss"
            value={priceOrNA(view.stopLoss)}
            tone={view.stopLoss ? (s.direction === "long" ? "down" : "up") : "muted"}
          />
          <Cell label="Confiance" value={`${s.confidence} %`} />
        </div>
      ) : (
        <p
          className="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
          data-testid="signal-plan-blocked"
        >
          Niveaux indisponibles : le moteur n'a pas fourni de prix d'entrée ou d'objectif valides pour ce tick.
        </p>
      )}

      {view.validityIssues.length ? (
        <ul className="space-y-1 rounded-lg bg-warning/10 px-3 py-2 text-[11px] text-warning" data-testid="signal-validity">
          {view.validityIssues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      ) : null}

      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
        <Cell
          label="Régime"
          value={REGIME_LABELS[s.regime as keyof typeof REGIME_LABELS] ?? s.regime ?? "indisponible"}
        />
        <Cell label="Durée estimée" value={s.expectedDurationMin ? `~${s.expectedDurationMin} min` : "indisponible"} />
        <Cell label="Durée maximale" value={s.maxDurationMin ? `${s.maxDurationMin} min` : "indisponible"} />
      </div>

      {s.rejectionReason ? (
        <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">{s.rejectionReason}</p>
      ) : view.planUsable ? (
        <div className="flex items-center justify-between rounded-lg bg-success/10 px-3 py-2 text-xs text-success">
          <span>Montant proposé : {usd(s.notionalUsd)}</span>
          {onPreview ? (
            <button onClick={() => onPreview(s)} className="rounded-md bg-success/20 px-2 py-1 font-medium">
              Prévisualiser l'ordre
            </button>
          ) : null}
        </div>
      ) : null}

      <TechnicalDetails>
        <div>id = {s.id}</div>
        <div>regime = {s.regime ?? "—"}</div>
        <div>score = {s.score ?? "—"}</div>
        <div>tpExtended = {String(s.tpExtended ?? false)}</div>
        <div>simulatedOrderId = {s.simulatedOrderId ?? "—"}</div>
        <div>signalStatus = {s.signalStatus ?? "—"}</div>
        <div>refreshedAt = {view.refreshedAt ?? "—"}</div>
        <div>internalSymbol = {s.internalSymbol}</div>
        <div>providerSymbol = {s.providerSymbol}</div>
        <div>notionalUsd = {s.notionalUsd}</div>
        <div>capitalSnapshotUsd = {s.capitalSnapshotUsd}</div>
        <div>environment = {s.environment}</div>
      </TechnicalDetails>
    </Panel>
  );
}

function Cell({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "up" | "down" | "muted";
}) {
  const toneClass =
    tone === "up"
      ? "text-success"
      : tone === "down"
        ? "text-destructive"
        : tone === "muted"
          ? "text-muted-foreground"
          : "";
  return (
    <div className="rounded-lg bg-surface-2/60 px-3 py-2">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={`font-medium tabular-nums ${toneClass}`}>{value}</p>
    </div>
  );
}