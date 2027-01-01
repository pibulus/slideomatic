import crypto from 'node:crypto';
import { getStore as defaultGetStore } from '@netlify/blobs';
import { walkSlideImages } from '../../modules/slide-frames.js';
import {
  STORE_NAMES,
  LIMITS,
  TTL,
  BASE_HEADERS,
  corsHeaders,
  isAllowedOrigin,
  createAssetId,
  buildAssetUrl,
  resolveSafeHostAndProtocol,
  decodeDataUrl,
  normalizeAllowedImageMime,
  sniffImageMime,
  hashImageContent,
  recompressForShare,
  generateShareSlug,
  hashSharePassword,
  verifySharePassword,
  sanitizeCustomSlug,
  isRelativeAssetPath,
  inferMimeFromPath,
  verifyPassportToken,
  extractPassportToken,
  summarizeDeckMeta,
  readBlobStrong
} from './utils/common.js';

const MAX_ASSETS_PER_SHARE = 60;
const MAX_SLIDES_PER_SHARE = 150;
const MAX_RAW_SHARE_BODY_BYTES = 12 * 1024 * 1024;
const MAX_PASSWORD_FAILURES = 10;
const PASSWORD_LOCKOUT_MS = 15 * 60 * 1000;
const ASSET_LEASE_MS = 60 * 60 * 1000;
const SLUG_ALLOCATION_ATTEMPTS = 5;
const REFRESH_SLACK_MS = 5 * 60 * 1000;
const LAST_VIEW_WRITE_INTERVAL_MS = 60 * 60 * 1000;
const SHARE_CREATE_DAILY_LIMIT = Number(process.env.SHARE_DAILY_LIMIT_PER_IP) || 60;

// In-memory rate-limit maps (augmented by spend-budgets store when available)
const passwordFailureTracker = new Map();
const shareCreationTracker = new Map();

function resolveClientIp(event) {
  const h = event?.headers || {};
  return (
    h['x-nf-client-connection-ip'] ||
    h['X-Nf-Client-Connection-Ip'] ||
    (process.env.NETLIFY_DEV === 'true'
      ? (h['x-forwarded-for'] || '').split(',')[0].trim()
      : '') ||
    'unknown'
  );
}

function checkShareRateLimit(ip, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  if (shareCreationTracker.size > 4096) {
    for (const k of shareCreationTracker.keys()) {
      if (!k.startsWith(`${day}:`)) shareCreationTracker.delete(k);
    }
  }
  const key = `${day}:${ip || 'unknown'}`;
  const count = (shareCreationTracker.get(key) || 0) + 1;
  shareCreationTracker.set(key, count);
  return count <= SHARE_CREATE_DAILY_LIMIT;
}

function isPasswordRateLimited(shareId, ip, now = Date.now()) {
  const key = `${shareId}:${ip}`;
  const entry = passwordFailureTracker.get(key);
  if (!entry) return false;
  if (now - entry.firstAt > PASSWORD_LOCKOUT_MS) {
    passwordFailureTracker.delete(key);
    return false;
  }
  return entry.count >= MAX_PASSWORD_FAILURES;
}

function recordPasswordFailure(shareId, ip, now = Date.now()) {
  const key = `${shareId}:${ip}`;
  const entry = passwordFailureTracker.get(key);
  if (!entry || now - entry.firstAt > PASSWORD_LOCKOUT_MS) {
    passwordFailureTracker.set(key, { count: 1, firstAt: now });
  } else {
    entry.count += 1;
  }
}

function clearPasswordFailures(shareId, ip) {
  passwordFailureTracker.delete(`${shareId}:${ip}`);
}

export async function handleShareEvent(event, deps = {}) {
  if (typeof deps.connectLambda === 'function') {
    try {
      deps.connectLambda(event);
    } catch {
      // Allow running in local/unit test environments
    }
  }

  try {
    if (event.httpMethod === 'OPTIONS') {
      return {
        statusCode: 204,
        headers: corsHeaders(event.headers),
      };
    }

    if (event.httpMethod === 'POST') {
      return await handlePost(event, deps);
    }

    if (event.httpMethod === 'GET') {
      return await handleGet(event, deps);
    }

    return {
      statusCode: 405,
      headers: BASE_HEADERS,
      body: JSON.stringify({ error: 'Method not allowed' }),
    };
  } catch (error) {
    console.error('Share function failed', error);
    return {
      statusCode: 500,
      headers: BASE_HEADERS,
      body: JSON.stringify({ error: 'Internal error creating share link' }),
    };
  }
}

async function handlePost(event, deps = {}) {
  const getStoreFn = deps.getStore || defaultGetStore;
  const respHeaders = corsHeaders(event.headers, 'GET,POST,OPTIONS');

  // Enforce Origin check in production (allow unit tests passing synthetic deps)
  if (!deps.getStore && !isAllowedOrigin(event.headers || {})) {
    return {
      statusCode: 403,
      headers: respHeaders,
      body: JSON.stringify({ error: 'Not available from this origin' }),
    };
  }

  if (!event.body) {
    return {
      statusCode: 400,
      headers: respHeaders,
      body: JSON.stringify({ error: 'Missing request body' }),
    };
  }

  if (Buffer.byteLength(event.body, 'utf8') > MAX_RAW_SHARE_BODY_BYTES) {
    return {
      statusCode: 413,
      headers: respHeaders,
      body: JSON.stringify({ error: 'Request payload too large' }),
    };
  }

  const clientIp = resolveClientIp(event);
  if (!checkShareRateLimit(clientIp)) {
    return {
      statusCode: 429,
      headers: respHeaders,
      body: JSON.stringify({ error: 'Daily share creation limit reached. Try again tomorrow.' }),
    };
  }

  let payload;
  try {
    payload = JSON.parse(event.body);
  } catch {
    return {
      statusCode: 400,
      headers: respHeaders,
      body: JSON.stringify({ error: 'Invalid JSON payload' }),
    };
  }

  if (!Array.isArray(payload.slides) || payload.slides.length > MAX_SLIDES_PER_SHARE) {
    return {
      statusCode: 400,
      headers: respHeaders,
      body: JSON.stringify({ error: 'Missing or oversized slides array' }),
    };
  }

  const rawPassportToken = extractPassportToken(event, payload);
  const passportClaims = rawPassportToken
    ? verifyPassportToken(rawPassportToken, deps.passportSecret ?? process.env.SOFTSTACK_PASSPORT_SECRET)
    : null;
  const hasPassportPrivilege = Boolean(
    passportClaims &&
    (passportClaims.tier === 'supporter' ||
      passportClaims.stamps.includes('slideomatic') ||
      passportClaims.stamps.includes('*'))
  );

  const rawSlugInput = payload.customSlug ?? payload.meta?.customSlug ?? '';
  if (rawSlugInput !== '' && typeof rawSlugInput !== 'string') {
    return {
      statusCode: 400,
      headers: respHeaders,
      body: JSON.stringify({
        error: 'Custom link must be 3–40 letters, numbers, or single hyphens',
        invalidSlug: true,
      }),
    };
  }
  const rawCustomSlug = typeof rawSlugInput === 'string' ? rawSlugInput.trim() : '';
  let customSlug = null;
  if (rawCustomSlug) {
    customSlug = sanitizeCustomSlug(rawCustomSlug);
    if (!customSlug) {
      return {
        statusCode: 400,
        headers: respHeaders,
        body: JSON.stringify({
          error: 'Custom link must be 3–40 letters, numbers, or single hyphens',
          invalidSlug: true,
        }),
      };
    }
    if (!hasPassportPrivilege) {
      return {
        statusCode: 403,
        headers: respHeaders,
        body: JSON.stringify({
          error: 'Custom links require a SoftStack Passport',
          requiresPassport: true,
        }),
      };
    }
  }

  const store = getStoreFn(STORE_NAMES.SHARES);
  if (customSlug) {
    const existing = await readBlobStrong(store, 'get', customSlug);
    if (existing) {
      return {
        statusCode: 409,
        headers: respHeaders,
        body: JSON.stringify({
          error: 'That custom link is already taken',
          slugTaken: true,
        }),
      };
    }
  }

  const slidesClone = JSON.parse(JSON.stringify(payload.slides));
  const rawMeta = payload.meta && typeof payload.meta === 'object' ? payload.meta : {};
  const rawAutoLinks = Object.prototype.hasOwnProperty.call(payload, 'autolinks')
    ? payload.autolinks
    : (Object.prototype.hasOwnProperty.call(rawMeta, 'autolinks') ? rawMeta.autolinks : undefined);
  let portableAutoLinks;
  if (rawAutoLinks === true || rawAutoLinks === false) {
    portableAutoLinks = rawAutoLinks;
  } else if (Array.isArray(rawAutoLinks)) {
    portableAutoLinks = JSON.parse(JSON.stringify(rawAutoLinks));
  }
  const deckTitle = typeof rawMeta.name === 'string' && rawMeta.name.trim()
    ? rawMeta.name.trim()
    : (typeof rawMeta.title === 'string' && rawMeta.title.trim() ? rawMeta.title.trim() : 'Untitled Deck');
  const shareRecord = {
    version: 1,
    slides: slidesClone,
    theme: payload.theme ? JSON.parse(JSON.stringify(payload.theme)) : null,
    meta: {
      title: deckTitle,
      createdAt: rawMeta.createdAt ?? Date.now(),
      ...(typeof rawMeta.customName === 'boolean' ? { customName: rawMeta.customName } : {}),
    },
    ...(portableAutoLinks !== undefined ? { autolinks: portableAutoLinks } : {}),
  };

  if (hasPassportPrivilege) {
    shareRecord.meta.createdBy = passportClaims.sub;
    shareRecord.meta.permanent = true;
  }

  const rawPasswordInput = payload.meta?.password ?? payload.password ?? '';
  if (rawPasswordInput !== '' && typeof rawPasswordInput !== 'string') {
    return {
      statusCode: 400,
      headers: respHeaders,
      body: JSON.stringify({ error: 'Invalid passphrase format' }),
    };
  }
  const passphrase = typeof rawPasswordInput === 'string' ? rawPasswordInput.trim() : '';
  if (passphrase.length > 256) {
    return {
      statusCode: 400,
      headers: respHeaders,
      body: JSON.stringify({ error: 'Passphrase must be 256 characters or fewer' }),
    };
  }
  if (passphrase) {
    const hashed = await hashSharePassword(passphrase);
    shareRecord.meta.passwordProtected = true;
    shareRecord.meta.passwordHash = hashed.hash;
    shareRecord.meta.passwordSalt = hashed.salt;
  } else {
    shareRecord.meta.passwordProtected = false;
  }

  const inventory = collectShareImageInventory(slidesClone);
  if (inventory.uniqueCount > MAX_ASSETS_PER_SHARE) {
    return {
      statusCode: 400,
      headers: respHeaders,
      body: JSON.stringify({
        error: `This deck has ${inventory.uniqueCount} unique images; sharing supports up to ${MAX_ASSETS_PER_SHARE}. Remove ${inventory.uniqueCount - MAX_ASSETS_PER_SHARE} to share.`,
        imageLimitExceeded: true,
        uniqueImages: inventory.uniqueCount,
        maxImages: MAX_ASSETS_PER_SHARE,
      }),
    };
  }

  const publicationId = crypto.randomBytes(8).toString('hex');
  const { assetIds, createdAssetIds, reusedAssetIds, stats } = await externalizeInlineAssets(
    slidesClone,
    event,
    {
      ...deps,
      permanent: hasPassportPrivilege,
      publicationId,
    }
  );
  const assetStore = assetIds.length ? getStoreFn(STORE_NAMES.ASSETS) : null;
  const indexStore = assetIds.length ? getStoreFn(STORE_NAMES.ASSET_HASHES) : null;
  const rollback = async () => {
    if (assetStore && createdAssetIds.length) {
      await rollbackStagedAssets(assetStore, createdAssetIds, publicationId);
    }
  };
  if (assetIds.length) {
    shareRecord.assets = assetIds;
  }

  const serialized = JSON.stringify(shareRecord);
  const bytes = Buffer.byteLength(serialized, 'utf8');

  if (bytes > LIMITS.MAX_DECK_BYTES) {
    await rollback();
    return {
      statusCode: 413,
      headers: respHeaders,
      body: JSON.stringify({ error: `Deck is too large to share (max ${Math.round(LIMITS.MAX_DECK_BYTES / 1024)}KB)` }),
    };
  }

  const now = Date.now();
  const expiresAt = hasPassportPrivilege ? null : now + TTL.SHARE_MS;
  const setOptions = {
    onlyIfNew: true,
    metadata: {
      bytes,
      createdAt: now,
      permanent: hasPassportPrivilege,
      createdBy: passportClaims?.sub || null,
      expiresAt,
    },
  };

  let shareId = null;
  try {
    if (customSlug) {
      const setResult = await store.set(customSlug, serialized, setOptions);
      if (setResult && setResult.modified === false) {
        await rollback();
        return {
          statusCode: 409,
          headers: respHeaders,
          body: JSON.stringify({
            error: 'That custom link is already taken',
            slugTaken: true,
          }),
        };
      }
      shareId = customSlug;
    } else {
      for (let attempt = 0; attempt < SLUG_ALLOCATION_ATTEMPTS; attempt += 1) {
        const candidate = await createUniqueShareId(store);
        const setResult = await store.set(candidate, serialized, setOptions);
        if (!setResult || setResult.modified !== false) {
          shareId = candidate;
          break;
        }
      }
      if (!shareId) {
        await rollback();
        return {
          statusCode: 503,
          headers: respHeaders,
          body: JSON.stringify({ error: 'Could not allocate a unique share link — try again.' }),
        };
      }
    }
  } catch (error) {
    await rollback();
    throw error;
  }

  if (assetStore) {
    try {
      await finalizePublicationAssets(assetStore, indexStore, {
        publicationId,
        createdAssetIds,
        reusedAssetIds,
        permanent: hasPassportPrivilege,
      });
    } catch (finalizeError) {
      console.warn('Share committed but asset finalization incomplete:', finalizeError);
    }
  }

  return {
    statusCode: 200,
    headers: respHeaders,
    body: JSON.stringify({
      id: shareId,
      bytes,
      shareUrl: buildShareUrl(event, shareId),
      permanent: hasPassportPrivilege,
      expiresAt,
      passwordProtected: Boolean(shareRecord.meta.passwordProtected),
      optimization: stats,
    }),
  };
}

async function handleGet(event, deps = {}) {
  const getStoreFn = deps.getStore || defaultGetStore;
  const id = (event.queryStringParameters?.id || '').trim();
  if (!id) {
    return {
      statusCode: 400,
      headers: BASE_HEADERS,
      body: JSON.stringify({ error: 'Missing share id' }),
    };
  }

  const store = getStoreFn(STORE_NAMES.SHARES);
  const result = await readBlobStrong(store, 'getWithMetadata', id, { type: 'json' });
  const record = result?.data;

  if (!record) {
    return {
      statusCode: 404,
      headers: BASE_HEADERS,
      body: JSON.stringify({ error: 'Share not found' }),
    };
  }

  const resultMetadata = result?.metadata || {};
  const recordPermanent = resultMetadata.permanent === true || record?.meta?.permanent === true;
  const recordExpiresAt =
    Number(resultMetadata.expiresAt) ||
    (Number(resultMetadata.createdAt) ? Number(resultMetadata.createdAt) + TTL.SHARE_MS : 0);
  if (!recordPermanent && recordExpiresAt && recordExpiresAt <= Date.now()) {
    return {
      statusCode: 404,
      headers: BASE_HEADERS,
      body: JSON.stringify({ error: 'Share not found', expired: true }),
    };
  }

  const wantMetaOnly =
    event.queryStringParameters?.meta === '1' ||
    event.queryStringParameters?.meta === 'true';
  const passwordProtected = Boolean(record?.meta?.passwordProtected && record.meta.passwordHash);

  if (wantMetaOnly) {
    if (!passwordProtected) {
      await refreshShareExpiry(store, id, record, resultMetadata, getStoreFn);
    }
    return {
      statusCode: 200,
      headers: BASE_HEADERS,
      body: JSON.stringify(summarizeDeckMeta(id, record)),
    };
  }

  if (passwordProtected) {
    const clientIp = resolveClientIp(event);
    if (isPasswordRateLimited(id, clientIp)) {
      return {
        statusCode: 429,
        headers: BASE_HEADERS,
        body: JSON.stringify({
          error: 'Too many passphrase attempts. Try again in 15 minutes.',
          requiresPassword: true,
        }),
      };
    }

    const headerPass =
      event.headers?.['x-share-passphrase'] ||
      event.headers?.['X-Share-Passphrase'] ||
      '';
    const queryPass = event.queryStringParameters?.password || '';
    const password = String(headerPass || queryPass).trim();

    if (!password) {
      return {
        statusCode: 401,
        headers: BASE_HEADERS,
        body: JSON.stringify({ error: 'Password required', requiresPassword: true }),
      };
    }

    const valid = await verifySharePassword(password, record.meta.passwordSalt, record.meta.passwordHash);
    if (!valid) {
      recordPasswordFailure(id, clientIp);
      return {
        statusCode: 401,
        headers: BASE_HEADERS,
        body: JSON.stringify({ error: 'Invalid password', requiresPassword: true, invalidPassword: true }),
      };
    }
    clearPasswordFailures(id, clientIp);
  }

  await refreshShareExpiry(store, id, record, resultMetadata, getStoreFn);

  const sanitized = {
    ...record,
    meta: {
      ...record.meta,
      passwordProtected,
    },
  };

  if (sanitized.meta) {
    delete sanitized.meta.passwordHash;
    delete sanitized.meta.passwordSalt;
  }

  return {
    statusCode: 200,
    headers: BASE_HEADERS,
    body: JSON.stringify(sanitized),
  };
}

// Rolling expiry: every view (full or metadata) refreshes the share and its
// assets to 90 days from now (throttled only within a short slack window so
// routine concurrent requests do not rewrite on every hit). Asset renewal
// failures are flagged on the share metadata and retried on a later view.
async function refreshShareExpiry(store, id, record, metadata = {}, getStoreFn = defaultGetStore) {
  try {
    if (metadata?.permanent || record?.meta?.permanent) return;
    const now = Date.now();
    const createdAt = Number(metadata?.createdAt) || now;
    const expiresAt =
      Number(metadata?.expiresAt) ||
      (Number(metadata?.createdAt) ? Number(metadata.createdAt) + TTL.SHARE_MS : 0);
    const needRecordRefresh =
      !expiresAt || expiresAt - now <= TTL.SHARE_MS - REFRESH_SLACK_MS;
    let nextMetadata = { ...metadata, createdAt };
    let metadataChanged = false;

    if (needRecordRefresh) {
      nextMetadata.expiresAt = now + TTL.SHARE_MS;
      nextMetadata.lastViewedAt = now;
      metadataChanged = true;
    } else if (
      !metadata?.lastViewedAt ||
      now - Number(metadata.lastViewedAt) >= LAST_VIEW_WRITE_INTERVAL_MS
    ) {
      nextMetadata.lastViewedAt = now;
      metadataChanged = true;
    }

    if (metadataChanged) {
      await store.set(id, JSON.stringify(record), { metadata: nextMetadata });
    }

    const retryAssets = Boolean(metadata?.assetRenewalPending);
    if (Array.isArray(record.assets) && record.assets.length && (needRecordRefresh || retryAssets || metadataChanged)) {
      const assetStore = getStoreFn(STORE_NAMES.ASSETS);
      let failures = 0;
      await Promise.all(
        record.assets.map(async (assetId) => {
          const ok = await extendAssetExpiry(assetStore, assetId);
          if (!ok) failures += 1;
        })
      );
      const wasPending = Boolean(metadata?.assetRenewalPending);
      if (failures > 0 && !wasPending) {
        await store.set(id, JSON.stringify(record), {
          metadata: {
            ...nextMetadata,
            assetRenewalPending: true,
            assetRenewalAttemptedAt: now,
          },
        });
      } else if (failures === 0 && wasPending) {
        const cleaned = { ...nextMetadata };
        delete cleaned.assetRenewalPending;
        delete cleaned.assetRenewalAttemptedAt;
        await store.set(id, JSON.stringify(record), { metadata: cleaned });
      } else if (failures > 0) {
        await store.set(id, JSON.stringify(record), {
          metadata: { ...nextMetadata, assetRenewalPending: true, assetRenewalAttemptedAt: now },
        });
      }
    }
  } catch (error) {
    // Expiry refresh is best-effort; never block loading the deck over it.
    console.warn(`Failed to refresh expiry for share ${id}:`, error);
  }
}

async function createUniqueShareId(store, attempt = 0) {
  const slug = generateShareSlug();
  const existing = await readBlobStrong(store, 'get', slug);
  if (!existing) return slug;
  if (attempt >= 5) {
    const fallback = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    const fallbackExisting = await readBlobStrong(store, 'get', fallback);
    if (!fallbackExisting) return fallback;
    for (let i = 0; i < 5; i += 1) {
      const lastResort = `${slug}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
      if (!(await readBlobStrong(store, 'get', lastResort))) return lastResort;
    }
    throw new Error('Could not allocate unique share slug');
  }
  return createUniqueShareId(store, attempt + 1);
}

function buildShareUrl(event, shareId) {
  const { host, protocol } = resolveSafeHostAndProtocol(event);

  if (!host) return `/s/${shareId}`;

  return `${protocol}://${host}/s/${shareId}`;
}

async function resolveRelativeAsset(relPath, event, fetchFn = globalThis.fetch) {
  if (typeof fetchFn !== 'function') return null;
  const { host, protocol } = resolveSafeHostAndProtocol(event);
  if (!host) return null;

  const url = `${protocol}://${host}/${relPath}`;
  const response = await fetchFn(url, { redirect: 'error' });
  if (!response || !response.ok) {
    return null;
  }

  const rawContentType = (response.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
  if (rawContentType && rawContentType !== 'application/octet-stream' && !normalizeAllowedImageMime(rawContentType)) {
    return null;
  }

  const arrayBuf = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);
  if (!buffer.byteLength || buffer.byteLength > LIMITS.MAX_ASSET_BYTES) {
    return null;
  }

  const sniffedMime = sniffImageMime(buffer);
  const declaredMime = normalizeAllowedImageMime(rawContentType) || normalizeAllowedImageMime(inferMimeFromPath(relPath));
  const mimeType = sniffedMime || declaredMime;
  if (!mimeType) {
    return null;
  }

  return {
    buffer,
    mimeType,
    filename: relPath.split('/').pop() || 'relative-image',
    source: 'share-relative',
  };
}

function extractHostedAssetId(src) {
  if (typeof src !== 'string' || !src) return null;
  try {
    const parsed = new URL(src, 'https://slideomatic.app');
    if (parsed.pathname === '/.netlify/functions/asset') {
      const id = (parsed.searchParams.get('id') || '').trim();
      return id && /^[a-z0-9._-]{1,128}$/i.test(id) ? id : null;
    }
    if (parsed.pathname === '/.netlify/images') {
      const inner = parsed.searchParams.get('url');
      if (inner) return extractHostedAssetId(inner);
    }
  } catch {
    return null;
  }
  return null;
}

async function externalizeInlineAssets(slides, event, deps = {}) {
  if (!Array.isArray(slides) || slides.length === 0) {
    return { assetIds: [], createdAssetIds: [], reusedAssetIds: [], stats: null };
  }

  const imageRefs = gatherImageRefs(slides);
  if (!imageRefs.length) {
    return { assetIds: [], createdAssetIds: [], reusedAssetIds: [], stats: null };
  }

  const actionableRefs = imageRefs.filter((image) => {
    if (!image || typeof image !== 'object') return false;
    const src = typeof image.src === 'string' ? image.src.trim() : '';
    const knownAssetId =
      (image.storage === 'netlify-asset' && typeof image.assetId === 'string' && image.assetId) ||
      extractHostedAssetId(src);
    if (knownAssetId) return true;
    if (!src) return false;
    return src.startsWith('data:') || Boolean(isRelativeAssetPath(src));
  });
  if (!actionableRefs.length) {
    return { assetIds: [], createdAssetIds: [], reusedAssetIds: [], stats: null };
  }

  const getStoreFn = deps.getStore || defaultGetStore;
  const fetchFn = deps.fetch || globalThis.fetch;
  const isPermanent = Boolean(deps.permanent);
  const publicationId = deps.publicationId || crypto.randomBytes(8).toString('hex');
  const assetStore = getStoreFn(STORE_NAMES.ASSETS);
  const indexStore = getStoreFn(STORE_NAMES.ASSET_HASHES);
  const collected = new Set();
  const createdAssetIds = [];
  const reusedAssetIds = new Set();
  const dedupeMap = new Map();
  let totalSavings = 0;
  let recompressCount = 0;
  let dedupeCount = 0;
  let globalDedupeCount = 0;
  let failedCount = 0;
  let totalOriginalBytes = 0;
  let totalFinalBytes = 0;

  for (const image of imageRefs) {
    if (!image || typeof image !== 'object') continue;

    // Already externalized or inherited from an earlier share/upload: track only.
    // Expiry/permanence is applied after the share record commits.
    const knownAssetId =
      (image.storage === 'netlify-asset' && typeof image.assetId === 'string' && image.assetId) ||
      extractHostedAssetId(image.src);
    if (knownAssetId) {
      collected.add(knownAssetId);
      reusedAssetIds.add(knownAssetId);
      continue;
    }

    if (typeof image.src !== 'string' || !image.src.trim()) continue;

    let resolved = null;
    const isDataUrl = image.src.startsWith('data:');
    const relPath = !isDataUrl ? isRelativeAssetPath(image.src) : null;

    if (isDataUrl) {
      try {
        const { buffer, mimeType } = decodeDataUrl(image.src);
        resolved = {
          buffer,
          mimeType,
          filename: image.originalFilename || 'shared-image',
          source: 'share-inline',
        };
      } catch (e) {
        console.warn('Failed to decode inline data URL asset', e);
        image.src = '';
        image.alt = `(Image failed to share) ${image.alt || ''}`;
        failedCount++;
        continue;
      }
    } else if (relPath) {
      try {
        resolved = await resolveRelativeAsset(relPath, event, fetchFn);
      } catch (e) {
        console.warn(`Failed to fetch relative asset ${relPath}, leaving path untouched:`, e?.message || e);
        resolved = null;
      }
      if (!resolved) continue;
    } else {
      continue;
    }

    try {
      const { buffer, mimeType, filename, source } = resolved;

      const hash = hashImageContent(buffer);
      if (dedupeMap.has(hash)) {
        const existingAssetId = dedupeMap.get(hash);
        image.src = buildAssetUrl(event, existingAssetId, {
          optimize: true,
          width: 1600,
          quality: 75,
          format: 'webp',
        });
        image.assetId = existingAssetId;
        image.storage = 'netlify-asset';
        collected.add(existingAssetId);
        dedupeCount++;
        totalSavings += buffer.byteLength;
        continue;
      }

      const existingAsset = await lookupGlobalAssetByHash(assetStore, indexStore, hash);
      if (existingAsset) {
        image.src = buildAssetUrl(event, existingAsset.assetId, {
          optimize: true,
          width: 1600,
          quality: 75,
          format: 'webp',
        });
        image.assetId = existingAsset.assetId;
        image.storage = 'netlify-asset';
        collected.add(existingAsset.assetId);
        reusedAssetIds.add(existingAsset.assetId);
        globalDedupeCount++;
        dedupeCount++;
        totalSavings += buffer.byteLength;
        dedupeMap.set(hash, existingAsset.assetId);
        continue;
      }

      totalOriginalBytes += buffer.byteLength;

      const {
        buffer: finalBuffer,
        mimeType: finalMimeType,
        recompressed,
        originalSize,
        newSize,
      } = await recompressForShare(buffer, mimeType);

      if (recompressed) {
        totalSavings += (originalSize - newSize);
        recompressCount++;
      }

      totalFinalBytes += finalBuffer.byteLength;

      if (finalBuffer.byteLength > LIMITS.MAX_ASSET_BYTES) {
        console.warn(`Image ${filename} still too large (${Math.round(finalBuffer.byteLength / 1024)}KB) after compression`);
        if (isDataUrl) {
          image.src = '';
          image.alt = `(Image too large to share: ${Math.round(finalBuffer.byteLength / 1024)}KB) ${image.alt || ''}`;
          failedCount++;
        }
        continue;
      }

      const assetId = createAssetId(filename);
      const arrayBuffer = finalBuffer.buffer.slice(
        finalBuffer.byteOffset,
        finalBuffer.byteOffset + finalBuffer.byteLength
      );

      const now = Date.now();
      await assetStore.set(assetId, arrayBuffer, {
        metadata: {
          bytes: finalBuffer.byteLength,
          mimeType: finalMimeType,
          source,
          recompressed,
          originalBytes: recompressed ? originalSize : finalBuffer.byteLength,
          hash,
          permanent: false,
          pendingPublication: publicationId,
          leaseExpiresAt: now + ASSET_LEASE_MS,
          createdAt: now,
          expiresAt: now + ASSET_LEASE_MS,
        },
      });

      image.src = buildAssetUrl(event, assetId, {
        optimize: true,
        width: 1600,
        quality: 75,
        format: 'webp',
      });
      image.assetId = assetId;
      image.storage = 'netlify-asset';
      collected.add(assetId);
      createdAssetIds.push(assetId);
      dedupeMap.set(hash, assetId);
    } catch (e) {
      console.warn('Failed to externalize asset', e);
      if (isDataUrl) {
        image.src = '';
        image.alt = `(Image failed to share) ${image.alt || ''}`;
        failedCount++;
      }
    }
  }

  const stats = {
    imageCount: imageRefs.length,
    deduplicatedCount: dedupeCount,
    globalDeduplicatedCount: globalDedupeCount,
    recompressedCount: recompressCount,
    failedCount,
    totalSavingsBytes: totalSavings,
    originalBytes: totalOriginalBytes,
    finalBytes: totalFinalBytes,
    savingsPercent: totalOriginalBytes > 0 ? Math.round((totalSavings / totalOriginalBytes) * 100) : 0,
  };

  return {
    assetIds: Array.from(collected),
    createdAssetIds,
    reusedAssetIds: Array.from(reusedAssetIds),
    stats,
  };
}

async function lookupGlobalAssetByHash(assetStore, indexStore, hash) {
  if (!hash || !indexStore) return null;
  try {
    const id = await readBlobStrong(indexStore, 'get', `hash:${hash}`);
    if (!id || typeof id !== 'string') return null;
    if (typeof assetStore.getMetadata === 'function') {
      const info = await readBlobStrong(assetStore, 'getMetadata', id).catch(() => null);
      if (!info) {
        try {
          await indexStore.delete(`hash:${hash}`);
        } catch {
          // ignore stale index cleanup failure
        }
        return null;
      }
    }
    return { assetId: id };
  } catch (error) {
    console.warn('Global image dedup lookup failed:', error?.message || error);
    return null;
  }
}

async function rollbackStagedAssets(assetStore, createdAssetIds, publicationId) {
  for (const assetId of createdAssetIds) {
    try {
      const info =
        typeof assetStore.getMetadata === 'function'
          ? await readBlobStrong(assetStore, 'getMetadata', assetId)
          : null;
      const meta = info?.metadata || {};
      if (meta.pendingPublication !== publicationId) continue;
      await assetStore.delete(assetId);
    } catch (error) {
      console.warn(`Failed to roll back staged asset ${assetId}:`, error?.message || error);
    }
  }
}

async function finalizePublicationAssets(
  assetStore,
  indexStore,
  { publicationId, createdAssetIds, reusedAssetIds, permanent }
) {
  for (const assetId of createdAssetIds) {
    let finalized = false;
    let lastError = null;
    for (let attempt = 0; attempt < 3 && !finalized; attempt += 1) {
      try {
        const wrapper = await readBlobStrong(assetStore, 'getMetadata', assetId);
        if (!wrapper) {
          lastError = new Error('Staged asset metadata missing');
          continue;
        }
        const meta = wrapper.metadata || {};
        if (meta.pendingPublication && meta.pendingPublication !== publicationId) {
          finalized = true;
          break;
        }
        if (meta.pendingPublication !== publicationId && !meta.leaseExpiresAt) {
          finalized = true;
          break;
        }
        const asset = await readBlobStrong(assetStore, 'get', assetId, { type: 'arrayBuffer' });
        if (!asset) {
          lastError = new Error('Staged asset bytes missing');
          continue;
        }
        const nextMeta = {
          ...meta,
          permanent: Boolean(permanent),
          expiresAt: permanent ? null : Date.now() + TTL.ASSET_MS,
          finalizedAt: Date.now(),
        };
        delete nextMeta.pendingPublication;
        delete nextMeta.leaseExpiresAt;
        await assetStore.set(assetId, asset, { metadata: nextMeta });
        if (indexStore && meta.hash) {
          try {
            await indexStore.set(`hash:${meta.hash}`, assetId);
          } catch (indexError) {
            console.warn('Could not index finalized asset hash:', indexError?.message || indexError);
          }
        }
        finalized = true;
      } catch (error) {
        lastError = error;
        console.warn(`Finalize attempt ${attempt + 1} failed for ${assetId}:`, error?.message || error);
      }
    }
    if (!finalized) {
      throw lastError || new Error(`Could not finalize staged asset ${assetId}`);
    }
  }

  for (const assetId of reusedAssetIds) {
    try {
      await extendAssetExpiry(assetStore, assetId, { permanent, upgradeSource: true });
    } catch (error) {
      console.warn(`Could not extend reused asset ${assetId}:`, error);
    }
  }
}

async function extendAssetExpiry(assetStore, assetId, options = {}) {
  try {
    const asset = await readBlobStrong(assetStore, 'get', assetId, { type: 'arrayBuffer' });
    if (!asset) return true;

    const wrapper = await readBlobStrong(assetStore, 'getMetadata', assetId);
    if (!wrapper) return true;
    const meta = wrapper.metadata || {};

    const permanent = Boolean(meta.permanent || options.permanent);
    const newExpiry = Date.now() + TTL.ASSET_MS;
    const nextSource =
      options.upgradeSource && meta.source === 'user-upload'
        ? 'share-inline'
        : meta.source;

    await assetStore.set(assetId, asset, {
      metadata: {
        ...meta,
        ...(nextSource ? { source: nextSource } : {}),
        permanent,
        expiresAt: permanent ? null : newExpiry,
        lastReused: Date.now(),
        reuseCount: (meta.reuseCount || 0) + 1,
      },
    });
    return true;
  } catch (error) {
    console.warn(`Failed to extend expiry for ${assetId}:`, error);
    return false;
  }
}

function gatherImageRefs(slides) {
  const refs = [];
  if (!Array.isArray(slides)) return refs;
  slides.forEach((slide) => {
    if (!slide || typeof slide !== 'object') return;
    walkSlideImages(slide, ({ container, key, image, isLegacyGraphData }) => {
      if (!container || !key) return;
      if (isLegacyGraphData) {
        if (typeof image === 'string' && image.startsWith('data:')) {
          // Promote legacy graph imageData into normalized `image` slot before externalization
          container.image = {
            src: image,
            alt: container.description || container.headline || container.title || 'Graph',
          };
          if (key === 'imageData') delete container.imageData;
          refs.push(container.image);
        }
        return;
      }
      if (key !== 'image') return;
      if (typeof image === 'string' && image.trim()) {
        container.image = { src: image, alt: container.title || container.alt || '' };
        refs.push(container.image);
        return;
      }
      if (image && typeof image === 'object') {
        refs.push(image);
      }
    });
  });
  return refs;
}

function shareImageIdentityKey(image) {
  if (!image || typeof image !== 'object') return null;
  const src = typeof image.src === 'string' ? image.src.trim() : '';
  const knownAssetId =
    (image.storage === 'netlify-asset' && typeof image.assetId === 'string' && image.assetId) ||
    extractHostedAssetId(src);
  if (knownAssetId) return `asset:${knownAssetId}`;
  if (!src) return null;
  if (src.startsWith('data:')) {
    try {
      const { buffer } = decodeDataUrl(src);
      return `hash:${hashImageContent(buffer)}`;
    } catch {
      return `invalid-data:${src.length}:${src.slice(0, 64)}`;
    }
  }
  if (isRelativeAssetPath(src)) return `relative:${src}`;
  return `external:${src}`;
}

export function collectShareImageInventory(slides) {
  const refs = gatherImageRefs(slides);
  const seen = new Set();
  for (const image of refs) {
    const key = shareImageIdentityKey(image);
    if (key) seen.add(key);
  }
  return { refCount: refs.length, uniqueCount: seen.size };
}

// Netlify Functions v2 entrypoint — automatically provides NETLIFY_BLOBS_CONTEXT
// with `uncachedEdgeURL`, enabling true `{ consistency: 'strong' }` Blobs reads
// so newly-created /s/<slug> share links resolve immediately at t=0ms.
export default async (request, context) => {
  const url = new URL(request.url);
  const headers = Object.fromEntries(request.headers.entries());
  if (context?.ip && !headers['x-nf-client-connection-ip']) {
    headers['x-nf-client-connection-ip'] = context.ip;
  }
  const method = request.method.toUpperCase();
  const body = method === 'GET' || method === 'HEAD' || method === 'OPTIONS'
    ? ''
    : await request.text();

  const res = await handleShareEvent({
    httpMethod: method,
    headers,
    queryStringParameters: Object.fromEntries(url.searchParams.entries()),
    body,
  });

  const status = res.statusCode || 200;
  const respBody = status === 204
    ? null
    : res.isBase64Encoded
      ? Buffer.from(res.body || '', 'base64')
      : (res.body ?? '');

  return new Response(respBody, {
    status,
    headers: res.headers || {},
  });
};
