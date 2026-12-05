# Audit des autorisations et automatismes Supabase pour le secours Appwrite

Date : 5 décembre 2026  
Projet : Weshbien2

## Résultats vérifiés en lecture seule

- 225 politiques RLS Supabase sur 47 tables publiques.
- Répartition des commandes RLS : 60 INSERT, 44 SELECT, 50 DELETE, 36 UPDATE et 35 ALL.
- 14 politiques sur `storage.objects`.
- 20 triggers non internes identifiés sur 15 tables.
- Fonctions métier référencées dans les politiques : `can_view_member`, `is_user_suspended`, `is_community_member`, `is_blocked_between`, `consume_api_rate_limit`.

Aucune politique, permission, ligne, clé ou donnée n'a été modifiée dans Supabase ou Appwrite pendant cet audit.

## Règles d'accès qui doivent être conservées

### Identité et statut du compte

- Les membres suspendus ne doivent pas pouvoir effectuer les opérations protégées.
- Les comptes invités/anonymes sont exclus de plusieurs écritures, notamment les opérations sociales et la gestion du stockage.
- Les rôles `admin` et `moderator` ont accès aux opérations de modération et à certains signalements.
- Le rôle doit être lu depuis une source contrôlée par le serveur, jamais depuis un champ de profil librement modifiable.

### Profils et relations

La fonction `can_view_member` autorise la consultation d'un profil si :
- le profil est celui du membre lui-même ; ou
- le profil est public ; ou
- une demande d'ami est acceptée dans l'un ou l'autre sens ;

et seulement si aucun blocage n'existe entre les deux membres.

Les profils privés, blocages, demandes d'amis acceptées et abonnements influencent donc plusieurs tables et fichiers. Une simple permission Appwrite `read(user)` ou `read(any)` ne reproduit pas ces conditions.

### Messages et groupes

- Les messages privés sont accessibles à l'expéditeur et au destinataire, sous réserve de blocage.
- Les pièces jointes de conversation sont lisibles seulement par les participants du message.
- Les messages de communauté sont accessibles aux membres autorisés ou dans les communautés publiques.
- Les membres ne peuvent pas écrire au nom d'un autre utilisateur.

### Communautés et forums

- Les communautés privées sont visibles par leurs membres et leur propriétaire.
- Un utilisateur ne peut rejoindre directement qu'une communauté publique, avec le rôle `member`.
- Les messages de groupe exigent l'appartenance au groupe.
- Les auteurs contrôlent leurs publications et réponses.
- Les votes de sondage doivent respecter l'existence du sondage et les limites de l'index d'option.

### Signalements et modération

- Un membre ne peut créer un signalement qu'en son propre nom, avec un statut initial `pending`.
- Seuls les modérateurs et administrateurs peuvent traiter les signalements.
- Les journaux de modération ne doivent pas être visibles publiquement.
- Les suspensions et dérogations de modération nécessitent des contrôles côté serveur.

## Stockage : 14 politiques Supabase

Les règles observées couvrent :
- `community-photos` : lecture publique du bucket et modification/suppression par le propriétaire ;
- `community-private` : lecture conditionnée par la visibilité du membre, l'existence d'une référence au fichier et l'absence de suspension ; téléversement dans le dossier du membre, avec un sous-dossier `individual` pour le flux soumis à modération ;
- `chat-attachments` : lecture par les seuls participants du message, et téléversement dans le dossier personnel ;
- les opérations d'écriture/suppression réservées aux comptes non anonymes.

**Important :** le bucket Appwrite `community-photos` était vide lors de l'audit précédent. Les références `private-media:` présentes dans les profils ne sont pas des URL publiques ; elles doivent être conservées comme chemins logiques privés. Le transfert des objets, la vérification des références et la modération doivent précéder toute bascule du stockage.

## Triggers : automatismes à reproduire

Les 20 triggers identifiés réalisent notamment :
- notifications aux modérateurs après un signalement ou une alerte IA ;
- attribution automatique des badges de première publication, story, communauté et réponse ;
- notifications de demande d'ami et d'acceptation ;
- notifications de message, commentaire, like, réponse de forum, nouvelle question et nouveau contenu d'un profil suivi ;
- filtrage des notifications selon les préférences du destinataire ;
- protection contre la modification des participants d'une demande d'ami et contre des transitions de statut invalides ;
- appel du service push Railway après insertion d'un message ;
- notification des abonnés après ajout de photos à une galerie.

Ces automatismes ne sont pas assurés par la simple copie des lignes dans Appwrite. Ils doivent être portés par des services serveur ou des fonctions Appwrite, avec des opérations idempotentes pour éviter les doubles notifications et badges pendant une reprise.

## Limiteur de débit

La fonction `consume_api_rate_limit` utilise un verrou consultatif PostgreSQL pour compter et insérer atomiquement les événements par bucket. Le simple `Map` mémoire ajouté au nouveau point d'entrée de connexion Appwrite n'est pas équivalent : il ne partage pas l'état entre instances Railway et se réinitialise au redémarrage. Un limiteur distribué atomique est donc obligatoire avant la production.

## Conséquence pour Appwrite

Appwrite applique des permissions au niveau table, ligne, bucket et fichier. Une requête avec une clé API serveur contourne ces permissions ; une requête avec un JWT Appwrite respecte les permissions de l'utilisateur.

Les permissions Appwrite observées sont vides et `rowSecurity` est activé. C'est un état fermé sûr, mais pas un état prêt à l'emploi pour les membres.

Il ne faut pas ouvrir globalement les tables ou les buckets. Les conditions RLS actuelles utilisent des relations, des sous-requêtes, des fonctions et des règles contextuelles. Pour les reproduire sans perte de confidentialité :

1. Authentifier chaque demande Appwrite et vérifier la session côté serveur.
2. Lire les rôles et suspensions depuis des tables protégées.
3. Implémenter les fonctions d'autorisation `canViewMember`, `isBlockedBetween`, `isCommunityMember` et `isSuspended`.
4. Centraliser les lectures et écritures dans des services serveur qui filtrent les résultats selon l'identité.
5. Pour les données accessibles directement via un SDK client, créer des permissions de ligne calculées et mises à jour lors des changements de confidentialité, blocages, relations, membres de groupe et suspensions.
6. Ajouter des tests d'accès positifs et négatifs avec au moins deux comptes ordinaires, un compte privé, un compte bloqué, un membre de groupe, un invité et un modérateur.
7. N'activer le basculement qu'après validation de toutes les tables et des quatre buckets concernés.

## Décision de sécurité

Aucune permission Appwrite n'a été élargie pendant cet audit. Le nouveau point d'entrée de connexion est un socle serveur uniquement ; il ne signifie pas que les données du site sont déjà utilisables avec Appwrite. Le basculement reste désactivé.


## Stockage Appwrite préparé après vérification des quotas

Le projet Appwrite n'autorise qu'un seul bucket sur le plan actuel. La création de `community-private` et `chat-attachments` séparés a été refusée par la limite du plan ; aucun abonnement payant n'a été activé.

Le bucket existant a donc été configuré sans ouvrir l'accès :
- ID conservé : `community-photos`
- nom : `Weshbien2 private media`
- permissions du bucket : aucune
- sécurité par fichier : activée
- chiffrement et antivirus : activés
- transformations d'images : activées
- extensions autorisées : union des formats image, audio et vidéo utilisés par Supabase
- taille maximale : 50 000 000 octets, limite Appwrite actuelle

Le bucket a été vérifié vide après modification. Aucun fichier n'a été transféré ni supprimé.

Les trois espaces logiques doivent utiliser des dossiers distincts dans ce bucket :
- `community-photos/`
- `community-private/`
- `chat-attachments/`

Les permissions seront attribuées au niveau du fichier selon la logique des politiques Supabase. Comme le bucket n'accorde aucun accès par défaut, aucune photo n'est devenue publique.

**Écart de taille :** le bucket Supabase `chat-attachments` autorise 52 428 800 octets (50 MiB), alors que la limite maximale Appwrite est 50 000 000 octets. Les fichiers dépassant la limite Appwrite devront être refusés ou redimensionnés avant transfert ; cet écart devra être communiqué dans le parcours d'envoi.
