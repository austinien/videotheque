# Recommandations : catalogue complet, affiches et acteurs

Statut : **code testé localement** (tests automatisés avec OpenAI simulé ; cartes testées dans un navigateur avec une API simulée). **Rien n'est déployé**, aucun appel réel à OpenAI n'a été fait avec ce nouveau moteur.

## Fonctionnement

La fonction Scaleway fait la recommandation elle-même :

1. lit **tout** FILMS (sauf « À enrichir » / « À vérifier »), avec leurs genres ;
2. lit les AVIS du membre **de la session** (lien ACCES → Membre) ; absence d'avis = non vu ;
3. si la demande nomme un genre (« action », « des comédies », « SF », « polar »), seuls les films de ce genre sont proposés à l'IA ; « pas d'horreur » / « sans drame » les retire ;
4. OpenAI renvoie un JSON (identifiants + une phrase par film) ; les identifiants inconnus sont ignorés ;
5. la fonction ajoute affiche, réalisateur, 4 acteurs principaux, genres, « Déjà vu » ;
6. l'interface affiche des cartes : jusqu'à 9 films classés, 3 d'abord puis 3 de plus à chaque « Afficher plus ». Chaque carte montre l'histoire (Synopsis TMDb replié sur 4 lignes avec « Lire la suite », sinon Résumé IA) puis « Pourquoi : » (la phrase de l'IA, concrète, sans formules creuses).

## Déploiement

1. Scaleway → `videotheque-api` : sauvegarder le code actuel.
2. (Facultatif) variable `OPENAI_MODELE_RECO` (sinon `OPENAI_MODELE_TEXTE`, sinon `gpt-6-luna`).
3. Remplacer le code par `scaleway/handler.js`, Deploy. `OPENAI_API_KEY` est déjà là (import photo).
4. Fusionner la PR (interface) juste après.

Retour arrière : redéployer la sauvegarde.

Coût : environ 86 lignes de catalogue par demande, soit quelques milliers de jetons d'entrée ; les quotas `RECO_QUOTA_JOUR` / `RECO_QUOTA_TOTAL` s'appliquent toujours.

## Vitesse (23 déc. 2026)

Constat de Thomas, app sur Neon : une trentaine de secondes par demande avec 372 films. La lecture des données n'est plus en cause ; le temps part surtout dans l'appel à OpenAI. Deux raisons lues dans le code et la [documentation OpenAI](https://developers.openai.com/api/docs/guides/reasoning) :

- aucun effort de réflexion n'était demandé : GPT-6 Luna prend alors `medium` ;
- tout le catalogue (plus de 100 000 caractères) était relu à chaque demande, car il était placé après la demande et contenait les avis.

Corrections (**en service** : environ 8 secondes mesurées par Thomas au lieu d'une trentaine) :

- `OPENAI_EFFORT_RECO`, défaut `low`. Remettre `medium` si les choix sont moins bons ; `none` va plus vite encore ;
- règles et catalogue au début, puis personne, avis et demande : OpenAI garde le début en mémoire 30 min ;
- le catalogue et les règles de choix sont les mêmes : aucun film ni résumé n'est retiré ;
- une ligne « Reco : lecture … ms, IA … ms » dans les journaux Scaleway, sans la demande ni les avis.

## Films du NAS et foyers

La recommandation reste sur les DVD / Blu-ray par défaut. Les filtres « NAS » et « mon foyer » sont décrits dans [filtres-foyers.md](filtres-foyers.md).
