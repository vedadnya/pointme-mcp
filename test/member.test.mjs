import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rm, readFile, writeFile, stat, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { unzipSync, strFromU8 } from 'fflate';
import { localSession } from '../src/session.mjs';
import { authorizeDevice } from '../src/device.mjs';
import { createMemberServer } from '../src/member.mjs';
import { buildExtension } from '../scripts/build-extension.mjs';

const app = { clientId: 'test-desktop', audience: 'test-api' };
const trip = { origin: 'SFO', destination: 'HND', date: '2099-10-15', maxStops: 2 };
const identity = { name: 'test-member', version: '1' };
const tempHome = async t => {
  const home = await mkdtemp(join(tmpdir(), 'member-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
};

async function attach(t, options) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = createMemberServer({ app, ...options });
  const client = new Client(identity);
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(async () => { await client.close(); await server.close(); });
  return async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.doesNotMatch(JSON.stringify(result), /private-|USRCODE|bearer /i);
    return result;
  };
}

test('member sign-in, two-stop search and disconnect keep tokens out of chat', async t => {
  const home = await tempHome(t);
  const session = localSession(home);
  const requests = [];
  const responses = [
    Response.json({ verification_uri: 'https://auth.point.me/activate', device_code: 'private-code',
      user_code: 'USRCODE', expires_in: 300, interval: 1 }),
    Response.json({ token_type: 'Bearer', access_token: 'private-access', expires_in: 300,
      refresh_token: 'private-refresh' }),
  ];
  const authorize = opts => authorizeDevice({
    ...opts, wait: async () => {}, fetchImpl: async (url, req) => {
      assert.equal(req.body.get('client_id'), app.clientId);
      return responses.shift();
    },
  });
  const prompts = [];
  const fare = { is_roundtrip_only_miles: false, miles: 24000, program: 'Example Air',
    payment: { currency: 'USD', taxes: 12, fees: 2 } };
  const data = { request_id: 7, routes: [2, 3].map(num_stops => ({ num_stops, fares: [fare] })) };
  const call = await attach(t, { session, authorize, open: v => prompts.push(v),
    fetchImpl: async (url, options) => {
      requests.push(options);
      return requests.length === 1
        ? Response.json({ fsr_request_id: 7, search_key: 'private-key', user_search_request_id: 'private-id' })
        : new Response('event: SEARCH\ndata: ' + JSON.stringify(data) +
            '\n\nevent: COMPLETE\ndata: {"type":"SEARCH"}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  assert.equal((await call('search_awards', trip)).isError, true);
  assert.equal(requests.length, 0);
  assert.equal((await call('connect_pointme', { password: 'reject' })).isError, true);
  assert.equal((await call('connect_pointme')).isError, false);
  assert.deepEqual(prompts, [{ userCode: 'USRCODE', verificationUri: 'https://auth.point.me/activate' }]);
  assert.equal((await call('pointme_status')).structuredContent.signIn, 'session available');
  assert.equal(await localSession(home).read(), 'private-access');
  const stored = await readFile(join(home, '.pointme-mcp', 'session.json'), 'utf8');
  assert.doesNotMatch(stored, /private-refresh|USRCODE|private-code/);
  const search = await call('search_awards', trip);
  assert.equal(requests.length, 2);
  for (const r of requests) assert.equal(r.headers.Authorization, 'Bearer private-access');
  assert.equal(JSON.parse(requests[0].body).max_stops, '2');
  assert.deepEqual(search.structuredContent.results.map(x => x.stops), [2]);
  assert.equal((await call('disconnect_pointme')).isError, false);
  assert.equal(await session.read(), null);
  assert.equal((await call('search_awards', trip)).isError, true);
  assert.equal(requests.length, 2);
});

test('member balances require sign-in and disclose only partial records from the current session', async t => {
  const session = localSession(await tempHome(t));
  const requests = [];
  const call = await attach(t, { session, fetchImpl: async (url, options) => {
    requests.push({ url, options });
    return Response.json([{ program_id: 8, program_name: 'Sample', program_url: 'https://example.org/private-url',
      reward_type: 'CREDIT_CARD', points: 12, extra: 'private-info' }]);
  } });
  assert.equal((await call('pointme_balance')).isError, true);
  await session.save({ accessToken: 'private-first', expiresAt: Date.now() + 60000 });
  assert.equal((await call('pointme_balance', { account: 'other' })).isError, true);
  assert.equal((await call('pointme_balance', { token: 'reject' })).isError, true);
  assert.equal(requests.length, 0);
  const balance = (await call('pointme_balance')).structuredContent;
  assert.equal(balance.coverage, 'partial');
  assert.equal(balance.subtotalPoints, 12);
  assert.equal(balance.recordCount, 1);
  assert.deepEqual(balance.programs, [{ program: 'Sample', kind: 'CREDIT_CARD', points: 12 }]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.headers.Authorization, 'Bearer private-first');
  assert.equal((await call('disconnect_pointme')).isError, false);
  assert.equal((await call('pointme_balance')).isError, true);
  assert.equal(requests.length, 1);
  await session.save({ accessToken: 'private-second', expiresAt: Date.now() + 60000 });
  await call('pointme_balance');
  assert.equal(requests[1].options.headers.Authorization, 'Bearer private-second');
});

test('session files isolate OS users, ignore expired grants and enforce private permissions', async t => {
  const home = await tempHome(t);
  const other = localSession(await tempHome(t));
  const session = localSession(home);
  const grant = { accessToken: 'private-access', expiresAt: Date.now() + 60000 };
  await session.save(grant);
  assert.equal(await other.read(), null);
  const path = join(home, '.pointme-mcp', 'session.json');
  if (process.getuid) {
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    await chmod(path, 0o644);
    assert.equal(await session.read(), null);
    await chmod(path, 0o600);
  }
  await writeFile(path, JSON.stringify({ ...grant, expiresAt: Date.now() - 1 }));
  assert.equal(await session.read(), null);
  await session.clear();
  await session.clear();
});

test('canceling a pending login leaves no session behind', async t => {
  const session = localSession(await tempHome(t));
  const ready = Promise.withResolvers();
  const call = await attach(t, { session, authorize: ({ signal }) => new Promise(resolve => {
    signal.addEventListener('abort', () => resolve({ accessToken: 'private-late', expiresAt: Date.now() + 60000 }));
    ready.resolve();
  }) });
  const login = call('connect_pointme');
  await ready.promise;
  assert.equal((await call('connect_pointme')).isError, true);
  assert.equal((await call('disconnect_pointme')).isError, false);
  assert.equal((await login).isError, true);
  assert.equal(await session.read(), null);
});

test('desktop package requires publisher settings, accepts no ambient token and starts signed out', async t => {
  await assert.rejects(buildExtension({ memberApp: {} }), /CLIENT_ID/);
  await assert.rejects(buildExtension({ memberApp: { ...app, scope: 'offline_access' } }), /SCOPE/);
  const files = unzipSync(await buildExtension({ memberApp: { ...app, clientSecret: 'private-secret' } }));
  const manifest = JSON.parse(strFromU8(files['manifest.json']));
  assert.doesNotMatch(strFromU8(files[manifest.server.entry_point]), /private-secret/);
  const home = await tempHome(t);
  await mkdir(join(home, 'server'));
  await writeFile(join(home, manifest.server.entry_point), files[manifest.server.entry_point]);
  const client = new Client(identity);
  await client.connect(new StdioClientTransport({ command: process.execPath, cwd: home,
    args: [manifest.server.entry_point], env: { HOME: home, USERPROFILE: home, POINTME_API_TOKEN: 'private-ambient' } }));
  t.after(() => client.close());
  assert.deepEqual((await client.listTools()).tools.map(x => x.name), manifest.tools.map(x => x.name));
  const status = await client.callTool({ name: 'pointme_status', arguments: {} });
  assert.equal(status.structuredContent.signIn, 'sign-in required');
  for (const [name, args] of [['search_awards', trip], ['pointme_balance', {}]]) {
    const attempt = await client.callTool({ name, arguments: args });
    assert.equal(attempt.isError, true);
    assert.match(attempt.content[0].text, /connect_pointme/);
  }
});

test('disconnect cancels active searches and balance requests before they can return data', async t => {
  const session = localSession(await tempHome(t));
  await session.save({ accessToken: 'private-grant', expiresAt: Date.now() + 60000 });
  const ready = Promise.withResolvers();
  let calls = 0;
  const call = await attach(t, { session, fetchImpl: async (_, { signal }) => {
    calls++;
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('private-abort')), { once: true });
      if (calls === 2) ready.resolve();
    });
  } });
  const requests = [call('search_awards', trip), call('pointme_balance')];
  await ready.promise;
  assert.equal((await call('disconnect_pointme')).isError, false);
  for (const result of await Promise.all(requests)) {
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /canceled/);
  }
  assert.equal(calls, 2);
});
