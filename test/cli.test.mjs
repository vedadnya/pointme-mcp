import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const cli = fileURLToPath(new URL('../src/server.mjs', import.meta.url));
const example = fileURLToPath(new URL('../examples/awards.json', import.meta.url));

function run(args, input) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: tmpdir(), encoding: 'utf8', input, timeout: 10000,
    env: { ...process.env, POINTME_API_TOKEN: '', POINTME_API_TOKEN_FILE: '', POINTME_MCP_SECRET: '' },
  });
}

function read(args, input) {
  const result = run(args, input);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('generated config starts the actual server from a different working directory', async t => {
  const config = read(['config']).mcpServers.pointme;
  const client = new Client({ name: 'consumer', version: '1' });
  await client.connect(new StdioClientTransport({ ...config, cwd: tmpdir(), env: { POINTME_API_TOKEN: '' } }));
  t.after(() => client.close());
  const actual = await client.listTools();
  assert.equal(actual.tools.length, 5);
  assert.deepEqual(actual, read(['list']));
});

test('one-shot calls accept a JSON file, UTF-8 stdin or no arguments', () => {
  const { results } = read(['call', 'compare_awards', example]);
  assert.equal(results[0].estimatedTotalUSD, 673);
  const plan = read(['call', 'plan_search', '-'], JSON.stringify({
    origins: ['SFO'], destinations: ['NRT', 'HND'], date: '2027-10-15', flexDays: 5,
  }));
  assert.equal(plan.count, 22);
  assert.equal(read(['call', 'pointme_status']).credentialConfigured, false);
});

test('bad commands, invalid JSON, missing credentials and missing HTTP secret fail safely', () => {
  for (const [args, input] of [
    [['--http']], [['call', 'unknown']], [['call', 'plan_search', '-'], 'private-value'],
    [['call', 'plan_search', '-'], '{"private-value":"bad"}'],
    [['call', 'pointme_balance']],
    [['call', 'search_awards', '-'], '{"origin":"SFO","destination":"NRT","date":"2099-01-01"}'],
  ]) {
    const result = run(args, input);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.length > 0);
    assert.doesNotMatch(result.stderr, /private-value|node_modules/);
  }
});
