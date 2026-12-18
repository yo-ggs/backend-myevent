# API

URL de base en local : `http://localhost:3000`

> **Règle d'équipe** : chaque PR qui ajoute ou modifie une route met à jour ce fichier.

## Conventions

- Les réponses sont en JSON et contiennent toujours `result` (`true` ou `false`).
- En cas d'erreur : `{ result: false, error: "message" }` avec un code HTTP adapté.
- Routes protégées : envoyer le header `Authorization: Bearer <token>`. Le token est un **JWT** renvoyé par `signup` et `signin`, valable **30 jours** (`modules/token.js`). Après 30 jours, une déconnexion ou un mot de passe oublié changé, il est refusé (401) : l'app déconnecte alors l'appareil.
- Adresse e-mail non validée : le token renvoyé par `signup` sert seulement à l'écran « Validation e-mail ». Les routes protégées répondent **403** `{ "result": false, "error": "Valide ton adresse e-mail pour continuer." }`, sauf `GET /users/me`, `POST /users/resend-email`, `POST /users/signout` et `GET /notifications` (`middlewares/requireAuth.js`, option `allowUnverified`).

| Code | Signification                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------- |
| 200  | OK                                                                                                |
| 201  | Ressource créée                                                                                   |
| 400  | Requête invalide (champ manquant, mauvais format…)                                                |
| 401  | Non connecté ou token invalide                                                                    |
| 403  | Connecté, mais pas le droit (ex. un `guest` qui modifie un event, ou un e-mail pas encore validé) |
| 404  | Ressource introuvable                                                                             |
| 500  | Erreur serveur                                                                                    |

## Sommaire

| Méthode | Route | Description | Protégée | État |
| --- | --- | --- | --- | --- |
| POST | `/users/signup` | Créer un compte et envoyer l'e-mail de validation | Non | ✅ |
| GET | `/users/verify/:token` | Valider son adresse e-mail (lien reçu par e-mail) | Non | ✅ |
| POST | `/users/resend-email` | Renvoyer l'e-mail de validation (nouveau lien) | Oui | ✅ |
| GET | `/users/me` | Infos du user connecté (`isVerified`, compteurs du Profil `stats`, `pendingEmail`) | Oui | ✅ |
| POST | `/users/signin` | Se connecter | Non | ✅ |
| POST | `/users/signout` | Se déconnecter (les tokens déjà donnés ne marchent plus) | Oui | ✅ |
| POST | `/users/forgot-password` | Mot de passe oublié : envoie un lien valable 1 h | Non | ✅ |
| GET | `/users/reset-password/:token` | Formulaire « nouveau mot de passe » (lien reçu par e-mail) | Non | ✅ |
| POST | `/users/reset-password/:token` | Enregistrer le nouveau mot de passe (envoi du formulaire) | Non | ✅ |
| GET | `/users/search` | Chercher des users par prénom ou nom (écran Inviter) | Oui | ✅ |
| PUT | `/users/me` | Modifier son prénom et son nom | Oui | ✅ |
| PUT | `/users/me/avatar` | Changer sa photo de profil (Cloudinary) | Oui | ✅ |
| PUT | `/users/me/password` | Changer son mot de passe (vérifie l'ancien) | Oui | ✅ |
| PUT | `/users/me/email` | Demander à changer son adresse e-mail (lien envoyé à la nouvelle adresse) | Oui | ✅ |
| GET | `/users/confirm-email/:token` | Valider la nouvelle adresse e-mail (lien reçu par e-mail) | Non | ✅ |
| DELETE | `/users/me` | Supprimer son compte et tout son contenu (demande le mot de passe) | Oui | ✅ |
| POST | `/events` | Créer un event | Oui | ✅ |
| POST | `/events/:eventId/join` | Rejoindre un event public | Oui | ✅ |
| POST | `/events/join/:inviteToken` | Rejoindre un event avec son lien d'invitation (devient invité) | Oui | ✅ |
| GET | `/join/:token` | Page web du lien d'invitation partagé : bouton qui ouvre l'app | Non | ✅ |
| POST | `/events/:eventId/invite` | Inviter des users (lignes participants + notifications) | Oui | ✅ |
| GET | `/events/:eventId/participants` | Liste des participants d'un event (organisateur, coorganisateurs) | Oui | ✅ |
| PUT | `/events/:eventId/participants/:userId/role` | Demander à un coorganisateur de devenir organisateur (`{ role: "organiser" }`) | Oui | ✅ |
| PUT | `/events/:eventId/organiser-request` | Répondre à la demande « devenir organisateur » (`{ accept: true \| false }`) | Oui | ✅ |
| DELETE | `/events/:eventId/organiser-request` | Annuler la demande « devenir organisateur » en attente (organisateur) | Oui | ✅ |
| POST | `/events/:eventId/coorganisers` | Envoyer des demandes de coorganisation (organisateur) | Oui | ✅ |
| DELETE | `/events/:eventId/coorganisers/:userId` | Retirer un coorganisateur, se retirer soi-même ou annuler une demande | Oui | ✅ |
| PUT | `/events/:eventId/coorganiser-request` | Répondre à une demande de coorganisation : `both`, `guest` ou `decline` | Oui | ✅ |
| POST | `/publications` | Publier dans un event | Oui | 🔴 à coder (test prêt) |
| POST | `/ai/event-assistant` | Assistant vocal de création d'event (OpenRouter + serveur MCP), en texte ou à la voix : sa réponse et les champs à remplir | Oui | ✅ |
| POST | `/ai/cover-image` | Photo de couverture dessinée par l'IA à partir d'une description | Oui | ✅ |
| POST | `/ai/speech` | Une phrase de l'assistant lue par sa voix (MP3) | Oui | ✅ |
| POST | `/api/upload` | Envoyer une image ou une vidéo sur Cloudinary | Non | ✅ |

> Les routes 🔴 sont développées en **TDD** : leur test existe déjà dans `tests/` et décrit le contrat ci-dessous. La route est terminée quand son test passe au vert (`yarn test <nom>`).

---

## Utilisateurs

> Test : `tests/users.route.test.js` · Routes à créer dans `routes/users.js` (déjà branché sur `/users` dans `app.js`)

### POST /users/signup

Crée un compte. Le mot de passe est hashé avant d'être enregistré et un token de connexion est généré. Si une photo est envoyée, elle est stockée sur Cloudinary comme avatar.

Un `verificationToken` est aussi généré, puis un e-mail contenant le lien de validation (`BACKEND_URL/users/verify/<verificationToken>`) est envoyé avec l'API de Brevo, depuis l'adresse Gmail du projet (`GMAIL_USER`). Le compte est créé avec `isVerified: false` et `expiresAt` (dans 24 h) : sans validation, MongoDB le supprime tout seul à cette date (index TTL). Si l'adresse appartient déjà à un compte **jamais validé** (quelqu'un s'est trompé d'adresse), ce compte est supprimé (avec sa photo sur Cloudinary) et le nouveau est créé. Si l'envoi de l'e-mail échoue, l'erreur est loggée côté serveur, mais l'inscription réussit quand même.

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
| 409  | `{ "result": false, "error": "Cet email est déjà utilisé." }`        | Email déjà utilisé par un compte validé                 |

> L'e-mail part de l'adresse Gmail du projet, via Brevo, et peut être envoyé à n'importe quelle adresse (300 envois par jour avec l'offre gratuite). Sans nom de domaine à nous, il peut arriver dans les spams. En local, `BACKEND_URL` doit contenir l'IP du Mac et non `localhost`, sinon le lien ne s'ouvre pas sur le téléphone.

### GET /users/verify/:token

Valide l'adresse e-mail. C'est la route ouverte par le lien reçu par e-mail : elle passe `isVerified` à `true` et supprime le `verificationToken`, ce qui rend le lien à usage unique, et `expiresAt` : le compte n'est plus supprimé automatiquement.

**Protégée** : non

**Paramètre d'URL** : `token`, le `verificationToken` reçu par e-mail (différent du token de connexion)

**Réponse** : une **page HTML** (et non du JSON), puisque la route est ouverte dans le navigateur depuis l'e-mail. La page est fabriquée par `modules/htmlPage.js` (`htmlPage(titre, message)`, aux couleurs de l'app, adaptée au téléphone). L'app n'appelle jamais cette route : l'écran « Validation e-mail » suit `isVerified` avec `GET /users/me`.

**Réponses**

| Code | Titre de la page | Cas |
|---|---|---|
| 200 | « Adresse validée ✅ » : le compte est activé, on peut retourner dans l'app | Bon token |
| 400 | « Lien invalide » | Token inconnu, ou lien déjà utilisé |

### POST /users/resend-email

Renvoie l'e-mail de validation (bouton « Renvoyer l'email » de l'écran 01b2). Un nouveau `verificationToken` est généré : il remplace l'ancien, donc le lien du premier e-mail ne fonctionne plus. Le délai de suppression (`expiresAt`) repart pour 24 h.

**Protégée** : oui (`Authorization: Bearer <token>`, le token de connexion renvoyé par le signup)

**Body** (facultatif) : `{ "email": "nouvelle@adresse.fr" }`, l'adresse corrigée dans le champ de l'écran. Le compte n'est pas encore validé : si elle est différente, elle remplace directement l'adresse du compte, et le lien part à cette nouvelle adresse.

**Réponse 200** (`email` : l'adresse qui a reçu le lien)

```json
{ "result": true, "email": "nouvelle@adresse.fr" }
```

**Erreurs**

| Code | Body                                                               | Cas                                                                                                |
| ---- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| 400  | `{ "result": false, "error": "Adresse e-mail déjà validée." }`     | Le compte est déjà validé                                                                          |
| 400  | `{ "result": false, "error": "Adresse e-mail invalide." }`         | Adresse corrigée mal formée                                                                        |
| 409  | `{ "result": false, "error": "Cet email est déjà utilisé." }`      | Adresse corrigée déjà prise par un autre compte                                                    |
| 401  | `{ "result": false, "error": "Non connecté." }`                    | Header `Authorization` absent ou token invalide                                                    |
| 500  | `{ "result": false, "error": "L'e-mail n'a pas pu être envoyé." }` | Brevo a refusé l'envoi, par exemple mauvaise `BREVO_API_KEY` (détail dans les logs du serveur) |

### GET /users/me

Renvoie les infos du user connecté. Utilisée par l'écran « Validation e-mail » du front, qui l'appelle toutes les 3 secondes (polling) pour savoir si `isVerified` est passé à `true` après le clic sur le lien, puis enchaîne sur l'onboarding.

Utilisée aussi par l'écran Profil pour ses deux compteurs (`stats`), calculés dans la collection `participants` :

- `created` : events où le user est `organiser` ;
- `participations` : events où il a le statut `accepted`, **sans ceux qu'il a créés**. À la création d'un event, l'organisateur est enregistré en `accepted` : sans ce filtre, ses events seraient comptés deux fois. Les coorganisateurs (`coorganiser`) sont bien comptés.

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
    "onboardingDone": false,
    "pendingEmail": "nouvelle@test.fr"
  },
  "stats": { "created": 7, "participations": 23 }
}
```

`pendingEmail` n'est présent que si une demande de changement d'email est en cours **et n'a pas expiré** (voir `PUT /users/me/email`). L'écran Profil s'en sert pour afficher « Un lien a été envoyé à … » dans la modale.

Le mot de passe, le `verificationToken` et l'`emailChangeToken` ne sont jamais renvoyés.

**Erreurs**

| Code | Body                                            | Cas                                             |
| ---- | ----------------------------------------------- | ----------------------------------------------- |
| 401  | `{ "result": false, "error": "Non connecté." }` | Header `Authorization` absent ou token invalide |

### PUT /users/me

Modifie le prénom et le nom du user connecté (modale « Modifier » de l'écran Profil). Les espaces avant et après sont retirés. Les autres champs envoyés (email, mot de passe…) sont ignorés : ils ont leurs propres routes.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Body** (JSON) : `firstname`, `lastname` (obligatoires, non vides)

**Réponse 200** : le user mis à jour, même format que `signin`, pour remplacer le profil dans Redux

```json
{
  "result": true,
  "user": {
    "id": "665f...",
    "firstname": "Alicia",
    "lastname": "Dupont",
    "email": "alice@test.fr",
    "avatar": { "url": "https://res.cloudinary.com/...", "publicId": "abc123" }
  }
}
```

**Erreurs**

| Code | Body                                                          | Cas                                             |
| ---- | ------------------------------------------------------------- | ----------------------------------------------- |
| 400  | `{ "result": false, "error": "Prénom et nom obligatoires." }` | Prénom ou nom absent ou vide                    |
| 401  | `{ "result": false, "error": "Non connecté." }`               | Header `Authorization` absent ou token invalide |

### PUT /users/me/avatar

Change la photo de profil du user connecté (modale « Modifier » de l'écran Profil). La nouvelle photo est envoyée sur Cloudinary et enregistrée dans `avatar`. **Ensuite seulement**, l'ancienne photo est supprimée de Cloudinary : si l'envoi échoue, le user garde son ancienne photo.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Body** (multipart/form-data) : `photo` (fichier image, obligatoire), même nom de champ qu'à l'inscription

**Réponse 200** : le user mis à jour, même format que `PUT /users/me`

```json
{
  "result": true,
  "user": {
    "id": "665f...",
    "firstname": "Alice",
    "lastname": "Martin",
    "email": "alice@test.fr",
    "avatar": { "url": "https://res.cloudinary.com/...", "publicId": "abc123" }
  }
}
```

**Erreurs**

| Code | Body                                                         | Cas                                                        |
| ---- | ------------------------------------------------------------ | ---------------------------------------------------------- |
| 400  | `{ "result": false, "error": "Une image est obligatoire." }` | Pas de fichier `photo`, ou fichier qui n'est pas une image |
| 401  | `{ "result": false, "error": "Non connecté." }`              | Header `Authorization` absent ou token invalide            |

### PUT /users/me/password

Change le mot de passe du user connecté (modale « Modifier mon mot de passe » de l'écran Profil). Le mot de passe actuel est vérifié avec bcrypt, puis le nouveau est hashé (bcrypt, 10 tours, comme à l'inscription). Le token ne change pas : le user reste connecté.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Body** (JSON) : `currentPassword`, `newPassword` (obligatoires, non vides)

**Réponse 200**

```json
{ "result": true }
```

**Erreurs**

| Code | Body                                                                                        | Cas                                                                                                            |
| ---- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 400  | `{ "result": false, "error": "Mot de passe actuel et nouveau mot de passe obligatoires." }` | Un des deux champs absent ou vide                                                                              |
| 401  | `{ "result": false, "error": "Non connecté." }`                                             | Header `Authorization` absent ou token invalide                                                                |
| 403  | `{ "result": false, "error": "Mot de passe actuel incorrect." }`                            | Le mot de passe actuel ne correspond pas. Code 403 et non 401, pour ne pas le confondre avec un token invalide |

### PUT /users/me/email

Demande de changement d'adresse (modale « Modifier mon adresse email » de l'écran Profil). **L'adresse actuelle ne change pas** et le compte reste vérifié (`isVerified` intact) : la nouvelle adresse est mise en attente dans `pendingEmail`, avec un `emailChangeToken` valable 24 h (`emailChangeExpires`). Un lien `GET /users/confirm-email/:token` est envoyé **à la nouvelle adresse** (module `modules/sendEmail.js`). L'email n'est remplacé qu'au clic sur ce lien.

Une nouvelle demande écrase la précédente : seul le dernier lien envoyé marche (utile après une faute de frappe).

**Protégée** : oui (`Authorization: Bearer <token>`)

**Body** (JSON) : `newEmail`, `password` (mot de passe actuel). `newEmail` est enregistré en minuscules, sans espaces.

**Réponse 200**

```json
{ "result": true, "pendingEmail": "nouvelle@test.fr" }
```

**Erreurs**

| Code | Body                                                                             | Cas                                                       |
| ---- | -------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 400  | `{ "result": false, "error": "Nouvelle adresse et mot de passe obligatoires." }` | Un des deux champs absent ou vide                         |
| 401  | `{ "result": false, "error": "Non connecté." }`                                  | Header `Authorization` absent ou token invalide           |
| 403  | `{ "result": false, "error": "Mot de passe incorrect." }`                        | Mauvais mot de passe                                      |
| 409  | `{ "result": false, "error": "Cet email est déjà utilisé." }`                    | Adresse déjà utilisée par un compte (y compris la sienne) |
| 500  | `{ "result": false, "error": "L'e-mail n'a pas pu être envoyé." }`               | Échec de l'envoi de l'e-mail                              |

### GET /users/confirm-email/:token

Lien reçu à la nouvelle adresse. Si le token existe et n'a pas expiré, et que l'adresse est toujours libre : `email` prend la valeur de `pendingEmail`, puis `pendingEmail`, `emailChangeToken` et `emailChangeExpires` sont vidés (le lien ne sert qu'une fois). Le user se connecte ensuite avec sa nouvelle adresse.

**Protégée** : non (ouverte depuis l'e-mail, dans le navigateur)

**Réponse** : une **page HTML** (et non du JSON), comme `GET /users/verify/:token`, fabriquée par `modules/htmlPage.js`. De retour dans l'app, l'écran Profil recharge `GET /users/me` et affiche la nouvelle adresse.

| Code | Titre de la page            | Cas                                                                                 |
| ---- | --------------------------- | ----------------------------------------------------------------------------------- |
| 200  | « Adresse modifiée ✅ »     | Bon token, pas expiré, adresse toujours libre                                       |
| 400  | « Lien invalide ou expiré » | Token inconnu, déjà utilisé, remplacé par une demande plus récente, ou plus de 24 h |
| 409  | « Adresse déjà utilisée »   | Un autre compte a pris cette adresse depuis la demande                              |

### DELETE /users/me

Supprime le compte du user connecté (modale « Supprimer mon compte » de l'écran Profil). **Action irréversible**, protégée par le mot de passe actuel. Sont supprimés :

| Quoi                                  | Détail                                                                                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Le compte                             | Le document `users`. Son token ne marche plus, et on ne peut plus se connecter avec cette adresse                                                                                         |
| Sa photo                              | Son avatar sur Cloudinary                                                                                                                                                                 |
| Les events qu'il organise             | Avec tout leur contenu, comme `DELETE /events/:id` : participants, publications, messages, notifications, couverture et photos des posts sur Cloudinary. Les invités perdent donc l'event |
| Ses traces dans les events des autres | Ses participations, ses publications (et leurs photos Cloudinary), ses messages, ses notifications reçues et envoyées, ses likes, ses commentaires et ses votes aux sondages              |

Les images Cloudinary sont supprimées en dernier, avec `Promise.allSettled` : si Cloudinary ne répond pas, le compte est quand même supprimé (l'erreur est seulement affichée dans la console du serveur).

Pas encore géré : les likes de commentaires, `readBy` des messages et `invitedBy` des participants peuvent garder l'id du compte supprimé. Ces champs ne sont pas affichés avec le nom du user.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Body** (JSON) : `password` (mot de passe actuel, obligatoire)

**Réponse 200**

```json
{ "result": true }
```

**Erreurs**

| Code | Body                                                        | Cas                                             |
| ---- | ----------------------------------------------------------- | ----------------------------------------------- |
| 400  | `{ "result": false, "error": "Mot de passe obligatoire." }` | Pas de mot de passe                             |
| 401  | `{ "result": false, "error": "Non connecté." }`             | Header `Authorization` absent ou token invalide |
| 403  | `{ "result": false, "error": "Mot de passe incorrect." }`   | Mauvais mot de passe : rien n'est supprimé      |

### GET /users/search

Cherche des users par prénom ou nom (écran 04c « Inviter »). Dès la 1ʳᵉ lettre, chaque mot tapé doit être le **début** du prénom ou du nom (« bob ma » trouve Bob Martin, « pierre » trouve Jean-Pierre). Les accents et la casse sont ignorés. Le user connecté n'apparaît jamais, ni les comptes non validés (`isVerified: false`). Résultats triés par prénom puis nom, **10 au maximum**.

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
{ "result": true, "token": "eyJhbGciOi..." }
```

**Erreurs**

| Code | Cas                                   |
| ---- | ------------------------------------- |
| 401  | Email inconnu ou mauvais mot de passe |

### POST /users/forgot-password

Lien « Mot de passe oublié ? » de l'écran « Se connecter ». Si un compte a cette adresse : crée un `resetPasswordToken` valable **1 h** (`resetPasswordExpires`) et envoie le lien `GET /users/reset-password/:token` par e-mail (`modules/sendEmail.js`, mis en forme par `modules/emailLayout.js`). Une nouvelle demande remplace la précédente : seul le dernier lien marche.

**Même réponse si l'adresse est inconnue** (aucun e-mail n'est envoyé) : on ne révèle pas qui a un compte. L'app affiche toujours « Si un compte existe pour cette adresse, tu vas recevoir un e-mail. »

**Protégée** : non

**Body** (JSON) : `email` (cherché en minuscules, sans espaces)

**Réponse 200**

```json
{ "result": true }
```

**Erreurs**

| Code | Body                                                               | Cas                          |
| ---- | ------------------------------------------------------------------ | ---------------------------- |
| 400  | `{ "result": false, "error": "Email obligatoire." }`               | `email` absent ou vide       |
| 500  | `{ "result": false, "error": "L'e-mail n'a pas pu être envoyé." }` | Échec de l'envoi de l'e-mail |

### GET /users/reset-password/:token

Lien reçu par e-mail. Si le token existe et n'a pas expiré : renvoie une page avec un formulaire `<form method="POST">` (champ `password`) qui envoie vers `POST /users/reset-password/:token`.

**Protégée** : non (ouverte depuis l'e-mail, dans le navigateur)

**Réponse** : une **page HTML** (`modules/htmlPage.js`), comme `GET /users/confirm-email/:token`.

| Code | Page                                          | Cas                                                                                |
| ---- | --------------------------------------------- | ---------------------------------------------------------------------------------- |
| 200  | Formulaire « Nouveau mot de passe »           | Bon token, pas expiré                                                              |
| 400  | « Lien invalide ou expiré » (sans formulaire) | Token inconnu, déjà utilisé, remplacé par une demande plus récente, ou plus de 1 h |

### POST /users/reset-password/:token

Envoi du formulaire. Vérifie à nouveau le token, hashe le nouveau mot de passe (bcrypt, 10 tours, comme à l'inscription), vide `resetPasswordToken` et `resetPasswordExpires` (le lien ne sert qu'une fois) et **remplace le `token` de connexion** : les sessions déjà ouvertes sont déconnectées (utile si le compte a été volé).

**Protégée** : non

**Body** (`application/x-www-form-urlencoded`, envoyé par le formulaire HTML) : `password` (non vide)

**Réponse** : une **page HTML**.

| Code | Page                          | Cas                                                                      |
| ---- | ----------------------------- | ------------------------------------------------------------------------ |
| 200  | « Mot de passe modifié ✅ »   | Mot de passe changé, l'utilisateur retourne dans l'app pour se connecter |
| 400  | « Lien invalide ou expiré »   | Mêmes cas que le GET                                                     |
| 400  | Message d'erreur + formulaire | Mot de passe vide : le lien reste valable, on peut réessayer             |

### POST /users/signout

Déconnexion : ajoute 1 au `tokenVersion` du user. Les tokens déjà donnés contiennent l'ancienne version : ils ne marchent plus (toutes les routes protégées répondent 401 avec eux), même s'ils ont été copiés ailleurs. `POST /users/signin` crée ensuite un nouveau token, avec la nouvelle version.

**Protégée** : oui (`Authorization: Bearer <token>`)

**Body** : aucun

**Réponse 200**

```json
{ "result": true }
```

**Erreurs**

| Code | Body                                            | Cas                                             |
| ---- | ----------------------------------------------- | ----------------------------------------------- |
| 401  | `{ "result": false, "error": "Non connecté." }` | Header `Authorization` absent ou token invalide |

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

### POST /events/join/:inviteToken

L'utilisateur connecté ouvre le lien d'invitation d'un event (partagé depuis l'écran « Inviter »). Il devient **invité** : une entrée `participants` est créée avec `role: "guest"` et `status: "invited"`, puis il choisit lui-même s'il participe (`PUT /events/:eventId/participation`). Le lien marche aussi pour un event **privé**. Aucune notification n'est envoyée : l'organisateur est prévenu quand l'invité accepte.

Si l'utilisateur a déjà une entrée `participants` pour cet event :

| `status` actuel | Résultat |
| --------------- | -------- |
| `invited` ou `accepted` (organisateur et coorganisateurs compris) | rien ne change, pas de doublon |
| `declined` | repasse en `invited` : il peut choisir à nouveau |

**Protégée** : oui

**Réponse 200** : l'id de l'event, pour ouvrir sa page dans l'app

```json
{ "result": true, "eventId": "6650f1c2a1b2c3d4e5f60789" }
```

**Erreurs**

| Code | Cas |
| ---- | --- |
| 401  | Non connecté |
| 404  | Lien d'invitation inconnu (`"Ce lien d'invitation n'est pas valide."`) |
| 409  | Event terminé (`"Cet événement est terminé."`) |

### GET /join/:token

Lien d'invitation partagé depuis l'écran « Inviter » de l'app : `/join/<inviteToken>?app=<lien vers l'app>`. Les messageries ne rendent cliquables que les liens `https` : le lien arrive sur cette page, dont le bouton « Ouvrir dans myEvent » ouvre l'app sur l'écran Join. C'est l'app qui appelle ensuite `POST /events/join/:inviteToken`.

**Protégée** : non (ouverte dans le navigateur depuis une messagerie)

**Paramètre `app`** (facultatif) : le lien vers l'app, créé par l'app avec `Linking.createURL`. Accepté seulement s'il commence par `exp://` (Expo Go) ou `myevent://` (app installée) et ne contient ni guillemet, ni espace, ni `<` `>`. Sinon, le bouton ouvre `myevent://event/<token>`. Le token n'est pas vérifié en base : c'est le rôle de `POST /events/join/:inviteToken`.

**Réponse** : une **page HTML** (`modules/htmlPage.js`), comme `GET /users/confirm-email/:token`.

| Code | Page | Cas |
| ---- | ---- | --- |
| 200  | « Invitation » avec le bouton « Ouvrir dans myEvent » | Token fait de lettres, chiffres, `-` et `_` |
| 400  | « Lien invalide » (sans bouton) | Autres caractères dans le token |

### POST /events/:eventId/invite

Invite des users à un event (écran 04c). Pour chaque nouvel invité, une ligne `participants` est créée avec `role: "guest"`, `status: "invited"` et `invitedBy` (l'utilisateur connecté), ainsi qu'une notification `invitation`. Seuls l'`organiser` et les `coorganiser` de l'event peuvent inviter, et seulement si leur ligne `participants` est en `status: "accepted"` (un coorganisateur qui n'a pas encore accepté son invitation ne peut rien faire).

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

Liste les participants d'un event, avec leur rôle et leur statut (écran 04c : afficher « Invité » pour les personnes déjà invitées). Ouverte à l'`organiser` et aux `coorganiser` de l'event (ligne `participants` en `status: "accepted"`), et aux invités qui **participent** (`status: "accepted"`) si l'organisateur a laissé la liste visible (`showGuestList`). Un invité `invited` ou `declined` reçoit 403.

Même règle pour le champ `participants` de `GET /events/:eventId` : `null` pour qui ne participe pas (l'app affiche « Participe à l'événement pour voir la liste des invités. »), `participantsCount` reste envoyé.

Passer à « Je ne participe pas » (`PUT /events/:eventId/participation` avec `declined`) ou quitter l'event (`DELETE /events/:eventId/participation`) retire aussi les votes du user à tous les sondages de l'event.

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

## Organisateur IA (assistant de création)

### POST /ai/event-assistant

L'assistant vocal du formulaire de création. Le backend joue le rôle de **client MCP** : il se connecte au serveur MCP (dépôt `mcp-myevent`) avec le token de l'utilisateur, donne ses outils au LLM (via **OpenRouter**) et appelle les outils que le LLM demande (`search_address`, `update_draft`). L'assistant **ne crée pas** l'event : il renvoie `draft`, que le front recopie dans son formulaire. L'utilisateur crée l'event avec le bouton « Créer un événement » (`POST /events`). `create_event` et `preview_event` ne sont pas donnés au LLM.

Le front garde la conversation (texte seulement) et la renvoie **en entier** à chaque message, avec `form`, l'état actuel du formulaire : l'IA sait ce qui est déjà rempli (à la main ou par elle).

**Protégée** : oui (`Authorization: Bearer <token>`)

**Variables d'environnement** :
- `OPEN_ROUTER_API_KEY` ;
- `MCP_URL` (ex. `http://localhost:3001/mcp`) ;
- `OPEN_ROUTER_MODEL` (facultatif, `anthropic/claude-haiku-5.5` par défaut) ;
- `OPEN_ROUTER_TRANSCRIBE_MODEL` (facultatif, `openai/whisper-large-v3-turbo` par défaut : testé sur du français, exact, environ 1,4 s et 0,00003 $ par phrase) ;
- `OPEN_ROUTER_IMAGE_MODEL` (facultatif, pour `POST /ai/cover-image` : `black-forest-labs/flux-3-image-klein` par défaut).
- `OPEN_ROUTER_VOICE_MODEL` et `OPEN_ROUTER_VOICE` (facultatifs, pour `POST /ai/speech` : `mistralai/voxtral-mini-tts-3-0` et `fr_marie_neutral` par défaut).

**Vitesse** :
- à la voix, la transcription et la connexion au serveur MCP partent en même temps ;
- les outils et le prompt du serveur MCP sont gardés 10 minutes en mémoire ;
- le LLM répond sans phase de réflexion (`reasoning: { enabled: false }`).

Une réponse prend environ 2 à 3,5 s (mesuré le 15/12/2026).

Deux façons d'envoyer le nouveau message de l'utilisateur :

**1. En texte : body JSON**

| Champ      | Type   | Obligatoire | Description                                                                                         |
| ---------- | ------ | ----------- | --------------------------------------------------------------------------------------------------- |
| `messages` | Array  | oui         | 1 à 30 messages `{ role: "user" \| "assistant", content: "..." }`, 2000 caractères max par message |
| `form`     | Object | non         | Le formulaire actuel : `title`, `type`, `date`, `format`, `address`, `place`, `onlineUrl`, `visibility`, `showGuestList`, et `hasPhoto` (une photo de couverture est déjà là). Les autres champs sont ignorés |

Le premier et le dernier message sont ceux de l'utilisateur.

```json
{
  "messages": [{ "role": "user", "content": "Un apéro samedi 19 décembre à 19 h chez moi, en privé" }],
  "form": {}
}
```

**2. À la voix : body `multipart/form-data`** (c'est ce qu'utilise l'app)

| Champ      | Type          | Obligatoire | Description                                                                                  |
| ---------- | ------------- | ----------- | -------------------------------------------------------------------------------------------- |
| `audio`    | Fichier audio | oui         | Le nouveau message, enregistré (`.m4a` de l'app, ou mp3, wav…), un seul fichier, 10 Mo max |
| `messages` | Texte JSON    | non         | La conversation **d'avant** (vide, ou finit par l'assistant), mêmes règles qu'en JSON       |
| `form`     | Texte JSON    | non         | Le formulaire actuel                                                                         |

Le backend transcrit l'audio en français et l'ajoute à la conversation comme message de l'utilisateur. La réponse contient alors aussi `heard`, le texte entendu. Si rien n'a été entendu, `heard` vaut `""`, `reply` vaut `null` et l'IA n'est pas appelée : l'app demande de réessayer.

**Réponse 200**

```json
{
  "result": true,
  "heard": null,
  "reply": "C'est noté. Quel nom veux-tu donner à l'événement ?",
  "draft": {
    "type": "apero",
    "date": "2026-12-19T19:00:00+01:00",
    "format": "inPerson",
    "place": "Chez moi",
    "visibility": "private"
  },
  "missing": ["title"]
}
```

- `heard` : le texte entendu dans `audio` (`null` pour un message en texte).
- `draft` : le brouillon **complet** du dernier `update_draft` (le LLM y met tous les champs connus) : un champ absent a été retiré. `null` si l'IA n'a rien enregistré pendant ce message.
- `missing` : les champs obligatoires qui manquent encore (`title`, `type`, `date`, `format`, `visibility`, `address` pour un lieu, `onlineUrl` pour un lien). `null` si l'IA n'a rien enregistré.
- **Le lieu.** L'IA met ce que l'utilisateur a dit dans `place`. Avant d'envoyer `update_draft` au serveur MCP, le backend le cherche sur le service de l'IGN (`modules/findAddress.js`, 5 résultats comme la liste de l'app) :
  - **Sans doute possible**, il devient `address` (event sur la carte). C'est le cas d'une ville du même nom (« à Lyon » → `"Lyon"`, « Saint-Malo » plutôt que la rue « Saint Malo » de Ploërmel), ou d'un 1er résultat avec un score d'au moins 0,9 et 0,2 de plus que le 2e (« 10 rue de la paix Paris »).
  - **Sinon** (« Le Perchoir Paris », « Chez moi », une adresse sans ville), il reste dans `place` et `reply` vaut toujours « Choisis ton adresse dans la liste ? ». L'app ouvre alors la liste de toutes les adresses trouvées, plus « Utiliser « … » » pour garder le texte comme lieu libre (pas sur la carte). Le choix est renvoyé à l'IA en texte (« J'ai choisi l'adresse … » ou « Je garde … comme lieu »).
  - Un lieu déjà rempli dans `form` (même texte) n'est pas recherché à nouveau. L'outil `search_address` n'est pas donné au LLM dans l'app.
- **La photo.** Quand tout est rempli et que `form.hasPhoto` vaut `false`, l'IA demande une fois « Tu veux que je génère une photo de couverture ? Décris-moi l'image. ». Si l'utilisateur décrit une image (ou dit oui), le LLM appelle `generate_cover`. C'est un outil de l'app, pas du serveur MCP : il ne touche pas aux données. La réponse contient alors `cover`, la description de l'image, et `reply` vaut « Je dessine ta photo… ». L'app dessine ensuite l'image avec `POST /ai/cover-image`. `cover` est absent quand aucune image n'est demandée.

**Erreurs**

| Code    | Cas                                                                                                            |
| ------- | -------------------------------------------------------------------------------------------------------------- |
| 400     | `messages` absent ou invalide (rôle, texte vide, trop long, trop de messages, ne finit pas par l'utilisateur) |
| 400     | À la voix : pas de l'audio, plusieurs fichiers, plus de 10 Mo, `messages` illisible ou qui finit par l'utilisateur |
| 401     | Non connecté                                                                                                   |
| 4xx/5xx | Panne de l'assistant : voir le tableau ci-dessous                                                              |

En cas de panne, la réponse contient aussi `reason`, la cause, pour savoir d'où vient le problème. Le détail technique (code HTTP d'OpenRouter, adresse du serveur MCP) est dans les logs du serveur (Render → Logs, ligne `Erreur assistant IA`).

| `reason`    | Code | Cause                                                                            |
| ----------- | ---- | -------------------------------------------------------------------------------- |
| `mcp`       | 502  | Serveur MCP injoignable : `MCP_URL` fausse, serveur arrêté ou en veille (Render) |
| `llmLimit`  | 429  | Trop de requêtes (OpenRouter ou fournisseur du modèle) : réessayer dans une minute |
| `llmCredit` | 502  | Crédit OpenRouter épuisé (ou limite de la clé atteinte)                          |
| `llmKey`    | 502  | Clé `OPEN_ROUTER_API_KEY` refusée                                                |
| `llm`       | 502  | OpenRouter injoignable ou en erreur                                              |
| `config`    | 500  | `OPEN_ROUTER_API_KEY` ou `MCP_URL` absent du `.env`                              |
| `unknown`   | 502  | Autre panne                                                                      |

### POST /ai/cover-image

Dessine une photo de couverture avec un modèle d'images d'OpenRouter (`modules/coverImage.js`, route `/api/v1/images` d'OpenRouter, modèle `OPEN_ROUTER_IMAGE_MODEL`, `black-forest-labs/flux-3-image-klein` par défaut). L'app l'appelle quand l'assistant a demandé une image (`cover`). Elle enregistre l'image dans un fichier, puis l'envoie avec `POST /events` comme une photo de la galerie.

Choix du modèle (15/12/2026, même description pour 3 modèles) : Nano Banana 2.1 (~9 s, ~0,04 $, la plus fidèle), Flux 3 klein (~6 s, ~0,01 $, un peu moins fidèle), Seedream 5.5 (~18 s, 5,7 Mo : trop lourde). Nano Banana a d'abord été choisi, mais Google refuse depuis le 15/12 les demandes d'OpenRouter (erreur 403 « account flagged », pour tous les modèles Google) : Flux 3 klein est donc le modèle par défaut. Pour revenir à Nano Banana sans toucher au code : `OPEN_ROUTER_IMAGE_MODEL=google/gemini-nano-banana-2.1`.

La demande au modèle contient la description, le titre et le type (nom lisible : « apéro »), et interdit tout texte dans l'image. Format paysage 3:2.

**Body (JSON)**

| Champ         | Type   | Obligatoire | Description                                   |
| ------------- | ------ | ----------- | --------------------------------------------- |
| `description` | String | oui         | L'image à dessiner, 3 à 500 caractères       |
| `title`       | String | non         | Le nom de l'event, 100 caractères max         |
| `type`        | String | non         | Son type (`apero`, ou un type libre), 100 max |

```json
{ "description": "Des amis qui trinquent sur une terrasse au coucher du soleil", "title": "Apéro à Lyon", "type": "apero" }
```

**Réponse 200** (environ 6 s, image JPEG 1248×832, encodée en base64)

```json
{ "result": true, "image": { "mimeType": "image/jpeg", "base64": "/9j/4AAQSkZJRg..." } }
```

**Erreurs** : 401 (non connecté), 400 (« Décris l'image (500 caractères au maximum). »), et les pannes d'OpenRouter du tableau ci-dessus (`llmLimit`, `llmCredit`, `llmKey`, `llm`, `config`), plus `image` (502) : le modèle n'a pas renvoyé d'image.

### POST /ai/speech

Lit une phrase de l'assistant avec une voix de synthèse naturelle (`modules/voice.js`, route `/api/v1/audio/speech` d'OpenRouter). L'app affiche la réponse de l'IA tout de suite, puis la lit avec ce fichier. Si la voix échoue, l'app se rabat sur la voix du téléphone (`expo-speech`). L'accueil (« Hello ! Donne-moi le nom, la date, l'heure et le lieu de ton event ! ») est un fichier de l'app, généré une fois avec la même voix : il ne passe pas par cette route.

Choix de la voix (15/12/2026, après écoute de 7 voix françaises) : **Voxtral TTS 3 de Mistral, voix `fr_marie_neutral`** (~1,2 s, ~0,001 $ par phrase). Les autres essais : Microsoft MAI-Voice 2.1 Flash (Harper, Soleil, Marc, ~0,6 s), ElevenLabs Flash 2.5 (Sarah, ~1,4 s), Fish Audio S2.1 (gratuit, ~1 s). Pour changer sans toucher au code : `OPEN_ROUTER_VOICE_MODEL` et `OPEN_ROUTER_VOICE` (la liste des voix d'un modèle : `GET https://openrouter.ai/api/v1/audio/speech/models/{auteur}/{modele}`).

**Body (JSON)**

| Champ  | Type   | Obligatoire | Description                          |
| ------ | ------ | ----------- | ------------------------------------ |
| `text` | String | oui         | La phrase à lire, 300 caractères max |

```json
{ "text": "Quel jour et à quelle heure ?" }
```

**Réponse 200** (environ 1,2 s, MP3 d'environ 25 Ko pour une phrase, encodé en base64)

```json
{ "result": true, "audio": { "mimeType": "audio/mpeg", "base64": "SUQzBAAAAAAA..." } }
```

**Erreurs** : 401 (non connecté), 400 (« Texte à lire manquant (300 caractères au maximum). »), et les pannes d'OpenRouter du tableau ci-dessus (`llmLimit`, `llmCredit`, `llmKey`, `llm`, `config`).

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

**POST /events/:eventId/coorganisers** (organisateur) — body `{ "userIds": ["..."] }`. Chaque user reçoit une notification `coorganiserRequest` ; sa ligne `participants` passe à `coorganiserRequest: true` (créée en `guest` / `invited` s'il n'était pas invité). `statusBeforeRequest` garde le statut de l'invitation au moment de la demande (`invited`, `accepted` ou `null`). Une invitation sans réponse est remplacée par la demande : sa notification `invitation` est supprimée. Réponse : `{ result, requested, alreadyCoorganisers, alreadyRequested }`. Erreurs : 400 (userIds vide), 401, 403 (pas organisateur), 404.

**DELETE /events/:eventId/coorganisers/:userId** — l'organisateur retire un coorganisateur (→ `guest`) ou annule une demande (si l'invitation est venue avec la demande et n'était pas acceptée, elle est supprimée ; si la personne était invitée avant la demande, `statusBeforeRequest: "invited"`, elle retrouve son invitation et sa notification `invitation`) ; un coorganisateur peut seulement se retirer lui-même. Erreurs : 400 (pas coorganisateur), 401, 403, 404.

**PUT /events/:eventId/coorganiser-request** (la personne qui a reçu la demande) — body `{ "choice": "both" | "guest" | "decline" }` : invité + coorganisateur, invité seulement, ou refuser les deux (si l'invitation n'était pas acceptée, la participation est supprimée ; sinon on reste invité). Une personne qui avait déjà accepté son invitation (`statusBeforeRequest: "accepted"`) ne voit que « Coorganisateur » (`both`) et « Refuser d'être coorganisateur » (`decline`) ; une personne invitée sans réponse (`"invited"`) voit les 3 choix avec le message « Tu avais déjà reçu une invitation à cet événement ». Réponse : `{ result, role, status }`. Erreurs : 400 (choix invalide), 401, 404 (pas de demande en attente).

**GET /notifications** — une notification `coorganiserRequest` contient aussi `requestPending` (la demande attend une réponse), `participantRole` (rôle actuel, `null` si plus dans l'event) , `statusBeforeRequest` (`invited`, `accepted` ou `null` : statut de l'invitation au moment de la demande) et `invitedAt` (date d'envoi de l'invitation sans réponse remplacée par la demande, sinon `null`).

**GET /events/:eventId/participants** — chaque ligne contient aussi `coorganiserRequest`.

**DELETE /events/:eventId/participation** (quitter l'event) — la ligne `participants` du user connecté est supprimée. Un invité ou un coorganisateur quitte sans body. L'organisateur doit transmettre son rôle : body `{ "newOrganiserId": "..." }`, l'id d'un coorganisateur qui a accepté. Il ne quitte pas tout de suite : le coorganisateur reçoit une demande « devenir organisateur » (`organiserRequest: "leave"`), et l'organisateur quitte quand elle est acceptée. Réponse : `{ result, requested: true }`. Erreurs : 400 (successeur qui n'est pas coorganisateur), 401, 403 (organisateur sans `newOrganiserId`), 404, 409 (une demande est déjà en attente).

### Devenir organisateur

**PUT /events/:eventId/participants/:userId/role** (organisateur) — body `{ "role": "organiser" }`. Envoie au coorganisateur une demande « devenir organisateur » (`organiserRequest: "transfer"` sur sa ligne `participants`, notification `organiserRequest`). Rien ne change tant qu'il n'a pas répondu. Une seule demande en attente par event. Réponse : `{ result, requested: true }`. Erreurs : 400 (rôle invalide, pas coorganisateur), 401, 403 (pas organisateur), 404, 409 (une demande est déjà en attente).

**PUT /events/:eventId/organiser-request** (le coorganisateur qui a reçu la demande) — body `{ "accept": true | false }`.
- `true` : il devient `organiser` (et `events.organiser`). L'ancien organisateur devient `coorganiser` (demande `transfer`) ou quitte l'event (demande `leave`), et reçoit une notification `organiserRequestAccepted`.
- `false` : la demande est effacée, l'organisateur reçoit une notification `organiserRequestDeclined`.

Réponse : `{ result, role }`. Erreurs : 400 (`accept` manquant), 401, 404 (pas de demande en attente).

**DELETE /events/:eventId/organiser-request** (organisateur) — annule la demande en attente : `organiserRequest` est remis à `null` et la notification `organiserRequest` du coorganisateur est supprimée. Réponse : `{ result }`. Erreurs : 401, 403 (pas organisateur), 404 (event introuvable, aucune demande en attente).

Si le coorganisateur choisi est retiré, se retire ou quitte l'event, sa demande en attente tombe.

**GET /notifications** — une notification `organiserRequest` contient aussi `requestPending` (seule la plus récente d'un event peut être en attente), `requestKind` (`transfer` ou `leave` tant qu'elle est en attente) et `participantRole`. Une notification `organiserRequestDeclined` contient `otherCoorganisers` : le nombre de coorganisateurs restants, sans compter celui qui a refusé. L'event des notifications contient `title`, `date` et `visibility`.

**GET /events/:eventId/participants** — chaque ligne contient aussi `organiserRequest`.
