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
  if (response.status === 429) throw new SearchError('point.me rate limited this search. Stop and try later.');
  if ([403, 405, 202].includes(response.status) || response.headers.has('x-amzn-waf-action')) {
    throw new SearchError('point.me requires additional authorization or a browser check. Stopped without retrying.');
  }
  if (response.status !== 200) throw new SearchError('point.me returned HTTP ' + response.status + '. Search stopped.');
  if (response.headers.get('content-type')?.split(';')[0].toLowerCase().trim() !== type) {
    throw new SearchError('Unexpected response type. Check API compatibility and authorization.');
  }
}

async function readIdentifiers(response) {
  const parts = [];
  let size = 0;
  for await (const chunk of response.body) {
    if ((size += chunk.length) > 16384) throw new SearchError('Unexpected search initialization response.');
    parts.push(chunk);
  }
  const ids = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (![ids.search_key, ids.user_search_request_id].every(s => typeof s === 'string' && /^[a-zA-Z0-9._~-]{1,256}$/.test(s)) ||
      !Number.isSafeInteger(ids.fsr_request_id) || ids.fsr_request_id < 1) {
    throw new SearchError('Missing or invalid search identifiers.');
  }
  return ids;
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
