// Minimal byte sequences that start like real image files (enough for type detection).
const pad = (head, total = 64) => Buffer.concat([head, Buffer.alloc(total - head.length)]);

const jpeg = () => pad(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]));
const png = () => pad(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const webp = () => pad(Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBP')]));
const text = () => Buffer.from('this is definitely not an image, just plain text');
const svg = () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

// A stand-in for Cloudinary that records what the app asked it to do.
function createFakeStorage() {
  const storage = {
    configured: true,
    uploads: [],
    destroyed: [],
    failUpload: false,
    failDestroy: false,
    async upload(buffer, { folder }) {
      if (storage.failUpload) throw new Error('cloudinary is down');
      const publicId = `${folder}/img${storage.uploads.length + 1}`;
      storage.uploads.push({ publicId, folder, size: buffer.length });
      return { url: `https://img.test/${publicId}.jpg`, publicId };
    },
    async destroy(publicId) {
      if (storage.failDestroy) throw new Error('cannot delete');
      storage.destroyed.push(publicId);
    },
  };
  return storage;
}

module.exports = { jpeg, png, webp, text, svg, createFakeStorage };