import { connectLambda, getStore } from '@netlify/blobs';
import { STORE_NAMES, TTL, BASE_HEADERS } from './utils/common.js';

/**
 * Cleanup Function: Delete expired shares and orphaned assets.
 * Note: `@netlify/blobs` `store.list()` only returns `{ etag, key }` — never
 * blob metadata — so we read real metadata via `store.getMetadata(key)` with
 * bounded concurrency.
 */

async function mapWithConcurrency(items, limit, worker) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

async function resolveBlobMetadata(store, blob) {
  if (blob?.metadata && Object.keys(blob.metadata).length > 0) {
    return blob.metadata;
  }
  if (typeof store.getMetadata === 'function') {
    const info = await store.getMetadata(blob.key);
    return info?.metadata || {};
  }
  return {};
}

export async function handler(event) {
  connectLambda(event);

  try {
    const isScheduled =
      !event.httpMethod ||
      event.headers?.['x-nf-event'] === 'schedule' ||
      event.headers?.['X-Nf-Event'] === 'schedule';
    const adminToken = process.env.CLEANUP_ADMIN_TOKEN;
    const authHeader = event.headers?.authorization || event.headers?.Authorization || '';
    const hasValidAdminToken =
      Boolean(adminToken) && authHeader === `Bearer ${adminToken}`;

    if (!isScheduled && !hasValidAdminToken) {
      return {
        statusCode: 403,
        headers: BASE_HEADERS,
        body: JSON.stringify({ error: 'Scheduled invocation required' }),
      };
    }

    const isDryRun = event.queryStringParameters?.dryRun === 'true';
    const now = Date.now();
    const results = {
      sharesScanned: 0,
      sharesDeleted: 0,
      sharesKeptUndatable: 0,
      assetsScanned: 0,
      assetsDeleted: 0,
      bytesFreed: 0,
      errors: [],
      dryRun: isDryRun,
    };

    const sharesStore = getStore(STORE_NAMES.SHARES);
    const shares = await sharesStore.list();
    const shareBlobs = shares.blobs || [];
    results.sharesScanned = shareBlobs.length;

    await mapWithConcurrency(shareBlobs, 10, async (share) => {
      try {
        const meta = await resolveBlobMetadata(sharesStore, share);
        if (meta.permanent === true) return;

        let expiresAt = Number(meta.expiresAt) || 0;
        if (!expiresAt) {
          const createdAt = Number(meta.createdAt) || 0;
          expiresAt = createdAt ? createdAt + TTL.SHARE_MS : 0;
        }
        if (!expiresAt) {
          results.sharesKeptUndatable++;
          return;
        }

        if (expiresAt < now) {
          const ageInDays = Math.round((now - expiresAt) / (24 * 60 * 60 * 1000));
          console.log(`Deleting expired share: ${share.key} (expired ${ageInDays} days ago)`);
          if (!isDryRun) {
            await sharesStore.delete(share.key);
          }
          results.sharesDeleted++;
          results.bytesFreed += Number(meta.bytes) || 0;
        }
      } catch (error) {
        console.error(`Error processing share ${share.key}:`, error);
        results.errors.push(`Share ${share.key}: ${error.message}`);
      }
    });

    const assetsStore = getStore(STORE_NAMES.ASSETS);
    const assets = await assetsStore.list();
    const assetBlobs = assets.blobs || [];
    results.assetsScanned = assetBlobs.length;

    await mapWithConcurrency(assetBlobs, 10, async (asset) => {
      try {
        const meta = await resolveBlobMetadata(assetsStore, asset);
        if (meta.permanent === true) return;

        let expiresAt = Number(meta.expiresAt) || 0;
        if (!expiresAt) {
          const createdAt = Number(meta.createdAt) || 0;
          expiresAt = createdAt ? createdAt + TTL.ASSET_MS : 0;
        }

        if (expiresAt && expiresAt < now) {
          const ageInDays = Math.round((now - expiresAt) / (24 * 60 * 60 * 1000));
          console.log(
            `Deleting expired asset: ${asset.key} ` +
            `(expired ${ageInDays} days ago, ${Math.round((Number(meta.bytes) || 0) / 1024)}KB)`
          );
          if (!isDryRun) {
            await assetsStore.delete(asset.key);
          }
          results.assetsDeleted++;
          results.bytesFreed += Number(meta.bytes) || 0;
        }
      } catch (error) {
        console.error(`Error processing asset ${asset.key}:`, error);
        results.errors.push(`Asset ${asset.key}: ${error.message}`);
      }
    });

    let budgetKeysDeleted = 0;
    try {
      const budgetStore = getStore('spend-budgets');
      const budgetList = await budgetStore.list();
      const todayUtc = new Date(now).toISOString().slice(0, 10);
      for (const item of (budgetList.blobs || [])) {
        if (item.key && !item.key.includes(todayUtc)) {
          if (!isDryRun) {
            await budgetStore.delete(item.key);
          }
          budgetKeysDeleted++;
        }
      }
    } catch (budgetErr) {
      console.warn('Could not prune spend-budgets store:', budgetErr?.message || budgetErr);
    }

    const summary = {
      ...results,
      budgetKeysDeleted,
      bytesFreedMB: (results.bytesFreed / (1024 * 1024)).toFixed(2),
      timestamp: new Date().toISOString(),
    };

    console.log(
      `Cleanup complete: ` +
      `${summary.sharesDeleted}/${summary.sharesScanned} shares deleted, ` +
      `${summary.assetsDeleted}/${summary.assetsScanned} assets deleted, ` +
      `${summary.bytesFreedMB}MB freed` +
      (isDryRun ? ' (DRY RUN)' : '')
    );

    return {
      statusCode: 200,
      headers: BASE_HEADERS,
      body: JSON.stringify(summary),
    };
  } catch (error) {
    console.error('Cleanup function failed:', error);
    return {
      statusCode: 500,
      headers: BASE_HEADERS,
      body: JSON.stringify({
        error: 'Cleanup failed',
        message: error.message,
      }),
    };
  }
}
