/**
 * Conformité stricte des ordres Binance Spot.
 *
 * Toute intention d'ordre passe par ce module AVANT envoi : les filtres
 * PRICE_FILTER (tickSize), LOT_SIZE (stepSize / minQty / maxQty) et
 * MIN_NOTIONAL / NOTIONAL sont appliqués, avec adaptation automatique propre
 * quand elle est possible, sinon rejet explicite avec une raison journalisable.
 *
 * Module pur : aucun accès réseau, testable isolément.
 */

import type { ExchangeRule } from "../providers/types";

/** Raisons machine journalisées telles quelles dans les logs et l'historique. */
export type OrderRejectCode =
  | "unsupported_pair"
  | "quote_mismatch"
  | "tick_size"
  | "lot_size"
  | "min_notional"
  | "insufficient_balance"
  | "max_notional"
  | "invalid_price";

export const ORDER_REJECT_LABELS: Record<OrderRejectCode, string> = {
  unsupported_pair: "Paire non tradable chez Binance (inconnue ou inactive)",
  quote_mismatch: "Devise de cotation différente de la devise de règlement du wallet Spot",
  tick_size: "Prix non alignable sur le pas de cotation (tickSize)",
  lot_size: "Quantité hors bornes LOT_SIZE (minQty / maxQty / stepSize)",
  min_notional: "Notionnel sous le minimum Binance (MIN_NOTIONAL)",
  insufficient_balance: "Solde Spot disponible insuffisant pour financer l'ordre",
  max_notional: "Notionnel au-dessus du maximum autorisé pour la paire",
  invalid_price: "Prix de référence invalide ou indisponible",
};

export interface NormalizeOrderInput {
  pair: string;
  side: "buy" | "sell";
  type: "market" | "limit";
  /** Règle d'échange du symbole, telle que renvoyée par exchangeInfo. */
  rule: ExchangeRule | null;
  /** Prix de référence (dernier prix ou prix limite souhaité). */
  price: number;
  /** Notionnel cible exprimé dans la devise de règlement (USDC). */
  quoteAmount: number;
  /** Solde libre disponible dans la devise de règlement. */
  freeQuote: number;
  /** Devise de règlement canonique du wallet Spot (USDC par défaut). */
  settlementQuote: string;
  /** Autorise quoteOrderQty pour un achat au marché (dépense exacte en USDC). */
  allowQuoteOrderQty?: boolean;
  /** Quantité base détenue, requise pour une vente. */
  freeBase?: number;
}

export interface NormalizedOrderOk {
  ok: true;
  pair: string;
  side: "buy" | "sell";
  type: "market" | "limit";
  /** Prix aligné sur le tickSize (null pour un market). */
  price: number | null;
  /** Quantité alignée sur le stepSize (null si quoteOrderQty est utilisé). */
  quantity: number | null;
  /** Montant exact en devise de règlement pour un market buy. */
  quoteOrderQty: number | null;
  notional: number;
  /** Adaptations automatiques appliquées, journalisées avec l'ordre. */
  adjustments: string[];
}

export interface NormalizedOrderRejected {
  ok: false;
  code: OrderRejectCode;
  message: string;
  adjustments: string[];
}

export type NormalizedOrder = NormalizedOrderOk | NormalizedOrderRejected;

/**
 * Vue normalisée et lisible des contraintes d'un symbole.
 * `stepSize` est l'alias explicite de `lotSize` (nom du filtre Binance).
 */
export interface SymbolConstraintsView {
  pair: string;
  base: string;
  quote: string;
  active: boolean;
  tickSize: number;
  stepSize: number;
  minQty: number;
  maxQty: number;
  minNotional: number;
  pricePrecision: number;
  quantityPrecision: number;
}

/** Contraintes d'une paire dans une liste de règles (null si absente). */
export function constraintsFor(rules: readonly ExchangeRule[], pair: string): ExchangeRule | null {
  const target = pair.trim().toUpperCase();
  return rules.find((rule) => rule.pair.toUpperCase() === target) ?? null;
}

/** Projection lisible / journalisable d'une règle d'échange. */
export function describeConstraints(rule: ExchangeRule): SymbolConstraintsView {
  return {
    pair: rule.pair,
    base: rule.base,
    quote: rule.quote,
    active: rule.active,
    tickSize: rule.tickSize,
    stepSize: rule.lotSize,
    minQty: rule.minQty,
    maxQty: rule.maxQty,
    minNotional: rule.minNotional,
    pricePrecision: rule.pricePrecision,
    quantityPrecision: rule.quantityPrecision,
  };
}

function floorTo(value: number, increment: number): number {
  if (!(increment > 0)) return value;
  return Math.floor((value + Number.EPSILON * value) / increment) * increment;
}

function ceilTo(value: number, increment: number): number {
  if (!(increment > 0)) return value;
  return Math.ceil((value - Number.EPSILON * value) / increment) * increment;
}

function round(value: number, precision: number): number {
  return Number(value.toFixed(Math.max(0, Math.min(12, precision))));
}

function reject(code: OrderRejectCode, detail: string, adjustments: string[] = []): NormalizedOrderRejected {
  return { ok: false, code, message: `${code} — ${detail}`, adjustments };
}

/**
 * Normalise prix, quantité et quote size, puis valide chaque filtre Binance.
 * Retourne un ordre directement envoyable, ou un rejet motivé.
 */
export function normalizeBinanceOrder(input: NormalizeOrderInput): NormalizedOrder {
  const adjustments: string[] = [];
  const { rule } = input;

  if (!rule || !rule.active) {
    return reject("unsupported_pair", `${input.pair} absente des règles Binance ou inactive`);
  }
  if (rule.quote.toUpperCase() !== input.settlementQuote.toUpperCase()) {
    return reject(
      "quote_mismatch",
      `${input.pair} cotée en ${rule.quote} alors que le wallet règle en ${input.settlementQuote}`,
    );
  }
  if (!Number.isFinite(input.price) || input.price <= 0) {
    return reject("invalid_price", `prix de référence ${input.price} inexploitable`);
  }
  if (!Number.isFinite(input.quoteAmount) || input.quoteAmount <= 0) {
    return reject("min_notional", `montant demandé ${input.quoteAmount} ${input.settlementQuote} nul ou négatif`);
  }

  // --- PRICE_FILTER : alignement sur le tickSize.
  const rawPrice = input.price;
  const aligned = input.side === "buy" ? ceilTo(rawPrice, rule.tickSize) : floorTo(rawPrice, rule.tickSize);
  const price = round(aligned, rule.pricePrecision);
  if (!(price > 0)) return reject("tick_size", `prix ${rawPrice} non alignable sur un pas de ${rule.tickSize}`);
  if (Math.abs(price - rawPrice) > rule.tickSize / 2) {
    adjustments.push(`tick_size: prix ${rawPrice} → ${price}`);
  }

  // --- MIN_NOTIONAL : adaptation automatique du montant si le solde le permet.
  let quoteAmount = input.quoteAmount;
  if (quoteAmount < rule.minNotional) {
    const target = Number((rule.minNotional * 1.01).toFixed(8));
    if (target <= input.freeQuote) {
      adjustments.push(`min_notional: montant ${quoteAmount} → ${target} ${input.settlementQuote}`);
      quoteAmount = target;
    } else {
      return reject(
        "min_notional",
        `notionnel ${quoteAmount} ${input.settlementQuote} sous le minimum ${rule.minNotional} et solde libre ${input.freeQuote} insuffisant pour l'adapter`,
        adjustments,
      );
    }
  }
  if (quoteAmount > input.freeQuote) {
    return reject(
      "insufficient_balance",
      `solde libre ${input.freeQuote} ${input.settlementQuote} < notionnel requis ${quoteAmount}`,
      adjustments,
    );
  }

  // --- LOT_SIZE : quantité alignée sur le stepSize, bornée par minQty / maxQty.
  const rawQuantity = quoteAmount / price;
  let quantity = round(floorTo(rawQuantity, rule.lotSize), rule.quantityPrecision);
  if (quantity !== rawQuantity) adjustments.push(`lot_size: quantité ${rawQuantity} → ${quantity}`);

  // Le plancher de lot peut faire retomber le notionnel sous le minimum : on
  // remonte d'un pas tant que le solde le permet.
  let notional = round(quantity * price, 8);
  while (quantity > 0 && notional < rule.minNotional) {
    const bumped = round(quantity + rule.lotSize, rule.quantityPrecision);
    const bumpedNotional = round(bumped * price, 8);
    if (bumpedNotional > input.freeQuote) break;
    quantity = bumped;
    notional = bumpedNotional;
    adjustments.push(`min_notional: quantité remontée à ${quantity}`);
  }

  if (!(quantity > 0) || quantity < rule.minQty) {
    return reject(
      "lot_size",
      `quantité ${quantity} sous la quantité minimale ${rule.minQty} (pas ${rule.lotSize})`,
      adjustments,
    );
  }
  if (rule.maxQty > 0 && quantity > rule.maxQty) {
    const capped = round(floorTo(rule.maxQty, rule.lotSize), rule.quantityPrecision);
    adjustments.push(`lot_size: quantité plafonnée ${quantity} → ${capped}`);
    quantity = capped;
    notional = round(quantity * price, 8);
  }
  if (notional < rule.minNotional) {
    return reject(
      "min_notional",
      `notionnel final ${notional} ${input.settlementQuote} sous le minimum ${rule.minNotional}`,
      adjustments,
    );
  }
  if (notional > input.freeQuote) {
    return reject(
      "insufficient_balance",
      `notionnel final ${notional} ${input.settlementQuote} > solde libre ${input.freeQuote}`,
      adjustments,
    );
  }
  if (input.side === "sell" && input.freeBase !== undefined && quantity > input.freeBase) {
    return reject("insufficient_balance", `quantité ${quantity} > solde base disponible ${input.freeBase}`, adjustments);
  }

  // --- market buy : quoteOrderQty exprime une dépense exacte en devise de règlement.
  const useQuoteOrderQty = input.type === "market" && input.side === "buy" && input.allowQuoteOrderQty === true;
  if (useQuoteOrderQty) {
    const spend = Number(Math.min(input.freeQuote, Math.max(notional, rule.minNotional)).toFixed(2));
    if (spend < rule.minNotional) {
      return reject("min_notional", `dépense ${spend} ${input.settlementQuote} sous le minimum ${rule.minNotional}`, adjustments);
    }
    adjustments.push(`quoteOrderQty: dépense fixée à ${spend} ${input.settlementQuote}`);
    return {
      ok: true,
      pair: input.pair,
      side: input.side,
      type: input.type,
      price: null,
      quantity: null,
      quoteOrderQty: spend,
      notional: spend,
      adjustments,
    };
  }

  return {
    ok: true,
    pair: input.pair,
    side: input.side,
    type: input.type,
    price: input.type === "limit" ? price : null,
    quantity,
    quoteOrderQty: null,
    notional,
    adjustments,
  };
}

/**
 * Univers réellement tradable : paires actives, cotées dans la devise de
 * règlement, dont le minimum notionnel est finançable par le capital Spot.
 */
export function tradablePairs(input: {
  rules: ExchangeRule[];
  settlementQuote: string;
  freeQuote: number;
  universe?: readonly string[];
}): { pair: string; minNotional: number }[] {
  const quote = input.settlementQuote.toUpperCase();
  const universe = input.universe ? new Set(input.universe) : null;
  return input.rules
    .filter((rule) => rule.active && rule.quote.toUpperCase() === quote)
    .filter((rule) => (universe ? universe.has(rule.pair) : true))
    .filter((rule) => rule.minNotional <= input.freeQuote)
    .map((rule) => ({ pair: rule.pair, minNotional: rule.minNotional }));
}

/** Statut de conformité d'une intention d'ordre face aux filtres Binance. */
export type ConstraintStatus = "ok" | "adjusted" | "rejected";

/**
 * Trace additive et scalaire, destinée aux décisions et aux logs.
 * Aucun champ existant n'est remplacé : elle s'ajoute à côté.
 */
export interface OrderConstraintTrace {
  constraintStatus: ConstraintStatus;
  constraintCode: OrderRejectCode | null;
  constraintMessage: string | null;
  constraintAdjustments: string[];
  normalizedPrice: number | null;
  normalizedQuantity: number | null;
  normalizedNotionalUsd: number | null;
  tickSize: number | null;
  stepSize: number | null;
  minQty: number | null;
  minNotional: number | null;
}

/**
 * Valide une intention d'ordre contre les contraintes du symbole et retourne
 * à la fois l'ordre normalisé et une trace journalisable (raisons d'échec ou
 * d'ajustement). N'envoie rien : aucune activation live ici.
 */
export function validateOrderIntent(input: NormalizeOrderInput): {
  order: NormalizedOrder;
  trace: OrderConstraintTrace;
} {
  const order = normalizeBinanceOrder(input);
  const rule = input.rule;
  const base = {
    tickSize: rule?.tickSize ?? null,
    stepSize: rule?.lotSize ?? null,
    minQty: rule?.minQty ?? null,
    minNotional: rule?.minNotional ?? null,
  };
  if (!order.ok) {
    return {
      order,
      trace: {
        ...base,
        constraintStatus: "rejected",
        constraintCode: order.code,
        constraintMessage: ORDER_REJECT_LABELS[order.code],
        constraintAdjustments: order.adjustments,
        normalizedPrice: null,
        normalizedQuantity: null,
        normalizedNotionalUsd: null,
      },
    };
  }
  return {
    order,
    trace: {
      ...base,
      constraintStatus: order.adjustments.length > 0 ? "adjusted" : "ok",
      constraintCode: null,
      constraintMessage: null,
      constraintAdjustments: order.adjustments,
      normalizedPrice: order.price,
      normalizedQuantity: order.quantity,
      normalizedNotionalUsd: order.notional,
    },
  };
}
