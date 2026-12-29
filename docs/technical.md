# Developer guide

[Overview](../README.md) · [Connection guide](setup.md) · [Hosting instructions](hosting.md)

These instructions cover the source installation. The hosted connector and desktop installer expose only the planner and comparison tools.

## Quick start

Install Node.js 22.12 or newer with npm, then clone the repository.

```sh
git clone https://github.com/vedadnya/pointme-mcp.git
cd pointme-mcp
```

For a Git bundle, replace the clone command with `git clone pointme-mcp.bundle pointme-mcp`. For a ZIP, extract it and open the project directory. Run these commands from the project root.

```sh
npm ci --ignore-scripts
npm run --silent demo
npm run --silent config
```

The demo ranks two example fares. At 1.5 cents per mile, Flight B costs an estimated $673 including taxes. Flight A costs $950.80. The final command prints the MCP configuration for this installation. It makes no changes to your other applications.

## Connect a host

### MCP over stdio

Merge the entry under `mcpServers` from the generated configuration into the host's existing MCP settings. For a host with a different configuration format, copy just the command and argument list. The command is the local Node executable. Its single argument is the absolute path to `src/server.mjs`. Set the transport to stdio if prompted. The host starts the process and communicates over stdin and stdout. Regenerate the configuration after moving the checkout or changing the Node executable.

Try asking your model to do either of these tasks.

> Plan one-way business-class award searches from SFO to HND or NRT on October 15, 2027, plus or minus five days. Give me a list of the date and airport combinations.

> Compare 42,500 miles plus $313.30 on Example Air with 44,000 miles plus $13 on Sample Club. Value each mile at 1.5 cents. Which is cheaper for two travelers?

### JSON commands for other systems

The command line uses the same schemas and tool handlers as MCP. It prints one JSON document on success. Errors go to stderr with a nonzero exit code.

```sh
node src/server.mjs list
node src/server.mjs call pointme_status
node src/server.mjs call plan_search examples/plan.json
node src/server.mjs call compare_awards examples/awards.json
```

Use `-` for a JSON object supplied over stdin. For example, a Python application can invoke the planner using only the standard library.

```python
import json
import subprocess

request = {"origins": ["SFO"], "destinations": ["HND", "NRT"],
           "date": "2027-10-15", "flexDays": 5, "cabin": "business"}
result = subprocess.run(
    ["node", "src/server.mjs", "call", "plan_search", "-"],
    input=json.dumps(request), capture_output=True, text=True, check=True,
)
print(json.loads(result.stdout)["count"])  # 22
```

For model tool calling, use the names, descriptions and input schemas returned by `list`. Pass validated arguments as JSON on stdin, with a fixed command and argument array. Keep the model's text out of shell commands. When the project is installed as a Node package, the `pointme-mcp` executable accepts the same arguments.

### MCP over local Streamable HTTP

For clients that support custom authorization headers, set `POINTME_MCP_SECRET` through your environment or a secret manager, then run `npm run http`. Use a separate random secret with 32–512 characters drawn from letters, digits and `._~-`. The optional `POINTME_MCP_PORT` sets the port, defaulting to 8787.

Connect to `http://127.0.0.1:8787/mcp` using the header `Authorization: Bearer <local-secret>`. The server accepts stateless MCP POST requests on loopback and rejects browser Origin headers. A remote hosted client cannot reach this loopback address directly. For local desktop clients, stdio avoids the HTTP secret and port configuration.

## Tools

| Tool | Inputs and behavior |
| --- | --- |
| `pointme_balance` | No arguments. Read balances for the current member. Check the returned `coverage` before using them. |
| `pointme_status` | Checks whether a credential is configured locally. Makes no network request. |
| `plan_search` | Accepts origin and destination IATA code arrays, ISO date, passenger count, cabin and flexible days on each side. Outputs up to 120 unique combinations, nearest dates first. Codes are checked for format. No availability lookup. |
| `compare_awards` | Ranks supplied one-way offers by points, cash charges, duration or estimated total value. Use `centsPerPoint` with `sortBy: "value"`. See [the example fares](../examples/awards.json). |
| `search_awards` | Experimental. Searches one route and date via point.me and ranks supported one-way USD fares. Requires compatible API authorization. |

Fares and cash charges are per traveler. The output includes whole-party amounts. Optional funding rules describe a bank, airline program, transfer ratio, increment and available balance. For instance, a hypothetical rule with `fromPoints: 1000`, `toMiles: 1250` and `increment: 1000` converts a 44,000-mile award to 36,000 bank points. Each rule must cover the whole party. Without funding rules the prices use airline miles. The server does not infer partner eligibility, bonuses or account balances.

## Live point.me access

[Section 2 of point.me's terms](https://www.point.me/terms-and-conditions/) requires written permission for automated access. Check with point.me for a supported integration and the API contract available to you. This independent implementation follows an observed web-app request format. Compatibility with other point.me APIs is unverified.

Configure **one** of the following on the server process, only for credentials authorized for these endpoints.

| Environment variable | Value |
| --- | --- |
| `POINTME_API_TOKEN` | Bearer token without a prefix, supplied by a secret manager. Takes precedence if set, even when empty or invalid. |
| `POINTME_API_TOKEN_FILE` | Path to a private UTF-8 file up to 16 KiB containing the token. Use an absolute path outside the checkout. The file is read for each request. |

Keep API credentials out of prompts, tool arguments, version control and shared configs. Never share browser cookies, session tokens or network logs. Each installation uses its own credentials. The HTTP transport secret is separate.

The client sends one POST to `api.point.me/api/initiateSearch`, then a GET to `api.point.me/api/subscribeToSearch`. The observed browser request also included an AWS WAF token. The adapter stops on a browser challenge, denial or rate limit. It does not read browser sessions, generate challenge tokens, follow redirects or retry.

A browser search confirmed the request fields, event names and a partial fare preview. The adapter treats the most recent SEARCH event as a complete snapshot and waits for COMPLETE with a matching request ID. This assumption and the additional cabin codes and passenger counts still need live API verification. Route labels are local ordinals. Confirm specific flights, cabins, fees and availability before transferring points.

## Balance verification

The two services use different origins and authorization contexts.

- The source CLI and experimental member build use the bearer flow for `api.point.me/api/users/current/rewardBalances`. This response can omit programs. The tool always labels it `partial` and returns `subtotalPoints`.
- A trusted host that already has an authorized, single-member transport for `https://www.point.me` can inject it as `createServer({ walletFetch })`. This function follows the Fetch API. The server gets the signed-in profile from `/api/users/with-search-app-data`, then requests `/api/users/wallet` for that profile only. It rejects caller-supplied identifiers. No search token is forwarded to this origin.
- The wallet result includes a verified program sum, counts of manual, synced and parsed balance records, and the listed live-search entitlement. Totals include negative adjustments. Distinct programs can hold several balance records. The combined figure spans different currencies.

No default browser session bridge ships with the CLI or the download. A signed-in browser verified the response structure and total, and a sanitized in-memory replay checked the MCP result. The tests use fictional accounts. A successful replay does not establish unattended access.

## Development

```sh
npm test
```

The tests use local MCP clients, loopback HTTP and simulated API responses. They require no live credentials. For embedding in Node, import `createServer` from `./src/tools.mjs` and connect it to the transport supplied by your host.

## Build the user downloads

With development dependencies installed, run `npm run build`. The extension is written to `dist/pointme-mcp.mcpb`. The self-contained `dist/Award-Flight-Planner.html` embeds that exact archive so it can be shared as one local file. The source `CONNECT.html` instead links to the installer next to it under `dist/`. Both versions include the provider artwork and instructions without fetching scripts or fonts.

Use `npm run hosted` to test the anonymous connector locally at `http://127.0.0.1:10000/`. Its two tools are available at `/mcp`. See [hosting instructions](hosting.md) before sharing a public endpoint.
