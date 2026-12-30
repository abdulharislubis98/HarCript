'use strict';

/**
 * HarCript v3.2 — Read-Only Binance Futures Proxy Server (Zero-Dependency Node.js)
 * Deployable to non-geo-blocked regions (Frankfurt EU on Render/Koyeb, Tokyo on Fly.io).
 * Strictly allowlists public market data and READ-ONLY account position/order endpoints.
 * NEVER exposes trading, order placement, cancellation, or withdrawal endpoints.
 *
 * Environment Variables (Recommended):
 *   BINANCE_API_KEY     — Binance Read-Only API Key (only enable "Enable Reading")
 *   BINANCE_API_SECRET  — Binance Read-Only API Secret
 *   PROXY_PIN           — Optional PIN checked against X-Proxy-Pin header
 *   PORT                — HTTP port (default 8787)
 */

const http = require('http');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 8787;
const HOST = '0.0.0.0';
const MAX_BODY_BYTES = 8192;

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

function getRegion() {
  return process.env.RENDER_REGION ||
    process.env.FLY_REGION ||
    process.env.KOYEB_REGION ||
    process.env.PROXY_REGION ||
    'eu/asia';
}

function buildCorsHeaders(req) {
  const origin = req.headers.origin || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Proxy-Pin',
    'Vary': 'Origin',
    'Content-Type': 'application/json; charset=utf-8'
  };
}

function sendJson(res, status, payload, corsHeaders) {
  res.writeHead(status, corsHeaders);
  res.end(JSON.stringify(payload));
}

function signHmacSha256(message, secret) {
  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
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

function sanitizeLimit(raw, fallback = 290) {
  const n = parseInt(raw, 10);
  if (!isFinite(n) || n < 1) return fallback;
  return Math.min(1000, n);
}

async function fetchUpstreamJson(url, options = {}) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const ct = res.headers.get('content-type') || '';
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
  } catch (err) {
    return { ok: false, status: 502, error: err.message };
  } finally {
    clearTimeout(tid);
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', chunk => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('INVALID_JSON_BODY'));
      }
    });
    req.on('error', err => reject(err));
  });
}

async function resolveCredentials(req) {
  const envKey = String(process.env.BINANCE_API_KEY || '').trim();
  const envSecret = String(process.env.BINANCE_API_SECRET || '').trim();
  const envPin = String(process.env.PROXY_PIN || '').trim();

  if (envKey && envSecret) {
    if (envPin) {
      const clientPin = String(req.headers['x-proxy-pin'] || '');
      if (!timingSafeEqualStr(clientPin, envPin)) {
        return { error: 'INVALID_PIN', status: 401 };
      }
    }
    return { apiKey: envKey, apiSecret: envSecret, mode: 'server-secret' };
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const apiKey = String(body?.apiKey || '').trim();
      const apiSecret = String(body?.apiSecret || '').trim();
      if (!apiKey || !apiSecret) {
        return { error: 'MISSING_API_CREDENTIALS', status: 400 };
      }
      return { apiKey, apiSecret, mode: 'post-body' };
    } catch (err) {
      const status = err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
      return { error: err.message, status };
    }
  }

  return { error: 'MISSING_API_CREDENTIALS', status: 400 };
}

async function signedBinanceGet(path, apiKey, apiSecret) {
  const queryString = `timestamp=${Date.now()}&recvWindow=10000`;
  const signature = signHmacSha256(queryString, apiSecret);
  const fullPath = `${path}?${queryString}&signature=${signature}`;
  let lastResult = { ok: false, status: 502, data: { msg: 'Upstream unreachable' } };

  for (const base of FUTURES_BASES) {
    const out = await fetchUpstreamJson(`${base}${fullPath}`, {
      headers: { 'X-MBX-APIKEY': apiKey }
    });
    if (!out.nonJson && out.data !== undefined) {
      return out;
    }
    lastResult = {
      ok: false,
      status: out.status || 502,
      data: { msg: out.nonJson ? 'Non-JSON response (possible geo-block)' : (out.error || 'Upstream error') }
    };
  }
  return lastResult;
}

function matchTpSlForPosition(pos, openOrders) {
  if (!Array.isArray(openOrders) || !openOrders.length) return { tp: null, sl: null };
  const sym = String(pos.symbol || '').toUpperCase();
  const posSide = String(pos.positionSide || 'BOTH').toUpperCase();
  const expectedCloseSide = pos.dir === 'LONG' ? 'SELL' : 'BUY';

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

async function handlePublicAction(action, searchParams, region, corsHeaders, res) {
  const symbol = sanitizeSymbol(searchParams.get('symbol'));
  const interval = sanitizeInterval(searchParams.get('interval'));
  const limit = sanitizeLimit(searchParams.get('limit'), 290);
  const endTimeRaw = searchParams.get('endTime');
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
    return sendJson(res, 400, { ok: false, error: 'UNSUPPORTED_ACTION', action }, corsHeaders);
  }

  let lastStatus = 502;
  for (const base of FUTURES_BASES) {
    const out = await fetchUpstreamJson(`${base}${path}`);
    if (out.ok) {
      return sendJson(res, 200, out.data, corsHeaders);
    }
    lastStatus = out.status || 502;
  }

  if (visionPath) {
    const out = await fetchUpstreamJson(`${SPOT_VISION_BASE}${visionPath}`);
    if (out.ok) {
      return sendJson(res, 200, out.data, corsHeaders);
    }
    lastStatus = out.status || lastStatus;
  }

  return sendJson(res, 502, {
    ok: false,
    error: 'GEO_OR_UPSTREAM_BLOCKED',
    status: lastStatus,
    region
  }, corsHeaders);
}

const server = http.createServer(async (req, res) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const action = (parsedUrl.searchParams.get('action') || 'health').toLowerCase();
  const region = getRegion();

  try {
    if (action === 'health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'harcript-binance-proxy-node',
        version: '3.2',
        hasServerSecrets: Boolean(process.env.BINANCE_API_KEY && process.env.BINANCE_API_SECRET),
        pinProtected: Boolean(process.env.PROXY_PIN),
        region
      }, corsHeaders);
    }

    if (['klines', 'ticker', 'price', 'premium', 'oi'].includes(action)) {
      return await handlePublicAction(action, parsedUrl.searchParams, region, corsHeaders, res);
    }

    if (!['positions', 'orders', 'balance'].includes(action)) {
      return sendJson(res, 400, { ok: false, error: 'ACTION_NOT_ALLOWED', action }, corsHeaders);
    }

    const cred = await resolveCredentials(req);
    if (cred.error) {
      return sendJson(res, cred.status, { ok: false, error: cred.error, region }, corsHeaders);
    }

    if (action === 'orders') {
      const ordOut = await signedBinanceGet('/fapi/v1/openOrders', cred.apiKey, cred.apiSecret);
      if (!ordOut.ok) {
        return sendJson(res, ordOut.status >= 400 ? ordOut.status : 502, {
          ok: false,
          error: ordOut.data?.msg || 'BINANCE_ERROR',
          binanceCode: ordOut.data?.code ?? null,
          region
        }, corsHeaders);
      }
      return sendJson(res, 200, { ok: true, serverTime: Date.now(), orders: ordOut.data, region }, corsHeaders);
    }

    if (action === 'balance') {
      const balOut = await signedBinanceGet('/fapi/v2/balance', cred.apiKey, cred.apiSecret);
      if (!balOut.ok) {
        return sendJson(res, balOut.status >= 400 ? balOut.status : 502, {
          ok: false,
          error: balOut.data?.msg || 'BINANCE_ERROR',
          binanceCode: balOut.data?.code ?? null,
          region
        }, corsHeaders);
      }
      return sendJson(res, 200, { ok: true, serverTime: Date.now(), balances: balOut.data, region }, corsHeaders);
    }

    // action === 'positions': fetch positionRisk + openOrders in parallel
    const [posOut, ordOut] = await Promise.all([
      signedBinanceGet('/fapi/v2/positionRisk', cred.apiKey, cred.apiSecret),
      signedBinanceGet('/fapi/v1/openOrders', cred.apiKey, cred.apiSecret)
    ]);

    if (!posOut.ok) {
      return sendJson(res, posOut.status >= 400 ? posOut.status : 502, {
        ok: false,
        error: posOut.data?.msg || 'BINANCE_ERROR',
        binanceCode: posOut.data?.code ?? null,
        region
      }, corsHeaders);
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

    return sendJson(res, 200, {
      ok: true,
      serverTime: Date.now(),
      count: positions.length,
      positions,
      region
    }, corsHeaders);
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err.message || 'INTERNAL_ERROR', region }, corsHeaders);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[harcript-binance-proxy] listening on http://${HOST}:${PORT} (region=${getRegion()})`);
});
