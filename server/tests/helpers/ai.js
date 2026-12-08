const { HttpError } = require('../../src/utils/httpError');

// Small deterministic vector derived from a string (so equal inputs give equal vectors).
function vecFor(seed, dims = 8) {
  let h = 17;
  for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return Array.from({ length: dims }, (_, i) => ((h + i * 13) % 100) / 100);
}

const signals = (over = {}) => [
  { name: 'image', available: true, value: 0.9, weight: 0.4, ...over.image },
  { name: 'location', available: true, value: 0.75, weight: 0.35, detail: 'same_area', ...over.location },
  { name: 'text', available: true, value: 0.5, weight: 0.25, ...over.text },
];

// A stand-in for the Python AI service that records what the app sent it.
function createFakeAi() {
  const ai = {
    configured: true,
    embedCalls: [],
    matchCalls: [],
    failEmbed: false,
    failMatch: null, // set to an HttpError to simulate the service being down
    matchResult: null, // optional (payload) => response
    async embed({ imageUrl, text }) {
      ai.embedCalls.push({ imageUrl, text });
      if (ai.failEmbed) throw new HttpError(503, 'down');
      return {
        imageEmbedding: imageUrl ? vecFor(imageUrl) : undefined,
        textEmbedding: text ? vecFor(text) : undefined,
      };
    },
    async match(payload) {
      ai.matchCalls.push(payload);
      if (ai.failMatch) throw ai.failMatch;
      if (ai.matchResult) return ai.matchResult(payload);
      return {
        matches: payload.candidates.map((c, i) => ({
          id: c.id,
          score: 0.9 - i * 0.1,
          label: i === 0 ? 'strong' : 'possible',
          time_factor: 1,
          coverage: 1,
          signals: signals(),
        })),
        calibration: { image: 'default', text: 'default' },
      };
    },
  };
  return ai;
}

module.exports = { createFakeAi, vecFor, signals };
