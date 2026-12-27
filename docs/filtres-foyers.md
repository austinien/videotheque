# Filtres « NAS » et « mon foyer »

Statut : **code testé localement** (Airtable, Neon et OpenAI simulés, interface vérifiée dans un navigateur avec une API simulée). **Rien n'est déployé.**

## Ce que voit la famille

En haut de l'onglet Films, un panneau « 🔎 Filtres », retenu sur l'appareil pour chaque personne :

- **Afficher les films du NAS** : décoché par défaut. Les films qui n'existent qu'en fichier NAS disparaissent, et la mention « NAS à Tom » n'apparaît plus sur les cartes. Un film en DVD et sur le NAS reste visible.
- **Seulement mon foyer** : proposé seulement si la personne a un foyer. Masque ce qui appartient uniquement aux autres foyers.

Les filtres valent pour la recommandation et pour « Noter un film que j'ai vu ». Dans cette recherche, les films masqués sont comptés, avec « Afficher quand même ». L'onglet Musique et les imports ne changent pas.

## Foyers

- Champ `Foyer` (texte) dans MEMBRES. Même nom = même foyer, sans tenir compte des majuscules ni des accents.
- L'administrateur les règle dans « Mon compte » → « 🏠 Foyers ».
- Un exemplaire est dans le foyer de son **propriétaire**. Sans propriétaire, il n'est jamais masqué. Une fiche sans exemplaire non plus.
- La colonne est créée dans Neon au premier enregistrement d'un foyer. Avant cela, personne n'a de foyer et rien ne change.

## Côté serveur

- `GET /foyers` : mon foyer ; la liste des membres seulement pour l'administrateur.
- `POST /foyers { membre, foyer }` : administrateur seulement.
- `POST /recommandation` et `POST /chercher-film` acceptent `filtres: { nas, monFoyer }`, de vrais booléens. Le nom du foyer vient toujours de la session ; celui qu'enverrait le navigateur est ignoré.
- Ce sont des filtres d'affichage, pas des droits d'accès : chacun peut les décocher.
- Films du NAS sans résumé IA : la ligne envoyée à l'IA prend les 160 premiers caractères du synopsis TMDb. Avec le NAS, le texte envoyé est environ 2,5 à 3 fois plus long.

## Déploiement

1. Scaleway `videotheque-api` : sauvegarder le code actuel, remplacer par `scaleway/handler.js`, Deploy. Aucune nouvelle variable.
2. Fusionner la PR (interface).
3. Dans l'app : « Mon compte » → « 🏠 Foyers », donner un nom de foyer à chacun.

Retour arrière : redéployer la sauvegarde. La colonne `Foyer` peut rester, l'ancien code ne la lit pas.
