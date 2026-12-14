// Lancé UNE fois par Jest avant tous les tests.
// Démarre une base MongoDB temporaire en mémoire et fait pointer CONNECTION_STRING dessus :
// models/connection.js se connecte donc à cette base, jamais à la vraie base Atlas.
// C'est un « replica set » (un seul serveur) et pas un serveur simple : sans replica set, MongoDB
// refuse les transactions (PUT /events/:id/participation, envoi d'un message), comme Atlas les accepte.
const { MongoMemoryReplSet } = require('mongodb-memory-server');

module.exports = async () => {
  const mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  globalThis.__MONGOD__ = mongod; // récupéré dans globalTeardown pour l'arrêter
  // dotenv ne remplace pas une variable déjà définie : le .env est ignoré pour cette valeur
  process.env.CONNECTION_STRING = mongod.getUri('myevent-test');
};
