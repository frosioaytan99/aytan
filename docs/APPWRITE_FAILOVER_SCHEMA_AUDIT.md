# Audit de compatibilité Supabase → Appwrite — Weshbien2

Date : 5 décembre 2026  
Projet Supabase : `gxqmdpzvmopxiemaaoju`  
Projet Appwrite : `Weshbien2` (`6b0c4a2f00140c4381aa`)  
Base TablesDB : `weshbien2_main`

## Méthode et sécurité

Le schéma des deux bases a été comparé en lecture seule. Des listes de lignes et d'identifiants ont été comparées pour vérifier les écarts. Aucun enregistrement de l'application n'a été copié, modifié ou supprimé pendant cet audit.

## Schéma

- Supabase : 56 tables publiques.
- Appwrite : 56 tables.
- Toutes les tables portent le même nom des deux côtés.
- Aucune colonne obligatoire manquante ou différence de nullabilité n'a été détectée dans le contrôle effectué.
- Huit colonnes de six tables ont des types différents.

| Table | Colonnes | Supabase | Appwrite | Conversion préparée |
|---|---|---|---|---|
| `ai_moderation_logs` | `categories`, `category_scores`, `context` | `jsonb` | `longtext` | JSON validé sérialisé en texte, et parsé au retour |
| `profiles` | `gallery_urls` | `text[]` | `longtext` | Tableau de chaînes sérialisé en JSON texte, puis restauré en tableau |
| `push_subscriptions` | `subscription` | `jsonb` | `longtext` | JSON validé sérialisé en texte, et parsé au retour |
| `profile_views` | `viewed_on` | `date` | `datetime` | Date stockée à minuit UTC ; le jour UTC est restitué |
| `photo_views` | `viewed_on` | `date` | `datetime` | Date stockée à minuit UTC ; le jour UTC est restitué |
| `site_visits` | `visit_day` | `date` | `datetime` | Date stockée à minuit UTC ; le jour UTC est restitué |

Le module `nextjs/src/lib/appwriteCompatibility.cjs` contient ces conversions et rejette les chaînes JSON ou tableaux mal formés au lieu de les enregistrer silencieusement. La colonne `profiles.gallery_urls` a été identifiée séparément comme un tableau PostgreSQL stocké en texte JSON dans Appwrite. Ses tests couvrent les conversions JSON, les dates et la normalisation des pseudos.

Les UUID Supabase sont représentés par des chaînes dans Appwrite. Les valeurs d'identifiants doivent rester strictement identiques pour conserver les relations.

## Comptes et données existantes

- Supabase Auth : 42 comptes.
- Appwrite Auth : 54 comptes.
- Les 42 identifiants de comptes Supabase correspondent à 42 identifiants Appwrite.
- Appwrite a 12 comptes supplémentaires sans équivalent Supabase.
- Table `profiles` : 42 lignes côté Supabase, 52 côté Appwrite ; 42 identifiants communs et 10 profils Appwrite supplémentaires.

**Conséquence :** une copie unidirectionnelle ou un remplacement d'Appwrite par Supabase ferait perdre ou écraser des données. La future synchronisation devra fusionner les données, conserver les 10 profils supplémentaires et traiter les deux comptes Appwrite sans profil séparément.

Des lignes existent déjà dans les autres tables des deux côtés et leurs nombres diffèrent. Par exemple, Appwrite contient 1 117 messages dans la vérification effectuée, contre 926 côté Supabase. Il faut donc une stratégie de fusion avec identifiants stables, déduplication et règles de conflit, pas un simple export/import.

Les comptes Appwrite examinés possèdent des empreintes de mot de passe, mais la compatibilité des secrets d'authentification entre les deux fournisseurs n'a pas été vérifiée. Aucune connexion par mot de passe n'est considérée comme migrée ou prête sur cette seule base.

## Index Appwrite

Des index non destructifs ont été créés pour les requêtes courantes et les clés composites : messages, profils, notifications, publications, relations sociales, forums, signalements, modération, groupes, visites et transferts de photos.

Le statut `available` a été confirmé sur les index consultés de `profiles`, `messages` et `user_badges`. Les autres index créés doivent encore être contrôlés avant la mise en service.

Certains index Supabase sont partiels ou calculés et ne sont pas directement équivalents dans TablesDB : notamment les règles sur les demandes en attente, les notifications non lues, les vérifications ouvertes, les pseudos insensibles à la casse et les demandes par paire. Des index de recherche non partiels ont été ajoutés dans plusieurs de ces cas, mais ils ne remplacent pas les règles métier. Le code devra appliquer les mêmes contrôles côté serveur.

Les contraintes d'unicité sur les champs texte longs nécessitent une attention particulière : certains index Appwrite utilisent une longueur de préfixe limitée. Il ne faut pas considérer une contrainte unique à préfixe comme équivalente à une unicité PostgreSQL sur toute la valeur sans preuve supplémentaire.

## Permissions et confidentialité

Les tables Appwrite ont `rowSecurity: true`, mais les permissions de table observées sont vides et les lignes importées examinées avaient aussi des permissions de ligne vides. Cela évite d'ouvrir les données par défaut, mais ne permet pas aux utilisateurs ordinaires de lire ou modifier ces lignes avec un SDK client.

La clé API serveur Appwrite contourne les permissions et peut lire les lignes indépendamment des permissions. Tout endpoint serveur qui l'utilise devra donc authentifier chaque requête et appliquer explicitement les règles d'accès propres au membre, au destinataire, au propriétaire, au modérateur ou à l'administrateur. Une clé administrateur ne doit jamais être exposée au navigateur.

Aucune permission publique ou générale n'a été ajoutée.

## Contrôles automatisés

Le workflow GitHub du commit `08ec12c5d3f423aaf9d978768b37c1979457941a` a terminé avec succès : ESLint, tests unitaires, vérification TypeScript et audit npm. Cela valide les fichiers contrôlés par ce workflow, pas les flux d'authentification de secours en production.

## Ce qui reste obligatoire avant activation

1. Vérifier le statut de tous les index et comparer les contraintes uniques / clés composites, y compris les clés texte à préfixe.
2. Définir les permissions de lignes par table, puis les tester avec des comptes ordinaires et des rôles de modération.
3. Relier de façon sécurisée les 42 comptes existants, traiter les 12 comptes Appwrite supplémentaires et prévoir l'inscription de nouveaux comptes pendant une panne.
4. Mettre en place une couche serveur commune et migrer les appels directs Supabase des pages et API vers cette couche.
5. Cartographier puis reproduire les fonctions SQL, déclencheurs, RPC, RLS, Realtime, Storage, modération, suspensions, notifications et rate limits.
6. Mettre en place une réplication idempotente et un journal d'événements avec reprise, déduplication et gestion des conflits.
7. Empêcher deux bases d'accepter des écritures simultanément ; synchroniser les changements avant le retour vers Supabase.
8. Tester l'inscription, la connexion, les messages, photos, publications, signalements et modération sur un environnement isolé.
9. Vérifier les comptes et les nombres de lignes avant/après, puis tester le retour arrière.

## Conclusion

Le schéma est proche et les premières conversions et index sont préparés. Les comptes ont un recouvrement d'identifiants vérifié, mais il reste 12 comptes Appwrite en plus et 10 profils Appwrite en plus. Les permissions, les flux d'identité, la synchronisation, le stockage et la couche de données du site ne sont pas encore prêts.

**Le basculement automatique reste désactivé.** Le contrôle `GET /api/fallback-readiness` est uniquement diagnostique et ne modifie aucun fournisseur.
