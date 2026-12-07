# Authentification PIN + Google — mise en place

Statut : **code testé localement** (tests automatisés avec Airtable, Google et Make simulés, et l'interface testée dans un navigateur avec une API simulée). **Rien n'est encore déployé.** Les écrans Airtable, Google Cloud et Scaleway décrits ici sont des indications : si ton interface diffère, prends une capture.

Aucun secret ne doit être collé dans ce dépôt (public) ni dans le chat.

## Ce qui change

| Avant | Après |
|---|---|
| `GET /membres` via Make | `GET /membres` lit directement la table ACCES (prénoms des comptes actifs avec PIN) |
| `GET /recommandation?membre=…&demande=…` public | `POST /recommandation` `{demande}` avec jeton ; le membre vient de la session |
| CORS `*` | CORS limité à `ALLOWED_ORIGIN` ; une autre origine reçoit 403 |
| — | `POST /connexion-pin` `{membre, pin}`, `POST /connexion-google` `{credential}` |
| — | `GET /session`, `POST /deconnexion` `{partout:true}`, `POST /definir-pin` `{pin, membre?}` |

Le scénario Make « Bot Vidéothèque » **ne change pas** : la fonction l'appelle toujours en GET avec `membre` (le prénom, tiré de la session) et `demande`.

Sécurité :
- PIN de 6 à 12 chiffres, haché avec scrypt (sel aléatoire) après mélange avec un secret serveur `PIN_PEPPER` : une fuite d'Airtable seule ne permet pas de retrouver les PIN.
- 5 PIN faux → compte bloqué 15 min. 20 échecs par heure et par IP (IP stockée hachée).
- Google : signature RS256 vérifiée avec les clés publiques Google, `iss`, `aud`, `exp`, `email_verified`, puis compte autorisé ; à la première connexion le `sub` Google est associé au membre, ensuite seul ce `sub` est accepté.
- Jeton de session signé (HMAC-SHA256), 30 jours, vérifié à chaque appel avec l'état du compte (actif, version). « Déconnecter tous mes appareils » incrémente la version.
- Quotas : 20 recommandations par membre et par jour, 60 pour toute la famille (réglables).
- Pourquoi un jeton et pas un cookie : la page (github.io) et la fonction (scw.cloud) sont deux sites différents ; les navigateurs bloquent ce type de cookie. Pour limiter le risque XSS, la page a une politique CSP stricte et n'insère jamais de HTML venant des données.

## Étape 1 — Airtable : table ACCES

Dans la base `Ma Vidéothèque`, crée une table **ACCES** avec exactement ces champs :

| Champ | Type | Remarque |
|---|---|---|
| Identifiant | Texte une ligne (champ principal) | minuscules, chiffres, tirets : `tom`, `anne-marie`, `julien` |
| Membre | Lien vers MEMBRES | un seul membre |
| Prénom | Recherche (lookup) : Membre → Prénom | doit correspondre au prénom utilisé par le scénario Make |
| Actif | Case à cocher | |
| Admin | Case à cocher | coche-la seulement pour toi |
| Email Google | E-mail | adresse Google autorisée (facultatif) |
| Google sub | Texte une ligne | laisse vide, rempli automatiquement |
| Hash PIN | Texte une ligne | laisse vide, rempli par l'application |
| Version session | Nombre entier | 0 |
| Échecs PIN | Nombre entier | 0 |
| Bloqué jusqu'à | Date avec heure, fuseau GMT pour tous | laisse vide |

Puis une ligne par membre (Tom en Admin avec ton adresse Google).

## Étape 2 — Airtable : table COMPTEURS

| Champ | Type |
|---|---|
| Clé | Texte une ligne (champ principal) |
| Nombre | Nombre entier |
| Début | Date avec heure, fuseau GMT pour tous |

Aucune ligne à créer : la fonction s'en charge.

## Étape 3 — Airtable : jeton d'accès

airtable.com/create/tokens → nouveau jeton « videotheque-api », scopes `data.records:read` et `data.records:write`, accès **uniquement** à la base `Ma Vidéothèque`. Copie-le directement dans le secret Scaleway (étape 5), pas ailleurs. Note l'identifiant de base `app…` (visible dans l'URL de la base, ce n'est pas un secret).

## Étape 4 — Google Cloud : client OAuth

console.cloud.google.com → nouveau projet « Ma Vidéothèque » → API et services → Écran de consentement OAuth (Externe, nom de l'app, ton email) → Identifiants → Créer → ID client OAuth → Application Web → Origines JavaScript autorisées : `https://austinien.github.io` (rien d'autre). Pas d'URI de redirection.

L'ID client (`…apps.googleusercontent.com`) n'est pas secret : il va dans `app.js` (`GOOGLE_CLIENT_ID`) et dans la variable Scaleway `GOOGLE_CLIENT_ID`.

## Étape 5 — Scaleway

1. **Sauvegarde** : copie le code actuel de `videotheque-api` dans un fichier sur ton ordinateur.
2. Génère deux valeurs aléatoires, une pour `SESSION_SECRET` et une pour `PIN_PEPPER`, dans la console du navigateur (F12) :
   `crypto.getRandomValues(new Uint8Array(32)).reduce((s,b)=>s+b.toString(16).padStart(2,"0"),"")`
   Colle chaque résultat directement dans Scaleway. **Garde `PIN_PEPPER` dans un gestionnaire de mots de passe** : s'il change, tous les PIN doivent être redéfinis.
3. Variables d'environnement : `ALLOWED_ORIGIN=https://austinien.github.io`, `GOOGLE_CLIENT_ID=…`, `AIRTABLE_BASE_ID=app…` (facultatif : `SESSION_JOURS`, `RECO_QUOTA_JOUR`, `RECO_QUOTA_TOTAL`).
4. Secrets : `SESSION_SECRET`, `PIN_PEPPER`, `AIRTABLE_TOKEN`, `MAKE_RECOMMANDATION_URL` (existant). `MAKE_MEMBRES_URL` ne sert plus.
5. Mémoire : passer à 256 MB est conseillé (le calcul scrypt est plus rapide avec plus de CPU).
6. Remplace le code par `scaleway/handler.js`, handler `handler.handle`, puis Deploy.

## Étape 6 — Publier l'interface

Fusionner la PR (`index.html` + `app.js`) juste après le déploiement Scaleway : entre les deux, l'ancienne page ne fonctionne plus.

## Étape 7 — Premier accès

1. Ouvre le site, « Continuer avec Google » avec l'adresse mise dans ACCES pour Tom.
2. Dans « Mon compte », définis ton PIN, puis ceux des autres membres (identifiant).
3. Les membres peuvent ensuite changer leur PIN eux-mêmes.

## Étape 8 — Vérifications et nettoyage

- Sans connexion, `/recommandation` doit répondre 401 ; depuis une autre origine, 403.
- 5 mauvais PIN → message de blocage ; compte Google non listé → refus.
- Désactiver le scénario Make « Liste membres vidéothèque » une fois tout validé.
- Ajouter des alertes de budget Scaleway et OpenAI.

## Tests

```
cd scaleway && npm test
```
