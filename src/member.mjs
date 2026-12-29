import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { createServer } from './tools.mjs';
import { createBalanceClient, createClient, SearchError } from './client.mjs';
import { authorizeDevice } from './device.mjs';
import { localSession } from './session.mjs';

async function openActivation({ userCode }) {
  // The URL is constructed locally, never supplied by a model or a tool argument.
  if (!/^[a-zA-Z0-9-]{1,32}$/.test(userCode)) throw new Error('Invalid activation code.');
  const url = 'https://auth.point.me/activate?user_code=' + encodeURIComponent(userCode);
  const [file, ...args] = process.platform === 'darwin' ? ['/usr/bin/open', url] :
    process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url] :
    ['xdg-open', url];
  await promisify(execFile)(file, args, { timeout: 10000, windowsHide: true });
}

const reply = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });

// Desktop only. Each installation uses its own OS account and the publisher's public app ID.
// Neither a remote server's bearer credential nor an unrelated shell token can be used here.
export function createMemberServer({
  app, session = localSession(), open = openActivation, authorize = authorizeDevice, fetchImpl,
} = {}) {
  if (!app?.clientId || !app?.audience) throw new Error('Missing registration for the point.me app.');
  let pending, disconnecting = false;
  let lifetime = new AbortController();
  const memberStatus = async () => ({
    signIn: disconnecting ? 'disconnecting' : pending ? 'pending' : await session.read() ? 'session available' : 'sign-in required',
    accessCheck: 'Local state only. Plan and search permissions unverified.',
    savedPrograms: 'Partial balances only via pointme_balance. Access unverified.', datesPerRequest: 1,
  });
  const memberClient = {
    fetchImpl,
    getToken: async () => {
      const token = !disconnecting && await session.read();
      if (!token || disconnecting) throw new SearchError('Sign in with connect_pointme to access your account.');
      return token;
    },
  };
  const runSearch = createClient(memberClient);
  const runBalance = createBalanceClient(memberClient);
  const withSession = async (signal, run) => {
    const active = AbortSignal.any([lifetime.signal, signal]);
    const result = await run(active);
    if (active.aborted) throw new SearchError('Account request canceled.');
    return result;
  };
  const server = createServer({
    memberStatus,
    search: (args, signal) => withSession(signal, active => runSearch(args, active)),
    readBalance: signal => withSession(signal, runBalance),
  });
  server.registerTool('connect_pointme', {
    title: 'Sign in to point.me',
    description: 'Only on explicit user request. Opens point.me in the local browser for approval. Never request a password, code or token in chat.',
    inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async (_, { signal }) => {
    if (disconnecting || pending) return reply('A sign-in change is already in progress.', true);
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal]);
    // Return only a status. Nothing from the authorization response reaches the model.
    const work = (async () => {
      if (await session.read()) return reply('A local session exists. Disconnect before switching accounts.');
      const grant = await authorize({
        clientId: app.clientId, audience: app.audience, scope: app.scope,
        onPrompt: open, signal: combined,
      });
      if (combined.aborted) return reply('Sign-in canceled.', true);
      await session.save(grant);
      if (combined.aborted) {
        await session.clear();
        return reply('Sign-in canceled.', true);
      }
      return reply('Signed in locally. Search permissions and subscription features remain unverified.');
    })().catch(() => reply(combined.aborted ? 'Sign-in canceled.' :
      'Could not finish point.me sign-in. Check the app registration and browser approval.', true));
    pending = { controller, work };
    try { return await work; } finally { pending = undefined; }
  });

  server.registerTool('disconnect_pointme', {
    title: 'Disconnect point.me',
    description: 'On explicit request, cancel pending sign-in and delete the local session. Leaves the subscription unchanged.',
    inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async () => {
    if (disconnecting) return reply('A disconnect is already in progress.');
    disconnecting = true;
    try {
      lifetime.abort();
      pending?.controller.abort();
      await pending?.work;
      await session.clear();
      return reply('Local session removed.');
    } catch { return reply('Could not remove the local session.', true); }
    finally { lifetime = new AbortController(); disconnecting = false; }
  });
  const onclose = server.server.onclose;
  server.server.onclose = () => {
    lifetime.abort();
    pending?.controller.abort();
    onclose?.call(server.server);
  };
  return server;
}
