import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { authorizeDevice } from '../src/device.mjs';

const grant = {
  verification_uri: 'https://auth.point.me/activate', user_code: 'TEST-JKLM',
  verification_uri_complete: 'https://other.example/private-url',
  device_code: 'private-grant', expires_in: 120, interval: 3,
};
const token = {
  access_token: 'private-token', expires_in: 600, token_type: 'Bearer',
  id_token: 'private-id', refresh_token: 'private-refresh',
};
const failure = (error, status = 403) => Response.json({ error, error_description: 'private-details' }, { status });

function mock(...responses) {
  let clock = 100000;
  const prompts = [], requests = [], delays = [];
  const login = options => authorizeDevice({
    clientId: 'test-app', audience: 'https://api.example/', onPrompt: prompt => prompts.push(prompt),
    now: () => clock,
    wait: async delay => { delays.push(delay); clock += delay; },
    fetchImpl: async (url, options) => {
      requests.push({ url, ...options });
      const reply = responses.shift();
      if (reply instanceof Error) throw reply;
      return reply instanceof Response ? reply : Response.json(reply);
    },
    ...options,
  });
  return { login, requests, prompts, delays };
}

test('device grant requires client registration, approved scopes and a positive timeout before any requests', async () => {
  const { login, requests } = mock();
  for (const options of [
    { clientId: undefined }, { audience: ' ' }, { scope: 'read:flights offline_access' },
    { scope: 'offline_access' }, { scope: 'line\nbreak' }, { onPrompt: null },
    { timeoutMs: 0 }, { timeoutMs: -1 }, { timeoutMs: Infinity },
  ]) await assert.rejects(login(options));
  assert.equal(requests.length, 0);
});

test('device grant sends only the public code to the user and polls with persistent backoff', async () => {
  const pending = () => failure('authorization_pending');
  const { login, prompts, requests, delays } = mock(grant, pending(), failure('slow_down', 429), pending(), token);
  assert.deepEqual(await login({ scope: 'read:trips read:accounts' }), { accessToken: 'private-token', expiresAt: 722000 });
  assert.deepEqual(prompts, [{ verificationUri: grant.verification_uri, userCode: 'TEST-JKLM' }]);
  assert.deepEqual(delays, [3000, 3000, 8000, 8000]);
  assert.equal(requests.length, 5);
  for (const [i, req] of requests.entries()) {
    assert.equal(req.url, 'https://auth.point.me' + (i ? '/oauth/token' : '/oauth/device/code'));
    assert.equal(req.method, 'POST');
    assert.equal(req.credentials, 'omit');
    assert.equal(req.redirect, 'error');
    assert.ok(req.signal instanceof AbortSignal);
    assert.deepEqual(Object.fromEntries(req.body), i ? {
      client_id: 'test-app', grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: 'private-grant',
    } : { client_id: 'test-app', audience: 'https://api.example/', scope: 'read:trips read:accounts' });
  }
});

test('device grant rejects unsafe instructions before displaying or polling', async () => {
  for (const fields of [
    ...['https://auth.point.me@other.example/activate', 'https://private-id@auth.point.me/activate',
      'https://auth.point.me/activate?private=1', 'https://auth.point.me/activate#private',
      'http://auth.point.me/activate', 'https://auth.point.me/other'].map(verification_uri => ({ verification_uri })),
    { user_code: 'line\nfeed' }, { user_code: 'private-grant' }, { device_code: '' },
    { interval: 0 }, { interval: -1 }, { expires_in: 0 }, { expires_in: '90' },
  ]) {
    const { login, requests, prompts } = mock({ ...grant, ...fields });
    await assert.rejects(login(), /Invalid response/);
    assert.equal(requests.length, 1);
    assert.equal(prompts.length, 0);
  }
});

test('default polling waits five seconds and stops before the grant expires', async () => {
  const { login, requests, delays } = mock({ ...grant, interval: undefined, expires_in: 10 },
    failure('authorization_pending', 400), token);
  await assert.rejects(login(), /expired/);
  assert.deepEqual(delays, [5000]);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].body.has('scope'), false);
});

test('canceling a poll delay stops sign-in immediately without leaking the abort reason', { timeout: 1000 }, async () => {
  const { login, requests } = mock(grant, token);
  const controller = new AbortController();
  const waiting = Promise.withResolvers();
  const result = login({
    signal: controller.signal,
    wait: (...args) => {
      waiting.resolve();
      return sleep(...args);
    },
  });
  await waiting.promise;
  controller.abort(new Error('private-reason'));
  await assert.rejects(result, error => {
    assert.equal(error.message, 'point.me sign-in canceled.');
    assert.equal(error.cause, undefined);
    return true;
  });
  assert.equal(requests.length, 1);
  await assert.rejects(login({ signal: controller.signal }), /sign-in canceled/);
  assert.equal(requests.length, 1);
});

test('denials, expired grants and malformed replies stop polling without exposing sensitive data', async () => {
  for (const [reply, reason] of [
    [failure('access_denied'), /denied/], [failure('expired_token'), /expired/],
    [failure('private-message', 400), /Invalid/], [failure('authorization_pending', 500), /Invalid/],
    [new Error('private-network'), /sign-in request/], [new Response('private-text'), /sign-in request/],
    [{ ...token, token_type: 'Basic' }, /Invalid/], [{ ...token, access_token: 'private bad' }, /Invalid/],
    [{ ...token, expires_in: 0 }, /Invalid/], [{ ...token, expires_in: 1.5 }, /Invalid/],
  ]) {
    const { login, requests } = mock(grant, reply, token);
    await assert.rejects(login(), error => {
      assert.match(error.message, reason);
      assert.doesNotMatch(error.message, /private/);
      return true;
    });
    assert.equal(requests.length, 2);
  }
});
