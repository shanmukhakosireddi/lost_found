const { HttpError } = require('../utils/httpError');

// Talks to the Python AI service. Every call carries the shared secret; errors are translated to
// generic messages, so nothing from the AI service (or its upstream providers) reaches a user.
function createAiClient({ baseUrl, token, fetchImpl = fetch, embedTimeoutMs = 90000, matchTimeoutMs = 60000, verifyTimeoutMs = 90000 }) {
  const configured = Boolean(baseUrl && token);

  async function post(path, body, timeoutMs) {
    if (!configured) throw new HttpError(503, 'The matching service is not configured');
    let res;
    try {
      res = await fetchImpl(new URL(path, baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Internal-Token': token },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      console.error(`AI service ${path} unreachable:`, err.name);
      throw new HttpError(503, 'The matching service is unavailable. Please try again shortly.');
    }
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      console.error(`AI service ${path} returned ${res.status}:`, detail?.detail);
      // 503/504 from the AI service mean "provider busy/slow": worth retrying later.
      const retryable = res.status === 503 || res.status === 504;
      throw new HttpError(retryable ? 503 : 502, retryable ? 'The matching service is busy. Please try again shortly.' : 'The matching service failed');
    }
    return res.json();
  }

  return {
    configured,
    async embed({ imageUrl, text }) {
      const out = await post('/embed', { image_url: imageUrl, text }, embedTimeoutMs);
      return { imageEmbedding: out.image_embedding || undefined, textEmbedding: out.text_embedding || undefined };
    },
    match: (payload) => post('/match', payload, matchTimeoutMs),
    // Ownership verification. The private details travel only in `evaluate` requests, never back out.
    async startVerification({ category, privateDetails }) {
      return (await post('/verify/start', { category, private_details: privateDetails || '' }, verifyTimeoutMs)).questions;
    },
    evaluate: (payload) => post('/verify/evaluate', payload, verifyTimeoutMs),
  };
}

module.exports = { createAiClient };
