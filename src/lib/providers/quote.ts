/**
 * Source de vérité unique pour la devise de règlement par provider.
 * Additif : les constantes historiques (`QUOTE_CURRENCY` dans providers/types.ts,
 * domain/types.ts et bitpanda.server.ts) restent en place et inchangées.
 */

import type { ProviderCode } from "./types";

/** Devise réellement utilisée côté provider pour le règlement des ordres. */
export const PROVIDER_QUOTE: Record<ProviderCode, string> = {
  bitpanda_fusion: "USD",
  binance: "USDC",
};

export const DEFAULT_PROVIDER_QUOTE = PROVIDER_QUOTE.bitpanda_fusion;

/** Devise de règlement d'un provider, avec repli sûr si le code est inconnu. */
export function quoteForProvider(code: string | null | undefined): string {
  if (!code) return DEFAULT_PROVIDER_QUOTE;
  return PROVIDER_QUOTE[code as ProviderCode] ?? DEFAULT_PROVIDER_QUOTE;
}

/** Libellé normalisé de la source de déclenchement, tracé dans les logs. */
export function triggerSourceFor(code: string | null | undefined): string {
  const provider = code && code in PROVIDER_QUOTE ? code : "bitpanda_fusion";
  return `live_${provider}_market_data`;
}
