const { HttpError } = require('../utils/httpError');

function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
      const details = result.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      }));
      return next(new HttpError(400, 'Validation failed', details));
    }
    req.body = result.data;
    return next();
  };
}

module.exports = { validateBody };