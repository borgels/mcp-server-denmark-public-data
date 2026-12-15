import { vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { DkdataClient, type DkdataClientOptions } from '../src/dkdata/client.js';
import { createDkdataGateway, type DkdataGatewayOptions } from '../src/gateway.js';
import { createServer } from '../src/server.js';

/** A Datafordeler key for tests: printable ASCII, long enough, and sharing nothing with the server's texts. */
export const TEST_KEY = 'tttt-gggg-wwww-vvvv-1';

export type Stub = { status?: number; body?: unknown; raw?: string; headers?: Record<string, string> };

/** What a stub sees of a request: method, host, path (no query), query and the parsed JSON body. */
export interface SeenRequest {
  method: string;
  host: string;
  path: string;
  query: URLSearchParams;
  body: Record<string, unknown> | undefined;
}

export function seen(input: string | URL | Request, init?: RequestInit): SeenRequest {
  const url = new URL(String(input));
  let body: Record<string, unknown> | undefined;
  if (typeof init?.body === 'string') body = JSON.parse(init.body) as Record<string, unknown>;
  return { method: init?.method ?? 'GET', host: url.host, path: url.pathname, query: url.searchParams, body };
}

export function respond(stub: Stub): Response {
  if (stub.raw !== undefined) {
    return new Response(stub.raw, { status: stub.status ?? 200, headers: { 'content-type': 'text/plain', ...stub.headers } });
  }
  return new Response(JSON.stringify(stub.body ?? null), {
    status: stub.status ?? 200,
    headers: { 'content-type': 'application/json', ...stub.headers },
  });
}

/** The root field a GraphQL query asks for ("CVR_Virksomhed"). */
export function rootField(request: SeenRequest): string {
  const query = String(request.body?.query ?? '');
  return /\{\s*([A-Za-z_]+)\s*\(/.exec(query)?.[1] ?? '';
}

export type Routes = Record<string, Stub | ((request: SeenRequest) => Stub)>;

/**
 * A fetch stub. Routes are keyed by "METHOD /path" for the REST sources, and by "graphql ROOT" for Datafordeler
 * (the root field of the query). A route can be a stub or a function of the request. Unknown routes answer 404.
 */
export function stubFetch(routes: Routes) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = seen(input, init);
    const key = request.host === 'graphql.datafordeler.dk' ? `graphql ${rootField(request)}` : `${request.method} ${request.path}`;
    const route = routes[key];
    if (!route) return respond({ status: 404, body: { message: `no stub for ${key}` } });
    return respond(typeof route === 'function' ? route(request) : route);
  });
}

/** Nodes of a GraphQL connection, as Datafordeler answers. */
export function gql(root: string, nodes: unknown[]): Stub {
  return { body: { data: { [root]: { nodes } } } };
}

export function makeClient(fetchImpl: unknown, options: DkdataClientOptions = {}) {
  return new DkdataClient({
    datafordelerApiKey: TEST_KEY,
    fetchImpl: fetchImpl as typeof fetch,
    maxAttempts: 1,
    credentialEnv: {},
    ...options,
  });
}

export async function connect(routes: Routes = {}) {
  const fetchImpl = stubFetch(routes);
  const server = createServer({ client: makeClient(fetchImpl) });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcpClient = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);
  return { mcpClient, fetchImpl };
}

export function gateway(routes: Routes = {}, options: DkdataGatewayOptions = {}) {
  const fetchImpl = stubFetch(routes);
  const gw = createDkdataGateway({
    datafordelerApiKey: TEST_KEY,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    maxAttempts: 1,
    policy: {},
    ...options,
  });
  return { gw, fetchImpl };
}

export function texts(result: unknown): string[] {
  return (((result as { content?: unknown }).content ?? []) as Array<{ text: string }>).map(c => c.text);
}
