Inititalisation du backend :

A été fait :

## Créer le projet backend:

- initialiser express : npm install express-generator -g
- express --no-view --git ./
- yarn install
- yarn add cors
- app.js (ligne 10) : ...const cors = require('cors');app.use(cors());…

## Ajouter variable d’environnement

- yarn add dotenv
- Ajoutez la ligne ci-dessous à la ligne 1 du fichier app.js : “require('dotenv').config();”
- ajouter une ligne “.env” dans le fichier .gitignore.
- création des fichiers .env et env.example

## Ajout MangoDb

- yarn add mongoose
- Créer le dossier “models” avec connection.js
- importer connection.js dans app.js : require("./models/connection");
- importer les model dans les routes pour les utiliser. ex : const User = require("../models/users");

## Création d’un token avec le module uid2\*\*

- Installation du module côté backend : yarn add uid2

## Mécanique de hachage avec le module bcrypt\*\*

- Installation du module côté backend : yarn add bcrypt

## JSON Web Token

- Installation des Dépendances sur le Backend : yarn add jsonwebtoken bcryptjs express
