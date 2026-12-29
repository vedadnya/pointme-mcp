import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { makeHttpServer, startHttp } from '../src/http.mjs';

const secret = 'test-only'.repeat(5);
const authorization = 'Bearer ' + secret;
const identity = { name: 'test', version: '1.0.0' };

async function listen(t, factory) {
  const server = makeHttpServer(factory, secret);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return new URL(`http://127.0.0.1:${server.address().port}/mcp`);
}

test('HTTP transport requires a separate URL-safe secret', () => {
  for (const value of [undefined, '', 'a'.repeat(31), 'a'.repeat(513), secret + ' ']) {
    assert.throws(() => makeHttpServer(null, value), /POINTME_MCP_SECRET/);
  }
});

test('invalid port inputs and missing HTTP secret fail safely before startup', async () => {
  for (const value of ['', '0', '65536', '-1', '1.5', '1e3', ' 123', '123abc']) {
    await assert.rejects(startHttp({ POINTME_MCP_PORT: value, POINTME_MCP_SECRET: secret }), /POINTME_MCP_PORT/);
  }
  await assert.rejects(startHttp({ POINTME_API_TOKEN: secret }), /POINTME_MCP_SECRET/);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/http.mjs', import.meta.url))], {
    env: { ...process.env, POINTME_MCP_SECRET: secret, POINTME_MCP_PORT: 'invalid' },
    encoding: 'utf8', timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /POINTME_MCP_PORT/);
  assert.ok(!result.stderr.includes(secret));
});

test('only the authenticated loopback client can reach the server', async t => {
  let calls = 0;
  const url = await listen(t, () => { calls++; throw new Error(secret); });
  for (const [headers, status, method = 'POST', path = '/mcp'] of [
    [{}, 401],
    [{ authorization: authorization.slice(0, -1) + 'x' }, 401],
    [{ authorization: [authorization, authorization] }, 401],
    [{ authorization, host: 'wrong.example' }, 403],
    [{ authorization, host: '127.0.0.1' }, 403],
    [{ authorization, host: `127.0.0.1.example:${url.port}`, 'x-forwarded-host': url.host }, 403],
    [{ authorization, origin: 'null' }, 403],
    [{ authorization, origin: url.origin }, 403],
    [{ authorization }, 405, 'GET'],
    [{ authorization }, 404, 'POST', '/mcp?query'],
    [{ authorization }, 500],
  ]) {
    const req = request(url, { headers, method, path });
    req.end();
    const [res] = await once(req, 'response');
    assert.equal(res.statusCode, status);
    assert.equal(res.headers['access-control-allow-origin'], undefined);
    let body = '';
    for await (const chunk of res) body += chunk;
    assert.equal(body, '');
  }
  assert.equal(calls, 1);
});

test('SDK initializes, lists and calls real tools over stateless HTTP on a custom port', async t => {
  const probe = makeHttpServer(null, secret);
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));

  const env = { POINTME_MCP_PORT: String(port), POINTME_MCP_SECRET: secret };
  const server = await startHttp(env);
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal(server.address().address, '127.0.0.1');
  assert.equal(server.address().port, port);
  await assert.rejects(startHttp(env), /Cannot listen on 127\.0\.0\.1/);
  const url = new URL(`http://127.0.0.1:${port}/mcp`);
  const client = new Client(identity);
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { authorization } },
  });
  try {
    await client.connect(transport);
    assert.equal(transport.sessionId, undefined);
    assert.ok((await client.listTools()).tools.some(tool => tool.name === 'plan_search'));
    const result = await client.callTool({ name: 'plan_search', arguments: {
      origins: ['SEA'], destinations: ['SFO'], date: '2099-01-01', flexDays: 1,
    } });
    assert.equal(result.structuredContent.count, 3);
  } finally {
    await client.close();
  }
});
