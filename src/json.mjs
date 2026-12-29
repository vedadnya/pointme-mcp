import { createReadStream } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from './tools.mjs';

async function input(path) {
  if (!path) return {};
  const stream = path === '-' ? process.stdin : createReadStream(path);
  const parts = [];
  let total = 0;
  try {
    for await (const part of stream) {
      total += part.length;
      if (total > 1024 * 1024) throw new Error();
      parts.push(part);
    }
    const value = JSON.parse(Buffer.concat(parts).toString('utf8').replace(/^\uFEFF/, ''));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // Parsing errors and filesystem paths can contain private input.
  }
  throw new Error('Provide a readable UTF-8 JSON object up to 1 MiB.');
}

// Use the actual MCP tool definitions and validation for one-shot JSON calls.
export async function runCommand(name, path) {
  const args = await input(path);
  const server = createServer();
  const client = new Client({ name: 'pointme-cli', version: '1.0.0' });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([server.connect(local), client.connect(remote)]);
    const { tools } = await client.listTools();
    if (name === undefined) return { tools };
    if (!tools.some(tool => tool.name === name)) throw new Error('Unknown tool. Use list to see available tools.');
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 105000 });
    if (result.isError) {
      const message = result.content[0]?.text;
      if (!message || message.includes('validation error') || message.startsWith('MCP error')) {
        throw new Error('Invalid tool input. Use list to check the JSON schema.');
      }
      throw new Error(message);
    }
    return result.structuredContent;
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
}
