const { createAiClient } = require('../src/services/aiClient');
const { HttpError } = require('../src/utils/httpError');

const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const fail = (status, body = { detail: 'secret upstream detail cf-token-123' }) => ({ ok: false, status, json: async () => body });

function client(impl, opts = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return impl(url, init);
  };
  return { calls, ai: createAiClient({ baseUrl: 'http://ai.test:8000', token: 'shared-secret', fetchImpl, ...opts }) };
}

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

describe('ai client', () => {
  it('sends the shared secret and a JSON body to the right URL, and maps the embed response', async () => {
    const { ai, calls } = client(() => ok({ image_embedding: [1, 2], text_embedding: null, dimensions: 2 }));
    const out = await ai.embed({ imageUrl: 'https://res.cloudinary.com/c/a.jpg', text: 'keys' });
    expect(out).toEqual({ imageEmbedding: [1, 2], textEmbedding: undefined });
    expect(calls[0].url).toBe('http://ai.test:8000/embed');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers['X-Internal-Token']).toBe('shared-secret');
    expect(JSON.parse(calls[0].init.body)).toEqual({ image_url: 'https://res.cloudinary.com/c/a.jpg', text: 'keys' });
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
  });

  it('posts match payloads and returns the response untouched', async () => {
    const { ai, calls } = client(() => ok({ matches: [], calibration: {} }));
    expect(await ai.match({ query: {}, candidates: [] })).toEqual({ matches: [], calibration: {} });
    expect(calls[0].url).toBe('http://ai.test:8000/match');
  });

  it('starts a verification and returns just the questions', async () => {
    const { ai, calls } = client(() => ok({ questions: ['Q1?', 'Q2?'] }));
    expect(await ai.startVerification({ category: 'phone', privateDetails: 'a, b' })).toEqual(['Q1?', 'Q2?']);
    expect(calls[0].url).toBe('http://ai.test:8000/verify/start');
    expect(calls[0].init.headers['X-Internal-Token']).toBe('shared-secret');
    expect(JSON.parse(calls[0].init.body)).toEqual({ category: 'phone', private_details: 'a, b' });
  });

  it('starts a verification without private details when there are none', async () => {
    const { ai, calls } = client(() => ok({ questions: ['Q1?'] }));
    await ai.startVerification({ category: 'phone' });
    expect(JSON.parse(calls[0].init.body)).toEqual({ category: 'phone', private_details: '' });
  });

  it('sends an evaluation and returns the response untouched', async () => {
    const reply = { outcome: 'verified', facts: [], next_questions: [] };
    const { ai, calls } = client(() => ok(reply));
    const payload = { category: 'phone', private_details: 'x, y', rounds: [], rounds_left: 3 };
    expect(await ai.evaluate(payload)).toEqual(reply);
    expect(calls[0].url).toBe('http://ai.test:8000/verify/evaluate');
    expect(JSON.parse(calls[0].init.body)).toEqual(payload);
  });

  it('never logs the private details it sends', async () => {
    const { ai } = client(() => fail(500, { detail: 'boom' }));
    await ai.evaluate({ private_details: 'SECRETWORD-1234' }).catch(() => {});
    expect(JSON.stringify(console.error.mock.calls)).not.toMatch(/SECRETWORD/);
  });

  it('is unconfigured without a URL or token, and refuses to call out', async () => {
    const fetchImpl = jest.fn();
    for (const cfg of [{ baseUrl: '', token: 't' }, { baseUrl: 'http://x', token: '' }, { baseUrl: 'http://x', token: undefined }]) {
      const ai = createAiClient({ ...cfg, fetchImpl });
      expect(ai.configured).toBe(false);
      await expect(ai.match({})).rejects.toMatchObject({ status: 503 });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    [503, 503],
    [504, 503],
    [500, 502],
    [401, 502], // our own secret is wrong: a configuration problem, not the user's
    [422, 502],
    [413, 502],
  ])('maps an AI service %i to our %i with a generic message', async (upstream, ours) => {
    const { ai } = client(() => fail(upstream));
    const err = await ai.match({}).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(ours);
    expect(err.message).toMatch(/matching service/);
    expect(err.message).not.toMatch(/secret|cf-token/);
  });

  it('turns network failures and timeouts into a retryable 503', async () => {
    for (const error of [Object.assign(new Error('connect ECONNREFUSED'), { name: 'TypeError' }), Object.assign(new Error('timed out'), { name: 'TimeoutError' })]) {
      const { ai } = client(() => {
        throw error;
      });
      await expect(ai.embed({ text: 'x' })).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/unavailable/) });
    }
  });

  it('actually times out a hung request', async () => {
    const { ai } = client((url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))), { matchTimeoutMs: 20 });
    await expect(ai.match({})).rejects.toMatchObject({ status: 503 });
  });

  it('does not log secrets', async () => {
    const { ai } = client(() => fail(500, { detail: 'boom' }));
    await ai.match({}).catch(() => {});
    expect(JSON.stringify(console.error.mock.calls)).not.toMatch(/shared-secret/);
  });
});
