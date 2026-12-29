import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBalanceClient, createClient, credential, SearchError } from '../src/client.mjs';

const trip = { origin: 'EWR', destination: 'HAN', date: '2099-10-25', passengers: 2, cabin: 'economy' };
const ids = { fsr_request_id: 23, search_key: 'sample.key', user_search_request_id: 'sample-id' };
const routes = [{ num_stops: 1 }];
const initialized = () => Response.json(ids);
const stream = (identity = { request_id: 23 }) => new Response(
  'event: SEARCH\ndata: ' + JSON.stringify({ ...identity, routes }) +
  '\n\nevent: COMPLETE\ndata: {"type":"SEARCH"}\n\n',
  { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
);

function mock(replies, getToken = async () => 'fake-marker') {
  const calls = [];
  const options = {
    getToken,
    fetchImpl: async (url, options) => {
      calls.push({ url: new URL(url), ...options });
      const reply = replies.shift();
      return typeof reply === 'function' ? reply(options) : reply;
    },
  };
  return { search: createClient(options), readBalance: createBalanceClient(options), calls };
}

const reward = {
  program_id: 9999, program_name: 'Example Air', reward_type: 'AIRLINE', points: 10.1,
  program_url: 'https://example.invalid/private', created_at: 'private-timestamp',
  updated_at: 'private-timestamp', account: 'private-name',
};

test('balances use one authenticated GET and return only program subtotals with partial coverage', async () => {
  const { readBalance, calls } = mock([Response.json([
    reward, { ...reward, program_name: 'Other Club', reward_type: 'CREDIT_CARD', points: -0.29 },
  ])]);
  const result = await readBalance();
  assert.equal(calls.length, 1);
  const [req] = calls;
  assert.equal(req.url.href, 'https://api.point.me/api/users/current/rewardBalances');
  assert.equal(req.method, 'GET');
  assert.equal(req.body, undefined);
  assert.equal(req.redirect, 'error');
  assert.equal(req.credentials, 'omit');
  assert.equal(req.cache, 'no-store');
  assert.deepEqual(req.headers, { Authorization: 'Bearer fake-marker', 'X-Cobrand': 'default', Accept: 'application/json' });
  assert.deepEqual(result.programs, [
    { program: 'Example Air', kind: 'AIRLINE', points: 10.1 },
    { program: 'Other Club', kind: 'CREDIT_CARD', points: -0.29 },
  ]);
  assert.equal(result.coverage, 'partial');
  assert.equal(result.recordCount, 2);
  assert.equal(result.subtotalPoints, 9.81);
  assert.match(result.notice, /full point\.me total.*connected-account count.*cannot be pooled/);
  assert.doesNotMatch(JSON.stringify(result), /private|9999|fake-marker|https/);
});

test('an empty balance response remains a subset, never evidence of a zero wallet', async () => {
  const { readBalance } = mock([Response.json([])]);
  const result = await readBalance();
  assert.equal(result.coverage, 'partial');
  assert.equal(result.recordCount, 0);
  assert.deepEqual(result.programs, []);
  assert.equal(result.subtotalPoints, 0);
});

test('balance requests stop on missing credentials, malformed replies and access failures', async () => {
  const missing = mock([], async () => null);
  await assert.rejects(missing.readBalance(), /No dedicated API/);
  assert.equal(missing.calls.length, 0);
  for (const failure of [
    ...[401, 403, 429].map(status => new Response('private', { status })),
    Response.json([reward], { headers: { 'x-amzn-waf-action': 'challenge' } }),
    new Response('private', { headers: { 'Content-Type': 'application/json' } }),
    new Response('[]', { headers: { 'Content-Type': 'text/html' } }),
    Response.json({ private: [reward] }), Response.json([reward, null]),
    Response.json([{ ...reward, ignored: 'x'.repeat(512 * 1024) }]),
    ...[{ program_name: '  ' }, { program_name: 'private\n' }, { reward_type: null },
      { points: '10' }, { points: null }, { points: 0.001 }, { points: Number.MAX_SAFE_INTEGER },
    ].map(fields => Response.json([reward, { ...reward, ...fields }])),
    () => { throw new Error('private'); },
  ]) {
    const { readBalance, calls } = mock([failure]);
    await assert.rejects(readBalance(), err => err instanceof SearchError && !/private|fake-marker|Example Air/.test(err.message));
    assert.equal(calls.length, 1);
  }
});

test('canceled balance calls never expose the cancellation reason or return results', async () => {
  const started = Promise.withResolvers();
  const controller = new AbortController();
  const { readBalance, calls } = mock([({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    started.resolve();
  })]);
  const pending = readBalance(controller.signal);
  await started.promise;
  controller.abort(new Error('private-cancel'));
  await assert.rejects(pending, /^Error: Balance request canceled\.$/);
  await assert.rejects(readBalance(controller.signal), /^Error: Balance request canceled\.$/);
  assert.equal(calls.length, 1);
});

test('credentials require an explicit valid bearer value', async () => {
  assert.equal(await credential({}), null);
  assert.equal(await credential({ POINTME_API_TOKEN: ' sample-token.a+/== ' }), 'sample-token.a+/==');
  for (const value of ['', ' ', 'Bearer marker', 'one\r\ntwo', 'a=b', 'x'.repeat(16385)]) {
    assert.equal(await credential({ POINTME_API_TOKEN: value }), null);
  }
});

test('file credentials support rotation and are overridden by explicit environment values', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pointme-test-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const path = join(dir, 'test token');
  const env = { POINTME_API_TOKEN_FILE: path };
  await writeFile(path, 'file-marker\r\n');
  assert.equal(await credential(env), 'file-marker');
  assert.equal(await credential({ ...env, POINTME_API_TOKEN: 'env-marker' }), 'env-marker');
  assert.equal(await credential({ ...env, POINTME_API_TOKEN: '' }), null);
  assert.equal(await credential({ ...env, POINTME_API_TOKEN: 'bad token' }), null);
  await writeFile(path, 'rotated-marker\n');
  assert.equal(await credential(env), 'rotated-marker');
});

test('missing, non-file, malformed and oversized credentials fail without network or private details', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pointme-test-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const path = join(dir, 'private-marker');
  const env = { POINTME_API_TOKEN_FILE: path };
  const { search, calls } = mock([], () => credential(env));
  assert.equal(await credential({ POINTME_API_TOKEN_FILE: dir }), null);
  for (const value of [undefined, '', 'private-marker\nsecond-line', 'x'.repeat(16385)]) {
    if (value !== undefined) await writeFile(path, value);
    await assert.rejects(search(trip), error => {
      assert.ok(error instanceof SearchError);
      assert.match(error.message, /No dedicated API credential/);
      assert.doesNotMatch(error.message, /private-marker|pointme-test-|ENOENT/);
      return true;
    });
  }
  assert.equal(calls.length, 0);
});

test('one scoped POST and one GET return only matching outbound routes', async () => {
  const { search, calls } = mock([initialized(), stream()]);
  assert.deepEqual(await search(trip), { query: trip, routes });
  assert.equal(calls.length, 2);
  const [start, subscribe] = calls;
  assert.equal(start.url.href, 'https://api.point.me/api/initiateSearch');
  assert.equal(start.method, 'POST');
  assert.deepEqual(JSON.parse(start.body), {
    airlines: ['ALL'], arrivals: ['HAN'], cabins: ['ECONOMY'], currencies: ['USD'],
    departure_date: { flexibility: '0', when: '2099-10-25' }, departures: ['EWR'],
    max_stops: '5', passengers: '2', return_date: null,
  });
  assert.equal(subscribe.url.origin + subscribe.url.pathname, 'https://api.point.me/api/subscribeToSearch');
  assert.equal(subscribe.method, 'GET');
  assert.equal(subscribe.body, undefined);
  assert.deepEqual(Object.fromEntries(subscribe.url.searchParams), {
    directionality: 'outbound', searchKey: 'sample.key', fsrRequestId: '23', userSearchRequestId: 'sample-id',
  });
  const auth = { Authorization: 'Bearer fake-marker', 'X-Cobrand': 'default' };
  assert.deepEqual(start.headers, { ...auth, Accept: 'application/json', 'Content-Type': 'application/json' });
  assert.deepEqual(subscribe.headers, { ...auth, Accept: 'text/event-stream' });
  for (const call of calls) {
    assert.equal(call.credentials, 'omit');
    assert.equal(call.redirect, 'error');
  }
});

test('missing credentials cannot reach the network', async () => {
  const { search, calls } = mock([], async () => null);
  await assert.rejects(search(trip), /No dedicated API credential/);
  assert.equal(calls.length, 0);
});

test('rejects mismatched or missing stream IDs', async () => {
  for (const identity of [{ request_id: 24 }, { request_id: [23] }, {}]) {
    const { search, calls } = mock([initialized(), stream(identity)]);
    await assert.rejects(search(trip), /did not match/);
    assert.equal(calls.length, 2);
  }
});

test('auth failures, browser challenges and throttling stop either phase without retries or leaks', async () => {
  for (const [status, reason] of [[401, /authorization failed/], [403, /browser check/],
    [202, /browser check/], [405, /browser check/], [200, /browser check/], [429, /rate limited/]]) {
    for (const phase of [1, 2]) {
      const headers = status === 200 ? { 'x-amzn-waf-action': 'challenge' } : {};
      const failure = new Response('private-response', { status, headers });
      const { search, calls } = mock(phase === 1 ? [failure] : [initialized(), failure]);
      await assert.rejects(search(trip), error => {
        assert.ok(error instanceof SearchError);
        assert.match(error.message, reason);
        assert.doesNotMatch(error.message, /fake-marker|private-response|sample\.key/);
        return true;
      });
      assert.equal(calls.length, phase);
    }
  }
});

test('invalid responses and transport errors cannot leak data', async () => {
  for (const failure of [
    new Response('private-response', { headers: { 'Content-Type': 'application/json' } }),
    Response.json({ ...ids, search_key: 'private-response&extra=1' }),
    () => { throw new Error('private-response'); },
  ]) {
    const { search, calls } = mock([failure]);
    await assert.rejects(search(trip), error => error instanceof SearchError &&
      !/private-response|fake-marker/.test(error.message));
    assert.equal(calls.length, 1);
  }
});

test('rejects concurrent work, propagates abort and releases the client afterward', async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers();
  const pending = ({ signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    started.resolve();
  });
  const { search, calls } = mock([initialized(), pending, initialized(), stream()]);
  const first = search(trip, controller.signal);
  await started.promise;
  await assert.rejects(search(trip), /in progress/);
  assert.equal(calls.length, 2);
  controller.abort(new Error('private-response'));
  await assert.rejects(first, /^Error: Search canceled\.$/);
  assert.deepEqual(await search(trip), { query: trip, routes });
  assert.equal(calls.length, 4);
});

test('zero stops reaches the API and invalid limits never start a search', async () => {
  const { search, calls } = mock([initialized(), stream()]);
  for (const maxStops of [-1, 1.5, 6, null, '2']) {
    await assert.rejects(search({ ...trip, maxStops }), /stops/);
  }
  assert.equal(calls.length, 0);
  await search({ ...trip, maxStops: 0 });
  assert.equal(JSON.parse(calls[0].body).max_stops, '0');
});
