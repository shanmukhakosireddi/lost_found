import { useState } from 'react';

// One large photo plus a row of thumbnails to switch between them. With a single photo it is just the photo.
// `mainClassName` sets the size and fit of the large photo, so each page can place it as it needs.
export default function PhotoGallery({ urls, alt, mainClassName = 'max-h-96 w-full rounded-lg border border-neutral-200 object-contain', className = '' }) {
  const [selected, setSelected] = useState(0);
  if (!urls?.length) return null;
  const index = Math.min(selected, urls.length - 1);
  return (
    <div className={className}>
      <img src={urls[index]} alt={urls.length > 1 ? `${alt} (photo ${index + 1} of ${urls.length})` : alt} className={mainClassName} />
      {urls.length > 1 && (
        <ul className="mt-2 flex gap-2">
          {urls.map((url, i) => (
            <li key={url}>
              <button
                type="button"
                onClick={() => setSelected(i)}
                aria-label={`Show photo ${i + 1}`}
                aria-pressed={i === index}
                className={`block overflow-hidden rounded border ${i === index ? 'border-neutral-900' : 'border-neutral-200'}`}
              >
                <img src={url} alt="" className="h-12 w-12 object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
