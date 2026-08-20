<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

# Règles de préservation — Nova Cockpit

Ces règles s'appliquent à toute modification du moteur, du Co-pilot et du cockpit.

1. **Architecture de pipeline figée.** L'enchaînement `detection → pretrade → Copilot blocks → simulation`
   ne doit jamais être réorganisé, court-circuité ni fusionné. On modifie le contenu d'une étape,
   jamais l'ordre ni le découpage des étapes.
2. **UI globale du cockpit intouchable.** Navigation, shell, thème, disposition générale des pages
   restent tels quels. Seul un ajout explicitement demandé est autorisé.
3. **Champs de logs protégés.** Les valeurs et champs `hard_reject`, `soft_pass_reject`, `offer`,
   `confidence`, `softPassed` ne doivent jamais être supprimés, renommés ni changer de type.
4. **Compatibilité des logs existants.** Les décisions déjà journalisées doivent rester lisibles :
   tout nouveau champ est optionnel et additif, aucun format existant n'est réécrit.
5. **Évolution additive uniquement.** Une nouvelle règle s'ajoute à côté de l'ancienne logique ;
   on ne remplace jamais silencieusement un comportement existant sans validation explicite.
6. **Un bloc de logique à la fois.** Chaque changement porte sur un seul bloc
   (profitability, volume, RSI, confidence…). Jamais deux blocs modifiés dans la même itération.

## Seuil de confiance (confidence_block)

Le seuil comparé à `confidence` est résolu par `resolveConfidenceThreshold`
(`src/lib/domain/confidence-threshold.ts`) selon la cascade :
`confidenceThresholds.pairs[paire][stratégie]` → `confidenceThresholds.defaults[stratégie]`
→ `profile.offerMinConfidence` → seuil de tier → **72 par défaut**.
La configuration manuelle vit dans `src/config/binance-pairs.json`
(bloc `confidenceThresholds`, ex. `ETH-USDC / pullback → 60`).

### Activation future de l'ajustement UCB (aujourd'hui inactif)

`calculateUCBThreshold()` est écrite, testée, mais **jamais appelée** par le pipeline.
Le store `strategy_confidence_stats` (`src/lib/domain/confidence-store.server.ts`)
accumule trades, win rate, PnL moyen et seuil courant par combinaison.
Pour activer plus tard, en une seule étape :
1. charger les stats avec `loadConfidenceStats(pair, strategy)` avant l'arbitrage ;
2. passer `{ stats, enableUcb: true }` à `resolveConfidenceThreshold` dans `copilotArbitrate` ;
3. la source du seuil devient `"ucb"` dès `UCB_MIN_SAMPLES` (20) trades observés,
   avec bornes 50–80.

## Bloc volume (volume_block) — trois zones

Le ratio volume est le plus contraignant parmi `quoteVolume1m`, `quoteVolume5m`
et le volume relatif, rapporté à leurs seuils de référence. Il est évalué par
`evaluateVolumeZone` (`src/lib/domain/volume-decision.ts`) :

| Zone | Ratio | Statut | Effet |
| --- | --- | --- | --- |
| Haute | `>= softRatio` (0.80) | `ok` | Taille pleine |
| Grise | `hardRatio` ≤ ratio < `softRatio` | `soft_block_reduced_size` | `notionalUsd` réduit linéairement (`minSizeFactor` 0.50 → 1.0) |
| Basse | `< hardRatio` (0.50) | `hard_reject` | Rejet dur, aucune exécution |

Seuils configurables (jamais codés en dur) dans `src/config/binance-pairs.json`,
bloc `volumeZones` : `defaults`, `strategies[strategy]`, `pairs[paire][strategy]`.

Traçabilité : `volumeStatus`, `volumeRatio`, `sizeReductionFactor` et
`volumeAdjustedNotionalUsd` sont additifs sur `CopilotDecision`, `TradeDecision`
et les payloads `order_events`. Si la taille réduite tombe sous le notionnel
minimum de la paire, elle est remontée au minimum lorsque le capital le permet,
sinon l'offre est abandonnée (`volume_reduced_below_min_notional`).

## Mode "offer" — recommandation, pas exécution

Un `decisionStatus = offer` (soft-pass Co-pilot) n'ouvre plus de position automatiquement.
Le moteur (`src/lib/market.server.ts`) intercepte les setups repêchés (`offerCandidates`)
juste avant l'ouverture et crée une recommandation `public.copilot_offers`
(statuts `pending | executed | dismissed | expired`, TTL 5 min), avec un
`order_events` additif `copilot_offer_pending_user_decision`.

L'utilisateur exécute ou ignore la carte depuis le Cockpit et la page Signaux
(`src/components/cockpit/CopilotOffers.tsx`) via `src/lib/copilot-offers.functions.ts`.

### Mode auto pour favored (désactivé par défaut)

`shouldAutoExecuteOffer` (`src/lib/domain/copilot-offer.ts`) est le **point d'extension unique** :
il exige tier favored, profil de risque complet (taille max, marge de confiance
supplémentaire, quota horaire) et renvoie sinon toujours "ne pas exécuter".
Côté serveur, `resolveAutoFavoredProfile` (`src/lib/copilot-offers.server.ts`) renvoie
aujourd'hui le profil désactivé : pour activer, y lire la configuration persistée.
Le toggle UI vit dans `src/components/cockpit/AutoFavoredCard.tsx` (page Configuration).

Aucun de ces changements ne touche `profitability_block`, `confidence_block`,
`volume_block` ni `rsi_block` : les statuts `hard_reject` et `soft_pass_reject`
sont inchangés.

## Journalisation dataset des décisions (should_execute)

Chaque décision journalisée (`hard_reject`, `soft_pass_reject`, `offer`) embarque un bloc
additif `ds_*` produit par `buildDecisionDatasetRow` / `flattenDatasetRow`
(`src/lib/domain/decision-dataset.ts`) et ajouté en fin de `decisionPayload`
(`src/lib/domain/trade-decision.ts`) : pair, strategy, regime, coûts décomposés,
confidence + seuil, rsiState complet, volume (statut, ratio, volumes 1m/5m, volume relatif),
profondeur bid/ask, `spreadPercent`, notionnel, `decisionStatus`, `blockingCode` et raisons.

Le champ cible `should_execute` existe et vaut **toujours `null`** aujourd'hui
(`executed_profitable | executed_losing | never_executed` plus tard).
Aucune clé historique n'est renommée ni retypée : le bloc est strictement additif.

Export JSON structuré : `exportDecisionDataset` (`src/lib/decision-dataset.functions.ts`),
qui relit `order_events.payload_json` via `parseDatasetRow`. Aucune UI modifiée.

## Règles de préservation — migration provider (Bitpanda -> Binance)

1. Le pipeline `detection → pretrade → Copilot blocks → simulation` est **figé** :
   on modifie le contenu d'une étape, jamais l'ordre ni le découpage.
2. Aucun champ ni valeur de log existant n'est supprimé, renommé ou retypé.
   Tout ajout est **optionnel et additif** (`providerCode`, `capabilities`…).
3. L'UI globale du cockpit reste intouchée : navigation, shell, thème, disposition.
4. Bitpanda Fusion n'est jamais remplacé brutalement : il reste un provider valide
   du registre, en lecture seule (`capabilities.trade = false`).
5. Un module à la fois. La simulation et l'environnement `simulated` restent la
   valeur par défaut tant que Binance live n'est pas explicitement activé.

### Devise de règlement — source unique

`src/lib/providers/quote.ts` (`PROVIDER_QUOTE`, `quoteForProvider`) est la seule
source de vérité : `bitpanda_fusion → USD`, `binance → USDC`.
Les constantes historiques `QUOTE_CURRENCY` (`providers/types.ts`, `domain/types.ts`,
`bitpanda.server.ts`) sont conservées telles quelles pour compatibilité.
`providers/sync.server.ts` et `provider.functions.ts` dérivent désormais la devise
du provider actif au lieu d'un `"USD"` en dur.

### Capacités provider

`TradingProvider.capabilities` (`{ trade, candles }`, optionnel) déclare ce qu'un
provider sait faire. Bitpanda : `trade: false`. Binance : `trade: true`.
Absence de champ = lecture seule supposée.

### Traçabilité provider dans les logs

`triggerSource` est dérivé du provider actif (`live_<providerCode>_market_data`)
et accompagné d'un champ additif `providerCode` dans `order_events`.
La valeur historique `live_bitpanda_market_data` reste lisible en relecture.

### Front multi-provider

`AppConfig.provider.name` accepte désormais l'union `SUPPORTED_PROVIDER_NAMES`
(Bitpanda Fusion / Binance, libellés et codes). `configValidation` valide
l'appartenance à cette liste au lieu d'imposer Bitpanda.

### Reste à faire (non implémenté volontairement)

- Étape 6 : barème maker/taker Binance réel + normalisation de profondeur.
- Étape 7 : gating serveur de `allowOrderSubmit` avant tout `placeOrder` live.
  À traiter isolément, sur validation explicite.

### Abstraction ExchangeProvider

`src/lib/providers/exchange.ts` définit le contrat unique et pur `ExchangeProvider`
(`normalizeSymbol`, `toCanonicalPair`, `getTicker`, `getDepth`, `getCandles`,
`getSymbolConstraints`, `getFees`, `getBalance`, `placeOrder`, `cancelOrder`,
plus `code`, `label`, `quoteCurrency`, `capabilities`).
`SymbolConstraints` est un alias strict de `ExchangeRule` (aucun champ renommé).

- `src/lib/providers/exchange-adapters.server.ts` (`createExchangeProvider`) enveloppe
  le couple `{ TradingProvider, MarketDataSource }` existant — comportement inchangé,
  Bitpanda reste en lecture seule.
- `src/lib/providers/binance-exchange.server.ts` : squelette `BinanceExchangeProvider`,
  lecture branchée, `placeOrder`/`cancelOrder` fermés par `liveTradingEnabled = false`
  (rejet `binance_live_disabled`). Point d'activation unique du live Binance.
- `ProviderCtx` gagne un champ **additif** `exchange` ; `ctx.source`
  (`MarketDataSource`) est conservé tel quel pour compatibilité.

### Contraintes de symbole Binance (validation, sans live)

`src/lib/domain/binance-rules.ts` reste la couche unique de conformité
(PRICE_FILTER / LOT_SIZE / MIN_NOTIONAL) et expose désormais, en plus de
`normalizeBinanceOrder` :

- `constraintsFor(rules, pair)` — contrainte d'une paire (null si absente) ;
- `describeConstraints(rule)` — vue lisible (`stepSize` = alias de `lotSize`) ;
- `validateOrderIntent(input)` — retourne `{ order, trace }` où `trace`
  (`OrderConstraintTrace`) porte `constraintStatus` (`ok | adjusted | rejected`),
  `constraintCode`, `constraintMessage`, `constraintAdjustments`,
  `normalizedPrice`, `normalizedQuantity`, `normalizedNotionalUsd`,
  `tickSize`, `stepSize`, `minQty`, `minNotional`.

`ExchangeProvider.getSymbolConstraints(pair?)` accepte un filtre paire
(paramètre optionnel, signature rétro-compatible).

Traçabilité : ces champs sont **additifs et optionnels** sur `TradeDecision`,
sur la ligne dataset (`ds_constraint*`, `ds_tickSize`…) et dans les payloads
`order_events`. Aucun ordre n'est envoyé : `liveTradingEnabled` reste false.

## Modèle de coûts par exchange (expectedNetPnlUsd réaliste)

`src/lib/domain/exchange-costs.ts` est la source unique du barème par provider :
`EXCHANGE_COST_DEFAULTS` (maker/taker + slippage `basePct`, `depthImpactFactor`,
`minPct`, `maxPct`) pour `bitpanda_fusion` (barème historique inchangé) et
`binance` (Spot 0,10 %, slippage plus faible).

Cascade de résolution (`resolveExchangeCostModel`) :
frais réels du compte (`ExchangeProvider.getFees`, `source: "account"`)
→ défauts de l'exchange → socle profil (`COST_DEFAULTS`).
`mergeCostProfile(model, profile, COST_DEFAULTS)` n'écrase **jamais** une valeur
réglée explicitement dans `binance-pairs.json` / DB : seules les valeurs restées
au socle héritent du barème exchange.

Formule (inchangée dans sa structure, valeurs désormais dépendantes du provider) :

```text
expectedGrossPnlUsd = exitNotional - entryNotional
expectedFeesUsd     = entryNotional * entryFeeRate + exitNotional * exitFeeRate
slippagePct         = clamp(basePct + depthImpactFactor * (notional / depth) * 100, minPct, maxPct)
expectedSlippageUsd = entryNotional * slippagePct / 100
expectedSpreadUsd   = entryNotional * spreadPercent / 100
expectedNetPnlUsd   = brut - frais - slippage - spread
```

`entryFeeRate` / `exitFeeRate` sont maker ou taker selon `entryExecution` /
`exitExecution` du profil ; avec des frais de compte, les taux maker/taker de
l'exchange sont appliqués **jambe par jambe**.

Câblage : `market.server.ts` mémorise le modèle via `resolveExchangeCosts(ctx)`
(appelé par `resolveFeeRate`) et l'injecte dans `computeReadinessForAll` →
`computeTriggerReadiness` → `estimatedTradeOutcome` (donc `profitability_block`)
et dans la simulation. Traçabilité additive : `applied.feeRateSource`
(`account | exchange_account | exchange_default | profile`),
`applied.costProviderCode`, plus `costModelTrace()` (`makerRate`, `takerRate`,
`slippageBasePct`, `slippageMaxPct`, `feeModelSource`) dans `order_events` et
`simulation_runs`. Aucun champ existant renommé ; Binance live reste désactivé.

## Gestion du risque par exchange et par paire

`src/lib/domain/risk-limits.ts` est la source unique du risque pretrade
(module pur). Configuration additive dans `src/config/binance-pairs.json`,
bloc `riskLimits` : `defaults`, `exchanges[providerCode]`, `strategies[strategy]`,
`pairs[paire]` et `pairs[paire].strategies[strategy]`.

Cascade de résolution (`resolveRiskLimits`, la plus précise gagne) :
`pairs[paire].strategies[stratégie]` → `pairs[paire]` → `strategies[stratégie]`
→ `exchanges[providerCode]` → `defaults`. Limites disponibles :
`maxBudgetUsd`, `maxExposureUsd`, `maxOpenPositions`, `maxDrawdownUsd`,
`maxDrawdownPct`. Toute limite absente = pas de contrainte.

Politique (`evaluateRiskLimits`) :

| Cas | Statut | Effet |
| --- | --- | --- |
| Drawdown journalier atteint | `rejected` | `risk_exchange_drawdown_hit` |
| Positions ouvertes saturées | `rejected` | `risk_max_positions_reached` |
| Marge restante ≥ notionnel demandé | `ok` | taille pleine |
| Marge restante < demandé mais ≥ min notional | `reduced` | taille ramenée à la marge |
| Marge restante < min notional | `rejected` | `risk_*_exposure_exceeded` |

Câblage : `market.server.ts` agrège un snapshot d'exposition par cycle
(positions ouvertes par paire/stratégie + PnL réalisé du jour) et évalue les
limites juste après le sizing pretrade, avant les filtres de liquidité. La
réduction s'applique multiplicativement avec le bloc volume
(`executionNotional = min(volumeAdjusted, riskAllowedNotionalUsd)`).

Traçabilité strictement additive sur `TradeDecision`, la ligne dataset
(`ds_risk*`) et les payloads `order_events` : `riskStatus`, `riskCode`,
`riskScope`, `riskAllowedNotionalUsd`, `riskMaxBudgetUsd`, `riskMaxExposureUsd`,
`riskExchangeExposureUsd`, `riskPairExposureUsd`, `riskStrategyExposureUsd`,
`riskDailyRealizedPnlUsd`, `riskReasons`. Aucun bloc Copilot (profitability,
confidence, volume, rsi) n'est modifié ; Binance live reste désactivé.

## Séparation simulation / live (executionMode)

`src/lib/domain/execution-mode.ts` est la **source unique** du mode d'exécution.
`environmentCode` reste le champ persistant historique
(`development | simulation | production_readonly | production_enabled`) ;
`resolveExecutionMode(environmentCode)` en dérive `ExecutionMode`
(`simulation | live`) à partir de `allowOrderSubmit` (`domain/environments.ts`).

Règle de sûreté : un code inconnu, vide ou nul retombe **toujours** sur
`simulation`. Le live ne peut jamais être obtenu par défaut ou par accident.

### Double verrou avant tout ordre réel

| Verrou | Où | Valeur par défaut |
| --- | --- | --- |
| `executionMode === "live"` | `simulationGuard` (`providers/exchange.ts`) | `simulation` |
| `liveTradingEnabled === true` | `BinanceExchangeProvider` | `false` |

Les deux doivent être ouverts. `simulationGuard` rejette avec le code
`execution_mode_simulation`, avant même le rejet historique
`binance_live_disabled` (conservé tel quel). Bitpanda garde
`liveTradingEnabled: false` en dur (lecture seule).
`ExchangeProvider.capabilities.trade` ne vaut `true` que si les deux verrous
sont ouverts. `createExchangeProvider(provider, source, { environmentCode })`
et `getProviderContext(environmentCode)` propagent le mode ; sans argument, le
provider reste en simulation.

### Traçabilité additive

`order-events.server.ts` enrichit **chaque** payload via `executionModeTrace()` :
`executionMode`, `executionPath`, `simulated`, `environmentCode`,
`liveTradingEnabled`. `executionPath` vaut
`simulated_decision | simulated_execution | live_order_sent | live_fill`.
La colonne `simulated` est désormais dérivée du mode
(`positions.server.ts` n'utilise plus la comparaison erronée `!== "production"`)
mais une valeur explicitement passée reste prioritaire.
`TradeDecision` et la ligne dataset (`ds_executionMode`, `ds_executionPath`)
reçoivent les mêmes champs, optionnels et additifs.
`recordTradeOutcome` accepte `executionMode` (optionnel) pour préparer la
séparation des statistiques simulées et réelles.

Aucun champ existant n'est renommé ni retypé ; aucun bloc Copilot n'est touché ;
Binance live reste désactivé.

## Provider de données prétrade (routage primary → fallback)

Le prétrade lit ticker, depth, frais et contraintes de symbole via
`ExchangeProvider`, avec un provider **primaire** choisi par environnement et un
**repli** automatique. Aucun ordre supplémentaire ne peut partir : `placeOrder`
et `cancelOrder` ne sont jamais routés et gardent le double verrou
`simulationGuard` + `liveTradingEnabled`.

### Configuration

Bloc additif `dataProviders` dans `src/config/binance-pairs.json` :
`enabled`, `defaults { primary, fallback }`, `environments[environmentCode]
{ primary, fallback }`. Résolu par `resolveDataProviders`
(`src/lib/domain/provider-selection.ts`), cascade
`environments[env]` → `defaults` → provider actif du registre.
Valeur inconnue, bloc absent ou provider désactivé dans `provider_registry`
→ repli sur le provider ACTIF. **Binance n'est jamais primaire par défaut** :
passer une entrée à `"binance"` est le seul geste d'activation.

### Routage

`createRoutedExchangeProvider(primary, fallback)`
(`src/lib/providers/exchange-router.server.ts`) : appel du primaire, puis du
repli si la réponse est vide ou en erreur ; jamais d'exception remontée au
moteur. `getRoutedExchangeProvider(environmentCode)`
(`providers/registry.server.ts`) construit le couple ; `getProviderContext`
expose `dataProviderPrimary` / `dataProviderFallback` en plus de `ctx.source`
(inchangé, toujours le provider actif pour la synchro et les soldes).

### Contraintes de symbole

Ordre de résolution du sizing prétrade (`ruleFor` dans `market.server.ts`) :
`ExchangeProvider.getSymbolConstraints()` → `canonical.rules` →
`market_pairs_cache`. `canonical.rules` reste donc le repli : sans exchange
joignable, le comportement est strictement celui d'avant.

### Traçabilité additive

Champs optionnels sur `TradeDecision`, la ligne dataset (`ds_dataProvider*`,
`ds_tickerSource`…) et les payloads `order_events` :
`dataProviderPrimary`, `dataProviderFallback`, `dataProviderUsed`,
`tickerSource`, `depthSource`, `feesSource`, `constraintsSource`,
`dataFallbackReason`. Un `runtimeLog` `pretrade_data_source` résume la source
par cycle. Aucun champ existant n'est renommé ; Binance live reste désactivé.

## Télémétrie PnL réalisé vs attendu (lecture seule)

`src/lib/domain/pnl-telemetry.ts` (module pur) compare le `expectedNetPnlUsd`
journalisé au prétrade au `realized_pnl_usd` constaté à la clôture.
`positions` porte désormais les colonnes additives `cycle_id`,
`expected_net_pnl_usd` et `strategy_decision_key`.

Règle : un trade n'entre dans les moyennes que si l'attendu **et** le réalisé
sont connus (`isComparable`). Les positions historiques sans attendu sont
comptées à part (`missingExpected`, `coverageRatio`) et jamais assimilées à 0.

Indicateurs : `biasUsd` (réalisé - attendu), `realizationRatio`, `maeUsd`,
`overEstimateRate`, plus des agrégats par paire, stratégie et régime.
Lecture via `getPnlTelemetry` (`src/lib/pnl-telemetry.functions.ts`, RBAC lecture)
et affichage additif `PnlAccuracyPanel` sur `/monitoring`. Export CSV dédié
(`PNL_TELEMETRY_CSV_COLUMNS`) ; aucun export existant n'est modifié.
Aucun bloc Copilot n'est touché : la télémétrie n'écrit rien et n'influence
jamais la décision.

### Persistance des coûts réalisés et calibration

`positions` porte en plus, en colonnes **nullables** : `realized_gross_pnl_usd`,
`realized_fees_usd`, `realized_slippage_usd`, `delta_expected_vs_realized_usd`,
`cost_basis`, `provider_code`, `exit_price`.

`realizedBreakdown(dto, price)` (`positions.server.ts`) décompose la sortie en
brut / frais / slippage / net. Le **net est strictement identique** au calcul
historique `brut - estimatedFeesUsd - estimatedSlippageUsd` : aucune décision ni
aucun PnL affiché ne change. Faute de fill réel, `cost_basis` vaut `estimated` ;
`exchange_fill` est réservé au branchement live Binance.
`deltaExpectedVsRealized` reste **null** si l'attendu ou le réalisé manque.

Les deux chemins de clôture (TP/SL et clôture forcée) persistent ces colonnes
via `closureColumns` et journalisent `realizedTelemetryTrace()` — bloc additif
dans `order_events.payload_json` et `position_events` :
`pair`, `strategy`, `regime`, `providerCode`, `expectedNetPnlUsd`,
`realizedPnlUsd`, `realizedGrossPnlUsd`, `realizedFeesUsd`,
`realizedSlippageUsd`, `deltaExpectedVsRealizedUsd`, `costBasis`, `exitPrice`,
`cycleId`, `strategyDecisionKey`, `closedAt`. Aucune clé existante supprimée ;
l'export CSV existant est inchangé.

Agrégation réutilisable : `aggregateCalibration(trades, { pair, strategy,
minOrders })` (`src/lib/domain/pnl-telemetry.ts`) renvoie par paire × stratégie
`orders`, `avgDeltaUsd`, `avgExpectedUsd`, `avgRealizedUsd`, `avgFeesUsd`,
`avgSlippageUsd`, `avgCostUsd`, `winRate`, `edgeHolds`. Les coûts réalisés
manquants retombent sur l'estimation prétrade (`feesOf` / `slippageOf`).
Accès serveur : `getPnlCalibration` (`src/lib/pnl-telemetry.functions.ts`),
ex. `{ pair: "SOL-USD", strategy: "breakout", windowDays: 90 }`.
Aucune UI ajoutée à cette étape.
