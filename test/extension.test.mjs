import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { buildExtension } from '../scripts/build-extension.mjs';

test('desktop archive runs outside the checkout and exposes only the advertised offline tools', async t => {
  const files = unzipSync(await buildExtension());
  const manifest = JSON.parse(strFromU8(files['manifest.json']));
  assert.deepEqual(Object.keys(files).sort(), ['THIRD_PARTY_NOTICES.txt', 'icon.png', 'manifest.json', 'server/index.js']);
  assert.equal(manifest.server.mcp_config.command, 'node');
  assert.equal(manifest.server.mcp_config.args[0], '${__dirname}/' + manifest.server.entry_point);
  assert.doesNotMatch(strFromU8(files[manifest.server.entry_point]), /api\.point\.me|POINTME_API_TOKEN/);
  const notices = strFromU8(files['THIRD_PARTY_NOTICES.txt']);
  assert.match(notices, /@modelcontextprotocol\/sdk/);
  assert.match(notices, /Phosphor/i);

  const dir = await mkdtemp(join(tmpdir(), 'award planner '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'server'));
  for (const [name, data] of Object.entries(files)) await writeFile(join(dir, name), data);
  const client = new Client({ name: 'extension-test', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, cwd: dir,
    args: manifest.server.mcp_config.args.map(arg => arg.replace('${__dirname}', dir)),
  }));
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), manifest.tools.map(tool => tool.name));
  assert.deepEqual(tools.map(tool => tool.name), ['plan_search', 'compare_awards']);
  const plan = await client.callTool({ name: 'plan_search', arguments: {
    date: '2027-10-15', origins: ['SFO'], destinations: ['HND', 'NRT'], flexDays: 5,
  } });
  assert.equal(plan.structuredContent.count, 22);
  const comparison = await client.callTool({ name: 'compare_awards', arguments: {
    offers: [{ label: 'Flight B', program: 'Sample Club', miles: 44000, cashUSD: 13 }],
    sortBy: 'value', centsPerPoint: 1.5,
  } });
  assert.equal(comparison.structuredContent.results[0].estimatedTotalUSD, 673);
});
