# MyEvent – Backend

API de **MyEvent**, l'application mobile pour organiser des événements entre proches (anniversaires, mariages, apéros, concerts…) : création d'events, invitations, fil de publications (posts, sondages, comptes à rebours), messagerie et notifications.

Projet de fin de formation La Capsule — Jennifer, Jean-Paul, Yazid, Yohann.

## Stack

- **Node.js** + **Express 5**
- **MongoDB Atlas** + **Mongoose**
- **Cloudinary** pour les images et vidéos
- **Jest** + **supertest** + **mongodb-memory-server** pour les tests

## Prérequis

- Node.js (version récente, LTS conseillée)
- Yarn : `npm install -g yarn`
- Un accès à la base MongoDB Atlas et au compte Cloudinary de l'équipe

## Installation

```bash
git clone https://github.com/yo-ggs/backend-myevent.git
cd backend-myevent
yarn install
cp .env.example .env   # puis remplir les valeurs (voir ci-dessous)
```

### Variables d'environnement

| Variable | Rôle |
|---|---|
| `CONNECTION_STRING` | URL de connexion MongoDB Atlas |
| `CLOUDINARY_CLOUD_NAME` | Nom du compte Cloudinary |
| `CLOUDINARY_API_KEY` | Clé API Cloudinary |
| `CLOUDINARY_API_SECRET` | Secret API Cloudinary |
| `GMAIL_USER` | Adresse Gmail du projet qui envoie les e-mails : validation du compte, changement d'adresse (Nodemailer, `modules/sendEmail.js`) |
| `GMAIL_APP_PASSWORD` | Mot de passe d'application Google de ce compte (16 lettres, à créer sur https://myaccount.google.com/apppasswords, validation en deux étapes obligatoire). Ce n'est **pas** le mot de passe du compte |
| `BACKEND_URL` | URL de l'API utilisée dans le lien de validation. En local, mettre l'**IP du Mac** (`http://192.168.x.x:3000`, voir `ipconfig getifaddr en0`) et pas `localhost` : le lien est ouvert sur le téléphone, où `localhost` désigne le téléphone lui-même |

Les valeurs ne sont jamais commitées : demande-les à un membre de l'équipe.

## Lancer le serveur

```bash
yarn start    # démarre l'API sur http://localhost:3000
nodemon       # même chose, avec redémarrage automatique à chaque sauvegarde
```

## Lancer les tests

```bash
yarn test
```

Les tests utilisent une base en mémoire, jamais la vraie base. Détails : [docs/testing.md](docs/testing.md).

## Documentation

| Document | Contenu |
|---|---|
| [CONTRIBUTING.md](CONTRIBUTING.md) | Workflow Git, branches, pull requests, conventions de l'équipe |
| [docs/architecture.md](docs/architecture.md) | Organisation des dossiers et fonctionnement d'une requête |
| [docs/database.md](docs/database.md) | Collections MongoDB, sous-documents et relations |
| [docs/api.md](docs/api.md) | Liste des routes : body attendu, réponses, erreurs |
| [docs/testing.md](docs/testing.md) | Écrire et lancer les tests |
| [docs/decisions.md](docs/decisions.md) | Choix techniques et leurs raisons |

## Liens utiles

- Tâches et sprints : [Trello – Projet MyEvent](https://trello.com/b/de0VL2ny/projet-myevent)
- Schéma de la base : [FigJam – BDD](https://www.figma.com/board/0M5zqnUyMKZUEzvtNaUWEK/BDD)
- Dépôt frontend : [yo-ggs/frontend-myevent](https://github.com/yo-ggs/frontend-myevent)
