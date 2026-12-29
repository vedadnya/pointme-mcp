# Sign in with point.me

**Prototype only.** The [public downloads](https://github.com/vedadnya/pointme-mcp/releases) are still offline planners. The signed-in website’s API responses have been checked. Desktop sign-in still uses simulated accounts in tests. There is no verified member installer yet.

## What the member would do

1. Install the member extension and ask the AI to connect point.me.
2. Approve the app on point.me’s sign-in page. Never put a password, code or token in chat.
3. Ask for an award flight. Sign in again when the session expires, or ask to disconnect.

```mermaid
flowchart LR
  A[Your AI] --> B[Desktop MCP]
  B --> C[Sign in on point.me]
  C --> D[Local session]
  D --> E[One-way API search]
  D --> G[Partial rewards]
  G --> H[Program subtotal]
  E --> F[Ranked results in chat]
  classDef violet fill:#694ee1,color:#fff,stroke:#230d43
  classDef mint fill:#2de9a6,color:#230d43,stroke:#230d43
  class A,B,E violet
  class C,D,F mint
```

| Capability | Verified here |
| --- | --- |
| Sign-in, session expiry and disconnect | Simulated responses only |
| One-way search and stop limits | Simulated responses for a single date. A connection limit is separate from a multi-city itinerary. |
| My Points | The wallet API and program sum matched the dashboard during a signed-in browser check. A sanitized replay produced the same MCP result. Independent sign-in remains unverified. |
| Subscription date windows | No verified API mapping. Each search still covers one date. |

### Which balance is this?

`pointme_balance` can report two different levels of coverage. **Wallet** includes all programs returned by the wallet service, verified against its total. **Partial** is a subtotal from the rewards endpoint. It can omit linked accounts. Never add the two results together.

A live-search entitlement on the profile confirms what the account lists. The connector still needs its own authorization to run searches. See [balance verification](technical.md#balance-verification).

## Publisher setup

The publisher needs permission from point.me, an approved public device application and the identifier for its search API. This is a one-time publisher task. The [issuer metadata](https://auth.point.me/.well-known/openid-configuration) lists device authorization, which alone does not guarantee consumer flight search access. See [point.me’s terms](https://www.point.me/terms-and-conditions/) and the [device flow](https://auth0.com/docs/get-started/authentication-and-authorization-flow/device-authorization-flow/call-your-api-using-the-device-authorization-flow).

Once approved, set `POINTME_OAUTH_CLIENT_ID`, `POINTME_OAUTH_AUDIENCE` and, if required, `POINTME_OAUTH_SCOPE` in the build environment. These fields are public. Never supply a client secret or a member credential. Run `npm ci --ignore-scripts`, then `node scripts/build-extension.mjs --member`. The resulting `dist/pointme-member.mcpb` runs on Node 22.12 or newer. Its bundled server also supports standard MCP over stdio.

Test live access with an authorized account before distribution. Confirm the provider's activation URL, plan eligibility, real date limits, saved program filters, and connecting itineraries against the same account. Stop on an access challenge or rate limit.

## Local session

The device signs in at `auth.point.me`. Searches go to `api.point.me`. The desktop server stores a short-lived bearer token and expiry in `~/.pointme-mcp/session.json`, protected by file permissions, unencrypted. Each OS user has one session. Disconnect cancels pending operations in this process and removes the local session. It leaves the subscription and browser login alone. No refresh token or password is stored.

The anonymous web server has no access to member sessions. A multi-user web connector would require separate account authorization per user.
