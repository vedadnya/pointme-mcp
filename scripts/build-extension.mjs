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

export async function buildExtension() {
  const { outputFiles, metafile } = await build({
    absWorkingDir: root, entryPoints: ['extension/server.mjs'],
    platform: 'node', format: 'cjs', target: 'node18',
    bundle: true, write: false, metafile: true, legalComments: 'inline',
    // Never ship the API client or credential file reader in a desktop installer.
    plugins: [{
      name: 'local-tools-only',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/client\.mjs$/ }, args => {
          if (args.resolveDir === join(root, 'src')) return { namespace: 'offline', path: 'client' };
        });
        builder.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
          contents: `
            export class SearchError extends Error {}
            export function credential() { return null; }
            export function createClient() { return () => { throw new SearchError('Offline only.'); }; }
          `,
        }));
      },
    }],
  });
  const files = {
    'manifest.json': strToU8(JSON.stringify({ ...manifest, version: pkg.version }, null, 2)),
    [manifest.icon]: await readFile(join(root, 'extension', manifest.icon)),
    [manifest.server.entry_point]: outputFiles[0].contents,
    'THIRD_PARTY_NOTICES.txt': strToU8(await notices(Object.values(metafile.outputs)[0].inputs)),
  };
  return zipSync(files, { level: 9, mtime: new Date(1980, 0, 1) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = await buildExtension();
  await mkdir(join(root, 'dist'), { recursive: true });
  await writeFile(join(root, 'dist', 'pointme-mcp.mcpb'), data);
  console.log('Built dist/pointme-mcp.mcpb (' + Math.ceil(data.length / 1024) + ' KiB)');
}
