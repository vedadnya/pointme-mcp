import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import metadata from '../package.json' with { type: 'json' };
import { plan } from './plan.mjs';
import { createBalanceClient, createWalletClient, createClient, credential, SearchError } from './client.mjs';
import { normalize, rank } from './awards.mjs';

const name = z.string().trim().min(1).max(96).regex(/^[^\u0000-\u001f]+$/);
const airport = z.string().trim().regex(/^[A-Za-z]{3}$/);
const date = z.iso.date().describe('Local departure date YYYY-MM-DD');
const passengers = z.int().min(1).max(9).default(1);
const cabin = z.enum(['economy', 'premium_economy', 'business', 'first']).default('economy');
const stops = z.int().min(0).max(5);
const amount = z.number().nonnegative().max(10_000_000);
const points = z.int().nonnegative().max(1_000_000_000);
const offer = z.strictObject({
  label: name.describe('Route, date and flight details or a short label'),
  program: name, miles: points.positive(), cashUSD: amount.describe('Taxes plus fees in USD per traveler'),
  stops: stops.optional(), durationMinutes: z.int().positive().max(10_000).optional(),
});
const transfer = z.strictObject({
  bank: name, program: name,
  fromPoints: z.int().min(1).max(1_000_000),
  toMiles: z.int().min(1).max(1_000_000),
  increment: z.int().min(1).max(1_000_000).default(1).describe('Bank transfer increment in points'),
  balance: points.optional().describe('Available bank points for the entire party'),
});
const filters = {
  programs: z.array(name).min(1).max(50).optional().describe('Exact airline program names, case insensitive'),
  funding: z.array(transfer).min(1).max(64).optional().describe('Only use these supplied transfer rates and balances. Never guess rates.'),
  maxStops: stops.optional(), maxCashUSD: amount.optional().describe('Maximum total taxes plus fees for all travelers'),
  maxPoints: points.optional().describe('Whole party. Bank points with funding rules, otherwise airline miles'),
  sortBy: z.enum(['points', 'cash', 'duration', 'value']).default('points'),
  centsPerPoint: z.number().positive().max(100).optional().describe('User valuation for sorting by value, in US cents per point'),
  limit: z.int().min(1).max(50).default(10),
};
const liveClient = createClient();

export function createServer({ search = liveClient, getToken = credential, offlineOnly = false, memberStatus, readBalance, walletFetch } = {}) {
  const server = new McpServer({ name: metadata.name, version: metadata.version });
  function register(id, title, description, schema, run, online = false) {
    server.registerTool(id, {
      title, description, inputSchema: z.strictObject(schema),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: !online, openWorldHint: online },
    }, async (args, extra) => {
      try {
        const data = await run(args, extra.signal);
        return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
      } catch (error) {
        const message = error instanceof SearchError || error instanceof RangeError
          ? error.message : 'Cannot complete this operation. Check input and API configuration.';
        return { isError: true, content: [{ type: 'text', text: message }] };
      }
    });
  }

  register('plan_search', 'Plan flexible award searches',
    'Create a local list of one-way searches across airports and flexible dates. No availability or prices are fetched.',
    { origins: z.array(airport).min(1).max(30), destinations: z.array(airport).min(1).max(30),
      date, passengers, cabin, flexDays: z.int().min(0).max(7).default(0) },
    args => {
      const searches = plan(args);
      return { source: 'local plan', count: searches.length, searches };
    });

  register('compare_awards', 'Compare one-way award prices',
    'Rank supplied one-way offers, including bank transfers if specified. Use prices per person. No network calls or live verification.',
    { offers: z.array(offer).min(1).max(500), passengers, ...filters },
    ({ offers, ...options }) => ({ source: 'supplied offers', ...rank(offers, options) }));

  // The offline desktop installer and hosted connector never register account tools.
  if (offlineOnly) return server;

  register('pointme_status', 'Check local point.me setup',
    'Check local sign-in or API configuration. Does not verify subscription or search access.',
    {}, memberStatus ?? (async () => ({
      credentialConfigured: Boolean(await getToken()), accessCheck: 'Local configuration only. No live request was made.',
      localTools: ['plan_search', 'compare_awards'], savedPrograms: walletFetch ? 'Member wallet transport configured. Access unverified.' : 'Partial balances only via pointme_balance. Access unverified.',
      liveRequirements: 'Requires permission from point.me and a compatible API bearer credential. No browser or WAF automation.',
    })));

  const balance = walletFetch ? createWalletClient({ walletFetch }) : readBalance ?? createBalanceClient({ getToken });
  register('pointme_balance', walletFetch ? 'Read the point.me wallet' : 'Read partial point.me reward balances',
    walletFetch ? 'Read the current member’s wallet, program balances and listed search entitlement. Different currencies cannot be pooled.' :
    'Read reward balances for the signed-in member. This endpoint returns a subset. Never present its subtotal as the full account balance or its records as all saved programs or connected accounts.',
    {}, (_, signal) => balance(signal), true);

  register('search_awards', 'Search point.me for a one-way trip',
    'One authorized API search for one date and route, with a maximum number of connections. Does not apply saved balances or account date ranges. Avoid retries and parallel searches. Verify cabin before transferring points.',
    { origin: airport, destination: airport, date, cabin, passengers, ...filters },
    async (args, signal) => {
      if (args.sortBy === 'value' && !args.centsPerPoint) throw new RangeError('Supply centsPerPoint to compare total value.');
      const { query, routes } = await search(args, signal);
      const { offers, omitted } = normalize(routes);
      return { source: 'point.me API', queriedAt: new Date().toISOString(), query,
        routeCount: routes.length, omittedFares: omitted,
        notice: 'Requested cabin only. Check segments, cabin, fees and availability with the program before transferring points.',
        ...rank(offers, args) };
    }, true);
  return server;
}
