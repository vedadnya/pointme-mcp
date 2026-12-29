import assert from 'node:assert/strict';
import test from 'node:test';
import { readSearchStream } from '../src/stream.mjs';

const encode = text => new TextEncoder().encode(text);
const search = 'event: SEARCH\ndata: {"request_id":123,"routes":[]}\n\n';
const complete = 'event: COMPLETE\ndata: {"type":"SEARCH"}\n\n';
const read = text => readSearchStream(new Response(text).body);

test('handles split UTF-8, CRLF, comments and multiline snapshots, then cancels', async () => {
  const bytes = encode(': comment\n\n' + search + 'event: HEARTBEAT\ndata: "now"\n\n' +
    'id: 42\r\nevent:SEARCH\r\ndata: {"request_id":123,\r\ndata: "routes":["東京"]}\r\n\r\n' + complete);
  let i = 0;
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) {
      if (i < bytes.length) controller.enqueue(bytes.subarray(i, ++i));
      else controller.error(new Error('Unexpected read past completion'));
    },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 });
  assert.deepEqual(await readSearchStream(stream), { request_id: 123, routes: ['東京'] });
  assert.equal(cancelled, true);
  assert.equal(stream.locked, false);
});

test('accepts a completed search with no routes', async () => {
  assert.deepEqual(await read(search + complete), { request_id: 123, routes: [] });
});

test('rejects incomplete, failed, or malformed searches without leaking data', async () => {
  for (const text of [
    '', complete, search, search + complete.trimEnd(), search + complete.replace('SEARCH', 'OTHER'),
    search + 'event: ERROR\ndata: private\n\n' + complete,
    search + 'event: SEARCH\ndata: private\n\n' + complete,
    'event: SEARCH\ndata: {"routes":{}}\n\n' + complete,
  ]) {
    await assert.rejects(read(text), /^Error: (Invalid, oversized or failed award search stream|Award search ended before completion)\.$/);
  }
  const broken = new ReadableStream({ start(c) { c.error(new Error('private')); } });
  await assert.rejects(readSearchStream(broken), /^Error: Invalid, oversized or failed award search stream\.$/);
});

test('rejects streams over 32 MiB before decoding', async () => {
  const huge = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(32 * 1024 * 1024 + 1)); c.close(); } });
  await assert.rejects(readSearchStream(huge), /oversized/);
});
