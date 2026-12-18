# Architecture

## Organisation des dossiers

```
backend-myevent/
├── app.js              Configuration d'Express : middlewares et branchement des routes
├── bin/www             Point d'entrée : démarre le serveur HTTP (port 3000 par défaut)
├── config/
│   └── cloudinary.js   Connexion au service Cloudinary (clés lues dans le .env)
├── models/             Schémas Mongoose : un fichier par collection (voir database.md)
│   ├── connection.js   Connexion à MongoDB (CONNECTION_STRING)
│   └── media.js        Sous-schéma Media partagé par plusieurs modèles
├── modules/            Fonctions utilitaires réutilisées par les routes
│   ├── auth.js         Retrouve l'utilisateur connecté à partir du header Authorization
│   ├── htmlPage.js     Page HTML affichée dans le navigateur après un clic sur un lien reçu par e-mail : htmlPage(titre, message), avec le logo myEvent dessiné en SVG (même dessin que l'app)
│   └── sendEmail.js    Envoie un e-mail avec l'API HTTP de Brevo (BREVO_API_KEY, expéditeur GMAIL_USER) : sendEmail(to, subject, html). Chaque route écrit son texte et son lien (BACKEND_URL)
├── routes/             Une route Express par ressource (voir api.md)
├── tests/              Tests Jest (voir testing.md)
│   └── setup/          Démarrage de la base en mémoire et outils de test
├── public/             Fichiers statiques
└── docs/               Cette documentation
```

## Le trajet d'une requête

1. **`bin/www`** reçoit la requête HTTP et la passe à `app.js`.
2. **`app.js`** applique les middlewares, dans l'ordre :
   - `cors` : autorise l'application mobile à appeler l'API
   - `morgan` : affiche chaque requête dans le terminal
   - `express.json` / `urlencoded` : lit le body des requêtes
   - `express-fileupload` : lit les fichiers envoyés (disponibles dans `req.files`)
3. **La route** correspondante (`routes/...`) traite la requête :
   - si besoin, `modules/auth.js` identifie l'utilisateur à partir de son token ;
   - elle lit ou écrit en base via les **modèles** (`models/...`) ;
   - elle répond en JSON.

## Conventions de code

- **Format des réponses** : toujours un objet JSON avec un booléen `result`.
  - Succès : `{ result: true, ...données }`
  - Erreur : `{ result: false, error: "message lisible" }` avec le bon code HTTP (400, 401, 404, 500…)
- **Authentification** : le front envoie le token de l'utilisateur (un JWT créé par `modules/token.js`) dans le header `Authorization: Bearer <token>`. `modules/auth.js` vérifie sa signature et sa date d'expiration, puis cherche l'utilisateur en base. Dans une route :
  ```js
  const getUserFromHeaders = require("../modules/auth");

  const user = await getUserFromHeaders(req.headers);
  if (!user) return res.status(401).json({ result: false, error: "Non connecté" });
  ```
- **Fichiers (images, vidéos)** : le front les envoie d'abord à `POST /api/upload`, qui renvoie un objet `media`. C'est cet objet qu'on enregistre ensuite dans le document (avatar, couverture d'event, post…).
- **Commentaires** : expliquer le *pourquoi* d'un choix, pas répéter ce que fait le code.
