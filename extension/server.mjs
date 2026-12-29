import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from '../src/tools.mjs';

const server = createServer({ offlineOnly: true });
server.connect(new StdioServerTransport()).catch(() => {
  console.error('Could not start Award Flight Planner.');
  process.exitCode = 1;
});
