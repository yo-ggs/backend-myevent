// Logo myEvent (cornet + confettis sur le carré prune), même dessin que l'app (components/ui/logoShapes.ts)
const LOGO_SVG = `<svg class="logo" width="72" height="72" viewBox="0 0 48 48" role="img" aria-label="myEvent" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="prune" x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
      <stop stop-color="#2A1338" /><stop offset="0.58" stop-color="#5A1F4E" /><stop offset="1" stop-color="#8E3B57" />
    </linearGradient>
  </defs>
  <rect x="1" y="1" width="46" height="46" rx="14" fill="url(#prune)" />
  <g fill="none" stroke-width="2.2" stroke-linecap="round">
    <path d="M31 27.5L35 30.5" stroke="#FFAA78" />
    <path d="M25 9C27 10.67 27.17 12.5 25.5 14.5C23.83 16.5 24 18.33 26 20" stroke="#9659D2" />
    <path d="M33 14.5L38 12" stroke="#FFAA78" />
    <path d="M33 21.5H39" stroke="#9659D2" />
  </g>
  <circle cx="32.8" cy="9.8" r="1.8" fill="#FF3D8B" />
  <circle cx="20" cy="12" r="1.5" fill="#FFAA78" />
  <circle cx="39" cy="31" r="1.5" fill="#FF3D8B" />
  <path fill="#FF3D8B" fill-rule="evenodd" d="M18.21 18.77C17.91 18.47 17.53 18.26 17.11 18.14C16.69 18.02 16.25 18.01 15.83 18.1C15.41 18.19 15.01 18.38 14.69 18.65C14.36 18.93 14.11 19.28 13.96 19.67L7.11 37.72C6.97 38.09 6.93 38.49 6.98 38.89C7.03 39.28 7.19 39.65 7.42 39.98C7.66 40.31 7.97 40.57 8.34 40.76C8.71 40.94 9.12 41.04 9.53 41.04C9.83 41.04 10.14 40.99 10.42 40.89L29.26 34.33C29.67 34.18 30.03 33.95 30.32 33.63C30.6 33.32 30.8 32.94 30.9 32.54C30.99 32.13 30.98 31.71 30.86 31.31C30.73 30.91 30.51 30.55 30.2 30.25L18.21 18.77ZM14.69 39.4L8.9 33L9.95 30.25L17.5 38.42L14.69 39.4ZM21.22 37.13L11.37 26.5L12.5 23.52L24.5 35.98L21.22 37.13Z" />
</svg>`;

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
      .logo { display: block; margin: 0 auto 16px; }
      h1 { margin: 0 0 12px; font-size: 24px; }
      p { margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      ${LOGO_SVG}
      <h1>${title}</h1>
      <p>${message}</p>
    </div>
  </body>
</html>`;
}

module.exports = htmlPage;
