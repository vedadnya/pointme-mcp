import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMemberServer } from '../src/member.mjs';

// The publisher supplies public app metadata at build time. Each member signs in separately.
const server = createMemberServer({ app: POINTME_PUBLIC_APP });
server.connect(new StdioServerTransport()).catch(() => {
  console.error('Could not start Award Flight Planner Member.');
  process.exitCode = 1;
});
