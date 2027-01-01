// ═══════════════════════════════════════════════════════════════════════════
// Spend guard for the key-holding proxies (gemini, image-search)
// ═══════════════════════════════════════════════════════════════════════════
// Origin-gated house spending with durable weighted UTC reservations.
// A single ledger blob per UTC day is updated with optimistic concurrency
// (If-Match / If-None-Match), so concurrent requests cannot lose increments.
// Accounting failures fail CLOSED with a retryable 503 for house-funded work;
// visitors using their own key still skip budgets entirely.

import { connectLambda, getStore } from '@netlify/blobs';
import { isAllowedOrigin, extractPassportToken, verifyPassportToken } from './common.js';

const LEDGER_PREFIX = 'ledger-v1-';
const MAX_CAS_ATTEMPTS = 12;

const num = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const perIpDailyLimit = () => num(process.env.AI_DAILY_LIMIT_PER_IP, 60);
const passportDailyLimit = () => num(process.env.AI_DAILY_LIMIT_PASSPORT, 300);
const globalDailyLimit = () => num(process.env.AI_DAILY_LIMIT_GLOBAL, 2000);

function isHouseAiDisabled() {
  return ['AI_HOUSE_DISABLED', 'AI_KILL_SWITCH', 'AI_HOUSE_KILL_SWITCH'].some((name) =>
    ['1', 'true', 'on', 'yes'].includes(String(process.env[name] || '').trim().toLowerCase())
  );
}

/** UTC day, so the key rolls over on its own and yesterday stops mattering. */
function dayBucket(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function clientIp(event) {
  const h = event.headers || {};
  return (
    h['x-nf-client-connection-ip'] ||
    h['X-Nf-Client-Connection-Ip'] ||
    (process.env.NETLIFY_DEV === 'true'
      ? (h['x-forwarded-for'] || '').split(',')[0].trim()
      : '') ||
    'unknown'
  );
}

function emptyLedger() {
  return { global: 0, passport: {}, ip: {} };
}

function normalizeLedger(raw) {
  let data = raw;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      data = null;
    }
  }
  if (!data || typeof data !== 'object') return emptyLedger();
  return {
    global: Math.max(0, Number(data.global) || 0),
    passport: data.passport && typeof data.passport === 'object' ? { ...data.passport } : {},
    ip: data.ip && typeof data.ip === 'object' ? { ...data.ip } : {},
  };
}

async function readLedger(store, key) {
  const result = await store.getWithMetadata(key, { consistency: 'strong' });
  if (!result) return { ledger: null, etag: null };
  return {
    ledger: result.data === null || result.data === undefined ? null : normalizeLedger(result.data),
    etag: result.etag || null,
    hasBlob: true,
  };
}

function limitResponse(headers, error) {
  return {
    statusCode: 429,
    headers,
    body: JSON.stringify({ error, code: 'HOUSE_QUOTA_REACHED', retryable: false }),
  };
}

function accountingUnavailable(headers) {
  return {
    statusCode: 503,
    headers: { ...headers, 'Retry-After': '2' },
    body: JSON.stringify({
      error: 'House AI accounting is unavailable right now — try again shortly, or add a personal Gemini key in Deck settings.',
      code: 'SPEND_GUARD_UNAVAILABLE',
      retryable: true,
    }),
  };
}

/**
 * Reserve weighted work against atomic UTC counters.
 * Returns null when admitted, a blocked response when a limit is reached, or
 * throws when the store cannot confirm the reservation.
 */
async function reserveHouseBudget(store, { day, ip, passportSub, weight, headers }) {
  const ipLimit = perIpDailyLimit();
  const passportLimit = passportDailyLimit();
  const globalLimit = globalDailyLimit();
  if (ipLimit <= 0 && passportLimit <= 0 && globalLimit <= 0) return null;

  const key = `${LEDGER_PREFIX}${day}`;
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
    const read = await readLedger(store, key);
    if (read.hasBlob && !read.etag) {
      throw new Error('Budget ledger is missing a conditional write token');
    }
    const ledger = read.ledger || emptyLedger();

    if (passportSub && passportLimit > 0) {
      const current = Number(ledger.passport[passportSub]) || 0;
      if (current + weight > passportLimit) {
        return limitResponse(
          headers,
          'Daily Passport allowance reached. Add a personal Gemini key in Deck settings to continue.'
        );
      }
    } else if (!passportSub && ipLimit > 0) {
      const current = Number(ledger.ip[ip]) || 0;
      if (current + weight > ipLimit) {
        return limitResponse(
          headers,
          'Daily free allowance reached. Add a personal Gemini key in Deck settings to continue.'
        );
      }
    }

    if (globalLimit > 0 && ledger.global + weight > globalLimit) {
      return limitResponse(
        headers,
        'House quota reached for today. Add a personal Gemini key in Deck settings to continue.'
      );
    }

    const next = {
      global: ledger.global + weight,
      passport: { ...ledger.passport },
      ip: { ...ledger.ip },
    };
    if (passportSub && passportLimit > 0) {
      next.passport[passportSub] = (Number(next.passport[passportSub]) || 0) + weight;
    } else if (!passportSub && ipLimit > 0) {
      next.ip[ip] = (Number(next.ip[ip]) || 0) + weight;
    }

    const setOptions = read.etag
      ? { onlyIfMatch: read.etag }
      : { onlyIfNew: true };
    const writeResult = await store.set(key, JSON.stringify(next), setOptions);
    if (writeResult && writeResult.modified === false) {
      continue; // lost the race; re-read and re-evaluate limits
    }
    return null;
  }
  throw new Error('Budget ledger contention — reservation could not be confirmed');
}

/**
 * Refuse anything that isn't the app itself, then reserve weighted work against
 * the daily budgets. Returns null when the request may proceed, or a ready-made
 * response when it must not.
 *
 * @param {object} event
 * @param {object} headers
 * @param {boolean} usesHouseKey
 * @param {{ weight?: number, operation?: string, getStore?: Function, connectLambda?: Function }} [options]
 */
export async function guardSpend(event, headers, usesHouseKey = true, options = {}) {
  if (!isAllowedOrigin(event.headers || {})) {
    return {
      statusCode: 403,
      headers,
      body: JSON.stringify({ error: 'Not available from this origin.' }),
    };
  }

  // Their key, their bill.
  if (!usesHouseKey) return null;

  if (isHouseAiDisabled()) {
    return {
      statusCode: 503,
      headers: { ...headers, 'Retry-After': '30' },
      body: JSON.stringify({
        error: 'House AI is temporarily paused. Add a personal Gemini key in Deck settings to continue.',
        code: 'HOUSE_AI_PAUSED',
        retryable: true,
      }),
    };
  }

  const weight = Math.max(1, Math.floor(Number(options.weight) || 1));

  try {
    const lambdaConnector = options.connectLambda || connectLambda;
    if (typeof lambdaConnector === 'function') {
      try {
        lambdaConnector(event);
      } catch {
        // test/local stores may not need lambda context
      }
    }
    const getStoreFn = options.getStore || getStore;
    const store = getStoreFn('spend-budgets');
    const day = dayBucket();

    const rawPassport = extractPassportToken(event);
    const passportClaims = rawPassport ? verifyPassportToken(rawPassport) : null;
    const passportSub = passportClaims?.sub || null;

    return await reserveHouseBudget(store, {
      day,
      ip: clientIp(event),
      passportSub,
      weight,
      headers,
    });
  } catch (err) {
    console.error('[spendGuard] accounting unavailable, refusing house request:', err?.message || err);
    return accountingUnavailable(headers);
  }
}
