# Rester dans l'offre gratuite d'Airtable

État au 20 déc. 2026. Ce document explique la réorganisation faite pour tenir dans l'offre Free et les étapes de migration.

> **Suite (23 déc. 2026)** : la collection dépasse cette offre. Le passage des films sur Neon est décrit dans [neon.md](neon.md).

## Les limites de l'offre Free

- **1 000 enregistrements par base.**
  - Le 20 déc., la base « Ma Vidéothèque » en avait 935, dont 660 dans PERSONNES (acteurs et réalisateurs).
- **1 000 appels API par mois pour l'espace de travail.**
  - Le compteur affichait 438 le 20 déc., surtout à cause des imports de films (3 à 5 appels par film).
  - Quand la limite est atteinte, Airtable répond 429. La fonction affiche alors « Airtable : limite d'appels atteinte, réessaie plus tard ».

## Ce qui a changé (code testé : `npm test`, 58 tests au vert)

1. **Acteurs et réalisateurs en texte.**
   - Les champs « Réalisateurs » et « Acteurs principaux » de FILMS reçoivent maintenant des noms séparés par des virgules, au lieu de liens vers PERSONNES.
   - La recommandation lit les deux formats : les anciens liens tant que PERSONNES existe, puis le texte.
   - Supprimer PERSONNES libère environ 660 enregistrements.
2. **Musique dans une base séparée** « Ma CDthèque » (`appyPiZ4oh3sOg7CV`), réglée par la variable `AIRTABLE_BASE_MUSIQUE`. Elle dispose de son propre quota de 1 000 enregistrements, mais **partage les appels API** de l'espace de travail.
3. **Écritures groupées.**
   - Les imports de films et de CD, ainsi que la mise à jour des notes IMDb, écrivent par lots de 10 enregistrements par appel.
   - Ordre de grandeur : 10 films coûtent environ 4 appels au lieu d'environ 40. 250 CD coûtent environ 70 appels au lieu d'environ 1 000.
4. **Cache en mémoire** dans la fonction Scaleway (perdu quand l'instance s'endort) :

   | Donnée | Durée |
   |---|---|
   | Session (enregistrement ACCES) | 60 s |
   | Catalogue films et genres pour la recommandation | 5 min |
   | Catalogue musique | 2 min |

   - Un import vide le cache concerné.
   - Les AVIS ne sont jamais mis en cache : « vu / pas vu » reste toujours à jour.
   - Contrepartie : la désactivation d'un compte dans ACCES peut mettre jusqu'à 60 s à s'appliquer. « Se déconnecter partout » s'applique tout de suite.

## Scénarios Make vérifiés (lecture seule, rien modifié)

- **Bot Vidéothèque** (actif) :
  - lit AVIS et FILMS, n'écrit rien ;
  - ne touche pas PERSONNES ;
  - si son prompt utilise Réalisateurs ou Acteurs, il recevra des noms en texte au lieu d'identifiants, ce qui est plutôt mieux.
- **Liste membres vidéothèque** (actif) : ne touche pas FILMS ni PERSONNES.
- **Integration Airtable** (inactif depuis septembre, remplacé par la fonction Scaleway) :
  - son module 6 écrivait les réalisateurs et acteurs comme des listes ;
  - à ne pas réactiver sans l'adapter (proposition : `join(...; ", ")` sur les champs Réalisateurs et Acteurs principaux, après une sauvegarde du scénario).

## Migration, dans l'ordre

1. **Sauvegarde** : dans Airtable, dupliquer la base « Ma Vidéothèque » avec ses enregistrements, sous le nom « Ma Vidéothèque – sauvegarde 20 déc ». La copie compte aussi pour 935 enregistrements, mais dans une autre base. Elle pourra être supprimée une fois tout vérifié.
2. **Jeton Airtable** : dans Builder Hub, ouvrir le jeton personnel utilisé par Scaleway et ajouter la base « Ma CDthèque » dans « Access ». Le jeton ne change pas, donc il n'y a rien à recopier.
3. **Scaleway** :
   - ajouter la variable (non secrète) `AIRTABLE_BASE_MUSIQUE` = `appyPiZ4oh3sOg7CV` ;
   - remplacer le code par `scaleway/handler.js` ;
   - cliquer sur Deploy.
4. **Test rapide** : un import de film, un CD, puis une recommandation.
5. **Supprimer la table PERSONNES** (seulement après les étapes 3 et 4). Airtable transforme alors les champs de lien de FILMS en texte. Vérifier que Réalisateurs et Acteurs principaux affichent bien des noms.
6. **Supprimer les 3 tables musique vides** de la base films (ARTISTES, ALBUMS, EXEMPLAIRES_MUSIQUE).

Aucun changement côté site (GitHub Pages) : l'app installée n'a pas besoin de se mettre à jour.
