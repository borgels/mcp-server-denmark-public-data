// The embedding surface (./gateway): the tool list and catalog, the key's guarantees through every channel (results,
// errors, audit records, construction errors), tenants side by side, the host's policy, and the MCP server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FRAGMENT_LENGTH } from '../src/errors.js';
import { createDkdataGateway, dkdataGatewayTools, dkdataServerInfo, dkdataToolCatalog, type GatewayToolResult } from '../src/gateway.js';
import { KEY_REFUSED } from '../src/key-admission.js';
import { connect, gateway, gql, respond, rootField, seen, TEST_KEY } from './helpers.js';

const KEY = `tenant"a\\kEy-${'Q7'.repeat(10)}-ZZtop-0123456789`;
const FRAGMENT = KEY.slice(0, 12);
const originalEnv = { ...process.env };

beforeEach(() => {
  for (const name of Object.keys(process.env)) if (name.startsWith('DKDATA_')) delete process.env[name];
});

afterEach(() => {
  process.env = { ...originalEnv };
});

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach(entry => strings(entry, out));
  else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      out.push(key);
      strings(entry, out);
    }
  }
  return out;
}

/** The pieces of the key found anywhere in `value`, raw or serialised. */
function leaks(value: unknown, key = KEY): string[] {
  const all = [...strings(value), JSON.stringify(value) ?? ''];
  const found = new Set<string>();
  for (let i = 0; i + FRAGMENT_LENGTH <= key.length; i += 1) {
    const piece = key.slice(i, i + FRAGMENT_LENGTH);
    if (all.some(text => text.includes(piece))) found.add(piece);
  }
  return [...found];
}

function holdsKey(value: unknown, key = KEY): boolean {
  const escaped = JSON.stringify(key).slice(1, -1);
  return [...strings(value), JSON.stringify(value) ?? ''].some(text => text.includes(key) || text.includes(escaped));
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const TABLE_INFO = (text: string) => ({
  id: 'X',
  text,
  variables: [{ id: 'Tid', text: 'tid', time: true, values: [{ id: '2026M01', text: '2026M01' }] }],
});

/** The upstream: each statistics table id answers through one channel; Datafordeler echoes the key it was sent. */
const upstream: typeof fetch = async (input, init) => {
  const request = seen(input, init);
  if (request.host === 'graphql.datafordeler.dk') {
    const echoed = request.query.get('apiKey') ?? '';
    if (rootField(request) === 'CVR_Virksomhed') {
      return json({ errors: [{ message: `bad ${echoed}`, extensions: { code: FRAGMENT } }] });
    }
    return json({ message: `refused ${echoed}` }, 401);
  }
  if (request.path === '/v1/data') {
    return json({ dataset: { dimension: { Tid: { category: { index: { '2026M01': 0 } } }, id: ['Tid'], size: [1] }, value: [1] } });
  }
  switch (request.path) {
    case '/v1/tableinfo/ECHO':
      return json(TABLE_INFO(`${KEY} ${FRAGMENT}`));
    case '/v1/tableinfo/ERROR':
      return json({ message: `Rejected ${KEY}`, code: FRAGMENT }, 400);
    case '/v1/tableinfo/UNAUTH':
      return json({ code: FRAGMENT }, 401, { 'x-request-id': '0f8fad5b-d9cb-469f-a165-abcdefabcdef' });
    case '/v1/tableinfo/BIGERROR':
      return new Response(`${' '.repeat(70_000)}${KEY}`, { status: 500 });
    case '/v1/tableinfo/BIG':
      return new Response(`"${' '.repeat(2_000)}${KEY}"`, { status: 200 });
    case '/v1/tableinfo/REDIRECT':
      return new Response(null, { status: 302, headers: { location: `https://elsewhere.test/${FRAGMENT}?k=${KEY}` } });
    case '/v1/tableinfo/NETWORK':
      throw new TypeError(`fetch failed for ${KEY}`, { cause: Object.assign(new Error(`connect ${FRAGMENT}`), { code: FRAGMENT }) });
    case '/v1/tableinfo/NOTJSON':
      return new Response(`<html>${KEY}</html>`, { status: 200 });
    default:
      return json({ message: `no stub ${KEY}` }, 404);
  }
};

describe('the tool list', () => {
  it('has the thirteen read tools, each with a fixed form and its requests', () => {
    expect(dkdataGatewayTools.map(t => t.name)).toEqual([
      'company',
      'address',
      'property',
      'tenders',
      'tender',
      'national_tenders',
      'index_adjust',
      'statistics_find',
      'statistics_get',
      'weather_history',
      'weather_forecast',
      'electricity_prices',
      'co2_emissions',
    ]);
    for (const tool of dkdataToolCatalog) {
      expect(tool.riskLevel, tool.name).toBe('read');
      expect(tool.enabledByDefault).toBe(true);
      expect(tool.functions).toEqual([]);
      expect(tool.outputSchema?.type, tool.name).toBe('object');
      expect(JSON.stringify(tool.outputSchema)).not.toMatch(/"format"|\$schema/);
      expect(tool.upstream.length, tool.name).toBeGreaterThan(0);
      expect(tool.upstream.every(op => op.access === 'read')).toBe(true);
    }
    expect(dkdataToolCatalog.filter(t => t.broad).map(t => t.name)).toEqual(['statistics_get']);
    expect(dkdataServerInfo).toEqual({ functionsVersion: expect.any(Number), vendorApi: null });
  });

  it('is the same over MCP, with the forms as outputSchema', async () => {
    const { mcpClient } = await connect();
    const { tools } = await mcpClient.listTools();
    expect(tools.map(t => t.name)).toEqual(dkdataGatewayTools.map(t => `dkdata_${t.name}`));
    expect(tools.every(t => t.outputSchema?.type === 'object' && t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it('answers over MCP with structured content in the form', async () => {
    const { mcpClient } = await connect({ 'GET /v1/tables': { body: [{ id: 'PRIS01', text: 'Forbrugerprisindeks' }] } });
    const result = await mcpClient.callTool({ name: 'dkdata_statistics_find', arguments: { text: 'forbrugerpris' } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ tables: [{ id: 'PRIS01' }] });
  });
});

describe('the key never leaves an instance', () => {
  it('holds for every channel: results, errors and audit records', async () => {
    const records: unknown[] = [];
    const gw = createDkdataGateway({
      datafordelerApiKey: KEY,
      fetchImpl: upstream,
      maxAttempts: 1,
      maxResponseBytes: 1_000,
      policy: { audit: record => void records.push(record) },
    });
    const results: GatewayToolResult[] = [];
    for (const table of ['ECHO', 'ERROR', 'UNAUTH', 'BIGERROR', 'BIG', 'REDIRECT', 'NETWORK', 'NOTJSON', 'MISSING']) {
      results.push(await gw.callTool('statistics_get', { table }, { caller: `caller ${KEY}`, requestId: FRAGMENT }));
    }
    results.push(await gw.callTool('company', { cvr: '12345674' }), await gw.callTool('address', { address: KEY }));
    results.push(await gw.callTool(`company ${KEY}`, {}), await gw.callTool('company', { cvr: '12345674', [KEY]: FRAGMENT }));

    expect(results[0]?.isError).toBeUndefined();
    expect((results[0]?.structuredContent as { title: string }).title).toBe(`‹redacted› ${FRAGMENT}`);
    expect(results[2]?.failure).toEqual({ httpStatus: 401, requestId: '0f8fad5b-d9cb-469f-a165-abcdefabcdef' });
    expect(results[9]?.content[0]?.text).toBe('Datafordeler refused the query.');
    expect(records.length).toBeGreaterThan(10);
    expect(holdsKey(results)).toBe(false);
    expect(leaks(results.filter(result => result.isError))).toEqual([]);
    expect(leaks(records)).toEqual([]);
  });

  it('holds for errors about the environment', async () => {
    const answers: unknown[] = [];
    for (const name of ['DKDATA_DISABLED_TOOLS', 'DKDATA_TIMEOUT_MS', 'DKDATA_MAX_CONCURRENCY', 'DKDATA_MAX_RESPONSE_BYTES']) {
      process.env[name] = KEY;
      try {
        const gw = createDkdataGateway({ datafordelerApiKey: KEY, fetchImpl: upstream });
        answers.push(await gw.callTool('statistics_find', { text: 'x y' }));
      } catch (error) {
        answers.push((error as Error).message);
      }
      delete process.env[name];
    }
    expect(answers.filter(answer => typeof answer === 'string' || (answer as GatewayToolResult).isError)).toHaveLength(4);
    expect(leaks(answers)).toEqual([]);
  });

  it('sends the key to Datafordeler only, in the query string, and never to another source', async () => {
    const { gw, fetchImpl } = gateway({
      'GET /v1/tables': { body: [] },
      'graphql CVR_Virksomhed': gql('CVR_Virksomhed', []),
    });
    await gw.callTool('statistics_find', { text: 'x' });
    await gw.callTool('company', { cvr: '12345674' });
    const calls = fetchImpl.mock.calls.map(([url, init]) => ({ url: String(url), init }));
    expect(calls.filter(c => c.url.includes(TEST_KEY)).map(c => new URL(c.url).host)).toEqual(['graphql.datafordeler.dk']);
    expect(calls.every(c => !JSON.stringify(c.init?.headers ?? {}).includes(TEST_KEY))).toBe(true);
  });
});

describe('creating a gateway', () => {
  it('works without a key, and then only the Datafordeler tools are unavailable', async () => {
    const gw = createDkdataGateway({ fetchImpl: upstream, policy: {} });
    expect(gw.tools.map(tool => tool.name)).toEqual(dkdataToolCatalog.map(tool => tool.name));
    expect((await gw.callTool('property', { address: 'Eksempelvej 1' })).content[0]?.text).toMatch(/^Datafordeler key not configured/);
    expect((await gw.callTool('statistics_get', { table: 'ECHO' })).isError).toBeUndefined();
  });

  it('refuses a key that is too short, not ASCII, or shares text with the server, without quoting it', () => {
    for (const bad of ['tiny', 'nøgle-der-er-lang-nok-1234', 'xxDatafordeler key not configuredxx', 'Kilde: Danmarks Statistik 1234']) {
      let message = '';
      try {
        createDkdataGateway({ datafordelerApiKey: bad, policy: {} });
      } catch (error) {
        message = (error as Error).message;
        expect((error as Error).stack).not.toContain('at ');
      }
      expect(message, bad).not.toBe('');
      expect(leaks(message, bad), bad).toEqual([]);
      expect(message.replaceAll('…', '')).not.toContain(bad);
    }
    expect(() => createDkdataGateway({ datafordelerApiKey: '' })).toThrow(/non-empty string/);
    expect(() => createDkdataGateway({ datafordelerApiKey: 42 as never })).toThrow(/non-empty string/);
    expect(KEY_REFUSED).toMatch(/refused/);
  });

  it('refuses a base URL that is not a loopback address', () => {
    expect(() => createDkdataGateway({ baseUrls: { dst: 'https://example.test' } })).toThrow(/loopback/);
    expect(() => createDkdataGateway({ baseUrls: { dst: 'http://127.0.0.1:9/' } })).not.toThrow();
  });
});

describe('tenants side by side', () => {
  it('each instance sends and redacts its own key only', async () => {
    const KEY_B = `other-tenant-${'R8'.repeat(10)}-key`;
    const sentKeys: string[] = [];
    const echo: typeof fetch = async (input, init) => {
      const request = seen(input, init);
      const key = request.query.get('apiKey') ?? '';
      sentKeys.push(key);
      return respond(gql('DAR_Husnummer', [{ id_lokalId: 'a', adgangsadressebetegnelse: `Vej 1, 8000 ${key}`, status: '3' }]));
    };
    const a = createDkdataGateway({ datafordelerApiKey: KEY, fetchImpl: echo, policy: {} });
    const b = createDkdataGateway({ datafordelerApiKey: KEY_B, fetchImpl: echo, policy: {} });
    const [ra, rb] = await Promise.all([a.callTool('address', { address: 'Vej 1' }), b.callTool('address', { address: 'Vej 1' })]);
    expect(new Set(sentKeys)).toEqual(new Set([KEY, KEY_B]));
    expect(holdsKey(ra)).toBe(false);
    expect(holdsKey(rb, KEY_B)).toBe(false);
    expect(JSON.stringify(ra.structuredContent)).toContain('‹redacted›');
  });
});

describe('the host’s policy', () => {
  it('turns tools off and receives the audit records, with ids in clear and free text hashed', async () => {
    const records: Array<Record<string, unknown>> = [];
    const { gw } = gateway(
      { 'POST /v3/notices/search': { body: { notices: [], totalNoticeCount: 0 } } },
      { policy: { disabledTools: ['dkdata_company'], audit: record => void records.push(record) } },
    );
    expect(gw.tools.map(t => t.name)).not.toContain('company');
    const refused = await gw.callTool('company', { cvr: '12345674' });
    expect(refused.isError).toBe(true);
    await gw.callTool('tenders', { text: 'rengøring', country: 'DK' }, { caller: 'person-1' });
    const finish = records.find(r => r.action === 'finish');
    expect(finish).toMatchObject({ tool: 'dkdata_tenders', caller: 'person-1', status: 'ok', target: { country: 'DK' } });
    expect((finish?.target as Record<string, unknown>).textSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(records)).not.toContain('rengøring');
    expect(() => createDkdataGateway({ policy: { disabledTools: ['no_such_tool'] } })).toThrow(/not a known tool/);
  });

  it('puts the data in the text block after the summary', async () => {
    const { gw } = gateway({ 'GET /v1/tables': { body: [{ id: 'PRIS01', text: 'Forbrugerprisindeks' }] } });
    const result = await gw.callTool('statistics_find', { text: 'forbrugerpris' });
    const [summary, data, ...rest] = result.content[0]!.text.split('\n\n');
    expect(summary).toMatch(/^Tables found\. Names, titles and descriptions in the answer come from public registers/);
    expect(rest).toEqual([]);
    expect(data).toBe(JSON.stringify(result.structuredContent));
  });
});
