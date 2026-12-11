// Petite page affichée dans le navigateur après un clic sur un lien reçu par e-mail
function htmlPage(title, message) {
  return `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <!-- indispensable pour un affichage correct sur téléphone -->
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title} · MyEvent</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        font-family: -apple-system, system-ui, sans-serif;
        background: linear-gradient(160deg, #2a1338, #5a1f4e, #8e3b57); /* dégradé prune de l'app */
        color: #fff;
      }
      .card {
        max-width: 360px;
        margin: 24px;
        padding: 32px 24px;
        border-radius: 24px;
        background: rgba(255, 255, 255, 0.12);
        text-align: center;
      }
      .logo { color: #ff3d8b; font-weight: 700; margin-bottom: 16px; }
      h1 { margin: 0 0 12px; font-size: 24px; }
      p { margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="logo">MyEvent</div>
      <h1>${title}</h1>
      <p>${message}</p>
    </div>
  </body>
</html>`;
}

module.exports = htmlPage;
