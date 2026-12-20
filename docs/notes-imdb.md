# Notes IMDb (et Metacritic) sur les cartes

Statut : **code testé localement** (tests automatisés avec Airtable, TMDb et OMDb simulés ; interface testée dans un navigateur avec une API simulée). **Rien n'est déployé.**

## Source

TMDb ne donne pas la note IMDb. On passe par **OMDb** (gratuit, 1000 appels par jour, clé obtenue par email sur omdbapi.com) :

1. ID IMDb (`tt…`) lu sur TMDb (`movie/{id}/external_ids` ou `tv/{id}/external_ids`) ;
2. note IMDb et Metascore lus sur OMDb.

## Airtable (champs ajoutés le 20 déc. 2026 dans FILMS)

- `ID IMDb` (texte)
- `Note IMDb /10` (nombre, 1 décimale)
- `Notes MAJ le` (date) : les notes sont relues au plus tous les 30 jours.
- `Note Metacritic /100` existait déjà (vide) : il est maintenant rempli.

## Fonctionnement

- Bouton admin « ⭐ Mettre à jour les notes IMDb » (bloc import) : `POST /notes-imdb`, 20 films par appel ; l'interface rappelle jusqu'à ce qu'il n'en reste plus. Un film = 1 appel OMDb.
- Quota OMDb atteint : arrêt propre, les films restants seront traités au prochain clic.
- Films sans ID TMDb ou sans note IMDb : datés quand même, pour ne pas les redemander tous les jours.
- Cartes de recommandation et de recherche : « ★ IMDb 8,3 · TMDb 7,9 ».
- La consigne de l'IA reçoit aussi la note IMDb.
- Après un import photo, recliquer sur le bouton pour noter les nouveaux films.

## Déploiement

1. Scaleway → `videotheque-api` : sauvegarder le code actuel.
2. Ajouter le **secret** `OMDB_API_KEY` (dans les variables secrètes, jamais dans le dépôt ni dans le chat).
3. Remplacer le code par `scaleway/handler.js`, Deploy.
4. Fusionner la PR, puis cliquer sur « Mettre à jour les notes IMDb ».

Retour arrière : redéployer la sauvegarde. Les nouveaux champs Airtable peuvent rester.
