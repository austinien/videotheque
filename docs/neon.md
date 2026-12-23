# Vidéothèque dans Neon (Postgres)

État au 23 déc. 2026.

- **Films : en service sur Neon** (372 fiches copiées et comparées avec Airtable, premier import photo vérifié).
- **CDthèque : code testé localement, pas encore déployé ni copié.** Voir « Passage de la CDthèque ».

## Pourquoi

L'offre gratuite d'Airtable s'arrête à 1 000 enregistrements par base (2 par DVD) et 1 000 appels API par mois. L'offre gratuite de Neon donne 1 Go et ne compte pas les appels, mais le calcul (100 heures-CU par mois, la base s'endort après 5 min sans activité) et le trafic (5 Go par mois). Limites à jour : <https://neon.com/docs/introduction/plans>.

## Ce qui change

| Données | Avant | Après |
|---|---|---|
| FILMS, EXEMPLAIRES, AVIS, MEMBRES, ACCES, COMPTEURS | base Airtable « Ma Vidéothèque » | Neon |
| Genres | table GENRES | noms en clair dans FILMS |
| Affiches | fichiers Airtable | adresse de l'image TMDb |
| CDthèque (ARTISTES, ALBUMS, EXEMPLAIRES_MUSIQUE) | base Airtable « Ma CDthèque » | Neon, après l'étape ci-dessous |
| Pochettes de CD | fichiers Airtable | adresse de l'image (Cover Art Archive ou Deezer) |

- Dans `scaleway/handler.js`, `commeAirtable()` répond dans le format d'Airtable : les écrans et les règles (avis individuels, membre tiré de la session) ne changent pas.
- Les tables et les colonnes gardent les mêmes noms, lisibles dans le Table Editor de Neon.
- Non copiés : les champs de PIN, les avatars, les compteurs de quotas et les avis vides.
- La première demande après une pause peut être un peu plus lente, le temps que la base se réveille.

## Réglages Scaleway

| Nom | Type | Valeur |
|---|---|---|
| `NEON_DATABASE_URL` | **secret** | adresse de connexion copiée depuis Neon |
| `STOCKAGE` | variable | `neon` pour basculer ; absent = Airtable |

## Mise en service, dans l'ordre

1. **Neon** : créer un compte gratuit sur neon.com, puis un projet `videotheque`, région **AWS Europe (Frankfurt)**.
2. **Neon** : cliquer sur **Connect** et copier l'adresse `postgresql://…`. Elle contient le mot de passe : ne la coller que dans Scaleway.
3. **Scaleway** : sauvegarder le code actuel, ajouter le secret `NEON_DATABASE_URL`, remplacer le code par `scaleway/handler.js`, Deploy. L'app utilise toujours Airtable.
4. **GitHub** : fusionner la PR (elle ajoute le bouton de copie).
5. **Arrêter les imports et les avis** le temps des étapes 6 et 7.
6. **App**, connecté en admin : recharger la page, puis « 🗄️ Copier la collection vers Neon ». Attendre « Copie terminée et vérifiée ». En cas d'erreur, recliquer : la copie repart de zéro et ne modifie jamais Airtable.
7. **Scaleway** : ajouter la variable `STOCKAGE` = `neon`, Deploy.
8. **Vérifier** : une recherche de film, un avis, un import photo.

Après la bascule, les modifications faites à la main dans Airtable ne sont plus vues par l'app.

## Passage de la CDthèque

Avec cette version du code, `STOCKAGE=neon` vaut aussi pour les CD : dès le déploiement, l'onglet Musique lit Neon. Il n'y avait que 4 albums le 23 déc., donc pas de bouton de copie : la copie se fait directement en SQL, avec les mêmes identifiants.

1. Ne plus ajouter de CD.
2. Créer les 3 tables musique dans Neon, y copier les albums, artistes et exemplaires, puis comparer avec Airtable.
3. Scaleway : sauvegarder le code, remplacer par `scaleway/handler.js`, Deploy.
4. Vérifier l'onglet Musique, puis ajouter un CD.

Retour arrière : redéployer le code sauvegardé, l'onglet relit alors la base Airtable « Ma CDthèque ».

## Retour arrière

Supprimer la variable `STOCKAGE`, puis Deploy : l'app relit Airtable, dans l'état du jour de la copie. Ce qui a été ajouté dans Neon entre-temps y reste mais n'est pas recopié vers Airtable. La copie est ensuite refusée si l'app a déjà créé des fiches ou des avis dans Neon, pour ne pas les effacer.

## Limites connues

- L'ancien moteur `RECO_MOTEUR=make` lit Airtable : après la bascule, il ne voit plus les nouveaux films.
- L'offre gratuite de Neon ne garde que 6 h d'historique. Une sauvegarde régulière reste à prévoir ; la base Airtable garde l'état du jour de la copie.

## Tests

`cd scaleway && npm install && npm test`. PGlite ne sert qu'aux tests : la fonction déployée reste un seul fichier sans dépendance.
