# Application installable (PWA)

Statut : **code testé localement** (Chromium headless, site servi sous `/videotheque/` comme sur GitHub Pages, API simulée). Pas encore testé sur un vrai téléphone.

## Ce qui a été ajouté

| Fichier | Rôle |
|---|---|
| `manifest.webmanifest` | Nom, icône 🎬, ouverture en plein écran (`standalone`), couleurs. |
| `icones/` | Icônes 🎬 (192, 512, version « maskable » pour Android, icône Apple, favicon). |
| `sw.js` | Service worker : garde une copie des fichiers du site pour démarrer même avec un réseau faible. |
| `index.html` | Liens vers le manifest et les icônes. |
| `app.js` | Enregistre le service worker (dernières lignes). |

## Règles de sécurité du service worker

- Il ne touche **que** les fichiers du site (même origine, requêtes GET, sans en-tête `Authorization`). Les appels à l'API Scaleway, à Google (connexion) et aux affiches TMDb ne passent jamais par lui : aucune réponse d'API n'est mise en cache.
- **Réseau d'abord** : en ligne, on reçoit toujours la version publiée. La copie locale ne sert que hors ligne, ou si le réseau met plus de 4 secondes.
- Pas de version bloquée : le service worker s'active tout de suite (`skipWaiting` + `clients.claim`), le navigateur ne le garde jamais en cache HTTP (`updateViaCache: "none"`), et l'app vérifie s'il y a une mise à jour à chaque fois qu'on y revient.
- Si on modifie `sw.js`, changer `VERSION` en haut du fichier : l'ancienne copie est alors effacée.
- Aucun changement côté Scaleway, Make ou Airtable. La CSP actuelle couvre déjà le manifest et le service worker (`'self'`).

## Installer sur le téléphone

**Android (Chrome)**
1. Ouvre le site dans Chrome.
2. Menu ⋮ en haut à droite, puis « Ajouter à l'écran d'accueil » (ou « Installer l'application »).
3. Confirme avec « Installer ». L'icône 🎬 « Vidéothèque » apparaît sur l'écran d'accueil.

**iPhone (Safari)**
1. Ouvre le site dans **Safari** (pas Chrome).
2. Bouton Partager (carré avec une flèche vers le haut), puis « Sur l'écran d'accueil ».
3. Laisse le nom « Vidéothèque » et touche « Ajouter ».

Au premier lancement de l'app installée, il faut se reconnecter avec Google une fois (sur iPhone, l'app installée a son propre stockage, séparé de Safari).

## Point à vérifier

Sur iPhone, en mode plein écran, la fenêtre de connexion Google peut parfois ne pas revenir vers l'app (limite connue d'iOS avec les fenêtres pop-up). Si ça arrive : continuer d'utiliser le site dans Safari, et on passera la connexion Google en mode « redirection » (petit changement côté Scaleway).
