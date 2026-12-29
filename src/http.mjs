import { createHash, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer as httpServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer as createMcpServer } from './tools.mjs';

const loopback = '127.0.0.1';
const digest = value => createHash('sha256').update(value).digest();

// This authenticates the local MCP client independently of the point.me API.
export function makeHttpServer(createServer, secret) {
  if (typeof secret !== 'string' || !/^[A-Za-z0-9._~-]{32,512}$/.test(secret)) {
    throw new Error('POINTME_MCP_SECRET must contain 32–512 URL-safe characters.');
  }
  const expected = digest(`Bearer ${secret}`);
  return httpServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { headers, headersDistinct, socket } = req;
    const exactHost = headers.host === `${loopback}:${socket.localPort}` ||
      (socket.localPort === 80 && headers.host === loopback);
    if (socket.remoteAddress !== loopback || socket.localAddress !== loopback ||
        headersDistinct.host?.length !== 1 || !exactHost || headers.origin !== undefined) {
      return res.writeHead(403).end();
    }
    if (req.url !== '/mcp') return res.writeHead(404).end();
    if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
    if (headersDistinct.authorization?.length !== 1 ||
        !timingSafeEqual(expected, digest(headers.authorization ?? ''))) {
      return res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
    }

    try {
      const server = createServer();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.once('close', () => server.close().catch(() => {}));
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
}

export async function startHttp(env = process.env) {
  const value = env.POINTME_MCP_PORT ?? '8787';
  if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > 65535) {
    throw new Error('POINTME_MCP_PORT must be a decimal port from 1 to 65535.');
  }
  const port = Number(value);
  const server = makeHttpServer(createMcpServer, env.POINTME_MCP_SECRET);
  try {
    server.listen(port, loopback);
    await once(server, 'listening');
  } catch {
    throw new Error(`Cannot listen on ${loopback}:${port}. Check permissions or choose another POINTME_MCP_PORT.`);
  }
  console.error(`MCP listening at http://${loopback}:${port}/mcp`);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await startHttp();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
