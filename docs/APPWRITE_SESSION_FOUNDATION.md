# Socle de session Appwrite — Weshbien2

Cette étape ajoute un flux de session serveur isolé. Elle ne change pas encore le fournisseur utilisé par les pages du site et ne désactive pas Supabase.

## Routes ajoutées

### `POST /api/appwrite/login`

- Accepte un e-mail et un mot de passe.
- Vérifie l'origine de la requête.
- Applique une limite de tentatives par e-mail et par adresse IP dans le processus courant.
- Crée une session Appwrite côté serveur.
- Place le secret de session dans le cookie Appwrite `a_session_<PROJECT_ID>`, avec `HttpOnly`, `SameSite=Strict`, `Secure` en production et expiration alignée sur Appwrite.
- Ne renvoie jamais le secret de session ni les erreurs internes du fournisseur au navigateur.

La clé API Appwrite est utilisée uniquement côté serveur pour la création de session. Elle doit inclure le scope `sessions.write`. Elle ne doit jamais être ajoutée à une variable `NEXT_PUBLIC_*`.

### `GET /api/appwrite/session`

Lit le cookie de session, demande à Appwrite de vérifier la session et renvoie seulement l'identifiant, le nom, l'e-mail et les indicateurs de vérification. Les secrets ne sont pas exposés.

### `DELETE /api/appwrite/session`

Supprime la session Appwrite courante et expire le cookie local.

## Variables nécessaires

- `APPWRITE_ENDPOINT` (facultatif, défaut : `https://fra.cloud.appwrite.io/v1`)
- `APPWRITE_PROJECT_ID`
- `APPWRITE_API_KEY` avec le scope `sessions.write`

Aucune valeur secrète ne doit être inscrite dans le dépôt.

## Limites à connaître

- La limitation de tentatives utilise actuellement une mémoire locale au processus. Elle constitue une première protection, mais n'est pas distribuée entre plusieurs instances Railway et se réinitialise au redémarrage. Avant activation en production, la remplacer ou la compléter par un limiteur partagé et atomique.
- Ce flux ne crée pas encore de compte Appwrite et ne migre pas les mots de passe Supabase.
- Les pages et composants de Weshbien2 continuent d'utiliser le client Supabase existant. Ce socle ne les bascule donc pas automatiquement vers Appwrite.
- Les profils, messages, publications, fichiers, notifications et permissions doivent être migrés progressivement vers des API serveur qui vérifient les droits métier avant toute lecture ou écriture.
- Les permissions Appwrite observées restent fermées. Ne pas les ouvrir globalement.

## Vérification

Les tests unitaires couvrent le format du cookie, l'expiration, la validation de l'origine et les entrées de connexion. Le workflow GitHub doit être vert sur le dernier commit avant de considérer cette étape validée.

## Activation

Ne pas activer de basculement automatique sur la seule base de ces routes. Le mode de secours reste désactivé tant que l'adaptateur de données, l'inscription, les autorisations, les fichiers et la synchronisation ne sont pas implémentés et testés de bout en bout.
