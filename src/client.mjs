import { constants, open } from 'node:fs/promises';
import { readSearchStream } from './stream.mjs';
import { plan } from './plan.mjs';

const api = 'https://api.point.me/api/';
const maxTokenBytes = 16 * 1024;
export class SearchError extends Error {}

async function readTokenFile(path) {
  const file = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.size > maxTokenBytes) return null;
    // The extra byte detects a growing file. Reject partial reads during rotation.
    const data = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(data);
    return bytesRead === stat.size ? data.toString('utf8', 0, bytesRead) : null;
  } finally {
    await file.close();
  }
}

// An explicit value takes precedence even when malformed. Never fall back to another identity.
export async function credential(env = process.env) {
  let value = env.POINTME_API_TOKEN;
  if (value === undefined && env.POINTME_API_TOKEN_FILE) {
    try {
      value = await readTokenFile(env.POINTME_API_TOKEN_FILE);
    } catch { return null; }
  }
  if (typeof value !== 'string' || Buffer.byteLength(value) > maxTokenBytes) return null;
  const token = value.trim();
  return /^[A-Za-z0-9._~+/-]+=*$/.test(token) ? token : null;
}

function requireResponse(response, type) {
  if (response.status === 401) throw new SearchError('API authorization failed or expired. Check the local point.me API credential.');
  if (response.status === 429) throw new SearchError('point.me rate limited this request. Stop and try later.');
  if ([403, 405, 202].includes(response.status) || response.headers.has('x-amzn-waf-action')) {
    throw new SearchError('point.me requires additional authorization or a browser check. Stopped without retrying.');
  }
  if (response.status !== 200) throw new SearchError('point.me returned HTTP ' + response.status + '. Request stopped.');
  if (response.headers.get('content-type')?.split(';')[0].toLowerCase().trim() !== type) {
    throw new SearchError('Unexpected response type. Check API compatibility and authorization.');
  }
}

async function readJson(response, maxBytes) {
  const parts = [];
  let size = 0;
  for await (const chunk of response.body) {
    if ((size += chunk.byteLength) > maxBytes) throw new SearchError('Unexpectedly large point.me response.');
    parts.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)));
}

async function readIdentifiers(response) {
  const ids = await readJson(response, 16384);
  if (![ids.search_key, ids.user_search_request_id].every(s => typeof s === 'string' && /^[a-zA-Z0-9._~-]{1,256}$/.test(s)) ||
      !Number.isSafeInteger(ids.fsr_request_id) || ids.fsr_request_id < 1) {
    throw new SearchError('Missing or invalid search identifiers.');
  }
  return ids;
}

function summarizeBalances(rows) {
  const invalid = () => new SearchError('Unexpected reward balance data. No subtotal returned.');
  if (!Array.isArray(rows)) throw invalid();
  let hundredths = 0;
  const programs = rows.map(row => {
    const { program_name: program, reward_type: kind, points } = row ?? {};
    if (typeof program !== 'string' || !program.trim() || program.length > 128 ||
        /[\u0000-\u001f\u007f]/.test(program) || typeof kind !== 'string' ||
        !/^[A-Z][A-Z0-9_]{0,63}$/.test(kind) || !Number.isFinite(points)) throw invalid();
    // Keep negative adjustments and avoid floating-point accumulation across programs.
    const units = Math.round(points * 100);
    if (!Number.isSafeInteger(units) || units / 100 !== points) throw invalid();
    hundredths += units;
    if (!Number.isSafeInteger(hundredths)) throw invalid();
    return { program: program.trim(), kind, points };
  });
  return {
    programs, recordCount: programs.length, subtotalPoints: hundredths / 100, coverage: 'partial',
    notice: 'This subset cannot establish the full point.me total or connected-account count. ' +
      'Points from different programs cannot be pooled based on this subtotal.',
  };
}

export function createBalanceClient({ fetchImpl = fetch, getToken = credential, timeoutMs = 15000 } = {}) {
  return async function readBalance(signal) {
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(timeoutMs);
    const abort = AbortSignal.any([controller.signal, timeout, ...(signal ? [signal] : [])]);
    try {
      abort.throwIfAborted();
      const token = await getToken();
      abort.throwIfAborted();
      if (!token) throw new SearchError('No dedicated API credential or usable member session. Check local sign-in and authorization.');
      const response = await fetchImpl(api + 'users/current/rewardBalances', {
        method: 'GET', redirect: 'error', credentials: 'omit', signal: abort, cache: 'no-store',
        headers: { Authorization: 'Bearer ' + token, 'X-Cobrand': 'default', Accept: 'application/json' },
      });
      requireResponse(response, 'application/json');
      const rows = await readJson(response, 512 * 1024);
      abort.throwIfAborted();
      return summarizeBalances(rows);
    } catch (error) {
      if (signal?.aborted) throw new SearchError('Balance request canceled.');
      if (timeout.aborted) throw new SearchError('Balance request timed out.');
      if (error instanceof SearchError) throw error;
      throw new SearchError('Could not read point.me reward balances. Check network, access, and API format.');
    } finally {
      controller.abort();
    }
  };
}

export function createClient({ fetchImpl = fetch, getToken = credential, timeoutMs = 90000 } = {}) {
  let busy = false;
  return async function search(input, signal) {
    const [query] = plan({ origins: [input.origin], destinations: [input.destination],
      date: input.date, passengers: input.passengers, cabin: input.cabin });
    const maxStops = input.maxStops === undefined ? 5 : input.maxStops;
    if (!Number.isInteger(maxStops) || maxStops < 0 || maxStops > 5) {
      throw new SearchError('Choose a maximum of zero to five stops.');
    }
    if (busy) throw new SearchError('A point.me search is in progress. Wait until it completes.');
    if (query.date < new Date().toISOString().slice(0, 10)) throw new SearchError('Choose a future departure date.');
    busy = true;
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(timeoutMs);
    const abort = AbortSignal.any([controller.signal, timeout, ...(signal ? [signal] : [])]);
    try {
      const token = await getToken();
      if (!token) throw new SearchError('No dedicated API credential or usable member session. Check local sign-in and authorization. Never send browser credentials in chat.');
      const headers = { Authorization: 'Bearer ' + token, 'X-Cobrand': 'default' };
      const options = { redirect: 'error', credentials: 'omit', signal: abort };
      const init = await fetchImpl(api + 'initiateSearch', {
        ...options, method: 'POST',
        headers: { ...headers, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          airlines: ['ALL'], arrivals: [query.destination], cabins: [query.cabin.toUpperCase()],
          currencies: ['USD'], departure_date: { flexibility: '0', when: query.date },
          departures: [query.origin], max_stops: String(maxStops), passengers: String(query.passengers), return_date: null,
        }),
      });
      requireResponse(init, 'application/json');
      const ids = await readIdentifiers(init);
      const url = new URL('subscribeToSearch', api);
      url.search = new URLSearchParams({ directionality: 'outbound', searchKey: ids.search_key,
        fsrRequestId: String(ids.fsr_request_id), userSearchRequestId: ids.user_search_request_id });
      const result = await fetchImpl(url, { ...options, method: 'GET',
        headers: { ...headers, Accept: 'text/event-stream' } });
      requireResponse(result, 'text/event-stream');
      const data = await readSearchStream(result.body);
      if (data.request_id !== ids.fsr_request_id && data.request_id !== String(ids.fsr_request_id)) {
        throw new SearchError('Result did not match this search.');
      }
      return { query, routes: data.routes };
    } catch (error) {
      if (error instanceof SearchError) throw error;
      if (timeout.aborted) throw new SearchError('Search timed out. No incomplete results returned.');
      if (signal?.aborted) throw new SearchError('Search canceled.');
      throw new SearchError('Could not complete the point.me request. Check network, access, and API format.');
    } finally {
      controller.abort();
      busy = false;
    }
  };
}

// The full wallet uses a separate origin. Only accept a transport already authorized
// for this member and origin. Never forward the search bearer or accept caller IDs.
export function createWalletClient({ walletFetch, timeoutMs = 15000 } = {}) {
  if (typeof walletFetch !== 'function') throw new TypeError('A member-scoped point.me wallet transport is required.');
  const base = 'https://www.point.me/api/users/';
  return async function readWallet(signal) {
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(timeoutMs);
    const abort = AbortSignal.any([controller.signal, timeout, ...(signal ? [signal] : [])]);
    const read = async path => {
      abort.throwIfAborted();
      const response = await walletFetch(base + path, {
        method: 'GET', redirect: 'error', signal: abort, cache: 'no-store',
        credentials: 'same-origin', headers: { Accept: 'application/json' },
      });
      requireResponse(response, 'application/json');
      const data = await readJson(response, 2 * 1024 * 1024);
      abort.throwIfAborted();
      return data;
    };
    try {
      const { user } = await read('with-search-app-data');
      if (typeof user?.id !== 'string' ||
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(user.id)) {
        throw new SearchError('Could not verify the current point.me account.');
      }
      const wallet = await read('wallet?' + new URLSearchParams({ userId: user.id }));
      const { summarizeWallet } = await import('./wallet.mjs');
      abort.throwIfAborted();
      const summary = summarizeWallet(wallet);
      const plan = user.latestActiveSubscription?.plan?.name;
      return {
        ...summary,
        ...(typeof plan === 'string' && /^[a-zA-Z -]{1,56}$/.test(plan) ? { plan } : {}),
        liveSearchListed: Array.isArray(user.entitlements) && user.entitlements.includes('live-search'),
        searchAccess: 'A listed entitlement does not verify connector access to flight searches.',
      };
    } catch (error) {
      if (signal?.aborted) throw new SearchError('Wallet request canceled.');
      if (timeout.aborted) throw new SearchError('Wallet request timed out.');
      if (error instanceof SearchError) throw error;
      throw new SearchError('Could not verify the point.me wallet for this session.');
    } finally { controller.abort(); }
  };
}
