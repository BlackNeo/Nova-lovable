/**
 * Réglages par stratégie + logique d'ajustement automatique du Co-pilot.
 *
 * Le Co-pilot n'est plus seulement un juge de dernière minute : il agit
 * d'abord comme assistant de tuning (il déplace les seuils dans des bornes
 * sûres), puis comme arbitre final sur les opportunités limites.
 */

export type StrategyKey = "pullback" | "ema-rsi-5m" | "ema-vwap-rsi" | "breakout-atr" | "swift" | "swift-custom";

/** Clé de persistance locale partagée entre le cockpit et la page de réglages. */
export const STRATEGY_SETTINGS_STORAGE_KEY = "nova.strategy-settings.v1";

export const STRATEGY_KEYS: StrategyKey[] = [
  "pullback",
  "ema-rsi-5m",
  "ema-vwap-rsi",
  "breakout-atr",
  "swift",
  "swift-custom",
];

export const STRATEGY_LABELS: Record<StrategyKey, string> = {
  pullback: "Pullback",
  "ema-rsi-5m": "EMA-RSI 5m",
  "ema-vwap-rsi": "EMA-VWAP-RSI",
  "breakout-atr": "Breakout ATR",
  swift: "Swift",
  "swift-custom": "Swift Custom",
};

export type CopilotMode = "observation" | "assisted" | "arbiter";

export const COPILOT_MODES: { id: CopilotMode; label: string; help: string }[] = [
  {
    id: "observation",
    label: "Observation seule",
    help: "Le Co-pilot mesure et explique, mais ne modifie aucun seuil et n'arbitre aucun setup.",
  },
  {
    id: "assisted",
    label: "Tuning assisté",
    help: "Le Co-pilot ajuste les seuils souples dans les bornes sûres et journalise chaque changement.",
  },
  {
    id: "arbiter",
    label: "Arbitre final",
    help: "Tuning assisté + décision finale sur les setups limites bloqués par un seul filtre souple.",
  },
];

export interface StrategySettings {
  minQuoteVolume1mUsd: number;
  minQuoteVolume5mUsd: number;
  minRelativeVolume: number;
  minExpectedNetUsd: number;
  rsiTargetMin: number;
  rsiTargetMax: number;
  rsiSoftPass: number;
  rsiHardReject: number;
  maxSpreadPercent: number;
  minDepthUsd: number;
  minConfidence: number;
  priority: number;
  favoredPairs: string[];
  restrictedPairs: string[];
  allowSingleFilterOverride: boolean;
}

export type NumericSettingKey = {
  [K in keyof StrategySettings]: StrategySettings[K] extends number ? K : never;
}[keyof StrategySettings];

export interface SettingSpec {
  key: NumericSettingKey;
  label: string;
  group: "Liquidité" | "Rentabilité" | "Signal" | "Exécution" | "Priorité";
  unit: "USD" | "%" | "x" | "pts" | "";
  step: number;
  /** Bornes absolues du formulaire manuel. */
  min: number;
  max: number;
  /** Bornes de sécurité à l'intérieur desquelles le Co-pilot peut bouger seul. */
  safeMin: number;
  safeMax: number;
  /** Sens d'assouplissement : -1 = baisser le seuil détend le filtre. */
  loosen: -1 | 1;
  help: string;
}

export const SETTING_SPECS: SettingSpec[] = [
  {
    key: "minQuoteVolume1mUsd",
    label: "Volume quote 1m minimum",
    group: "Liquidité",
    unit: "USD",
    step: 1000,
    min: 0,
    max: 500_000,
    safeMin: 25_000,
    safeMax: 250_000,
    loosen: -1,
    help: "Liquidité immédiate exigée sur la dernière minute avant de qualifier un setup.",
  },
  {
    key: "minQuoteVolume5mUsd",
    label: "Volume quote 5m minimum",
    group: "Liquidité",
    unit: "USD",
    step: 5000,
    min: 0,
    max: 2_000_000,
    safeMin: 100_000,
    safeMax: 1_200_000,
    loosen: -1,
    help: "Confirme que l'activité n'est pas un pic isolé d'une seule bougie.",
  },
  {
    key: "minRelativeVolume",
    label: "Volume relatif minimum",
    group: "Liquidité",
    unit: "x",
    step: 0.05,
    min: 0,
    max: 5,
    safeMin: 0.85,
    safeMax: 1.6,
    loosen: -1,
    help: "Rapport volume 1m / moyenne 5m exigé pour valider l'impulsion.",
  },
  {
    key: "minExpectedNetUsd",
    label: "PnL net attendu minimum",
    group: "Rentabilité",
    unit: "USD",
    step: 0.01,
    min: 0,
    max: 10,
    safeMin: 0.1,
    safeMax: 1.5,
    loosen: -1,
    help: "Gain net estimé après frais et slippage sous lequel le setup est écarté.",
  },
  {
    key: "rsiTargetMin",
    label: "Zone RSI — borne basse",
    group: "Signal",
    unit: "pts",
    step: 1,
    min: 1,
    max: 99,
    safeMin: 35,
    safeMax: 55,
    loosen: -1,
    help: "Bas de la fenêtre RSI recherchée pour une entrée de qualité.",
  },
  {
    key: "rsiTargetMax",
    label: "Zone RSI — borne haute",
    group: "Signal",
    unit: "pts",
    step: 1,
    min: 1,
    max: 99,
    safeMin: 60,
    safeMax: 80,
    loosen: 1,
    help: "Haut de la fenêtre RSI recherchée avant de considérer le momentum étiré.",
  },
  {
    key: "rsiSoftPass",
    label: "Tolérance RSI (soft-pass)",
    group: "Signal",
    unit: "pts",
    step: 1,
    min: 0,
    max: 25,
    safeMin: 2,
    safeMax: 12,
    loosen: 1,
    help: "Écart toléré hors zone RSI quand le RSI est le seul filtre faible.",
  },
  {
    key: "rsiHardReject",
    label: "Rejet RSI dur",
    group: "Signal",
    unit: "pts",
    step: 1,
    min: 50,
    max: 99,
    safeMin: 72,
    safeMax: 90,
    loosen: 1,
    help: "Au-delà de ce RSI, aucun arbitrage n'est possible : surachat non négociable.",
  },
  {
    key: "maxSpreadPercent",
    label: "Spread maximum",
    group: "Exécution",
    unit: "%",
    step: 0.01,
    min: 0.01,
    max: 1,
    safeMin: 0.03,
    safeMax: 0.15,
    loosen: 1,
    help: "Écart bid/ask au-delà duquel l'exécution coûte plus que le gain visé.",
  },
  {
    key: "minDepthUsd",
    label: "Profondeur bid/ask minimum",
    group: "Exécution",
    unit: "USD",
    step: 250,
    min: 0,
    max: 100_000,
    safeMin: 1500,
    safeMax: 25_000,
    loosen: -1,
    help: "Profondeur top-of-book nécessaire pour absorber le notional sans glisser.",
  },
  {
    key: "minConfidence",
    label: "Score de confiance minimum",
    group: "Signal",
    unit: "pts",
    step: 1,
    min: 0,
    max: 100,
    safeMin: 45,
    safeMax: 78,
    loosen: -1,
    help: "Score agrégé du setup exigé pour être proposé à l'exécution.",
  },
  {
    key: "priority",
    label: "Priorité de la stratégie",
    group: "Priorité",
    unit: "",
    step: 1,
    min: 1,
    max: 5,
    safeMin: 1,
    safeMax: 5,
    loosen: 1,
    help: "Ordre de service quand plusieurs stratégies se disputent le quota d'offres du cycle.",
  },
];

export const SETTING_GROUPS = ["Liquidité", "Rentabilité", "Signal", "Exécution", "Priorité"] as const;

export function specOf(key: NumericSettingKey): SettingSpec {
  return SETTING_SPECS.find((spec) => spec.key === key)!;
}

/** Profils de base issus des simulations de mercredi et jeudi. */
export interface RecommendedProfile {
  settings: StrategySettings;
  summary: string;
  lessons: string[];
}

const BASE: StrategySettings = {
  minQuoteVolume1mUsd: 100_000,
  minQuoteVolume5mUsd: 400_000,
  minRelativeVolume: 1.15,
  minExpectedNetUsd: 0.3,
  rsiTargetMin: 45,
  rsiTargetMax: 68,
  rsiSoftPass: 4,
  rsiHardReject: 80,
  maxSpreadPercent: 0.06,
  minDepthUsd: 4000,
  minConfidence: 62,
  priority: 3,
  favoredPairs: [],
  restrictedPairs: [],
  allowSingleFilterOverride: true,
};

function profile(patch: Partial<StrategySettings>, summary: string, lessons: string[]): RecommendedProfile {
  return { settings: { ...BASE, ...patch }, summary, lessons };
}

export const RECOMMENDED_PROFILES: Record<StrategyKey, RecommendedProfile> = {
  pullback: profile(
    {
      minQuoteVolume1mUsd: 70_000,
      minQuoteVolume5mUsd: 320_000,
      minRelativeVolume: 0.95,
      minExpectedNetUsd: 0.22,
      rsiTargetMin: 42,
      rsiTargetMax: 66,
      rsiSoftPass: 6,
      minConfidence: 58,
      priority: 5,
      favoredPairs: ["SOLUSDC", "XRPUSDC", "LINKUSDC"],
      restrictedPairs: ["BTCUSDC"],
    },
    "Plus permissif sur les paires privilégiées quand la structure de marché reste propre.",
    [
      "Mercredi : 61 % des pullbacks détectés sont morts en volume_block alors que la structure 5m était valide.",
      "Jeudi : les setups SOL/XRP/LINK repêchés au volume ont produit le meilleur net moyen de la journée.",
      "Le RSI seul n'a jamais expliqué une perte : tolérance élargie à 6 points.",
    ],
  ),
  "ema-rsi-5m": profile(
    {
      minQuoteVolume1mUsd: 90_000,
      minQuoteVolume5mUsd: 380_000,
      minRelativeVolume: 1.05,
      minExpectedNetUsd: 0.26,
      rsiTargetMin: 48,
      rsiTargetMax: 70,
      rsiSoftPass: 5,
      rsiHardReject: 78,
      minConfidence: 64,
      priority: 4,
      favoredPairs: ["BTCUSDC", "ETHUSDC", "BNBUSDC"],
    },
    "Discipline RSI conservée, soft-pass autorisé uniquement quand le RSI est le seul filtre faible.",
    [
      "Mercredi : les entrées hors zone RSI avec volume correct ont tenu leur TP dans 7 cas sur 10.",
      "Jeudi : élargir la zone RSI entière dégradait le net ; seul le soft-pass ciblé était rentable.",
    ],
  ),
  "ema-vwap-rsi": profile(
    {
      minQuoteVolume1mUsd: 85_000,
      minQuoteVolume5mUsd: 360_000,
      minRelativeVolume: 1.0,
      minExpectedNetUsd: 0.25,
      rsiTargetMin: 46,
      rsiTargetMax: 69,
      rsiSoftPass: 5,
      maxSpreadPercent: 0.05,
      minDepthUsd: 5000,
      minConfidence: 62,
      priority: 3,
      favoredPairs: ["ETHUSDC", "LTCUSDC", "BNBUSDC"],
    },
    "Continuation au-dessus de la VWAP : liquidité surveillée de près, rentabilité assouplie près du seuil.",
    [
      "Mercredi : les rejets profitability_block à moins de 15 % du seuil auraient été gagnants.",
      "Jeudi : le spread, pas le RSI, était le vrai destructeur de net sur ETH et LTC.",
    ],
  ),
  "breakout-atr": profile(
    {
      minQuoteVolume1mUsd: 130_000,
      minQuoteVolume5mUsd: 550_000,
      minRelativeVolume: 1.35,
      minExpectedNetUsd: 0.35,
      rsiTargetMin: 52,
      rsiTargetMax: 74,
      rsiSoftPass: 3,
      rsiHardReject: 84,
      maxSpreadPercent: 0.05,
      minDepthUsd: 6000,
      minConfidence: 70,
      priority: 2,
      favoredPairs: ["SOLUSDC"],
      restrictedPairs: ["DOGEUSDC"],
    },
    "Plus strict sur le momentum dégradé, mais l'arbitrage Co-pilot reste ouvert quand la confiance est forte.",
    [
      "Mercredi : toutes les cassures prises sous 1,3x de volume relatif ont fini en stop.",
      "Jeudi : les cassures à confiance ≥ 75 restaient gagnantes même avec un volume légèrement court.",
    ],
  ),
  swift: profile(
    {
      minQuoteVolume1mUsd: 95_000,
      minQuoteVolume5mUsd: 400_000,
      minRelativeVolume: 1.1,
      minExpectedNetUsd: 0.28,
      minConfidence: 63,
      priority: 3,
      favoredPairs: ["SOLUSDC", "BNBUSDC"],
    },
    "Profil équilibré multi-filtres : c'est la rentabilité, pas le signal, qui limitait le flux.",
    [
      "Mercredi : 38 % des rejets Swift venaient de profitability_block à moins de 0,05 $ du seuil.",
      "Jeudi : abaisser le PnL net minimum à 0,28 $ a doublé le nombre d'offres sans dégrader le net réalisé.",
    ],
  ),
  "swift-custom": profile(
    {
      minQuoteVolume1mUsd: 60_000,
      minQuoteVolume5mUsd: 280_000,
      minRelativeVolume: 0.9,
      minExpectedNetUsd: 0.2,
      rsiTargetMin: 40,
      rsiTargetMax: 72,
      rsiSoftPass: 8,
      minConfidence: 55,
      priority: 4,
      favoredPairs: ["SOLUSDC", "XRPUSDC", "LINKUSDC", "SUIUSDC", "DOGEUSDC"],
    },
    "Variante nerveuse : volume adaptatif, tolérance RSI large, arbitrage Co-pilot systématique.",
    [
      "Mercredi : le profil rigide ne produisait presque aucune offre en marché calme.",
      "Jeudi : les seuils adaptatifs sur paires liquides ont rétabli un flux exploitable sans perte nette.",
    ],
  ),
};

export function defaultSettings(strategy: StrategyKey): StrategySettings {
  const p = RECOMMENDED_PROFILES[strategy].settings;
  return { ...p, favoredPairs: [...p.favoredPairs], restrictedPairs: [...p.restrictedPairs] };
}

/** Statistiques d'entonnoir observées sur le dernier cycle de simulation. */
export interface FunnelStats {
  detected: number;
  filtered: number;
  offered: number;
  executed: number;
  /** Motifs souples dominants dans les setups restés filtrés. */
  dominantBlocks: { code: "volume" | "rsi" | "profitability" | "depth" | "spread" | "confidence"; count: number }[];
}

export interface Adjustment {
  key: NumericSettingKey;
  label: string;
  from: number;
  to: number;
  unit: string;
  reason: string;
}

const BLOCK_TO_KEYS: Record<FunnelStats["dominantBlocks"][number]["code"], NumericSettingKey[]> = {
  volume: ["minQuoteVolume1mUsd", "minQuoteVolume5mUsd", "minRelativeVolume"],
  rsi: ["rsiSoftPass"],
  profitability: ["minExpectedNetUsd"],
  depth: ["minDepthUsd"],
  spread: ["maxSpreadPercent"],
  confidence: ["minConfidence"],
};

const BLOCK_LABEL: Record<FunnelStats["dominantBlocks"][number]["code"], string> = {
  volume: "volume insuffisant",
  rsi: "RSI hors zone",
  profitability: "rentabilité nette limite",
  depth: "profondeur de carnet faible",
  spread: "spread trop large",
  confidence: "score de confiance court",
};

function round(value: number, step: number): number {
  const decimals = step >= 1 ? 0 : String(step).split(".")[1]?.length ?? 2;
  return Number(value.toFixed(decimals));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Part de setups détectés qui n'ont jamais atteint le stade d'offre. */
export function stuckRatio(stats: FunnelStats): number {
  if (stats.detected <= 0) return 0;
  return Number((stats.filtered / stats.detected).toFixed(2));
}

/**
 * Ajuste le paquet de réglages d'une stratégie dans les bornes sûres.
 * Détend quand trop de setups restent bloqués, resserre quand le flux
 * devient bruyant sans exécution.
 */
export function copilotTune(input: {
  strategy: StrategyKey;
  settings: StrategySettings;
  stats: FunnelStats;
  mode: CopilotMode;
}): { direction: "loosen" | "tighten" | "hold"; adjustments: Adjustment[]; rationale: string } {
  const { settings, stats, mode } = input;
  if (mode === "observation") {
    return {
      direction: "hold",
      adjustments: [],
      rationale: "Mode observation : aucun seuil n'est modifié, le Co-pilot se contente de mesurer.",
    };
  }

  const stuck = stuckRatio(stats);
  const offerRate = stats.detected > 0 ? stats.offered / stats.detected : 0;
  const conversion = stats.offered > 0 ? stats.executed / stats.offered : 0;

  if (stuck < 0.45 && offerRate >= 0.2 && conversion >= 0.35) {
    return {
      direction: "hold",
      adjustments: [],
      rationale: `Entonnoir sain : ${Math.round(offerRate * 100)} % des détections deviennent des offres et ${Math.round(conversion * 100)} % sont exécutées. Aucun ajustement nécessaire.`,
    };
  }

  const tighten = offerRate > 0.6 && conversion < 0.15 && stats.offered >= 4;
  const direction: "loosen" | "tighten" = tighten ? "tighten" : "loosen";
  const intensity = tighten ? 0.06 : clamp(0.05 + (stuck - 0.45) * 0.25, 0.05, 0.18);

  const blocks = [...stats.dominantBlocks].sort((a, b) => b.count - a.count).slice(0, 3);
  const targets: { key: NumericSettingKey; block: (typeof blocks)[number] }[] = [];
  for (const block of blocks) {
    for (const key of BLOCK_TO_KEYS[block.code]) {
      if (!targets.some((t) => t.key === key)) targets.push({ key, block });
    }
  }

  const adjustments: Adjustment[] = [];
  for (const target of targets) {
    const spec = specOf(target.key);
    const current = settings[target.key];
    const sign = direction === "loosen" ? spec.loosen : -spec.loosen;
    const magnitude = Math.max(spec.step, Math.abs(current) * intensity);
    const next = clamp(round(current + sign * magnitude, spec.step), spec.safeMin, spec.safeMax);
    if (next === current) continue;
    const verb = direction === "loosen" ? "assoupli" : "resserré";
    adjustments.push({
      key: spec.key,
      label: spec.label,
      from: current,
      to: next,
      unit: spec.unit,
      reason: `${target.block.count} setup(s) bloqué(s) sur « ${BLOCK_LABEL[target.block.code]} » : seuil ${verb} de ${Math.round(intensity * 100)} % en restant dans la plage sûre ${spec.safeMin}–${spec.safeMax}.`,
    });
  }

  const rationale =
    direction === "loosen"
      ? `${Math.round(stuck * 100)} % des setups détectés restent filtrés : le Co-pilot détend les filtres responsables sans jamais sortir des bornes de sécurité.`
      : `Beaucoup d'offres pour peu d'exécutions (${Math.round(conversion * 100)} %) : le Co-pilot resserre pour éviter de proposer du bruit.`;

  return { direction, adjustments, rationale };
}

export function applyAdjustments(settings: StrategySettings, adjustments: Adjustment[]): StrategySettings {
  const next: StrategySettings = { ...settings };
  for (const adjustment of adjustments) next[adjustment.key] = adjustment.to;
  return next;
}

/** Règles dures que le Co-pilot ne peut jamais contourner. */
export const HARD_SAFETY_RULES: string[] = [
  "Écart d'exposition entre le solde interne et le wallet du provider",
  "Arrêt moteur réel (manuel ou timeout de supervision)",
  "Données de marché absentes ou périmées",
  "Spread extrême au-delà du plafond d'exécution",
];

export interface LiveGuidance {
  tone: "danger" | "warning" | "success" | "info";
  verdict: string;
  detail: string;
}

/** Lecture en clair du comportement courant de la stratégie. */
export function liveGuidance(settings: StrategySettings, stats: FunnelStats): LiveGuidance[] {
  const out: LiveGuidance[] = [];
  const stuck = stuckRatio(stats);
  const offerRate = stats.detected > 0 ? stats.offered / stats.detected : 0;

  if (stats.detected === 0) {
    out.push({
      tone: "info",
      verdict: "Aucune détection sur le cycle courant",
      detail: "Impossible de qualifier la stratégie de trop stricte ou trop permissive : attendez un cycle actif.",
    });
    return out;
  }

  if (stuck >= 0.7) {
    out.push({
      tone: "danger",
      verdict: "Stratégie trop stricte",
      detail: `${Math.round(stuck * 100)} % des setups détectés meurent en filtrage. Les filtres empêchent la formation d'offres.`,
    });
  } else if (stuck >= 0.45) {
    out.push({
      tone: "warning",
      verdict: "Filtrage un peu serré",
      detail: `${Math.round(stuck * 100)} % de setups filtrés : de bonnes opportunités partent probablement avec le bruit.`,
    });
  } else {
    out.push({
      tone: "success",
      verdict: "Filtrage équilibré",
      detail: `${Math.round(offerRate * 100)} % des détections atteignent le stade d'offre.`,
    });
  }

  if (stats.offered > 0 && stats.executed / stats.offered < 0.15) {
    out.push({
      tone: "warning",
      verdict: "Offres peu converties",
      detail: "Beaucoup d'offres restent sans exécution : le sizing ou la rentabilité nette est probablement en cause.",
    });
  }

  if (!settings.allowSingleFilterOverride) {
    out.push({
      tone: "info",
      verdict: "Repêchage désactivé",
      detail: "Un seul filtre faible suffit à rejeter le setup : le Co-pilot ne peut pas arbitrer les cas limites.",
    });
  }

  const top = [...stats.dominantBlocks].sort((a, b) => b.count - a.count)[0];
  if (top && top.count > 0) {
    out.push({
      tone: "info",
      verdict: `Frein dominant : ${BLOCK_LABEL[top.code]}`,
      detail: `${top.count} setup(s) bloqué(s) par ce motif sur le dernier cycle — c'est le levier à traiter en premier.`,
    });
  }

  return out;
}
