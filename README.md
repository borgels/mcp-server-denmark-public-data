# mcp-server-denmark-public-data

A [Model Context Protocol](https://modelcontextprotocol.io) server for Danish public data: companies in the business register (CVR), official addresses, buildings, parcels and property valuations, public tenders, Statistics Denmark, DMI's weather and Energinet's electricity data. It lets an MCP client (Claude or any other MCP-capable assistant) answer everyday business questions from the authorities' own sources: *Is this supplier still active? What is on this address? Which tenders for cleaning are open in our region? Adjust this rent by the net price index. How many frost days did we have on site in November?*

> This is an independent, unofficial project. It is not developed, endorsed or supported by the Danish Agency for Climate Data (Datafordeler), the Danish Business Authority, Statistics Denmark, DMI, Energinet or the Publications Office of the EU.

- Read only: there are no write tools.
- A few tools, one per everyday question, each with a fixed answer form (`outputSchema`) and the source named in every answer.
- One optional secret: the key of your own IT system at Datafordeler, for the company and property tools. Everything else needs no key.
- No people: no owners, management or participants are read from CVR.
- Two transports: stdio for local clients, stateless streamable HTTP for containers and gateways.
- Embeddable: the `./gateway` export exposes the same tools, validation, policy and audit to a host application.

No authority offers an MCP server of its own for these sources (checked December 2026).

## Tools

| Tool | Everyday question | Source |
|---|---|---|
| `dkdata_company` | Is the company with this CVR number or P-number active? Its name, form, address, industry, employees, advertising protection and production units. | CVR via Datafordeler (`CVR/v2`) |
| `dkdata_address` | What is the official spelling of this address, and which municipality is it in? | DAR via Datafordeler (`DAR/v2`) |
| `dkdata_property` | What is at this address: buildings (use, year, areas, floors, roof, walls, heating), the parcel and the latest public valuation. | DAR, BBR (`BBR/v2`), Matriklen (`MAT/v2`), Ejendomsvurdering (`VUR/v2`) via Datafordeler |
| `dkdata_tenders` | Find matching EU tenders or awards, with buyer contact, all deadlines, CPV, documents and submission links in one call. | TED Search API v3 |
| `dkdata_tender` | One TED notice with the list fields, description, lot identifiers, independent lot titles and award lists. | TED Search API v3 |
| `dkdata_national_tenders` | Search national notices (including below EU thresholds) and procurement plans by words; buyer, CPV label, dates, value and notice link. | udbud.dk public website search |
| `dkdata_index_adjust` | Adjust this amount by the net price, consumer price or construction cost index between two periods. | Statistics Denmark (PRIS04, PRIS01, BYG43) |
| `dkdata_statistics_find` | Which Statbank tables are about this? | Statistics Denmark |
| `dkdata_statistics_get` | Read figures from a Statbank table (at most 2,000 at a time). | Statistics Denmark |
| `dkdata_weather_history` | The weather each day in a municipality, with frost, rain and windy days counted (weather delays on site). | DMI climate data |
| `dkdata_weather_forecast` | The forecast for a place for the next two to three days. | DMI forecast (HARMONIE DINI) |
| `dkdata_electricity_prices` | Spot prices in DK1 or DK2, with the cheapest and most expensive period. | Energi Data Service |
| `dkdata_co2_emissions` | Grams of CO2 per kWh, per hour and per day. | Energi Data Service |

What is left out, and why:

- **Searching companies by name or industry.** Datafordeler's CVR service filters only on exact values, so a name search is not possible there; it needs the Danish Business Authority's system-to-system access, which also gives annual accounts. Not in this version.
- **People, owners and the property owner register.** Personal data; not read.

### Tender results

`dkdata_tenders` keeps rows compact by deduplicating notice-level lists. Each row includes `buyerContact` (independent email, phone and website lists), `deadlines` (`tenders`, `requestsToParticipate`, `additionalInformation` for requesting additional information/questions, BT-13, and `marketConsultationAnswers` for answers to a preliminary market consultation, BT-800), `documentsLinks`, `submissionLinks`, `cpv`, `procedureType`, `placeOfPerformance`, the TED `link` and `pdfLinkDa` when TED supplies a Danish PDF. The deadline field mappings follow [TED's field list](https://docs.ted.europa.eu/ODS/latest/reuse/field-list.html). Dates include time and offset when TED supplies matching date/time arrays. The existing `deadline` remains the next tender/participation date. TED Search returns CPV codes without labels, so no label table is bundled. No person-name or free-text contact-point fields are requested.

`dkdata_tender` adds `lots` containing only identifiers and `title: null`. TED Search supplies separate arrays without explicit lot references: equal array lengths do not establish ownership. Titles remain in the independent `lotTitles` list; deduplicated deadlines and documents/submission links remain at notice level. No values are assigned to lots by position; `lotDataNote` explains this limitation. Check the original notice for lot associations before acting. Award lists are independent and are never paired by position.

`dkdata_national_tenders` searches udbud.dk separately, with `text`, `limit` and `includeInactive`. The anonymous website search was verified on 18 December 2026; it includes below-threshold notices and procurement plans. Its summaries supply CPV labels but do not expose buyer contact, procurement documents or submission links. Follow the returned notice link for those details. These national IDs cannot be passed to the TED detail tool. The website endpoint is distinct from udbud.dk's registered system-provider API and may change with the website.

### Sources and terms

Every answer has a `source` field, so the attribution the terms ask for goes with the data.

| Source | Access | Terms |
|---|---|---|
| Datafordeler (CVR, DAR, BBR, MAT, VUR) | Key of an IT system in Datafordeler's self-service; the key answers only from the IP addresses registered for it. | Free data; attribution. |
| udbud.dk | Anonymous website search. | [Reuse permitted with source attribution](https://udbud.dk/hjaelp/hjaelpSystemudbydere); do not impair the service. |
| TED | Anonymous. | Reuse of EU documents is free with attribution (Commission Decision 2011/833/EU). |
| Statistics Denmark | Anonymous. | Free for commercial and non-commercial use with a source reference (CC BY 4.0). |
| DMI | Anonymous. | CC BY 4.0. |
| Energi Data Service | Anonymous; rate limited per IP address. | Open data with attribution. |

## Quick start

Requires Node.js 22 or later.

```bash
npx mcp-server-denmark-public-data
```

Or build from source:

```bash
git clone https://github.com/borgels/mcp-server-denmark-public-data.git
cd mcp-server-denmark-public-data
npm ci
npm run build
```

Claude Code:

```bash
claude mcp add denmark-public-data \
  --env DKDATA_DATAFORDELER_API_KEY=<key, optional> \
  -- npx -y mcp-server-denmark-public-data
```

Claude Desktop (`claude_desktop_config.json`), or any client that launches stdio servers:

```json
{
  "mcpServers": {
    "denmark-public-data": {
      "command": "npx",
      "args": ["-y", "mcp-server-denmark-public-data"],
      "env": { "DKDATA_DATAFORDELER_API_KEY": "<key, optional>" }
    }
  }
}
```

### Docker and HTTP

Images are published to `ghcr.io/borgels/mcp-server-denmark-public-data`: `latest` and the commit SHA from `main`, and `vX.Y.Z` for release tags. The container serves streamable HTTP at `/mcp` on port 3000, plus an unauthenticated `GET /healthz`.

```bash
TOKEN=$(openssl rand -hex 32); echo "$TOKEN"
docker run -d --name denmark-public-data -p 127.0.0.1:3000:3000 \
  -e DKDATA_DATAFORDELER_API_KEY=<key> \
  -e MCP_HTTP_TOKEN="$TOKEN" \
  ghcr.io/borgels/mcp-server-denmark-public-data:latest
```

Clients send `Authorization: Bearer <MCP_HTTP_TOKEN>`. The server will not start on a non-loopback address without a token of at least 32 characters. It does not terminate TLS; run it behind a reverse proxy or gateway that does.

## Configuration

Configuration is read from the environment (see `.env.example`). Invalid numbers and unknown tool names stop the server at startup.

### Sources

| Variable | Default | Description |
|---|---|---|
| `DKDATA_DATAFORDELER_API_KEY` | – | Key of your IT system at Datafordeler. Optional: without it the company and property tools answer that the key is not configured. |
| `DKDATA_TIMEOUT_MS` | `30000` | Timeout per request attempt. |
| `DKDATA_MAX_CONCURRENCY` | `4` | Maximum concurrent requests to the sources. |
| `DKDATA_MAX_RESPONSE_BYTES` | `10485760` | Largest answer read (at most 100 MB). |

Each source has one fixed host (`graphql.datafordeler.dk`, `api.ted.europa.eu`, `udbud.dk`, `api.statbank.dk`, `opendataapi.dmi.dk`, `api.energidataservice.dk`); only a loopback address may replace one, for tests.

### Access control

| Variable | Default | Description |
|---|---|---|
| `DKDATA_DISABLED_TOOLS` | – | Comma-separated tool names to disable, with or without the `dkdata_` prefix. |
| `DKDATA_AUDIT_LOG` | – | Path of a JSONL audit log: one record per tool call start, finish and error, with ids in clear text (CVR number, P-number, address id, publication number, table, dates), free text hashed (`address`, `text`), duration, status and the caller passed by an embedding host. |

### HTTP transport

| Variable | Default | Description |
|---|---|---|
| `MCP_HTTP_TOKEN` | – | Bearer token, at least 32 printable ASCII characters (also on loopback). Required unless bound to loopback. |
| `MCP_HTTP_HOST` or `HOST` | `127.0.0.1` (`0.0.0.0` in the image) | Bind address; `MCP_HTTP_HOST` takes precedence. |
| `PORT` | `3000` | Listen port. |
| `MCP_ALLOWED_ORIGINS` | localhost origins | Comma-separated browser origins allowed to call the server. |
| `MCP_ALLOW_ANY_ORIGIN` | `false` | Allow any origin; requires a token. |
| `MCP_ALLOWED_HOSTS` | loopback names on a loopback bind | Comma-separated accepted `Host` header names. |
| `MCP_MAX_BODY_BYTES` | `10485760` | Maximum request body. |
| `MCP_AUTH_FAILURE_LIMIT`, `MCP_AUTH_FAILURE_WINDOW_MS` | `20`, `60000` | Failed-authentication limit per client address; `0` disables it. |
| `MCP_HTTP_ALLOW_UNAUTHENTICATED` | `false` | Permit a non-loopback bind without a token. Only for isolated networks. |

## Embedding (`./gateway`)

A host application can run the tools in-process instead of over MCP:

```ts
import { createDkdataGateway, dkdataToolCatalog } from 'mcp-server-denmark-public-data/gateway';

const gateway = createDkdataGateway({ datafordelerApiKey: operatorKey, policy: { audit: record => log(record) } });
const result = await gateway.callTool('company', { cvr: '12345674' }, { caller: 'person-1' });
```

- **One optional secret.** `datafordelerApiKey` is the operator's own key, not a customer's: the data is the same for everyone, so one key can serve every tenant. A gateway never reads `DKDATA_DATAFORDELER_API_KEY` from the environment. Without the key the company and property tools answer with a fixed text and everything else works.
- **Instance policy from the host.** Pass `policy`: `disabledTools` (must name known tools) and `audit`, a function that receives each audit record instead of `DKDATA_AUDIT_LOG`. An instance with `policy` reads neither variable. Each call runs in a scope of its own. Per-user authorization and per-company limits are the host's job.
- **No acting as a person.** The sources have no users, so a well-formed `actAs` in the call context is accepted and ignored (a malformed one is refused, as in every server from the template): every call reads the same public data.
- **Result format.** A successful `callTool` result has `structuredContent` and one text block: a short summary, a blank line, and the same data as compact JSON. An error result has only its text, and, when a source answered with an HTTP error, `failure: { httpStatus, requestId? }`.
- **Answers in a fixed form.** Every tool has an `outputSchema` (JSON Schema with an object root). Amounts are decimal strings with two decimals next to a currency, dates ISO 8601, a value the source did not give `null`. An answer combined from several requests (`dkdata_company`, `dkdata_property`) returns what could be read and lists the parts that could not in `failures`.
- **Tool catalog.** `dkdataToolCatalog` is a frozen list of every tool: `name` (without the `dkdata_` prefix), `title`, `description`, `riskLevel` (always `read`), `enabledByDefault`, `inputSchema`, `outputSchema`, `functions` (always `[]`), `broad` (true for `statistics_get`, which can read any Statbank table) and `upstream`, the requests the tool may make (`access`, `source`, `method`, `path`). `dkdataServerInfo` gives the version of the shared business-function list.

## Threat model

What this server guarantees about the Datafordeler key (its only secret), and what it does not. It is
the yardstick for every change that touches errors, results or audit.

**Scope.** Guarantees (a), (b) and (c) apply to the embeddable gateway
(`./gateway`), the surface a multi-tenant host uses. The standalone MCP
server, configured from the environment for one key, keeps best-effort
redaction: its errors and audit records are redacted with its key, but it is
not held to these guarantees.

**Guaranteed:**

- **(a) The key never reaches anything persisted or shared:** audit sinks and
  the audit log file, logs, error texts, export hooks or files. Errors are
  our own texts; audit records and everything a gateway instance returns are
  redacted with the instance's own key before they leave it.
- **(b) No vendor-controlled free text in errors.** An error carries our own
  fixed text, the HTTP status, numbers we parse (Retry-After), and codes from
  a fixed list we wrote down (and Datafordeler's own error code, only in its
  documented form `DAF-XXX-0000`); never a response body, a vendor message or
  code, a redirect's `Location`, a type or field name from the vendor, or
  the message of an error thrown while reading a response. A failure kept
  inside an otherwise returned result is the status or a fixed text as well.
  Errors never quote the key, the configured address or a refused configuration value (a timeout names its limit in milliseconds).
- **(c) Results go only to the tenant whose key it is.** One gateway
  instance per tenant; every call runs in a scope of its own; nothing about a
  tenant is kept in process-wide state. The MCP server serves one key.

**Not guaranteed (residual risk):** a source that deliberately echoes the
key back in data. Results are redacted on a best-effort
basis: the exact key and its URL- and JSON-encoded forms, in strings, object
keys and the string form of numbers and booleans, are replaced by
`"‹redacted›"` before anything is serialised. Only the whole key is matched
in a result or an error text: the system's data is passed on as it came, and
a text that only shares some characters with the key is ordinary data. A key
that comes back otherwise transformed (cut short, split into pieces,
reversed, re-encoded, hashed) is not recognised. Such data reaches only the
instance whose key it is, which already holds the key. **What leaves a gateway does not hold the key.** This is checked at
the sink, not inferred from our texts: every output is checked in its final
form, and one that fails the check is replaced by a fixed fallback. A tool
result as a whole (outer fields such as `isError` included) must not hold
the whole key in any of its forms; the tool list, audit records, stderr
lines and construction errors must not hold a piece of 6 characters of the
key (or of one of its encoded forms). Pieces are looked for only there,
never in what goes back to the caller (`SecretRedactor.forRecords`), and a
value derived from a secret and something public (base64 of `id:secret`,
say) is added with `addDerived`, so it is only ever matched whole. A result becomes a fixed
"withheld" error, an audit record or line becomes a fixed one, and a
construction error becomes the fixed refusal. Every error a gateway throws is a fresh error in final form: no `cause`, a `stack` of only `name: message` (no frames, paths or function names), and name, message and stack masked against the secret. The fallbacks are a small,
closed set (`src/fallbacks.ts`), and a key that shares a piece with any of
them, or with the tool list, is refused when the gateway is created.

**Key admission.** The key is a secret Datafordeler issues. A gateway
accepts only printable ASCII (0x21-0x7E) of at least 16 characters, checked
before anything is built from the key. As a cheap first filter it also
refuses a key that shares a piece of 6 characters with a string literal in
`src/` (`src/fixed-corpus.generated.ts`, kept up to date by a test). The
refusal is a fixed text that never repeats the key. The standalone MCP server applies the same redaction to errors
and audit records on a best-effort basis; its successful results are passed
on as the API returned them.

## Security model

- **No customer secrets.** The only secret is the operator's Datafordeler key, and it is optional. It is sent only to `graphql.datafordeler.dk`, in the query string as Datafordeler requires; the URL is therefore never put in an error, a log line or an answer.
- **Read only.** There are no write tools, and every request a tool makes is a read: a GET, a POST that searches (TED, Statistics Denmark) or a GraphQL query (Datafordeler).
- **No answers are kept.** What a source answers is passed on and never stored or cached, not even briefly in memory: every call asks the source again. The conformance test (`test/conformance.test.ts`) flags a cache in `src/`. The municipality list and BBR's code lists in `src/` are fixed reference data, not answers.
- **No people.** The CVR tools read no persons. TED's award notices name the winning companies as the buyer published them.
- **Source content is untrusted input.** Names, titles and descriptions come from registers and notices written by others; tool results label them as data.
- **Fixed hosts, no redirects.** Each source has one host, redirects are never followed, error bodies are never read, and answers are size-capped.
- **Rate limits.** Requests are limited per client (`DKDATA_MAX_CONCURRENCY`) and retried within a budget on throttling. Energi Data Service limits requests per IP address; a host serving many users should limit calls per user.
- **The HTTP transport fails closed.** It refuses to start on a non-loopback address or with any origin allowed unless a token is set, compares tokens in constant time, throttles failed authentication, checks `Origin` and `Host`, and caps request bodies.

Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Development

```bash
npm run dev          # stdio transport
npm run dev:http     # HTTP transport on 127.0.0.1:3000
npm run typecheck
npm test
npm run build
```

The tests run without network: Datafordeler, TED, udbud.dk, Statistics Denmark, DMI and Energi Data Service are stubs in the shape of their real answers. Datafordeler's GraphQL services answer only from the IP addresses registered for the key, so the queries follow Datafordeler's published schemas (`datafordeler.dk/GraphQLSchema/<register>.graphql`).

`test/conformance.test.ts` checks the baseline shared by all servers built from the template; change it in the template, never in a server.

Project layout:

| Path | Contents |
|---|---|
| `src/tools/dkdata.ts` | The tool table (MCP and gateway), policy and audit wrapper. |
| `src/dkdata/client.ts` | The client for the five sources: fixed hosts, retries, timeouts, caps. |
| `src/dkdata/cvr/`, `property/`, `ted/`, `dst/`, `dmi/`, `energy/` | One folder per source. |
| `src/transports/` | stdio and HTTP entry points. |
| `src/gateway.ts` | Embeddable entry point (`./gateway` export). |

## Releasing

1. Bump the version in `package.json`, `server.json` (`version` and the npm package `version`) and `src/version.ts`; tests and CI check that they agree. Update `CHANGELOG.md`. Merge.
2. Tag the merged commit and push the tag: `git tag vX.Y.Z && git push origin vX.Y.Z`. Every version gets its tag, also one that is only used embedded, so each published or vendored package can be traced to its commit.
3. `release.yml` tests, packs and publishes the tarball to npm through trusted publishing (no stored token; npm adds provenance when the repository is public), then publishes `server.json` to the MCP Registry. Versions already on npm or in the registry are skipped, so a failed run can be re-run. Pre-release tags (`vX.Y.Z-rc.1`) go to the npm dist-tag `next` and not to the registry. `publish.yml` pushes the `vX.Y.Z` image.

The first version of a new package is published by hand; see the header of `.github/workflows/release.yml` (and [docs/NEW-SERVER.md](docs/NEW-SERVER.md)).

## License

The code is source-available under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2).

In plain words:

- **Allowed:** reading the code, running it, changing it, using it inside your own organisation (also commercially), using it for non-commercial education and research, and contributing changes back.
- **Not allowed:** making it, or something built from it, available to others as a commercial product or service that competes with it, for example a hosted service with the same functionality.
- **Becomes Apache-2.0:** each version is also licensed under the Apache License 2.0 from two years after it is released.

The terms in [LICENSE](LICENSE) are what apply; this summary does not replace them.
