# Recommandations : catalogue complet, affiches et acteurs

Statut : **code testé localement** (tests automatisés avec Airtable et OpenAI simulés ; cartes testées dans un navigateur avec une API simulée). **Rien n'est déployé**, aucun appel réel à OpenAI n'a été fait avec ce nouveau moteur.

## Pourquoi « action » proposait Crash ou Ring

Dans le scénario Make « Bot Vidéothèque » :

- module 3 (Airtable, recherche FILMS) : **Limit = 10**, l'IA ne voyait que 10 films sur 86, et aucun des 14 films d'action ;
- module 4 (agrégateur) : `{{3.Genres}}` est un champ lié, il envoie des identifiants `rec…` et pas « Action » ;
- module 6 (AVIS) : limité à 10 avis ;
- ni l'affiche ni les acteurs ne sont envoyés, et la réponse est du texte brut.

## Ce qui change

La fonction Scaleway fait maintenant la recommandation elle-même (elle a déjà OpenAI et Airtable pour l'import photo) :

1. lit **tout** FILMS (sauf « À enrichir » / « À vérifier »), avec les noms des GENRES ;
2. lit les AVIS du membre **de la session** (lien ACCES → Membre) ; absence d'avis = non vu ;
3. si la demande nomme un genre (« action », « des comédies », « SF », « polar »), seuls les films de ce genre sont proposés à l'IA ; « pas d'horreur » / « sans drame » les retire ;
4. OpenAI renvoie un JSON (identifiants + une phrase par film) ; les identifiants inconnus sont ignorés ;
5. la fonction ajoute affiche, réalisateur, 4 acteurs principaux, genres, « Déjà vu » ;
6. l'interface affiche des cartes : jusqu'à 9 films classés, 3 d'abord puis 3 de plus à chaque « Afficher plus ». Chaque carte montre l'histoire (Synopsis TMDb replié sur 4 lignes avec « Lire la suite », sinon Résumé IA) puis « Pourquoi : » (la phrase de l'IA, concrète, sans formules creuses).

Le scénario Make **n'est pas modifié** et reste disponible : variable `RECO_MOTEUR=make` sur Scaleway pour y revenir.

## Déploiement

1. Scaleway → `videotheque-api` : sauvegarder le code actuel.
2. (Facultatif) variable `OPENAI_MODELE_RECO` (sinon `OPENAI_MODELE_TEXTE`, sinon `gpt-6-luna`).
3. Remplacer le code par `scaleway/handler.js`, Deploy. `OPENAI_API_KEY` est déjà là (import photo).
4. Fusionner la PR (interface) juste après. L'interface sait encore afficher l'ancien texte Make.

Retour arrière : `RECO_MOTEUR=make`, ou redéployer la sauvegarde.

Coût : environ 86 lignes de catalogue par demande, soit quelques milliers de jetons d'entrée ; les quotas `RECO_QUOTA_JOUR` / `RECO_QUOTA_TOTAL` s'appliquent toujours.
