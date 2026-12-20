# Avis des membres : note de 1 à 10 et commentaire

Statut : **code testé localement** (tests automatisés avec Airtable simulé ; interface testée dans un navigateur avec une API simulée). **Rien n'est déployé.**

## Ce qui change

- Sur chaque carte (recommandation et recherche) : les avis des autres membres qui ont vu le film, meilleures notes d'abord.
- Sur chaque carte de recommandation : bouton « 👁️ J'ai vu ce film » (ou mon avis, s'il existe, avec « Modifier mon avis »).
- Nouveau bloc « ⭐ Noter un film que j'ai vu » : recherche par titre dans la vidéothèque, puis même bouton.
- Formulaire : note de 1 à 10 (obligatoire), commentaire (facultatif, 1000 caractères), date du visionnage (aujourd'hui par défaut) ou case « Vu il y a longtemps (de mémoire) » qui laisse la date vide.
- « Je ne l'ai pas vu (retirer mon avis) » supprime la ligne AVIS : le film redevient « non vu ».

## Règles côté serveur (Scaleway)

- `POST /avis { film, note, commentaire?, date? }` et `POST /avis { film, supprimer: true }`.
- `POST /chercher-film { q }` : 8 films maximum, recherche sans accents sur Titre et Titre original.
- Le membre vient **toujours** de la session (ACCES → Membre). Un champ `membre` envoyé par le navigateur est ignoré. Un accès sans membre relié reçoit 403.
- Un seul avis par membre et par film : un 2e envoi modifie l'avis existant (les cases « À voir en priorité » / « À revoir » sont conservées).
- Le navigateur reçoit son propre avis (`monAvis`) et, pour l'affichage, les avis **vus** des autres membres (`avisFamille` : prénom, note, commentaire, date), choix de Thomas du 20 déc. 2026. Aucun identifiant de membre n'est envoyé.
- La consigne envoyée à l'IA ne contient toujours **que** les avis du membre de la session.
- Champs AVIS écrits : Membre, Film, Vu, Note personnelle /10, Commentaire, Date de dernier visionnage. Aucun nouveau champ Airtable. Le jeton Airtable lit aussi MEMBRES (Prénom).

## Déploiement

1. Scaleway → `videotheque-api` : sauvegarder le code actuel.
2. Remplacer le code par `scaleway/handler.js`, Deploy. Aucune nouvelle variable.
3. Fusionner la PR (interface) juste après.

Retour arrière : redéployer la sauvegarde. Les avis déjà saisis restent dans Airtable.

Le jeton Airtable doit pouvoir écrire et supprimer dans AVIS (`data.records:write`, déjà nécessaire pour l'import).
