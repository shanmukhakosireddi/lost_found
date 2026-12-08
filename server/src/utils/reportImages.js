const MAX_IMAGES = 4;

// A report's photos, in order. Reports created before multi-photo support stored a single `image`;
// they are still read as a one-photo list.
function imagesOf(report) {
  if (report.images?.length) return report.images.map((i) => ({ url: i.url, publicId: i.publicId }));
  if (report.image?.url) return [{ url: report.image.url, publicId: report.image.publicId }];
  return [];
}

// What the API returns. `imageUrl` is the first photo (the one used for matching).
function imageFields(report) {
  const urls = imagesOf(report).map((i) => i.url);
  return { imageUrl: urls[0] || null, imageUrls: urls };
}

module.exports = { MAX_IMAGES, imagesOf, imageFields };
