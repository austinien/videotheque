# Authentification Google

État au 28 déc. 2026 : **en service.** « Continuer avec Google » est le seul moyen de se connecter.

Aucun secret ne doit être collé dans ce dépôt (public) ni dans le chat.

## Fonctionnement

| Route | Rôle |
|---|---|
| `POST /connexion-google` `{credential}` | vérifie le jeton Google et renvoie un jeton de session |
| `GET /session` | membre connecté |
| `POST /deconnexion` `{partout:true}` | déconnecte tous les appareils du membre |

Toutes les autres routes demandent une session, et le membre vient toujours de cette session.

- 20 connexions Google refusées par heure et par IP → blocage temporaire (IP stockée hachée).
- Google : signature RS256 vérifiée avec les clés publiques Google, `iss`, `aud`, `exp`, `email_verified`, puis compte autorisé. À la première connexion, le `sub` Google est associé au membre ; ensuite seul ce `sub` est accepté.
- Jeton de session signé (HMAC-SHA256), 30 jours, vérifié à chaque appel avec l'état du compte (actif, version). La fiche ACCES reste 60 s en cache : une désactivation ou un changement de droits met au plus une minute à s'appliquer.
- CORS limité à `ALLOWED_ORIGIN` ; une autre origine reçoit 403.
- Quotas : 20 recommandations par membre et par jour, 60 pour toute la famille (réglables).
- Pourquoi un jeton et pas un cookie : la page (github.io) et la fonction (scw.cloud) sont deux sites différents ; les navigateurs bloquent ce type de cookie. Pour limiter le risque XSS, la page a une politique CSP stricte et n'insère jamais de HTML venant des données.

## Table ACCES (Neon)

| Colonne | Contenu |
|---|---|
| Identifiant | minuscules, chiffres, tirets : `tom`, `anne-marie`, `julien` |
| Membre | identifiant de la ligne MEMBRES |
| Actif | décoché = connexion refusée |
| Admin | ajout de films et de CD, mise à jour des fiches, foyers |
| Email Google | adresse autorisée, obligatoire pour la première connexion |
| Google sub | rempli automatiquement |
| Version session | augmente à chaque « Déconnecter tous mes appareils » |

La table COMPTEURS (Clé, Nombre, Début) sert aux quotas et au blocage par IP. La fonction la remplit seule.

## Réglages Scaleway

- Variables : `ALLOWED_ORIGIN=https://austinien.github.io`, `GOOGLE_CLIENT_ID` (public, aussi dans `app.js`), et si besoin `SESSION_JOURS`, `RECO_QUOTA_JOUR`, `RECO_QUOTA_TOTAL`.
- Secrets : `SESSION_SECRET` (au moins 32 caractères aléatoires), `NEON_DATABASE_URL` (voir [neon.md](neon.md)).
- Client OAuth Google Cloud : application Web, origine JavaScript autorisée `https://austinien.github.io`, pas d'URI de redirection.

## Tests

```
cd scaleway && npm install && npm test
```
