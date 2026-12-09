// Lancé UNE fois par Jest avant tous les tests.
// Démarre une base MongoDB temporaire en mémoire et fait pointer CONNECTION_STRING dessus :
// models/connection.js se connecte donc à cette base, jamais à la vraie base Atlas.
const { MongoMemoryServer } = require('mongodb-memory-server');

module.exports = async () => {
  const mongod = await MongoMemoryServer.create();
  globalThis.__MONGOD__ = mongod; // récupéré dans globalTeardown pour l'arrêter
  // dotenv ne remplace pas une variable déjà définie : le .env est ignoré pour cette valeur
  process.env.CONNECTION_STRING = mongod.getUri('myevent-test');
};
