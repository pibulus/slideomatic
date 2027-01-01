// Launch-audit finding 24: delete queue batches within limits and only clears
// acknowledged IDs, preserving in-flight additions and retrying transient fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

test('finding 24: delete queue keeps unacknowledged and in-flight IDs until acked', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  let callIndex = 0;
  globalThis.fetch = async (url, opts) => {
    callIndex += 1;
    const ids = JSON.parse(opts.body).ids;
    const bodyBytes = Buffer.byteLength(opts.body, 'utf8');
    calls.push({ url, ids, bodyBytes });
    assert.equal(url, '/.netlify/functions/delete-asset');
    assert.ok(ids.length <= 25, 'batch respects server ID cap');
    assert.ok(bodyBytes <= 16_384, 'batch respects server body cap');

    if (callIndex === 1) {
      // Simulate a new deletion queued while the request is in flight.
      const { maybeScheduleAssetCleanup } = await import('../modules/image-utils.js');
      maybeScheduleAssetCleanup({ assetId: 'asset-extra' });
      await new Promise((resolve) => setTimeout(resolve, 5));
      return new Response(
        JSON.stringify({
          deletedIds: ids.slice(0, ids.length - 1),
          skippedIds: [],
          failedIds: [ids[ids.length - 1]],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (callIndex === 2) {
      return new Response('store unavailable', { status: 500 });
    }
    return new Response(
      JSON.stringify({
        deletedIds: ids.filter((id) => id !== 'asset-extra'),
        skippedIds: ids.filter((id) => id === 'asset-extra'),
        failedIds: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const images = await import('../modules/image-utils.js');
    for (let i = 0; i < 26; i += 1) {
      images.maybeScheduleAssetCleanup({ assetId: `asset-${i}` });
    }
    const first = await images.flushAssetDeletions();
    assert.equal(calls.length, 2, 'first batch acked partially, second batch failed');
    assert.equal(calls[0].ids.length, 25);
    assert.equal(first.ok, false);
    assert.equal(first.remaining, 3, 'failed id, 26th id, and in-flight extra survive');

    const second = await images.flushAssetDeletions();
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[2].ids.slice().sort(), ['asset-24', 'asset-25', 'asset-extra'].sort());
    assert.equal(second.ok, true);
    assert.equal(second.remaining, 0);

    const seen = new Set(calls.flatMap((call) => call.ids));
    for (let i = 0; i < 26; i += 1) {
      assert.ok(seen.has(`asset-${i}`), `asset-${i} was never dropped`);
    }
    assert.ok(seen.has('asset-extra'));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('finding 24: server reports per-ID delete, skip and failure acks', () => {
  const source = fs.readFileSync(path.join(ROOT, 'netlify/functions/delete-asset.js'), 'utf8');
  assert.ok(source.includes('deletedIds'));
  assert.ok(source.includes('skippedIds'));
  assert.ok(source.includes('failedIds'));
  const client = fs.readFileSync(path.join(ROOT, 'modules/image-utils.js'), 'utf8');
  assert.ok(client.includes('MAX_DELETE_BATCH = 25'));
  assert.ok(client.includes('MAX_DELETE_BODY_BYTES'));
  assert.ok(client.includes('MAX_DELETE_ATTEMPTS = 3'));
  assert.ok(client.includes('payload.deletedIds'));
  assert.ok(client.includes('payload.skippedIds'));
});
