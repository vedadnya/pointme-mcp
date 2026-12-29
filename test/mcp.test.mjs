import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/tools.mjs';
import { createClient } from '../src/client.mjs';

const identity = { name: 'test-pointme', version: '1.0' };
const trip = { origin: 'EWR', destination: 'HAN', date: '2099-10-25' };

test('installed stdio process advertises working tools and never searches without credentials', async t => {
  const transport = new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL('../src/server.mjs', import.meta.url))],
    env: { POINTME_API_TOKEN: ' ' }, // ensure the test never touches a real credential
  });
  const client = new Client(identity);
  await client.connect(transport);
  t.after(() => client.close());
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(t => t.name), ['plan_search', 'compare_awards', 'pointme_status', 'pointme_balance', 'search_awards']);
  assert.ok(tools.every(tool => tool.annotations.readOnlyHint && tool.inputSchema.type === 'object'));
  const call = (name, args) => client.callTool({ name, arguments: args });
  assert.equal((await call('pointme_status', {})).structuredContent.credentialConfigured, false);
  assert.equal((await call('plan_search', {
    origins: ['SFO'], destinations: ['HND', 'NRT'], flexDays: 5, cabin: 'business', date: trip.date,
  })).structuredContent.count, 22);
  const result = await call('compare_awards', { offers: [
    { label: 'A', program: 'Test', miles: 20000, cashUSD: 10 },
  ], passengers: 2 });
  assert.equal(result.structuredContent.results[0].pointsNeeded, 40000);
  const balance = tools.find(tool => tool.name === 'pointme_balance');
  assert.equal(balance.annotations.openWorldHint, true);
  assert.match(balance.description, /subset/);
  assert.equal((await call('pointme_balance', {})).isError, true);
  const error = await call('search_awards', trip);
  assert.equal(error.isError, true);
  assert.match(error.content[0].text, /No dedicated API/);
  assert.ok((await call('search_awards', { ...trip, token: 'not-a-secret' })).isError);
  assert.ok((await call('compare_awards', { offers: [] })).isError);
});

test('MCP to mock API end-to-end returns only a final verified fare with no secrets', async t => {
  const client = new Client(identity);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const id = { fsr_request_id: 7, user_search_request_id: 'pvt-id', search_key: 'pvt-key' };
  const data = { request_id: 7, routes: [{ num_stops: 0, times: { flight: '6:10' }, fares: [
    { miles: 24000, program: 'Sky Club', payment: { currency: 'USD', taxes: 12, fees: 2 },
      is_roundtrip_only_miles: false, raw: 'pvt-field' },
  ] }] };
  const payload = 'event: SEARCH\ndata: {"request_id":7,"routes":[]}\n\nevent: HEARTBEAT\ndata: "now"\n\n' +
    'event: SEARCH\ndata: ' + JSON.stringify(data) + '\n\nevent: COMPLETE\ndata: {"type":"SEARCH"}\n\n';
  let calls = 0;
  const getToken = async () => 'pvt-token';
  const search = createClient({ getToken, fetchImpl: async () => ++calls === 1
    ? Response.json(id) : new Response(payload, { headers: { 'Content-Type': 'text/event-stream' } }) });
  const server = createServer({ search, getToken });
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(async () => { await client.close(); await server.close(); });
  assert.ok((await client.callTool({ name: 'search_awards', arguments: { ...trip, sortBy: 'value' } })).isError);
  assert.equal(calls, 0);
  const response = await client.callTool({ name: 'search_awards', arguments: trip });
  assert.equal(calls, 2);
  assert.doesNotMatch(JSON.stringify(response), /pvt-/);
  const result = response.structuredContent.results[0];
  assert.equal(result.totalCashUSD, 14);
  assert.equal(result.pointsNeeded, 24000);
  assert.equal(result.durationMinutes, 370);
});
