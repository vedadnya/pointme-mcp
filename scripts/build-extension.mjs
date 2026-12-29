import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { strToU8, zipSync } from 'fflate';
import manifest from '../extension/manifest.template.json' with { type: 'json' };
import pkg from '../package.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));

// Include the licenses of libraries whose code actually ships in the extension.
async function notices(inputs) {
  const packages = new Set();
  for (const input of Object.keys(inputs)) {
    const dir = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input)?.[1];
    if (dir) packages.add(dir);
  }
  const texts = [await readFile(join(root, 'extension', 'ICON-LICENSE.txt'), 'utf8')];
  for (const dir of [...packages].sort()) {
    const path = join(root, dir);
    const { name, version } = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
    texts.push(name + ' ' + version + '\n\n' + await readFile(join(path, 'LICENSE'), 'utf8'));
  }
  return texts.join('\n\n');
}

function validAudience(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  if (/^[A-Za-z0-9_.~-]+$/.test(value)) return true;
  return /^https:\/\/[a-zA-Z0-9.-]+(?::[0-9]+)?(?:\/[A-Za-z0-9_./~-]*)?$/.test(value) &&
    URL.canParse(value);
}

// This object goes into a distributed file. Only include public OAuth metadata.
function publicApp({ clientId, audience, scope } = {}) {
  if (typeof clientId !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(clientId)) {
    throw new Error('A registered public POINTME_OAUTH_CLIENT_ID is required for the member extension.');
  }
  if (!validAudience(audience)) {
    throw new Error('Set POINTME_OAUTH_AUDIENCE to the approved API identifier or HTTPS URL.');
  }
  if (scope !== undefined && (typeof scope !== 'string' || scope.length > 2048 ||
      scope.split(' ').some(s => !/^[A-Za-z0-9_.:/-]{1,256}$/.test(s) || /^offline_access$/i.test(s)))) {
    throw new Error('Invalid POINTME_OAUTH_SCOPE. Use space-separated scopes without offline_access.');
  }
  return { clientId, audience, ...(scope ? { scope } : {}) };
}

const memberManifest = {
  ...manifest,
  name: 'pointme-member',
  display_name: 'Award Flight Planner · Member',
  description: 'Plan award trips, compare fares and try experimental one-way searches with point.me.',
  long_description: 'Use connect_pointme to open auth.point.me in your browser and approve sign-in. Sign in again when the session expires. One-way search and partial reward balances are experimental. Full account totals and all saved programs are unavailable. This is an independent community project.',
  tools: [
    ...manifest.tools,
    { name: 'pointme_status', description: 'Check the local session status.' },
    { name: 'pointme_balance', description: 'Read a partial list of reward balances for the signed-in account.' },
    { name: 'search_awards', description: 'Try a one-way award search using your authorized point.me session.' },
    { name: 'connect_pointme', description: 'Start sign-in at auth.point.me in your browser.' },
    { name: 'disconnect_pointme', description: 'Remove the local point.me session.' },
  ],
  compatibility: { ...manifest.compatibility, runtimes: { node: '>=22.12.0' } },
};

export async function buildExtension({ memberApp } = {}) {
  const member = memberApp !== undefined;
  const descriptor = member ? memberManifest : manifest;
  const { outputFiles, metafile } = await build({
    absWorkingDir: root, entryPoints: [member ? 'extension/member.mjs' : 'extension/server.mjs'],
    platform: 'node', format: 'cjs', target: member ? 'node22.12' : 'node18',
    define: member ? { POINTME_PUBLIC_APP: JSON.stringify(publicApp(memberApp ?? {})) } : {},
    bundle: true, write: false, metafile: true, legalComments: 'inline',
    // Exclude the API client and credential reader from the offline installer.
    plugins: member ? [] : [{
      name: 'local-tools-only',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/client\.mjs$/ }, args => {
          if (args.resolveDir === join(root, 'src')) return { namespace: 'offline', path: 'client' };
        });
        builder.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
          contents: `
            export class SearchError extends Error {}
            export function credential() { return null; }
            export const createBalanceClient = createClient;
            export const createWalletClient = createClient;
            export function createClient() { return () => { throw new SearchError('Offline only.'); }; }
          `,
        }));
      },
    }],
  });
  const files = {
    'manifest.json': strToU8(JSON.stringify({ ...descriptor, version: pkg.version }, null, 2)),
    [descriptor.icon]: await readFile(join(root, 'extension', descriptor.icon)),
    [descriptor.server.entry_point]: outputFiles[0].contents,
    'THIRD_PARTY_NOTICES.txt': strToU8(await notices(Object.values(metafile.outputs)[0].inputs)),
  };
  return zipSync(files, { level: 9, mtime: new Date(1980, 0, 1) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const member = process.argv[2] === '--member';
  if (process.argv.length !== (member ? 3 : 2)) throw new Error('Usage: node scripts/build-extension.mjs [--member]');
  const data = await buildExtension(member ? { memberApp: {
    clientId: process.env.POINTME_OAUTH_CLIENT_ID,
    audience: process.env.POINTME_OAUTH_AUDIENCE,
    scope: process.env.POINTME_OAUTH_SCOPE,
  } } : {});
  const filename = member ? 'pointme-member.mcpb' : 'pointme-mcp.mcpb';
  await mkdir(join(root, 'dist'), { recursive: true });
  await writeFile(join(root, 'dist', filename), data);
  console.log('Built dist/' + filename + ' (' + Math.ceil(data.length / 1024) + ' KiB)');
}
