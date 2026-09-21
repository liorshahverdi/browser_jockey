import { MODEL, MODEL_CACHE } from './config.js';

export async function verifyModel(buffer) {
  if (buffer.byteLength !== MODEL.bytes) throw new Error(`Model size mismatch: expected ${MODEL.bytes} bytes.`);
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const hex = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  if (hex !== MODEL.sha256) throw new Error('Model checksum mismatch. Clear cache and retry.');
}

export async function loadModelBytes({ cacheModel, report }) {
  let cache;
  if (cacheModel && globalThis.caches) {
    try {
      cache = await caches.open(MODEL_CACHE);
      const hit = await cache.match(MODEL.url);
      if (hit) {
        report('verify', 'Checking cached model checksum…');
        const buffer = await hit.arrayBuffer();
        try {
          await verifyModel(buffer);
          return { buffer, cacheHit: true };
        } catch {
          await cache.delete(MODEL.url);
          report('download', 'Invalid cache removed; downloading verified model again.');
        }
      }
    } catch (error) {
      report('warning', `Model cache unavailable: ${error.message}. Using this session only.`);
      cache = null;
    }
  }
  report('download', 'Downloading 165.6 MB model. No audio is uploaded.', 0);
  const response = await fetch(MODEL.url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok || !response.body) throw new Error(`Model download failed (HTTP ${response.status}). Check network/CORS.`);
  // Bound memory even if the host sends a malformed response; no growing chunk list.
  const bytes = new Uint8Array(MODEL.bytes);
  const reader = response.body.getReader();
  let received = 0, lastReport = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (received + value.length > MODEL.bytes) throw new Error('Model response exceeds expected size.');
      bytes.set(value, received);
      received += value.length;
      if (performance.now() - lastReport > 250 || received === MODEL.bytes) {
        report('download', `Downloaded ${(received / 1e6).toFixed(1)} / 165.6 MB`, received / MODEL.bytes);
        lastReport = performance.now();
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (received !== MODEL.bytes) throw new Error('Incomplete model download. Retry when the connection is stable.');
  report('verify', 'Verifying pinned model SHA-256…');
  await verifyModel(bytes.buffer);
  if (cache) {
    try {
      await cache.put(MODEL.url, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }));
    } catch (error) {
      report('warning', `Could not cache model: ${error.message}. Inference can continue.`);
    }
  }
  return { buffer: bytes.buffer, cacheHit: false };
}
