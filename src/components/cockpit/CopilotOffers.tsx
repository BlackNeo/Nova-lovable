import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Lightbulb } from "lucide-react";
import { toast } from "sonner";

import { EmptyState, Panel, Pill } from "@/components/cockpit/primitives";
import { Button } from "@/components/ui/button";
import {
  dismissCopilotOffer,
  executeCopilotOffer,
  listCopilotOffers,
} from "@/lib/copilot-offers.functions";
import { isOfferExpired, softPassLabel, type CopilotOffer } from "@/lib/domain/copilot-offer";
import { usd } from "@/lib/format";

/**
 * Recommandations Co-pilot (mode "offer") : conseil actionnable, jamais
 * exécuté automatiquement tant que le mode auto favored n'est pas configuré.
 */
export function CopilotOffers({ limit = 6 }: { limit?: number }) {
  const queryClient = useQueryClient();
  const fetchOffers = useServerFn(listCopilotOffers);
  const execute = useServerFn(executeCopilotOffer);
  const dismiss = useServerFn(dismissCopilotOffer);

  const { data, isLoading } = useQuery({
    queryKey: ["copilot-offers", limit],
    queryFn: () => fetchOffers({ data: { limit } }),
    refetchInterval: 20_000,
  });

  const executeMutation = useMutation({
    mutationFn: (id: string) => execute({ data: { id } }),
    onSuccess: (result) => {
      toast[result.ok ? "success" : "error"](result.message);
      void queryClient.invalidateQueries({ queryKey: ["copilot-offers"] });
    },
    onError: () => toast.error("Exécution impossible."),
  });
  const dismissMutation = useMutation({
    mutationFn: (id: string) => dismiss({ data: { id } }),
    onSuccess: () => {
      toast.success("Recommandation ignorée.");
      void queryClient.invalidateQueries({ queryKey: ["copilot-offers"] });
    },
  });

  const offers = data ?? [];
  const pending = offers.filter((o) => o.status === "pending" && !isOfferExpired(o));

  return (
    <Panel
      title="Recommandations Co-pilot"
      subtitle="Setups repêchés en soft-pass : à exécuter ou à ignorer manuellement."
      action={
        <Pill tone={pending.length > 0 ? "warning" : "neutral"} dot>
          {pending.length} en attente
        </Pill>
      }
    >
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Chargement des recommandations…</p>
      ) : pending.length === 0 ? (
        <EmptyState
          title="Aucune recommandation en attente"
          description="Le Co-pilot proposera ici les setups repêchés en soft-pass (mode conseil)."
        />
      ) : (
        <div className="grid gap-3">
          {pending.map((offer) => (
            <OfferCard
              key={offer.id}
              offer={offer}
              busy={executeMutation.isPending || dismissMutation.isPending}
              onExecute={() => executeMutation.mutate(offer.id)}
              onDismiss={() => dismissMutation.mutate(offer.id)}
            />
          ))}
        </div>
      )}
    </Panel>
  );
}

function OfferCard({
  offer,
  busy,
  onExecute,
  onDismiss,
}: {
  offer: CopilotOffer;
  busy: boolean;
  onExecute: () => void;
  onDismiss: () => void;
}) {
  const confidenceOk = offer.confidence >= offer.requiredConfidence;
  return (
    <article className="rounded-xl border border-border/60 bg-card/60 p-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Lightbulb className="size-4 text-warning" />
          <span className="font-semibold">{offer.pair}</span>
          <span className="text-xs text-muted-foreground">{offer.strategy}</span>
          <Pill tone="neutral">{offer.regime ?? "NEUTRAL"}</Pill>
        </div>
        <Pill tone="warning">Conseil — non exécuté</Pill>
      </header>

      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <Metric label="Gain net attendu" value={usd(offer.expectedNetPnlUsd)} />
        <Metric
          label="Confiance / seuil"
          value={`${offer.confidence} / ${offer.requiredConfidence}`}
          tone={confidenceOk ? "ok" : "warn"}
        />
        <Metric label="Taille proposée" value={usd(offer.notionalUsd)} />
        <Metric label="Prix d'entrée" value={offer.entryPrice.toLocaleString("fr-FR")} />
      </dl>

      {offer.softPassed.length > 0 ? (
        <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
          {offer.softPassed.map((code) => (
            <li key={code}>• {softPassLabel(code)}</li>
          ))}
        </ul>
      ) : null}
      {offer.copilotReason ? <p className="mt-2 text-xs text-muted-foreground">{offer.copilotReason}</p> : null}

      <footer className="mt-3 flex gap-2">
        <Button size="sm" disabled={busy} onClick={onExecute}>
          Exécuter
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onDismiss}>
          Ignorer
        </Button>
      </footer>
    </article>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: "ok" | "warn" }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={tone === "warn" ? "font-medium text-warning" : "font-medium"}>{value}</dd>
    </div>
  );
}