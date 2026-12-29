# Give people one connector URL

[← Back to setup](setup.md) · [Overview](../README.md)

Only the person who runs the service needs to do this. Once deployed, share the website with friends. They can choose an AI, copy the connector address and follow the steps without downloading code.

**What becomes public?** Anyone with the address can use the two calculators, `plan_search` and `compare_awards`. There’s no account sign-in. The app processes dates and offers in memory and does not save submissions. Your hosting provider and the AI client may retain logs. Do not configure point.me credentials on the hosted service.

## Deploy with Render

1. [Fork pointme-mcp on GitHub](https://github.com/vedadnya/pointme-mcp/fork) or put the extracted project in a repository you control. Keep [render.yaml](../render.yaml), [CONNECT.html](../CONNECT.html) and `package.json` at the repository root.
2. In the [Render dashboard](https://dashboard.render.com/), choose **New → Blueprint**, connect the repository and select its branch. The [blueprint](https://render.com/docs/infrastructure-as-code) supplies the build command, server command and health check.
3. Review visibility, costs and the proposed web service before you approve deployment. The included recipe requests the free plan. If the plan is unavailable, check the alternatives before proceeding.
4. When the service is ready, open its assigned HTTPS website. The guide fills in the correct **Connector URL** automatically. Copy that URL to test it in your own AI first.

| What you’re sharing | Address |
| --- | --- |
| Setup page for people | The assigned HTTPS website, ending in `/` |
| Endpoint for an AI | The same site with `/mcp` appended |
| Health check | The same site with `/healthz` appended. Expect `ok`. |

A [free Render service](https://render.com/docs/free) may sleep after 15 idle minutes. If connector discovery times out, open the setup page and wait for it to load before retrying.

## Check before sharing

In the AI’s connector settings, look for exactly **two tools**. Select the planner in a new chat and [run the test prompt](setup.md#try-it-in-a-new-chat). If you see `pointme_status` or `search_awards`, stop and check that the service runs `src/hosted.mjs`. The account-enabled source entry point is for a single local user.

To check the service independently, replace the example domain below with the real hostname. A successful response to `tools/list` includes the two tools. Opening `/mcp` in a browser sends a GET and may return **405**. The connector uses POST.

```sh
curl -fsS https://your-host.example/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## Use another Node host

Use Node.js 22.12 or newer and a dedicated HTTPS origin. Build with `npm ci --omit=dev --ignore-scripts` and start with `node src/hosted.mjs`. Set `POINTME_PUBLIC_HOST` to the public hostname, without a scheme, port or path. The server reads `PORT` or uses 10000. Render sets `RENDER_EXTERNAL_HOSTNAME` automatically. With neither hostname set, the service stays on loopback.

Terminate TLS at the hosting layer and preserve the public Host header. Forward GET requests to `/` and `/healthz` and MCP POST requests to `/mcp`. Use an edge rate limit for public distribution and monitor usage. Deleting the service or taking it offline disables the URL for everyone using it.
