const crypto = require('crypto');
const { v2: cloudinary } = require('cloudinary');
const { HttpError } = require('../utils/httpError');

// The rest of the app only sees { upload(buffer, { folder }) -> { url, publicId }, destroy(publicId) },
// so tests can swap in a fake and never need real Cloudinary credentials.
function createImageStorage({ cloudName, apiKey, apiSecret } = {}) {
  if (!cloudName || !apiKey || !apiSecret) {
    const notConfigured = async () => {
      throw new HttpError(503, 'Image uploads are not configured on this server');
    };
    return { configured: false, upload: notConfigured, destroy: notConfigured };
  }

  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });

  return {
    configured: true,
    upload(buffer, { folder }) {
      return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder,
            // Random id: image URLs are public, so they must not be guessable.
            public_id: crypto.randomBytes(16).toString('hex'),
            resource_type: 'image',
            allowed_formats: ['jpg', 'png', 'webp'],
            overwrite: false,
            // Strip EXIF/IPTC/XMP (phone photos can carry GPS) from the stored image.
            transformation: [{ flags: 'force_strip' }],
          },
          (err, result) => (err ? reject(err) : resolve({ url: result.secure_url, publicId: result.public_id })),
        );
        stream.end(buffer);
      });
    },
    async destroy(publicId) {
      await cloudinary.uploader.destroy(publicId, { resource_type: 'image', invalidate: true });
    },
  };
}

module.exports = { createImageStorage };