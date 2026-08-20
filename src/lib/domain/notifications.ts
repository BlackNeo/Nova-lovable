// Modèle de notifications priorisées (pur, partagé backend / UI).

export type NotificationPriority = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "SILENT_AGGREGATED";

export const PRIORITY_ORDER: NotificationPriority[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "SILENT_AGGREGATED"];

export const PRIORITY_LABELS: Record<NotificationPriority, string> = {
  CRITICAL: "Critique",
  HIGH: "Haute",
  MEDIUM: "Moyenne",
  LOW: "Basse",
  SILENT_AGGREGATED: "Résumé silencieux",
};

export const PRIORITY_TONES: Record<NotificationPriority, "danger" | "warning" | "info" | "neutral" | "success"> = {
  CRITICAL: "danger",
  HIGH: "warning",
  MEDIUM: "info",
  LOW: "neutral",
  SILENT_AGGREGATED: "neutral",
};

export type NotificationCategory =
  | "position_opened"
  | "position_closed"
  | "tp_hit"
  | "sl_hit"
  | "break_even"
  | "trailing"
  | "tp_extended"
  | "early_exit"
  | "provider_error"
  | "balance_desync"
  | "stale_data"
  | "regime_change"
  | "market_move"
  | "rejection_critical"
  | "rejection_summary";

export const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  position_opened: "Trade ouvert",
  position_closed: "Trade fermé",
  tp_hit: "Take profit touché",
  sl_hit: "Stop loss touché",
  break_even: "Break-even activé",
  trailing: "Trailing activé",
  tp_extended: "TP étendu",
  early_exit: "Sortie anticipée",
  provider_error: "Erreur provider",
  balance_desync: "Désynchronisation balance",
  stale_data: "Données marché obsolètes",
  regime_change: "Changement de régime",
  market_move: "Variation de marché",
  rejection_critical: "Rejet critique",
  rejection_summary: "Résumé de rejets",
};

// Priorité par défaut de chaque catégorie : les rejets non critiques sont agrégés.
export const CATEGORY_PRIORITY: Record<NotificationCategory, NotificationPriority> = {
  position_opened: "HIGH",
  position_closed: "HIGH",
  tp_hit: "HIGH",
  sl_hit: "HIGH",
  break_even: "MEDIUM",
  trailing: "MEDIUM",
  tp_extended: "MEDIUM",
  early_exit: "MEDIUM",
  provider_error: "CRITICAL",
  balance_desync: "CRITICAL",
  stale_data: "HIGH",
  regime_change: "MEDIUM",
  market_move: "HIGH",
  rejection_critical: "HIGH",
  rejection_summary: "SILENT_AGGREGATED",
};

// Causes de rejet réellement bloquantes pour l'exploitation (jamais agrégées).
export const CRITICAL_REJECTION_PATTERNS = [
  "capital",
  "balance",
  "minimum provider",
  "maximum provider",
  "paire absente",
  "paire inactive",
  "devise de cotation",
  "synchronisation",
  "indicateurs indisponibles",
];

export function isCriticalRejection(reason: string): boolean {
  const value = reason.toLowerCase();
  return CRITICAL_REJECTION_PATTERNS.some((pattern) => value.includes(pattern));
}

// Fenêtre d'agrégation des rejets répétitifs (15 minutes).
export const REJECTION_AGGREGATION_WINDOW_MS = 15 * 60 * 1000;

export function rejectionAggregateKey(pair: string, strategy: string, reason: string, at: number = Date.now()): string {
  const bucket = Math.floor(at / REJECTION_AGGREGATION_WINDOW_MS);
  const cause = reason.split(":")[0]?.trim().toLowerCase() ?? "inconnu";
  return `reject:${pair}:${strategy}:${cause}:${bucket}`;
}

export interface NotificationDto {
  id: string;
  category: NotificationCategory | string;
  priority: NotificationPriority;
  title: string;
  message: string;
  pair: string | null;
  strategyId: string | null;
  occurrenceCount: number;
  lastOccurrenceAt: string;
  readAt: string | null;
  archivedAt: string | null;
  createdAt: string;
}