# CDthèque : onglet Musique — mise en place

Historique :
- 20 déc. 2026, PR 15 : catalogue et ajout par titre ou code-barres tapé. Déployé et fusionné.
- 20 déc. 2026, PR 16 : ajout par photo (code-barres, pochette, tranches). Déployé et fusionné.
- PR suivante : photo de plusieurs CD avec cases à cocher et « Ajouter la sélection » ; relance automatique quand MusicBrainz répond « occupé » ; bouton « Réessayer » ; éditions DVD reléguées derrière les CD. Demande un nouveau déploiement Scaleway.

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
- **Photo du CD** (Admin seulement) :
  - Si le téléphone sait lire les codes-barres (Chrome sur Android), il le lit lui-même, gratuitement, puis MusicBrainz est interrogé.
  - Sinon (iPhone, code-barres absent ou inconnu), la photo est envoyée à OpenAI (`store: false`), qui lit le titre, l'artiste et le code-barres s'il est net. Ça marche pour une pochette, le dos d'un boîtier ou une rangée de tranches (15 disques maximum par photo). Pour chaque disque, MusicBrainz propose jusqu'à 3 albums.
  - Pour chaque disque, le premier album proposé est coché, sauf s'il est déjà dans la CDthèque avec le même support. On décoche ou on coche un autre album, on change le support du disque si besoin, puis on clique sur **Ajouter la sélection**. L'envoi se fait par paquets de 5.
  - Un disque que MusicBrainz n'a pas pu chercher a un bouton **🔁 Réessayer**.
  - La photo n'est stockée nulle part. Rien n'est écrit dans Airtable avant le clic sur « Ajouter ».
- **Ajouter un CD** (Admin seulement) : on tape un titre (avec l'artiste si besoin) ou les chiffres du code-barres. MusicBrainz propose jusqu'à 8 albums, avec leur pochette, en privilégiant une édition CD française. Il signale aussi ce qui est déjà dans la CDthèque. Un clic sur « Ajouter » crée l'album et son exemplaire.
- Doublons :
  - un album est reconnu par son ID MusicBrainz de « release group » (toutes ses éditions confondues) ;
  - si un exemplaire du même support existe déjà, il faut un second clic pour confirmer un 2e exemplaire.

## Tables Airtable

Depuis le 20 déc., la musique vit dans une **base séparée « Ma CDthèque »** (`appyPiZ4oh3sOg7CV`), pour ne pas épuiser les 1 000 enregistrements de la base films (offre gratuite). La fonction la trouve grâce à la variable `AIRTABLE_BASE_MUSIQUE`. Sans cette variable, elle utilise la base films comme avant. Voir [limites-airtable.md](limites-airtable.md).

| Table | Contenu |
|---|---|
| ARTISTES | Nom, ID MusicBrainz, Albums (lien) |
| ALBUMS | Titre, Artistes (lien), Année, Pochette, Genres, Type (Album, Compilation, Live, Single / EP, Bande originale), Label, Pistes, Durée (min), Tags / ambiance, Résumé IA, ID MusicBrainz, ID Deezer, À vérifier, Exemplaires (lien) |
| EXEMPLAIRES_MUSIQUE | Exemplaire, Album (lien), Support (CD, Vinyle, Coffret CD, Cassette, SACD), Édition, Code-barres, ID MusicBrainz release, Emplacement, Prêté à, Notes |

- **Genres** : MusicBrainz donne des genres anglais très détaillés (« art rock », « chanson française »…). Ils sont ramenés à la liste du champ, et le reste est ignoré.
- **Tags / ambiance** et **Résumé IA** restent vides pour l'instant. Ils serviront à l'étape « recherche en langage naturel ».
- **Pochette** : l'adresse Cover Art Archive est donnée à Airtable, qui télécharge l'image lui-même.

## Routes de la fonction Scaleway

| Route | Qui | Écrit dans Airtable ? |
|---|---|---|
| `GET /musique-catalogue` | tout membre connecté | Non |
| `POST /musique-chercher` `{q, artiste?}` | Admin | Non |
| `POST /musique-analyser-photo` `{image}` | Admin | Non (seulement le compteur de quota) |
| `POST /musique-importer` `{elements:[{releaseId, support, emplacement?, edition?, doublon?}]}` | Admin | Oui : ARTISTES, ALBUMS (si nouveau), EXEMPLAIRES_MUSIQUE |

Le serveur relit MusicBrainz lui-même à l'import : il ne fait pas confiance aux données du navigateur. Il respecte la limite de MusicBrainz (1 requête par seconde) et envoie un User-Agent identifiable, comme MusicBrainz l'exige.

MusicBrainz compte cette limite **par adresse IP**. Or les fonctions Scaleway partagent leurs adresses de sortie, ce qui provoquait des « MusicBrainz est occupé » presque à chaque fois.

**Depuis le 20 déc.**, c'est le navigateur qui interroge MusicBrainz, depuis l'adresse IP de la maison, à 1 requête par seconde :
- la recherche, les codes-barres et les fiches complètes à l'import passent tous par le navigateur ;
- la fonction Scaleway ne fait plus que trier les résultats, repérer les doublons (route `POST /musique-candidats`) et écrire dans Airtable ;
- elle ne garde des fiches envoyées que les champs utiles, raccourcis et vérifiés. Ces routes sont réservées aux admins ;
- si MusicBrainz ne répond pas au navigateur, l'app repasse automatiquement par l'ancienne recherche côté serveur.

Pour la photo, `rechercher:false` demande au serveur de seulement lire la photo, puis le navigateur cherche chaque disque.

**Deezer en secours** (ajouté le 20 déc., après un essai à 4 disques trouvés sur 9) :
- Quand MusicBrainz ne connaît pas un disque, ou ne répond pas au navigateur, la fonction Scaleway le cherche sur Deezer (route `POST /musique-deezer`, gratuite et sans clé). Elle essaie le code-barres (EAN à 13 chiffres ou UPC à 12), puis titre + artiste, puis le titre seul.
- Ces albums ont un `releaseId` de la forme `dz:123456`. À l'import, la fonction relit la fiche Deezer, qui donne les pistes, le label, la date et la pochette.
- Dans ALBUMS, le champ **ID Deezer** remplace alors « ID MusicBrainz » et sert à repérer les doublons. Les artistes sont retrouvés par leur nom.
- Limite connue : un même album ajouté une fois par MusicBrainz et une fois par Deezer n'est pas reconnu comme doublon.
- Ce qui est testé : les tests simulent Deezer. Le format des réponses vient de la documentation publique de Deezer et n'a pas pu être essayé en réel depuis ici.

## Coûts

- MusicBrainz et Cover Art Archive : gratuits.
- Recherche par titre ou code-barres tapé, et code-barres lu par le téléphone : aucun appel OpenAI.
- Lecture de photo par OpenAI : même modèle (`OPENAI_MODELE_VISION`) et **même quota journalier** (`PHOTOS_QUOTA_JOUR`, compteur partagé avec les photos de films). Le nombre de jetons s'affiche à l'écran.
- Airtable : 1 album = 1 à 3 enregistrements (album, exemplaire, artiste s'il est nouveau), dans la base « Ma CDthèque ».
- Appels API Airtable : un ajout de 10 CD coûte environ 5 appels (lectures groupées, puis créations par lots de 10), au lieu d'environ 40 avant.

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

1. Recherche en langage naturel (« un truc calme pour un dîner ») : tags et résumé IA à l'ajout, puis recommandation comme pour les films.
