const multer = require('multer');
const { HttpError } = require('../utils/httpError');
const { MAX_IMAGES } = require('../utils/reportImages');

// Vercel Functions reject request bodies over 4.5 MB, so the limits sit just under that. The app shrinks photos
// to about 1600 px before upload, so real photos are far smaller.
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 4.4 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: MAX_IMAGES, fields: 20, fieldSize: 10 * 1024 },
}).array('images', MAX_IMAGES);

// Parses multipart/form-data: up to 4 optional files in the "images" field plus text fields.
// Other content types pass straight through (JSON bodies are handled by express.json).
// Afterwards `req.files` is always an array.
function uploadImages(req, res, next) {
  upload(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, 'Each photo must be 4 MB or smaller'));
        return next(new HttpError(400, `Invalid upload: send at most ${MAX_IMAGES} files in the "images" field`));
      }
      return next(err);
    }
    req.files = req.files || [];
    const total = req.files.reduce((sum, f) => sum + f.size, 0);
    if (total > MAX_TOTAL_BYTES) return next(new HttpError(413, 'The photos together must be 4 MB or smaller'));
    return next();
  });
}

module.exports = { uploadImages, MAX_IMAGE_BYTES, MAX_TOTAL_BYTES };
