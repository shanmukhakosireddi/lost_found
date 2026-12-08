export const STATUS_LABELS = { active: 'Active', claimed: 'Claimed', recovered: 'Recovered', closed: 'Withdrawn' };
export const KIND_LABELS = { lost: 'Lost', found: 'Found' };

export function categoryLabel(categories, id) {
  return categories?.find((c) => c.id === id)?.label ?? id;
}

// "Library, Reading Hall" / "Library" / "Near the main gate" / "Location not given"
export function locationText(location) {
  const parts = [location.areaName, location.zoneName].filter(Boolean).join(', ');
  if (parts && location.landmark) return `${parts} (${location.landmark})`;
  return parts || location.landmark || 'Location not given';
}

export function formatWhen(iso) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}