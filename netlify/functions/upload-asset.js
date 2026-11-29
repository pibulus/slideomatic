import { connectLambda, getStore } from '@netlify/blobs';
import {
  STORE_NAMES,
  LIMITS,
  TTL,
  corsHeaders,
  isAllowedOrigin,
  createAssetId,
  buildAssetUrl,
  decodeDataUrl
} from './utils/common.js';

const MAX_RAW_BODY_BYTES = 900_000;
const UPLOAD_DAILY_LIMIT_PER_IP = Number(process.env.UPLOAD_DAILY_LIMIT_PER_IP) || 40;
const uploadTracker = new Map();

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

function checkUploadLimit(ip, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  if (uploadTracker.size > 4096) {
    for (const k of uploadTracker.keys()) {
      if (!k.startsWith(`${day}:`)) uploadTracker.delete(k);
    }
  }
  const key = `${day}:${ip || 'unknown'}`;
  const count = (uploadTracker.get(key) || 0) + 1;
  uploadTracker.set(key, count);
  return count <= UPLOAD_DAILY_LIMIT_PER_IP;
}

export async function handler(event) {
  connectLambda(event);
  const headers = corsHeaders(event.headers, 'POST,OPTIONS');

  try {
    if (event.httpMethod === 'OPTIONS') {
      return {
        statusCode: isAllowedOrigin(event.headers) ? 204 : 403,
        headers,
      };
    }

    if (event.httpMethod !== 'POST') {
      return {
        statusCode: 405,
        headers,
        body: JSON.stringify({ error: 'Method not allowed' }),
      };
    }

    if (!isAllowedOrigin(event.headers)) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ error: 'Not available from this origin' }),
      };
    }

    if (!checkUploadLimit(resolveClientIp(event))) {
      return {
        statusCode: 429,
        headers,
        body: JSON.stringify({ error: 'Daily upload limit reached' }),
      };
    }

    if (!event.body) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Missing body' }),
      };
    }

    if (Buffer.byteLength(event.body, 'utf8') > MAX_RAW_BODY_BYTES) {
      return {
        statusCode: 413,
        headers,
        body: JSON.stringify({ error: 'Upload payload exceeds limit' }),
      };
    }

    let payload;
    try {
      payload = JSON.parse(event.body);
    } catch {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Invalid JSON payload' }),
      };
    }

    const { dataUrl, filename = 'upload', mimeType, size } = payload || {};
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Missing data URL' }),
      };
    }

    let buffer;
    let detectedMime;
    try {
      ({ buffer, detectedMime } = decodeDataUrl(dataUrl, mimeType));
    } catch {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Only raster image uploads (PNG, JPEG, WebP, GIF, AVIF) are supported' }),
      };
    }
    const bytes = buffer.byteLength;

    if (bytes > LIMITS.MAX_ASSET_BYTES) {
      return {
        statusCode: 413,
        headers,
        body: JSON.stringify({ error: 'Image exceeds 500KB limit' }),
      };
    }

    const store = getStore(STORE_NAMES.ASSETS);
    const assetId = createAssetId(filename);
    const now = Date.now();

    await store.set(assetId, buffer, {
      metadata: {
        bytes,
        filename: String(filename).slice(0, 64),
        mimeType: detectedMime,
        source: 'user-upload',
        createdAt: now,
        uploadedAt: now,
        expiresAt: now + TTL.ASSET_MS,
        sourceSize: size ?? bytes,
      },
    });

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        assetId,
        url: buildAssetUrl(event, assetId),
        bytes,
        mimeType: detectedMime,
      }),
    };
  } catch (error) {
    console.error('Asset upload failed', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Failed to store asset' }),
    };
  }
}
