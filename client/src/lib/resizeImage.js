export const MAX_DIMENSION = 1600;
export const JPEG_QUALITY = 0.85;

// Shrinks a photo to at most 1600px and re-encodes it as JPEG in the browser. Phone photos are often
// 5-12 MB (the server accepts 5 MB), and drawing onto a canvas drops EXIF data such as GPS position.
// The server enforces its own limits; this only keeps uploads small and private by default.
export async function prepareImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image file.');

  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This image could not be read. Try a JPEG or PNG photo.');
  }

  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // transparent PNGs would otherwise turn black in JPEG
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  if (!blob) throw new Error('This image could not be processed. Try a different photo.');
  return new File([blob], 'photo.jpg', { type: 'image/jpeg' });
}