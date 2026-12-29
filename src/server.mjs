#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import metadata from '../package.json' with { type: 'json' };

const usage = `pointme-mcp [--stdio]         Serve MCP on stdin and stdout (default)
pointme-mcp --http            Serve MCP on loopback using POINTME_MCP_SECRET
pointme-mcp config            Print a ready-to-merge stdio config for this machine
pointme-mcp list              Print available tools and JSON input schemas
pointme-mcp call NAME [FILE]  Run a tool with a JSON file, or use - to read stdin
pointme-mcp --version         Print the version`;

async function main([command = '--stdio', ...args]) {
  if (command !== 'call' && args.length) throw new Error(usage);
  switch (command) {
    case '--stdio': {
      const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
      const { createServer } = await import('./tools.mjs');
      await createServer().connect(new StdioServerTransport());
      return;
    }
    case '--http': {
      const { startHttp } = await import('./http.mjs');
      await startHttp();
      return;
    }
    case 'config': {
      const pointme = { command: process.execPath, args: [fileURLToPath(import.meta.url)] };
      console.log(JSON.stringify({ mcpServers: { pointme } }, null, 2));
      return;
    }
    case 'list':
    case 'call': {
      if (command === 'call' && (!args.length || args.length > 2)) throw new Error(usage);
      const { runCommand } = await import('./json.mjs');
      console.log(JSON.stringify(await runCommand(...args), null, 2));
      return;
    }
    case '--version': return console.log(metadata.version);
    case '--help':
    case '-h': return console.log(usage);
    default: throw new Error(usage);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.code === 'ERR_MODULE_NOT_FOUND'
    ? 'Missing dependencies. Run npm ci in the project directory.' : error.message);
  process.exitCode = 1;
}
