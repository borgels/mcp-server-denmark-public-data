// The client: fixed hosts, retries and their budget, timeouts, redirects, error bodies never read, and the cap on
// answers. Every request is a read, so throttling and gateway errors are retried for GET and POST alike.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATAFORDELER_KEY_MISSING, DkdataClient } from '../src/dkdata/client.js';
import { DkdataHttpError } from '../src/errors.js';
import { makeClient, respond, TEST_KEY } from './helpers.js';

const noSleep = async () => undefined;

describe('the client', () => {
  it('reads no key from the environment when the host passes an empty one', async () => {
    process.env.DKDATA_DATAFORDELER_API_KEY = TEST_KEY;
    const client = new DkdataClient({ credentialEnv: {}, fetchImpl: vi.fn() as never });
    delete process.env.DKDATA_DATAFORDELER_API_KEY;
    await expect(client.graphql('CVR/v2', 'query { x }', {})).rejects.toThrow(DATAFORDELER_KEY_MISSING);
    expect(JSON.stringify(client)).not.toContain(TEST_KEY);
  });

  it('retries throttling and gateway errors within the budget, for searches too', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(respond({ status: 429, body: {}, headers: { 'retry-after': '1' } }))
      .mockResolvedValueOnce(respond({ status: 503, body: {} }))
      .mockResolvedValueOnce(respond({ body: { notices: [] } }));
    const client = makeClient(fetchImpl, { maxAttempts: 3, sleep: noSleep, retryBaseDelayMs: 1 });
    await expect(client.search('ted', '/v3/notices/search', { query: 'x' })).resolves.toEqual({ notices: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('gives up when a Retry-After does not fit the budget, and says so with our own words', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respond({ status: 429, body: { message: 'slow down' }, headers: { 'retry-after': '120' } }));
    const client = makeClient(fetchImpl, { maxAttempts: 3, sleep: noSleep, retryBudgetMs: 1_000 });
    const error = (await client.get('energy', '/dataset/CO2Emis').catch(e => e)) as DkdataHttpError;
    expect(error).toBeInstanceOf(DkdataHttpError);
    expect(error.message).toBe('Energi Data Service request failed with HTTP 429 | The source is throttling requests. Wait and retry later. | retry-after=120s');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('never follows a redirect and never quotes its target', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 301, headers: { location: 'https://elsewhere.test/x' } }));
    const error = (await makeClient(fetchImpl).get('dmi', '/v2/x').catch(e => e)) as Error;
    expect(error.message).toBe('DMI responded with a redirect (HTTP 301); redirects are not followed.');
    expect(fetchImpl.mock.calls[0]?.[1]?.redirect).toBe('manual');
  });

  it('names only a known system error code of a network error, never its message', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError(`fetch failed ${TEST_KEY}`, { cause: { code: 'ECONNREFUSED' } }));
    const error = (await makeClient(fetchImpl).graphql('CVR/v2', 'query { x }', {}).catch(e => e)) as Error;
    expect(error.message).toBe('Network error calling Datafordeler (POST) (ECONNREFUSED).');
    expect(error.cause).toBeUndefined();
  });

  it('caps answers and refuses an answer that is not JSON', async () => {
    const big = vi.fn().mockResolvedValue(new Response('x'.repeat(5_000)));
    await expect(makeClient(big, { maxResponseBytes: 1_000 }).get('dst', '/v1/tables')).rejects.toThrow(/exceeds the 1000 byte limit/);
    const html = vi.fn().mockResolvedValue(new Response('<html>'));
    await expect(makeClient(html).get('dst', '/v1/tables')).rejects.toThrow('The Statistics Denmark answer was not JSON.');
  });

  it('refuses a Datafordeler service that is not a register and version', async () => {
    await expect(makeClient(vi.fn()).graphql('../x', 'query { x }', {})).rejects.toThrow('Unknown Datafordeler service.');
  });

  it('refuses invalid limits without quoting them', () => {
    expect(() => new DkdataClient({ credentialEnv: {}, timeoutMs: 0 })).toThrow('timeoutMs must be an integer between 1 and 2147483647.');
    process.env.DKDATA_MAX_CONCURRENCY = 'many';
    expect(() => new DkdataClient({ credentialEnv: {} })).toThrow(/DKDATA_MAX_CONCURRENCY/);
    delete process.env.DKDATA_MAX_CONCURRENCY;
  });
});

describe('against a local source (real sockets)', () => {
  let server: Server | undefined;

  afterEach(async () => {
    await new Promise<void>(resolve => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
    server = createServer(handler);
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  it('sends the key in the query string and the User-Agent, and times out a stalled source', async () => {
    const seen: string[] = [];
    const base = await listen((req, res) => {
      seen.push(`${req.method} ${req.url} ${req.headers['user-agent']}`);
      if (req.url?.startsWith('/stall')) return;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: { CVR_Navn: { nodes: [] } } }));
    });
    const client = new DkdataClient({
      datafordelerApiKey: TEST_KEY,
      credentialEnv: {},
      baseUrls: { datafordeler: base, dmi: `${base}/stall` },
      timeoutMs: 200,
      maxAttempts: 1,
    });
    await expect(client.graphql('CVR/v2', 'query { CVR_Navn(first: 1) { nodes { vaerdi } } }', {})).resolves.toEqual({ CVR_Navn: { nodes: [] } });
    expect(seen[0]).toBe(`POST /CVR/v2?apiKey=${TEST_KEY} mcp-server-denmark-public-data/0.1.1`);
    await expect(client.get('dmi', '/x')).rejects.toThrow('DMI request timed out after 200 ms (GET).');
  });
});
