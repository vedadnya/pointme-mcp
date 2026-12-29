import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/tools.mjs';
import { createWalletClient } from '../src/client.mjs';

const id = '00000000-0000-4000-8000-000000000001';
const profile = { user: { id, email: 'private@example.invalid', latestActiveSubscription: { plan: { name: 'Example Plan' } },
  entitlements: ['live-search', 'unrelated-private-value'] } };
const wallet = { programs: [{
  currency: { name: 'Example Air', rewardType: 'AIRLINE' }, totalBalance: 3,
  manualBalances: [{ accountNumber: 'private-ref' }], syncedBalances: [{ externalId: 'private-id' }], parsedBalances: [],
}], totalBalance: 3, partnerPrograms: [{ name: 'private-link' }] };

test('wallet tool derives the member from the same transport with no user-supplied IDs or credential forwarding', async t => {
  const requests = [];
  const server = createServer({ walletFetch: async (url, options) => {
    requests.push({ url, ...options });
    return Response.json(requests.length === 1 ? profile : wallet);
  }, getToken: () => { throw new Error('must not load search token'); } });
  const client = new Client({ name: 'wallet-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  t.after(async () => { await client.close(); await server.close(); });
  const call = args => client.callTool({ name: 'pointme_balance', arguments: args });
  assert.equal((await call({ userId: id })).isError, true);
  assert.equal(requests.length, 0);
  const result = await call({});
  assert.deepEqual(requests.map(r => r.url), [
    'https://www.point.me/api/users/with-search-app-data', 'https://www.point.me/api/users/wallet?userId=' + id,
  ]);
  for (const r of requests) {
    assert.equal(r.method, 'GET');
    assert.equal(r.credentials, 'same-origin');
    assert.equal(r.redirect, 'error');
    assert.deepEqual(r.headers, { Accept: 'application/json' });
  }
  assert.equal(result.structuredContent.totalPoints, 3);
  assert.equal(result.structuredContent.coverage, 'wallet');
  assert.equal(result.structuredContent.recordCount, 2);
  assert.equal(result.structuredContent.programCount, 1);
  assert.equal(result.structuredContent.plan, 'Example Plan');
  assert.equal(result.structuredContent.liveSearchListed, true);
  assert.doesNotMatch(JSON.stringify(result), /private|00000000|accountNumber|email/);
});

test('wallet requests stop on bad identity, malformed data, login challenges, or cancellation', async () => {
  assert.throws(() => createWalletClient(), /member-scoped/);
  for (const replies of [
    [Response.json({ user: { id: 'private&userId=another' } })],
    [Response.json(profile), Response.json({ ...wallet, totalBalance: 4 })],
    [Response.json(profile), new Response('private', {status: 401})],
    [new Response('private', { status: 403 })],
    [new Response('private', { status: 429 })],
    [Response.json(profile), new Response('<html>private</html>')],
  ]) {
    let calls = 0;
    const read = createWalletClient({ walletFetch: async () => replies[calls++] });
    await assert.rejects(read(), e => !/private|00000000|userId/.test(e.message));
    assert.equal(calls, replies.length);
    await assert.rejects(read(AbortSignal.abort()), /canceled/);
    assert.equal(calls, replies.length);
  }
});
