import { readFile, writeFile } from 'node:fs/promises';

// Make a single-file copy for sharing without a checkout or web server.
const read = path => readFile(new URL('../' + path, import.meta.url));
const source = (await read('CONNECT.html')).toString();
// Both the hosted page and the download must work without a separate image request.
let guide = source;
for (const name of ['workflow', 'workflow-mobile']) {
  const diagram = (await read('docs/' + name + '.svg')).toString('base64');
  const slot = new RegExp('(id="' + name + '" src(?:set)?="data:image/svg[+]xml;base64,)[^"]*');
  if (!slot.test(guide)) throw new Error('Missing ' + name + ' image in CONNECT.html.');
  guide = guide.replace(slot, (_, prefix) => prefix + diagram);
}
if (guide !== source) await writeFile(new URL('../CONNECT.html', import.meta.url), guide);
const archive = await read('dist/pointme-mcp.mcpb');
const link = 'dist/pointme-mcp.mcpb';
if (guide.split(link).length !== 2) throw new Error('Expected one local installer link in CONNECT.html.');
const output = guide.replace(link, 'data:application/octet-stream;base64,' + archive.toString('base64'));
await writeFile(new URL('../dist/Award-Flight-Planner.html', import.meta.url), output);
