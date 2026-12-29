const MAX_BYTES = 32 * 1024 * 1024;

// Split only new bytes of text. An individual route snapshot can span many chunks.
async function* lines(body) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let partial = '';
  // Exiting early closes the ReadableStream iterator and cancels its reader.
  for await (const chunk of body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_BYTES) throw new Error();
    const text = decoder.decode(chunk, { stream: true });
    let start = 0;
    for (let end; (end = text.indexOf('\n', start)) !== -1; start = end + 1) {
      const line = partial + text.slice(start, end);
      partial = '';
      yield line.endsWith('\r') ? line.slice(0, -1) : line;
    }
    partial += text.slice(start);
  }
  decoder.decode();
  // SSE requires a blank line to dispatch the last event. Drop any fragment at EOF.
}

/** Accept only a complete search. SEARCH events replace the previous snapshot. */
export async function readSearchStream(body) {
  let latest;
  let event = '';
  let data = '';
  try {
    for await (const line of lines(body)) {
      if (line === '') {
        if (event === 'SEARCH') {
          latest = JSON.parse(data);
          if (!Array.isArray(latest?.routes)) throw new Error();
        } else if (event === 'COMPLETE') {
          if (!latest || JSON.parse(data)?.type !== 'SEARCH') throw new Error();
          return latest;
        } else if (event !== 'HEARTBEAT' && (event || data)) {
          throw new Error();
        }
        event = data = '';
      } else if (line.startsWith('event:')) {
        event = line.slice(6).replace(/^ /, '');
      } else if (line.startsWith('data:') || line === 'data') {
        data += line.slice(5).replace(/^ /, '') + '\n';
      }
      // Comments, IDs, retry hints and other unrecognized fields carry no results.
    }
  } catch {
    // Native parser and transport errors can include private response text or URLs.
    throw new Error('Invalid, oversized or failed award search stream.');
  }
  throw new Error('Award search ended before completion.');
}
