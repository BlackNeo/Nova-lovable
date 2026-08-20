# Vue "Rejets & filtrage" — Nova Cockpit

Nouvelle page analytique en lecture seule qui agrège les raisons de rejet par paire et
stratégie. Aucune logique Copilot n'est touchée : la vue lit uniquement les événements
déjà journalisés.

## Ce qu'on construit

### 1. Nouvelle route `/rejets`
- `src/routes/_authenticated/rejets.tsx`, dans le shell cockpit existant (`AppShell`),
  avec `head()` dédié.
- Entrée ajoutée dans la navigation du groupe "Analyse" de `AppShell.tsx`
  (à côté de Monitoring), permissions lecture identiques aux pages d'analyse.
- Filtres portés par les search params de l'URL (période, paire, stratégie,
  environnement, provider) pour que la vue soit partageable et rechargeable.

### 2. Module de calcul pur
`src/lib/domain/rejection-analytics.ts` (+ tests) :
- `aggregateRejections(events, filters)` → totaux, répartition par statut de décision,
  lignes `pair × strategy × rejectionReason` avec `count` et `pctOfSignals`.
- Tableau croisé `pair × strategy` avec taux de rejet et raison dominante.
- Repérage des blocs dominants : un bloc dépassant un seuil de part des signaux
  (ex. 35 %) est marqué "trop agressif" et remonté en tête.
- Le comptage utilise `occurrenceCount` (un événement agrégé peut représenter
  des dizaines d'occurrences) en plus du nombre d'événements distincts.

### 3. Fonction serveur
`src/lib/rejection-analytics.functions.ts` → `getRejectionAnalytics`, protégée par les
mêmes permissions de lecture que les autres vues analytiques, qui relit `order_events`
et renvoie un DTO déjà agrégé (pas de calcul lourd côté navigateur).
Elle expose aussi les valeurs disponibles pour alimenter les listes de filtres.

### 4. Interface
- **KPI cards** : total de signaux, % `hard_reject`, % `soft_pass_reject`, % `offer`,
  raison de rejet dominante.
- **Tableau agrégé** : paire, stratégie, raison, count, % des signaux, trié par volume,
  avec mise en évidence visuelle (ton d'alerte) des blocs dominants.
- **Bar chart** des raisons les plus fréquentes (recharts, déjà présent).
- **Tableau croisé paire × stratégie** coloré par taux de rejet (heatmap tabulaire),
  cohérent avec les primitives cockpit existantes.
- **États complets** : chargement (skeletons), vide (message explicite quand aucun
  événement ne correspond aux filtres), erreur (message + bouton réessayer).

## Sources de données

| Donnée | Origine | Disponibilité constatée |
| --- | --- | --- |
| raison de rejet | `order_events.rejection_reason` | complète |
| paire / stratégie / statut / stage | colonnes `order_events` | complète |
| environnement | `order_events.environment_code` | complète (`simulation` uniquement aujourd'hui) |
| hard_reject / soft_pass_reject / offer | `payload_json.copilotAction` | partielle (~78 événements sur 235) |
| provider / exchange | `payload_json.ds_dataProviderUsed` | **absente** (clé présente, valeur nulle) |

## Données manquantes — traitement prévu

- **Provider** : le filtre n'apparaît que si au moins un événement porte une valeur ;
  sinon un placeholder "non disponible" est affiché plutôt qu'un menu vide.
- **copilotAction absent** : ces signaux sont comptés dans un segment
  "non classé" explicite, jamais assimilés à `hard_reject`. Les pourcentages affichent
  leur taux de couverture.
- **Historique antérieur au bloc `ds_*`** : reste lisible, les colonnes enrichies
  manquantes s'affichent en tiret.

## Détails techniques

- Lecture via `listOrderEvents` existant (fenêtre temporelle, paire, stratégie),
  filtrage environnement/provider/statut appliqué dans le module pur.
- Aucun champ de log n'est ajouté, renommé ou retypé : la vue est strictement
  consommatrice.
- Pas de modification de `market.server.ts`, `copilot.ts`, ni d'aucun bloc de décision.
- Tests unitaires sur le module d'agrégation (pourcentages, seuil de dominance,
  filtres, jeu de données vide).
