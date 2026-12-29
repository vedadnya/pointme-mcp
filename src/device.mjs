import { setTimeout as sleep } from 'node:timers/promises';

const issuer = 'https://auth.point.me';
const grantType = 'urn:ietf:params:oauth:grant-type:device_code';
const maxDelay = 2 ** 31 - 1; // Larger Node timers fire almost immediately.
const expired = () => new Error('point.me sign-in expired. Start a new sign-in.');
const invalid = () => new Error('Invalid response from point.me sign-in.');
const positive = n => Number.isSafeInteger(n) && n > 0;
const graphic = (s, max) => typeof s === 'string' && s.length <= max && /^[!-~]+$/.test(s);

function checkCanceled(signal) {
  if (signal?.aborted) throw new Error('point.me sign-in canceled.');
}

async function post(fetchImpl, path, fields, timeoutMs, signal) {
  checkCanceled(signal);
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetchImpl(issuer + path, {
      method: 'POST', redirect: 'error', credentials: 'omit',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    });
    if (!/^application\/json(?:;|$)/i.test(response.headers.get('content-type'))) throw invalid();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      if ((bytes += chunk.length) > 65536) throw invalid();
      chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid();
    return { status: response.status, data };
  } catch {
    checkCanceled(signal);
    // Transport and JSON errors can contain credentials or private response data.
    throw new Error('Could not complete the point.me sign-in request.');
  }
}

/** OAuth device grant for a registered public client. The bearer token stays with the caller. */
export async function authorizeDevice({
  clientId, audience, scope, onPrompt, signal, fetchImpl = fetch, now = Date.now, wait = sleep, timeoutMs = 15000,
} = {}) {
  if (!graphic(clientId, 256) || !graphic(audience, 2048)) {
    throw new Error('Sign-in requires a registered point.me OAuth client ID and API audience.');
  }
  if (scope != null && (typeof scope !== 'string' || scope.length > 2048 ||
      scope.split(' ').some(s => !graphic(s, 256) || /["\\]/.test(s) || /^offline_access$/i.test(s)))) {
    throw new Error('Use approved OAuth scopes separated by spaces. Offline access is disabled.');
  }
  if (typeof onPrompt !== 'function' || !positive(timeoutMs) || timeoutMs > maxDelay) {
    throw new Error('A prompt handler and positive request timeout are required.');
  }

  const started = now();
  const { status, data: grant } = await post(fetchImpl, '/oauth/device/code', {
    client_id: clientId, audience, ...(scope ? { scope } : {}),
  }, timeoutMs, signal);
  checkCanceled(signal);
  if (status !== 200) throw new Error('point.me rejected device sign-in. Check client registration and API access.');
  const { device_code, user_code, verification_uri, expires_in, interval = 5 } = grant;
  if (grant.error || verification_uri !== issuer + '/activate' ||
      !graphic(device_code, 4096) || !graphic(user_code, 32) || !/^[a-zA-Z0-9-]+$/.test(user_code) ||
      device_code === user_code || !positive(expires_in) || expires_in * 1000 > maxDelay || !positive(interval)) {
    throw invalid();
  }
  const deadline = started + expires_in * 1000;
  let delay = interval * 1000;
  if (now() + delay >= deadline) throw expired();
  try {
    await onPrompt({ verificationUri: verification_uri, userCode: user_code });
  } catch {
    checkCanceled(signal);
    throw new Error('Could not display the point.me sign-in instructions.');
  }

  // RFC 8628 counts each interval from the previous response, including after slow_down.
  while (now() + delay < deadline) {
    try {
      await wait(delay, undefined, { signal });
    } catch {
      checkCanceled(signal);
      throw new Error('Could not wait for point.me sign-in.');
    }
    checkCanceled(signal);
    const sent = now();
    if (sent >= deadline) break;
    const { status, data } = await post(fetchImpl, '/oauth/token', {
      grant_type: grantType, client_id: clientId, device_code,
    }, Math.min(timeoutMs, deadline - sent), signal);
    checkCanceled(signal);
    if (now() >= deadline) break;
    if (status === 200) {
      if (data.error || !positive(data.expires_in)) throw invalid();
      const expiresAt = sent + data.expires_in * 1000;
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= now() ||
          typeof data.token_type !== 'string' || data.token_type.toLowerCase() !== 'bearer' ||
          !graphic(data.access_token, 16384) || !/^[a-zA-Z0-9._~+/-]+=*$/.test(data.access_token)) throw invalid();
      return { accessToken: data.access_token, expiresAt };
    }
    if (![400, 403, 429].includes(status)) throw invalid();
    if (data.error === 'slow_down') delay += 5000;
    else if (data.error === 'expired_token') break;
    else if (data.error === 'access_denied') throw new Error('point.me sign-in was denied.');
    else if (data.error !== 'authorization_pending' || status === 429) throw invalid();
  }
  throw expired();
}
