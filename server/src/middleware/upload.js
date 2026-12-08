const multer = require('multer');
const { HttpError } = require('../utils/httpError');

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 20, fieldSize: 10 * 1024 },
}).single('image');

// Parses multipart/form-data: one optional file in the "image" field plus text fields.
// Other content types pass straight through (JSON bodies are handled by express.json).
function singleImage(req, res, next) {
  upload(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, 'Image must be 5 MB or smaller'));
      return next(new HttpError(400, 'Invalid upload: send at most one file in the "image" field'));
    }
    return next(err);
  });
}

module.exports = { singleImage, MAX_IMAGE_BYTES };