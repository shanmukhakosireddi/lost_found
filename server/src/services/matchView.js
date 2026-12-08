// Turns the AI service's scores into what the report's owner may see about ANOTHER user's report.
// Deliberately absent: coordinates, landmark, privateDetails, the other user's identity, vectors.

const { imageFields } = require('../utils/reportImages');

const LOCATION_TEXT = {
  same_zone: 'Reported in the same spot',
  same_area: 'Reported in the same area',
  adjacent_area: 'Reported in a nearby area',
  other_area: 'Reported in a different part of the venue',
  very_close: 'Reported very close to where yours was',
  close: 'Reported close to where yours was',
  nearby: 'Reported not far from where yours was',
  far: 'Reported far from where yours was',
};

function similarityText(noun, value) {
  if (value >= 0.7) return `The ${noun} look very similar`;
  if (value >= 0.4) return `The ${noun} look somewhat similar`;
  return `The ${noun} do not look alike`;
}

function reasonsFor(match) {
  const by = Object.fromEntries(match.signals.map((s) => [s.name, s]));
  const reasons = [];
  if (by.image.available) reasons.push(similarityText('photos', by.image.value));
  else reasons.push('No photo comparison: one of the reports has no photo');
  if (by.location.available) reasons.push(LOCATION_TEXT[by.location.detail] || 'Location compared');
  else reasons.push('No location comparison: one of the reports has no location');
  if (by.text.available) reasons.push(similarityText('descriptions', by.text.value));
  if (match.time_factor < 0.6) reasons.push('The timing does not fit: it was found before it was lost');
  else if (match.time_factor < 0.99) reasons.push('It was found a while after it was lost');
  return reasons;
}

function candidateView(report, venue) {
  const area = venue && report.location?.areaId ? venue.areas.id(report.location.areaId) : null;
  const zone = area && report.location?.zoneId ? area.zones.id(report.location.zoneId) : null;
  return {
    id: report._id.toString(),
    kind: report.kind,
    category: report.category,
    description: report.description || '',
    ...imageFields(report),
    occurredAt: report.occurredAt.toISOString(),
    areaName: area ? area.name : null,
    zoneName: zone ? zone.name : null,
  };
}

function matchView(match, report, venue) {
  return {
    report: candidateView(report, venue),
    score: Math.round(match.score * 100),
    label: match.label,
    reasons: reasonsFor(match),
    signals: match.signals.map((s) => ({
      name: s.name,
      available: s.available,
      value: s.value === null || s.value === undefined ? null : Math.round(s.value * 100),
      weight: s.weight,
    })),
  };
}

module.exports = { matchView, candidateView, reasonsFor };
