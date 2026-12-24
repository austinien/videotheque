# Import des films depuis des photos — mise en place

Statut au 20 déc. 2026 : **déployé et utilisé en réel.**

- 19 déc. : clé OpenAI dédiée `videotheque-api` (Restricted, Responses en écriture seule, plafond strict 3 $/mois, 360 jours) et jeton TMDb v4 dans les secrets Scaleway `OPENAI_API_KEY` / `TMDB_TOKEN` ; fonction déployée (timeout 300 s) ; PR 2, 3, 4 et 6 fusionnées.
- Premier essai réel (3 DVD) vérifié dans Airtable : fiches complètes, GENRES et PERSONNES créés automatiquement par `typecast`, exemplaires liés. Puis import des 8 photos du premier lot : 81 films et 81 exemplaires DVD.
- Séries (PR 6, champ `Type`) déployées après cet import : **aucune série importée à ce jour**. Les séries du premier lot (Le Tour du monde en 80 jours, Lady Oscar, Alfred Hitchcock présente, Il était une fois… les Amériques) restent à importer.
- Contrôle a posteriori : deux fiches semblent mal identifiées et sont à corriger à la main ou à réimporter — « Il était une fois en Amérique » (film de Leone, ID 311) pour le boîtier de la série animée « Il était une fois… les Amériques », et « Frankenstein » (ID 1062722, version 2025) pour un DVD sans doute plus ancien.

Aucun secret ne doit être collé dans ce dépôt (public) ni dans le chat.

## Fonctionnement

| Étape | Route | Écrit dans Airtable ? |
|---|---|---|
| Lecture d'une photo | `POST /analyser-photo` `{image}` | Non (seulement le compteur de quota) |
| Validation | écran « Ajouter des films », dans l'app | Non |
| Import | `POST /importer` `{elements:[{tmdbId, support, coffret?, steelbook?, emplacement?, proprietaire?, doublon?}]}` | Oui : FILMS (si nouveau) + EXEMPLAIRES |

- Les deux routes sont **réservées à un compte Admin** de la table ACCES (vérifié côté serveur à partir de la session).
- La photo est réduite à 3200 px dans le navigateur (CD : 2048 px) et lue en `detail: original`, ou `high` si le modèle refuse, envoyée à OpenAI (`store: false`), puis oubliée : elle n'est stockée nulle part.
- Pour chaque titre lu, le serveur cherche 3 candidats TMDb (titre + année, puis sans année, et titre original s'il est écrit sur le boîtier) et indique si l'ID TMDb est déjà dans FILMS, avec les supports des exemplaires existants.
- Les noms lus sur le boîtier (« de David Cronenberg », « Leslie Howard, Bette Davis ») sont cherchés dans TMDb : un candidat de leur filmographie est remonté et marqué « Confirmé par le casting ». C'est ce qui départage les homonymes et les remakes (Crash, L'Emprise, Dracula…).
- La consigne de lecture a été réglée sur les 8 photos réelles du 19 déc. 2026 : piles couchées et tranches à l'envers, compilations à plusieurs films (Movie Power, coffret Noël 4 DVD, Spécial hits comédies), séries en volumes comptées une fois (Le Tour du monde en 80 jours, Lady Oscar, Alfred Hitchcock présente), disques « DVD 1 / DVD 2 » d'un même film, mentions « Version longue », « Édition spéciale » reprises dans Édition.
- À l'import, le serveur relit TMDb lui-même (pas de confiance dans les données du navigateur) et remplit : Titre, Titre original, Année, Affiche, Synopsis, Durée, Note TMDb /10, ID TMDb, Genres, Réalisateurs, 5 Acteurs principaux, Tags / ambiance (uniquement la liste autorisée), Résumé IA. « À enrichir » reste décoché : le scénario Make d'enrichissement n'est pas utilisé pour ces films et n'est pas modifié.
- Doublons : un film est reconnu par son ID TMDb. Si un exemplaire du même support existe déjà, l'import est refusé ; un deuxième clic confirme que c'est un 2e exemplaire.
- Propriétaire : champ « Propriétaire » d'EXEMPLAIRES (lien vers MEMBRES, créé dans Airtable le 22 déc. 2026). À l'import, la personne connectée est proposée pour tout le lot, et chaque carte peut avoir un autre propriétaire. Le serveur refuse un identifiant absent de MEMBRES. Vide = pas renseigné ; plusieurs membres (à saisir dans Airtable) = exemplaire commun. Les cartes de films affichent « 📀 DVD à Tom ». Code testé localement, à déployer.
- Titre introuvable : nouvelle recherche avec un titre raccourci (« Smitty le chien » → « Smitty »), carte à vérifier.
- Coffret non détaillé (« Kenshin : la trilogie ») : la saga TMDb est cherchée et chaque film devient une carte, avec le nom du coffret.
- Séries : cherchées dans TMDb « séries » (numérotation distincte des films), importées dans FILMS avec **Type = Série** ; Réalisateurs = créateurs de la série, Durée = durée d'un épisode, volumes / intégrale dans Édition de l'exemplaire. Le champ Type vide vaut Film (fiches antérieures). Les doublons sont détectés sur le couple (Type, ID TMDb).
- Le scénario Make de recommandation lit toute la table FILMS : les séries peuvent donc être proposées. À filtrer plus tard (`{Type}!="Série"`) si ce n'est pas souhaité.

- Photo non lue : l'écran liste chaque photo concernée avec son numéro (son rang dans la sélection) et la cause, et « Relire » les renvoie sans les rechoisir. Chaque relecture compte dans le quota du jour. Un titre que TMDb ne peut pas chercher sort « introuvable » au lieu de faire échouer la photo entière.
- Boîtiers manquants : l'IA compte d'abord les boîtiers visibles, puis décrit ceux qu'elle ne reconnaît pas (place et raison) ; l'écran les liste par photo. Un titre deviné (confiance basse) a sa carte, mais décochée.
- Carte bloquée : si l'IA hésite entre film, série et coffret, les deux catégories TMDb sont cherchées et la carte arrive décochée. Sur chaque carte, « Corriger le titre » relance la recherche (`POST /chercher-tmdb {titre, media}`, année possible à la fin du titre) sans compter dans le quota de photos.
- DVD absent de TMDb (concert, promo) : « Ajouter sans fiche » crée une fiche avec le titre et le type seulement, « À vérifier » coché ; elle est reconnue ensuite par son titre. « Ajouter un DVD par son titre » crée une carte sans photo.
- Liste : cartes bloquées puis à vérifier en tête, sûres ensuite, déjà possédées à la fin. Après l'import, les cartes importées et les doublons non cochés disparaissent ; restent les refus et les cartes non cochées.
- Limite de réponse de l'IA : 32 000 jetons par photo (réflexion comprise) et 220 s, 150 titres au plus (le surplus est signalé). Avec l'ancienne limite de 4 000, une étagère bien remplie pouvait être coupée en route (« Réponse illisible d'OpenAI »). Déduit du code et des tests simulés, pas des journaux Scaleway.
- Premier carton réel (23 déc. 2026, environ 76 boîtiers) : 80 titres lus, 1 signalé non reconnu, 10 141 + 6 304 jetons, soit environ 4 centimes de dollar.

## Compléter les fiches

Bouton « Compléter les affiches manquantes » (`POST /completer-fiches`, admin) : traite les fiches sans affiche ou sans ID TMDb, 40 par appel. Fiche retrouvée par ID TMDb, sinon ID IMDb, sinon même titre et même année. Seuls les champs vides sont remplis ; les cas douteux sont listés à l'écran et laissés tels quels. OpenAI n'est appelé que si le résumé ou les tags manquent.

## Coûts

- Lecture : modèle `OPENAI_MODELE_VISION` (défaut `gpt-6.1-terra`, 1 $ / 5 $ par million de jetons en entrée / sortie au 19 déc. 2026). Le nombre de jetons de chaque photo s'affiche à l'écran. `OPENAI_EFFORT_VISION` (facultatif, ex. `low`) réduit la réflexion, donc la durée et le coût.
- Tags et résumé : `OPENAI_MODELE_TEXTE` (défaut `gpt-6-luna`), un appel par **nouveau** film.
- Quota : `PHOTOS_QUOTA_JOUR` (défaut 30 photos par jour pour toute la famille), vérifié **avant** l'appel OpenAI.
- La limite de dépense du projet OpenAI affichée « Limit not enforced » ne bloque rien. Le plafond réel est le crédit prépayé, si la recharge automatique est désactivée.

## Mise en place (écran par écran, avec captures si l'interface diffère)

1. **OpenAI** : créer une clé restreinte dédiée « videotheque-api » (droit d'écriture sur Responses uniquement si l'option existe) et la coller directement dans le secret Scaleway `OPENAI_API_KEY`.
2. **TMDb** : themoviedb.org → Paramètres → API → « Jeton d'accès en lecture à l'API » (le long jeton v4, pas la clé v3), à coller dans le secret Scaleway `TMDB_TOKEN`.
3. **Scaleway** : sauvegarder le code actuel de `videotheque-api`, ajouter les deux secrets, éventuellement les variables `OPENAI_MODELE_VISION`, `OPENAI_MODELE_TEXTE`, `PHOTOS_QUOTA_JOUR`, remplacer le code par `scaleway/handler.js`, Deploy. Vérifier que le délai maximal (timeout) de la fonction est d'au moins 120 s.
4. **GitHub Pages** : fusionner la PR (`index.html`, `app.js`).
5. **Premier essai** : une photo de 5 à 10 boîtiers connus, vérifier les cartes, importer 1 ou 2 films, contrôler FILMS / EXEMPLAIRES / GENRES / PERSONNES dans Airtable.

## Tests

```
cd scaleway && npm test
```
