# Weshbien2 — préparation de la migration Supabase vers Appwrite

Date de préparation : 6 décembre 2026  
Fenêtre annoncée par le propriétaire : à partir du 9 décembre 2026.  
Statut : **préparation uniquement — aucune migration ni suppression exécutée**.

## Objectif et règles impératives

- Finir le transfert vers Appwrite sans perdre de comptes, profils, messages, pièces jointes, photos, réactions, notifications, paramètres ou historiques nécessaires au fonctionnement.
- Ne jamais faire de copie aveugle : Appwrite contient déjà des données et plusieurs tables cibles ont plus de lignes que la source.
- Utiliser les identifiants source comme clés de rapprochement quand ils sont compatibles ; détecter les collisions et différences de contenu avant toute écriture.
- N'importer que les lignes manquantes ou les mises à jour explicitement validées après comparaison.
- Ne jamais supprimer ni mettre en pause Supabase pendant la migration ou la période de vérification.
- Ne jamais écrire de secrets dans le dépôt, les logs ou les rapports.
- La migration finale doit être relançable (idempotente), journalisée et vérifiable par lots.

## Environnements identifiés

### Source Supabase
- Projet : `gxqmdpzvmopxiemaaoju` (« Site de rencontres »).
- Région : `eu-west-1`.
- Au contrôle du 6 décembre 2026, l'API Management indique `ACTIVE_HEALTHY`. Cela ne prouve pas que tous les accès de compte ou de facturation attendus le 9 décembre seront disponibles : vérifier les accès réels le jour J.

### Cible Appwrite
- Projet : `6b0c4a2f00140c4381aa`.
- Endpoint régional : `https://fra.cloud.appwrite.io/v1`.
- Base TablesDB : `weshbien2_main` (« Weshbien2 »), état `ready`.
- Bucket cible : `community-photos` (« Weshbien2 private media »), privé, chiffrement et antivirus activés, sécurité par fichier.
- Le bucket cible indique actuellement une taille totale de 0 octet. Les objets source ne sont donc pas encore confirmés comme transférés dans ce bucket.

## Inventaire constaté le 6 décembre 2026

Les chiffres ci-dessous sont un instantané de préparation, pas un certificat de parité.

| Élément | Supabase source | Appwrite cible |
|---|---:|---:|
| Tables applicatives | 55 tables publiques | 56 tables |
| Comptes Auth | 42 utilisateurs | 53 utilisateurs Appwrite |
| Profils | 42 | 46 |
| Messages privés | 926 | 1 118 |
| Publications | 11 | 13 |
| Notifications | 1 242 | 1 372 |
| Demandes d'amis | 83 | 106 |
| Réactions aux messages | 16 | 16 |
| Journaux de modération IA | 83 | 83 |
| Stories | 2 | 2 |
| Publications individuelles | 5 | 5 |
| Messages de communauté | 0 | 0 |

Les volumes supérieurs dans Appwrite ne signifient pas que la migration est correcte : ils peuvent inclure des données créées directement dans Appwrite, des essais ou des doublons. Il faut comparer les identifiants et les contenus, pas seulement les totaux.

### Fichiers Supabase Storage

| Bucket source | Visibilité | Fichiers | Taille |
|---|---|---:|---:|
| `chat-attachments` | privé | 44 | 72 992 192 octets |
| `community-photos` | public | 5 | 620 580 octets |
| `community-private` | privé | 75 | 55 830 882 octets |
| **Total** | | **124** | **129 443 654 octets** |

Le transfert des fichiers doit préserver le chemin logique, le type MIME, la taille, les dates utiles, le propriétaire et les droits d'accès. Les médias privés doivent rester privés dans Appwrite ; ne jamais rendre publiques les pièces jointes ou photos privées pour simplifier le transfert.

## Points techniques à traiter

1. **Comptes et identités** : établir une table de correspondance explicite entre `auth.users.id`, les profils Appwrite et les utilisateurs Appwrite. Les totaux 42 / 46 / 53 ne correspondent pas. Ne pas supposer que l'ID d'un profil est l'ID d'un utilisateur Appwrite. Vérifier le parcours de connexion actuel (Auth0 et/ou Appwrite) et les règles de récupération de compte. Ne pas copier des mots de passe hachés sans vérifier la compatibilité du format et du mécanisme d'import.
2. **Schéma** : comparer les 55 tables publiques Supabase aux 56 tables Appwrite, colonnes, types, champs obligatoires, valeurs par défaut, index, relations et règles de sécurité. Identifier toute table manquante ou spécifique à Appwrite.
3. **Données** : comparer les lignes par clé primaire, repérer les collisions d'ID, les champs absents, les valeurs transformées et les références orphelines. Les totaux supérieurs côté Appwrite imposent une stratégie de fusion, pas de remplacement.
4. **Storage** : inventorier les 124 objets, récupérer les métadonnées et vérifier les téléchargements. Transférer par lots, vérifier taille et empreinte (SHA-256), puis rattacher les nouveaux identifiants de fichiers aux lignes concernées.
5. **Fonctionnalités** : valider messages individuels et de groupe, pièces jointes, photos publiques/privées, profils, relations, notifications, modération, rapports, paramètres, rôles, blocages et historiques utiles.
6. **Sécurité** : vérifier les permissions TablesDB et Storage par rôle/propriétaire ; aucun secret Appwrite API ne doit être exposé au navigateur ; aucune autorisation ne doit reposer sur des métadonnées modifiables par l'utilisateur.
7. **Retour arrière** : conserver Supabase et ses données intacts jusqu'à validation fonctionnelle, contrôle des écarts et décision explicite de bascule.

## Commande de prévol ajoutée au dépôt

Depuis le dossier `nextjs/`, lancer :

```bash
npm run migration:preflight
```

Cette commande est strictement en lecture seule. Elle compare les comptes de lignes des tables publiques Supabase avec les tables Appwrite portant le même identifiant, ainsi que les nombres de fichiers dans les buckets de même nom. Elle produit un rapport JSON sans données personnelles et s'arrête avec un code non nul si des écarts ou accès manquants sont détectés. Elle ne migre aucune donnée et ne constitue pas un feu vert de bascule.

Variables nécessaires au lancement manuel (uniquement dans l'environnement sécurisé, jamais dans Git) :
- `NEXT_PUBLIC_SUPABASE_URL` (ou `SUPABASE_URL`)
- `SUPABASE_SERVICE_ROLE_KEY`
- `APPWRITE_ENDPOINT` (facultatif, valeur par défaut région Frankfurt)
- `APPWRITE_PROJECT_ID`
- `APPWRITE_API_KEY`
- `APPWRITE_DATABASE_ID` (facultatif, valeur par défaut `weshbien2_main`)

La clé Supabase doit permettre de lire toutes les tables et Storage ; la clé Appwrite doit être limitée aux permissions de lecture requises. Ne pas ajouter de clé service-role ou Appwrite API dans les variables publiques `NEXT_PUBLIC_*`.

## Séquence prévue à partir du 9 décembre

### A. Prévol (lecture seule)
- Confirmer que le projet Supabase est accessible avec les droits nécessaires.
- Refaire les inventaires complets des tables, utilisateurs, lignes et buckets.
- Exporter un instantané de référence et enregistrer les nombres, IDs et empreintes sans exposer de données personnelles.
- Vérifier le schéma Appwrite actuel et les permissions.

### B. Réconciliation
- Construire le mapping de chaque table et de chaque clé étrangère.
- Produire un rapport « identique / manquant / différent / en conflit ».
- Faire valider les conflits et les comptes non appariés avant import.

### C. Transfert contrôlé
- Migrer les lignes manquantes par lots avec conservation des IDs quand c'est sûr.
- Migrer les médias et vérifier chaque fichier par taille et SHA-256.
- Journaliser chaque élément traité, ignoré ou en erreur pour permettre une reprise.

### D. Vérification avant bascule
- Recompter les données et vérifier les références.
- Tester les comptes et connexions, messages, pièces jointes, photos et permissions avec plusieurs rôles.
- Corriger les écarts et refaire les contrôles.
- Garder Supabase disponible comme source de secours jusqu'à validation complète.

### E. Bascule
- Seulement après validation, basculer progressivement les accès applicatifs vers Appwrite.
- Surveiller les erreurs et garder un plan de retour arrière.
- Ne supprimer ou désactiver Supabase qu'après confirmation explicite et période de stabilité.

## Critères de réussite

- 100 % des lignes source attendues sont retrouvées dans Appwrite ou sont expliquées et validées comme exclues.
- 100 % des fichiers source attendus sont transférés et vérifiés par empreinte.
- Aucune référence orpheline non expliquée.
- Tous les comptes ont une correspondance d'identité vérifiée et peuvent se connecter par le parcours prévu.
- Les données privées restent privées ; les permissions ont été testées.
- Les fonctions essentielles passent les tests.
- Aucun effacement de la source avant la validation finale.

## État de préparation

- [x] Projets source et cible identifiés.
- [x] Base Appwrite et bucket cible identifiés.
- [x] Premier inventaire des tables et volumes effectué.
- [x] Écarts majeurs comptes / profils / messages / médias identifiés.
- [ ] Comparaison exhaustive des 55 tables et 56 tables.
- [ ] Mapping des identités et des clés étrangères validé.
- [ ] Export de sauvegarde vérifié.
- [ ] Script de transfert idempotent et reprise par lots testé.
- [ ] Transfert des 124 fichiers vérifié.
- [ ] Tests fonctionnels et sécurité terminés.
- [ ] Bascule validée.

**Important : ce document prépare le travail. Il n'exécute aucune écriture dans Appwrite ou Supabase et ne constitue pas une confirmation que la migration est terminée.**
