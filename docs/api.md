# API

URL de base en local : `http://localhost:3000`

> **Règle d'équipe** : chaque PR qui ajoute ou modifie une route met à jour ce fichier.

## Conventions

- Les réponses sont en JSON et contiennent toujours `result` (`true` ou `false`).
- En cas d'erreur : `{ result: false, error: "message" }` avec un code HTTP adapté.
- Routes protégées : envoyer le header `Authorization: Bearer <token>` (le token est renvoyé à la connexion).

| Code | Signification                                                     |
| ---- | ----------------------------------------------------------------- |
| 200  | OK                                                                |
| 201  | Ressource créée                                                   |
| 400  | Requête invalide (champ manquant, mauvais format…)                |
| 401  | Non connecté ou token invalide                                    |
| 403  | Connecté, mais pas le droit (ex. un `guest` qui modifie un event) |
| 404  | Ressource introuvable                                             |
| 500  | Erreur serveur                                                    |

## Sommaire

| Méthode | Route                                        | Description                                                                      | Protégée | État                   |
| ------- | -------------------------------------------- | -------------------------------------------------------------------------------- | -------- | ---------------------- |
| POST    | `/users/signup`                              | Créer un compte et envoyer l'e-mail de validation                                | Non      | ✅                     |
| GET     | `/users/verify/:token`                       | Valider son adresse e-mail (lien reçu par e-mail)                                | Non      | ✅                     |
| POST    | `/users/resend-email`                        | Renvoyer l'e-mail de validation (nouveau lien)                                   | Oui      | ✅                     |
| GET     | `/users/me`                                  | Infos du user connecté, dont `isVerified`                                        | Oui      | ✅                     |
| POST    | `/users/signin`                              | Se connecter                                                                     | Non      | ✅                     |
| GET     | `/users/search`                              | Chercher des users par prénom ou nom (écran Inviter)                             | Oui      | ✅                     |
| POST    | `/events`                                    | Créer un event                                                                   | Oui      | ✅                     |
| POST    | `/events/:eventId/join`                      | Rejoindre un event public                                                        | Oui      | ✅                     |
| PUT     | `/events/:eventId/participants/:userId/role` | Transmettre le rôle d'organisateur à un coorganisateur (`{ role: "organiser" }`) | Oui      | ✅                     |
| POST    | `/events/:eventId/coorganisers`              | Envoyer des demandes de coorganisation (organisateur)                            | Oui      | ✅                     |
| DELETE  | `/events/:eventId/coorganisers/:userId`      | Retirer un coorganisateur, se retirer soi-même ou annuler une demande            | Oui      | ✅                     |
| PUT     | `/events/:eventId/coorganiser-request`       | Répondre à une demande de coorganisation : `both`, `guest` ou `decline`          | Oui      | ✅                     |
| GET     | `/events/:eventId/participants`              | Liste des participants d'un event (organisateur, coorganisateurs)                | Oui      | ✅                     |
| POST    | `/publications`                              | Publier dans un event                                                            | Oui      | 🔴 à coder (test prêt) |
| POST    | `/api/upload`                                | Envoyer une image ou une vidéo sur Cloudinary                                    | Non      | ✅                     |

> Les routes 🔴 sont développées en **TDD** : leur test existe déjà dans `tests/` et décrit le contrat ci-dessous. La route est terminée quand son test passe au vert (`yarn test <nom>`).

---

## Utilisateurs

> Test : `tests/users.route.test.js` · Routes à créer dans `routes/users.js` (déjà branché sur `/users` dans `app.js`)

### POST /users/signup

Crée un compte. Le mot de passe est hashé avant d'être enregistré et un token de connexion est généré. Si une photo est envoyée, elle est stockée sur Cloudinary comme avatar.

Un `verificationToken` est aussi généré, puis un e-mail contenant le lien de validation (`BACKEND_URL/users/verify/<verificationToken>`) est envoyé via Nodemailer, depuis le compte Gmail du projet (`GMAIL_USER`). Le compte est créé avec `isVerified: false`. Si l'envoi de l'e-mail échoue, l'erreur est loggée côté serveur, mais l'inscription réussit quand même.

**Body** (`multipart/form-data`, ou JSON / form-urlencoded si aucune photo n'est envoyée)

| Champ       | Type    | Obligatoire | Description                                 |
| ----------- | ------- | ----------- | ------------------------------------------- |
| `firstname` | String  | oui         | Prénom                                      |
| `lastname`  | String  | oui         | Nom                                         |
| `email`     | String  | oui         | Adresse e-mail (unique)                     |
| `password`  | String  | oui         | Mot de passe en clair, hashé par le serveur |
| `photo`     | Fichier | non         | Image d'avatar (envoyée sur Cloudinary)     |

**Réponse 201**

```json
{
  "result": true,
  "user": {
    "id": "665f...",
    "firstname": "Alice",
    "lastname": "Martin",
    "email": "alice@test.fr",
    "avatar": { "url": "https://res.cloudinary.com/...", "publicId": "abc123" }
  },
  "token": "x8Gk2...32 caractères"
}
```

`user.avatar` est absent si aucune photo n'a été envoyée : le front affiche alors un avatar par défaut. Le `verificationToken` n'est jamais renvoyé (il n'est transmis que par e-mail).

**Erreurs**

| Code | Body                                                                 | Cas                                                     |
| ---- | -------------------------------------------------------------------- | ------------------------------------------------------- |
| 400  | `{ "result": false, "error": "Tous les champs sont obligatoires." }` | `firstname`, `lastname`, `email` ou `password` manquant |
| 409  | `{ "result": false, "error": "Cet email est déjà utilisé." }`        | Email déjà utilisé                                      |

> L'e-mail part du Gmail du projet et peut être envoyé à n'importe quelle adresse (environ 500 envois par jour). En local, `BACKEND_URL` doit contenir l'IP du Mac et non `localhost`, sinon le lien ne s'ouvre pas sur le téléphone.

### GET /users/verify/:token

Valide l'adresse e-mail. C'est la route ouverte par le lien reçu par e-mail : elle passe `isVerified` à `true` et supprime le `verificationToken`, ce qui rend le lien à usage unique.

**Protégée** : non

**Paramètre d'URL** : `token`, le `verificationToken` reçu par e-mail (différent du token de connexion)

**Réponse 200**

```json
{ "result": true, "message": "Adresse e-mail validée." }
```

**Erreurs**

| Code | Body                                                                           | Cas                                 |
| ---- | ------------------------------------------------------------------------------ | ----------------------------------- |
| 400  | `{ "result": false, "error": "Lien de validation invalide ou déjà utilisé." }` | Token inconnu, ou lien déjà utilisé |

### POST /users/resend-email

Renvoie l'e-mail de validation (bouton « Renvoyer l'email » de l'écran 01b2). Un nouveau `verificationToken` est généré : il remplace l'ancien, donc le lien du premier e-mail ne fonctionne plus.

**Protégée** : oui (`Authorization: Bearer <token>`, le token de connexion renvoyé par le signup)

**Body** : aucun

**Réponse 200**

```json
{ "result": true }
```

**Erreurs**

| Code | Body                                                               | Cas                                                                                                |
| ---- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| 400  | `{ "result": false, "error": "Adresse e-mail déjà validée." }`     | Le compte est déjà validé                                                                          |
| 401  | `{ "result": false, "error": "Non connecté." }`                    | Header `Authorization` absent ou token invalide                                                    |
| 500  | `{ "result": false, "error": "L'e-mail n'a pas pu être envoyé." }` | Gmail a refusé l'envoi, par exemple mauvais `GMAIL_APP_PASSWORD` (détail dans les logs du serveur) |

### GET /users/me

Renvoie les infos du user connecté. Utilisée par l'écran « Validation e-mail » du front, qui l'appelle toutes les 3 secondes (polling) pour savoir si `isVerified` est passé à `true` après le clic sur le lien, puis enchaîne sur l'onboarding.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Réponse 200**

```json
{
  "result": true,
  "user": {
    "id": "665f...",
    "firstname": "Alice",
    "lastname": "Martin",
    "email": "alice@test.fr",
    "avatar": { "url": "https://res.cloudinary.com/...", "publicId": "abc123" },
    "isVerified": false,
    "onboardingDone": false
  }
}
```

Le mot de passe et le `verificationToken` ne sont jamais renvoyés.

**Erreurs**

| Code | Body                                            | Cas                                             |
| ---- | ----------------------------------------------- | ----------------------------------------------- |
| 401  | `{ "result": false, "error": "Non connecté." }` | Header `Authorization` absent ou token invalide |

### GET /users/search

Cherche des users par prénom ou nom (écran 04c « Inviter »). Dès la 1ʳᵉ lettre, chaque mot tapé doit être le **début** du prénom ou du nom (« bob ma » trouve Bob Martin, « pierre » trouve Jean-Pierre). Les accents et la casse sont ignorés. Le user connecté n'apparaît jamais. Résultats triés par prénom puis nom, **10 au maximum**.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Query**

| Champ | Type   | Obligatoire | Description                              |
| ----- | ------ | ----------- | ---------------------------------------- |
| `q`   | string | non         | Texte tapé. Vide ou absent → `users: []` |

**Réponse 200**

```json
{
  "result": true,
  "users": [
    {
      "_id": "665f...",
      "firstname": "Bob",
      "lastname": "Martin",
      "avatar": { "url": "https://res.cloudinary.com/..." }
    }
  ]
}
```

L'e-mail, le mot de passe et le token ne sont jamais renvoyés.

**Erreurs**

| Code | Body                                            | Cas                                             |
| ---- | ----------------------------------------------- | ----------------------------------------------- |
| 401  | `{ "result": false, "error": "Non connecté." }` | Header `Authorization` absent ou token invalide |

### POST /users/signin

**Body** (JSON) : `email`, `password`

**Réponse 200**

```json
{ "result": true, "token": "x8Gk2..." }
```

**Erreurs**

| Code | Cas                                   |
| ---- | ------------------------------------- |
| 401  | Email inconnu ou mauvais mot de passe |

---

## Events

> Test : `tests/events.route.test.js` · Routes à créer dans `routes/events.js`, à brancher dans `app.js` : `app.use("/events", eventsRouter)`

### POST /events

Crée un event. L'utilisateur connecté en devient l'`organiser`, et une entrée `participants` est créée pour lui avec `role: "organiser"` et `status: "accepted"`. Un `inviteToken` est généré. Pour un event sur place, la route cherche les coordonnées de l'adresse via l'API de géocodage `data.geopf.fr` et remplit `location` (GeoJSON).

**Protégée** : oui (`Authorization: Bearer <token>`)

**Body** (`multipart/form-data` si une couverture est envoyée, sinon JSON). Ne pas envoyer `organiser` : il est déduit du token.

| Champ           | Type                              | Obligatoire            | Description                                               |
| --------------- | --------------------------------- | ---------------------- | --------------------------------------------------------- |
| `title`         | String                            | oui                    | Nom de l'event                                            |
| `date`          | String (date ISO)                 | oui                    | Date et heure                                             |
| `type`          | String                            | oui                    | `anniv`, `mariage`, `apero`, `concert` ou `autre`         |
| `format`        | String                            | oui                    | `inPerson` ou `virtual`                                   |
| `visibility`    | String                            | oui                    | `public` ou `private`                                     |
| `showGuestList` | Boolean (ou `"true"` / `"false"`) | oui                    | Afficher la liste des invités                             |
| `address`       | String                            | si `format = inPerson` | Adresse en texte, transformée en coordonnées par la route |
| `onlineUrl`     | String                            | si `format = virtual`  | Lien de l'event en ligne                                  |
| `coverImage`    | Fichier image                     | non                    | Couverture (envoyée sur Cloudinary)                       |

**Réponse 201**

```json
{
  "result": true,
  "event": {
    "_id": "...",
    "title": "...",
    "organiser": "<id de l'utilisateur>",
    "location": {
      "address": "...",
      "city": "Paris",
      "type": "Point",
      "coordinates": [2.35, 48.85]
    },
    "...": "..."
  }
}
```

**Erreurs**

| Code | Cas                                                                                                                                                  |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| 400  | Champ obligatoire manquant ou invalide, adresse absente (sur place) ou introuvable, lien absent (en ligne), couverture qui n'est pas une seule image |
| 401  | Non connecté                                                                                                                                         |
| 403  | Event privé (il faut une invitation)                                                                                                                 |
| 404  | Event introuvable                                                                                                                                    |
| 409  | Déjà participant de cet event                                                                                                                        |     |
| 500  | Échec de l'enregistrement (l'event est alors supprimé)                                                                                               |
| 502  | API de géocodage indisponible                                                                                                                        |

### POST /events/:eventId/join

L'utilisateur connecté rejoint un event public : une entrée `participants` est créée avec `role: "guest"` et `status: "accepted"`.

**Protégée** : oui

**Réponse 200**

```json
{ "result": true }
```

**Erreurs**

| Code | Cas                           |
| ---- | ----------------------------- |
| 401  | Non connecté                  |
| 409  | Déjà participant de cet event |

### POST /events/:eventId/invite

Invite des users à un event (écran 04c). Pour chaque nouvel invité, une ligne `participants` est créée avec `role: "guest"`, `status: "invited"` et `invitedBy` (l'utilisateur connecté), ainsi qu'une notification `invitation`. Seuls l'`organiser`, les `admin` et les `editor` de l'event peuvent inviter, et seulement si leur ligne `participants` est en `status: "accepted"` (un éditeur qui n'a pas encore accepté son rôle ne peut rien faire).

Les ids en double, l'inviteur lui-même et les users introuvables sont ignorés. Les users qui ont déjà une ligne `participants` pour cet event (quel que soit leur `status`) ne sont pas réinvités : ils sont renvoyés dans `alreadyParticipants`.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Body** (JSON)

| Champ     | Type       | Obligatoire | Description                                |
| --------- | ---------- | ----------- | ------------------------------------------ |
| `userIds` | ObjectId[] | oui         | Ids des users à inviter (tableau non vide) |

**Réponse 200**

```json
{ "result": true, "invited": ["<id>", "<id>"], "alreadyParticipants": ["<id>"] }
```

**Erreurs**

| Code | Body                                                                                            | Cas                                                                            |
| ---- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 400  | `{ "result": false, "error": "userIds doit être un tableau d'ids non vide." }`                  | `userIds` absent, vide ou pas un tableau                                       |
| 401  | `{ "result": false, "error": "Non connecté." }`                                                 | Header `Authorization` absent ou token invalide                                |
| 403  | `{ "result": false, "error": "Seuls l'organisateur, et les coorganisateurs peuvent inviter." }` | Connecté, mais `guest`, pas participant de l'event, ou rôle pas encore accepté |
| 404  | `{ "result": false, "error": "Event introuvable." }`                                            | Id d'event inconnu ou mal formé                                                |

### GET /events/:eventId/participants

Liste les participants d'un event, avec leur rôle et leur statut (écran 04c : afficher « Invité » pour les personnes déjà invitées). Réservée à l'`organiser`, aux `admin` et aux `editor` de l'event, dont la ligne `participants` est en `status: "accepted"`.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Réponse 200**

```json
{
  "result": true,
  "participants": [
    {
      "_id": "...",
      "user": {
        "_id": "665f...",
        "firstname": "Bob",
        "lastname": "Martin",
        "avatar": { "url": "https://..." }
      },
      "role": "guest",
      "status": "invited"
    }
  ]
}
```

L'e-mail, le mot de passe et le token ne sont jamais renvoyés.

**Erreurs**

| Code | Body                                                                                                      | Cas                                                  |
| ---- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 401  | `{ "result": false, "error": "Non connecté." }`                                                           | Header `Authorization` absent ou token invalide      |
| 403  | `{ "result": false, "error": "Seuls l'organisateur, les admins et les éditeurs peuvent voir la liste." }` | `guest`, pas participant, ou rôle pas encore accepté |
| 404  | `{ "result": false, "error": "Event introuvable." }`                                                      | Id d'event inconnu ou mal formé                      |

---

## Publications

> Test : `tests/publications.route.test.js` · Routes à créer dans `routes/publications.js`, à brancher dans `app.js` : `app.use("/publications", publicationsRouter)`

### POST /publications

Publie un post, un sondage ou un compte à rebours dans un event. L'`author` est déduit du token.

**Protégée** : oui

**Body** (JSON)

| Champ         | Type     | Obligatoire           | Description                                                    |
| ------------- | -------- | --------------------- | -------------------------------------------------------------- |
| `event`       | ObjectId | oui                   | Event concerné                                                 |
| `kind`        | String   | oui                   | `post`, `poll` ou `countdown`                                  |
| `post`        | objet    | si `kind = post`      | `{ content, url, media[] }`                                    |
| `poll`        | objet    | si `kind = poll`      | `{ question, options: [{ label }], multipleChoice, closesAt }` |
| `countdownTo` | Date     | si `kind = countdown` | Date cible                                                     |

**Réponse 200**

```json
{
  "result": true,
  "publication": {
    "_id": "...",
    "event": "...",
    "author": "...",
    "kind": "post",
    "post": { "content": "..." }
  }
}
```

**Erreurs**

| Code | Cas                                              |
| ---- | ------------------------------------------------ |
| 400  | `kind` invalide ou document refusé par le modèle |
| 401  | Non connecté                                     |

---

## Upload

### POST /api/upload

Envoie un fichier sur Cloudinary et renvoie l'objet Media à enregistrer dans un document (avatar, couverture d'event, post, pièce jointe…).

**Body** (`multipart/form-data`)

| Champ    | Type    | Obligatoire | Description                                                |
| -------- | ------- | ----------- | ---------------------------------------------------------- |
| `file`   | fichier | oui         | Image ou vidéo                                             |
| `folder` | texte   | non         | Sous-dossier Cloudinary, ex. `avatars` → `myevent/avatars` |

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

| Code | Body                                                                         | Cas                           |
| ---- | ---------------------------------------------------------------------------- | ----------------------------- |
| 400  | `{ "result": false, "error": "Aucun fichier reçu" }`                         | Pas de champ `file`           |
| 400  | `{ "result": false, "error": "Seules les images et vidéos sont acceptées" }` | Mauvais type de fichier       |
| 500  | `{ "result": false, "error": "..." }`                                        | Échec de l'envoi à Cloudinary |

---

## Modèle pour documenter une nouvelle route

Copier ce bloc, l'ajouter au sommaire, et le remplir :

````md
### POST /publications

Description en une phrase.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Body** (JSON)

| Champ   | Type     | Obligatoire | Description    |
| ------- | -------- | ----------- | -------------- |
| `event` | ObjectId | oui         | Event concerné |

**Réponse 200**

```json
{ "result": true, "publication": { ... } }
```

**Erreurs**

| Code | Body                                  | Cas |
| ---- | ------------------------------------- | --- |
| 400  | `{ "result": false, "error": "..." }` | ... |
````

### Coorganisateurs

Rôles : l'`organiser` fait tout ; un coorganisateur (`coorganisateur`) fait tout sauf supprimer l'event, ajouter ou retirer un autre coorganisateur, ou toucher à l'organisateur. Il peut se retirer lui-même (il redevient `guest`).

Rôles possibles dans `participants.role` : `organiser`, `coorganiser`, `guest` (l'ancien rôle `editor` est supprimé : éditeur = invité ; `admin` est renommé `coorganiser`).

**POST /events/:eventId/coorganisers** (organisateur) — body `{ "userIds": ["..."] }`. Chaque user reçoit une notification `coorganiserRequest` ; sa ligne `participants` passe à `coorganiserRequest: true` (créée en `guest` / `invited` s'il n'était pas invité). Réponse : `{ result, requested, alreadyCoorganisers, alreadyRequested }`. Erreurs : 400 (userIds vide), 401, 403 (pas organisateur), 404.

**DELETE /events/:eventId/coorganisers/:userId** — l'organisateur retire un coorganisateur (→ `guest`) ou annule une demande (si l'invitation n'était pas acceptée, elle est supprimée) ; un coorganisateur peut seulement se retirer lui-même. Erreurs : 400 (pas coorganisateur), 401, 403, 404.

**PUT /events/:eventId/coorganiser-request** (la personne qui a reçu la demande) — body `{ "choice": "both" | "guest" | "decline" }` : invité + coorganisateur, invité seulement, ou refuser les deux (si l'invitation n'était pas acceptée, la participation est supprimée ; sinon on reste invité). Réponse : `{ result, role, status }`. Erreurs : 400 (choix invalide), 401, 404 (pas de demande en attente).

**GET /notifications** — une notification `coorganiserRequest` contient aussi `requestPending` (la demande attend une réponse) et `participantRole` (rôle actuel, `null` si plus dans l'event).

**GET /events/:eventId/participants** — chaque ligne contient aussi `coorganiserRequest`.
