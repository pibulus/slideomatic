import { connectLambda, getStore } from '@netlify/blobs';
import { STORE_NAMES, TTL, BASE_HEADERS, readBlobStrong } from './utils/common.js';

/**
 * Cleanup Function: Delete expired shares and orphaned assets.
 * Bounded, resumable sweep with a time budget, cursor checkpoint, live-share
 * reference checks before asset deletion, and quarantine for undatable blobs.
 */

const DEFAULT_TIME_BUDGET_MS = 8000;
const DEFAULT_MAX_PAGES = 4;
const QUARANTINE_STORE = 'cleanup-quarantine';
const CHECKPOINT_STORE = 'cleanup-state';
const BUDGET_STORE = 'spend-budgets';

function toPositiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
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

function expiryFor(meta, ttlMs) {
  const explicit = Number(meta?.expiresAt) || 0;
  if (explicit) return explicit;
  const createdAt = Number(meta?.createdAt) || 0;
  return createdAt ? createdAt + ttlMs : 0;
}

async function sweepBlobStore(store, { cursor = '', deadline, maxPages, onBlob }) {
  let pages = 0;
  let scanned = 0;
  let lastKey = cursor || '';
  let done = false;
  let timedOut = false;

  try {
    const listing = store.list({ paginate: true });
    if (listing && typeof listing[Symbol.asyncIterator] === 'function') {
      const iterator = listing[Symbol.asyncIterator]();
      let reachedCursor = !lastKey;
      while (true) {
        if (pages >= maxPages || Date.now() >= deadline) {
          timedOut = true;
          break;
        }
        const next = await iterator.next();
        if (next.done) {
          done = true;
          break;
        }
        const blobs = (next.value?.blobs || []).filter((blob) => {
          if (!reachedCursor) {
            if (blob.key <= lastKey) return false;
            reachedCursor = true;
          }
          return true;
        });
        if (blobs.length === 0) continue;
        pages += 1;
        for (const blob of blobs) {
          if (Date.now() >= deadline) {
            timedOut = true;
            return { cursor: lastKey, done: false, timedOut, scanned, pages };
          }
          await onBlob(blob);
          lastKey = blob.key;
          scanned += 1;
        }
      }
    } else {
      const all = await store.list();
      const blobs = (all.blobs || []).slice().sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      for (const blob of blobs) {
        if (lastKey && blob.key <= lastKey) continue;
        if (Date.now() >= deadline) {
          timedOut = true;
          return { cursor: lastKey, done: false, timedOut, scanned, pages };
        }
        await onBlob(blob);
        lastKey = blob.key;
        scanned += 1;
      }
      done = true;
    }
  } catch (error) {
    console.error('Cleanup list sweep failed:', error);
    return { cursor: lastKey, done: false, timedOut, scanned, pages, error };
  }

  return { cursor: done ? '' : lastKey, done, timedOut, scanned, pages };
}

export async function handler(event = {}, deps = {}) {
  const getStoreFn = deps.getStore || getStore;
  if (typeof deps.connectLambda === 'function') deps.connectLambda(event);
  else {
    try {
      connectLambda(event);
    } catch {
      // allow local/test invocation
    }
  }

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
    const timeBudgetMs = toPositiveNumber(
      deps.timeBudgetMs ?? process.env.CLEANUP_TIME_BUDGET_MS,
      DEFAULT_TIME_BUDGET_MS
    );
    const maxPages = Math.max(
      1,
      Math.floor(toPositiveNumber(deps.maxPages ?? process.env.CLEANUP_MAX_PAGES, DEFAULT_MAX_PAGES))
    );
    const deadline = now + timeBudgetMs;

    const results = {
      sharesScanned: 0,
      sharesDeleted: 0,
      sharesUndatable: 0,
      assetsScanned: 0,
      assetsDeleted: 0,
      assetsUndatable: 0,
      assetsKeptReferenced: 0,
      assetsDeferred: 0,
      quarantined: 0,
      bytesFreed: 0,
      errors: [],
      dryRun: isDryRun,
      oldestRemainingExpiresAt: null,
    };
    let oldestRemainingMs = 0;
    const noteRemaining = (expiresAt) => {
      if (!expiresAt || expiresAt <= now) return;
      if (!oldestRemainingMs || expiresAt < oldestRemainingMs) oldestRemainingMs = expiresAt;
    };

    const stateStore = getStoreFn(CHECKPOINT_STORE);
    let checkpoint = { shareCursor: '', assetCursor: '', budgetCursor: '' };
    if (!isDryRun) {
      try {
        const saved = await readBlobStrong(stateStore, 'get', 'sweep', { type: 'json' });
        if (saved && typeof saved === 'object') checkpoint = { ...checkpoint, ...saved };
      } catch {
        // first run or unreadable state — start from the beginning
      }
    }

    const quarantineStore = getStoreFn(QUARANTINE_STORE);
    const quarantine = async (type, key, meta) => {
      results.quarantined += 1;
      if (isDryRun) return;
      try {
        await quarantineStore.set(
          `${type}:${key}`,
          JSON.stringify({
            type,
            key,
            metadata: meta || {},
            reason: 'undatable',
            seenAt: new Date(now).toISOString(),
          })
        );
      } catch (error) {
        results.errors.push(`Quarantine ${type} ${key}: ${error.message}`);
      }
    };

    const sharesStore = getStoreFn(STORE_NAMES.SHARES);
    const assetsStore = getStoreFn(STORE_NAMES.ASSETS);
    const indexStore = getStoreFn(STORE_NAMES.ASSET_HASHES);

    const shareSweep = await sweepBlobStore(sharesStore, {
      cursor: checkpoint.shareCursor,
      deadline,
      maxPages,
      onBlob: async (share) => {
        results.sharesScanned += 1;
        try {
          const meta = await resolveBlobMetadata(sharesStore, share);
          if (meta.permanent === true) return;
          const expiresAt = expiryFor(meta, TTL.SHARE_MS);
          if (!expiresAt) {
            results.sharesUndatable += 1;
            await quarantine('share', share.key, meta);
            return;
          }
          noteRemaining(expiresAt);
          if (expiresAt > Date.now()) return;

          // Recheck the live version immediately before destructive work.
          const fresh = await readBlobStrong(sharesStore, 'getWithMetadata', share.key, { type: 'json' }).catch(
            () => null
          );
          if (!fresh?.data) return;
          const freshMeta = fresh.metadata || {};
          if (freshMeta.permanent === true) return;
          const freshExpiry = expiryFor(freshMeta, TTL.SHARE_MS);
          if (!freshExpiry) {
            results.sharesUndatable += 1;
            await quarantine('share', share.key, freshMeta);
            return;
          }
          if (freshExpiry > Date.now()) return;

          const ageInDays = Math.round((Date.now() - freshExpiry) / (24 * 60 * 60 * 1000));
          console.log(`Deleting expired share: ${share.key} (expired ${ageInDays} days ago)`);
          if (!isDryRun) {
            await sharesStore.delete(share.key);
          }
          results.sharesDeleted += 1;
          results.bytesFreed += Number(freshMeta.bytes) || 0;
        } catch (error) {
          console.error(`Error processing share ${share.key}:`, error);
          results.errors.push(`Share ${share.key}: ${error.message}`);
        }
      },
    });
    if (shareSweep.error) results.errors.push(`Share sweep: ${shareSweep.error.message || shareSweep.error}`);

    // Lazily built set of asset IDs referenced by non-expired shares. If the
    // budget cannot finish the reference scan, asset deletion is deferred.
    let referencedAssets = null;
    const getReferencedAssets = async () => {
      if (referencedAssets) return referencedAssets;
      const set = new Set();
      try {
        const listing = sharesStore.list({ paginate: true });
        if (listing && typeof listing[Symbol.asyncIterator] === 'function') {
          for await (const page of listing) {
            if (Date.now() >= deadline) return null;
            for (const blob of page.blobs || []) {
              const meta = await resolveBlobMetadata(sharesStore, blob);
              if (meta.permanent !== true) {
                const exp = expiryFor(meta, TTL.SHARE_MS);
                if (exp && exp <= now) continue;
              }
              const record = await readBlobStrong(sharesStore, 'get', blob.key, { type: 'json' }).catch(
                () => null
              );
              if (Array.isArray(record?.assets)) {
                for (const id of record.assets) {
                  if (typeof id === 'string' && id) set.add(id);
                }
              }
            }
          }
        } else {
          const all = await sharesStore.list();
          for (const blob of all.blobs || []) {
            if (Date.now() >= deadline) return null;
            const meta = await resolveBlobMetadata(sharesStore, blob);
            if (meta.permanent !== true) {
              const exp = expiryFor(meta, TTL.SHARE_MS);
              if (exp && exp <= now) continue;
            }
            const record = await readBlobStrong(sharesStore, 'get', blob.key, { type: 'json' }).catch(
              () => null
            );
            if (Array.isArray(record?.assets)) {
              for (const id of record.assets) {
                if (typeof id === 'string' && id) set.add(id);
              }
            }
          }
        }
      } catch (error) {
        console.warn('Could not build live share asset references:', error);
        return null;
      }
      referencedAssets = set;
      return set;
    };

    let assetSweep = { cursor: checkpoint.assetCursor || '', done: true, heavilyDeferred: false };
    if (shareSweep.done && Date.now() < deadline) {
      assetSweep = await sweepBlobStore(assetsStore, {
        cursor: checkpoint.assetCursor,
        deadline,
        maxPages,
        onBlob: async (asset) => {
          results.assetsScanned += 1;
          try {
            const meta = await resolveBlobMetadata(assetsStore, asset);
            if (meta.permanent === true) return;
            const expiresAt = expiryFor(meta, TTL.ASSET_MS);
            if (!expiresAt) {
              results.assetsUndatable += 1;
              await quarantine('asset', asset.key, meta);
              return;
            }
            noteRemaining(expiresAt);
            const leaseExpiresAt = Number(meta.leaseExpiresAt) || 0;
            const dueByExpiry = expiresAt <= Date.now();
            const dueByLease = leaseExpiresAt > 0 && leaseExpiresAt <= Date.now();
            if (!dueByExpiry && !dueByLease) return;

            // Recheck current metadata before any destructive work.
            const fresh =
              typeof assetsStore.getMetadata === 'function'
                ? await readBlobStrong(assetsStore, 'getMetadata', asset.key).catch(() => null)
                : null;
            if (!fresh) return;
            const freshMeta = fresh.metadata || {};
            if (freshMeta.permanent === true) return;
            const freshExpiry = expiryFor(freshMeta, TTL.ASSET_MS);
            const freshLease = Number(freshMeta.leaseExpiresAt) || 0;
            const stillDue =
              (freshExpiry && freshExpiry <= Date.now()) ||
              (freshLease > 0 && freshLease <= Date.now());
            if (!stillDue) return;

            const refs = await getReferencedAssets();
            if (refs === null) {
              results.assetsDeferred += 1;
              return;
            }
            if (refs.has(asset.key)) {
              results.assetsKeptReferenced += 1;
              return;
            }

            const ageInDays = Math.round((Date.now() - freshExpiry) / (24 * 60 * 60 * 1000));
            console.log(
              `Deleting expired asset: ${asset.key} ` +
              `(expired ${ageInDays} days ago, ${Math.round((Number(freshMeta.bytes) || 0) / 1024)}KB)`
            );
            if (!isDryRun) {
              await assetsStore.delete(asset.key);
              if (freshMeta.hash) {
                try {
                  await indexStore.delete(`hash:${freshMeta.hash}`);
                } catch {
                  // stale hash index entry is reconciled on next lookup
                }
              }
            }
            results.assetsDeleted += 1;
            results.bytesFreed += Number(freshMeta.bytes) || 0;
          } catch (error) {
            console.error(`Error processing asset ${asset.key}:`, error);
            results.errors.push(`Asset ${asset.key}: ${error.message}`);
          }
        },
      });
      if (assetSweep.error) results.errors.push(`Asset sweep: ${assetSweep.error.message || assetSweep.error}`);
    } else {
      assetSweep.done = false;
    }

    let budgetKeysDeleted = 0;
    let budgetDone = true;
    if (shareSweep.done && assetSweep.done && Date.now() < deadline) {
      try {
        const budgetStore = getStoreFn(BUDGET_STORE);
        const todayUtc = new Date(now).toISOString().slice(0, 10);
        const listing = budgetStore.list({ paginate: true });
        if (listing && typeof listing[Symbol.asyncIterator] === 'function') {
          for await (const page of listing) {
            if (Date.now() >= deadline) {
              budgetDone = false;
              break;
            }
            for (const item of page.blobs || []) {
              if (Date.now() >= deadline) {
                budgetDone = false;
                break;
              }
              if (item.key && !item.key.includes(todayUtc)) {
                if (!isDryRun) await budgetStore.delete(item.key);
                budgetKeysDeleted += 1;
              }
            }
          }
        } else {
          const budgetList = await budgetStore.list();
          for (const item of budgetList.blobs || []) {
            if (Date.now() >= deadline) {
              budgetDone = false;
              break;
            }
            if (item.key && !item.key.includes(todayUtc)) {
              if (!isDryRun) await budgetStore.delete(item.key);
              budgetKeysDeleted += 1;
            }
          }
        }
      } catch (budgetErr) {
        console.warn('Could not prune spend-budgets store:', budgetErr?.message || budgetErr);
        results.errors.push(`Budget sweep: ${budgetErr?.message || budgetErr}`);
        budgetDone = false;
      }
    } else {
      budgetDone = false;
    }

    const complete = shareSweep.done && assetSweep.done && budgetDone;
    const nextCheckpoint = {
      shareCursor: shareSweep.done ? '' : shareSweep.cursor,
      assetCursor: assetSweep.done ? '' : assetSweep.cursor,
      budgetCursor: '',
      updatedAt: new Date().toISOString(),
    };
    if (!isDryRun) {
      try {
        await stateStore.set('sweep', JSON.stringify(nextCheckpoint));
      } catch (stateError) {
        console.warn('Could not persist cleanup checkpoint:', stateError?.message || stateError);
      }
    }

    const summary = {
      ...results,
      oldestRemainingExpiresAt: oldestRemainingMs ? new Date(oldestRemainingMs).toISOString() : null,
      budgetKeysDeleted,
      complete,
      resumeRequired: !complete,
      cursors: nextCheckpoint,
      bytesFreedMB: (results.bytesFreed / (1024 * 1024)).toFixed(2),
      timestamp: new Date().toISOString(),
    };

    console.log(
      `Cleanup ${complete ? 'complete' : 'paused (resume next run)'}: ` +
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
