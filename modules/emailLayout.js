// Mise en forme des e-mails de MyEvent : « myEvent », un titre, un message et un bouton rose.
// Règles des e-mails : pas de <style> ni de SVG (Gmail les supprime), mise en page en tableau,
// et les styles sont écrits sur chaque balise.
function emailLayout(title, message, buttonLabel, link) {
  return `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body style="margin: 0; padding: 0; background: #2a1338">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #2a1338; padding: 32px 16px">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 480px; background: #ffffff; border-radius: 16px; padding: 32px 24px; font-family: -apple-system, Helvetica, Arial, sans-serif; color: #2a1338">
            <tr>
              <td style="font-size: 22px; font-weight: bold; color: #FF3D8B">myEvent</td>
            </tr>
            <tr>
              <td style="padding-top: 24px; font-size: 20px; font-weight: bold">${title}</td>
            </tr>
            <tr>
              <td style="padding-top: 12px; font-size: 16px; line-height: 24px">${message}</td>
            </tr>
            <tr>
              <td style="padding-top: 24px">
                <a href="${link}" style="display: inline-block; background: #FF3D8B; color: #ffffff; text-decoration: none; font-weight: bold; font-size: 16px; padding: 14px 28px; border-radius: 999px">${buttonLabel}</a>
              </td>
            </tr>
            <tr>
              <td style="padding-top: 24px; font-size: 13px; line-height: 20px; color: #6b5a75">
                Le bouton ne marche pas ? Copie ce lien dans ton navigateur :<br />
                <a href="${link}" style="color: #FF3D8B; word-break: break-all">${link}</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

module.exports = emailLayout;
