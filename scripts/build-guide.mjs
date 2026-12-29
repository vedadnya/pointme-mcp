import { readFile, writeFile } from 'node:fs/promises';

// Make a single-file copy for sharing without a checkout or web server.
const read = path => readFile(new URL('../' + path, import.meta.url));
const guide = (await read('CONNECT.html')).toString();
const archive = await read('dist/pointme-mcp.mcpb');
const link = 'dist/pointme-mcp.mcpb';
if (guide.split(link).length !== 2) throw new Error('Expected one local installer link in CONNECT.html.');
const output = guide.replace(link, 'data:application/octet-stream;base64,' + archive.toString('base64'));
await writeFile(new URL('../dist/Award-Flight-Planner.html', import.meta.url), output);
