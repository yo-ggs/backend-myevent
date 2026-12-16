# Tests

## Outils

| Outil | Rôle |
|---|---|
| **Jest** | Lance les tests (tous les fichiers `*.test.js`) |
| **supertest** | Appelle les routes d'Express sans démarrer le serveur |
| **mongodb-memory-server** | Crée une base MongoDB temporaire en mémoire pendant les tests |

**Les tests n'écrivent jamais dans la vraie base Atlas.**

> Au tout premier lancement, mongodb-memory-server télécharge un binaire MongoDB (environ 100 Mo). C'est normal, il est mis en cache ensuite.

## Lancer les tests

```bash
yarn test                  # tous les tests
yarn test publications     # seulement les fichiers dont le nom contient « publications »
yarn test --watch          # relance les tests à chaque sauvegarde
```

Les lignes `POST /api/upload 400 …` dans la sortie viennent du logger `morgan` : c'est normal.

## Comment ça marche

| Fichier | Rôle |
|---|---|
| `tests/setup/globalSetup.js` | Avant tous les tests : démarre la base en mémoire (un _replica set_ d'un seul serveur, `MongoMemoryReplSet`, sinon MongoDB refuse les transactions) et remplace `CONNECTION_STRING` par son adresse. `models/connection.js` se connecte donc à cette base (dotenv ne remplace pas une variable déjà définie). |
| `tests/setup/globalTeardown.js` | Après tous les tests : arrête la base en mémoire, toutes les données disparaissent. |
| `tests/setup/db.js` | Outils à utiliser dans les tests (voir ci-dessous). |

Outils de `tests/setup/db.js` :

- `assertTestDatabase()` : sécurité, fait planter le test si on n'est pas sur la base en mémoire. À appeler **avant** de `require` `app.js` ou `models/connection.js`.
- `clearDatabase()` : vide toutes les collections. À mettre dans un `beforeEach` pour que chaque test parte de zéro.
- `closeDatabase()` : ferme la connexion. À mettre dans un `afterAll`, sinon Jest reste bloqué.

Le script `test` du `package.json` lance Jest avec `--experimental-vm-modules` : c'est nécessaire pour que le driver MongoDB se connecte dans Jest (voir [decisions.md](decisions.md)).

## Fichiers de test existants

| Fichier | Ce qu'il teste |
|---|---|
C'est le **strict minimum** du projet : les routes principales, avec pour chacune le cas qui marche et l'erreur principale. Les routes sont développées en **TDD** : les tests ont été écrits avant le code et décrivent le contrat de [api.md](api.md). Tant qu'une route n'est pas codée, son test échoue avec un 404 : c'est normal.

| Fichier | Routes | Tests | État |
|---|---|---|---|
| `tests/users.route.test.js` | `POST /users/signup`, `GET /users/verify/:token`, `POST /users/resend-email`, `GET /users/me`, `POST /users/signin`, `PUT /users/me`, `PUT /users/me/avatar`, `PUT /users/me/password`, `POST /users/signout`, `GET /users/search` | signup : compte créé sans photo (201) + mot de passe hashé · avec photo (Cloudinary simulé) · compte non validé + e-mail envoyé avec le `verificationToken` (module `sendEmail` simulé avec `jest.mock`, le lien est cherché dans le texte de l'e-mail) · compte créé même si l'e-mail échoue · champ manquant (400) · email déjà pris (409) — verify (page HTML) : bon token · token inconnu (400) · lien déjà utilisé (400) — resend : nouveau token qui remplace l'ancien · adresse corrigée (compte mis à jour, lien envoyé à la nouvelle adresse) · adresse prise (409) ou mal formée (400) · non connecté (401) · déjà validé (400) · échec d'envoi (500) — me : renvoie le user avec `isVerified` · `isVerified` à true après le clic · non connecté (401) — signin : connexion OK · mauvais mot de passe (401) · email inconnu (401) · email non vérifié (403) · requête incomplète (400) — PUT me : prénom/nom modifiés · espaces retirés · autres champs ignorés · champ vide (400) · non connecté (401) — avatar : photo envoyée (Cloudinary simulé) · ancienne photo supprimée · pas de photo / pas une image (400) · non connecté (401) — password : nouveau mot de passe hashé · signin avec le nouveau, pas l'ancien · mauvais mot de passe actuel (403) · champ manquant (400) · non connecté (401) — signout : ancien token refusé · reconnexion possible · non connecté (401) | ✅ |
| `tests/emailChange.route.test.js` | `PUT /users/me/email`, `GET /users/confirm-email/:token`, `pendingEmail` dans `GET /users/me` | demande : email et `isVerified` inchangés + `pendingEmail` rempli · expiration 24 h · lien envoyé à la nouvelle adresse (`sendEmail` simulé) · minuscules · nouvelle demande qui écrase l'ancienne · mauvais mot de passe (403) · adresse déjà prise, même la sienne (409) · champ manquant (400) · échec d'envoi (500) · non connecté (401) — confirmation (page HTML) : email remplacé + 3 champs vidés · signin avec la nouvelle adresse · token inconnu, déjà utilisé, expiré ou remplacé (400) · adresse prise entre-temps (409) — me : `pendingEmail` seulement si la demande n'a pas expiré | ✅ |
| `tests/deleteAccount.route.test.js` | `DELETE /users/me` | compte introuvable + token refusé · signin impossible · avatar supprimé (Cloudinary simulé) · events organisés supprimés avec tout leur contenu et leurs images · dans les events des autres : participations, posts (et photos), messages supprimés · notifications reçues et envoyées supprimées · likes, votes et commentaires retirés · contenus de Bob intacts · Cloudinary en panne : compte quand même supprimé · mauvais mot de passe (403) : rien supprimé · sans mot de passe (400) · non connecté (401) | ✅ |
| `tests/events.route.test.js` | `POST /events`, `POST /events/:eventId/join`, `POST /events/:eventId/invite` | event créé (201) + créateur organisateur + coordonnées (géocodage simulé avec `jest.spyOn(global, "fetch")`) · sans adresse (400) · non connecté (401) — rejoindre un event · rejoindre deux fois (409) — invite : lignes « invited » + notifications · un coorganisateur peut inviter · guest, non-participant ou coorganisateur pas encore accepté refusé (403) · pas de doublon · liste vide (400) · event inconnu (404) · non connecté (401) | ✅ create · 🔴 join à coder · ✅ invite |
| `tests/publications.route.test.js` | `POST /publications` | post publié · `kind` invalide (400) | 🔴 route à coder |
| `tests/upload.route.test.js` | `POST /api/upload` | image envoyée (Cloudinary simulé avec `jest.mock`) · pas de fichier (400) | ✅ |
| `tests/htmlPage.module.test.js` | — (module `modules/htmlPage.js`, page HTML ouverte depuis un e-mail) | logo myEvent en SVG (cornet rose, carré prune, `aria-label`) placé avant le titre · titre et message affichés | ✅ |

Pour travailler sur une seule route : `yarn test tests/users` (ou `events`, `publications`). Pour users, gardez le préfixe `tests/` : Jest compare le mot au chemin complet du fichier, et « users » apparaît déjà dans `/Users/...` sur macOS, ce qui lancerait tous les tests.

Outil supplémentaire dans `tests/setup/db.js` : `createLoggedUser(token)` crée directement en base un utilisateur avec un token et renvoie le header `Authorization` à envoyer. Il permet de tester les routes protégées sans dépendre de l'inscription.

`tests/setup/perWorkerDb.js` donne une base séparée à chaque processus Jest : les fichiers de test tournent en parallèle sans effacer les données des autres.

## Écrire un nouveau test

**Nommage** : `tests/<sujet>.<type>.test.js`, par exemple `events.model.test.js` ou `events.route.test.js`.

### Tester un modèle (sans base)

```js
const mongoose = require("mongoose");
const Event = require("../models/events");

it("refuse un type d'event inconnu", async () => {
  const event = new Event({ organiser: new mongoose.Types.ObjectId(), type: "piscine" });
  await expect(event.validate()).rejects.toThrow();
});
```

### Tester une route qui utilise la base

```js
const request = require("supertest");
const { assertTestDatabase, clearDatabase, closeDatabase } = require("./setup/db");

assertTestDatabase(); // toujours AVANT de require app.js
const app = require("../app");

beforeEach(clearDatabase);
afterAll(closeDatabase);

it("POST /publications crée une publication", async () => {
  const res = await request(app).post("/publications").send({ kind: "post" /* ... */ });
  expect(res.statusCode).toBe(200);
  expect(res.body.result).toBe(true);
});
```

### Que tester pour une route ?

- Le cas qui marche (200 + bonne réponse)
- Les champs manquants ou invalides (400)
- Sans token / mauvais token (401) si la route est protégée
- Sans les droits (403) si la route dépend du rôle
- Que la base contient bien ce qu'on attend après l'appel
