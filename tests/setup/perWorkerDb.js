// Lancé avant chaque fichier de test.
// Jest exécute les fichiers en parallèle (un "worker" par processus) : on donne à chaque worker
// sa propre base (myevent-test-1, myevent-test-2…) pour que le clearDatabase() d'un fichier
// n'efface pas les données d'un autre fichier en plein test.
const workerId = process.env.JEST_WORKER_ID || '1';
// [^?]* : on ne change que le nom de la base, on garde les options (?replicaSet=…)
process.env.CONNECTION_STRING = process.env.CONNECTION_STRING.replace(
  /\/myevent-test[^?]*/,
  `/myevent-test-${workerId}`,
);
