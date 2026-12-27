# Sauvegarde automatique de la base

Statut : **en place depuis le 28 déc. 2026.** La première sauvegarde du PC a été restaurée dans une base Postgres vide : les fiches, les exemplaires et les avis comparés sont identiques à ceux de Neon. Le premier passage de la tâche planifiée reste à vérifier.

Chaque jour à 13 h, ou dès que le PC est rallumé et la session ouverte, le PC télécharge toute la base Neon et la range à deux endroits :

- sur le NAS : `Z:\_sauvegarde-videotheque` ;
- sur le PC : `%LOCALAPPDATA%\Videotheque\sauvegardes`.

Tout est gardé 60 jours, puis la première sauvegarde de chaque mois est conservée. Si le NAS est éteint, la copie reste sur le PC et part vers le NAS la fois suivante. Si rien n'a réussi depuis 3 jours, une alerte s'affiche à l'écran.

Chaque fichier `.zip` contient un fichier `.sql` complet : tables, données et règles. Il contient aussi les prénoms, les avis et les adresses Google de la famille : ne jamais le déposer dans ce dépôt, qui est public.

## Installer

1. Dans PowerShell sur le PC : `powershell -ExecutionPolicy Bypass -File "Z:\_sauvegarde-videotheque\sauvegarde.ps1" -Installer`
2. Dans Neon : ouvrir le projet, **Connect**, puis copier l'adresse. Revenir dans PowerShell et appuyer sur Entrée. L'adresse est lue dans le presse-papiers, jamais affichée ni enregistrée.

Le script crée dans Neon un compte `sauvegarde_lecture`, qui peut seulement lire. C'est son adresse qui est gardée sur le PC, chiffrée par Windows. Relancer l'installation est sans danger : le mot de passe de ce compte est simplement renouvelé.

## Vérifier

`%LOCALAPPDATA%\Videotheque\journal.txt` note chaque sauvegarde avec le nombre de lignes par table.

## Restaurer

Le fichier se restaure dans une base **vide**. Il s'arrête sans rien changer si les tables existent déjà : il ne peut pas écraser la collection.

1. Dans Neon, créer une nouvelle base (par exemple `restauration`) dans le projet, ou un nouveau projet.
2. Dézipper la sauvegarde et exécuter le `.sql` avec `psql "ADRESSE" -v ON_ERROR_STOP=1 -f fichier.sql`.
3. Contrôler les données, puis remplacer `NEON_DATABASE_URL` dans Scaleway par l'adresse de cette base et déployer.
4. Relancer l'installation ci-dessus avec la nouvelle adresse, sinon la sauvegarde continue de lire l'ancienne base.

## Arrêter

Dans PowerShell : `Unregister-ScheduledTask -TaskName "Sauvegarde videotheque"`. Dans Neon, `drop owned by sauvegarde_lecture; drop role sauvegarde_lecture;`.

## Limites

- Rien n'est sauvegardé les jours où le PC reste éteint.
- Le PC et le NAS sont au même endroit : un vol ou un incendie peut emporter les deux.
- Les nouvelles tables sont prises en compte toutes seules. Les vues, fonctions, séquences et types personnalisés ne le sont pas (il n'y en a pas aujourd'hui) ; le journal l'indique s'il en apparaît.
