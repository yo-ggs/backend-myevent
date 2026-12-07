Inititalisation du backend :

## module installé

yarn add cloudinary

A été fait au démarrage:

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

# Workflow Github

## Les règles de base

Personne ne travaille directement sur main. main contient toujours du code qui fonctionne.
Une branche par fonctionnalité ou par correction, courte et ciblée (ex. feature/login, fix/connexion-db).

Tout arrive sur main par une Pull Request (PR), relue par au moins un coéquipier.

On met sa branche à jour avec main souvent, pour éviter les gros conflits.

Le cycle complet, en commandes

1. Avant de commencer : partir d'un main à jour

### git switch main # ou : git checkout main

### git pull # récupère le travail des autres

2. Créer sa branche

### git switch -c feature/creation-evenement

(checkout et switch font la même chose pour changer de branche. switch est la commande plus récente et plus claire, mais les deux marchent.)

3. Travailler et commiter régulièrement

### git status # voir ce qui a changé

### git add routes/events.js # ou : git add . (tout)

### git commit -m "Ajout de la route POST /events"

Fais des petits commits avec des messages clairs plutôt qu'un seul énorme à la fin.

4. Pousser sa branche sur GitHub

### git push -u origin feature/creation-evenement # la 1re fois

### git push # les fois suivantes

5. Ouvrir la Pull Request
   Sur GitHub, un bandeau « Compare & pull request » apparaît. Clique dessus, décris ce que tu as fait et ajoute un coéquipier en reviewer.

Avec le GitHub CLI, si tu l'as installé :

### gh pr create --base main --fill

6. Review puis merge
   Le reviewer lit le code, commente ou approuve.
   Si on te demande des corrections : tu modifies sur la même branche, tu fais commit puis push, et la PR se met à jour toute seule.
   Une fois la PR approuvée : bouton « Merge pull request » sur GitHub, puis « Delete branch ».

7. Revenir sur main et nettoyer

### git switch main

### git pull # récupère ton merge

### git branch -d feature/creation-evenement # supprime la branche locale

Puis on repart à l'étape 2 pour la tâche suivante.

Mettre sa branche à jour pendant qu'on travaille
Si un coéquipier a mergé quelque chose sur main pendant que tu bosses :

### git switch main

### git pull

### git switch feature/creation-evenement

### git merge main

Pour un conflit :

Ouvre les fichiers signalés. VS Code affiche les blocs <<<<<<< / >>>>>>> avec des boutons « Accept Current / Incoming / Both ».
Garde le bon code, puis :
git add .
git commit # finalise le merge
git push

Commandes utiles au quotidien
Besoin Commande

### git branch # Voir sur quelle branche je suis

### git branch -a # Voir toutes les branches, y compris celles sur GitHub

### git fetch # Récupérer les nouvelles branches des autres

### git switch nom-de-sa-branche # Aller sur la branche d'un coéquipier

### git log --oneline --graph # Voir l'historique

### git stash puis git stash pop # Mettre de côté du travail non commité

À configurer une fois sur GitHub (recommandé)
Dans le dépôt, va dans Settings → Branches → Add branch protection rule sur main :

✅ Require a pull request before merging
✅ Require approvals (1 suffit)

Sans ces réglages, la règle « on ne pousse pas sur main » ne tient que si chacun la respecte. Avec, GitHub refuse les pushes directs. Ajoute aussi tes collaborateurs dans Settings → Collaborators s'ils n'y sont pas déjà.

Conventions à fixer en équipe

Noms de branches : feature/..., fix/..., chore/...

Ne jamais commiter .env. Ton .gitignore l'exclut déjà, c'est bien. Mets plutôt les noms des variables (sans les valeurs) dans .env.example pour que les autres sachent quoi créer.

Après un pull qui modifie package.json, chacun relance yarn install.
Si vous avez aussi un dépôt frontend, le même workflow s'applique à chaque dépôt séparément.

Je peux en faire une page à partager avec ton équipe si tu veux.
