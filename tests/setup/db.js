// Outils pour les tests qui lisent ou écrivent dans la base (en mémoire).
const mongoose = require('mongoose');

// Sécurité : refuse de tourner si la connexion ne pointe pas sur la base en mémoire
function assertTestDatabase() {
  const uri = process.env.CONNECTION_STRING || '';
  if (!uri.startsWith('mongodb://127.0.0.1')) {
    throw new Error('Les tests doivent utiliser la base en mémoire, pas la vraie base !');
  }
  // app.js ne se connecte plus à MongoDB (c'est bin/www qui le fait au démarrage du serveur) :
  // les tests ouvrent donc eux-mêmes la connexion, une fois la vérification faite.
  require('../../models/connection');
}

// Vide toutes les collections : à appeler dans un beforeEach pour que chaque test parte de zéro
async function clearDatabase() {
  const collections = Object.values(mongoose.connection.collections);
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
}

// Ferme la connexion : à appeler dans un afterAll, sinon Jest reste bloqué
async function closeDatabase() {
  await mongoose.connection.close();
}

// Crée directement en base un utilisateur connecté et renvoie son token (JWT) et le header à envoyer.
// Permet de tester les routes protégées sans dépendre des routes d'inscription / connexion.
// label sert seulement à donner un email différent à chaque utilisateur.
// Compte validé par défaut : requireAuth refuse les comptes dont l'e-mail n'est pas validé.
async function createLoggedUser(label = 'token-test', { isVerified = true } = {}) {
  const User = require('../../models/users');
  const createToken = require('../../modules/token');
  const user = await User.create({
    firstname: 'Test',
    lastname: 'User',
    email: `${label}@test.fr`,
    isVerified,
  });
  const token = createToken(user);
  return { user, token, auth: { Authorization: `Bearer ${token}` } };
}

module.exports = { assertTestDatabase, clearDatabase, closeDatabase, createLoggedUser };
