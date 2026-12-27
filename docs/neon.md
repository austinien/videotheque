# Vidéothèque dans Neon (Postgres)

État au 28 déc. 2026 : **toutes les données de l'app sont dans Neon** (films, avis, accès, compteurs et CDthèque). Le code ne sait plus lire Airtable ni appeler Make.

## Organisation

| Tables | Contenu |
|---|---|
| FILMS, EXEMPLAIRES, AVIS, MEMBRES | la vidéothèque ; les genres sont en clair dans FILMS |
| ACCES, COMPTEURS | connexions et quotas, voir [authentification.md](authentification.md) |
| ALBUMS, ARTISTES, EXEMPLAIRES_MUSIQUE | la CDthèque |

- Les colonnes sont décrites dans `NEON_TABLES`, au début de `scaleway/handler.js`, et lisibles dans le Table Editor de Neon.
- Les affiches et les pochettes sont des adresses d'images (TMDb, Cover Art Archive, Deezer).
- Dans le code, une fiche a la forme `{ id, createdTime, fields }` : liens en listes d'identifiants, champs vides absents. Les filtres s'écrivent `{Champ}="valeur"`, `AND(…)`, `OR(…)`, `NOT(…)` ; `formuleVersSql()` les traduit en SQL avec les valeurs en paramètres et refuse toute autre forme.
- La première demande après une pause peut être un peu plus lente, le temps que la base se réveille.

## Réglage Scaleway

| Nom | Type | Valeur |
|---|---|---|
| `NEON_DATABASE_URL` | **secret** | adresse de connexion copiée depuis Neon ; elle contient le mot de passe |

## Déploiement du ménage (28 déc. 2026)

1. **Scaleway** : sauvegarder le code actuel, remplacer par `scaleway/handler.js`, Deploy.
2. **GitHub** : fusionner la PR.
3. **Vérifier** : une connexion, une recommandation, une recherche de film, un avis, l'onglet Musique.
4. **Seulement ensuite**, supprimer dans Scaleway les réglages qui ne servent plus : `STOCKAGE`, `AIRTABLE_BASE_ID`, `AIRTABLE_BASE_MUSIQUE`, `AIRTABLE_TOKEN`, `RECO_MOTEUR`, `MAKE_RECOMMANDATION_URL`, `MAKE_MEMBRES_URL`, `PIN_PEPPER` (ceux qui existent), puis révoquer le jeton Airtable de l'app.

Retour arrière : redéployer le code sauvegardé. **Il a besoin de `STOCKAGE`, `AIRTABLE_BASE_ID` et `AIRTABLE_TOKEN`** : d'où l'étape 4 en dernier.

## Limites connues

- Offre gratuite : 1 Go, 100 heures-CU de calcul et 5 Go de trafic par mois. Limites à jour : <https://neon.com/docs/introduction/plans>.
- L'offre gratuite de Neon ne garde que 6 h d'historique. La sauvegarde quotidienne vers le NAS est décrite dans [sauvegarde.md](sauvegarde.md).

## Tests

`cd scaleway && npm install && npm test`. PGlite (Postgres en mémoire) ne sert qu'aux tests : la fonction déployée reste un seul fichier sans dépendance.
