import { QUOTE_CURRENCY } from "./types";

/**
 * Couche UNIQUE de normalisation des symboles.
 * Le provider ne reçoit JAMAIS un symbole non normalisé.
 * Les labels internes historiques (BTC/USDT) sont acceptés en lecture seulement.
 */

const LEGACY_QUOTES = ["USDT", "USDC", "BUSD", "EUR", "USD"];

export class SymbolMappingError extends Error {
  constructor(input: string) {
    super(`Symbole non mappable vers une paire ${QUOTE_CURRENCY} : « ${input} »`);
    this.name = "SymbolMappingError";
  }
}

export function extractBase(input: string): string {
  const raw = input.trim().toUpperCase().replace(/\s+/g, "");
  const separated = raw.split(/[/\-_:]/).filter(Boolean);
  if (separated.length >= 2) return separated[0]!;
  for (const quote of LEGACY_QUOTES) {
    if (raw.endsWith(quote) && raw.length > quote.length) {
      return raw.slice(0, raw.length - quote.length);
    }
  }
  // Certains actifs Bitpanda ont un ticker d'un seul caractère (W, S…).
  if (/^[A-Z0-9]{1,10}$/.test(raw)) return raw;
  throw new SymbolMappingError(input);
}

/** Retourne toujours BASE-USDC. */
export function toProviderSymbol(input: string): string {
  return `${extractBase(input)}-${QUOTE_CURRENCY}`;
}

/** Label interne historique conservé pour lecture/compatibilité uniquement. */
export function toInternalLabel(input: string): string {
  return `${extractBase(input)}/USDT`;
}

export function isProviderSymbol(value: string): boolean {
  return new RegExp(`^[A-Z0-9]{1,10}-${QUOTE_CURRENCY}$`).test(value);
}

export function assertProviderSymbol(value: string): string {
  if (!isProviderSymbol(value)) throw new SymbolMappingError(value);
  return value;
}