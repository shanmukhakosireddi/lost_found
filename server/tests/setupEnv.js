process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123456';
process.env.JWT_EXPIRES_IN = '1h';
process.env.BCRYPT_ROUNDS = '4';
process.env.AUTH_RATE_LIMIT_MAX = '1000';// Tests must never reach the real Cloudinary account, even if server/.env holds real keys.
process.env.CLOUDINARY_CLOUD_NAME = '';
process.env.CLOUDINARY_API_KEY = '';
process.env.CLOUDINARY_API_SECRET = '';
process.env.REPORT_RATE_LIMIT_MAX = '1000';
process.env.MATCH_RATE_LIMIT_MAX = '1000';
process.env.CLAIM_RATE_LIMIT_MAX = '1000';
process.env.FLAG_RATE_LIMIT_MAX = '1000';
process.env.CHAT_RATE_LIMIT_MAX = '1000';
// Tests use a fake AI service client and must never call a real one.
process.env.INTERNAL_TOKEN = '';
