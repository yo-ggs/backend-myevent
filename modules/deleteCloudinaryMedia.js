const cloudinary = require('../config/cloudinary');

// Une erreur Cloudinary ne doit pas annuler une modification déjà enregistrée.
async function deleteCloudinaryMedia(items) {
  const results = await Promise.allSettled(
    items.map((media) =>
      media.resourceType === 'video'
        ? cloudinary.uploader.destroy(media.publicId, { resource_type: 'video' })
        : cloudinary.uploader.destroy(media.publicId),
    ),
  );
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error('Erreur suppression Cloudinary', result.reason?.message);
    }
  }
}

module.exports = deleteCloudinaryMedia;
