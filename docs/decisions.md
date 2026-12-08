# Décisions techniques

Les choix qui ne sont pas évidents en lisant le code, et pourquoi on les a faits. Ajouter une entrée à chaque nouveau choix important (format : contexte → décision → conséquence).

---

## Un sous-schéma Media partagé (`models/media.js`)

- **Contexte** : quatre endroits stockent un fichier Cloudinary (avatar, couverture d'event, pièce jointe de message, médias d'un post).
- **Décision** : un seul sous-schéma dans `models/media.js`, importé par chaque modèle avec `require("./media")`.
- **Conséquence** : un champ ajouté au Media l'est partout d'un coup, et toutes les versions restent identiques. On ne redéfinit jamais un `mediaSchema` local.

## Fichiers sur Cloudinary, seulement les infos en base

- **Contexte** : stocker des images dans MongoDB alourdit la base et ralentit les requêtes.
- **Décision** : le fichier part sur Cloudinary via `POST /api/upload`. On n'enregistre que `url` et `publicId` (+ type et dimensions).
- **Conséquence** : pour supprimer ou remplacer une image, il faut aussi la supprimer sur Cloudinary avec son `publicId`.

## Le lieu d'un event au format GeoJSON

- **Contexte** : l'écran Explorer doit trouver les events autour d'un point.
- **Décision** : `events.location` suit le format GeoJSON (`type: "Point"`, `coordinates: [longitude, latitude]`) avec un index `2dsphere`.
- **Conséquences** :
  - l'ordre est **longitude puis latitude** (l'inverse de Google Maps) ;
  - pas de valeur par défaut sur `location.type` : un event **virtuel** n'envoie pas de `location` du tout, sinon l'index refuse le document.

## Index `unique` + `sparse` sur les champs facultatifs

- **Contexte** : `token` et `inviteToken` doivent être uniques, mais certains documents n'en ont pas.
- **Décision** : `unique: true, sparse: true`.
- **Conséquence** : sans `sparse`, deux documents sans valeur seraient vus comme deux doublons (`null`) et le second serait refusé.

## Pas de connexion Google

- **Contexte** : une connexion « Continuer avec Google » était prévue (champ `users.googleId`, variable `GOOGLE_CLIENT_ID`).
- **Décision** : abandonnée le 07/12. L'app mobile tourne uniquement dans Expo Go, où la connexion Google ne fonctionne plus de façon fiable (détails dans la doc du frontend, `docs/decisions.md`). Connexion par email + mot de passe uniquement.
- **Conséquences** :
  - `GOOGLE_CLIENT_ID` est retiré de `.env.example` ;
  - le champ `googleId` est encore dans `models/users.js` : à retirer par la personne responsable du modèle `users`.

## Publications : une collection, trois types

- **Contexte** : le fil d'un event mélange posts, sondages et comptes à rebours.
- **Décision** : une seule collection `publications` avec un champ `kind` (`post` | `poll` | `countdown`) et un sous-document par type (`post`, `poll`, `countdownTo`).
- **Conséquence** : le fil s'affiche avec une seule requête triée par date. La cohérence entre `kind` et le sous-document rempli est vérifiée dans la route.

## Tests sur une base en mémoire

- **Contexte** : les tests de routes écrivent en base ; ils ne doivent pas polluer les vraies données.
- **Décision** : `mongodb-memory-server` démarre une base temporaire pour les tests (voir [testing.md](testing.md)), avec une sécurité `assertTestDatabase()`.
- **Conséquence** : les tests sont isolés, reproductibles, et marchent sans connexion à Atlas.

## Jest lancé avec `--experimental-vm-modules`

- **Contexte** : le driver MongoDB récent charge le module `os` avec un `import()` dynamique, que Jest bloque par défaut. La connexion échouait avec « Missing required sub-document 'driver' ».
- **Décision** : le script `yarn test` lance Jest avec `node --experimental-vm-modules` (et masque l'avertissement associé).
- **Conséquence** : toujours lancer les tests avec `yarn test`, pas avec `npx jest` directement.
