import { connectLambda, getStore } from '@netlify/blobs';
import {
  STORE_NAMES,
  corsHeaders,
  isAllowedOrigin
} from './utils/common.js';

const MAX_DELETE_IDS = 25;
const MAX_BODY_BYTES = 16_384;
const PROTECTED_SOURCES = new Set(['share-inline', 'share-relative']);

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

    if (!event.body) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Missing body' }),
      };
    }

    if (Buffer.byteLength(event.body, 'utf8') > MAX_BODY_BYTES) {
      return {
        statusCode: 413,
        headers,
        body: JSON.stringify({ error: 'Payload too large' }),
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

    const ids = Array.isArray(payload.ids)
      ? payload.ids.map((id) => String(id).trim()).filter(Boolean).slice(0, MAX_DELETE_IDS)
      : [];

    if (!ids.length) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'No asset ids provided' }),
      };
    }

    const store = getStore(STORE_NAMES.ASSETS);
    const deletedIds = [];
    const skippedIds = [];
    const failedIds = [];

    for (const id of ids) {
      try {
        const wrapper = await store.getMetadata(id);
        if (PROTECTED_SOURCES.has(wrapper?.metadata?.source)) {
          skippedIds.push(id);
          continue;
        }
        await store.delete(id);
        deletedIds.push(id);
      } catch (error) {
        console.warn('Failed to delete asset', id, error);
        failedIds.push(id);
      }
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        deleted: deletedIds.length,
        skipped: skippedIds.length,
        failed: failedIds.length,
        deletedIds,
        skippedIds,
        failedIds,
      }),
    };
  } catch (error) {
    console.error('Asset delete failed', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Failed to delete assets' }),
    };
  }
}
