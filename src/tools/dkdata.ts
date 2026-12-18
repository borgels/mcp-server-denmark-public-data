import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import {
  READ_TOOL_ANNOTATIONS,
  UNTRUSTED_CONTENT_NOTE,
  UNTRUSTED_RESULT_NOTE,
  WRITE_TOOL_ANNOTATIONS,
} from '../dkdata/annotations.js';
import { assertAuditLogWritable, auditTarget, newRequestId, writeAuditEvent } from '../dkdata/audit.js';
import { readOnlyClient, type SourceId, type UpstreamClient } from '../dkdata/client.js';
import type { ActAs } from '../act-as.js';
import { formatUnknownError, type SecretRedactor } from '../errors.js';
import type { FunctionId } from '../functions.js';
import { batchChangedNothing, batchSummary, type BatchOutcome } from '../batch.js';
import { checkInputPolicy, checkToolPolicy, isToolDisabled, redactInScope, runInCallScope, validatePolicyConfig } from '../dkdata/policy.js';
import { companyInputShape, companyOutputShape, getCompany } from '../dkdata/cvr/company.js';
import {
  addressInputShape,
  addressOutputShape,
  findAddresses,
  getProperty,
  propertyInputShape,
  propertyOutputShape,
  SERVICES,
} from '../dkdata/property/property.js';
import { searchNationalTenders, nationalTendersInputShape, nationalTendersOutputShape } from '../dkdata/udbud/tenders.js';
import { getTender, searchTenders, tenderInputShape, tenderOutputShape, tendersInputShape, tendersOutputShape } from '../dkdata/ted/tenders.js';
import {
  adjustByIndex,
  findTables,
  getTable,
  indexAdjustInputShape,
  indexAdjustOutputShape,
  statisticsFindInputShape,
  statisticsFindOutputShape,
  statisticsGetInputShape,
  statisticsGetOutputShape,
} from '../dkdata/dst/statistics.js';
import {
  weatherForecast,
  weatherForecastInputShape,
  weatherForecastOutputShape,
  weatherHistory,
  weatherHistoryInputShape,
  weatherHistoryOutputShape,
} from '../dkdata/dmi/weather.js';
import { co2Emissions, co2InputShape, co2OutputShape, electricityPrices, electricityPricesInputShape, electricityPricesOutputShape } from '../dkdata/energy/energy.js';

type ToolAnnotations = typeof READ_TOOL_ANNOTATIONS | typeof WRITE_TOOL_ANNOTATIONS;

/**
 * One upstream request a tool may make: always a read, the source it goes to, the HTTP method and the path relative
 * to the source's fixed base URL. Published in the gateway tool catalog so a host can see what each tool touches;
 * keep it in step with the handler.
 */
export interface UpstreamOperation {
  access: 'read' | 'write';
  source: SourceId;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
}

/** A client that carries the redactor of its instance (DkdataClient does). */
export interface RedactingClient extends UpstreamClient {
  readonly redactor: SecretRedactor;
}

/**
 * One definition per tool, shared by the MCP server and the gateway entry
 * point: same input schema, same handler, same policy and audit path.
 */
export interface ToolDefinition<S extends z.ZodRawShape = z.ZodRawShape> {
  /** MCP tool name (`dkdata_*`). The gateway exposes it without the prefix. */
  name: string;
  title: string;
  description: string;
  inputShape: S;
  /** Strict object built from inputShape: unknown arguments are rejected. */
  inputSchema: z.ZodObject;
  /** The fixed form of the tool's answer (MCP outputSchema). Every tool here has one, with the source in `source`. */
  outputShape?: z.ZodRawShape;
  /** Strict object built from outputShape. */
  outputSchema?: z.ZodObject;
  annotations: ToolAnnotations;
  /** Whether the result carries upstream content (vs. server metadata). */
  returnsUpstreamContent: boolean;
  /** Short human-readable summary used by the gateway result text. */
  summary: string;
  /** Every upstream request the handler may make. */
  upstream: readonly UpstreamOperation[];
  /** True when the tool can read more than its name says. Published as `broad` in the gateway catalog. Default false. */
  broad?: boolean;
  /** A batch tool (src/batch.ts). None here. */
  batch?: { maxItems: number; itemLogFields: readonly string[] };
  /** The business functions the tool carries out (src/functions.ts). Every tool here is a read: `[]`. */
  functions: readonly FunctionId[];
  handler: (client: UpstreamClient, input: z.infer<z.ZodObject<S>>) => Promise<unknown>;
}

function defineTool<S extends z.ZodRawShape>(definition: Omit<ToolDefinition<S>, 'inputSchema' | 'outputSchema'>): ToolDefinition {
  const description = definition.returnsUpstreamContent
    ? `${definition.description} ${UNTRUSTED_CONTENT_NOTE}`
    : definition.description;
  return {
    ...definition,
    description,
    inputSchema: z.strictObject(definition.inputShape),
    ...(definition.outputShape ? { outputSchema: z.strictObject(definition.outputShape) } : {}),
  } as unknown as ToolDefinition;
}

const read = (source: SourceId, method: 'GET' | 'POST', path: string): UpstreamOperation => ({ access: 'read', source, method, path });
const CVR = read('datafordeler', 'POST', '/CVR/v2');
const DAR = read('datafordeler', 'POST', `/${SERVICES.DAR}`);

export const DKDATA_TOOLS: ToolDefinition[] = [
  defineTool({
    name: 'dkdata_company',
    title: 'Company in CVR',
    description:
      'Everything the Danish business register (CVR) says about one company, by CVR number or P-number: name, status with ' +
      'clear warnings (bankruptcy, compulsory dissolution, liquidation, closed), company form, start date, registered and ' +
      'postal address, industry codes, the latest employee figure, advertising protection and its production units. Use it ' +
      'to check a customer or supplier before invoicing or signing. No people (owners or management).',
    inputShape: companyInputShape,
    outputShape: companyOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: true,
    summary: 'Company in CVR.',
    upstream: [CVR],
    functions: [],
    handler: async (client, input) => getCompany(client, input),
  }),
  defineTool({
    name: 'dkdata_address',
    title: 'Find an official address',
    description:
      'Find the official Danish address from the start of how it is written ("Eksempelvej 12, 8000 Aarhus C"): official ' +
      'spelling, postal code, town and municipality, and the address id that dkdata_property takes. Use it to check an ' +
      'address on an invoice or a delivery.',
    inputShape: addressInputShape,
    outputShape: addressOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: true,
    summary: 'Addresses found.',
    upstream: [DAR],
    functions: [],
    handler: async (client, input) => findAddresses(client, input),
  }),
  defineTool({
    name: 'dkdata_property',
    title: 'Buildings and property at an address',
    description:
      'Everything public about the property at one Danish address: each building\'s use, year built and rebuilt, areas ' +
      '(total, residential, commercial), floors, roof and wall materials and heating (BBR); the cadastral number, district ' +
      'and area of the parcel; and the latest public property valuation (property and land value). For quotes, site ' +
      'visits and energy work.',
    inputShape: propertyInputShape,
    outputShape: propertyOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: true,
    summary: 'Property at the address.',
    upstream: [
      DAR,
      read('datafordeler', 'POST', `/${SERVICES.BBR}`),
      read('datafordeler', 'POST', `/${SERVICES.MAT}`),
      read('datafordeler', 'POST', `/${SERVICES.VUR}`),
    ],
    functions: [],
    handler: async (client, input) => getProperty(client, input),
  }),
  defineTool({
    name: 'dkdata_tenders',
    title: 'Public tenders',
    description:
      'Find public tenders in the EU\'s tender journal (TED): open tenders you can still bid on, or contract awards with ' +
      'winners and values. Filter by words, CPV codes, buyer country (default Denmark), region and dates. Newest first. ' +
      'Includes all deadlines, buyer contact channels, CPV codes, procedure, documents and submission links, and a Danish PDF link when supplied. ' +
      'For national notices below EU thresholds use dkdata_national_tenders.',
    inputShape: tendersInputShape,
    outputShape: tendersOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: true,
    summary: 'Tenders found.',
    upstream: [read('ted', 'POST', '/v3/notices/search')],
    functions: [],
    handler: async (client, input) => searchTenders(client, input),
  }),
  defineTool({
    name: 'dkdata_tender',
    title: 'One public tender',
    description:
      'One TED notice: buyer contact channels, all deadlines, documents and submission links, CPV codes, procedure, ' +
      'place of performance, Danish PDF link, description, lot identifiers and independent lot titles. Deadlines and links are notice-level lists without lot associations. ' +
      'Award notices include independent lists of winners, identifiers, values and dates; they are not paired.',
    inputShape: tenderInputShape,
    outputShape: tenderOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: true,
    summary: 'Tender notice.',
    upstream: [read('ted', 'POST', '/v3/notices/search')],
    functions: [],
    handler: async (client, input) => getTender(client, input),
  }),
  defineTool({
    name: 'dkdata_national_tenders',
    title: 'National public tenders',
    description: 'Search public national notices on udbud.dk, including notices below EU thresholds and procurement plans. ' +
      'Returns compact summaries with buyer, CPV label, dates, value and notice link. Newest first. ' +
      'These summaries do not expose buyer contact channels, documents or submission links; follow the notice link. For EU notices use dkdata_tenders.',
    inputShape: nationalTendersInputShape,
    outputShape: nationalTendersOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: true,
    summary: 'National notices found.',
    upstream: [read('udbud', 'POST', '/soegning/public/soegeresultat')],
    functions: [],
    handler: async (client, input) => searchNationalTenders(client, input),
  }),
  defineTool({
    name: 'dkdata_index_adjust',
    title: 'Adjust an amount by an index',
    description:
      'Adjust an amount (rent, a contract price, a price list) by Statistics Denmark\'s net price index, consumer price index ' +
      'or construction cost index from one period to another: the adjusted amount, both index values and the change in ' +
      'percent. Says so when a period is not published yet.',
    inputShape: indexAdjustInputShape,
    outputShape: indexAdjustOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: false,
    summary: 'Amount adjusted.',
    upstream: [read('dst', 'GET', '/v1/tableinfo/{table}'), read('dst', 'POST', '/v1/data')],
    functions: [],
    handler: async (client, input) => adjustByIndex(client, input),
  }),
  defineTool({
    name: 'dkdata_statistics_find',
    title: 'Find a statistics table',
    description:
      'Find tables in Statistics Denmark\'s Statbank by words in their titles (wages, prices, companies, bankruptcies, ' +
      'population by municipality): id, title, period covered and variables. Read one with dkdata_statistics_get.',
    inputShape: statisticsFindInputShape,
    outputShape: statisticsFindOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: true,
    summary: 'Tables found.',
    upstream: [read('dst', 'GET', '/v1/tables')],
    functions: [],
    handler: async (client, input) => findTables(client, input),
  }),
  defineTool({
    name: 'dkdata_statistics_get',
    title: 'Read a statistics table',
    description:
      'Read figures from one Statbank table, choosing values per variable (up to 2,000 figures at a time). A variable left ' +
      'out gets its first value, usually the total.',
    inputShape: statisticsGetInputShape,
    outputShape: statisticsGetOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: true,
    summary: 'Table figures.',
    upstream: [read('dst', 'GET', '/v1/tableinfo/{table}'), read('dst', 'POST', '/v1/data')],
    broad: true,
    functions: [],
    handler: async (client, input) => getTable(client, input),
  }),
  defineTool({
    name: 'dkdata_weather_history',
    title: 'Weather day by day',
    description:
      'The weather each day in a Danish municipality over a period of up to a year, from DMI: lowest, highest and mean ' +
      'temperature, precipitation, strongest wind and gusts, and snow, with a count of frost days, rain days and windy days. ' +
      'For documenting weather delays (vejrlig) on a building site.',
    inputShape: weatherHistoryInputShape,
    outputShape: weatherHistoryOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: false,
    summary: 'Weather by day.',
    upstream: [read('dmi', 'GET', '/v2/climateData/collections/municipalityValue/items')],
    functions: [],
    handler: async (client, input) => weatherHistory(client, input),
  }),
  defineTool({
    name: 'dkdata_weather_forecast',
    title: 'Weather forecast',
    description:
      'DMI\'s forecast for a place in Denmark for the next two to three days, hour by hour and per day: temperature, wind, ' +
      'gusts and precipitation. For planning crane work, concrete casting or roofing.',
    inputShape: weatherForecastInputShape,
    outputShape: weatherForecastOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: false,
    summary: 'Forecast.',
    upstream: [read('dmi', 'GET', '/v1/forecastedr/collections/harmonie_dini_sf/position')],
    functions: [],
    handler: async (client, input) => weatherForecast(client, input),
  }),
  defineTool({
    name: 'dkdata_electricity_prices',
    title: 'Electricity spot prices',
    description:
      'Day-ahead spot prices for electricity in DK1 or DK2 for up to 31 days, with the cheapest and most expensive period and ' +
      'the average. Spot price only, without tariffs, taxes and VAT.',
    inputShape: electricityPricesInputShape,
    outputShape: electricityPricesOutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: false,
    summary: 'Electricity prices.',
    upstream: [read('energy', 'GET', '/dataset/DayAheadPrices'), read('energy', 'GET', '/dataset/Elspotprices')],
    functions: [],
    handler: async (client, input) => electricityPrices(client, input),
  }),
  defineTool({
    name: 'dkdata_co2_emissions',
    title: 'CO2 emission of electricity',
    description:
      'Grams of CO2 per kWh of the electricity consumed in DK1 or DK2, per hour and per day for up to 31 days, with the ' +
      'average. For climate and ESG reporting.',
    inputShape: co2InputShape,
    outputShape: co2OutputShape,
    annotations: READ_TOOL_ANNOTATIONS,
    returnsUpstreamContent: false,
    summary: 'CO2 emissions.',
    upstream: [read('energy', 'GET', '/dataset/CO2Emis')],
    functions: [],
    handler: async (client, input) => co2Emissions(client, input),
  }),
];

/** The answer of a batch tool, as its handler returns it (src/batch.ts). */
export function asBatchOutcome(tool: ToolDefinition, data: unknown): BatchOutcome | undefined {
  if (!tool.batch || typeof data !== 'object' || data === null) return undefined;
  const outcome = data as Partial<BatchOutcome>;
  return Array.isArray(outcome.items) && typeof outcome.total === 'number' ? (outcome as BatchOutcome) : undefined;
}

export function findTool(name: string): ToolDefinition | undefined {
  return DKDATA_TOOLS.find(tool => tool.name === name);
}

/** Validate the tool policy environment. Cheap; runs for every server instance. */
export function validateToolConfig(): void {
  validatePolicyConfig(DKDATA_TOOLS.map(tool => tool.name));
}

/**
 * Startup checks for entry points (transports, gateway): tool policy plus a
 * writable audit log. The audit check is not repeated per HTTP request, so
 * read tools keep working if the log becomes unwritable later; write tools
 * then fail closed when their start record cannot be written.
 */
export function validateStartupConfig(): void {
  validateToolConfig();
  assertAuditLogWritable();
}

/** Tools enabled on this instance (DKDATA_DISABLED_TOOLS removes them entirely). */
export function enabledTools(): ToolDefinition[] {
  return DKDATA_TOOLS.filter(tool => !isToolDisabled(tool.name));
}

export function registerTools(server: McpServer, client: RedactingClient): void {
  validateToolConfig();
  for (const tool of enabledTools()) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
        annotations: tool.annotations,
      },
      async (input: Record<string, unknown>) => {
        try {
          // In a scope with this server's redactor, like a gateway call: audit records and context are redacted.
          return mcpToolResult(tool, await runInCallScope({ redactor: client.redactor }, () => executeTool(tool, client, input)));
        } catch (error) {
          // Central redaction with this instance's secrets: no error text reaches the client unredacted.
          return {
            isError: true,
            content: [{ type: 'text' as const, text: formatUnknownError(error, client.redactor) }],
          };
        }
      },
    );
  }
}

/** Optional call context supplied by an embedding host. */
export interface CallContext {
  /** Caller identity, recorded in audit events. */
  caller?: string;
  /** Request id to reuse in audit events, for correlation with the host's own log. */
  requestId?: string;
  /**
   * Gateway only: the person to act as, as the host verified them (src/act-as.ts). Never written to audit events.
   * Without it the call runs as the key's own user.
   */
  actAs?: ActAs;
}

function contextString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  // Redacted before it is cut short: a cut key would no longer match the redactor.
  const trimmed = redactInScope(value).trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

/** Normalise a host-supplied context; malformed values are ignored. */
export function normaliseCallContext(context: unknown): { requestId: string; caller?: string } {
  const value = (context && typeof context === 'object' ? context : {}) as Record<string, unknown>;
  return {
    requestId: contextString(value.requestId, 200) ?? newRequestId(),
    caller: contextString(value.caller, 320),
  };
}

/**
 * Run one validated tool call through the instance policy and the audit
 * log. Used by both the MCP server and the gateway entry point.
 */
export async function executeTool(
  tool: ToolDefinition,
  client: RedactingClient,
  input: Record<string, unknown>,
  context?: CallContext,
): Promise<unknown> {
  const { requestId, caller } = normaliseCallContext(context);
  // A batch is audited as one call with its number of rows; the outcome per row goes in the finish record as counts.
  const rows = tool.batch && Array.isArray(input.items) ? input.items.length : undefined;
  const target = rows === undefined ? auditTarget(input) : { ...auditTarget(input), items: rows };
  const { redactor } = client;

  const policy = checkToolPolicy(tool.name, tool.annotations.readOnlyHint);
  const inputPolicy = policy.allowed ? checkInputPolicy(tool.name, input) : policy;
  if (!inputPolicy.allowed) {
    await writeAuditEvent(
      { requestId, tool: tool.name, caller, action: 'policy_denied', target, reason: inputPolicy.reason },
      { redactor },
    );
    throw new Error(inputPolicy.reason);
  }

  // Write tools fail closed: no write runs without its start record.
  await writeAuditEvent(
    { requestId, tool: tool.name, caller, action: 'start', target, reason: policy.reason },
    { required: !tool.annotations.readOnlyHint, redactor },
  );
  const startedAt = performance.now();

  try {
    const handlerClient = readOnlyClient(client);
    const result = await tool.handler(handlerClient, input as never);
    const batch = asBatchOutcome(tool, result);
    await writeAuditEvent({
      requestId,
      tool: tool.name,
      caller,
      action: 'finish',
      target: batch ? { ...target, ok: batch.ok, failed: batch.failed, unknown: batch.unknown } : target,
      status: batch && batchChangedNothing(batch) ? 'error' : 'ok',
      durationMs: Math.round(performance.now() - startedAt),
    }, { redactor });
    return result;
  } catch (error) {
    await writeAuditEvent({
      requestId,
      tool: tool.name,
      caller,
      action: 'error',
      target,
      status: 'error',
      durationMs: Math.round(performance.now() - startedAt),
      error,
    }, { redactor });
    throw error;
  }
}

const MAX_REJECTED_FIELDS = 20;
const MAX_REJECTED_FIELD_LENGTH = 64;

/** Audit a call rejected before execution (unknown tool or invalid input); field names only. */
export async function auditRejectedCall(
  toolName: string,
  input: unknown,
  reason: string,
  context?: unknown,
): Promise<void> {
  const { requestId, caller } = normaliseCallContext(context);
  const fields =
    input && typeof input === 'object' && !Array.isArray(input)
      ? Object.keys(input)
          .sort()
          .slice(0, MAX_REJECTED_FIELDS)
          .map(key => redactInScope(key).slice(0, MAX_REJECTED_FIELD_LENGTH))
      : [];
  await writeAuditEvent({
    requestId,
    tool: redactInScope(toolName).slice(0, 100),
    caller,
    action: 'rejected',
    target: { fields },
    reason: redactInScope(reason).slice(0, 200),
  });
}

/** Compact JSON (no pretty-printing): indentation only costs tokens. */
export function compactJson(data: unknown): string {
  return JSON.stringify(data ?? null);
}

/** In front of an answer that did not fit the tool's fixed form: the call went through, the data is below as text. */
export const OUTPUT_NOT_IN_FORM_NOTE =
  "The call succeeded, but the answer did not match the tool's declared output form, so it is given as text only below. Do not repeat the call.";

/**
 * The MCP result of a successful call. A tool with a fixed form returns its data as structuredContent too, after
 * checking it against the form; the JSON text stays first for clients that read only text. An answer that does not fit
 * is never refused: it goes on as text only, behind a note that the call succeeded, marked as an error for the protocol
 * only, because a client that has the form refuses a successful answer without structuredContent (and so does the
 * SDK's own server).
 */
export function mcpToolResult(tool: ToolDefinition, data: unknown) {
  const content: Array<{ type: 'text'; text: string }> = [{ type: 'text', text: compactJson(data) }];
  // A batch says first what happened to its rows (src/batch.ts). It is an error only when every row certainly failed.
  const batch = asBatchOutcome(tool, data);
  if (batch) {
    content.unshift({ type: 'text', text: batchSummary(batch) });
    if (batchChangedNothing(batch)) {
      if (tool.returnsUpstreamContent) content.push({ type: 'text', text: UNTRUSTED_RESULT_NOTE });
      return { isError: true, content };
    }
  }
  if (tool.returnsUpstreamContent) {
    content.push({ type: 'text', text: UNTRUSTED_RESULT_NOTE });
  }
  if (!tool.outputSchema) return { content };
  if (!tool.outputSchema.safeParse(data).success) {
    return { isError: true, content: [{ type: 'text' as const, text: OUTPUT_NOT_IN_FORM_NOTE }, ...content] };
  }
  return { content, structuredContent: data as Record<string, unknown> };
}
