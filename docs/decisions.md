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
- **Replica set** : la base de test est un _replica set_ d'un seul serveur (`MongoMemoryReplSet`) et non un serveur simple. MongoDB n'accepte les transactions (`Model.db.transaction`, utilisées par `PUT /events/:id/participation` et l'envoi d'un message) que sur un replica set, comme Atlas. Avec un serveur simple, ces routes renvoyaient 500 dans les tests.

## Jest lancé avec `--experimental-vm-modules`

- **Contexte** : le driver MongoDB récent charge le module `os` avec un `import()` dynamique, que Jest bloque par défaut. La connexion échouait avec « Missing required sub-document 'driver' ».
- **Décision** : le script `yarn test` lance Jest avec `node --experimental-vm-modules` (et masque l'avertissement associé).
- **Conséquence** : toujours lancer les tests avec `yarn test`, pas avec `npx jest` directement.

## Hébergement sur Render plutôt que Vercel

- **Contexte** : le backend doit être en ligne pour que les camarades testent à distance (lien d'invitation, lien de vérification de l'e-mail qui pointe vers `BACKEND_URL`). Il pourrait aussi accueillir un serveur MCP plus tard.
- **Décision** : le backend est déployé sur **Render** (offre gratuite, « Web Service » : build `yarn install`, démarrage `yarn start`), pas sur Vercel ni sur Netlify.
- **Pourquoi** :
  - Render garde le serveur Express allumé, comme en local : le code marche tel quel ;
  - Vercel (comme Netlify) transforme le backend en fonctions _serverless_, démarrées à chaque requête puis coupées :
    - le `setInterval` de `bin/www` qui crée les rappels ne tournerait jamais (Vercel Cron gratuit : une fois par jour seulement) ;
    - les envois de fichiers écrivent dans `./tmp/` (`routes/upload.js`, `routes/users.js`, `routes/events.js`), qui n'est pas accessible en écriture : seul `/tmp` l'est ;
    - un serveur MCP y est possible, mais avec une durée limitée par requête.
- **Conséquence** :
  - le service gratuit s'endort après 15 min sans requête : la première requête suivante prend environ une minute (réveiller le serveur avant une démo) ;
  - il peut redémarrer à tout moment : ne rien garder en mémoire qui doive durer (un futur MCP sera « stateless ») ;
  - les rappels ne sont créés que lorsque le serveur est réveillé ;
  - 750 heures gratuites par mois : assez pour un seul service ;
  - Atlas doit accepter les connexions de Render (accès réseau `0.0.0.0/0`) ;
  - l'offre gratuite bloque les ports SMTP (25, 465, 587) : Nodemailer + Gmail ne marche plus. Les e-mails partent avec l'**API HTTP de Brevo** (gratuit, 300 e-mails par jour, pas besoin de nom de domaine, juste un expéditeur vérifié). Sans domaine à nous, les e-mails peuvent arriver dans les spams.

## Token de connexion : JWT avec une version en base

- **Contexte** : le token de connexion était une chaîne aléatoire (`uid2(32)`) enregistrée sur le user. Il n'expirait jamais, et chaque requête le cherchait en base. En cours, nous avons appris les JWT avec `jsonwebtoken`.
- **Décision** : `signup` et `signin` renvoient un **JWT** signé avec `JWT_SECRET`, valable **30 jours** (`modules/token.js`). Il contient `userId` et `tokenVersion`. `modules/auth.js` le vérifie avec `jwt.verify`, puis cherche le user par son id.
- **Pourquoi garder une recherche en base** :
  - un compte supprimé ne doit plus avoir accès, même avec un JWT encore valable ;
  - la déconnexion et le mot de passe oublié doivent couper les sessions tout de suite : ils ajoutent 1 à `tokenVersion`, et un token qui porte l'ancienne version est refusé. Un JWT seul resterait valable jusqu'à sa date d'expiration.
- **Conséquence** :
  - `JWT_SECRET` doit exister dans le `.env` de chacun et dans les variables d'environnement de Render **avant** la mise en ligne. Sans elle, `signin` répond 500, `signup` crée le compte mais répond 500, et toutes les routes protégées répondent 401 ;
  - les anciens tokens (`uid2`) ne sont plus acceptés : tout le monde est déconnecté une fois après la mise en ligne ;
  - côté app, une réponse 401 du polling des notifications déconnecte l'appareil et affiche « Session expirée » ;
  - pas de « refresh token » : après 30 jours, il faut se reconnecter.

## Routes protégées réservées aux adresses e-mail validées

- **Contexte** : `signup` renvoie déjà un token, pour que l'écran « Validation e-mail » puisse suivre `isVerified`. La connexion refusait bien un compte non validé, mais `requireAuth` ne regardait pas `isVerified` : avec le token de l'inscription, une adresse fausse pouvait utiliser toute l'API pendant 24 h.
- **Décision** : `requireAuth` répond **403** « Valide ton adresse e-mail pour continuer. » à un compte non validé. L'option `{ allowUnverified: true }` laisse passer les seules routes utiles avant la validation : `GET /users/me`, `POST /users/resend-email`, `POST /users/signout` et `GET /notifications` (l'app la lit toutes les 5 s dès l'inscription, elle est vide pour ce compte).
- **Conséquence** : `createLoggedUser` (tests) crée un compte validé par défaut ; `createLoggedUser(label, { isVerified: false })` pour tester un compte non validé. Le front n'a rien à changer : l'écran de validation n'appelle que ces routes.

## Yarn uniquement (pas npm)

- **Contexte** : le dépôt contenait à la fois `yarn.lock` et `package-lock.json`. Le second n'était plus mis à jour : selon la commande utilisée, chacun n'installait pas les mêmes versions, et Render affichait l'avertissement « package-lock.json found ».
- **Décision** : l'équipe utilise **seulement yarn** (version 1, installée avec `npm install -g yarn`). `package-lock.json` est supprimé et listé dans `.gitignore`.
- **Commandes** :

| À faire                                                            | À ne plus faire                      |
| ------------------------------------------------------------------ | ------------------------------------ |
| `yarn install`                                                     | `npm install`                        |
| `yarn add <paquet>` (`yarn add -D <paquet>` pour un outil de test) | `npm install <paquet>`               |
| `yarn remove <paquet>`                                             | `npm uninstall <paquet>`             |
| `yarn start`, `yarn test`                                          | `npm start`, `npm test`, `npm run …` |

- **Conséquence** :
  - `npx` reste autorisé pour lancer un outil sans l'installer (`npx prettier@3 …`) : il ne touche pas aux paquets du projet ;
  - après un `git pull` qui change `package.json`, relancer `yarn install` ;
  - si un `package-lock.json` réapparaît (quelqu'un a lancé `npm install`), le supprimer : il est ignoré par Git, mais il ne doit pas servir.
