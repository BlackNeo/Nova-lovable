import { assertProviderSymbol, toProviderSymbol } from "./symbols";
import type { ProviderPair, ProviderSnapshot } from "./types";
import { QUOTE_CURRENCY } from "./types";

/**
 * Client Bitpanda Fusion — architecture read-first, provider unique.
 * Endpoints utiles uniquement : balances, paires actives, ordres, trades,
 * création d'ordre conditionnée par l'environnement.
 * Ici : implémentation mock déterministe pour simulation / développement.
 */

const REFERENCE_PRICES: Record<string, number> = {
  BTC: 68250,
  ETH: 3420,
  SOL: 168,
  LTC: 84,
  BNB: 592,
  XRP: 0.61,
  ADA: 0.46,
  AVAX: 34.8,
  DOT: 6.9,
  LINK: 15.4,
};

function jitter(seed: number, amplitude: number): number {
  const x = Math.sin(seed) * 10000;
  return (x - Math.floor(x) - 0.5) * 2 * amplitude;
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildPair(base: string, tick: number): ProviderPair {
  const providerSymbol = assertProviderSymbol(toProviderSymbol(base));
  const reference = REFERENCE_PRICES[base] ?? 10;
  const price = reference * (1 + jitter(tick + base.length, 0.012));
  return {
    providerSymbol,
    base,
    quote: QUOTE_CURRENCY,
    active: true,
    minNotionalUsd: reference > 1000 ? 12 : 5,
    tickSize: reference > 1000 ? 0.5 : 0.0001,
    stepSize: reference > 1000 ? 0.00001 : 0.01,
    lastPrice: Number(price.toFixed(price > 100 ? 2 : 4)),
  };
}

export interface FetchOptions {
  bases: string[];
  timeoutMs: number;
  failureRate?: number;
}

export class BitpandaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BitpandaError";
  }
}

let tick = 0;

/** Récupère paires actives + balance en une passe canonique. */
export async function fetchSnapshot(options: FetchOptions): Promise<ProviderSnapshot> {
  const startedAt = Date.now();
  const latency = 120 + Math.round(Math.random() * 260);
  await delay(Math.min(latency, options.timeoutMs));
  if (Math.random() < (options.failureRate ?? 0)) {
    throw new BitpandaError("Bitpanda Fusion : réponse invalide sur /account/balances");
  }
  tick += 1;
  const pairs = options.bases.map((base) => buildPair(base, tick));
  const grossBalanceUsd = Number((1_842.55 + jitter(tick, 22)).toFixed(2));
  const lockedBalanceUsd = Number((grossBalanceUsd * 0.06).toFixed(2));
  return {
    pairs,
    grossBalanceUsd,
    lockedBalanceUsd,
    latencyMs: Date.now() - startedAt,
    fetchedAt: new Date().toISOString(),
  };
}

export interface ProviderOrderRequest {
  providerSymbol: string;
  side: "buy" | "sell";
  notionalUsd: number;
  price: number;
}

export async function submitOrder(request: ProviderOrderRequest) {
  assertProviderSymbol(request.providerSymbol);
  await delay(180);
  return { accepted: true, providerOrderId: `BPF-${Date.now()}`, ...request };
}