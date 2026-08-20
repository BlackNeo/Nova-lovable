/**
 * Sizing du capital Spot Binance — source de vérité UNIQUE : le solde libre
 * USDC du wallet Spot renvoyé par le provider actif.
 *
 * Règle : on ne rejette JAMAIS un signal parce que la fraction théorique de
 * capital est trop petite. On plafonne d'abord la taille sur ce qui est
 * réellement disponible, et on ne bloque que si même le notionnel minimum
 * Binance n'est pas finançable.
 */

/** Notionnel minimal typique d'une paire Binance Spot USDC (MIN_NOTIONAL). */
export const DEFAULT_MIN_NOTIONAL_USD = 5;

export interface SizingInput {
  /** Solde libre réel du wallet Spot, en devise de règlement. */
  freeBalanceUsd: number;
  /** Part du solde libre allouée au trading (%). */
  capitalPercent: number;
  /** Part du capital allouée à une position (%). */
  positionSizePercent: number;
  /** Notionnel minimum exigé par le provider pour la paire. */
  minNotionalUsd?: number;
  /** Marge de sécurité conservée sur le solde libre (frais / slippage). */
  safetyBufferPct?: number;
}

export interface SizingResult {
  /** Capital réellement mobilisable. */
  usableCapitalUsd: number;
  /** Notionnel d'entrée retenu (0 seulement si rien n'est finançable). */
  entryAmountUsd: number;
  /** Notionnel théorique avant plafonnement. */
  requestedNotionalUsd: number;
  /** Notionnel minimum retenu pour la décision. */
  minNotionalUsd: number;
  /** Vrai si la taille a été plafonnée / remontée au minimum. */
  capped: boolean;
  /** Explication lisible (cockpit, logs). */
  detail: string;
}

export function resolveSizing(input: SizingInput): SizingResult {
  const min = Math.max(0.5, input.minNotionalUsd ?? DEFAULT_MIN_NOTIONAL_USD);
  const buffer = Math.min(0.2, Math.max(0, input.safetyBufferPct ?? 0.005));
  const free = Number.isFinite(input.freeBalanceUsd) ? Math.max(0, input.freeBalanceUsd) : 0;
  const spendable = Number((free * (1 - buffer)).toFixed(2));

  const usableCapitalUsd = Number(Math.min(spendable, (free * input.capitalPercent) / 100).toFixed(2));
  const requested = Number(((usableCapitalUsd * input.positionSizePercent) / 100).toFixed(2));

  if (spendable < min) {
    return {
      usableCapitalUsd,
      entryAmountUsd: 0,
      requestedNotionalUsd: requested,
      minNotionalUsd: min,
      capped: false,
      detail: `solde libre ${free.toFixed(2)} < notionnel minimum ${min}`,
    };
  }

  // Le notionnel demandé est trop petit : on le remonte au minimum finançable
  // au lieu de rejeter le signal (comportement historique).
  if (requested < min) {
    const entry = Number(Math.min(spendable, min * 1.02).toFixed(2));
    return {
      usableCapitalUsd: Math.max(usableCapitalUsd, entry),
      entryAmountUsd: entry,
      requestedNotionalUsd: requested,
      minNotionalUsd: min,
      capped: true,
      detail: `notionnel ${requested} remonté au minimum ${min} (solde libre ${free.toFixed(2)})`,
    };
  }

  // Le notionnel demandé dépasse ce qui est réellement disponible : on plafonne.
  if (requested > spendable) {
    return {
      usableCapitalUsd,
      entryAmountUsd: spendable,
      requestedNotionalUsd: requested,
      minNotionalUsd: min,
      capped: true,
      detail: `notionnel ${requested} plafonné au solde disponible ${spendable}`,
    };
  }

  return {
    usableCapitalUsd,
    entryAmountUsd: requested,
    requestedNotionalUsd: requested,
    minNotionalUsd: min,
    capped: false,
    detail: `notionnel ${requested} finançable (solde libre ${free.toFixed(2)})`,
  };
}
