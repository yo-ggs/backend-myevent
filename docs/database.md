# Base de données

MongoDB Atlas, manipulée avec Mongoose. Le schéma de référence (avec les relations dessinées) est sur le **[FigJam BDD](https://www.figma.com/board/0M5zqnUyMKZUEzvtNaUWEK/BDD)** : en cas de doute, c'est lui qui fait foi, et les modèles doivent rester alignés dessus.

## Vocabulaire

- **Collection** : une « table » MongoDB. Un fichier par collection dans `models/`.
- **Sous-document** : un petit schéma rangé *dans* le document parent (ex. `events.location`). Pas de collection à part, pas de `populate`.
- **REF** : un `ObjectId` qui pointe vers un document d'une autre collection (`ref: "users"`). On récupère le document complet avec `.populate()`.

## Collections

| Collection | Fichier | Contenu | Relations |
|---|---|---|---|
| `users` | `models/users.js` | Comptes : identité, email, mot de passe hashé, token, avatar, onboarding. Changement d'email en attente : `pendingEmail`, `emailChangeToken`, `emailChangeExpires` (24 h), vidés une fois le lien validé | — |
| `events` | `models/events.js` | Événements : titre, type, date, format, lieu, visibilité, lien d'invitation | `organiser` → users |
| `participants` | `models/participants.js` | Lien entre un user et un event : rôle et statut d'invitation | `event` → events, `user` → users, `invitedBy` → users |
| `publications` | `models/publications.js` | Fil d'un event : posts, sondages, comptes à rebours | `event` → events, `author` → users |
| `messages` | `models/messages.js` | Messagerie d'un event | `event` → events, `sender` → users, `readBy` → users[] |
| `notifications` | `models/notifications.js` | Notifications d'un user | `recipient` / `sender` → users, `event` → events |

## Sous-documents

| Sous-document | Utilisé dans | Champs |
|---|---|---|
| **Media** (`models/media.js`) | `users.avatar`, `events.coverImage`, `messages.attachment`, `publications.post.media[]` | `url`, `publicId`, `resourceType` (`image` \| `video`), `width`, `height` |
| **Location** | `events.location` | `address`, `postalCode`, `city`, `type` (`Point`), `coordinates` `[longitude, latitude]` |
| **Post** | `publications.post` (si `kind = "post"`) | `content`, `url`, `media[]`, `likes[]`, `comments[]`, `createdAt` |
| **Comment** | `publications.post.comments[]` | `author`, `content`, `likes[]`, `createdAt` |
| **Poll** | `publications.poll` (si `kind = "poll"`) | `question`, `options[]`, `multipleChoice`, `closesAt` |
| **PollOption** | `publications.poll.options[]` | `label`, `votes[]` |

`Comment` et `PollOption` gardent leur `_id` automatique : il sert à supprimer un commentaire ou à voter pour une option.

## Valeurs autorisées (enum)

| Champ | Valeurs |
|---|---|
| `events.type` | `anniv`, `mariage`, `apero`, `concert`, `autre` |
| `events.format` | `inPerson`, `virtual` |
| `events.visibility` | `public`, `private` |
| `participants.role` | `organiser` (un seul par event, le même que `events.organiser`), `coorganiser`, `guest`. Les anciens rôles `admin` et `editor` ont été remplacés par `coorganiser` |
| `participants.status` | `invited`, `accepted`, `declined` |
| `participants.statusBeforeRequest` | `invited`, `accepted`, `null` : statut de l'invitation au moment d'une demande de coorganisation |
| `participants.organiserRequest` | `transfer`, `leave`, `null` : demande « devenir organisateur » en attente, sur la ligne du coorganisateur choisi (une seule par event) |
| `publications.kind` | `post`, `poll`, `countdown` |
| `notifications.type` | `invitation`, `joined`, `reminder`, `message`, `coorganiserRequest`, `organiserRequest`, `organiserRequestAccepted`, `organiserRequestDeclined` |
| `media.resourceType` | `image`, `video` |

Le front doit envoyer exactement ces valeurs, sinon Mongoose refuse le document.

## Index

| Collection | Index | Pourquoi |
|---|---|---|
| `users` | `email` unique | Un compte par adresse |
| `users` | `token` unique + `sparse` | Unique, mais un user peut ne pas en avoir |
| `users` | `googleId` unique + `sparse` | ⚠️ Champ à retirer du modèle : la connexion Google est abandonnée (voir [decisions.md](decisions.md)) |
| `events` | `inviteToken` unique + `sparse` | Un lien d'invitation par event |
| `events` | `location` en `2dsphere` | Recherche d'events par distance (écran Explorer) |
| `participants` | `{ event, user }` unique | Un user n'apparaît qu'une fois par event |

## Les fichiers et Cloudinary

On ne stocke jamais d'image dans MongoDB. Le fichier est envoyé sur Cloudinary (`POST /api/upload`), et on enregistre seulement l'objet Media renvoyé. Le `publicId` permet de supprimer ou remplacer le fichier plus tard (`cloudinary.uploader.destroy(publicId)`).
