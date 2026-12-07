// Lancé UNE fois par Jest après tous les tests : arrête la base en mémoire (ses données disparaissent).
module.exports = async () => {
  await globalThis.__MONGOD__?.stop();
};
