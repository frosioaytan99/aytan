# Audit de compatibilité Supabase → Appwrite — Weshbien2

Date : 2026-12-05

## Périmètre et méthode
Comparaison en lecture seule du schéma public du projet Supabase `gxqmdpzvmopxiemaaoju` et de la base TablesDB Appwrite `weshbien2_main` du projet `Weshbien2`. Aucune ligne n'a été copiée, modifiée ou supprimée.

## Résultat global
- Supabase : 56 tables publiques.
- Appwrite : 56 tables.
- Tables absentes d'un côté ou de l'autre : aucune.
- Colonnes obligatoires : aucune différence détectée dans la comparaison effectuée.
- Différences de type détectées : 5 colonnes dans 5 tables.
- Index Appwrite déclarés : aucun dans les 56 tables (à vérifier et corriger avant mise en service).

## Différences de types à corriger
| Table | Colonne | Supabase | Appwrite | Action nécessaire |
|---|---|---|---|---|
| ai_moderation_logs | categories | jsonb | longtext | Définir un format JSON validé et une conversion réversible |
| ai_moderation_logs | category_scores | jsonb | longtext | Définir un format JSON validé et une conversion réversible |
| ai_moderation_logs | context | jsonb | longtext | Définir un format JSON validé et une conversion réversible |
| profile_views | viewed_on | date | datetime | Définir une règle de conversion date → datetime sans décalage de jour |
| photo_views | viewed_on | date | datetime | Définir une règle de conversion date → datetime sans décalage de jour |
| site_visits | visit_day | date | datetime | Définir une règle de conversion date → datetime sans décalage de jour |
| push_subscriptions | subscription | jsonb | longtext | Définir un format JSON validé et une conversion réversible |

Note : les identifiants UUID de Supabase sont représentés par des chaînes varchar dans Appwrite. C'est sérialisable, mais il faudra valider le format UUID côté application et conserver exactement les mêmes valeurs afin de préserver les relations.

## Risques de configuration Appwrite
- Les 56 tables ont `rowSecurity: true`, mais leurs permissions de table retournées sont vides (`[]`). Cela bloque l'accès client par défaut ; il faudra définir explicitement des permissions de lignes adaptées. Ne pas ouvrir les tables à tous les utilisateurs.
- Les 56 tables ne déclarent aucun index Appwrite. Il faut créer les index nécessaires aux clés primaires, contraintes d'unicité, relations et requêtes fréquentes avant de charger les données.
- La comparaison des noms/colonnes ne valide pas à elle seule les clés étrangères, contraintes CHECK, valeurs par défaut, fonctions SQL, déclencheurs, RLS, Realtime ou logique métier.

## Prérequis avant toute synchronisation
1. Aligner les 7 colonnes de types ci-dessus et définir des conversions réversibles.
2. Reproduire les clés primaires composites, unicités et index utiles dans Appwrite.
3. Définir les permissions de lignes par table, puis tester les accès avec des comptes ordinaires et modérateurs.
4. Cartographier les fonctions SQL, triggers, RPC, Storage et Realtime qui n'ont pas d'équivalent automatique dans TablesDB.
5. Mettre en place une synchronisation idempotente avec journal d'événements, reprise après interruption et détection de conflits.
6. Tester sur un environnement isolé et comparer les nombres de lignes et empreintes avant/après.
7. Ne jamais copier les mots de passe Supabase Auth en clair ou supposer qu'ils sont transférables vers Appwrite. Prévoir une association/réauthentification sécurisée des comptes existants.

## Conclusion
Le schéma est proche sur le nombre de tables et les colonnes obligatoires, mais Appwrite n'est pas encore prêt à servir de secours en production. Les index, permissions, contraintes et conversions doivent être traités avant d'activer le basculement. Le mode failover reste désactivé.
