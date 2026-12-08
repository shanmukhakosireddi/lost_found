// Real end-to-end check of image storage against YOUR Cloudinary account (uses server/.env).
// Uploads a tiny JPEG that carries fake GPS/camera EXIF through our storage module, confirms the
// stored copy has none of it (and that a control upload without the strip flag does), confirms a
// non-image is refused, then deletes everything it created.
// Usage: npm run check:cloudinary
const config = require('../src/config');
const { createImageStorage } = require('../src/services/imageStorage');
const { v2: cloudinary } = require('cloudinary');

// 64x48 red JPEG with EXIF: camera make "TestPhoneCo" and a GPS position.
const SAMPLE_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/4QCgRXhpZgAATU0AKgAAAAgAAgEPAAIAAAAMAAAAJoglAAQAAAABAAAAMgAAAABUZXN0UGhvbmVDbwAABAABAAIAAAACTgAAAAACAAUAAAADAAAAaAADAAIAAAACRQAAAAAEAAUAAAADAAAAgAAAAAAAAAARAAAAAQAAABcAAAABAAAABgAAAAEAAABOAAAAAQAAAB0AAAABAAAADAAAAAH/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDkKKKK8U/TAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/9k=',
  'base64',
);
const FOLDER = 'lost-found/_check';

const has = (buf, needle) => buf.toString('latin1').includes(needle);
const download = async (url) => Buffer.from(await (await fetch(url)).arrayBuffer());
const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  process.exitCode = 1;
};

async function main() {
  const storage = createImageStorage(config.cloudinary);
  if (!storage.configured) throw new Error('Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in server/.env');
  if (!has(SAMPLE_JPEG, 'Exif')) throw new Error('Sample image is missing its EXIF block');

  const created = [];
  try {
    const stored = await storage.upload(SAMPLE_JPEG, { folder: FOLDER });
    created.push(stored.publicId);
    const storedBytes = await download(stored.url);
    console.log(`stored copy : ${storedBytes.length} bytes, EXIF marker: ${has(storedBytes, 'Exif')}, camera tag: ${has(storedBytes, 'TestPhoneCo')}`);
    if (!stored.url.startsWith('https://')) fail('stored URL is not https');
    if (has(storedBytes, 'Exif') || has(storedBytes, 'TestPhoneCo')) fail('metadata was NOT stripped from the stored image');

    // Control: without the strip flag the metadata should survive, which proves the check above means something.
    const control = await new Promise((resolve, reject) =>
      cloudinary.uploader
        .upload_stream({ folder: FOLDER, resource_type: 'image' }, (e, r) => (e ? reject(e) : resolve(r)))
        .end(SAMPLE_JPEG),
    );
    created.push(control.public_id);
    const controlBytes = await download(control.secure_url);
    console.log(`control copy: ${controlBytes.length} bytes, EXIF marker: ${has(controlBytes, 'Exif')}, camera tag: ${has(controlBytes, 'TestPhoneCo')}`);
    if (!has(controlBytes, 'Exif')) console.log('note: control upload also lost its EXIF, so this run cannot prove our flag is what removed it');

    try {
      await storage.upload(Buffer.from('plain text, not an image'), { folder: FOLDER });
      fail('a text file was accepted');
    } catch {
      console.log('non-image   : refused, as expected');
    }
  } finally {
    for (const id of created) await cloudinary.uploader.destroy(id, { resource_type: 'image', invalidate: true });
    console.log(`cleaned up ${created.length} test image(s)`);
  }
  if (!process.exitCode) console.log('OK: Cloudinary upload, metadata stripping and delete all work.');
}

main().catch((err) => {
  console.error('FAIL:', err.error?.message || err.message || err);
  if ((err.http_code ?? err.error?.http_code) === 403) {
    console.error(
      'Hint: Cloudinary refused the upload. The API key is probably restricted (for example read-only). ' +
        'In the Cloudinary console, create an API key with permission to upload and delete, and put it in server/.env.',
    );
  }
  process.exitCode = 1;
});