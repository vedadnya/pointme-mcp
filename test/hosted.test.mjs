import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { makeHostedServer, startHosted } from '../src/hosted.mjs';

async function listen(t, host) {
  const server = makeHostedServer(host);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return new URL('http://127.0.0.1:' + server.address().port + '/mcp');
}

test('an anonymous SDK client can use both public tools but cannot access accounts', async t => {
  const url = await listen(t);
  const client = new Client({ name: 'connector-test', version: '1' });
  try {
    await client.connect(new StreamableHTTPClientTransport(url));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name).sort(), ['compare_awards', 'plan_search']);
    assert.ok(tools.every(tool => tool.annotations.readOnlyHint && !tool.annotations.openWorldHint));
    const call = (name, args) => client.callTool({ name, arguments: args });
    const plan = await call('plan_search', {
      origins: ['SFO'], destinations: ['HND', 'NRT'], date: '2027-10-15', flexDays: 5,
    });
    assert.equal(plan.structuredContent.count, 22);
    const comparison = await call('compare_awards', {
      offers: [{ label: 'Example', program: 'Program', miles: 40000, cashUSD: 3 }], passengers: 2,
    });
    assert.equal(comparison.structuredContent.results[0].totalCashUSD, 6);
    for (const privateTool of ['pointme_status', 'pointme_balance', 'search_awards']) {
      const unavailable = await call(privateTool, {});
      assert.equal(unavailable.isError, true);
      assert.match(unavailable.content[0].text, /not found/);
    }
  } finally {
    await client.close();
  }
});

test('serves the static setup guide and a separate plain health check', async t => {
  const url = await listen(t);
  const guide = await fetch(new URL('/', url));
  assert.equal(guide.status, 200);
  assert.match(guide.headers.get('content-type'), /^text\/html/);
  assert.match(guide.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(await guide.text(), await readFile(new URL('../CONNECT.html', import.meta.url), 'utf8'));
  const check = await fetch(new URL('/healthz', url));
  assert.equal(check.status, 200);
  assert.equal(await check.text(), 'ok');
  const options = { method: 'POST', headers: { 'Content-Type': 'application/json' } };
  for (const [status, path, requestOptions] of [
    [404, '/mcp?query=foo', options],
    [405, '/mcp', {}],
    [415, '/mcp', { method: 'POST', body: '{}' }],
    [413, '/mcp', { ...options, body: 'x'.repeat(256 * 1024 + 1) }],
    [400, '/mcp', { ...options, body: 'private-value' }],
    [400, '/mcp', { ...options, body: '[]' }],
  ]) {
    const res = await fetch(new URL(path, url), requestOptions);
    assert.equal(res.status, status);
    assert.equal(await res.text(), '');
  }
});

test('public hostname accepts same-origin and backend requests only', async t => {
  const host = 'example.onrender.com';
  const url = await listen(t, host);
  for (const [headers, status] of [
    [{ host }, 200],
    [{ host: host + ':443', origin: 'https://' + host }, 200],
    [{ host, origin: 'https://other.example' }, 403],
    [{ host: 'wrong.example', 'x-forwarded-host': host }, 403],
    [{ host, origin: 'null' }, 403],
  ]) {
    const req = request(new URL('/healthz', url), { headers });
    req.end();
    const [response] = await once(req, 'response');
    response.resume();
    assert.equal(response.statusCode, status);
    assert.equal(response.headers['cache-control'], 'no-store');
  }
  await assert.rejects(startHosted({ PORT: '0' }), /Invalid PORT/);
  assert.throws(() => makeHostedServer('https://example.org/mcp'), /DNS name/);
});
