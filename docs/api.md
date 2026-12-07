# API

URL de base en local : `http://localhost:3000`

> **Règle d'équipe** : chaque PR qui ajoute ou modifie une route met à jour ce fichier.

## Conventions

- Les réponses sont en JSON et contiennent toujours `result` (`true` ou `false`).
- En cas d'erreur : `{ result: false, error: "message" }` avec un code HTTP adapté.
- Routes protégées : envoyer le header `Authorization: Bearer <token>` (le token est renvoyé à la connexion).

| Code | Signification |
|---|---|
| 200 | OK |
| 400 | Requête invalide (champ manquant, mauvais format…) |
| 401 | Non connecté ou token invalide |
| 403 | Connecté, mais pas le droit (ex. un `guest` qui modifie un event) |
| 404 | Ressource introuvable |
| 500 | Erreur serveur |

## Sommaire

| Méthode | Route | Description | Protégée | État |
|---|---|---|---|---|
| POST | `/users/signup` | Créer un compte | Non | 🔴 à coder (test prêt) |
| POST | `/users/signin` | Se connecter | Non | 🔴 à coder (test prêt) |
| POST | `/events` | Créer un event | Oui | 🔴 à coder (test prêt) |
| POST | `/events/:eventId/join` | Rejoindre un event public | Oui | 🔴 à coder (test prêt) |
| POST | `/publications` | Publier dans un event | Oui | 🔴 à coder (test prêt) |
| POST | `/api/upload` | Envoyer une image ou une vidéo sur Cloudinary | Non | ✅ |

> Les routes 🔴 sont développées en **TDD** : leur test existe déjà dans `tests/` et décrit le contrat ci-dessous. La route est terminée quand son test passe au vert (`yarn test <nom>`).

---

## Utilisateurs

> Test : `tests/users.route.test.js` · Routes à créer dans `routes/users.js` (déjà branché sur `/users` dans `app.js`)

### POST /users/signup

Crée un compte. Le mot de passe est hashé avant d'être enregistré, et un token est généré.

**Body** (JSON) : `firstname`, `lastname`, `email`, `password` (tous obligatoires)

**Réponse 200**

```json
{ "result": true, "token": "x8Gk2...32 caractères" }
```

**Erreurs**

| Code | Cas |
|---|---|
| 400 | Un champ manquant |
| 409 | Email déjà utilisé |

### POST /users/signin

**Body** (JSON) : `email`, `password`

**Réponse 200**

```json
{ "result": true, "token": "x8Gk2..." }
```

**Erreurs**

| Code | Cas |
|---|---|
| 401 | Email inconnu ou mauvais mot de passe |

---

## Events

> Test : `tests/events.route.test.js` · Routes à créer dans `routes/events.js`, à brancher dans `app.js` : `app.use("/events", eventsRouter)`

### POST /events

Crée un event. L'utilisateur connecté en devient l'`organiser`, et une entrée `participants` est créée pour lui avec `role: "organiser"` et `status: "accepted"`.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Body** (JSON) : les champs du modèle Event (`title`, `type`, `date`, `format`, `visibility`, `location`…). Ne pas envoyer `organiser` : il est déduit du token.

**Réponse 200**

```json
{ "result": true, "event": { "_id": "...", "title": "...", "organiser": "<id de l'utilisateur>", "...": "..." } }
```

**Erreurs**

| Code | Cas |
|---|---|
| 401 | Non connecté |

### POST /events/:eventId/join

L'utilisateur connecté rejoint un event public : une entrée `participants` est créée avec `role: "guest"` et `status: "accepted"`.

**Protégée** : oui

**Réponse 200**

```json
{ "result": true }
```

**Erreurs**

| Code | Cas |
|---|---|
| 401 | Non connecté |
| 409 | Déjà participant de cet event |

---

## Publications

> Test : `tests/publications.route.test.js` · Routes à créer dans `routes/publications.js`, à brancher dans `app.js` : `app.use("/publications", publicationsRouter)`

### POST /publications

Publie un post, un sondage ou un compte à rebours dans un event. L'`author` est déduit du token.

**Protégée** : oui

**Body** (JSON)

| Champ | Type | Obligatoire | Description |
|---|---|---|---|
| `event` | ObjectId | oui | Event concerné |
| `kind` | String | oui | `post`, `poll` ou `countdown` |
| `post` | objet | si `kind = post` | `{ content, url, media[] }` |
| `poll` | objet | si `kind = poll` | `{ question, options: [{ label }], multipleChoice, closesAt }` |
| `countdownTo` | Date | si `kind = countdown` | Date cible |

**Réponse 200**

```json
{ "result": true, "publication": { "_id": "...", "event": "...", "author": "...", "kind": "post", "post": { "content": "..." } } }
```

**Erreurs**

| Code | Cas |
|---|---|
| 400 | `kind` invalide ou document refusé par le modèle |
| 401 | Non connecté |

---

## Upload

### POST /api/upload

Envoie un fichier sur Cloudinary et renvoie l'objet Media à enregistrer dans un document (avatar, couverture d'event, post, pièce jointe…).

**Body** (`multipart/form-data`)

| Champ | Type | Obligatoire | Description |
|---|---|---|---|
| `file` | fichier | oui | Image ou vidéo |
| `folder` | texte | non | Sous-dossier Cloudinary, ex. `avatars` → `myevent/avatars` |

Les images sont redimensionnées à 1600 px de large maximum et compressées automatiquement.

**Réponse 200**

```json
{
  "result": true,
  "media": {
    "url": "https://res.cloudinary.com/.../photo.jpg",
    "publicId": "myevent/avatars/abc123",
    "resourceType": "image",
    "width": 1600,
    "height": 1200
  }
}
```

**Erreurs**

| Code | Body | Cas |
|---|---|---|
| 400 | `{ "result": false, "error": "Aucun fichier reçu" }` | Pas de champ `file` |
| 400 | `{ "result": false, "error": "Seules les images et vidéos sont acceptées" }` | Mauvais type de fichier |
| 500 | `{ "result": false, "error": "..." }` | Échec de l'envoi à Cloudinary |

---

## Modèle pour documenter une nouvelle route

Copier ce bloc, l'ajouter au sommaire, et le remplir :

````md
### POST /publications

Description en une phrase.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Body** (JSON)

| Champ | Type | Obligatoire | Description |
|---|---|---|---|
| `event` | ObjectId | oui | Event concerné |

**Réponse 200**

```json
{ "result": true, "publication": { ... } }
```

**Erreurs**

| Code | Body | Cas |
|---|---|---|
| 400 | `{ "result": false, "error": "..." }` | ... |
````
