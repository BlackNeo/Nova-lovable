import { useEffect, useState } from "react";

import { Panel, Pill } from "@/components/cockpit/primitives";
import {
  AUTO_FAVORED_STORAGE_KEY,
  DEFAULT_AUTO_FAVORED_PROFILE,
  isAutoFavoredProfileComplete,
  normalizeAutoFavoredProfile,
  type AutoFavoredProfile,
} from "@/lib/domain/copilot-offer";

/**
 * Toggle "Mode auto pour favored" — désactivé par défaut.
 * Tant que le profil de risque n'est pas complet ET branché côté moteur,
 * les recommandations restent en mode conseil uniquement.
 */
export function AutoFavoredCard() {
  const [profile, setProfile] = useState<AutoFavoredProfile>(DEFAULT_AUTO_FAVORED_PROFILE);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(AUTO_FAVORED_STORAGE_KEY);
      if (raw) setProfile(normalizeAutoFavoredProfile(JSON.parse(raw)));
    } catch {
      /* configuration locale illisible : profil par défaut (désactivé) */
    }
  }, []);

  function patch(next: Partial<AutoFavoredProfile>) {
    const merged = normalizeAutoFavoredProfile({ ...profile, ...next });
    setProfile(merged);
    try {
      localStorage.setItem(AUTO_FAVORED_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      /* stockage indisponible : le choix reste actif pour la session */
    }
  }

  const complete = isAutoFavoredProfileComplete(profile);

  return (
    <Panel
      title="Mode auto pour favored"
      subtitle="Exécution automatique des recommandations Co-pilot sur les paires favored. Désactivé par défaut."
      action={
        <Pill tone={profile.enabled && complete ? "warning" : "neutral"} dot>
          {profile.enabled ? (complete ? "Profil armé" : "Profil incomplet") : "Désactivé"}
        </Pill>
      }
    >
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={profile.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        Autoriser l'exécution automatique des offres favored
      </label>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <NumberField
          label="Taille max auto (USD)"
          value={profile.maxNotionalUsd}
          onChange={(v) => patch({ maxNotionalUsd: v })}
        />
        <NumberField
          label="Marge de confiance (+pts)"
          value={profile.extraConfidence}
          onChange={(v) => patch({ extraConfidence: v })}
        />
        <NumberField
          label="Exécutions max / heure"
          value={profile.maxExecutionsPerHour}
          onChange={(v) => patch({ maxExecutionsPerHour: v })}
        />
      </div>

      <p className="mt-3 text-xs text-muted-foreground">
        Le moteur n'exécute rien automatiquement tant que le profil de risque n'est pas complet et activé côté serveur :
        chaque offre reste une recommandation à valider manuellement.
      </p>
    </Panel>
  );
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  return (
    <label className="text-xs">
      <span className="text-muted-foreground">{label}</span>
      <input
        type="number"
        min={0}
        value={value ?? ""}
        placeholder="non défini"
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        className="mt-1 w-full rounded-lg border border-border/60 bg-background px-2 py-1.5 text-sm"
      />
    </label>
  );
}