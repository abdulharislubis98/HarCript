/**
 * HarCript v3.1 — Read-Only Binance Futures Proxy (Cloudflare Worker)
 * Strictly allowlists public market data and READ-ONLY account position/order endpoints.
 * NEVER exposes trading, order placement, cancellation, or withdrawal endpoints.
 *
 * Optional Cloudflare Secrets (recommended):
 *   - BINANCE_API_KEY     (Read-Only API Key — only enable "Enable Reading")
 *   - BINANCE_API_SECRET  (Read-Only API Secret)
 *   - PROXY_PIN           (Optional PIN checked against X-Proxy-Pin header)
 */

const ALLOWED_ORIGINS = [
  'https://abdulharislubis98.github.io',
  'http://localhost:8765',
  'http://127.0.0.1:8765',
  'null'
];

const FUTURES_BASES = [
  'https://fapi.binance.com',
  'https://fapi1.binance.com'
];

const SPOT_VISION_BASE = 'https://data-api.binance.vision';

function buildCorsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Proxy-Pin',
    'Vary': 'Origin',
    'Content-Type': 'application/json; charset=utf-8'
  };
}

function jsonResponse(payload, status, corsHeaders) {
  return new Response(JSON.stringify(payload), { status, headers: corsHeaders });
}

async function signHmacSha256(message, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

async function fetchUpstreamJson(url, options = {}) {
  const res = await fetch(url, options);
  const ct = res.headers.get('Content-Type') || '';
  const text = await res.text();
  if (!ct.toLowerCase().includes('application/json')) {
    return { ok: false, status: res.status, nonJson: true, text: text.slice(0, 200) };
  }
  let data = null;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, status: res.status, nonJson: true, text: text.slice(0, 200) };
  }
  return { ok: res.ok, status: res.status, data };
}

function sanitizeSymbol(raw) {
  const s = String(raw || 'BTCUSDT').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s || 'BTCUSDT';
}

function sanitizeInterval(raw) {
  const allowed = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1d'];
  const v = String(raw || '15m');
  return allowed.includes(v) ? v : '15m';
}

function sanitizeLimit(raw, fallback = 200) {
  const n = parseInt(raw, 10);
  if (!isFinite(n) || n < 1) return fallback;
  return Math.min(1000, n);
}

async function handlePublicAction(action, url, colo, corsHeaders) {
  const symbol = sanitizeSymbol(url.searchParams.get('symbol'));
  const interval = sanitizeInterval(url.searchParams.get('interval'));
  const limit = sanitizeLimit(url.searchParams.get('limit'), 290);
  const endTimeRaw = url.searchParams.get('endTime');
  const endTimeParam = endTimeRaw && /^\d+$/.test(endTimeRaw) ? `&endTime=${endTimeRaw}` : '';

  let path = '';
  let visionPath = '';
  if (action === 'klines') {
    path = `/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}${endTimeParam}`;
    visionPath = `/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}${endTimeParam}`;
  } else if (action === 'ticker') {
    path = `/fapi/v1/ticker/24hr?symbol=${symbol}`;
    visionPath = `/api/v3/ticker/24hr?symbol=${symbol}`;
  } else if (action === 'price') {
    path = `/fapi/v1/ticker/price?symbol=${symbol}`;
    visionPath = `/api/v3/ticker/price?symbol=${symbol}`;
  } else if (action === 'premium') {
    path = `/fapi/v1/premiumIndex?symbol=${symbol}`;
  } else if (action === 'oi') {
    path = `/fapi/v1/openInterest?symbol=${symbol}`;
  } else {
    return jsonResponse({ ok: false, error: 'UNSUPPORTED_ACTION', action }, 400, corsHeaders);
  }

  let lastStatus = 502;
  for (const base of FUTURES_BASES) {
    try {
      const out = await fetchUpstreamJson(`${base}${path}`);
      if (out.ok) {
        return jsonResponse(out.data, 200, corsHeaders);
      }
      lastStatus = out.status || 502;
    } catch (e) {}
  }

  if (visionPath) {
    try {
      const out = await fetchUpstreamJson(`${SPOT_VISION_BASE}${visionPath}`);
      if (out.ok) {
        return jsonResponse(out.data, 200, corsHeaders);
      }
      lastStatus = out.status || lastStatus;
    } catch (e) {}
  }

  return jsonResponse(
    { ok: false, error: 'GEO_OR_UPSTREAM_BLOCKED', status: lastStatus, colo },
    502,
    corsHeaders
  );
}

async function resolveCredentials(request, env) {
  const hasServerSecrets = Boolean(env?.BINANCE_API_KEY && env?.BINANCE_API_SECRET);
  if (hasServerSecrets) {
    if (env?.PROXY_PIN) {
      const clientPin = request.headers.get('X-Proxy-Pin') || '';
      if (clientPin !== String(env.PROXY_PIN)) {
        return { error: 'INVALID_PIN', status: 401 };
      }
    }
    return {
      apiKey: String(env.BINANCE_API_KEY).trim(),
      apiSecret: String(env.BINANCE_API_SECRET).trim(),
      mode: 'server-secret'
    };
  }

  if (request.method === 'POST') {
    try {
      const body = await request.json();
      const apiKey = String(body?.apiKey || '').trim();
      const apiSecret = String(body?.apiSecret || '').trim();
      if (!apiKey || !apiSecret) {
        return { error: 'MISSING_API_CREDENTIALS', status: 400 };
      }
      return { apiKey, apiSecret, mode: 'post-body' };
    } catch (e) {
      return { error: 'INVALID_JSON_BODY', status: 400 };
    }
  }

  return { error: 'CREDENTIALS_REQUIRED_VIA_SECRET_OR_POST', status: 400 };
}

async function signedBinanceGet(path, apiKey, apiSecret) {
  const queryString = `timestamp=${Date.now()}&recvWindow=10000`;
  const signature = await signHmacSha256(queryString, apiSecret);
  const fullPath = `${path}?${queryString}&signature=${signature}`;
  let lastResult = { ok: false, status: 502, data: { msg: 'Upstream unreachable' } };

  for (const base of FUTURES_BASES) {
    try {
      const out = await fetchUpstreamJson(`${base}${fullPath}`, {
        headers: { 'X-MBX-APIKEY': apiKey }
      });
      if (!out.nonJson) {
        return out;
      }
      lastResult = { ok: false, status: out.status || 502, data: { msg: 'Non-JSON response (possible geo-block)' } };
    } catch (e) {
      lastResult = { ok: false, status: 502, data: { msg: e.message } };
    }
  }
  return lastResult;
}

function matchTpSlForPosition(pos, openOrders) {
  if (!Array.isArray(openOrders) || !openOrders.length) return { tp: null, sl: null };
  const sym = String(pos.symbol || '').toUpperCase();
  const posSide = String(pos.positionSide || 'BOTH').toUpperCase();
  const isLong = pos.dir === 'LONG';
  const expectedCloseSide = isLong ? 'SELL' : 'BUY';

  let tp = null;
  let sl = null;
  for (const o of openOrders) {
    if (String(o.symbol || '').toUpperCase() !== sym) continue;
    const oPosSide = String(o.positionSide || 'BOTH').toUpperCase();
    if (posSide !== 'BOTH' && oPosSide !== 'BOTH' && oPosSide !== posSide) continue;
    if (String(o.side || '').toUpperCase() !== expectedCloseSide) continue;

    const type = String(o.type || '').toUpperCase();
    const stopPrice = parseFloat(o.stopPrice || o.price || '0');
    if (!isFinite(stopPrice) || stopPrice <= 0) continue;

    if (type === 'TAKE_PROFIT_MARKET' || type === 'TAKE_PROFIT') {
      if (tp === null) tp = stopPrice;
    } else if (type === 'STOP_MARKET' || type === 'STOP') {
      if (sl === null) sl = stopPrice;
    }
  }
  return { tp, sl };
}

export default {
  async fetch(request, env) {
    const corsHeaders = buildCorsHeaders(request);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    const action = (url.searchParams.get('action') || 'health').toLowerCase();
    const colo = (request.cf && request.cf.colo) ? request.cf.colo : 'unknown';

    if (action === 'health') {
      return jsonResponse({
        ok: true,
        service: 'harcript-binance-proxy',
        version: '3.1',
        hasServerSecrets: Boolean(env?.BINANCE_API_KEY && env?.BINANCE_API_SECRET),
        pinProtected: Boolean(env?.PROXY_PIN),
        colo
      }, 200, corsHeaders);
    }

    if (['klines', 'ticker', 'premium', 'oi', 'price'].includes(action)) {
      return await handlePublicAction(action, url, colo, corsHeaders);
    }

    if (!['positions', 'orders', 'balance'].includes(action)) {
      return jsonResponse({ ok: false, error: 'ACTION_NOT_ALLOWED', action }, 400, corsHeaders);
    }

    const cred = await resolveCredentials(request, env);
    if (cred.error) {
      return jsonResponse({ ok: false, error: cred.error, colo }, cred.status, corsHeaders);
    }

    if (action === 'orders') {
      const ordOut = await signedBinanceGet('/fapi/v1/openOrders', cred.apiKey, cred.apiSecret);
      if (!ordOut.ok) {
        return jsonResponse({
          ok: false,
          error: ordOut.data?.msg || 'BINANCE_ERROR',
          binanceCode: ordOut.data?.code ?? null,
          colo
        }, ordOut.status >= 400 ? ordOut.status : 502, corsHeaders);
      }
      return jsonResponse({ ok: true, serverTime: Date.now(), orders: ordOut.data }, 200, corsHeaders);
    }

    if (action === 'balance') {
      const balOut = await signedBinanceGet('/fapi/v2/balance', cred.apiKey, cred.apiSecret);
      if (!balOut.ok) {
        return jsonResponse({
          ok: false,
          error: balOut.data?.msg || 'BINANCE_ERROR',
          binanceCode: balOut.data?.code ?? null,
          colo
        }, balOut.status >= 400 ? balOut.status : 502, corsHeaders);
      }
      return jsonResponse({ ok: true, serverTime: Date.now(), balances: balOut.data }, 200, corsHeaders);
    }

    // action === 'positions': fetch positionRisk + openOrders in parallel
    const [posOut, ordOut] = await Promise.all([
      signedBinanceGet('/fapi/v2/positionRisk', cred.apiKey, cred.apiSecret),
      signedBinanceGet('/fapi/v1/openOrders', cred.apiKey, cred.apiSecret)
    ]);

    if (!posOut.ok) {
      return jsonResponse({
        ok: false,
        error: posOut.data?.msg || 'BINANCE_ERROR',
        binanceCode: posOut.data?.code ?? null,
        colo
      }, posOut.status >= 400 ? posOut.status : 502, corsHeaders);
    }

    const rawPositions = Array.isArray(posOut.data) ? posOut.data : [];
    const openOrders = ordOut.ok && Array.isArray(ordOut.data) ? ordOut.data : [];

    const positions = rawPositions
      .filter(p => Math.abs(parseFloat(p.positionAmt || '0')) > 0)
      .map(p => {
        const amt = parseFloat(p.positionAmt || '0');
        const positionSide = String(p.positionSide || 'BOTH').toUpperCase();
        const dir = positionSide === 'LONG' ? 'LONG'
          : positionSide === 'SHORT' ? 'SHORT'
            : (amt >= 0 ? 'LONG' : 'SHORT');
        const sym = String(p.symbol || '').toUpperCase();
        const base = {
          id: `bn_${sym}_${positionSide}_${dir}`,
          symbol: sym,
          dir,
          positionSide,
          entry: parseFloat(p.entryPrice || '0'),
          markPrice: parseFloat(p.markPrice || '0'),
          size: Math.abs(amt),
          lev: parseFloat(p.leverage || '1') || 1,
          pnlUsdt: parseFloat(p.unRealizedProfit || '0'),
          liqPrice: parseFloat(p.liquidationPrice || '0') || null,
          marginType: String(p.marginType || 'cross').toLowerCase(),
          tp: null,
          sl: null,
          source: 'binance'
        };
        const matched = matchTpSlForPosition(base, openOrders);
        base.tp = matched.tp;
        base.sl = matched.sl;
        return base;
      });

    return jsonResponse({
      ok: true,
      serverTime: Date.now(),
      count: positions.length,
      positions,
      colo
    }, 200, corsHeaders);
  }
};
