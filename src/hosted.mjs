// Optional, anonymous connector for a TLS-terminating web host. No account tools.
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer as httpServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer } from './tools.mjs';

const MAX_BODY = 256 * 1024;

async function readBody(req, res) {
  const tooLarge = () => {
    res.writeHead(413, { Connection: 'close' }).end();
  };
  if (Number(req.headers['content-length']) > MAX_BODY) return tooLarge();
  let size = 0;
  const parts = [];
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    size += part.length;
    if (size > MAX_BODY) return tooLarge();
    parts.push(part);
  }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // Keep malformed input out of responses and logs.
  }
  res.writeHead(400).end();
}

export function makeHostedServer(publicHost = '') {
  if (publicHost && (publicHost.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(publicHost))) {
    throw new Error('Set POINTME_PUBLIC_HOST to the public DNS name only.');
  }
  const hostname = publicHost.toLowerCase();
  const server = httpServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const expected = hostname || '127.0.0.1:' + req.socket.localPort;
    const origin = (hostname ? 'https://' : 'http://') + expected;
    const host = req.headers.host?.toLowerCase();
    if (req.headersDistinct.host?.length !== 1 ||
        (host !== expected && !(hostname && host === expected + ':443')) ||
        (req.headers.origin !== undefined && req.headers.origin !== origin)) {
      return res.writeHead(403).end();
    }
    if (req.url === '/healthz' && req.method === 'GET') {
      return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
    }
    if (req.url === '/' && req.method === 'GET') {
      try {
        const guide = await readFile(new URL('../CONNECT.html', import.meta.url));
        return res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': "default-src 'none'; img-src data:; script-src 'unsafe-inline'; " +
            "style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        }).end(guide);
      } catch {
        return res.writeHead(500).end();
      }
    }
    if (req.url !== '/mcp') return res.writeHead(404).end();
    if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return res.writeHead(415).end();
    }

    try {
      const message = await readBody(req, res);
      if (!message) return;
      const mcp = createServer({ offlineOnly: true });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined, enableJsonResponse: true,
      });
      res.once('close', () => mcp.close().catch(() => {}));
      await mcp.connect(transport);
      await transport.handleRequest(req, res, message);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.maxConnections = 64;
  return server;
}

export async function startHosted(env = process.env) {
  const host = env.POINTME_PUBLIC_HOST || env.RENDER_EXTERNAL_HOSTNAME || '';
  const port = env.PORT ?? '10000';
  if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) throw new Error('Invalid PORT.');
  const server = makeHostedServer(host);
  server.listen(Number(port), host ? '0.0.0.0' : '127.0.0.1');
  await once(server, 'listening');
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await startHosted();
    console.error('Planning and comparison connector ready on /mcp.');
  } catch {
    console.error('Cannot start connector. Check the public hostname and PORT.');
    process.exitCode = 1;
  }
}
