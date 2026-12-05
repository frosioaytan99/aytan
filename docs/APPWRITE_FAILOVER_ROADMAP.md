# Plan de mise en service du secours Appwrite — Weshbien2

Date : 5 décembre 2026  
Branche de travail : `feat/appwrite-failover-foundation`

## État actuel

| Élément | État |
|---|---|
| Comparaison des 56 tables Supabase / Appwrite | Effectuée |
| Détection des différences de types | Effectuée |
| Conversion JSON et dates réversibles | Module créé, tests automatisés réussis |
| Contrôle de disponibilité Supabase | Route diagnostique ajoutée |
| Contrôle Appwrite Users, TablesDB et Storage | Route diagnostique ajoutée |
| Premiers index Appwrite | Créés ; disponibilité vérifiée sur plusieurs tables |
| Comptes Supabase / Appwrite | 42 identifiants communs ; 12 comptes Appwrite supplémentaires |
| Permissions détaillées par table et ligne | À construire |
| Adaptateur commun Auth / données / Storage | À construire |
| Réplication et résolution de conflits | À construire |
| Basculement automatique | **Désactivé** |
| Déploiement Railway de ces changements | **Non effectué** |

## Architecture cible

### 1. Un seul fournisseur en écriture

Le serveur conserve un état de fournisseur explicite : `supabase` ou `appwrite`. Un seul fournisseur reçoit les nouvelles écritures à un instant donné. La détection d'une panne passagère ne suffit pas à basculer : plusieurs contrôles indépendants et une période de confirmation sont nécessaires.

### 2. Couche serveur indépendante du fournisseur

Les pages et API ne doivent plus appeler directement Supabase pour les opérations qui doivent survivre à une panne. Elles doivent appeler des services du serveur, par domaine :

- Authentification et sessions
- Profils et relations sociales
- Messages privés et discussions de groupe
- Publications, commentaires, réactions, stories et forums
- Notifications et préférences
- Signalements, modération IA, rôles et suspensions
- Photos, pièces jointes et vérifications
- Rate limits et paramètres d'administration

Chaque service traduit les opérations vers Supabase ou Appwrite. Les clés serveur restent côté serveur uniquement.

### 3. Authentification de secours

Les comptes communs doivent garder un identifiant interne stable. Les 12 comptes Appwrite supplémentaires et les 10 profils Appwrite supplémentaires ne doivent pas être supprimés automatiquement.

Pendant une panne, un nouveau compte doit pouvoir être créé dans Appwrite et son identité reliée à ses profils et données. Au retour de Supabase, l'association doit être idempotente et éviter la création de doublons.

Les mots de passe et sessions des deux fournisseurs ne doivent pas être supposés interchangeables. Les identifiants ont un recouvrement, mais la compatibilité des secrets d'authentification n'a pas été prouvée. Prévoir une réauthentification ou une récupération contrôlée si nécessaire.

### 4. Synchronisation et retour

Un journal d'événements/outbox doit enregistrer chaque écriture avec un identifiant stable, une version, une date et un état de livraison. Les transferts doivent être rejouables sans duplication.

Au retour de Supabase :
1. vérifier Auth, base et Storage ;
2. arrêter les nouvelles écritures Appwrite après un verrou de bascule ;
3. rejouer les événements non synchronisés ;
4. comparer les identifiants, nombres de lignes et empreintes ;
5. résoudre les conflits selon des règles par domaine ;
6. réactiver les écritures Supabase uniquement après validation.

### 5. Permissions et données privées

Les permissions Appwrite actuelles sont vides sur les tables observées. Elles ne doivent pas être ouvertes globalement pour « faire marcher » le site.

Chaque route doit vérifier l'identité et l'autorisation : propriétaire, expéditeur, destinataire, membre du groupe, modérateur ou administrateur selon l'opération. Les actions privilégiées doivent rester serveur. Si la clé API Appwrite est utilisée, le serveur doit filtrer et autoriser explicitement chaque lecture et écriture, car une clé serveur peut contourner les permissions de ligne. L'alternative est d'agir avec un JWT Appwrite par utilisateur lorsque les permissions doivent être appliquées par Appwrite.

### 6. Stockage des photos et pièces jointes

Le secours doit aussi couvrir les photos, pièces jointes de messages, images de publications et photos de modération. Chaque objet doit conserver un identifiant logique, son propriétaire, sa visibilité, son type MIME, sa taille et son statut de modération. Les fichiers privés ne doivent pas être rendus publics pour faciliter une migration.

## Ordre de réalisation

1. Finaliser les index et vérifier leur statut sur les 56 tables.
2. Définir les permissions et règles métier Appwrite sans ouvrir les données.
3. Construire l'adaptateur serveur et migrer les endpoints/API un par un.
4. Mettre en place Auth Appwrite et le lien des identités ; tester nouveaux comptes et comptes existants.
5. Mettre en place le service de fichiers avec permissions privées.
6. Ajouter outbox, réplication continue, déduplication et reprise après interruption.
7. Réaliser les tests de panne sur un environnement de test : Auth seule, base seule, Storage seule, panne complète, retour et conflit d'écriture.
8. Activer le basculement automatique uniquement après réussite des tests, validation des données et vérification de la restauration.

## Règles de livraison

- Ne jamais activer le mode de secours sur la seule base d'un contrôle HTTP.
- Ne jamais écraser Appwrite avec Supabase ni l'inverse sans fusion contrôlée.
- Ne jamais publier de clé API serveur au navigateur.
- Ne jamais annoncer une fonction « opérationnelle » avant un test réel.
- Ne pas fusionner ni déployer en production tant que les tests fonctionnels et les permissions ne sont pas validés.
