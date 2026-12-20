# CDthèque : onglet Musique — mise en place

Statut : **code testé localement**. La fonction Scaleway a des tests automatisés, avec MusicBrainz et Airtable simulés. L'écran a été testé dans un navigateur, en clair et en sombre, avec une API simulée. **Rien n'est déployé, et aucun appel réel à MusicBrainz n'a encore été fait** : le format des réponses vient de la documentation MusicBrainz et reste à confirmer au premier essai.

Les **tables Airtable sont déjà créées** (20 déc. 2026). Les tables films (FILMS, EXEMPLAIRES, PERSONNES, GENRES, AVIS) ne sont pas touchées.

Aucun secret n'est nécessaire : MusicBrainz est public et sans clé.

## Ce que ça fait

- Deux onglets en haut de l'app : 🎬 Films / 🎵 Musique. L'app se rouvre sur le dernier onglet utilisé.
- **Catalogue** (tous les membres) : une grille de pochettes avec :
  - une recherche instantanée (artiste, album, genre, label, ambiance, emplacement) ;
  - des filtres par genre et par support ;
  - un tri par artiste, album, année ou date d'ajout.
  
  Toucher un album montre ses pistes, son label et sa durée.
- **Ajouter un CD** (Admin seulement) : on tape un titre (avec l'artiste si besoin) ou les chiffres du code-barres. MusicBrainz propose jusqu'à 8 albums, avec leur pochette, en privilégiant une édition CD française. Il signale aussi ce qui est déjà dans la CDthèque. Un clic sur « Ajouter » crée l'album et son exemplaire.
- Doublons :
  - un album est reconnu par son ID MusicBrainz de « release group » (toutes ses éditions confondues) ;
  - si un exemplaire du même support existe déjà, il faut un second clic pour confirmer un 2e exemplaire.

## Tables Airtable

| Table | Contenu |
|---|---|
| ARTISTES | Nom, ID MusicBrainz, Photo, Albums (lien) |
| ALBUMS | Titre, Artistes (lien), Année, Pochette, Genres, Type (Album, Compilation, Live, Single / EP, Bande originale), Label, Pistes, Durée (min), Tags / ambiance, Résumé IA, ID MusicBrainz, À vérifier, Exemplaires (lien) |
| EXEMPLAIRES_MUSIQUE | Exemplaire, Album (lien), Support (CD, Vinyle, Coffret CD, Cassette, SACD), Édition, Code-barres, ID MusicBrainz release, Emplacement, Prêté à, Notes |

- **Genres** : MusicBrainz donne des genres anglais très détaillés (« art rock », « chanson française »…). Ils sont ramenés à la liste du champ, et le reste est ignoré.
- **Tags / ambiance** et **Résumé IA** restent vides pour l'instant. Ils serviront à l'étape « recherche en langage naturel ».
- **Pochette** : l'adresse Cover Art Archive est donnée à Airtable, qui télécharge l'image lui-même.

## Routes de la fonction Scaleway

| Route | Qui | Écrit dans Airtable ? |
|---|---|---|
| `GET /musique-catalogue` | tout membre connecté | Non |
| `POST /musique-chercher` `{q, artiste?}` | Admin | Non |
| `POST /musique-importer` `{elements:[{releaseId, support, emplacement?, edition?, doublon?}]}` | Admin | Oui : ARTISTES, ALBUMS (si nouveau), EXEMPLAIRES_MUSIQUE |

Le serveur relit MusicBrainz lui-même à l'import : il ne fait pas confiance aux données du navigateur. Il respecte la limite de MusicBrainz (1 requête par seconde) et envoie un User-Agent identifiable, comme MusicBrainz l'exige. L'import est limité à 10 albums par appel.

## Coûts

- MusicBrainz et Cover Art Archive : gratuits.
- Aucun appel OpenAI ni TMDb dans cette étape.
- Airtable : 1 album = 1 à 3 enregistrements (album, exemplaire, artiste s'il est nouveau). Pense à la limite d'enregistrements de ton offre.

## Mise en place (écran par écran, avec captures si l'interface diffère)

⚠️ Attends d'avoir fini ta série d'imports de films avant de redéployer la fonction.

1. **Scaleway** :
   - Sauvegarde le code actuel de `videotheque-api`.
   - Remplace-le par `scaleway/handler.js`, puis clique sur Deploy.
   - Aucun nouveau secret à ajouter. La variable `MUSICBRAINZ_UA` est facultative.
2. **GitHub Pages** : fusionne la PR (`index.html`, `app.js`, `style.css`, `sw.js`). Le service worker passe en v2, donc l'app installée se met à jour toute seule.
3. **Premier essai** :
   - Onglet 🎵, puis « Ajouter un CD ».
   - Essaie avec un code-barres, puis avec un titre et un artiste.
   - Ajoute 1 ou 2 CD, puis vérifie ALBUMS, ARTISTES et EXEMPLAIRES_MUSIQUE dans Airtable, en particulier que la pochette s'est bien téléchargée.

Si tu fusionnes la PR avant de déployer Scaleway, l'onglet Musique affiche simplement « Route inconnue ». Rien d'autre n'est cassé.

## Tests

```
cd scaleway && npm test
```

`test/musique.test.mjs` vérifie :
- les droits : Admin pour chercher et ajouter, tout membre connecté pour le catalogue ;
- la recherche par titre et par code-barres ;
- le choix de l'édition française ;
- les créations dans les trois tables ;
- les doublons et les 2e exemplaires ;
- les bandes originales sur double CD ;
- les entrées invalides et le catalogue.

## Étapes suivantes (proposées, pas faites)

1. Import par photo de tranches de CD : même chaîne que les films, avec la lecture OpenAI puis la recherche MusicBrainz.
2. Recherche en langage naturel (« un truc calme pour un dîner ») : tags et résumé IA à l'ajout, puis recommandation comme pour les films.
3. Lecture du code-barres avec l'appareil photo, sur les navigateurs qui le permettent.
