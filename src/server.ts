import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DkdataClient, type DkdataClientOptions } from './dkdata/client.js';
import { registerTools } from './tools/dkdata.js';
import { PACKAGE_VERSION } from './version.js';

export interface CreateServerOptions {
  client?: DkdataClient;
  clientOptions?: DkdataClientOptions;
}

let defaultClient: DkdataClient | undefined;

/**
 * Process-wide client built from the environment. Sharing it means the
 * outbound concurrency limit applies across all sessions, also when a server
 * instance is created per HTTP request.
 */
export function getDefaultClient(): DkdataClient {
  defaultClient ??= new DkdataClient();
  return defaultClient;
}

export function createServer(options: CreateServerOptions = {}): McpServer {
  const server = new McpServer({
    name: 'denmark-public-data',
    version: PACKAGE_VERSION,
  });

  const client =
    options.client ?? (options.clientOptions ? new DkdataClient(options.clientOptions) : getDefaultClient());
  registerTools(server, client);

  return server;
}
