(function () {
  'use strict';

  const Q = window.HarCriptQuant;
  const C = window.HarCriptChart;

  // =========================================================================
  // 1. CONSTANTS & SAFE STORAGE STATE
  // =========================================================================
  const DEFAULT_FUTURES_PAIRS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT', 'INITUSDT'];
  const NAIK_TURUN_PAIRS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT'];
  const SCALPER_TFS = Q.SCALPER_TFS;
  const VISIBLE_CANDLES = Q.VISIBLE_CANDLES;
  const FETCH_CANDLES = Q.FETCH_CANDLES;
  const SIGNAL_EXPIRY_MS = 90 * 60 * 1000;
  const MAX_HISTORY = 30;
  const HOST_COOLDOWN_MS = 60 * 1000;

  const BASE_PRICES = {
    BTCUSDT: 68500,
    ETHUSDT: 2450,
    BNBUSDT: 615,
    SOLUSDT: 168,
    XRPUSDT: 0.62,
    INITUSDT: 0.45,
    DOGEUSDT: 0.165,
    SUIUSDT: 2.15,
    PEPEUSDT: 0.0000105,
    ADAUSDT: 0.42,
    AVAXUSDT: 28.5,
    LINKUSDT: 13.8
  };

  const NT_CONFIG = {
    '5m': { sessionMs: 5 * 60 * 1000, subInterval: '1m', subMs: 60 * 1000, stepsPerSession: 5, stepUnitLabel: 'Menit ke-' },
    '15m': { sessionMs: 15 * 60 * 1000, subInterval: '1m', subMs: 60 * 1000, stepsPerSession: 15, stepUnitLabel: 'Menit ke-' },
    '1h': { sessionMs: 60 * 60 * 1000, subInterval: '5m', subMs: 5 * 60 * 1000, stepsPerSession: 12, stepUnitLabel: 'Menit ke-' },
    '1d': { sessionMs: 24 * 60 * 60 * 1000, subInterval: '1h', subMs: 60 * 60 * 1000, stepsPerSession: 24, stepUnitLabel: 'Jam ke-' }
  };

  function safeGetStorage(key, fallback) {
    try {
      const val = localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function safeSetStorage(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch (e) {}
  }

  const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
  const GEMINI_FREE_FALLBACK_CHAIN = [
    'gemini-3.5-flash-lite',
    'gemini-helium',
    'gemini-3.6-flash',
    'gemini-3.8-flash',
    'gemini-3-flash-preview',
    'gemini-4-hydrogen',
    'gemini-3.1-flash-lite'
  ];
  const GEMINI_PAID_ONLY_MODELS = [
    'gemini-4-carbon',
    'gemini-4-neon',
    'gemini-3.1-pro-preview'
  ];

  function isNonTextGeminiModel(id) {
    const lower = String(id || '').toLowerCase();
    return (
      lower.includes('image') ||
      lower.includes('imagen') ||
      lower.includes('tts') ||
      lower.includes('robotics') ||
      lower.includes('computer-use') ||
      lower.includes('embedding') ||
      lower.includes('aqa') ||
      lower.includes('veo') ||
      lower.includes('audio') ||
      lower.includes('live') ||
      lower.includes('transcribe') ||
      lower.includes('omni') ||
      lower.includes('decision') ||
      lower.includes('nano-banana') ||
      lower.includes('lyria') ||
      lower.includes('genie') ||
      lower.includes('deep-research') ||
      lower.includes('antigravity')
    );
  }

  function isDeprecatedGeminiModel(id) {
    const lower = String(id || '').toLowerCase().replace(/^models\//i, '').trim();
    return (
      lower.startsWith('gemini-1.') ||
      lower.startsWith('gemini-2.0') ||
      lower.startsWith('gemini-2.5') ||
      lower === 'gemini-3.0-flash' ||
      lower === 'gemini-3-pro-preview' ||
      lower === 'gemini-3.1-flash-lite-preview' ||
      lower === 'gemini-3.5-flash' ||
      lower === 'gemini-3.7-flash' ||
      lower === 'gemini-4-argon'
    );
  }

  function normalizeGeminiModel(rawModel) {
    const clean = String(rawModel || '').replace(/^models\//i, '').trim();
    if (!clean || isNonTextGeminiModel(clean)) {
      return DEFAULT_GEMINI_MODEL;
    }
    if (clean === 'gemini-2.5-pro' || clean === 'gemini-3.7-flash') {
      return 'gemini-3.8-flash';
    }
    if (clean === 'gemini-3.5-flash') {
      return 'gemini-3.6-flash';
    }
    if (clean === 'gemini-4-argon') {
      return 'gemini-4-carbon';
    }
    if (isDeprecatedGeminiModel(clean)) {
      return DEFAULT_GEMINI_MODEL;
    }
    return clean;
  }

  let savedFuturesPairs = [...DEFAULT_FUTURES_PAIRS];
  try {
    const parsed = JSON.parse(safeGetStorage('harcrypt_futures_pairs', 'null'));
    if (Array.isArray(parsed) && parsed.length > 0) savedFuturesPairs = parsed;
  } catch (e) {}

  let savedHistory = [];
  try {
    const parsedHist = JSON.parse(safeGetStorage('harcrypt_signal_history', '[]'));
    if (Array.isArray(parsedHist)) savedHistory = parsedHist.slice(0, MAX_HISTORY);
  } catch (e) {}

  let savedCalc = { marginUsdt: 100, riskPct: 2, leverage: 10 };
  try {
    const parsedCalc = JSON.parse(safeGetStorage('harcrypt_pos_calc', 'null'));
    if (parsedCalc && typeof parsedCalc === 'object') {
      savedCalc = {
        marginUsdt: Number(parsedCalc.marginUsdt) || 100,
        riskPct: Number(parsedCalc.riskPct) || 2,
        leverage: Number(parsedCalc.leverage) || 10
      };
    }
  } catch (e) {}

  const initialFuturesSym = safeGetStorage('harcrypt_futures_symbol', savedFuturesPairs[0] || 'BTCUSDT');
  const validInitialFuturesSym = savedFuturesPairs.includes(initialFuturesSym)
    ? initialFuturesSym
    : (savedFuturesPairs[0] || 'BTCUSDT');

  const initialNtSym = safeGetStorage('harcrypt_nt_symbol', 'BTCUSDT');
  const validInitialNtSym = NAIK_TURUN_PAIRS.includes(initialNtSym) ? initialNtSym : 'BTCUSDT';

  const savedNtDur = safeGetStorage('harcrypt_nt_dur', '5m');
  const validInitialNtDur = ['5m', '15m', '1h', '1d'].includes(savedNtDur) ? savedNtDur : '5m';

  const savedChartLayout = safeGetStorage('harcrypt_chart_layout', '');
  const initialChartLayout = (savedChartLayout === 'single' || savedChartLayout === 'grid')
    ? savedChartLayout
    : (window.innerWidth < 1024 ? 'single' : 'grid');

  const savedActiveTf = safeGetStorage('harcrypt_active_tf', '15m');
  const initialActiveTf = SCALPER_TFS.includes(savedActiveTf) ? savedActiveTf : '15m';

  const DEFAULT_PROXY_URL = 'https://har-cript.vercel.app';

  let savedHcManual = [];
  try {
    const p = JSON.parse(safeGetStorage('harcrypt_hc_manual_positions', '[]'));
    if (Array.isArray(p)) savedHcManual = p;
  } catch (e) {}

  let savedHcSynced = [];
  try {
    const p = JSON.parse(safeGetStorage('harcrypt_hc_synced_positions', '[]'));
    if (Array.isArray(p)) savedHcSynced = p;
  } catch (e) {}

  const MAX_DISKUSI_MESSAGES = 30;
  let savedDiskusiMessages = [];
  try {
    const dm = JSON.parse(safeGetStorage('harcrypt_diskusi_messages', '[]'));
    if (Array.isArray(dm)) {
      savedDiskusiMessages = dm
        .filter(m => m && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string')
        .slice(-MAX_DISKUSI_MESSAGES);
    }
  } catch (e) {}

  const rawSavedGeminiModel = safeGetStorage('harcrypt_gemini_model', DEFAULT_GEMINI_MODEL);
  const initialGeminiModel = normalizeGeminiModel(rawSavedGeminiModel);
  if (rawSavedGeminiModel && rawSavedGeminiModel !== initialGeminiModel) {
    safeSetStorage('harcrypt_gemini_model', initialGeminiModel);
  }

  const state = {
    mode: 'futures',
    futuresSymbol: validInitialFuturesSym,
    chartsSymbol: '',
    ntSymbol: validInitialNtSym,
    futuresPairs: savedFuturesPairs,
    ntDuration: validInitialNtDur,
    chartLayout: initialChartLayout,
    activeTf: initialActiveTf,
    showSignalOverlay: safeGetStorage('harcrypt_show_overlay', '1') !== '0',
    apiKey: safeGetStorage('harcrypt_gemini_key', safeGetStorage('hc_gemini_key', '')),
    geminiModel: initialGeminiModel,
    geminiModelCooldownUntil: {},
    geminiDeadModels: {},
    proxyUrl: safeGetStorage('harcrypt_proxy_url', DEFAULT_PROXY_URL).replace(/\/+$/, ''),
    binanceKey: safeGetStorage('harcrypt_binance_key', ''),
    binanceSecret: safeGetStorage('harcrypt_binance_secret', ''),
    proxyPin: safeGetStorage('harcrypt_proxy_pin', ''),
    hcManualPositions: savedHcManual,
    hcSyncedPositions: savedHcSynced,
    hcDraftDir: 'LONG',
    hcLastReportText: '',
    hcLastAudits: [],
    hcPriceCache: {},
    hcChartsCache: {},
    diskusiMessages: savedDiskusiMessages,
    diskusiFocus: 'auto',
    isDiskusiSending: false,
    diskusiAbortController: null,
    diskusiCancelled: false,
    availableModels: [],
    apiSource: 'fapi',
    lastWorkingHost: safeGetStorage('harcrypt_working_host', 'fapi'),
    hostFailUntil: { fapi: 0, proxy: 0, spot: 0, vision: 0 },
    lastGeneratedSignalText: '',
    activeSignal: null,
    activeSignalHistoryId: null,
    signalHistory: savedHistory,
    posCalc: savedCalc,
    crosshairIdx: { '5m': null, '15m': null, '30m': null, '1h': null },
    isRefreshing: false,
    isAnalyzing: false,
    isHcAnalyzing: false,
    isAuditingHistory: false,
    refreshTimer: null,
    tickerPollTimer: null,
    clockTimer: null,
    priceWs: null,
    wsSymbol: '',
    wsReconnectTimer: null,
    resizeObserver: null,
    activeAbortController: null,
    analysisCancelled: false,
    paintTimer: null,
    lastPaintAt: 0,
    ticker: {
      lastPrice: 0,
      markPrice: 0,
      priceChangePercent: 0,
      highPrice: 0,
      lowPrice: 0
    },
    futuresMeta: {
      fundingRate: null,
      nextFundingTime: null,
      openInterest: null
    },
    chartsData: {},
    ntCache: {}
  };

  // =========================================================================
  // 2. PWA SERVICE WORKER REGISTRATION
  // =========================================================================
  function initPWA() {
    if (!('serviceWorker' in navigator) || !window.location.protocol.startsWith('http')) return;
    navigator.serviceWorker.register('./sw.js', { scope: './' })
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              showToast('Versi baru HarCript siap! Refresh untuk update.', 'info', 4500);
            }
          });
        });
      })
      .catch(() => {});
  }

  // =========================================================================
  // 3. WIB CLOCK, FORMATTING & UI HELPERS
  // =========================================================================
  function formatWibTime(ms, includeSeconds = true) {
    try {
      const opts = {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      };
      if (includeSeconds) opts.second = '2-digit';
      return new Intl.DateTimeFormat('id-ID', opts).format(new Date(ms)).replace(/\./g, ':') + ' WIB';
    } catch (e) {
      return '--:-- WIB';
    }
  }

  function formatWibDateTime(ms) {
    try {
      const d = new Date(ms);
      const dt = new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(d).replace(/\./g, ':');
      return `${dt} WIB`;
    } catch (e) {
      return '--';
    }
  }

  function updateWibClocks() {
    const nowStr = formatWibTime(Date.now(), true);
    const hdrClock = document.getElementById('hdrWibClock');
    const ntClock = document.getElementById('ntWibClock');
    if (hdrClock) hdrClock.textContent = nowStr;
    if (ntClock) ntClock.textContent = nowStr;
  }

  function getActiveSymbol() {
    return state.mode === 'futures' ? state.futuresSymbol : state.ntSymbol;
  }

  function showToast(message, type = 'info', durationMs = 2800) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const styles = {
      success: 'bg-hc-card border-hc-green text-hc-green',
      warn: 'bg-hc-card border-hc-gold text-hc-gold',
      error: 'bg-hc-card border-hc-red text-hc-red',
      info: 'bg-hc-card border-hc-cyan text-hc-cyan'
    };
    const el = document.createElement('div');
    el.className = `px-3.5 py-2.5 rounded-xl border text-xs font-extrabold shadow-2xl transition-all duration-300 ${styles[type] || styles.info}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(-6px)';
      setTimeout(() => el.remove(), 300);
    }, durationMs);
  }

  function updateConnBadge(sourceKey, labelText) {
    state.apiSource = sourceKey;
    const dot = document.getElementById('connDot');
    const lbl = document.getElementById('connLabel');
    if (lbl) lbl.textContent = labelText;
    if (dot) {
      let color = 'bg-hc-green';
      if (sourceKey === 'synthetic') color = 'bg-hc-red';
      else if (sourceKey === 'spot' || sourceKey === 'vision') color = 'bg-hc-gold';
      dot.className = `w-2 h-2 rounded-full ${color} live-dot shrink-0`;
    }
  }

  function updateHistoryCountBadge() {
    const count = state.signalHistory.filter(h => h.status === 'ACTIVE').length;
    const badgeDesktop = document.getElementById('historyBadgeDesktop');
    const badgeMobile = document.getElementById('historyBadgeMobile');
    [badgeDesktop, badgeMobile].forEach(el => {
      if (!el) return;
      if (count > 0) {
        el.textContent = String(count);
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });
  }

  // =========================================================================
  // 4. SMART BINANCE FAILOVER & MARKET DATA FETCHING
  // =========================================================================
  async function fetchJsonWithTimeout(url, timeoutMs = 3500) {
    const controller = new AbortController();
    const id = setTimeout(() => {
      try { controller.abort(); } catch (e) {}
    }, timeoutMs);
    try {
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      clearTimeout(id);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      clearTimeout(id);
      throw err;
    }
  }

  async function fetchWithFallback(fapiUrl, spotUrl, visionUrl, proxyUrl = '') {
    const now = Date.now();
    const entries = [
      { key: 'fapi', url: fapiUrl, label: 'Live REST Futures' },
      { key: 'proxy', url: proxyUrl, label: 'Proxy Futures (CF)' },
      { key: 'spot', url: spotUrl, label: 'Fallback Spot (Non-Futures)' },
      { key: 'vision', url: visionUrl, label: 'Fallback Vision (Spot)' }
    ].filter(e => Boolean(e.url));

    // Prioritize last working host, then non-cooled-down hosts
    const sorted = [
      ...entries.filter(e => e.key === state.lastWorkingHost && now >= (state.hostFailUntil[e.key] || 0)),
      ...entries.filter(e => e.key !== state.lastWorkingHost && now >= (state.hostFailUntil[e.key] || 0)),
      ...entries.filter(e => now < (state.hostFailUntil[e.key] || 0))
    ];

    let lastErr = new Error('No Binance endpoint available');
    for (const candidate of sorted) {
      try {
        const data = await fetchJsonWithTimeout(candidate.url, 3500);
        if (data && data.ok === false && data.error) {
          throw new Error(data.error);
        }
        state.lastWorkingHost = candidate.key;
        state.hostFailUntil[candidate.key] = 0;
        safeSetStorage('harcrypt_working_host', candidate.key);

        const wsOpen = state.priceWs && state.priceWs.readyState === WebSocket.OPEN;
        if (!wsOpen) {
          updateConnBadge(candidate.key, candidate.label);
        }
        return data;
      } catch (err) {
        state.hostFailUntil[candidate.key] = Date.now() + HOST_COOLDOWN_MS;
        lastErr = err;
      }
    }
    throw lastErr;
  }

  function generateSyntheticKlines(symbol, interval, limit) {
    const stepMs = Q.TF_MS_MAP[interval] || 60000;
    const now = Date.now();
    const alignedNow = Q.getSessionWindowMs(now, interval).start;
    let price = BASE_PRICES[symbol] || 100;
    let seed = symbol.split('').reduce((a, c) => a + c.charCodeAt(0), 0) + limit + stepMs;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    const bars = [];
    for (let i = limit - 1; i >= 0; i--) {
      const openTime = alignedNow - i * stepMs;
      const pctMove = (rand() - 0.494) * 0.0075;
      const open = price;
      const close = Math.max(price * 0.1, open * (1 + pctMove));
      const wickUp = Math.abs(rand()) * 0.0035 * open;
      const wickDn = Math.abs(rand()) * 0.0035 * open;
      const high = Math.max(open, close) + wickUp;
      const low = Math.min(open, close) - wickDn;
      const volume = (600 + rand() * 3400) * (1000 / Math.max(1, BASE_PRICES[symbol] || 100));
      bars.push({
        openTime, open, high, low, close, volume,
        closeTime: openTime + stepMs - 1
      });
      price = close;
    }
    return bars;
  }

  function scheduleChartRepaint(immediate = false) {
    if (state.mode !== 'futures') return;
    const now = Date.now();
    if (immediate || now - state.lastPaintAt >= 600) {
      if (state.paintTimer) {
        clearTimeout(state.paintTimer);
        state.paintTimer = null;
      }
      state.lastPaintAt = now;
      requestAnimationFrame(() => renderVisibleFuturesCharts());
      return;
    }
    if (!state.paintTimer) {
      state.paintTimer = setTimeout(() => {
        state.paintTimer = null;
        state.lastPaintAt = Date.now();
        requestAnimationFrame(() => renderVisibleFuturesCharts());
      }, Math.max(80, 600 - (now - state.lastPaintAt)));
    }
  }

  function applyLivePriceTick(newLast, newMark = null, high24 = null, low24 = null, open24 = null) {
    const last = Number(newLast);
    if (!isFinite(last) || last <= 0) return;

    state.ticker.lastPrice = last;
    if (newMark !== null && isFinite(Number(newMark)) && Number(newMark) > 0) {
      state.ticker.markPrice = Number(newMark);
    } else if (!state.ticker.markPrice) {
      state.ticker.markPrice = last;
    }
    if (high24 !== null && isFinite(Number(high24)) && Number(high24) > 0) {
      state.ticker.highPrice = Number(high24);
    }
    if (low24 !== null && isFinite(Number(low24)) && Number(low24) > 0) {
      state.ticker.lowPrice = Number(low24);
    }
    if (open24 !== null && isFinite(Number(open24)) && Number(open24) > 0) {
      state.ticker.priceChangePercent = ((last - Number(open24)) / Number(open24)) * 100;
    }

    updateHeaderTickerUI();

    if (state.mode === 'futures' && state.chartsSymbol === state.futuresSymbol) {
      let updatedAny = false;
      SCALPER_TFS.forEach(tf => {
        const tfData = state.chartsData[tf];
        if (tfData && Array.isArray(tfData.candles) && tfData.candles.length > 0) {
          const c = tfData.candles[tfData.candles.length - 1];
          c.close = last;
          if (last > c.high) c.high = last;
          if (last < c.low) c.low = last;
          updatedAny = true;
        }
      });
      if (updatedAny) scheduleChartRepaint(false);
    } else if (state.mode === 'naikturun') {
      const cacheKey = `${state.ntSymbol}_${state.ntDuration}`;
      const entry = state.ntCache[cacheKey];
      if (entry && entry.audit) {
        entry.audit.activeCurrent = last;
        updateLiveSessionHeader(entry.audit);
      }
    }

    const activeSym = getActiveSymbol();
    state.hcPriceCache[activeSym] = {
      lastPrice: last,
      markPrice: state.ticker.markPrice || last,
      highPrice: state.ticker.highPrice || last,
      lowPrice: state.ticker.lowPrice || last,
      priceChangePercent: state.ticker.priceChangePercent || 0,
      ts: Date.now()
    };
    if (state.mode === 'harcheck') {
      renderHarCheckList();
      updateHcDraftPreview();
    }

    autoAuditSignalHistory(activeSym, last);
  }

  function connectBinanceLiveStream(symbol) {
    const cleanSym = String(symbol || '').toLowerCase();
    if (!cleanSym) return;
    if (state.priceWs && state.wsSymbol === cleanSym && state.priceWs.readyState <= 1) return;

    if (state.wsReconnectTimer) {
      clearTimeout(state.wsReconnectTimer);
      state.wsReconnectTimer = null;
    }
    if (state.priceWs) {
      try {
        state.priceWs.onclose = null;
        state.priceWs.onerror = null;
        state.priceWs.close();
      } catch (e) {}
      state.priceWs = null;
    }

    state.wsSymbol = cleanSym;
    const wsUrl = `wss://fstream.binance.com/stream?streams=${cleanSym}@markPrice@1s/${cleanSym}@miniTicker`;

    try {
      const ws = new WebSocket(wsUrl);
      state.priceWs = ws;

      ws.onopen = () => {
        if (state.wsSymbol === cleanSym) {
          updateConnBadge('fapi', 'Live WS Futures');
        }
      };

      ws.onmessage = (evt) => {
        if (document.hidden) return;
        try {
          const msg = JSON.parse(evt.data);
          const stream = msg.stream || '';
          const d = msg.data || msg;
          if (stream.includes('@markPrice')) {
            const mark = parseFloat(d.p);
            if (isFinite(mark) && mark > 0) {
              state.ticker.markPrice = mark;
              const markEl = document.getElementById('hdrMarkPrice');
              if (markEl) markEl.textContent = Q.formatPrice(mark);
            }
            if (d.r !== undefined && isFinite(parseFloat(d.r))) {
              state.futuresMeta.fundingRate = parseFloat(d.r);
            }
            if (d.T !== undefined && isFinite(Number(d.T))) {
              state.futuresMeta.nextFundingTime = Number(d.T);
            }
            updateFuturesMetaUI();
          } else if (stream.includes('@miniTicker') || d.e === '24hrMiniTicker') {
            const last = parseFloat(d.c);
            const hi = parseFloat(d.h);
            const lo = parseFloat(d.l);
            const op = parseFloat(d.o);
            if (isFinite(last) && last > 0) {
              applyLivePriceTick(last, null, hi, lo, op);
            }
          }
        } catch (e) {}
      };

      ws.onerror = () => {};

      ws.onclose = () => {
        if (state.wsSymbol === cleanSym && !document.hidden) {
          state.wsReconnectTimer = setTimeout(() => {
            connectBinanceLiveStream(symbol);
          }, 4000);
        }
      };
    } catch (e) {}
  }

  async function pollFastLivePrice(symbol) {
    if (document.hidden || state.isAnalyzing) return;
    if (state.priceWs && state.priceWs.readyState === WebSocket.OPEN) return;

    try {
      const tData = await fetchWithFallback(
        `https://fapi.binance.com/fapi/v1/ticker/price?symbol=${symbol}`,
        `https://api.binance.com/api/v3/ticker/price?symbol=${symbol}`,
        `https://data-api.binance.vision/api/v3/ticker/price?symbol=${symbol}`
      );
      const last = tData && tData.price ? parseFloat(tData.price) : NaN;
      if (isFinite(last) && last > 0) {
        applyLivePriceTick(last);
      }
    } catch (e) {}
  }

  async function fetchTickerData(symbol) {
    const fapiTicker = `https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${symbol}`;
    const spotTicker = `https://api.binance.com/api/v3/ticker/24hr?symbol=${symbol}`;
    const visionTicker = `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${symbol}`;
    const proxyTicker = state.proxyUrl ? `${state.proxyUrl}/?action=ticker&symbol=${encodeURIComponent(symbol)}` : '';

    const fetchPrem = () => Date.now() >= (state.hostFailUntil.fapi || 0)
      ? fetchJsonWithTimeout(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${symbol}`, 3500).catch(() => null)
      : (state.proxyUrl && Date.now() >= (state.hostFailUntil.proxy || 0)
        ? fetchJsonWithTimeout(`${state.proxyUrl}/?action=premium&symbol=${encodeURIComponent(symbol)}`, 3500).catch(() => null)
        : Promise.resolve(null));

    const fetchOi = () => Date.now() >= (state.hostFailUntil.fapi || 0)
      ? fetchJsonWithTimeout(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${symbol}`, 3500).catch(() => null)
      : (state.proxyUrl && Date.now() >= (state.hostFailUntil.proxy || 0)
        ? fetchJsonWithTimeout(`${state.proxyUrl}/?action=oi&symbol=${encodeURIComponent(symbol)}`, 3500).catch(() => null)
        : Promise.resolve(null));

    try {
      const [tData, mData, oiData] = await Promise.all([
        fetchWithFallback(fapiTicker, spotTicker, visionTicker, proxyTicker),
        fetchPrem(),
        fetchOi()
      ]);

      if (symbol !== getActiveSymbol()) return;

      const last = parseFloat(tData.lastPrice);
      const mark = mData && mData.markPrice ? parseFloat(mData.markPrice) : last;
      const chg = parseFloat(tData.priceChangePercent || 0);
      const hi = parseFloat(tData.highPrice || last);
      const lo = parseFloat(tData.lowPrice || last);

      if (mData && mData.lastFundingRate !== undefined) {
        const fr = parseFloat(mData.lastFundingRate);
        if (isFinite(fr)) state.futuresMeta.fundingRate = fr;
      }
      if (mData && mData.nextFundingTime) {
        state.futuresMeta.nextFundingTime = Number(mData.nextFundingTime);
      }
      if (oiData && oiData.openInterest !== undefined) {
        const oi = parseFloat(oiData.openInterest);
        if (isFinite(oi)) state.futuresMeta.openInterest = oi;
      }

      if (isFinite(last) && last > 0) {
        state.ticker = { lastPrice: last, markPrice: mark, priceChangePercent: chg, highPrice: hi, lowPrice: lo };
        state.hcPriceCache[symbol] = { lastPrice: last, markPrice: mark, priceChangePercent: chg, highPrice: hi, lowPrice: lo, ts: Date.now() };
        updateHeaderTickerUI();
        updateFuturesMetaUI();
        return;
      }
    } catch (err) {}

    if (symbol !== getActiveSymbol()) return;
    const fallbackBase = (state.chartsSymbol === symbol && state.ticker.lastPrice) ? state.ticker.lastPrice : (BASE_PRICES[symbol] || 100);
    const jitter = fallbackBase * (1 + (Math.random() - 0.5) * 0.0005);
    state.ticker = {
      lastPrice: jitter,
      markPrice: jitter * 1.0001,
      priceChangePercent: state.ticker.priceChangePercent || 0.85,
      highPrice: jitter * 1.021,
      lowPrice: jitter * 0.979
    };
    state.hcPriceCache[symbol] = { ...state.ticker, ts: Date.now() };
    updateConnBadge('synthetic', 'Mode Simulasi Offline');
    updateHeaderTickerUI();
    updateFuturesMetaUI();
  }

  async function fetchKlines(symbol, interval, limit = FETCH_CANDLES) {
    const fapiUrl = `https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
    const spotUrl = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
    const visionUrl = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
    const proxyUrl = state.proxyUrl ? `${state.proxyUrl}/?action=klines&symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}` : '';
    try {
      const raw = await fetchWithFallback(fapiUrl, spotUrl, visionUrl, proxyUrl);
      if (!Array.isArray(raw) || raw.length === 0) throw new Error('Empty klines');
      return raw.map(k => ({
        openTime: Number(k[0]),
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
        volume: parseFloat(k[5]),
        closeTime: Number(k[6])
      }));
    } catch (err) {
      updateConnBadge('synthetic', 'Mode Simulasi Offline');
      return generateSyntheticKlines(symbol, interval, limit);
    }
  }

  function updateHeaderTickerUI() {
    const { lastPrice, markPrice, priceChangePercent, highPrice, lowPrice } = state.ticker;
    const lastEl = document.getElementById('hdrLastPrice');
    const markEl = document.getElementById('hdrMarkPrice');
    const chgEl = document.getElementById('hdrChange24h');
    const hiEl = document.getElementById('hdrHigh24h');
    const loEl = document.getElementById('hdrLow24h');

    if (lastEl) lastEl.textContent = Q.formatPrice(lastPrice);
    if (markEl) markEl.textContent = Q.formatPrice(markPrice);
    if (hiEl) hiEl.textContent = Q.formatPrice(highPrice);
    if (loEl) loEl.textContent = Q.formatPrice(lowPrice);
    if (chgEl) {
      const sign = priceChangePercent >= 0 ? '+' : '';
      chgEl.textContent = `${sign}${priceChangePercent.toFixed(2)}%`;
      chgEl.className = `font-num font-extrabold ${priceChangePercent >= 0 ? 'text-hc-green' : 'text-hc-red'}`;
    }
  }

  function updateFuturesMetaUI() {
    const frEl = document.getElementById('hdrFundingRate');
    const oiEl = document.getElementById('hdrOpenInterest');
    const spEl = document.getElementById('hdrMarkSpread');

    if (frEl) {
      if (state.futuresMeta.fundingRate !== null) {
        const pct = state.futuresMeta.fundingRate * 100;
        frEl.textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(4)}%`;
        frEl.className = `font-num font-bold ${pct >= 0.05 ? 'text-hc-red' : pct <= -0.03 ? 'text-hc-green' : 'text-hc-gold'}`;
      } else {
        frEl.textContent = '--';
        frEl.className = 'font-num font-bold text-slate-400';
      }
    }
    if (oiEl) {
      oiEl.textContent = state.futuresMeta.openInterest !== null
        ? Q.formatCompactNumber(state.futuresMeta.openInterest)
        : '--';
    }
    if (spEl) {
      if (state.ticker.lastPrice > 0 && state.ticker.markPrice > 0) {
        const sp = ((state.ticker.markPrice - state.ticker.lastPrice) / state.ticker.lastPrice) * 100;
        spEl.textContent = `${sp >= 0 ? '+' : ''}${sp.toFixed(3)}%`;
      } else {
        spEl.textContent = '--';
      }
    }
  }

  // =========================================================================
  // 5. DATA REFRESH ORCHESTRATOR
  // =========================================================================
  async function refreshFuturesData() {
    const sym = state.futuresSymbol;
    const results = await Promise.all(
      SCALPER_TFS.map(async tf => {
        const raw = await fetchKlines(sym, tf, FETCH_CANDLES);
        return { tf, computed: Q.computeTimeframeData(raw, VISIBLE_CANDLES) };
      })
    );
    if (state.futuresSymbol !== sym) return;
    state.chartsSymbol = sym;
    results.forEach(({ tf, computed }) => {
      state.chartsData[tf] = computed;
    });
    updateTfPillBiasDots();
    scheduleChartRepaint(true);
  }

  async function fetchFastActiveSession(symbol, durationKey) {
    const cfg = NT_CONFIG[durationKey];
    const win = Q.getSessionWindowMs(Date.now(), durationKey);
    const barsNeeded = cfg.stepsPerSession + 2;
    try {
      const subBars = await fetchKlines(symbol, cfg.subInterval, barsNeeded);
      const activeBars = subBars.filter(b => b.openTime >= win.start && b.openTime < win.end);
      const activeOpen = activeBars.length > 0
        ? activeBars[0].open
        : (state.ticker.lastPrice || BASE_PRICES[symbol] || 100);
      const activeCurrent = state.ticker.lastPrice ||
        (activeBars.length > 0 ? activeBars[activeBars.length - 1].close : activeOpen);

      const quickAudit = {
        symbol, durationKey, cfg,
        sessionCount: 100,
        currentSessionStart: win.start,
        currentSessionEnd: win.end,
        activeOpen, activeCurrent,
        checkpoints: [],
        isQuickPreview: true
      };
      const cacheKey = `${symbol}_${durationKey}`;
      if (!state.ntCache[cacheKey]) {
        state.ntCache[cacheKey] = { audit: quickAudit, timestamp: 0 };
      } else {
        state.ntCache[cacheKey].audit.currentSessionStart = win.start;
        state.ntCache[cacheKey].audit.currentSessionEnd = win.end;
        state.ntCache[cacheKey].audit.activeOpen = activeOpen;
        state.ntCache[cacheKey].audit.activeCurrent = activeCurrent;
      }
      if (state.ntSymbol === symbol && state.ntDuration === durationKey) {
        updateLiveSessionHeader(state.ntCache[cacheKey].audit);
      }
    } catch (e) {}
  }

  async function refreshNaikTurunData(forceFetch = false) {
    const sym = state.ntSymbol;
    const dur = state.ntDuration;
    const cacheKey = `${sym}_${dur}`;
    const cached = state.ntCache[cacheKey];
    const container = document.getElementById('ntAuditContent');

    const fastPromise = fetchFastActiveSession(sym, dur);

    if (!forceFetch && cached && !cached.audit.isQuickPreview && (Date.now() - cached.timestamp < 30000)) {
      await fastPromise;
      renderNaikTurunUI(cached.audit);
      return;
    }

    if (container && (!cached || cached.audit.isQuickPreview)) {
      container.innerHTML = `<div class="bg-hc-card border border-hc-border rounded-xl p-8 text-center text-xs font-bold text-slate-300 animate-pulse">Mengaudit data historis 100 sesi terakhir untuk ${Q.escapeHtml(sym)} (${dur.toUpperCase()})...</div>`;
    }

    await fastPromise;
    const audit = await computeNaikTurunAudit(dur);
    if (state.ntSymbol !== sym || state.ntDuration !== dur) return;
    state.ntCache[cacheKey] = { audit, timestamp: Date.now() };
    renderNaikTurunUI(audit);
  }

  async function refreshAllData(forceFull = false) {
    if (!forceFull && (document.hidden || state.isAnalyzing || state.isHcAnalyzing)) return;
    const sym = getActiveSymbol();
    connectBinanceLiveStream(sym);

    if (state.isRefreshing && !forceFull) return;
    state.isRefreshing = true;

    try {
      if (state.mode === 'futures') {
        await Promise.all([fetchTickerData(sym), refreshFuturesData()]);
      } else if (state.mode === 'naikturun') {
        await Promise.all([fetchTickerData(sym), refreshNaikTurunData(forceFull)]);
      } else if (state.mode === 'harcheck') {
        await refreshHarCheckPrices();
      } else if (state.mode === 'diskusi') {
        await fetchTickerData(sym);
        if (getAllHcPositions().length > 0) {
          await refreshHarCheckPrices();
        }
        renderDiskusiContextBar();
      } else {
        await fetchTickerData(sym);
      }
    } finally {
      state.isRefreshing = false;
    }
  }

  async function handleManualRefresh() {
    const icon = document.getElementById('refreshIcon');
    if (icon) icon.classList.add('animate-spin');
    await refreshAllData(true);
    setTimeout(() => icon?.classList.remove('animate-spin'), 450);
    showToast('Data diperbarui!', 'success');
  }

  // =========================================================================
  // 6. PAIR PILLS, MODE SWITCHER & CHART LAYOUT CONTROLS
  // =========================================================================
  function renderPairPills() {
    const wrap = document.getElementById('pairPills');
    if (!wrap) return;

    const isNt = state.mode === 'naikturun';
    const list = isNt ? NAIK_TURUN_PAIRS : state.futuresPairs;
    const activeSym = getActiveSymbol();

    wrap.innerHTML = list.map(sym => {
      const safeSym = Q.escapeHtml(sym);
      const isActive = sym === activeSym;
      const base = Q.escapeHtml(sym.replace(/USDT$/i, ''));
      const pillClass = isActive
        ? 'bg-hc-gold text-black border-hc-gold font-black shadow-md shadow-hc-gold/20'
        : 'bg-hc-card hover:bg-hc-elevated text-slate-200 border-hc-border font-bold';

      const removeBtn = (!isNt && list.length > 1)
        ? `<button type="button" onclick="event.stopPropagation(); removeFuturesCoin('${safeSym}')" title="Hapus ${safeSym}" class="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-black/70 hover:bg-hc-red text-white border border-white/20 text-[10px] font-bold leading-none flex items-center justify-center transition">×</button>`
        : '';

      return `
        <div class="relative inline-flex items-center">
          <button type="button" onclick="selectCoin('${safeSym}')" class="px-3 py-1.5 rounded-lg border text-xs transition active:scale-95 flex items-center gap-0.5 ${pillClass}">
            <span>${base}</span><span class="opacity-70 text-[10px]">/USDT</span>
          </button>
          ${removeBtn}
        </div>
      `;
    }).join('');
  }

  function resetFuturesSymbolState(sym) {
    cancelActiveGeminiRequest();
    state.futuresSymbol = sym;
    state.chartsSymbol = '';
    state.chartsData = {};
    state.futuresMeta = { fundingRate: null, nextFundingTime: null, openInterest: null };
    state.ticker = { lastPrice: 0, markPrice: 0, priceChangePercent: 0, highPrice: 0, lowPrice: 0 };
    state.crosshairIdx = { '5m': null, '15m': null, '30m': null, '1h': null };
    if (state.activeSignal && state.activeSignal.pair !== sym) {
      state.activeSignal = null;
      state.activeSignalHistoryId = null;
      document.getElementById('aiAnalysisCard')?.classList.add('hidden');
    }
    updateHeaderTickerUI();
    updateFuturesMetaUI();
    buildFuturesChartCards();
  }

  function selectCoin(sym) {
    const clean = String(sym || '').toUpperCase().trim();
    if (!clean) return;
    if (state.mode !== 'naikturun') {
      if (state.futuresSymbol === clean) return;
      safeSetStorage('harcrypt_futures_symbol', clean);
      resetFuturesSymbolState(clean);
    } else {
      if (!NAIK_TURUN_PAIRS.includes(clean) || state.ntSymbol === clean) return;
      state.ntSymbol = clean;
      safeSetStorage('harcrypt_nt_symbol', clean);
      const tag = document.getElementById('ntPairTag');
      if (tag) tag.textContent = clean;
    }
    renderPairPills();
    refreshAllData(true);
  }

  function removeFuturesCoin(sym) {
    if (state.futuresPairs.length <= 1) {
      showToast('Minimal harus tersisa 1 koin di daftar Futures.', 'warn');
      return;
    }
    state.futuresPairs = state.futuresPairs.filter(p => p !== sym);
    safeSetStorage('harcrypt_futures_pairs', JSON.stringify(state.futuresPairs));

    if (state.futuresSymbol === sym) {
      const next = state.futuresPairs[0];
      safeSetStorage('harcrypt_futures_symbol', next);
      resetFuturesSymbolState(next);
    }
    renderPairPills();
    refreshAllData(true);
    showToast(`${sym} dihapus dari daftar Futures.`, 'info');
  }

  function toggleInlineAddCoin(forceState) {
    const box = document.getElementById('inlineAddCoinBox');
    const btn = document.getElementById('btnToggleAddCoin');
    const sug = document.getElementById('quickCoinSuggestions');
    const inp = document.getElementById('inlineCoinInput');
    if (!box || !btn) return;

    const shouldShow = typeof forceState === 'boolean' ? forceState : box.classList.contains('hidden');
    if (shouldShow) {
      box.classList.remove('hidden');
      btn.classList.add('hidden');
      sug?.classList.remove('hidden');
      if (inp) { inp.value = ''; inp.focus(); }
    } else {
      box.classList.add('hidden');
      btn.classList.remove('hidden');
      sug?.classList.add('hidden');
    }
  }

  function normalizePairSymbol(raw) {
    let clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean) return '';
    if (!clean.endsWith('USDT')) clean += 'USDT';
    return clean;
  }

  function submitInlineAddCoin() {
    const inp = document.getElementById('inlineCoinInput');
    const sym = normalizePairSymbol(inp ? inp.value : '');
    if (!sym || sym === 'USDT') {
      showToast('Masukkan kode koin yang valid (contoh: DOGE atau SUI).', 'warn');
      return;
    }
    quickAddPair(sym);
    toggleInlineAddCoin(false);
  }

  function quickAddPair(rawSym) {
    const sym = normalizePairSymbol(rawSym);
    if (!sym) return;
    if (!state.futuresPairs.includes(sym)) {
      state.futuresPairs.push(sym);
      safeSetStorage('harcrypt_futures_pairs', JSON.stringify(state.futuresPairs));
      showToast(`${sym} ditambahkan ke Futures!`, 'success');
    }
    safeSetStorage('harcrypt_futures_symbol', sym);
    resetFuturesSymbolState(sym);
    renderPairPills();
    refreshAllData(true);
  }

  function switchMode(newMode) {
    if (!['futures', 'naikturun', 'harcheck', 'diskusi', 'history'].includes(newMode)) return;
    state.mode = newMode;

    const views = {
      futures: document.getElementById('viewFutures'),
      naikturun: document.getElementById('viewNaikTurun'),
      harcheck: document.getElementById('viewHarCheck'),
      diskusi: document.getElementById('viewDiskusi'),
      history: document.getElementById('viewHistory')
    };
    const topPairTickerWrap = document.getElementById('topPairTickerWrap');
    const addWrap = document.getElementById('addCoinBarWrap');
    const sugRow = document.getElementById('quickCoinSuggestions');
    const futuresMetaBar = document.getElementById('futuresMetaBar');

    Object.entries(views).forEach(([k, el]) => {
      if (el) el.classList.toggle('hidden', k !== newMode);
    });

    if (newMode === 'futures') {
      topPairTickerWrap?.classList.remove('hidden');
      addWrap?.classList.remove('hidden');
      futuresMetaBar?.classList.remove('hidden');
    } else if (newMode === 'naikturun') {
      topPairTickerWrap?.classList.remove('hidden');
      addWrap?.classList.add('hidden');
      sugRow?.classList.add('hidden');
      futuresMetaBar?.classList.add('hidden');
      toggleInlineAddCoin(false);
      const tag = document.getElementById('ntPairTag');
      if (tag) tag.textContent = state.ntSymbol;
    } else if (newMode === 'harcheck') {
      topPairTickerWrap?.classList.add('hidden');
      addWrap?.classList.add('hidden');
      sugRow?.classList.add('hidden');
      futuresMetaBar?.classList.add('hidden');
      toggleInlineAddCoin(false);
      renderHarCheckList();
      updateHcDraftPreview();
    } else if (newMode === 'diskusi') {
      topPairTickerWrap?.classList.add('hidden');
      addWrap?.classList.add('hidden');
      sugRow?.classList.add('hidden');
      futuresMetaBar?.classList.add('hidden');
      toggleInlineAddCoin(false);
      renderDiskusiContextBar();
      renderDiskusiQuickChips();
      renderDiskusiMessages(true);
    } else {
      topPairTickerWrap?.classList.add('hidden');
      addWrap?.classList.add('hidden');
      sugRow?.classList.add('hidden');
      futuresMetaBar?.classList.add('hidden');
      renderHistoryView();
      auditSignalHistoryWithCandles(false);
    }

    // Update desktop tab styles (5 tabs)
    const tabMap = {
      futures: document.getElementById('tabBtnFutures'),
      naikturun: document.getElementById('tabBtnNaikTurun'),
      harcheck: document.getElementById('tabBtnHarCheck'),
      diskusi: document.getElementById('tabBtnDiskusi'),
      history: document.getElementById('tabBtnHistory')
    };
    Object.entries(tabMap).forEach(([k, btn]) => {
      if (!btn) return;
      if (k === newMode) {
        const activeBg = k === 'harcheck'
          ? 'bg-hc-cyan text-black shadow-md shadow-hc-cyan/25'
          : k === 'diskusi'
            ? 'bg-hc-purple text-white shadow-md shadow-hc-purple/25'
            : 'bg-hc-gold text-black shadow-md shadow-hc-gold/25';
        btn.className = `py-2 px-3 rounded-lg text-xs sm:text-sm font-black transition flex items-center justify-center gap-1.5 ${activeBg}`;
      } else {
        btn.className = 'py-2 px-3 rounded-lg text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 bg-hc-card text-slate-300 hover:text-white border border-hc-border';
      }
    });

    // Update mobile bottom nav styles (5 pure tabs)
    ['futures', 'naikturun', 'harcheck', 'diskusi', 'history'].forEach(k => {
      const mb = document.getElementById(`mnav_${k}`);
      if (!mb) return;
      const activeCol = k === 'harcheck'
        ? 'text-hc-cyan'
        : k === 'diskusi'
          ? 'text-hc-purple'
          : 'text-hc-gold';
      mb.className = k === newMode
        ? `relative flex flex-col items-center justify-center gap-0.5 ${activeCol} font-black text-[9.5px] py-1`
        : 'relative flex flex-col items-center justify-center gap-0.5 text-slate-400 hover:text-white font-semibold text-[9.5px] py-1';
    });

    if (newMode === 'futures' || newMode === 'naikturun') {
      renderPairPills();
    }
    if (newMode === 'futures') {
      buildFuturesChartCards();
      scheduleChartRepaint(true);
    }
    refreshAllData(newMode === 'naikturun' || newMode === 'harcheck');
  }

  function setChartLayout(layout) {
    if (layout !== 'single' && layout !== 'grid') return;
    state.chartLayout = layout;
    safeSetStorage('harcrypt_chart_layout', layout);
    buildFuturesChartCards();
    scheduleChartRepaint(true);
  }

  function selectActiveTf(tf) {
    if (!SCALPER_TFS.includes(tf)) return;
    state.activeTf = tf;
    safeSetStorage('harcrypt_active_tf', tf);
    if (state.chartLayout === 'single') {
      buildFuturesChartCards();
      scheduleChartRepaint(true);
    } else {
      updateTfPillBiasDots();
    }
  }

  function toggleSignalOverlay() {
    state.showSignalOverlay = !state.showSignalOverlay;
    safeSetStorage('harcrypt_show_overlay', state.showSignalOverlay ? '1' : '0');
    updateOverlayToggleBtn();
    scheduleChartRepaint(true);
  }

  function updateOverlayToggleBtn() {
    const btn = document.getElementById('btnToggleOverlay');
    if (!btn) return;
    if (state.showSignalOverlay) {
      btn.className = 'px-2.5 py-1.5 rounded-lg bg-hc-gold/20 border border-hc-gold/70 text-hc-gold text-[11px] font-extrabold transition active:scale-95';
      btn.textContent = 'Garis Sinyal: ON';
    } else {
      btn.className = 'px-2.5 py-1.5 rounded-lg bg-hc-elevated border border-hc-border text-slate-300 text-[11px] font-bold transition active:scale-95';
      btn.textContent = 'Garis Sinyal: OFF';
    }
  }

  function getTfBiasColor(tf) {
    const d = state.chartsData[tf];
    if (!d || !d.candles || d.candles.length === 0) return 'bg-slate-500';
    const n = d.candles.length - 1;
    const e7 = d.ema7[n];
    const e25 = d.ema25[n];
    const c = d.candles[n].close;
    if (e7 !== null && e25 !== null) {
      if (c > e25 && e7 > e25) return 'bg-hc-green';
      if (c < e25 && e7 < e25) return 'bg-hc-red';
    }
    return 'bg-hc-gold';
  }

  function updateTfPillBiasDots() {
    const wrap = document.getElementById('tfFocusPills');
    if (!wrap) return;
    wrap.innerHTML = SCALPER_TFS.map(tf => {
      const isActive = state.chartLayout === 'single' && state.activeTf === tf;
      const dotColor = getTfBiasColor(tf);
      const cls = isActive
        ? 'bg-hc-gold text-black border-hc-gold font-black'
        : 'bg-hc-card text-slate-200 border-hc-border font-bold hover:bg-hc-elevated';
      return `
        <button type="button" onclick="selectActiveTf('${tf}')" class="px-2.5 py-1.5 rounded-lg border text-[11px] font-num flex items-center gap-1.5 transition active:scale-95 ${cls}">
          <span class="w-1.5 h-1.5 rounded-full ${isActive ? 'bg-black' : dotColor}"></span>
          <span>${tf.toUpperCase()}</span>
        </button>
      `;
    }).join('');
  }

  function updateLayoutToggleUI() {
    const bSingle = document.getElementById('btnLayoutSingle');
    const bGrid = document.getElementById('btnLayoutGrid');
    const focusWrap = document.getElementById('tfFocusPills');
    if (bSingle) {
      bSingle.className = state.chartLayout === 'single'
        ? 'px-2.5 py-1.5 rounded-lg bg-hc-gold text-black text-[11px] font-black transition'
        : 'px-2.5 py-1.5 rounded-lg text-slate-300 hover:text-white text-[11px] font-bold transition';
    }
    if (bGrid) {
      bGrid.className = state.chartLayout === 'grid'
        ? 'px-2.5 py-1.5 rounded-lg bg-hc-gold text-black text-[11px] font-black transition'
        : 'px-2.5 py-1.5 rounded-lg text-slate-300 hover:text-white text-[11px] font-bold transition';
    }
    if (focusWrap) {
      focusWrap.classList.toggle('hidden', state.chartLayout !== 'single');
    }
    updateTfPillBiasDots();
    updateOverlayToggleBtn();
  }

  function buildFuturesChartCards() {
    const grid = document.getElementById('futuresChartsGrid');
    if (!grid) return;
    updateLayoutToggleUI();

    const sym = state.futuresSymbol;
    const tfsToRender = state.chartLayout === 'single' ? [state.activeTf] : SCALPER_TFS;

    grid.className = state.chartLayout === 'single'
      ? 'grid grid-cols-1 gap-4'
      : 'grid grid-cols-1 xl:grid-cols-2 gap-4';

    const hasLoaded = state.chartsSymbol === sym;

    grid.innerHTML = tfsToRender.map(tf => {
      const label = C.TF_LABELS[tf] || tf;
      const heightCls = state.chartLayout === 'single' ? 'h-[430px] sm:h-[480px]' : 'h-[420px] sm:h-[450px]';
      return `
        <div class="bg-hc-card border border-hc-border rounded-xl p-2.5 sm:p-3 shadow-lg">
          <div class="flex items-center justify-between mb-2 px-1">
            <div class="flex items-center gap-2">
              <span class="text-xs font-black text-white">${Q.escapeHtml(sym)}</span>
              <span class="text-[11px] font-num font-black px-2 py-0.5 rounded bg-hc-gold text-black">${tf.toUpperCase()} (${label})</span>
            </div>
            <div class="flex items-center gap-2">
              <span id="tfRangeBadge_${tf}" class="text-[11px] font-num font-bold text-slate-300">${hasLoaded ? '172c' : 'Memuat...'}</span>
            </div>
          </div>
          <div class="chart-canvas-wrap ${heightCls} border border-hc-border relative">
            <canvas id="chartCanvas_${tf}"></canvas>
            <div id="chartLoading_${tf}" class="${hasLoaded && state.chartsData[tf] ? 'hidden' : 'flex'} absolute inset-0 items-center justify-center bg-hc-card/85 text-xs font-bold text-slate-300 animate-pulse">
              Memuat ${Q.escapeHtml(sym)} ${tf.toUpperCase()}...
            </div>
          </div>
          <p class="text-[10px] text-slate-400 mt-1.5 px-1">Tip: Ketuk/geser horizontal di chart untuk inspeksi candle (double-tap untuk reset).</p>
        </div>
      `;
    }).join('');

    if (state.resizeObserver) state.resizeObserver.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      state.resizeObserver = new ResizeObserver(() => {
        if (state.mode === 'futures') scheduleChartRepaint(false);
      });
      tfsToRender.forEach(tf => {
        const el = document.getElementById(`chartCanvas_${tf}`);
        if (el) {
          C.attachCrosshairHandlers(el, tf, (targetTf, idx) => {
            if (state.crosshairIdx[targetTf] === idx) return;
            state.crosshairIdx[targetTf] = idx;
            renderSingleFuturesChart(targetTf);
          });
          if (el.parentElement) state.resizeObserver.observe(el.parentElement);
        }
      });
    } else {
      tfsToRender.forEach(tf => {
        const el = document.getElementById(`chartCanvas_${tf}`);
        if (el) {
          C.attachCrosshairHandlers(el, tf, (targetTf, idx) => {
            if (state.crosshairIdx[targetTf] === idx) return;
            state.crosshairIdx[targetTf] = idx;
            renderSingleFuturesChart(targetTf);
          });
        }
      });
    }
  }

  function renderSingleFuturesChart(tf) {
    const canvas = document.getElementById(`chartCanvas_${tf}`);
    const tfData = state.chartsData[tf];
    const loader = document.getElementById(`chartLoading_${tf}`);
    if (!canvas || !tfData || !tfData.candles || tfData.candles.length === 0) return;
    if (state.chartsSymbol !== state.futuresSymbol) return;

    if (loader) loader.classList.add('hidden');
    const activeSigLevels = (state.activeSignal && state.activeSignal.pair === state.futuresSymbol)
      ? state.activeSignal.levels
      : null;

    C.renderBinanceChartToCanvas(canvas, tf, tfData, {
      compact: false,
      ticker: state.ticker,
      signalLevels: activeSigLevels,
      showSignalOverlay: state.showSignalOverlay && Boolean(activeSigLevels),
      crosshairIdx: state.crosshairIdx[tf]
    });

    const badge = document.getElementById(`tfRangeBadge_${tf}`);
    if (badge) {
      const firstC = tfData.candles[0];
      const lastC = tfData.candles[tfData.candles.length - 1];
      const chg = firstC.open ? ((lastC.close - firstC.open) / firstC.open) * 100 : 0;
      badge.textContent = `172c • ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`;
      badge.className = `text-[11px] font-num font-extrabold ${chg >= 0 ? 'text-hc-green' : 'text-hc-red'}`;
    }
  }

  function renderVisibleFuturesCharts() {
    const tfsToRender = state.chartLayout === 'single' ? [state.activeTf] : SCALPER_TFS;
    tfsToRender.forEach(tf => renderSingleFuturesChart(tf));
  }

  // =========================================================================
  // 7. SETTINGS MODAL & GEMINI MODEL DISCOVERY
  // =========================================================================
  function openSettingsModal() {
    const modal = document.getElementById('settingsModal');
    const keyInp = document.getElementById('inputApiKey');
    const modelSel = document.getElementById('selectGeminiModel');
    const proxyInp = document.getElementById('inputProxyUrl');
    const bnKeyInp = document.getElementById('inputBinanceKey');
    const bnSecInp = document.getElementById('inputBinanceSecret');
    const pinInp = document.getElementById('inputProxyPin');

    if (keyInp) { keyInp.type = 'password'; keyInp.value = state.apiKey || ''; }
    const visBtn = document.getElementById('btnToggleKeyVis');
    if (visBtn) visBtn.textContent = 'Tampilkan';

    if (proxyInp) proxyInp.value = state.proxyUrl || DEFAULT_PROXY_URL;
    if (bnKeyInp) bnKeyInp.value = state.binanceKey || '';
    if (bnSecInp) { bnSecInp.type = 'password'; bnSecInp.value = state.binanceSecret || ''; }
    const bnVisBtn = document.getElementById('btnToggleBnSec');
    if (bnVisBtn) bnVisBtn.textContent = 'Tampilkan';
    if (pinInp) { pinInp.type = 'password'; pinInp.value = state.proxyPin || ''; }

    state.geminiModel = normalizeGeminiModel(state.geminiModel);
    if (modelSel) {
      ensureModelOptionExists(modelSel, state.geminiModel);
      modelSel.value = state.geminiModel;
    }
    modal?.classList.remove('hidden');
    if (state.apiKey && state.apiKey.trim().length > 10 && state.availableModels.length === 0) {
      fetchAndPopulateGeminiModels(true);
    }
  }

  function closeSettingsModal() {
    document.getElementById('settingsModal')?.classList.add('hidden');
  }

  function togglePasswordVisibility(inputId, btnId) {
    const inp = document.getElementById(inputId);
    const btn = document.getElementById(btnId);
    if (!inp) return;
    if (inp.type === 'password') {
      inp.type = 'text';
      if (btn) btn.textContent = 'Sembunyikan';
    } else {
      inp.type = 'password';
      if (btn) btn.textContent = 'Tampilkan';
    }
  }

  function toggleApiKeyVisibility() {
    togglePasswordVisibility('inputApiKey', 'btnToggleKeyVis');
  }

  function ensureModelOptionExists(selectEl, modelId) {
    if (!selectEl || !modelId) return;
    const exists = Array.from(selectEl.options).some(opt => opt.value === modelId);
    if (!exists) {
      const opt = document.createElement('option');
      opt.value = modelId;
      opt.textContent = `${modelId} (Tersimpan / Aktif)`;
      selectEl.insertBefore(opt, selectEl.firstChild);
    }
  }

  async function discoverActiveGeminiModels(apiKey) {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) throw new Error('API Key kosong.');

    const versions = ['v1beta', 'v1'];
    let discovered = [];
    for (const ver of versions) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/${ver}/models?key=${encodeURIComponent(cleanKey)}`, {
          cache: 'no-store'
        });
        if (!res.ok) continue;
        const data = await res.json();
        const list = Array.isArray(data.models) ? data.models : [];
        const valid = list
          .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
          .map(m => ({
            id: String(m.name || '').replace(/^models\//i, ''),
            displayName: m.displayName || String(m.name || '').replace(/^models\//i, ''),
            apiVersion: ver
          }))
          .filter(m =>
            m.id &&
            m.id.toLowerCase().startsWith('gemini-') &&
            !isNonTextGeminiModel(m.id) &&
            !isDeprecatedGeminiModel(m.id)
          );
        if (valid.length > 0) {
          discovered = valid;
          break;
        }
      } catch (e) {}
    }

    if (discovered.length === 0) throw new Error('Tidak ditemukan model teks aktif untuk API Key ini.');

    const priorityList = [
      'gemini-3.5-flash-lite',
      'gemini-helium',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3-flash-preview',
      'gemini-4-hydrogen',
      'gemini-3.1-flash-lite',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-3.1-pro-preview'
    ];
    discovered.sort((a, b) => {
      const idxA = priorityList.indexOf(a.id);
      const idxB = priorityList.indexOf(b.id);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.id.localeCompare(b.id);
    });
    state.availableModels = discovered;
    return discovered;
  }

  async function fetchAndPopulateGeminiModels(silent = false) {
    const keyInp = document.getElementById('inputApiKey');
    const modelSel = document.getElementById('selectGeminiModel');
    const hintEl = document.getElementById('modelStatusHint');
    const btn = document.getElementById('btnFetchModels');
    const activeKey = (keyInp && keyInp.value.trim()) || state.apiKey;

    if (!activeKey || activeKey.length < 10) {
      if (!silent) showToast('Masukkan Gemini API Key terlebih dahulu!', 'warn');
      return;
    }

    btn?.classList.add('opacity-60', 'pointer-events-none');
    if (hintEl) hintEl.textContent = 'Mengecek daftar model aktif ke Google AI...';

    try {
      const models = await discoverActiveGeminiModels(activeKey);
      if (modelSel) {
        const prevVal = normalizeGeminiModel(modelSel.value || state.geminiModel);
        modelSel.innerHTML = models.map((m, idx) => {
          const tag = idx === 0
            ? ' ★ (Rekomendasi)'
            : (GEMINI_PAID_ONLY_MODELS.includes(m.id) ? ' (Paid)' : '');
          return `<option value="${Q.escapeHtml(m.id)}">${Q.escapeHtml(m.id)}${tag}</option>`;
        }).join('');
        const chosen = models.some(m => m.id === prevVal) ? prevVal : models[0].id;
        modelSel.value = chosen;
        state.geminiModel = chosen;
        safeSetStorage('harcrypt_gemini_model', chosen);
      }
      if (hintEl) {
        hintEl.innerHTML = `<span class="text-hc-green font-bold">✓ Ditemukan ${models.length} model aktif (${Q.escapeHtml(models[0].apiVersion)}). Model pensiun (2.5/2.0/4-argon) otomatis disembunyikan.</span>`;
      }
      if (!silent) showToast(`Berhasil memuat ${models.length} model Gemini aktif!`, 'success');
    } catch (err) {
      if (hintEl) {
        hintEl.innerHTML = `<span class="text-hc-red font-bold">✕ ${Q.escapeHtml(err.message)}</span>`;
      }
      if (!silent) showToast(err.message, 'error');
    } finally {
      btn?.classList.remove('opacity-60', 'pointer-events-none');
    }
  }

  function saveSettings() {
    const keyInp = document.getElementById('inputApiKey');
    const modelSel = document.getElementById('selectGeminiModel');
    const proxyInp = document.getElementById('inputProxyUrl');
    const bnKeyInp = document.getElementById('inputBinanceKey');
    const bnSecInp = document.getElementById('inputBinanceSecret');
    const pinInp = document.getElementById('inputProxyPin');

    state.apiKey = keyInp ? keyInp.value.trim() : '';
    state.geminiModel = normalizeGeminiModel(modelSel ? modelSel.value : DEFAULT_GEMINI_MODEL);
    delete state.geminiModelCooldownUntil[state.geminiModel];
    delete state.geminiDeadModels[state.geminiModel];
    state.proxyUrl = (proxyInp ? proxyInp.value.trim() : DEFAULT_PROXY_URL).replace(/\/+$/, '');
    state.binanceKey = bnKeyInp ? bnKeyInp.value.trim() : '';
    state.binanceSecret = bnSecInp ? bnSecInp.value.trim() : '';
    state.proxyPin = pinInp ? pinInp.value.trim() : '';
    state.hostFailUntil.proxy = 0;

    safeSetStorage('harcrypt_gemini_key', state.apiKey);
    safeSetStorage('harcrypt_gemini_model', state.geminiModel);
    safeSetStorage('harcrypt_proxy_url', state.proxyUrl);
    safeSetStorage('harcrypt_binance_key', state.binanceKey);
    safeSetStorage('harcrypt_binance_secret', state.binanceSecret);
    safeSetStorage('harcrypt_proxy_pin', state.proxyPin);

    closeSettingsModal();
    renderDiskusiContextBar();
    showToast('Pengaturan API & Proxy berhasil disimpan!', 'success');
  }

  // =========================================================================
  // 8. TURBO TWO-STAGE GASKAN PnL (INSTANT QUANT -> FAST AI REFINEMENT)
  // =========================================================================
  function closeAnalysisPanel() {
    cancelActiveGeminiRequest();
    document.getElementById('aiAnalysisCard')?.classList.add('hidden');
  }

  function cancelActiveGeminiRequest() {
    state.analysisCancelled = true;
    if (state.activeAbortController) {
      try { state.activeAbortController.abort(); } catch (e) {}
      state.activeAbortController = null;
    }
    const banner = document.getElementById('aiRefiningBanner');
    if (banner) {
      banner.className = 'p-2.5 rounded-xl bg-hc-elevated border border-hc-border text-[11px] text-slate-300 flex items-center justify-between gap-2';
      banner.innerHTML = '<span>Analisa AI dibatalkan — menampilkan hasil Kuantitatif Lokal 4-TF.</span>';
    }
  }

  function copyMastercallSignal() {
    const txt = state.lastGeneratedSignalText;
    if (!txt) {
      showToast('Belum ada sinyal untuk disalin', 'warn');
      return;
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(txt)
        .then(() => showToast('Sinyal MUAK ULTIMATE berhasil disalin!', 'success'))
        .catch(() => fallbackCopyText(txt));
    } else {
      fallbackCopyText(txt);
    }
  }

  function fallbackCopyText(txt) {
    const ta = document.createElement('textarea');
    ta.value = txt;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast('Sinyal MUAK ULTIMATE berhasil disalin!', 'success');
    } catch (e) {
      showToast('Gagal menyalin sinyal', 'error');
    }
    document.body.removeChild(ta);
  }

  function safeParseGeminiJSON(rawText) {
    let cleaned = String(rawText || '').trim();
    if (cleaned.startsWith('```')) {
      cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    }
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      cleaned = cleaned.slice(firstBrace, lastBrace + 1);
    }
    try {
      return JSON.parse(cleaned);
    } catch (e1) {
      let repaired = '';
      let inString = false;
      let escaped = false;
      for (let i = 0; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (escaped) { repaired += ch; escaped = false; continue; }
        if (ch === '\\') { repaired += ch; escaped = true; continue; }
        if (ch === '"') { inString = !inString; repaired += ch; continue; }
        if (inString) {
          if (ch === '\n') { repaired += '\\n'; continue; }
          if (ch === '\r') { repaired += '\\r'; continue; }
          if (ch === '\t') { repaired += '\\t'; continue; }
        }
        repaired += ch;
      }
      return JSON.parse(repaired);
    }
  }

  function getThinkingConfigForModel(modelId) {
    const lower = String(modelId || '').toLowerCase();
    if (lower.startsWith('gemini-3.5-flash-lite') || lower.startsWith('gemini-3.1-flash-lite')) {
      return { thinkingLevel: 'minimal' };
    }
    if (lower.startsWith('gemini-helium') || lower.startsWith('gemini-4-') || lower.startsWith('gemini-3')) {
      return { thinkingLevel: 'low' };
    }
    if (lower.includes('2.5-pro')) return { thinkingBudget: 128 };
    if (lower.includes('2.5-flash')) return { thinkingBudget: 0 };
    return null;
  }

  function supportsTemperatureParam(modelId) {
    const lower = String(modelId || '').toLowerCase();
    if (
      lower.includes('3.6') ||
      lower.includes('3.7') ||
      lower.includes('3.8') ||
      lower.startsWith('gemini-helium') ||
      lower.startsWith('gemini-4')
    ) {
      return false;
    }
    return true;
  }

  function extractSuggestedModelFromError(errMsg) {
    const msg = String(errMsg || '');
    const explicit = msg.match(/(?:use|switch to|update.*?to|try)\s+models\/(gemini-[a-z0-9._-]+)/i);
    if (explicit && explicit[1]) {
      const candidate = normalizeGeminiModel(explicit[1].replace(/\.+$/, ''));
      if (candidate && !isNonTextGeminiModel(candidate) && !isDeprecatedGeminiModel(candidate)) {
        return candidate;
      }
    }
    const all = Array.from(msg.matchAll(/models\/(gemini-[a-z0-9._-]+)/gi));
    for (let i = all.length - 1; i >= 0; i--) {
      const candidate = normalizeGeminiModel(all[i][1].replace(/\.+$/, ''));
      if (candidate && !isNonTextGeminiModel(candidate) && !isDeprecatedGeminiModel(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  function buildGeminiCandidateModels(preferredModel) {
    const pref = normalizeGeminiModel(preferredModel);
    const discoveredFree = (Array.isArray(state.availableModels) ? state.availableModels : [])
      .map(m => m && m.id)
      .filter(id =>
        id &&
        !isNonTextGeminiModel(id) &&
        !isDeprecatedGeminiModel(id) &&
        !GEMINI_PAID_ONLY_MODELS.includes(id)
      );

    const unique = [];
    [pref, ...discoveredFree, ...GEMINI_FREE_FALLBACK_CHAIN].forEach(id => {
      if (!id || unique.includes(id)) return;
      if (state.geminiDeadModels && state.geminiDeadModels[id]) return;
      unique.push(id);
    });

    const now = Date.now();
    const healthy = [];
    const cooledDown = [];
    unique.forEach(id => {
      if (((state.geminiModelCooldownUntil && state.geminiModelCooldownUntil[id]) || 0) > now) {
        cooledDown.push(id);
      } else {
        healthy.push(id);
      }
    });
    return [...healthy, ...cooledDown];
  }

  const GEMINI_ATTEMPT_TIMEOUT_MS = 12000;
  const GEMINI_TOTAL_BUDGET_MS = 24000;

  async function runGeminiWithSmartFailover(executorFn, opts = {}) {
    const isCancelledFn = typeof opts.isCancelledFn === 'function' ? opts.isCancelledFn : (() => false);
    const contextLabel = opts.contextLabel || 'AI';
    const maxAttempts = Number(opts.maxAttempts) || 3;
    const totalBudgetMs = Number(opts.totalBudgetMs) || GEMINI_TOTAL_BUDGET_MS;
    const deadline = Date.now() + totalBudgetMs;

    state.geminiModel = normalizeGeminiModel(state.geminiModel);
    const preferredModel = state.geminiModel;
    const queue = buildGeminiCandidateModels(preferredModel);
    if (queue.length === 0) queue.push(DEFAULT_GEMINI_MODEL);

    const tried = new Set();
    let preferredWasDead = false;
    let lastErr = null;

    while (queue.length > 0 && tried.size < maxAttempts) {
      if (isCancelledFn()) {
        const cancelErr = new Error('Permintaan dibatalkan.');
        cancelErr.cancelled = true;
        throw cancelErr;
      }

      const remainingMs = deadline - Date.now();
      if (remainingMs < 2500) break;
      const attemptTimeoutMs = Math.max(4000, Math.min(GEMINI_ATTEMPT_TIMEOUT_MS, remainingMs));

      const modelId = queue.shift();
      if (!modelId || tried.has(modelId) || (state.geminiDeadModels && state.geminiDeadModels[modelId])) {
        continue;
      }
      tried.add(modelId);
      if (typeof opts.onTryModel === 'function') {
        try { opts.onTryModel(modelId, tried.size); } catch (e) {}
      }

      try {
        const out = await executorFn(modelId, attemptTimeoutMs);
        if (state.geminiModelCooldownUntil) delete state.geminiModelCooldownUntil[modelId];

        if (modelId !== preferredModel) {
          if (preferredWasDead) {
            state.geminiModel = modelId;
            safeSetStorage('harcrypt_gemini_model', modelId);
            if (typeof renderDiskusiContextBar === 'function') renderDiskusiContextBar();
            showToast(`Model otomatis pindah ke ${modelId}`, 'info');
          } else {
            showToast(`${contextLabel}: fallback otomatis ke ${modelId}`, 'info');
          }
        }
        return out;
      } catch (err) {
        if (err.cancelled || isCancelledFn()) throw err;
        lastErr = err;

        if (err.status === 401) throw err;

        if (err.status === 404 || err.status === 403) {
          state.geminiDeadModels[modelId] = true;
          if (modelId === preferredModel) preferredWasDead = true;

          const suggested = extractSuggestedModelFromError(err.message);
          if (suggested && !tried.has(suggested) && !state.geminiDeadModels[suggested]) {
            const existingIdx = queue.indexOf(suggested);
            if (existingIdx !== -1) queue.splice(existingIdx, 1);
            queue.unshift(suggested);
          }
          continue;
        }

        if (err.status === 429 || err.status === 503 || err.status === 500 || err.status === 408) {
          state.geminiModelCooldownUntil[modelId] = Date.now() + 65000;
          continue;
        }

        throw err;
      }
    }

    const baseMsg = lastErr ? lastErr.message : 'Waktu tunggu AI habis — menggunakan hasil kuantitatif lokal.';
    const wrapped = new Error(`${baseMsg} (sudah dicoba ${tried.size} model: ${Array.from(tried).join(', ')})`);
    if (lastErr && lastErr.status) wrapped.status = lastErr.status;
    throw wrapped;
  }

  async function executeSingleGeminiRequest(modelId, apiVersion, prompt, useThinking = true, timeoutMs = GEMINI_ATTEMPT_TIMEOUT_MS) {
    if (state.analysisCancelled) {
      const err = new Error('Analisa dibatalkan.');
      err.cancelled = true;
      throw err;
    }

    const controller = new AbortController();
    state.activeAbortController = controller;
    let timedOut = false;
    const effectiveTimeoutMs = Math.max(4000, Number(timeoutMs) || GEMINI_ATTEMPT_TIMEOUT_MS);

    const timeoutId = setTimeout(() => {
      timedOut = true;
      try { controller.abort(); } catch (e) {}
    }, effectiveTimeoutMs);

    const genConfig = {
      maxOutputTokens: 2048,
      responseMimeType: 'application/json'
    };
    if (useThinking && supportsTemperatureParam(modelId)) {
      genConfig.temperature = 0.2;
    }
    const tc = useThinking && apiVersion === 'v1beta' ? getThinkingConfigForModel(modelId) : null;
    if (tc) genConfig.thinkingConfig = tc;

    try {
      const url = `https://generativelanguage.googleapis.com/${apiVersion}/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(state.apiKey)}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: genConfig
        })
      });
      clearTimeout(timeoutId);
      state.activeAbortController = null;

      if (!response.ok) {
        let errMsg = `HTTP ${response.status}`;
        try {
          const errJson = await response.json();
          if (errJson?.error?.message) errMsg = `${response.status}: ${errJson.error.message}`;
        } catch (e) {}

        if (
          response.status === 400 &&
          useThinking &&
          (errMsg.includes('thinking') || errMsg.includes('Unknown name') || errMsg.includes('temperature') || errMsg.includes('not supported'))
        ) {
          return await executeSingleGeminiRequest(modelId, apiVersion, prompt, false, effectiveTimeoutMs);
        }
        const err = new Error(errMsg);
        err.status = response.status;
        throw err;
      }

      const json = await response.json();
      const parts = json?.candidates?.[0]?.content?.parts || [];
      const rawText = parts.map(p => p.text || '').join('\n').trim();
      if (!rawText) throw new Error('Respons Gemini kosong.');
      return { result: safeParseGeminiJSON(rawText), modelUsed: modelId };
    } catch (err) {
      clearTimeout(timeoutId);
      state.activeAbortController = null;
      if (state.analysisCancelled) {
        const cancelErr = new Error('Analisa dibatalkan.');
        cancelErr.cancelled = true;
        throw cancelErr;
      }
      if (timedOut) {
        const tErr = new Error(`Timeout ${Math.round(effectiveTimeoutMs / 1000)} detik — hasil kuantitatif lokal tetap ditampilkan.`);
        tErr.status = 408;
        throw tErr;
      }
      throw err;
    }
  }

  async function callGeminiMastercallAPI(snapshotText, metrics) {
    const sym = metrics.sym;

    const prompt = `Analis kuantitatif Binance Futures "MASTER CALL MUAK ULTIMATE" untuk ${sym}.
Data 4-TF (172c):
${snapshotText}

Aturan level:
- Entry: limit/pullback dekat EMA7/25 5M (jangan FOMO).
- SL: di luar swing lokal + buffer ATR anti-jarum.
- TP1: ~0.8R-1.0R; TP FINAL: >=1.3R.
- LONG: SL < Entry < TP1 < TP FINAL. SHORT: SL > Entry > TP1 > TP FINAL.
- Confidence: <65 SKIP, 65-79 PERTIMBANGKAN, >=80 GASKAN.

Output HANYA JSON valid (tanpa teks lain):
{"pair":"${sym}","direction":"LONG atau SHORT","confidence":72,"confluenceHeadline":"ringkasan 1 baris","alasanKuat":["poin 1 struktur+EMA","poin 2 RSI+MACD+div","poin 3 vol+OBV+funding"],"entryPrice":"angka","entryKenapa":["alasan 1","alasan 2"],"slAnchorDesc":"acuan swing+ATR","slMathFormula":"rumus singkat","slFinal":"angka","slKelebihan":["kelebihan 1","kelebihan 2"],"tp1Price":"angka","tp1Reason":"alasan TP1","tpFinalPrice":"angka","tpFinalReason":"alasan TP FINAL","validasiList":["cek 1","cek 2","cek 3","cek 4"],"expiryCondition":"kondisi invalidasi"}`;

    return await runGeminiWithSmartFailover(
      (modelId, attemptTimeoutMs) => executeSingleGeminiRequest(modelId, 'v1beta', prompt, true, attemptTimeoutMs),
      {
        isCancelledFn: () => state.analysisCancelled,
        contextLabel: 'Master Call',
        onTryModel: (modelId) => {
          const lbl = document.getElementById('aiActiveModelLabel');
          if (lbl) lbl.textContent = modelId;
        }
      }
    );
  }

  function buildPlainTextMastercall(d, confNum, tier, execSplit = null) {
    const isLong = (d.direction || '').toUpperCase() === 'LONG';
    const dirBadge = isLong ? 'LONG 🟢' : 'SHORT 🔴';
    const entryLabel = isLong ? 'Entry Long' : 'Entry Short';
    return [
      `🧠 MASTER CALL MUAK ULTIMATE v3.0 – ${d.pair}`,
      `Keyakinan Setup: ${confNum}% [${tier.label}]`,
      ...(execSplit ? [`⚡ EKSEKUSI: ${execSplit.badge} — ${execSplit.reason}`] : []),
      `Sumber: ${d.source === 'ai' ? 'Gemini AI + Validasi Quant' : 'Local Quant Engine 4-TF'}`,
      ``,
      `Mode: ONE ENTRY • Valid 90 menit • ATR Anti-Jarum`,
      `BIAS: ${dirBadge} (${d.confluenceHeadline})`,
      ``,
      `Alasan kuat:`,
      ...(d.alasanKuat || []).map(a => `- ${a}`),
      ``,
      `📌 ${entryLabel}: ${d.entryPrice}`,
      `📌 SL: ${d.slFinal} (${d.slMathFormula})`,
      `📌 TP1: ${d.tp1Price}`,
      `📌 TP FINAL: ${d.tpFinalPrice}`,
      ``,
      `RISK–REWARD`,
      `- ${d.riskSummary}`,
      `- ${d.rewardSummary}`,
      `${d.rrSummary}`,
      ``,
      `VALIDASI`,
      ...(d.validasiList || []).map(v => `✔ ${v}`),
      ``,
      `MOMENTUM EXPIRY: ${d.expiryCondition} → Sinyal hangus.`,
      ``,
      `🚀 FINAL SIGNAL — ${d.pair}`,
      `${d.direction} ${d.entryPrice} | SL ${d.slFinal} | TP1 ${d.tp1Price} | TPF ${d.tpFinalPrice}`
    ].join('\n');
  }

  function updatePositionCalcUI() {
    const box = document.getElementById('posCalcResult');
    const sig = state.activeSignal;
    if (!box || !sig || !sig.levels) return;

    const marginInp = document.getElementById('calcMargin');
    const riskInp = document.getElementById('calcRiskPct');
    const levInp = document.getElementById('calcLeverage');
    if (marginInp) state.posCalc.marginUsdt = Number(marginInp.value) || 100;
    if (riskInp) state.posCalc.riskPct = Number(riskInp.value) || 2;
    if (levInp) state.posCalc.leverage = Number(levInp.value) || 10;
    safeSetStorage('harcrypt_pos_calc', JSON.stringify(state.posCalc));

    const res = Q.calcPositionSizing({
      marginUsdt: state.posCalc.marginUsdt,
      riskPct: state.posCalc.riskPct,
      leverage: state.posCalc.leverage,
      direction: sig.direction,
      entry: sig.levels.entry,
      sl: sig.levels.sl,
      tp1: sig.levels.tp1,
      tpFinal: sig.levels.tpFinal
    });

    const base = Q.escapeHtml(sig.pair.replace(/USDT$/i, ''));
    const warnHtml = res.liqWarning
      ? `<div class="mt-2 p-2 rounded-lg bg-hc-red/20 border border-hc-red text-[11px] font-bold text-red-200">⚠️ BAHAYA LIKUIDASI: Est. Liq ($${Q.formatPrice(res.estLiqPrice)}) lebih dekat dari SL! Turunkan leverage!</div>`
      : '';
    const capHtml = res.isCappedByLeverage
      ? `<div class="mt-1.5 text-[10px] text-hc-gold">* Ukuran posisi dibatasi max margin × leverage.</div>`
      : '';

    box.innerHTML = `
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
        <div class="bg-hc-card border border-hc-border rounded-lg p-2">
          <span class="text-[10px] text-hc-sub block">Ukuran Posisi</span>
          <b class="font-num text-white">$${res.notionalUsdt.toFixed(1)}</b>
          <span class="text-[10px] font-num text-slate-400 block">${Q.formatCompactNumber(res.qtyCoin)} ${base}</span>
        </div>
        <div class="bg-hc-card border border-hc-border rounded-lg p-2">
          <span class="text-[10px] text-hc-sub block">Margin Terpakai</span>
          <b class="font-num text-hc-gold">$${res.requiredMarginUsdt.toFixed(2)}</b>
          <span class="text-[10px] font-num text-slate-400 block">SL dist: ${res.stopDistPct.toFixed(2)}%</span>
        </div>
        <div class="bg-hc-card border border-hc-border rounded-lg p-2">
          <span class="text-[10px] text-hc-sub block">Est. Rugi (SL)</span>
          <b class="font-num text-hc-red">-$${res.estLossSlUsdt.toFixed(2)}</b>
          <span class="text-[10px] font-num text-slate-400 block">Liq: $${Q.formatPrice(res.estLiqPrice)}</span>
        </div>
        <div class="bg-hc-card border border-hc-border rounded-lg p-2">
          <span class="text-[10px] text-hc-sub block">Est. Profit TP1 / TPF</span>
          <b class="font-num text-hc-green">+$${res.estProfitTp1Usdt.toFixed(1)} / +$${res.estProfitTpFinalUsdt.toFixed(1)}</b>
        </div>
      </div>
      ${capHtml}${warnHtml}
    `;
  }

  function renderMastercallCard(d, options = {}) {
    const card = document.getElementById('aiAnalysisCard');
    const body = document.getElementById('aiAnalysisBody');
    const modelBadge = document.getElementById('aiModelUsedBadge');
    const payloadBadge = document.getElementById('aiPayloadBadge');
    if (!card || !body) return;

    const isLong = (d.direction || 'SHORT').toUpperCase() === 'LONG';
    const dir = isLong ? 'LONG' : 'SHORT';
    const confNum = Math.round(Number(d.confidence) || 65);
    const tier = Q.getConfidenceTier(confNum);
    const esc = Q.escapeHtml;

    const liveRefPrice = (d.pair === state.futuresSymbol && state.ticker.lastPrice > 0)
      ? state.ticker.lastPrice
      : (d.levels ? d.levels.entry : 0);
    const execSplit = Q.calcExecutionSplit({
      direction: dir,
      confidence: confNum,
      livePrice: liveRefPrice,
      entry: d.levels ? d.levels.entry : 0,
      sl: d.levels ? d.levels.sl : 0,
      tp1: d.levels ? d.levels.tp1 : 0
    });
    const execToneCls = execSplit.tone === 'green'
      ? 'border-hc-green/70 bg-hc-green/[0.08]'
      : execSplit.tone === 'yellow'
        ? 'border-hc-gold/70 bg-hc-gold/[0.08]'
        : 'border-hc-red/70 bg-hc-red/[0.08]';
    const execBadgeCls = execSplit.tone === 'green'
      ? 'bg-hc-green text-black'
      : execSplit.tone === 'yellow'
        ? 'bg-hc-gold text-black'
        : 'bg-hc-red text-white';
    const totalSplitPct = execSplit.marketPct + execSplit.limitPct;
    const marketBarCls = execSplit.tone === 'green' ? 'bg-hc-green' : 'bg-hc-gold';

    state.activeSignal = d;
    state.lastGeneratedSignalText = buildPlainTextMastercall(d, confNum, tier, execSplit);
    if (state.mode === 'diskusi') renderDiskusiContextBar();

    if (modelBadge) modelBadge.textContent = options.modelLabel || (d.source === 'ai' ? 'Gemini AI + Quant' : 'Local Quant 4-TF');
    if (payloadBadge && options.payloadLabel) payloadBadge.textContent = options.payloadLabel;

    card.classList.remove('hidden');
    card.className = `bg-hc-card border-2 ${tier.tier === 'green' ? 'border-hc-green/80' : tier.tier === 'yellow' ? 'border-hc-gold/80' : 'border-hc-red/80'} rounded-2xl p-3.5 sm:p-5 shadow-2xl space-y-4`;

    const autoCorrBanner = d.levelsAutoCorrected
      ? `<div class="p-2.5 rounded-xl bg-hc-gold/15 border border-hc-gold/70 text-[11px] text-amber-200 font-bold">🛡️ Auto-Correction: Level harga dari AI dikoreksi otomatis ke kalibrasi ATR(14) karena urutan/R:R tidak valid.</div>`
      : '';
    const extraBanner = options.bannerHtml || '';

    body.innerHTML = `
      <div id="aiRefiningBannerSlot">${extraBanner}</div>
      ${autoCorrBanner}

      <!-- TOP SUMMARY CARDS -->
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div class="bg-hc-bg border border-hc-border rounded-xl p-3.5 flex items-center justify-between">
          <div>
            <span class="text-[10px] font-bold uppercase tracking-wider text-hc-sub block">PAIR &amp; ARAH EKSEKUSI</span>
            <div class="flex items-center gap-2 mt-1">
              <span class="text-base sm:text-lg font-black text-white">${esc(d.pair)}</span>
              <span class="px-2.5 py-0.5 rounded-md text-xs font-black ${isLong ? 'bg-hc-green text-black' : 'bg-hc-red text-white'}">${dir}</span>
            </div>
          </div>
          <div class="text-right">
            <span class="text-[10px] text-hc-sub block">Target R:R</span>
            <span class="font-num text-sm font-extrabold text-hc-cyan">1 : ${d.levels ? d.levels.rrFinal.toFixed(2) : '1.50'}</span>
          </div>
        </div>

        <div class="border-2 ${tier.cardBorder} rounded-xl p-3.5 space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] font-extrabold uppercase tracking-wider text-slate-200">KEYAKINAN SETUP</span>
            <span class="px-2 py-0.5 rounded-md border text-[10px] font-black ${tier.badgeClass}">${esc(tier.label)}</span>
          </div>
          <div class="flex items-baseline gap-2">
            <span class="font-num text-2xl font-black ${tier.textClass}">${confNum}%</span>
            <span class="text-[11px] text-slate-300 truncate">${tier.tier === 'green' ? 'Konfluensi kuat 4-TF — siap eksekusi' : tier.tier === 'yellow' ? 'Konfirmasi parsial — cicil limit / risk 50%' : 'Sinyal lemah — skip'}</span>
          </div>
          <div class="w-full h-1.5 rounded-full bg-hc-bg overflow-hidden">
            <div class="h-full ${tier.barClass} rounded-full transition-all duration-300" style="width: ${confNum}%"></div>
          </div>
        </div>

        <div class="bg-hc-bg border border-hc-border rounded-xl p-3.5 flex flex-col justify-between gap-2">
          <div class="grid grid-cols-2 gap-1.5 text-[11px]">
            <div><span class="text-hc-sub">Mode:</span> <b class="text-hc-gold">ONE ENTRY</b></div>
            <div><span class="text-hc-sub">Valid:</span> <b class="text-white">90 Menit</b></div>
            <div><span class="text-hc-sub">SL:</span> <b class="text-hc-cyan">ATR DINAMIS</b></div>
            <div><span class="text-hc-sub">Chart:</span> <b class="text-hc-green">OVERLAY ON</b></div>
          </div>
          <div class="grid grid-cols-2 gap-1.5">
            <button type="button" onclick="copyMastercallSignal()" class="w-full py-1.5 px-2 rounded-lg bg-hc-elevated hover:bg-hc-border border border-hc-border text-[11px] font-extrabold text-white flex items-center justify-center gap-1 transition active:scale-95">
              <span>📋</span><span>Copy</span>
            </button>
            <button type="button" onclick="openDiskusiWithContext('futures')" class="w-full py-1.5 px-2 rounded-lg bg-hc-purple/20 hover:bg-hc-purple/35 border border-hc-purple/60 text-[11px] font-black text-hc-purple hover:text-white flex items-center justify-center gap-1 transition active:scale-95">
              <span>💬</span><span>Tanya AI</span>
            </button>
          </div>
        </div>
      </div>

      <!-- FINAL SIGNAL QUICK BOX -->
      <div class="bg-hc-bg border-2 ${isLong ? 'border-hc-green/70' : 'border-hc-red/70'} rounded-xl p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-num">
        <div>
          <span class="text-[10px] text-hc-gold font-sans font-bold block">ENTRY (${dir})</span>
          <span class="text-sm sm:text-base font-black text-hc-gold">${esc(d.entryPrice)}</span>
        </div>
        <div>
          <span class="text-[10px] text-hc-red font-sans font-bold block">STOP LOSS</span>
          <span class="text-sm sm:text-base font-black text-hc-red">${esc(d.slFinal)}</span>
        </div>
        <div>
          <span class="text-[10px] text-hc-cyan font-sans font-bold block">TP1 (Geser BEP)</span>
          <span class="text-sm sm:text-base font-black text-hc-cyan">${esc(d.tp1Price)}</span>
        </div>
        <div>
          <span class="text-[10px] text-hc-green font-sans font-bold block">TP FINAL</span>
          <span class="text-sm sm:text-base font-black text-hc-green">${esc(d.tpFinalPrice)}</span>
        </div>
      </div>

      <!-- MARKET VS LIMIT EXECUTION SPLIT -->
      <div id="mcExecSplitBox" class="border rounded-xl p-3 sm:p-3.5 space-y-2 ${execToneCls}">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="text-[11px] sm:text-xs font-black text-white">🎯 EKSEKUSI:</span>
            <span class="px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-black ${execBadgeCls}">${esc(execSplit.badge)}</span>
          </div>
          <span class="text-[10px] sm:text-[11px] font-num font-bold text-slate-200 bg-hc-bg/80 px-2 py-0.5 rounded border border-hc-border">
            Live: $${Q.formatPrice(liveRefPrice)} • Jarak Entry: ${execSplit.absDiffPct.toFixed(2)}%
          </span>
        </div>
        ${totalSplitPct > 0 ? `
          <div class="space-y-1">
            <div class="w-full h-2 rounded-full bg-hc-bg overflow-hidden flex">
              ${execSplit.marketPct > 0 ? `<div class="h-full ${marketBarCls}" style="width:${execSplit.marketPct}%"></div>` : ''}
              ${execSplit.limitPct > 0 ? `<div class="h-full bg-hc-cyan" style="width:${execSplit.limitPct}%"></div>` : ''}
            </div>
            <div class="flex items-center justify-between text-[10px] font-num font-bold text-slate-300">
              <span>Market: ${execSplit.marketPct}%</span>
              <span class="text-hc-cyan">Limit: ${execSplit.limitPct}%</span>
            </div>
          </div>
        ` : ''}
        <p class="text-[11px] text-slate-100 leading-snug">${esc(execSplit.reason)}</p>
      </div>

      <!-- INTERACTIVE POSITION & RISK CALCULATOR -->
      <div class="bg-hc-bg border border-hc-border rounded-xl p-3.5 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="text-xs font-black text-white">🧮 Kalkulator Posisi &amp; Risiko Futures</h4>
          <span class="text-[10px] text-slate-400">Otomatis cek jarak likuidasi</span>
        </div>
        <div class="grid grid-cols-3 gap-2">
          <div>
            <label class="text-[10px] text-hc-sub block mb-0.5">Modal (USDT)</label>
            <input id="calcMargin" type="number" min="1" step="10" value="${state.posCalc.marginUsdt}" oninput="updatePositionCalcUI()" class="w-full px-2.5 py-1.5 rounded-lg bg-hc-card border border-hc-border text-xs font-num text-white focus:outline-none focus:border-hc-gold" />
          </div>
          <div>
            <label class="text-[10px] text-hc-sub block mb-0.5">Risk (%)</label>
            <input id="calcRiskPct" type="number" min="0.1" max="50" step="0.5" value="${state.posCalc.riskPct}" oninput="updatePositionCalcUI()" class="w-full px-2.5 py-1.5 rounded-lg bg-hc-card border border-hc-border text-xs font-num text-white focus:outline-none focus:border-hc-gold" />
          </div>
          <div>
            <label class="text-[10px] text-hc-sub block mb-0.5">Leverage (x)</label>
            <input id="calcLeverage" type="number" min="1" max="125" step="1" value="${state.posCalc.leverage}" oninput="updatePositionCalcUI()" class="w-full px-2.5 py-1.5 rounded-lg bg-hc-card border border-hc-border text-xs font-num text-white focus:outline-none focus:border-hc-gold" />
          </div>
        </div>
        <div id="posCalcResult"></div>
      </div>

      <!-- COLLAPSIBLE FULL ANALYSIS DOCUMENT -->
      <details class="bg-hc-bg border border-hc-border rounded-xl overflow-hidden group" open>
        <summary class="px-4 py-3 cursor-pointer flex items-center justify-between text-xs font-black text-white bg-hc-elevated/50 hover:bg-hc-elevated transition select-none">
          <span>📄 Rincian Analisa Lengkap MUAK ULTIMATE</span>
          <span class="text-slate-400 text-[10px] group-open:rotate-180 transition-transform">▼</span>
        </summary>
        <div class="p-4 space-y-3.5 text-xs sm:text-[13px] leading-relaxed text-slate-100 border-t border-hc-border">
          <div>
            <div class="text-[10px] font-black uppercase tracking-wider text-slate-400">BIAS</div>
            <div class="text-sm font-black ${isLong ? 'text-hc-green' : 'text-hc-red'}">
              ${isLong ? 'LONG 🟢' : 'SHORT 🔴'} <span class="text-white font-bold">(${esc(d.confluenceHeadline)})</span>
            </div>
            <ul class="mt-2 space-y-1.5 text-slate-200">
              ${(d.alasanKuat || []).map(item => `<li class="pl-3 border-l-2 border-hc-gold/70">${esc(item)}</li>`).join('')}
            </ul>
          </div>

          <div class="pt-2.5 border-t border-hc-border">
            <div class="text-[10px] font-black uppercase tracking-wider text-slate-400">ONE ENTRY &amp; STOP LOSS</div>
            <ul class="mt-1.5 space-y-1 text-slate-200">
              ${(d.entryKenapa || []).map(k => `<li class="pl-3 border-l-2 border-hc-border">${esc(k)}</li>`).join('')}
            </ul>
            <div class="mt-2 bg-hc-card border border-hc-border rounded-lg p-2.5 font-num text-[11px] text-slate-200">
              <span class="text-slate-400 block">${esc(d.slAnchorDesc)}</span>
              <span class="font-bold text-white">${esc(d.slMathFormula)}</span>
            </div>
            <ul class="mt-1.5 space-y-1 text-slate-200">
              ${(d.slKelebihan || []).map(kl => `<li><span class="text-hc-green font-bold">✔</span> ${esc(kl)}</li>`).join('')}
            </ul>
          </div>

          <div class="pt-2.5 border-t border-hc-border space-y-1.5">
            <div class="text-[10px] font-black uppercase tracking-wider text-slate-400">TAKE PROFIT &amp; RISK–REWARD</div>
            <p><b class="text-hc-cyan font-num">TP1 ${esc(d.tp1Price)}:</b> ${esc(d.tp1Reason)}</p>
            <p><b class="text-hc-green font-num">TP FINAL ${esc(d.tpFinalPrice)}:</b> ${esc(d.tpFinalReason)}</p>
            <p class="font-num text-[11px] text-slate-300">${esc(d.riskSummary)}</p>
            <p class="font-num text-[11px] text-slate-300">${esc(d.rewardSummary)}</p>
            <p class="font-bold text-hc-cyan">${esc(d.rrSummary)}</p>
          </div>

          <div class="pt-2.5 border-t border-hc-border space-y-1">
            <div class="text-[10px] font-black uppercase tracking-wider text-slate-400">VALIDASI &amp; MOMENTUM EXPIRY</div>
            <ul class="space-y-1 text-slate-200">
              ${(d.validasiList || []).map(v => `<li><span class="text-hc-green font-bold">✔</span> ${esc(v)}</li>`).join('')}
            </ul>
            <p class="pt-1 text-slate-200">${esc(d.expiryCondition)} <b class="text-hc-red">➡ Sinyal hangus.</b></p>
          </div>
        </div>
      </details>
    `;

    updatePositionCalcUI();
    scheduleChartRepaint(true);
  }

  async function runGaskanAnalysis() {
    if (state.mode !== 'futures') {
      switchMode('futures');
    }

    const btn = document.getElementById('btnGaskanPnl');
    const card = document.getElementById('aiAnalysisCard');

    // Ensure fresh chart & ticker data matching the active symbol
    if (state.chartsSymbol !== state.futuresSymbol || !Object.keys(state.chartsData).length || state.ticker.lastPrice <= 0) {
      showToast(`Memuat data ${state.futuresSymbol} terlebih dahulu...`, 'info');
      await Promise.all([
        state.ticker.lastPrice <= 0 ? fetchTickerData(state.futuresSymbol) : Promise.resolve(),
        (state.chartsSymbol !== state.futuresSymbol || !Object.keys(state.chartsData).length) ? refreshFuturesData() : Promise.resolve()
      ]);
    }
    if (!Object.keys(state.chartsData).length) {
      showToast('Data chart belum tersedia, coba refresh.', 'error');
      return;
    }

    cancelActiveGeminiRequest();
    state.analysisCancelled = false;
    state.isAnalyzing = true;

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<svg class="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"/></svg><span>ANALISA...</span>`;
    }

    let elapsedInterval = null;
    try {
      const metrics = Q.collectTelemetryMetrics(state.futuresSymbol, state.ticker, state.chartsData, state.futuresMeta);
      const snapshotText = Q.buildTechnicalSnapshotSummary(metrics);
      const payloadBytes = new Blob([snapshotText]).size;
      const payloadLabel = `4-TF • ${(payloadBytes / 1024).toFixed(1)} KB`;

      // STAGE 1: INSTANT LOCAL QUANT RESULT (<50ms)
      const localResult = Q.generateFullLocalMastercall(metrics);
      const hasApiKey = state.apiKey && state.apiKey.trim().length > 10;

      const stage1Banner = hasApiKey
        ? `<div id="aiRefiningBanner" class="p-2.5 rounded-xl bg-hc-cyan/15 border border-hc-cyan/60 text-xs text-cyan-100 flex flex-wrap items-center justify-between gap-2">
            <span class="flex items-center gap-2 font-bold">
              <span class="w-2 h-2 rounded-full bg-hc-cyan live-dot"></span>
              <span>Hasil instan aktif • Menyempurnakan dengan Gemini (<span id="aiActiveModelLabel" class="font-num">${Q.escapeHtml(state.geminiModel)}</span>)... <span id="aiElapsedSec" class="font-num text-hc-gold">0</span>d</span>
            </span>
            <button type="button" onclick="cancelActiveGeminiRequest()" class="px-2.5 py-1 rounded-lg bg-hc-elevated hover:bg-hc-border border border-hc-border text-[11px] font-bold text-white">Batal AI</button>
          </div>`
        : `<div class="p-2.5 rounded-xl bg-hc-gold/15 border border-hc-gold/60 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>⚡ Hasil instan dari <b>Quant Engine 4-TF</b> (API Key Gemini kosong).</span>
            <button type="button" onclick="openSettingsModal()" class="px-2.5 py-1 rounded-lg bg-hc-gold text-black font-black text-[11px]">Isi API Key</button>
          </div>`;

      renderMastercallCard(localResult, {
        modelLabel: hasApiKey ? 'Local Quant (AI Refining...)' : 'Local Quant Engine 4-TF',
        payloadLabel,
        bannerHtml: stage1Banner
      });

      const histId = addSignalToHistory(localResult);
      state.activeSignalHistoryId = histId;
      card?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

      // STAGE 2: FAST AI REFINEMENT (non-blocking UX)
      if (hasApiKey) {
        const startTime = Date.now();
        elapsedInterval = setInterval(() => {
          const secEl = document.getElementById('aiElapsedSec');
          if (secEl) secEl.textContent = String(Math.floor((Date.now() - startTime) / 1000));
        }, 1000);

        try {
          const apiOut = await callGeminiMastercallAPI(snapshotText, metrics);
          if (!state.analysisCancelled && state.futuresSymbol === metrics.sym) {
            const validated = Q.validateAndSanitizeMastercall(apiOut.result, metrics, localResult);
            renderMastercallCard(validated, {
              modelLabel: `${apiOut.modelUsed} + Validasi Quant`,
              payloadLabel,
              bannerHtml: `<div class="p-2.5 rounded-xl bg-hc-green/15 border border-hc-green/60 text-[11px] text-emerald-200 font-bold">✓ Disempurnakan oleh ${Q.escapeHtml(apiOut.modelUsed)} dalam ${Math.max(1, Math.round((Date.now() - startTime) / 1000))} detik &amp; lolos validasi matematika.</div>`
            });
            updateSignalInHistory(histId, validated);
            showToast(`Analisa AI (${apiOut.modelUsed}) selesai!`, 'success');
          }
        } catch (aiErr) {
          if (!aiErr.cancelled && !state.analysisCancelled) {
            const banner = document.getElementById('aiRefiningBanner');
            if (banner) {
              banner.className = 'p-2.5 rounded-xl bg-hc-red/15 border border-hc-red/70 text-[11px] text-red-200 flex items-start gap-2';
              banner.innerHTML = `<span class="font-black text-hc-red shrink-0">⚠️ AI Fallback:</span><span>${Q.escapeHtml(aiErr.message)} — Hasil Kuantitatif Lokal 4-TF tetap valid digunakan.</span>`;
            }
            const mb = document.getElementById('aiModelUsedBadge');
            if (mb) mb.textContent = 'Local Quant 4-TF (AI Offline)';
          }
        }
      }
    } catch (topErr) {
      console.error('runGaskanAnalysis error:', topErr);
      showToast(`Gagal menganalisa: ${topErr?.message || 'Unknown error'} — coba refresh halaman.`, 'error', 5000);
    } finally {
      if (elapsedInterval) clearInterval(elapsedInterval);
      state.isAnalyzing = false;
      state.activeAbortController = null;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `<span>⚡</span><span>GASKAN PnL</span>`;
      }
    }
  }

  // =========================================================================
  // 9. SIGNAL HISTORY & AUTO-AUDIT
  // =========================================================================
  function saveSignalHistory() {
    safeSetStorage('harcrypt_signal_history', JSON.stringify(state.signalHistory.slice(0, MAX_HISTORY)));
    updateHistoryCountBadge();
  }

  async function fetchRealKlinesForAudit(symbol, interval, limit) {
    const sym = String(symbol || '').toUpperCase();
    const fapiUrl = `https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${interval}&limit=${limit}`;
    const spotUrl = `https://api.binance.com/api/v3/klines?symbol=${sym}&interval=${interval}&limit=${limit}`;
    const visionUrl = `https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=${limit}`;
    const proxyUrl = state.proxyUrl ? `${state.proxyUrl}/?action=klines&symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(interval)}&limit=${limit}` : '';
    try {
      const raw = await fetchWithFallback(fapiUrl, spotUrl, visionUrl, proxyUrl);
      if (!Array.isArray(raw) || raw.length === 0) return null;
      return raw.map(k => ({
        openTime: Number(k[0]),
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
        volume: parseFloat(k[5]),
        closeTime: Number(k[6])
      }));
    } catch (e) {
      return null;
    }
  }

  function addSignalToHistory(d) {
    const id = 'sig_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    const isSkip = Number(d.confidence) < 65;
    const createdPrice = (d.pair === state.futuresSymbol && state.ticker.lastPrice > 0)
      ? state.ticker.lastPrice
      : d.levels.entry;
    const entry = {
      id,
      timestamp: Date.now(),
      pair: d.pair,
      direction: d.direction,
      confidence: d.confidence,
      entry: d.levels.entry,
      sl: d.levels.sl,
      tp1: d.levels.tp1,
      tpFinal: d.levels.tpFinal,
      rrFinal: d.levels.rrFinal,
      createdPrice,
      entryFilled: false,
      source: d.source || 'local',
      status: isSkip ? 'SKIP' : 'ACTIVE',
      auditNote: isSkip
        ? 'Sinyal SKIP (<65%) tidak dihitung ke winrate'
        : 'Menunggu harga menjemput Entry',
      auditSource: 'init',
      manualOverride: false
    };
    state.signalHistory.unshift(entry);
    if (state.signalHistory.length > MAX_HISTORY) {
      state.signalHistory = state.signalHistory.slice(0, MAX_HISTORY);
    }
    saveSignalHistory();
    return id;
  }

  function updateSignalInHistory(id, d) {
    const idx = state.signalHistory.findIndex(h => h.id === id);
    if (idx === -1) return;
    const existing = state.signalHistory[idx];
    const isSkip = Number(d.confidence) < 65;
    let nextStatus = existing.status;
    let nextNote = existing.auditNote;
    if (!existing.manualOverride) {
      if (isSkip) {
        nextStatus = 'SKIP';
        nextNote = 'Sinyal SKIP (<65%) tidak dihitung ke winrate';
      } else if (existing.status === 'SKIP') {
        nextStatus = 'ACTIVE';
        nextNote = 'Menunggu harga menjemput Entry';
      }
    }
    state.signalHistory[idx] = {
      ...existing,
      direction: d.direction,
      confidence: d.confidence,
      entry: d.levels.entry,
      sl: d.levels.sl,
      tp1: d.levels.tp1,
      tpFinal: d.levels.tpFinal,
      rrFinal: d.levels.rrFinal,
      source: d.source || 'ai',
      status: nextStatus,
      auditNote: nextNote
    };
    saveSignalHistory();
  }

  function autoAuditSignalHistory(symbol, livePrice) {
    if (!isFinite(livePrice) || livePrice <= 0) return;
    const now = Date.now();
    let changed = false;

    state.signalHistory.forEach(item => {
      if (item.manualOverride || item.status === 'SKIP') return;
      if (Number(item.confidence) < 65 && (item.status === 'ACTIVE' || item.status === 'EXPIRED')) {
        item.status = 'SKIP';
        item.auditNote = 'Sinyal SKIP (<65%) tidak dihitung ke winrate';
        changed = true;
        return;
      }
      if (item.status !== 'ACTIVE' && item.status !== 'TP1') return;

      const isLong = item.direction === 'LONG';
      if (item.pair === symbol && !item.entryFilled) {
        const nearCreated = Number(item.createdPrice) > 0 && Math.abs((item.createdPrice - item.entry) / item.entry) * 100 <= 0.20;
        const touchedEntry = isLong ? livePrice <= item.entry : livePrice >= item.entry;
        if (nearCreated || touchedEntry || item.status === 'TP1') {
          item.entryFilled = true;
          item.auditNote = 'Entry terjemput — posisi sedang berjalan';
          changed = true;
        }
      }

      if (now - item.timestamp > SIGNAL_EXPIRY_MS && item.status === 'ACTIVE' && !item.entryFilled) {
        item.status = 'EXPIRED';
        item.auditNote = 'Harga tidak menjemput Entry dalam 90 menit';
        changed = true;
        return;
      }

      if (item.pair !== symbol || !item.entryFilled) return;

      if (isLong) {
        if (livePrice >= item.tpFinal) { item.status = 'TP_FINAL'; item.auditNote = 'Menyentuh TP Final (live)'; changed = true; }
        else if (livePrice <= item.sl) {
          item.status = item.status === 'TP1' ? 'TP1' : 'SL';
          item.auditNote = item.status === 'TP1' ? 'Sudah TP1 lalu kembali ke SL/BEP' : 'Menyentuh Stop Loss (live)';
          changed = true;
        } else if (item.status === 'ACTIVE' && livePrice >= item.tp1) {
          item.status = 'TP1';
          item.auditNote = 'Sudah kena TP1 (menuju TP Final)';
          changed = true;
        }
      } else {
        if (livePrice <= item.tpFinal) { item.status = 'TP_FINAL'; item.auditNote = 'Menyentuh TP Final (live)'; changed = true; }
        else if (livePrice >= item.sl) {
          item.status = item.status === 'TP1' ? 'TP1' : 'SL';
          item.auditNote = item.status === 'TP1' ? 'Sudah TP1 lalu kembali ke SL/BEP' : 'Menyentuh Stop Loss (live)';
          changed = true;
        } else if (item.status === 'ACTIVE' && livePrice <= item.tp1) {
          item.status = 'TP1';
          item.auditNote = 'Sudah kena TP1 (menuju TP Final)';
          changed = true;
        }
      }
    });

    if (changed) {
      saveSignalHistory();
      if (state.mode === 'history') renderHistoryView();
    }
  }

  async function auditSignalHistoryWithCandles(manualTrigger = false) {
    if (state.isAuditingHistory) return;
    if (!Array.isArray(state.signalHistory) || state.signalHistory.length === 0) {
      if (manualTrigger) showToast('Belum ada riwayat sinyal untuk diaudit.', 'info');
      return;
    }

    const now = Date.now();
    const maxAgeMs = 24 * 60 * 60 * 1000;
    let changed = false;

    // Normalize legacy <65% signals to SKIP immediately
    state.signalHistory.forEach(h => {
      if (!h.manualOverride && Number(h.confidence) < 65 && (h.status === 'ACTIVE' || h.status === 'EXPIRED')) {
        h.status = 'SKIP';
        h.auditNote = 'Sinyal SKIP (<65%) tidak dihitung ke winrate';
        changed = true;
      }
    });

    const eligible = state.signalHistory.filter(h => {
      if (h.manualOverride || h.status === 'SKIP' || Number(h.confidence) < 65) return false;
      if (now - (Number(h.timestamp) || 0) > maxAgeMs) return false;
      if (manualTrigger) return true;
      return h.status === 'ACTIVE' || h.status === 'TP1' || (h.status === 'EXPIRED' && h.auditSource !== 'candles');
    });

    if (eligible.length === 0) {
      if (changed) {
        saveSignalHistory();
        if (state.mode === 'history') renderHistoryView();
      }
      if (manualTrigger) showToast('Tidak ada sinyal aktif/24 jam terakhir yang perlu diaudit.', 'info');
      return;
    }

    state.isAuditingHistory = true;
    const btn = document.getElementById('btnAuditHistory');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Mengaudit...';
    }

    let auditedCount = 0;
    let updatedCount = 0;
    let offlinePairs = 0;

    try {
      const byPair = {};
      eligible.forEach(item => {
        const sym = String(item.pair || '').toUpperCase();
        if (!byPair[sym]) byPair[sym] = [];
        byPair[sym].push(item);
      });

      const pairs = Object.keys(byPair);
      await Promise.all(pairs.map(async sym => {
        const group = byPair[sym];
        const oldestTs = Math.min(...group.map(g => Number(g.timestamp) || now));
        const ageMs = now - oldestTs;
        const interval = ageMs < 4 * 60 * 60 * 1000 ? '1m' : '5m';
        const limit = interval === '1m' ? 260 : 290;

        const candles = await fetchRealKlinesForAudit(sym, interval, limit);
        if (!candles) {
          offlinePairs++;
          return;
        }

        group.forEach(item => {
          const res = Q.evaluateSignalAgainstCandles(item, candles, now, SIGNAL_EXPIRY_MS);
          auditedCount++;
          const statusChanged = item.status !== res.status;
          const noteChanged = item.auditNote !== res.auditNote;
          const fillChanged = Boolean(item.entryFilled) !== Boolean(res.entryFilled);
          if (statusChanged || noteChanged || fillChanged || item.auditSource !== 'candles') {
            item.status = res.status;
            item.entryFilled = Boolean(res.entryFilled);
            item.auditNote = res.auditNote;
            item.auditSource = 'candles';
            changed = true;
            if (statusChanged) updatedCount++;
          }
        });
      }));

      if (changed) {
        saveSignalHistory();
        if (state.mode === 'history') renderHistoryView();
      }

      if (manualTrigger) {
        if (auditedCount === 0 && offlinePairs > 0) {
          showToast('Gagal ambil candle asli (offline/diblokir). Audit dilewati.', 'warn');
        } else {
          showToast(`Audit selesai: ${auditedCount} sinyal dicek, ${updatedCount} status diperbarui.`, updatedCount > 0 ? 'success' : 'info');
        }
      }
    } finally {
      state.isAuditingHistory = false;
      const doneBtn = document.getElementById('btnAuditHistory');
      if (doneBtn) {
        doneBtn.disabled = false;
        doneBtn.textContent = '🔄 Audit Candle';
      }
    }
  }

  function setHistoryStatus(id, status) {
    const item = state.signalHistory.find(h => h.id === id);
    if (!item) return;
    item.status = status;
    item.manualOverride = true;
    item.auditNote = 'Diubah manual';
    saveSignalHistory();
    renderHistoryView();
  }

  function deleteHistoryItem(id) {
    state.signalHistory = state.signalHistory.filter(h => h.id !== id);
    saveSignalHistory();
    renderHistoryView();
  }

  function clearAllHistory() {
    if (!state.signalHistory.length) return;
    state.signalHistory = [];
    saveSignalHistory();
    renderHistoryView();
    showToast('Riwayat sinyal dibersihkan.', 'info');
  }

  function renderHistoryView() {
    const wrap = document.getElementById('historyContent');
    if (!wrap) return;

    const total = state.signalHistory.length;
    const actionable = state.signalHistory.filter(h => h.status !== 'SKIP');
    const skipCount = total - actionable.length;
    const wins = actionable.filter(h => h.status === 'TP1' || h.status === 'TP_FINAL').length;
    const losses = actionable.filter(h => h.status === 'SL').length;
    const decided = wins + losses;
    const winrate = decided > 0 ? (wins / decided) * 100 : 0;

    const statusBadgeMap = {
      ACTIVE: 'bg-hc-cyan/20 text-hc-cyan border-hc-cyan/50',
      TP1: 'bg-hc-gold/20 text-hc-gold border-hc-gold/60',
      TP_FINAL: 'bg-hc-green/20 text-hc-green border-hc-green/60',
      SL: 'bg-hc-red/20 text-hc-red border-hc-red/60',
      EXPIRED: 'bg-hc-elevated text-slate-400 border-hc-border',
      SKIP: 'bg-hc-red/10 text-red-300 border-hc-red/40'
    };

    const statusLabelMap = {
      ACTIVE: 'AKTIF',
      TP1: 'HIT TP1',
      TP_FINAL: 'HIT TPF',
      SL: 'HIT SL',
      EXPIRED: 'EXPIRED',
      SKIP: 'SKIP (<65%)'
    };

    wrap.innerHTML = `
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div class="bg-hc-card border border-hc-border rounded-xl p-3">
          <span class="text-[10px] text-hc-sub block">Total Sinyal</span>
          <b class="font-num text-lg font-black text-white">${actionable.length}</b>
          ${skipCount > 0 ? `<span class="text-[10px] text-slate-400 block">+${skipCount} SKIP diabaikan</span>` : ''}
        </div>
        <div class="bg-hc-card border border-hc-border rounded-xl p-3">
          <span class="text-[10px] text-hc-sub block">Win (TP1/TPF)</span>
          <b class="font-num text-lg font-black text-hc-green">${wins}</b>
        </div>
        <div class="bg-hc-card border border-hc-border rounded-xl p-3">
          <span class="text-[10px] text-hc-sub block">Loss (SL)</span>
          <b class="font-num text-lg font-black text-hc-red">${losses}</b>
        </div>
        <div class="bg-hc-card border border-hc-border rounded-xl p-3">
          <span class="text-[10px] text-hc-sub block">Winrate (Non-SKIP)</span>
          <b class="font-num text-lg font-black text-hc-gold">${decided > 0 ? winrate.toFixed(1) + '%' : '--'}</b>
        </div>
      </div>

      ${total === 0 ? `
        <div class="bg-hc-card border border-hc-border rounded-xl p-8 text-center space-y-2">
          <p class="text-sm font-black text-white">Belum ada riwayat sinyal</p>
          <p class="text-xs text-slate-400">Tekan tombol <b class="text-hc-gold">⚡ GASKAN PnL</b> di tab Futures untuk mulai mencatat performa sinyal.</p>
        </div>
      ` : `
        <div class="flex flex-wrap items-center justify-end gap-2">
          <button id="btnAuditHistory" type="button" onclick="auditSignalHistoryWithCandles(true)" class="px-3 py-1.5 rounded-lg bg-hc-card hover:bg-hc-cyan/20 border border-hc-cyan/50 text-[11px] font-bold text-hc-cyan transition">🔄 Audit Candle</button>
          <button type="button" onclick="clearAllHistory()" class="px-3 py-1.5 rounded-lg bg-hc-card hover:bg-hc-red/20 border border-hc-border text-[11px] font-bold text-slate-300 hover:text-hc-red transition">Hapus Semua Riwayat</button>
        </div>
        <div class="space-y-2.5">
          ${state.signalHistory.map(item => {
            const isLong = item.direction === 'LONG';
            const cls = statusBadgeMap[item.status] || statusBadgeMap.ACTIVE;
            const lbl = statusLabelMap[item.status] || item.status;
            return `
              <div class="bg-hc-card border border-hc-border rounded-xl p-3.5 space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="text-sm font-black text-white">${Q.escapeHtml(item.pair)}</span>
                    <span class="px-2 py-0.5 rounded text-[10px] font-black ${isLong ? 'bg-hc-green text-black' : 'bg-hc-red text-white'}">${Q.escapeHtml(item.direction)}</span>
                    <span class="text-[10px] font-num font-bold text-hc-gold">${item.confidence}%</span>
                    <span class="text-[10px] px-1.5 py-0.5 rounded bg-hc-elevated text-slate-300 font-bold">${item.source === 'ai' ? 'AI' : 'QUANT'}</span>
                  </div>
                  <div class="flex items-center gap-2">
                    <span class="text-[10px] text-slate-400 font-num">${formatWibDateTime(item.timestamp)}</span>
                    <span class="text-[10px] font-black px-2 py-0.5 rounded border ${cls}">${lbl}</span>
                  </div>
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-num bg-hc-bg rounded-lg p-2.5 border border-hc-border">
                  <div><span class="text-hc-sub font-sans">Entry:</span> <b class="text-hc-gold">${Q.formatPrice(item.entry)}</b></div>
                  <div><span class="text-hc-sub font-sans">SL:</span> <b class="text-hc-red">${Q.formatPrice(item.sl)}</b></div>
                  <div><span class="text-hc-sub font-sans">TP1:</span> <b class="text-hc-cyan">${Q.formatPrice(item.tp1)}</b></div>
                  <div><span class="text-hc-sub font-sans">TPF:</span> <b class="text-hc-green">${Q.formatPrice(item.tpFinal)}</b></div>
                </div>
                ${item.auditNote ? `<div class="text-[10px] text-slate-300 flex items-center gap-1.5"><span>•</span><span>${Q.escapeHtml(item.auditNote)}${item.auditSource === 'candles' ? ' <b class="text-hc-cyan">(Candle Audit)</b>' : ''}</span></div>` : ''}
                <div class="flex flex-wrap items-center justify-between gap-1.5">
                  <span class="text-[10px] font-num text-slate-400">R:R 1 : ${Number(item.rrFinal || 0).toFixed(2)}</span>
                  <div class="flex items-center gap-1">
                    <button type="button" onclick="setHistoryStatus('${item.id}', 'TP1')" class="px-2 py-1 rounded bg-hc-elevated hover:bg-hc-gold hover:text-black text-[10px] font-bold text-hc-gold transition">TP1</button>
                    <button type="button" onclick="setHistoryStatus('${item.id}', 'TP_FINAL')" class="px-2 py-1 rounded bg-hc-elevated hover:bg-hc-green hover:text-black text-[10px] font-bold text-hc-green transition">TPF</button>
                    <button type="button" onclick="setHistoryStatus('${item.id}', 'SL')" class="px-2 py-1 rounded bg-hc-elevated hover:bg-hc-red hover:text-white text-[10px] font-bold text-hc-red transition">SL</button>
                    <button type="button" onclick="deleteHistoryItem('${item.id}')" class="px-2 py-1 rounded bg-hc-elevated hover:bg-hc-border text-[10px] font-bold text-slate-400 hover:text-white transition">✕</button>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    `;
  }

  // =========================================================================
  // 10. MODE 2: NAIK / TURUN (100 SESSIONS • 23:00 WIB CYCLE)
  // =========================================================================
  function selectNtDuration(dur) {
    if (!['5m', '15m', '1h', '1d'].includes(dur)) return;
    state.ntDuration = dur;
    safeSetStorage('harcrypt_nt_dur', dur);

    document.querySelectorAll('.nt-dur-btn').forEach(btn => {
      btn.className = 'nt-dur-btn py-2 px-2.5 rounded-lg text-xs font-bold transition text-slate-300 hover:text-white';
    });
    const activeBtn = document.getElementById(`ntDur_${dur}`);
    if (activeBtn) activeBtn.className = 'nt-dur-btn py-2 px-2.5 rounded-lg text-xs font-extrabold transition bg-hc-gold text-black';
    refreshNaikTurunData(true);
  }

  async function fetchHistoricalSubCandlesForAudit(symbol, subInterval, neededBars) {
    let collected = [];
    let endTime = undefined;
    const maxBatch = 1000;

    try {
      while (collected.length < neededBars) {
        const batchLimit = Math.min(maxBatch, neededBars - collected.length);
        const endParam = endTime ? `&endTime=${endTime - 1}` : '';
        const fapiUrl = `https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=${subInterval}&limit=${batchLimit}${endParam}`;
        const spotUrl = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${subInterval}&limit=${batchLimit}${endParam}`;
        const visionUrl = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${subInterval}&limit=${batchLimit}${endParam}`;

        const raw = await fetchWithFallback(fapiUrl, spotUrl, visionUrl);
        if (!Array.isArray(raw) || raw.length === 0) break;

        const parsed = raw.map(k => ({
          openTime: Number(k[0]),
          open: parseFloat(k[1]),
          high: parseFloat(k[2]),
          low: parseFloat(k[3]),
          close: parseFloat(k[4]),
          closeTime: Number(k[6])
        }));

        collected = parsed.concat(collected);
        endTime = parsed[0].openTime;
        if (raw.length < batchLimit) break;
      }
    } catch (err) {}

    if (collected.length < 100) {
      updateConnBadge('synthetic', 'Mode Simulasi Offline');
      return generateSyntheticKlines(symbol, subInterval, neededBars);
    }
    return collected;
  }

  async function computeNaikTurunAudit(durationKey) {
    const symbol = state.ntSymbol;
    const cfg = NT_CONFIG[durationKey];
    const totalNeededBars = (102 * cfg.stepsPerSession) + 10;
    const bars = await fetchHistoricalSubCandlesForAudit(symbol, cfg.subInterval, totalNeededBars);

    const buckets = new Map();
    bars.forEach(b => {
      const sessionStart = Q.getSessionWindowMs(b.openTime, durationKey).start;
      if (!buckets.has(sessionStart)) buckets.set(sessionStart, []);
      buckets.get(sessionStart).push(b);
    });

    const sortedStarts = Array.from(buckets.keys()).sort((a, b) => a - b);
    const nowMs = Date.now();
    const currentWin = Q.getSessionWindowMs(nowMs, durationKey);
    const currentSessionStart = currentWin.start;

    const completedSessions = [];
    for (const sStart of sortedStarts) {
      if (sStart >= currentSessionStart) continue;
      const list = buckets.get(sStart);
      if (list && list.length === cfg.stepsPerSession) {
        list.sort((a, b) => a.openTime - b.openTime);
        completedSessions.push({
          start: sStart,
          bars: list,
          open: list[0].open,
          finalClose: list[list.length - 1].close
        });
      }
    }

    const last100 = completedSessions.slice(-100);
    const totalSessions = last100.length || 1;
    const activeBars = (buckets.get(currentSessionStart) || []).sort((a, b) => a.openTime - b.openTime);
    const activeOpen = activeBars.length > 0 ? activeBars[0].open : (state.ticker.lastPrice || BASE_PRICES[symbol] || 100);
    const activeCurrent = state.ticker.lastPrice || (activeBars.length > 0 ? activeBars[activeBars.length - 1].close : activeOpen);

    const checkpoints = [];
    for (let k = 1; k < cfg.stepsPerSession; k++) {
      const minuteOrHourNum = durationKey === '1h' ? k * 5 : k;
      let matchCount = 0, upCount = 0, upMatch = 0, downCount = 0, downMatch = 0;

      for (const sess of last100) {
        const cpClose = sess.bars[k - 1].close;
        const cpUp = cpClose >= sess.open;
        const finalUp = sess.finalClose >= sess.open;
        if (cpUp === finalUp) matchCount++;
        if (cpUp) { upCount++; if (finalUp) upMatch++; }
        else { downCount++; if (!finalUp) downMatch++; }
      }

      const totalAcc = (matchCount / totalSessions) * 100;
      const upAcc = upCount > 0 ? (upMatch / upCount) * 100 : totalAcc;
      const downAcc = downCount > 0 ? (downMatch / downCount) * 100 : totalAcc;

      const cpCloseTime = currentSessionStart + k * cfg.subMs;
      const isPassed = nowMs >= cpCloseTime && activeBars.length >= k;
      const liveBarClose = isPassed ? activeBars[k - 1].close : null;
      const liveDir = isPassed ? (liveBarClose >= activeOpen ? 'NAIK' : 'TURUN') : null;
      const cpLabel = durationKey === '1d'
        ? formatWibTime(cpCloseTime, false)
        : `${cfg.stepUnitLabel}${minuteOrHourNum}`;

      checkpoints.push({
        stepIndex: k,
        displayValue: minuteOrHourNum,
        label: cpLabel,
        totalAcc, upAcc, downAcc,
        isPassed, liveDir, liveBarClose
      });
    }

    return {
      symbol, durationKey, cfg,
      sessionCount: last100.length,
      currentSessionStart,
      currentSessionEnd: currentWin.end,
      activeOpen, activeCurrent,
      checkpoints
    };
  }

  function updateLiveSessionHeader(audit) {
    if (!audit) return;
    const nowMs = Date.now();
    const elapsedMs = Math.max(0, nowMs - audit.currentSessionStart);
    const remainMs = Math.max(0, audit.currentSessionEnd - nowMs);
    const currentPrice = state.ticker.lastPrice || audit.activeCurrent;
    const isUp = currentPrice >= audit.activeOpen;
    const diffPct = audit.activeOpen ? ((currentPrice - audit.activeOpen) / audit.activeOpen) * 100 : 0;

    const winEl = document.getElementById('ntSessionWindow');
    const openEl = document.getElementById('ntSessionOpen');
    const nowEl = document.getElementById('ntSessionNow');
    const dirEl = document.getElementById('ntSessionDir');
    const tmrEl = document.getElementById('ntSessionTimer');

    if (winEl) winEl.textContent = `${formatWibTime(audit.currentSessionStart, false)} → ${formatWibTime(audit.currentSessionEnd, false)}`;
    if (openEl) openEl.textContent = Q.formatPrice(audit.activeOpen);
    if (nowEl) nowEl.textContent = Q.formatPrice(currentPrice);
    if (dirEl) {
      dirEl.textContent = `${isUp ? '▲ NAIK' : '▼ TURUN'} (${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(2)}%)`;
      dirEl.className = `font-num text-xs font-extrabold ${isUp ? 'text-hc-green' : 'text-hc-red'}`;
    }
    if (tmrEl) {
      const formatHMS = (ms) => {
        const totalSec = Math.floor(Math.max(0, ms) / 1000);
        const hrs = Math.floor(totalSec / 3600);
        const mins = Math.floor((totalSec % 3600) / 60);
        const secs = totalSec % 60;
        return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      };
      tmrEl.textContent = `${formatHMS(elapsedMs)} / ${formatHMS(remainMs)}`;
    }
  }

  function renderNaikTurunUI(audit) {
    const container = document.getElementById('ntAuditContent');
    if (!container || !audit) return;
    updateLiveSessionHeader(audit);

    const dur = audit.durationKey;
    const top5 = [...audit.checkpoints].sort((a, b) => b.totalAcc - a.totalAcc).slice(0, 5);
    const fixedIntervals = audit.checkpoints.filter(cp => {
      if (dur === '5m') return true;
      if (dur === '15m') return cp.displayValue % 2 === 0;
      if (dur === '1h') return cp.displayValue % 5 === 0;
      return true;
    });

    const intervalSectionTitle = dur === '5m'
      ? 'Rincian Interval Tetap Tiap 1 Menit (Menit ke-1 s/d 4)'
      : dur === '15m'
        ? 'Rincian Interval Tetap Tiap 2 Menit (Menit ke-2 s/d 14)'
        : dur === '1h'
          ? 'Rincian Interval Tetap Tiap 5 Menit (Menit ke-5 s/d 55)'
          : 'Rincian Interval Tetap Tiap 1 Jam (Siklus 23:00 WIB → 23:00 WIB)';

    const intervalSubtitle = dur === '1d'
      ? 'Siklus 1 Hari close jam 23:00 WIB: cek arah penutupan tiap jam saat ini (NAIK / TURUN), lalu lihat probabilitas N atau T dari 100 sesi terakhir.'
      : 'Cek arah penutupan tiap interval saat ini (NAIK / TURUN), lalu lihat probabilitas N (jika Naik) atau T (jika Turun) dari 100 sesi terakhir.';

    container.innerHTML = `
      <div class="bg-hc-card border border-hc-border rounded-xl p-3.5 sm:p-4 space-y-3 shadow-md">
        <div>
          <h3 class="text-xs sm:text-sm font-black text-hc-gold flex items-center gap-1.5">
            <span>🏆</span><span>Ranking Waktu Akurasi Tertinggi (${audit.sessionCount} Sesi)</span>
          </h3>
          <p class="text-[11px] text-slate-300 mt-0.5">Peringkat titik waktu paling konsisten searah dengan hasil penutupan akhir sesi.</p>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          ${top5.map((cp, idx) => {
            const badge = cp.isPassed
              ? (cp.liveDir === 'NAIK'
                  ? `<span class="text-[10px] font-black px-1.5 py-0.5 rounded bg-hc-green text-black">▲ NAIK</span>`
                  : `<span class="text-[10px] font-black px-1.5 py-0.5 rounded bg-hc-red text-white">▼ TURUN</span>`)
              : `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-hc-elevated text-slate-300 border border-hc-border">Belum</span>`;
            return `
              <div class="bg-hc-bg border ${cp.isPassed ? 'border-hc-gold' : 'border-hc-border'} rounded-xl p-3 space-y-2">
                <div class="flex items-center justify-between">
                  <span class="text-[11px] font-num font-black text-hc-gold">#${idx + 1} • ${Q.escapeHtml(cp.label)}</span>
                  ${badge}
                </div>
                <div class="flex items-baseline justify-between">
                  <span class="text-[10px] text-slate-300">Sama Akhir</span>
                  <span class="font-num text-base font-black text-white">${cp.totalAcc.toFixed(1)}%</span>
                </div>
                <div class="text-[10px] font-num text-slate-300 flex justify-between border-t border-hc-border pt-1.5">
                  <span>N: <b class="text-hc-green">${cp.upAcc.toFixed(0)}%</b></span>
                  <span>T: <b class="text-hc-red">${cp.downAcc.toFixed(0)}%</b></span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="bg-hc-card border border-hc-border rounded-xl p-3.5 sm:p-4 space-y-3 shadow-md">
        <div>
          <h3 class="text-xs sm:text-sm font-black text-white">${intervalSectionTitle}</h3>
          <p class="text-[11px] text-slate-300 mt-0.5">${intervalSubtitle}</p>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
          ${fixedIntervals.map(cp => {
            const cardBorder = cp.isPassed
              ? (cp.liveDir === 'NAIK' ? 'border-hc-green bg-hc-green/[0.08]' : 'border-hc-red bg-hc-red/[0.08]')
              : 'border-hc-border bg-hc-bg';
            const stateTag = cp.isPassed
              ? (cp.liveDir === 'NAIK'
                  ? `<span class="text-[10px] font-black px-1.5 py-0.5 rounded bg-hc-green text-black">NAIK</span>`
                  : `<span class="text-[10px] font-black px-1.5 py-0.5 rounded bg-hc-red text-white">TURUN</span>`)
              : `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-hc-elevated text-slate-300">Belum</span>`;
            return `
              <div class="border ${cardBorder} rounded-xl p-2.5 flex flex-col justify-between gap-2">
                <div class="flex items-center justify-between gap-1">
                  <span class="text-[11px] font-extrabold text-white truncate">${Q.escapeHtml(cp.label)}</span>
                  ${stateTag}
                </div>
                <div>
                  <div class="flex items-baseline justify-between">
                    <span class="text-[10px] text-slate-300">100-Sesi</span>
                    <span class="font-num text-sm font-black ${cp.isPassed ? 'text-hc-gold' : 'text-white'}">${cp.totalAcc.toFixed(1)}%</span>
                  </div>
                  <div class="w-full h-1.5 rounded-full bg-hc-elevated overflow-hidden mt-1">
                    <div class="h-full ${cp.isPassed ? (cp.liveDir === 'NAIK' ? 'bg-hc-green' : 'bg-hc-red') : 'bg-hc-gold/85'} rounded-full" style="width: ${Math.min(100, cp.totalAcc)}%"></div>
                  </div>
                </div>
                <div class="text-[10px] font-num text-slate-300 flex justify-between border-t border-hc-border/80 pt-1">
                  <span>N: <b class="text-hc-green">${cp.upAcc.toFixed(0)}%</b></span>
                  <span>T: <b class="text-hc-red">${cp.downAcc.toFixed(0)}%</b></span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  // =========================================================================
  // 10B. HARCHECK — FLOATING POSITION & HEDGE CHECKER + BINANCE READ-ONLY SYNC
  // =========================================================================
  function getAllHcPositions() {
    return [
      ...state.hcSyncedPositions.map(p => ({ ...p, source: 'binance' })),
      ...state.hcManualPositions.map(p => ({ ...p, source: 'manual' }))
    ];
  }

  function buildHedgeMap(positions) {
    const bySym = {};
    positions.forEach(p => {
      const sym = String(p.symbol || '').toUpperCase();
      if (!bySym[sym]) bySym[sym] = { long: false, short: false };
      if (String(p.dir || '').toUpperCase() === 'LONG') bySym[sym].long = true;
      if (String(p.dir || '').toUpperCase() === 'SHORT') bySym[sym].short = true;
    });
    const map = {};
    Object.entries(bySym).forEach(([sym, flags]) => {
      map[sym] = flags.long && flags.short;
    });
    return map;
  }

  function updateHcBadges() {
    const count = getAllHcPositions().length;
    [document.getElementById('hcBadgeDesktop'), document.getElementById('hcBadgeMobile')].forEach(el => {
      if (!el) return;
      if (count > 0) {
        el.textContent = String(count);
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });
  }

  function saveHcManualList() {
    safeSetStorage('harcrypt_hc_manual_positions', JSON.stringify(state.hcManualPositions));
    updateHcBadges();
  }

  function saveHcSyncedList() {
    safeSetStorage('harcrypt_hc_synced_positions', JSON.stringify(state.hcSyncedPositions));
    updateHcBadges();
  }

  function setHcDir(dir) {
    state.hcDraftDir = dir === 'SHORT' ? 'SHORT' : 'LONG';
    const bLong = document.getElementById('hcDirLong');
    const bShort = document.getElementById('hcDirShort');
    if (bLong) {
      bLong.className = state.hcDraftDir === 'LONG'
        ? 'py-1.5 rounded text-xs font-black bg-hc-green text-black transition'
        : 'py-1.5 rounded text-xs font-bold text-slate-300 hover:text-white transition';
    }
    if (bShort) {
      bShort.className = state.hcDraftDir === 'SHORT'
        ? 'py-1.5 rounded text-xs font-black bg-hc-red text-white transition'
        : 'py-1.5 rounded text-xs font-bold text-slate-300 hover:text-white transition';
    }
    updateHcDraftPreview();
  }

  function readHcDraftForm() {
    const sym = normalizePairSymbol(document.getElementById('hcPair')?.value || '');
    const entry = parseFloat(document.getElementById('hcEntry')?.value || '');
    const size = parseFloat(document.getElementById('hcSize')?.value || '') || 0;
    const lev = Math.max(1, Math.min(125, parseFloat(document.getElementById('hcLev')?.value || '10') || 10));
    const tp = parseFloat(document.getElementById('hcTp')?.value || '') || null;
    const sl = parseFloat(document.getElementById('hcSl')?.value || '') || null;
    const note = String(document.getElementById('hcNote')?.value || '').trim();
    return {
      symbol: sym || 'ETHUSDT',
      dir: state.hcDraftDir,
      entry,
      size,
      lev,
      tp,
      sl,
      note
    };
  }

  function updateHcDraftPreview() {
    const el = document.getElementById('hcDraftPreview');
    if (!el) return;
    const d = readHcDraftForm();
    if (!isFinite(d.entry) || d.entry <= 0) {
      el.classList.add('hidden');
      return;
    }
    const cached = state.hcPriceCache[d.symbol];
    const liveMark = cached ? (cached.markPrice || cached.lastPrice) : d.entry;
    const flt = Q.calcFloatingPositionMetrics(d, liveMark);
    const col = flt.isProfit ? 'text-hc-green' : 'text-hc-red';
    el.classList.remove('hidden');
    el.innerHTML = `Mark ${Q.escapeHtml(d.symbol)}: <b class="text-white">${Q.formatPrice(liveMark)}</b> • Floating: <b class="${col}">${flt.rawPct >= 0 ? '+' : ''}${flt.rawPct.toFixed(2)}%</b> (ROI ${flt.roiPct >= 0 ? '+' : ''}${flt.roiPct.toFixed(1)}%)${flt.pnlUsdt !== null ? ` • Est. <b class="${col}">${flt.pnlUsdt >= 0 ? '+' : ''}$${flt.pnlUsdt.toFixed(2)}</b>` : ''}`;
  }

  function saveHcManualPosition() {
    const d = readHcDraftForm();
    if (!isFinite(d.entry) || d.entry <= 0) {
      showToast('Isi Harga Entry yang valid terlebih dahulu!', 'warn');
      document.getElementById('hcEntry')?.focus();
      return;
    }
    const id = 'mn_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    state.hcManualPositions.unshift({
      id,
      symbol: d.symbol,
      dir: d.dir,
      entry: d.entry,
      size: d.size,
      lev: d.lev,
      tp: d.tp,
      sl: d.sl,
      note: d.note,
      markPrice: (state.hcPriceCache[d.symbol] && state.hcPriceCache[d.symbol].markPrice) || d.entry,
      liqPrice: null,
      source: 'manual',
      createdAt: Date.now()
    });
    saveHcManualList();
    renderHarCheckList();
    refreshHarCheckPrices();
    showToast(`Posisi ${d.symbol} ${d.dir} disimpan ke HarCheck!`, 'success');
  }

  function deleteHcManualPosition(id) {
    state.hcManualPositions = state.hcManualPositions.filter(p => p.id !== id);
    saveHcManualList();
    renderHarCheckList();
    showToast('Posisi manual dihapus.', 'info');
  }

  async function testBinanceProxy() {
    const proxyInp = document.getElementById('inputProxyUrl');
    const hint = document.getElementById('proxyStatusHint');
    const btn = document.getElementById('btnTestProxy');
    const base = (proxyInp ? proxyInp.value.trim() : state.proxyUrl).replace(/\/+$/, '');
    if (!base) {
      if (hint) hint.innerHTML = '<span class="text-hc-red font-bold">✕ Proxy URL masih kosong.</span>';
      return;
    }
    if (btn) btn.textContent = 'Menguji...';
    if (hint) hint.textContent = 'Menghubungi proxy (tunggu ~15–30d jika server free-tier baru bangun)...';
    try {
      const data = await fetchJsonWithTimeout(`${base}/?action=health`, 35000);
      if (data && data.ok) {
        const modeTxt = data.hasServerSecrets ? 'Server Secrets Aktif ✅' : 'Mode Key Lokal (belum ada Server Secrets)';
        const pinTxt = data.pinProtected ? ' • PIN Aktif' : '';
        const locTxt = data.region || data.colo || '-';
        if (hint) {
          hint.innerHTML = `<span class="text-hc-green font-bold">✓ OK v${Q.escapeHtml(data.version || '')} (${Q.escapeHtml(locTxt)}) — ${modeTxt}${pinTxt}</span>`;
        }
        showToast('Proxy Binance Read-Only terhubung!', 'success');
      } else {
        throw new Error(data?.error || 'Respons tidak valid');
      }
    } catch (err) {
      if (hint) hint.innerHTML = `<span class="text-hc-red font-bold">✕ Gagal: ${Q.escapeHtml(err.message)}</span>`;
      showToast(`Tes proxy gagal: ${err.message}`, 'error');
    } finally {
      if (btn) btn.textContent = '🧪 Tes Proxy';
    }
  }

  async function syncBinancePositions() {
    const btn = document.getElementById('btnSyncBinance');
    const proxyBase = (state.proxyUrl || DEFAULT_PROXY_URL).replace(/\/+$/, '');
    if (!proxyBase) {
      showToast('Isi Binance Proxy URL di Pengaturan API dulu.', 'warn');
      openSettingsModal();
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="animate-spin">⏳</span><span>Sync...</span>';
    }

    const coldStartToastTimer = setTimeout(() => {
      showToast('Server proxy sedang bangun (cold start), mohon tunggu sebentar...', 'info', 5000);
    }, 4000);

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (state.proxyPin) headers['X-Proxy-Pin'] = state.proxyPin;
      const bodyObj = (state.binanceKey && state.binanceSecret)
        ? { apiKey: state.binanceKey, apiSecret: state.binanceSecret }
        : {};

      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 35000);
      const res = await fetch(`${proxyBase}/?action=positions`, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify(bodyObj)
      });
      clearTimeout(tid);
      clearTimeout(coldStartToastTimer);

      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (!res.ok || !data.ok) {
        const errCode = data?.error || `HTTP ${res.status}`;
        if (errCode === 'MISSING_API_CREDENTIALS' || errCode === 'CREDENTIALS_REQUIRED_VIA_SECRET_OR_POST') {
          showToast('API Key Binance Read-Only belum dipasang di Env/Secrets proxy atau Pengaturan API.', 'warn', 4500);
          openSettingsModal();
          return;
        }
        if (errCode === 'INVALID_PIN') {
          showToast('Proxy PIN salah. Cek kembali di Pengaturan API.', 'error', 4000);
          openSettingsModal();
          return;
        }
        throw new Error(errCode);
      }

      const positions = Array.isArray(data.positions) ? data.positions : [];
      state.hcSyncedPositions = positions;
      positions.forEach(p => {
        if (p.markPrice > 0) {
          state.hcPriceCache[p.symbol] = {
            ...(state.hcPriceCache[p.symbol] || {}),
            lastPrice: p.markPrice,
            markPrice: p.markPrice,
            ts: Date.now()
          };
        }
      });
      saveHcSyncedList();
      renderHarCheckList();

      if (positions.length === 0) {
        showToast('Sync berhasil — tidak ada posisi Futures terbuka saat ini.', 'info');
      } else {
        showToast(`Sync berhasil! ${positions.length} posisi terbuka dimuat dari Binance.`, 'success');
      }
    } catch (err) {
      clearTimeout(coldStartToastTimer);
      showToast(`Sync Binance gagal: ${err.message}`, 'error', 4500);
    } finally {
      clearTimeout(coldStartToastTimer);
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<span>🔄</span><span>Sync Binance</span>';
      }
    }
  }

  async function refreshHarCheckPrices() {
    const positions = getAllHcPositions();
    const syms = Array.from(new Set(positions.map(p => String(p.symbol || '').toUpperCase()).filter(Boolean)));
    if (syms.length === 0) return;

    await Promise.all(syms.map(async sym => {
      try {
        const fapiT = `https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${sym}`;
        const spotT = `https://api.binance.com/api/v3/ticker/24hr?symbol=${sym}`;
        const visionT = `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${sym}`;
        const proxyT = state.proxyUrl ? `${state.proxyUrl}/?action=ticker&symbol=${encodeURIComponent(sym)}` : '';
        const tData = await fetchWithFallback(fapiT, spotT, visionT, proxyT);
        const last = parseFloat(tData.lastPrice);
        if (isFinite(last) && last > 0) {
          state.hcPriceCache[sym] = {
            lastPrice: last,
            markPrice: last,
            highPrice: parseFloat(tData.highPrice || last),
            lowPrice: parseFloat(tData.lowPrice || last),
            priceChangePercent: parseFloat(tData.priceChangePercent || 0),
            ts: Date.now()
          };
        }
      } catch (e) {}
    }));
    if (state.mode === 'harcheck') renderHarCheckList();
  }

  async function ensureHcSymbolTelemetry(symbol) {
    const sym = String(symbol || '').toUpperCase();
    const cached = state.hcChartsCache[sym];
    if (cached && (Date.now() - cached.ts < 15000)) {
      return cached;
    }

    const tickerP = (async () => {
      try {
        const fapiT = `https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${sym}`;
        const spotT = `https://api.binance.com/api/v3/ticker/24hr?symbol=${sym}`;
        const visionT = `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${sym}`;
        const proxyT = state.proxyUrl ? `${state.proxyUrl}/?action=ticker&symbol=${encodeURIComponent(sym)}` : '';
        const [tData, mData] = await Promise.all([
          fetchWithFallback(fapiT, spotT, visionT, proxyT),
          Date.now() >= (state.hostFailUntil.fapi || 0)
            ? fetchJsonWithTimeout(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${sym}`, 3500).catch(() => null)
            : Promise.resolve(null)
        ]);
        const last = parseFloat(tData.lastPrice);
        const mark = mData && mData.markPrice ? parseFloat(mData.markPrice) : last;
        const fr = mData && mData.lastFundingRate !== undefined ? parseFloat(mData.lastFundingRate) : null;
        if (isFinite(last) && last > 0) {
          return {
            ticker: { lastPrice: last, markPrice: mark, highPrice: parseFloat(tData.highPrice || last), lowPrice: parseFloat(tData.lowPrice || last), priceChangePercent: parseFloat(tData.priceChangePercent || 0) },
            futuresMeta: { fundingRate: isFinite(fr) ? fr : null, openInterest: null }
          };
        }
      } catch (e) {}
      const fallback = state.hcPriceCache[sym] || { lastPrice: BASE_PRICES[sym] || 100, markPrice: BASE_PRICES[sym] || 100, highPrice: (BASE_PRICES[sym] || 100) * 1.02, lowPrice: (BASE_PRICES[sym] || 100) * 0.98, priceChangePercent: 0 };
      return { ticker: fallback, futuresMeta: { fundingRate: null, openInterest: null } };
    })();

    const chartsP = Promise.all(
      SCALPER_TFS.map(async tf => {
        const raw = await fetchKlines(sym, tf, FETCH_CANDLES);
        return { tf, computed: Q.computeTimeframeData(raw, VISIBLE_CANDLES) };
      })
    );

    const [tk, chartResults] = await Promise.all([tickerP, chartsP]);
    const chartsData = {};
    chartResults.forEach(({ tf, computed }) => { chartsData[tf] = computed; });
    state.hcPriceCache[sym] = { ...tk.ticker, ts: Date.now() };
    const metrics = Q.collectTelemetryMetrics(sym, tk.ticker, chartsData, tk.futuresMeta);
    const entry = { metrics, ticker: tk.ticker, chartsData, ts: Date.now() };
    state.hcChartsCache[sym] = entry;
    return entry;
  }

  function renderHarCheckList() {
    updateHcBadges();
    const listEl = document.getElementById('hcPositionsList');
    if (!listEl) return;

    const positions = getAllHcPositions();
    const hedgeMap = buildHedgeMap(positions);

    let profitCnt = 0;
    let lossCnt = 0;
    let totalPnl = 0;
    let hasAnyUsdtPnl = false;

    const cardsHtml = positions.map(p => {
      const sym = String(p.symbol || '').toUpperCase();
      const cached = state.hcPriceCache[sym];
      const liveMark = cached ? (cached.markPrice || cached.lastPrice) : (p.markPrice || p.entry);
      const flt = Q.calcFloatingPositionMetrics(p, liveMark);
      if (flt.isProfit) profitCnt++; else lossCnt++;
      if (flt.pnlUsdt !== null && isFinite(flt.pnlUsdt)) {
        totalPnl += flt.pnlUsdt;
        hasAnyUsdtPnl = true;
      }

      const isLong = String(p.dir || 'LONG').toUpperCase() === 'LONG';
      const isHedged = Boolean(hedgeMap[sym]);
      const pnlCol = flt.isProfit ? 'text-hc-green' : 'text-hc-red';
      const srcBadge = p.source === 'binance'
        ? '<span class="px-1.5 py-0.5 rounded bg-hc-cyan/20 border border-hc-cyan/50 text-hc-cyan text-[9px] font-black">BINANCE LIVE</span>'
        : '<span class="px-1.5 py-0.5 rounded bg-hc-elevated border border-hc-border text-slate-300 text-[9px] font-bold">MANUAL</span>';
      const hedgeBadge = isHedged
        ? '<span class="px-1.5 py-0.5 rounded bg-hc-gold/20 border border-hc-gold/60 text-hc-gold text-[9px] font-black">⚖️ HEDGE</span>'
        : '';
      const delBtn = p.source === 'manual'
        ? `<button type="button" onclick="deleteHcManualPosition('${Q.escapeHtml(p.id)}')" class="px-2 py-1.5 rounded-lg bg-hc-elevated hover:bg-hc-red/20 text-slate-400 hover:text-hc-red text-xs font-bold transition">✕</button>`
        : '';

      const baseUnit = Q.escapeHtml(sym.replace(/USDT$/i, ''));
      const pnlText = flt.pnlUsdt !== null
        ? `${flt.pnlUsdt >= 0 ? '+' : ''}$${flt.pnlUsdt.toFixed(2)}`
        : `${flt.rawPct >= 0 ? '+' : ''}${flt.rawPct.toFixed(2)}%`;

      return `
        <div class="bg-hc-card border ${isHedged ? 'border-hc-gold/60' : 'border-hc-border'} rounded-xl p-3.5 space-y-2.5 shadow-md">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-sm font-black text-white">${Q.escapeHtml(sym)}</span>
              <span class="px-2 py-0.5 rounded text-[10px] font-black ${isLong ? 'bg-hc-green text-black' : 'bg-hc-red text-white'}">${Q.escapeHtml(p.dir)} ${flt.lev}x</span>
              ${srcBadge}${hedgeBadge}
            </div>
            <div class="text-right font-num">
              <div class="text-sm font-black ${pnlCol}">${pnlText}</div>
              <div class="text-[10px] ${pnlCol}">${flt.rawPct >= 0 ? '+' : ''}${flt.rawPct.toFixed(2)}% (ROI ${flt.roiPct >= 0 ? '+' : ''}${flt.roiPct.toFixed(1)}%)</div>
            </div>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-num bg-hc-bg rounded-lg p-2.5 border border-hc-border">
            <div><span class="text-[9px] text-hc-sub font-sans block">Entry</span><b class="text-white">${Q.formatPrice(flt.entry)}</b></div>
            <div><span class="text-[9px] text-hc-sub font-sans block">Mark Live</span><b class="text-hc-gold">${Q.formatPrice(liveMark)}</b></div>
            <div><span class="text-[9px] text-hc-sub font-sans block">Size</span><b class="text-slate-200">${flt.sizeCoin > 0 ? flt.sizeCoin + ' ' + baseUnit : '--'}</b></div>
            <div><span class="text-[9px] text-hc-sub font-sans block">Liq / TP / SL</span><b class="text-slate-300">${p.liqPrice ? Q.formatPrice(p.liqPrice) : '--'}</b></div>
          </div>

          ${(p.tp || p.sl || p.note) ? `
            <div class="flex flex-wrap items-center gap-2 text-[10px] text-slate-300">
              ${p.tp ? `<span class="px-2 py-0.5 rounded bg-hc-green/10 text-hc-green font-num font-bold">TP: ${Q.formatPrice(p.tp)}</span>` : ''}
              ${p.sl ? `<span class="px-2 py-0.5 rounded bg-hc-red/10 text-hc-red font-num font-bold">SL: ${Q.formatPrice(p.sl)}</span>` : ''}
              ${p.note ? `<span class="italic text-slate-400 truncate">${Q.escapeHtml(p.note)}</span>` : ''}
            </div>
          ` : ''}

          <div class="flex items-center justify-end gap-1.5">
            <button type="button" onclick="runHarCheckSingle('${Q.escapeHtml(p.id)}')" class="flex-1 sm:flex-none px-4 py-1.5 rounded-lg bg-hc-cyan hover:brightness-110 text-black text-xs font-black transition active:scale-95">
              🔍 Cek Posisi
            </button>
            ${delBtn}
          </div>
        </div>
      `;
    }).join('');

    const elTotal = document.getElementById('hcSumTotal');
    const elProf = document.getElementById('hcSumProfit');
    const elLoss = document.getElementById('hcSumLoss');
    const elPnl = document.getElementById('hcSumPnl');
    if (elTotal) elTotal.textContent = String(positions.length);
    if (elProf) elProf.textContent = String(profitCnt);
    if (elLoss) elLoss.textContent = String(lossCnt);
    if (elPnl) {
      if (hasAnyUsdtPnl) {
        elPnl.textContent = `${totalPnl >= 0 ? '+' : ''}$${totalPnl.toFixed(2)}`;
        elPnl.className = `font-num text-base font-black ${totalPnl >= 0 ? 'text-hc-green' : 'text-hc-red'}`;
      } else {
        elPnl.textContent = '$0.00';
        elPnl.className = 'font-num text-base font-black text-slate-300';
      }
    }

    if (positions.length === 0) {
      listEl.innerHTML = `
        <div class="bg-hc-card border border-dashed border-hc-border rounded-xl p-6 text-center space-y-2">
          <div class="text-sm font-black text-white">Belum ada posisi yang dipantau</div>
          <p class="text-xs text-slate-400">
            Klik <b class="text-hc-cyan">🔄 Sync Binance</b> untuk menarik otomatis semua posisi terbuka (Read-Only), atau buka <b class="text-white">+ Tambah Posisi Manual</b> di bawah.
          </p>
        </div>
      `;
    } else {
      listEl.innerHTML = cardsHtml;
    }
  }

  function renderHcAuditCards(audits, bannerHtml = '', modelLabel = 'Local Quant 4-TF') {
    const card = document.getElementById('hcAuditCard');
    const body = document.getElementById('hcAuditBody');
    const badge = document.getElementById('hcModelBadge');
    if (!card || !body) return;

    if (badge) badge.textContent = modelLabel;
    card.classList.remove('hidden');

    const esc = Q.escapeHtml;
    state.hcLastAudits = Array.isArray(audits) ? audits : [];
    state.hcLastReportText = state.hcLastAudits.map(a => [
      `🛡️ HARCHECK — ${a.symbol} (${a.dir} ${a.lev}x @ ${Q.formatPrice(a.entry)})`,
      `Mark: ${Q.formatPrice(a.markPrice)} | Floating: ${a.flt.rawPct >= 0 ? '+' : ''}${a.flt.rawPct.toFixed(2)}%${a.flt.pnlUsdt !== null ? ` (${a.flt.pnlUsdt >= 0 ? '+' : ''}$${a.flt.pnlUsdt.toFixed(2)})` : ''}`,
      `VONIS: ${a.verdict} (Skor: ${a.healthScore}% | Tren 4-TF: ${a.trendStatus})`,
      `Ringkasan: ${a.ringkasan}`,
      `SL: ${a.rekomendasiSl}`,
      `TP: ${a.rekomendasiTp}`,
      `Aksi:`,
      ...(a.aksiKonkret || []).map((x, i) => `${i + 1}. ${x}`),
      a.hedgeNote ? a.hedgeNote : '',
      `⚠️ ${a.peringatan}`
    ].filter(Boolean).join('\n')).join('\n\n---\n\n');

    body.innerHTML = `
      <div id="hcRefiningSlot">${bannerHtml}</div>
      ${audits.map(a => {
        const toneCls = a.verdictTone === 'green'
          ? 'border-hc-green/70 bg-hc-green/[0.08] text-hc-green'
          : a.verdictTone === 'red'
            ? 'border-hc-red/70 bg-hc-red/[0.08] text-hc-red'
            : 'border-hc-gold/70 bg-hc-gold/[0.08] text-hc-gold';
        const barCls = a.verdictTone === 'green' ? 'bg-hc-green' : a.verdictTone === 'red' ? 'bg-hc-red' : 'bg-hc-gold';
        const isLong = a.dir === 'LONG';
        const pnlCol = a.flt.isProfit ? 'text-hc-green' : 'text-hc-red';
        const pnlTxt = a.flt.pnlUsdt !== null
          ? `${a.flt.pnlUsdt >= 0 ? '+' : ''}$${a.flt.pnlUsdt.toFixed(2)} (${a.flt.rawPct >= 0 ? '+' : ''}${a.flt.rawPct.toFixed(2)}%)`
          : `${a.flt.rawPct >= 0 ? '+' : ''}${a.flt.rawPct.toFixed(2)}%`;

        return `
          <div class="bg-hc-bg border border-hc-border rounded-xl p-3.5 sm:p-4 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-hc-border">
              <div class="flex items-center gap-2">
                <span class="text-sm font-black text-white">${esc(a.symbol)}</span>
                <span class="px-2 py-0.5 rounded text-[10px] font-black ${isLong ? 'bg-hc-green text-black' : 'bg-hc-red text-white'}">${esc(a.dir)} ${a.lev}x</span>
                <span class="text-[10px] px-1.5 py-0.5 rounded bg-hc-elevated text-slate-300 font-bold">${a.source === 'ai' ? 'AI' : 'QUANT'}</span>
              </div>
              <span class="font-num text-xs font-black ${pnlCol}">${pnlTxt}</span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div class="sm:col-span-2 border rounded-xl p-3 ${toneCls}">
                <span class="text-[10px] font-black uppercase tracking-wider opacity-80 block">VONIS TINDAKAN</span>
                <div class="text-sm sm:text-base font-black mt-0.5">${esc(a.verdict)}</div>
                <div class="text-[11px] font-bold mt-0.5 text-slate-200">Tren 4-TF: ${esc(a.trendStatus)} • Mark: ${Q.formatPrice(a.markPrice)}</div>
              </div>
              <div class="bg-hc-card border border-hc-border rounded-xl p-3">
                <span class="text-[10px] font-bold uppercase text-hc-sub block">SKOR KEAMANAN</span>
                <div class="font-num text-xl font-black mt-0.5 text-white">${a.healthScore}%</div>
                <div class="w-full h-1.5 rounded-full bg-hc-elevated mt-1.5 overflow-hidden">
                  <div class="h-full ${barCls}" style="width:${a.healthScore}%"></div>
                </div>
              </div>
            </div>

            <p class="text-xs text-slate-100 leading-relaxed">${esc(a.ringkasan)}</p>
            ${a.hedgeNote ? `<div class="p-2.5 rounded-lg bg-hc-gold/10 border border-hc-gold/50 text-[11px] font-bold text-amber-200">${esc(a.hedgeNote)}</div>` : ''}

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div class="p-2.5 rounded-lg bg-hc-red/10 border border-hc-red/40">
                <span class="text-[10px] font-black text-hc-red uppercase block">REKOMENDASI SL</span>
                <span class="font-num font-bold text-white">${esc(a.rekomendasiSl)}</span>
              </div>
              <div class="p-2.5 rounded-lg bg-hc-green/10 border border-hc-green/40">
                <span class="text-[10px] font-black text-hc-green uppercase block">REKOMENDASI TP</span>
                <span class="font-num font-bold text-white">${esc(a.rekomendasiTp)}</span>
              </div>
            </div>

            <div class="text-xs space-y-1.5">
              <div class="text-[10px] font-black uppercase text-hc-gold">Langkah Aksi Konkret</div>
              <ol class="space-y-1 text-slate-100 list-decimal list-inside">
                ${(a.aksiKonkret || []).map(x => `<li>${esc(x)}</li>`).join('')}
              </ol>
            </div>

            <details class="text-[11px] text-slate-300">
              <summary class="cursor-pointer font-bold text-hc-cyan hover:underline select-none">Lihat rincian 4-TF</summary>
              <ul class="mt-1.5 space-y-1 pl-3 border-l-2 border-hc-cyan/50">
                ${(a.analisa4Tf || []).map(x => `<li>${esc(x)}</li>`).join('')}
              </ul>
            </details>

            <div class="text-[11px] text-amber-200/90 font-semibold">⚠️ ${esc(a.peringatan)}</div>
          </div>
        `;
      }).join('')}
    `;
  }

  function closeHarCheckAudit() {
    cancelActiveGeminiRequest();
    document.getElementById('hcAuditCard')?.classList.add('hidden');
  }

  function copyHarCheckReport() {
    const txt = state.hcLastReportText;
    if (!txt) {
      showToast('Belum ada laporan HarCheck untuk disalin.', 'warn');
      return;
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(txt)
        .then(() => showToast('Laporan HarCheck berhasil disalin!', 'success'))
        .catch(() => fallbackCopyText(txt));
    } else {
      fallbackCopyText(txt);
    }
  }

  async function callGeminiHarCheckBatch(items) {
    const summaryBlocks = items.map((it, idx) => {
      const p = it.pos;
      const a = it.localAudit;
      const snap = Q.buildTechnicalSnapshotSummary(it.metrics);
      return `[POS_${idx + 1}] ${p.symbol} ${p.dir} ${a.lev}x Entry:${Q.formatPrice(a.entry)} Mark:${Q.formatPrice(a.markPrice)} Float:${a.flt.rawPct.toFixed(2)}%${a.flt.pnlUsdt !== null ? ` ($${a.flt.pnlUsdt.toFixed(2)})` : ''} Hedge:${it.hasOppositeHedge ? 'YES' : 'NO'}\n${snap}`;
    }).join('\n\n');

    const prompt = `Kamu analis risiko Binance Futures "HarCheck v3.1" untuk posisi floating & hedge user.
Aturan WAJIB:
- Jika posisi PROFIT dan tren mulai melemah/divergensi: sarankan kunci profit parsial & TURUNKAN TP (LONG) / NAIKKAN TP (SHORT) dengan angka eksak.
- Jika posisi PROFIT dan tren masih kuat: sarankan HOLD / TRAILING SL dengan angka eksak.
- Jika posisi MINUS + Hedge=YES dan tren masih kuat melawan: sarankan TAHAN HEDGE / jangan buka tameng terlalu cepat sampai area support/resistance eksak.
- Setiap langkah di aksiKonkret WAJIB pakai angka harga eksak!

DATA:
${summaryBlocks}

Output HANYA JSON valid:
{"audits":[{"index":1,"verdict":"string singkat","healthScore":60,"trendStatus":"BULLISH/BEARISH/SIDEWAYS","ringkasan":"1-2 kalimat tegas","analisa4Tf":["poin 1","poin 2"],"rekomendasiSl":"angka + alasan","rekomendasiTp":"angka + alasan","aksiKonkret":["langkah 1","langkah 2","langkah 3"],"hedgeNote":"catatan hedge jika relevan","peringatan":"1 kalimat risiko"}]}`;

    return await runGeminiWithSmartFailover(
      (modelId, attemptTimeoutMs) => executeSingleGeminiRequest(modelId, 'v1beta', prompt, true, attemptTimeoutMs),
      {
        isCancelledFn: () => state.analysisCancelled,
        contextLabel: 'HarCheck',
        onTryModel: (modelId) => {
          const lbl = document.getElementById('hcActiveModelLabel');
          if (lbl) lbl.textContent = modelId;
        }
      }
    );
  }

  async function runHarCheckPositions(targetPositions) {
    if (!Array.isArray(targetPositions) || targetPositions.length === 0) {
      showToast('Belum ada posisi untuk dicek. Sync Binance atau tambah posisi manual dulu!', 'warn');
      return;
    }

    const allPos = getAllHcPositions();
    const hedgeMap = buildHedgeMap(allPos.length ? allPos : targetPositions);

    cancelActiveGeminiRequest();
    state.analysisCancelled = false;
    state.isHcAnalyzing = true;

    const btnAll = document.getElementById('btnGaskanCekSemua');
    if (btnAll) {
      btnAll.disabled = true;
      btnAll.innerHTML = '<span class="animate-spin">⏳</span><span>MEMERIKSA...</span>';
    }

    let elapsedInterval = null;
    try {
      const uniqueSyms = Array.from(new Set(targetPositions.map(p => String(p.symbol || '').toUpperCase())));
      const telEntries = await Promise.all(uniqueSyms.map(sym => ensureHcSymbolTelemetry(sym)));
      const telBySym = {};
      uniqueSyms.forEach((sym, i) => { telBySym[sym] = telEntries[i]; });

      // STAGE 1: INSTANT LOCAL QUANT AUDITS
      const items = targetPositions.map(pos => {
        const sym = String(pos.symbol || '').toUpperCase();
        const metrics = telBySym[sym].metrics;
        const hasOppositeHedge = Boolean(hedgeMap[sym]);
        const localAudit = Q.generateLocalPositionAudit(pos, metrics, { hasOppositeHedge });
        return { pos, metrics, hasOppositeHedge, localAudit };
      });

      const hasApiKey = state.apiKey && state.apiKey.trim().length > 10;
      const stage1Banner = hasApiKey
        ? `<div id="aiRefiningBanner" class="p-2.5 rounded-xl bg-hc-cyan/15 border border-hc-cyan/60 text-xs text-cyan-100 flex flex-wrap items-center justify-between gap-2">
            <span class="flex items-center gap-2 font-bold">
              <span class="w-2 h-2 rounded-full bg-hc-cyan live-dot"></span>
              <span>Hasil instan ${items.length} posisi • Menyempurnakan dengan Gemini (<span id="hcActiveModelLabel" class="font-num">${Q.escapeHtml(state.geminiModel)}</span>)... <span id="hcElapsedSec" class="font-num text-hc-gold">0</span>d</span>
            </span>
            <button type="button" onclick="cancelActiveGeminiRequest()" class="px-2.5 py-1 rounded-lg bg-hc-elevated border border-hc-border text-[11px] font-bold text-white">Batal AI</button>
          </div>`
        : `<div class="p-2.5 rounded-xl bg-hc-gold/15 border border-hc-gold/60 text-[11px] text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>⚡ Hasil instan <b>Quant Engine 4-TF</b> untuk ${items.length} posisi (isi API Key Gemini untuk analisa AI).</span>
            <button type="button" onclick="openSettingsModal()" class="px-2.5 py-1 rounded-lg bg-hc-gold text-black font-black text-[11px]">Isi API Key</button>
          </div>`;

      renderHcAuditCards(
        items.map(it => it.localAudit),
        stage1Banner,
        hasApiKey ? 'Local Quant (AI Refining...)' : 'Local Quant 4-TF'
      );
      document.getElementById('hcAuditCard')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

      // STAGE 2: FAST GEMINI AI REFINEMENT
      if (hasApiKey) {
        const startTime = Date.now();
        elapsedInterval = setInterval(() => {
          const el = document.getElementById('hcElapsedSec');
          if (el) el.textContent = String(Math.floor((Date.now() - startTime) / 1000));
        }, 1000);

        try {
          const apiOut = await callGeminiHarCheckBatch(items);
          if (!state.analysisCancelled) {
            const rawList = Array.isArray(apiOut.result?.audits) ? apiOut.result.audits : [];
            const upgraded = items.map((it, idx) => {
              const matched = rawList.find(r => Number(r.index) === idx + 1) || rawList[idx] || null;
              return matched ? Q.validatePositionAudit(matched, it.localAudit) : it.localAudit;
            });
            renderHcAuditCards(
              upgraded,
              `<div class="p-2.5 rounded-xl bg-hc-green/15 border border-hc-green/60 text-[11px] text-emerald-200 font-bold">✓ Disempurnakan oleh ${Q.escapeHtml(apiOut.modelUsed)} dalam ${Math.max(1, Math.round((Date.now() - startTime) / 1000))} detik.</div>`,
              `${apiOut.modelUsed} + Quant`
            );
            showToast(`HarCheck AI (${items.length} posisi) selesai!`, 'success');
          }
        } catch (aiErr) {
          if (!aiErr.cancelled && !state.analysisCancelled) {
            const b = document.getElementById('aiRefiningBanner');
            if (b) {
              b.className = 'p-2.5 rounded-xl bg-hc-red/15 border border-hc-red/70 text-[11px] text-red-200';
              b.textContent = `⚠️ AI Fallback: ${aiErr.message} — Hasil Kuantitatif Lokal 4-TF tetap valid.`;
            }
            const mb = document.getElementById('hcModelBadge');
            if (mb) mb.textContent = 'Local Quant 4-TF (AI Offline)';
          }
        }
      }
    } finally {
      if (elapsedInterval) clearInterval(elapsedInterval);
      state.isHcAnalyzing = false;
      state.activeAbortController = null;
      if (btnAll) {
        btnAll.disabled = false;
        btnAll.innerHTML = '<span>⚡</span><span>GASKAN CEK SEMUA</span>';
      }
    }
  }

  function runHarCheckSingle(posId) {
    const pos = getAllHcPositions().find(p => p.id === posId);
    if (!pos) {
      showToast('Posisi tidak ditemukan.', 'warn');
      return;
    }
    runHarCheckPositions([pos]);
  }

  function runHarCheckAll() {
    runHarCheckPositions(getAllHcPositions());
  }

  function checkHcManualDraft() {
    const d = readHcDraftForm();
    if (!isFinite(d.entry) || d.entry <= 0) {
      showToast('Isi Harga Entry terlebih dahulu!', 'warn');
      document.getElementById('hcEntry')?.focus();
      return;
    }
    runHarCheckPositions([{
      ...d,
      id: 'draft_' + Date.now(),
      markPrice: (state.hcPriceCache[d.symbol] && state.hcPriceCache[d.symbol].markPrice) || d.entry,
      liqPrice: null,
      source: 'manual'
    }]);
  }

  // =========================================================================
  // 10B. DISKUSI AI (CONTEXT-AWARE Q&A CHAT)
  // =========================================================================
  const DISKUSI_CHIPS_FUTURES = [
    'Kenapa entry di harga itu, bukan harga sekarang?',
    'Aman masuk Market sekarang atau wajib tunggu Limit?',
    'Apa risiko terbesar & kapan sinyal ini dianggap batal?',
    'Posisi floating / hedge-ku sekarang sebaiknya diapakan?'
  ];

  const DISKUSI_CHIPS_HARCHECK = [
    'Posisi floating profit-ku tahan dulu atau amankan TP sekarang?',
    'Posisi floating minus / hedge-ku kapan waktu tepat buka tameng?',
    'Kenapa vonis HarCheck tadi seperti itu? Jelaskan dari 4-TF.',
    'Kalau harga lanjut lawan arah, level krusialnya di mana?'
  ];

  let activeDiskusiChips = DISKUSI_CHIPS_FUTURES;

  function saveDiskusiMessages() {
    state.diskusiMessages = state.diskusiMessages.slice(-MAX_DISKUSI_MESSAGES);
    safeSetStorage('harcrypt_diskusi_messages', JSON.stringify(state.diskusiMessages));
  }

  function formatDiskusiMessageHtml(rawText) {
    const escaped = Q.escapeHtml(String(rawText || ''));
    const formatInline = (line) => line
      .replace(/`([^`\n]+)`/g, '<code class="px-1 py-0.5 rounded bg-hc-card border border-hc-border font-num text-[11px] text-hc-gold">$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong class="text-white font-extrabold">$1</strong>');

    const lines = escaped.split(/\r?\n/);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed) {
        out.push('<div class="h-1.5"></div>');
        continue;
      }
      const bulletMatch = trimmed.match(/^(?:[-*•])\s+(.*)$/);
      if (bulletMatch) {
        out.push(
          `<div class="flex gap-1.5 items-start leading-relaxed"><span class="text-hc-purple font-black shrink-0">•</span><span class="flex-1">${formatInline(bulletMatch[1])}</span></div>`
        );
        continue;
      }
      const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
      if (numMatch) {
        out.push(
          `<div class="flex gap-1.5 items-start leading-relaxed"><span class="font-num text-hc-gold font-bold shrink-0">${numMatch[1]}</span><span class="flex-1">${formatInline(numMatch[2])}</span></div>`
        );
        continue;
      }
      out.push(`<div class="leading-relaxed">${formatInline(trimmed)}</div>`);
    }
    return out.join('');
  }

  function hasValidGeminiApiKey() {
    return Boolean(state.apiKey && state.apiKey.trim().length > 10);
  }

  function getDiskusiLatestSignal() {
    if (state.activeSignal && state.activeSignal.levels) {
      return { sourceType: 'active', data: state.activeSignal };
    }
    if (Array.isArray(state.signalHistory) && state.signalHistory.length > 0) {
      return { sourceType: 'history', data: state.signalHistory[0] };
    }
    return null;
  }

  function renderDiskusiContextBar() {
    const badge = document.getElementById('diskusiModelBadge');
    const warn = document.getElementById('diskusiApiWarn');
    const bar = document.getElementById('diskusiContextBar');

    const hasKey = hasValidGeminiApiKey();
    if (badge) {
      if (hasKey) {
        badge.textContent = `🤖 ${state.geminiModel}`;
        badge.className = 'text-[10px] sm:text-[11px] font-num font-bold text-slate-200 bg-hc-elevated hover:bg-hc-border px-2.5 py-1.5 rounded-lg border border-hc-border transition truncate max-w-[175px]';
      } else {
        badge.textContent = '⚠️ API Key Kosong';
        badge.className = 'text-[10px] sm:text-[11px] font-bold text-amber-200 bg-hc-gold/20 hover:bg-hc-gold/30 px-2.5 py-1.5 rounded-lg border border-hc-gold/60 transition truncate max-w-[175px]';
      }
    }
    if (warn) {
      warn.classList.toggle('hidden', hasKey);
    }

    if (!bar) return;
    const esc = Q.escapeHtml;
    const pills = [];

    const livePrice = state.ticker.lastPrice || state.ticker.markPrice || 0;
    const priceTxt = livePrice > 0 ? `$${Q.formatPrice(livePrice)}` : 'Memuat...';
    const has4Tf = state.chartsSymbol === state.futuresSymbol && SCALPER_TFS.every(tf => state.chartsData[tf]?.candles?.length);
    pills.push(
      `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-hc-bg border border-hc-border text-slate-200 font-num font-bold">📈 ${esc(state.futuresSymbol)} ${esc(priceTxt)}${has4Tf ? ' <span class="text-hc-green">• 4-TF</span>' : ''}</span>`
    );

    const latestSig = getDiskusiLatestSignal();
    if (latestSig) {
      const s = latestSig.data;
      const entryNum = latestSig.sourceType === 'active' ? s.levels.entry : s.entry;
      const isLong = String(s.direction || '').toUpperCase() === 'LONG';
      const tone = isLong ? 'text-hc-green border-hc-green/40 bg-hc-green/10' : 'text-hc-red border-hc-red/40 bg-hc-red/10';
      const ageLabel = latestSig.sourceType === 'history' && s.timestamp
        ? ` • ${formatWibTime(s.timestamp, false)}`
        : '';
      pills.push(
        `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-num font-bold ${tone}">⚡ MC: ${esc(s.pair)} ${esc(s.direction)} @ ${Q.formatPrice(entryNum)}${esc(ageLabel)}</span>`
      );
    } else {
      pills.push(
        `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-hc-bg border border-hc-border text-slate-400 font-bold">⚡ MC: Belum ada</span>`
      );
    }

    const hcPos = getAllHcPositions();
    const hedgeMap = buildHedgeMap(hcPos);
    const hasAnyHedge = Object.values(hedgeMap).some(Boolean);
    const auditReady = Boolean(state.hcLastReportText);
    if (hcPos.length > 0 || auditReady) {
      pills.push(
        `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-hc-cyan/10 border border-hc-cyan/40 text-hc-cyan font-bold">🛡️ HarCheck: ${hcPos.length} Posisi${hasAnyHedge ? ' • Hedge' : ''}${auditReady ? ' • Audit Siap' : ''}</span>`
      );
    } else {
      pills.push(
        `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-hc-bg border border-hc-border text-slate-400 font-bold">🛡️ HarCheck: 0 Posisi</span>`
      );
    }

    if (state.diskusiFocus === 'futures') {
      pills.push(`<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-hc-purple/20 border border-hc-purple/60 text-purple-200 font-black">🎯 Fokus: Master Call</span>`);
    } else if (state.diskusiFocus === 'harcheck') {
      pills.push(`<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-hc-purple/20 border border-hc-purple/60 text-purple-200 font-black">🎯 Fokus: HarCheck</span>`);
    }

    bar.innerHTML = pills.join('');
  }

  function renderDiskusiQuickChips() {
    const wrap = document.getElementById('diskusiQuickChips');
    if (!wrap) return;
    activeDiskusiChips = state.diskusiFocus === 'harcheck'
      ? DISKUSI_CHIPS_HARCHECK
      : DISKUSI_CHIPS_FUTURES;
    wrap.innerHTML = activeDiskusiChips.map((q, idx) =>
      `<button type="button" onclick="askQuickDiskusi(${idx})" class="shrink-0 px-3 py-1.5 rounded-full bg-hc-card hover:bg-hc-purple/20 border border-hc-border hover:border-hc-purple/60 text-[11px] font-bold text-slate-200 hover:text-white transition active:scale-95 whitespace-nowrap">${Q.escapeHtml(q)}</button>`
    ).join('');
  }

  function renderDiskusiComposerState() {
    const sendBtn = document.getElementById('btnSendDiskusi');
    const cancelBtn = document.getElementById('btnCancelDiskusi');
    if (sendBtn) {
      sendBtn.disabled = state.isDiskusiSending;
      sendBtn.classList.toggle('hidden', state.isDiskusiSending);
    }
    if (cancelBtn) {
      cancelBtn.classList.toggle('hidden', !state.isDiskusiSending);
    }
  }

  function renderDiskusiMessages(scrollToBottom = false) {
    const box = document.getElementById('diskusiMessages');
    if (!box) return;
    renderDiskusiComposerState();

    const esc = Q.escapeHtml;
    const htmlParts = [];

    if (state.diskusiMessages.length === 0 && !state.isDiskusiSending) {
      htmlParts.push(`
        <div class="py-6 px-3 text-center space-y-2.5">
          <div class="text-2xl">💬</div>
          <div class="text-sm font-black text-white">Siap Diskusi Sinyal &amp; Posisi Kamu!</div>
          <p class="text-xs text-slate-300 max-w-md mx-auto leading-relaxed">
            Setiap pertanyaan otomatis membawa konteks live: <b class="text-hc-gold">Master Call terbaru</b>, <b class="text-hc-cyan">posisi &amp; audit HarCheck</b>, serta <b class="text-white">harga &amp; indikator 4-TF</b>.
          </p>
          <div class="text-[11px] text-slate-400 italic max-w-md mx-auto">
            Contoh: &ldquo;Tadi mastercall ETH entry di harga segitu padahal harga sekarang beda, itu bener nggak sih?&rdquo;
          </div>
        </div>
      `);
    } else {
      state.diskusiMessages.forEach(m => {
        const tsTxt = m.ts ? formatWibTime(m.ts, false) : '';
        if (m.role === 'user') {
          htmlParts.push(`
            <div class="flex justify-end">
              <div class="max-w-[88%] sm:max-w-[78%] px-3.5 py-2.5 rounded-2xl rounded-br-sm bg-hc-purple/25 border border-hc-purple/60 text-xs sm:text-[13px] text-white space-y-1">
                <div class="leading-relaxed whitespace-pre-wrap break-words">${esc(m.text)}</div>
                ${tsTxt ? `<div class="text-[9px] text-purple-200/75 text-right font-num">${esc(tsTxt)}</div>` : ''}
              </div>
            </div>
          `);
        } else {
          const isErr = Boolean(m.isError);
          const bubbleCls = isErr
            ? 'bg-hc-red/15 border border-hc-red/60 text-red-100'
            : 'bg-hc-bg border border-hc-border text-slate-100';
          htmlParts.push(`
            <div class="flex justify-start">
              <div class="max-w-[92%] sm:max-w-[82%] px-3.5 py-2.5 rounded-2xl rounded-bl-sm ${bubbleCls} text-xs sm:text-[13px] space-y-1.5">
                <div class="flex items-center justify-between gap-2 text-[10px] pb-1 border-b border-hc-border/60">
                  <span class="font-black ${isErr ? 'text-hc-red' : 'text-hc-purple'}">${isErr ? '⚠️ Gagal Memproses' : '🤖 Asisten HarCript'}</span>
                  <span class="font-num text-slate-400 truncate">${esc(m.model || '')}${tsTxt ? ` • ${esc(tsTxt)}` : ''}</span>
                </div>
                <div class="space-y-1 break-words">${isErr ? esc(m.text) : formatDiskusiMessageHtml(m.text)}</div>
              </div>
            </div>
          `);
        }
      });
    }

    if (state.isDiskusiSending) {
      htmlParts.push(`
        <div class="flex justify-start">
          <div class="px-3.5 py-2.5 rounded-2xl rounded-bl-sm bg-hc-bg border border-hc-purple/50 text-xs text-purple-100 flex items-center gap-2">
            <span class="w-2 h-2 rounded-full bg-hc-purple live-dot shrink-0"></span>
            <span>Gemini (<b class="font-num">${esc(state.geminiModel)}</b>) sedang menganalisa konteks live...</span>
          </div>
        </div>
      `);
    }

    box.innerHTML = htmlParts.join('');
    if (scrollToBottom) {
      box.scrollTop = box.scrollHeight;
    }
  }

  function buildDiskusiSystemContext() {
    const lines = [
      `Kamu adalah Asisten Trading Binance Futures pribadi di dalam aplikasi HarCript v3.2.`,
      `Waktu sekarang: ${formatWibDateTime(Date.now())}`,
      `Fokus diskusi saat ini: ${state.diskusiFocus === 'harcheck' ? 'Audit Posisi & Hedge (HarCheck)' : state.diskusiFocus === 'futures' ? 'Master Call Futures' : 'Otomatis (Master Call + HarCheck)'}.`,
      ``,
      `ATURAN JAWABAN:`,
      `- Jawab dalam Bahasa Indonesia yang santai, tegas, jelas, dan langsung ke inti.`,
      `- WAJIB gunakan angka eksak dari konteks live di bawah ini. Jangan mengarang harga atau indikator di luar data.`,
      `- Jika user bertanya kenapa harga Entry berbeda dari harga pasar sekarang, jelaskan konsep limit/pullback dekat EMA7/25 atau area struktur + buffer ATR vs risiko kejar harga (FOMO).`,
      `- Untuk posisi floating profit/minus atau Hedge, jelaskan level krusial, momentum 4-TF, skenario invalidasi, dan cara kelola TP/SL/tameng secara realistis dan disiplin.`,
      `- Jangan mendorong FOMO, over-leverage, atau trading tanpa rencana risiko.`,
      `- Gunakan poin ringkas (maksimal ~4-8 baris kecuali user minta detail panjang).`,
      ``,
      `=== DATA PASAR FUTURES AKTIF ===`,
      `Pair Aktif: ${state.futuresSymbol}`
    ];

    const lastP = state.ticker.lastPrice || 0;
    const markP = state.ticker.markPrice || lastP;
    if (lastP > 0) {
      lines.push(`Last Price: ${Q.formatPrice(lastP)} | Mark Price: ${Q.formatPrice(markP)} | 24h: ${(state.ticker.priceChangePercent || 0).toFixed(2)}% | High: ${Q.formatPrice(state.ticker.highPrice || 0)} | Low: ${Q.formatPrice(state.ticker.lowPrice || 0)}`);
    } else {
      lines.push(`Harga live ticker belum selesai dimuat.`);
    }
    if (state.futuresMeta.fundingRate !== null) {
      lines.push(`Funding Rate: ${(state.futuresMeta.fundingRate * 100).toFixed(4)}% | Open Interest: ${state.futuresMeta.openInterest !== null ? Q.formatCompactNumber(state.futuresMeta.openInterest) : 'N/A'}`);
    }

    if (state.chartsSymbol === state.futuresSymbol && SCALPER_TFS.every(tf => state.chartsData[tf]?.candles?.length)) {
      try {
        const metrics = Q.collectTelemetryMetrics(state.futuresSymbol, state.ticker, state.chartsData, state.futuresMeta);
        const snap = Q.buildTechnicalSnapshotSummary(metrics);
        lines.push(``, `=== RINGKASAN TEKNIKAL 4-TF (${state.futuresSymbol}) ===`, snap);
      } catch (e) {}
    }

    lines.push(``, `=== MASTER CALL TERBARU ===`);
    if (state.activeSignal && state.activeSignal.levels && state.lastGeneratedSignalText) {
      lines.push(state.lastGeneratedSignalText);
      const refPrice = (state.activeSignal.pair === state.futuresSymbol && lastP > 0)
        ? lastP
        : ((state.hcPriceCache[state.activeSignal.pair] && state.hcPriceCache[state.activeSignal.pair].lastPrice) || 0);
      if (refPrice > 0) {
        const lv = state.activeSignal.levels;
        const gapPct = (lvl) => `${(((lvl - refPrice) / refPrice) * 100).toFixed(2)}%`;
        lines.push(`Perbandingan Harga Sekarang (${Q.formatPrice(refPrice)}) vs Level MC: Entry ${gapPct(lv.entry)} | SL ${gapPct(lv.sl)} | TP1 ${gapPct(lv.tp1)} | TPF ${gapPct(lv.tpFinal)}`);
      }
    } else if (Array.isArray(state.signalHistory) && state.signalHistory.length > 0) {
      lines.push(`(Belum ada Master Call aktif di layar saat ini; berikut 3 riwayat terakhir)`);
      state.signalHistory.slice(0, 3).forEach((h, i) => {
        lines.push(`${i + 1}. ${h.pair} ${h.direction} (${h.confidence}%) [${h.status}] @ ${formatWibDateTime(h.timestamp)} | Entry ${Q.formatPrice(h.entry)} | SL ${Q.formatPrice(h.sl)} | TP1 ${Q.formatPrice(h.tp1)} | TPF ${Q.formatPrice(h.tpFinal)} | R:R 1:${Number(h.rrFinal || 0).toFixed(2)}`);
      });
    } else {
      lines.push(`Belum ada hasil Master Call yang tersimpan.`);
    }

    lines.push(``, `=== POSISI HARCHECK (FLOATING / HEDGE) ===`);
    const hcPos = getAllHcPositions();
    if (hcPos.length > 0) {
      const hedgeMap = buildHedgeMap(hcPos);
      hcPos.forEach((p, idx) => {
        const cached = state.hcPriceCache[p.symbol];
        const liveMark = (cached && (cached.markPrice || cached.lastPrice)) || p.markPrice || p.entry;
        const flt = Q.calcFloatingPositionMetrics(p, liveMark);
        const pnlStr = flt.pnlUsdt !== null ? ` (${flt.pnlUsdt >= 0 ? '+' : ''}$${flt.pnlUsdt.toFixed(2)})` : '';
        lines.push(
          `${idx + 1}. [${p.source === 'binance' ? 'BINANCE' : 'MANUAL'}] ${p.symbol} ${p.dir} ${p.lev}x | Entry ${Q.formatPrice(p.entry)} | Mark ${Q.formatPrice(liveMark)} | Size ${p.size || 0} | Float ${flt.rawPct >= 0 ? '+' : ''}${flt.rawPct.toFixed(2)}%${pnlStr} | Hedge: ${hedgeMap[p.symbol] ? 'YA' : 'TIDAK'}${p.tp ? ` | TP ${Q.formatPrice(p.tp)}` : ''}${p.sl ? ` | SL ${Q.formatPrice(p.sl)}` : ''}${p.note ? ` | Catatan: ${p.note}` : ''}`
        );
      });
    } else {
      lines.push(`Tidak ada posisi terbuka/tersimpan di HarCheck.`);
    }

    if (state.hcLastReportText) {
      lines.push(``, `=== LAPORAN AUDIT HARCHECK TERAKHIR ===`, state.hcLastReportText.slice(0, 3500));
    }

    return lines.join('\n');
  }

  function buildGeminiChatContents(historyMessages) {
    const valid = historyMessages
      .filter(m => m && (m.role === 'user' || m.role === 'model') && !m.isError && String(m.text || '').trim())
      .slice(-12);

    const normalized = [];
    valid.forEach(m => {
      const role = m.role === 'model' ? 'model' : 'user';
      const txt = String(m.text || '').trim();
      if (normalized.length > 0 && normalized[normalized.length - 1].role === role) {
        normalized[normalized.length - 1].parts[0].text += `\n\n${txt}`;
      } else {
        normalized.push({ role, parts: [{ text: txt }] });
      }
    });

    while (normalized.length > 0 && normalized[0].role !== 'user') {
      normalized.shift();
    }
    return normalized;
  }

  async function executeGeminiChatRequest(historyMessages, systemInstruction, modelId, useThinking = true, timeoutMs = GEMINI_ATTEMPT_TIMEOUT_MS) {
    if (state.diskusiCancelled) {
      const err = new Error('Permintaan dibatalkan.');
      err.cancelled = true;
      throw err;
    }

    const contents = buildGeminiChatContents(historyMessages);
    if (contents.length === 0) {
      throw new Error('Pertanyaan kosong.');
    }

    const controller = new AbortController();
    state.diskusiAbortController = controller;
    let timedOut = false;
    const effectiveTimeoutMs = Math.max(4000, Number(timeoutMs) || GEMINI_ATTEMPT_TIMEOUT_MS);

    const timeoutId = setTimeout(() => {
      timedOut = true;
      try { controller.abort(); } catch (e) {}
    }, effectiveTimeoutMs);

    const genConfig = {
      maxOutputTokens: 1536
    };
    if (useThinking && supportsTemperatureParam(modelId)) {
      genConfig.temperature = 0.35;
    }
    const tc = useThinking ? getThinkingConfigForModel(modelId) : null;
    if (tc) genConfig.thinkingConfig = tc;

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(state.apiKey)}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          generationConfig: genConfig
        })
      });
      clearTimeout(timeoutId);
      state.diskusiAbortController = null;

      if (!response.ok) {
        let errMsg = `HTTP ${response.status}`;
        try {
          const errJson = await response.json();
          if (errJson?.error?.message) errMsg = `${response.status}: ${errJson.error.message}`;
        } catch (e) {}

        if (
          response.status === 400 &&
          useThinking &&
          (errMsg.includes('thinking') || errMsg.includes('Unknown name') || errMsg.includes('temperature') || errMsg.includes('not supported'))
        ) {
          return await executeGeminiChatRequest(historyMessages, systemInstruction, modelId, false, effectiveTimeoutMs);
        }
        const err = new Error(errMsg);
        err.status = response.status;
        throw err;
      }

      const json = await response.json();
      const parts = json?.candidates?.[0]?.content?.parts || [];
      const replyText = parts.map(p => p.text || '').join('\n').trim();
      if (!replyText) throw new Error('Respons Gemini kosong.');
      return { text: replyText, modelUsed: modelId };
    } catch (err) {
      clearTimeout(timeoutId);
      state.diskusiAbortController = null;
      if (state.diskusiCancelled) {
        const cancelErr = new Error('Permintaan dibatalkan.');
        cancelErr.cancelled = true;
        throw cancelErr;
      }
      if (timedOut) {
        const tErr = new Error(`Timeout ${Math.round(effectiveTimeoutMs / 1000)} detik — coba kirim ulang pertanyaan singkat.`);
        tErr.status = 408;
        throw tErr;
      }
      throw err;
    }
  }

  async function callGeminiDiskusiAPI(historyMessages, systemInstruction) {
    return await runGeminiWithSmartFailover(
      (modelId, attemptTimeoutMs) => executeGeminiChatRequest(historyMessages, systemInstruction, modelId, true, attemptTimeoutMs),
      { isCancelledFn: () => state.diskusiCancelled, contextLabel: 'Diskusi' }
    );
  }

  async function sendDiskusiMessage(prefillText) {
    if (state.isDiskusiSending) return;
    const inp = document.getElementById('diskusiInput');
    const text = String(prefillText !== undefined ? prefillText : (inp ? inp.value : '')).trim();
    if (!text) {
      showToast('Ketik pertanyaan dulu ya!', 'warn');
      inp?.focus();
      return;
    }

    if (!hasValidGeminiApiKey()) {
      showToast('Isi Gemini API Key dulu di Pengaturan API untuk memakai fitur Diskusi.', 'warn', 4000);
      renderDiskusiContextBar();
      openSettingsModal();
      return;
    }

    state.diskusiMessages.push({
      role: 'user',
      text,
      ts: Date.now()
    });
    if (inp && prefillText === undefined) inp.value = '';
    saveDiskusiMessages();

    state.diskusiCancelled = false;
    state.isDiskusiSending = true;
    renderDiskusiMessages(true);

    try {
      const systemCtx = buildDiskusiSystemContext();
      const out = await callGeminiDiskusiAPI(state.diskusiMessages, systemCtx);
      if (!state.diskusiCancelled) {
        state.diskusiMessages.push({
          role: 'model',
          text: out.text,
          model: out.modelUsed,
          ts: Date.now()
        });
        saveDiskusiMessages();
      }
    } catch (err) {
      if (!err.cancelled && !state.diskusiCancelled) {
        state.diskusiMessages.push({
          role: 'model',
          text: `Maaf, gagal menghubungi Gemini: ${err.message}`,
          model: state.geminiModel,
          isError: true,
          ts: Date.now()
        });
        saveDiskusiMessages();
        showToast(`Diskusi gagal: ${err.message}`, 'error');
      }
    } finally {
      state.isDiskusiSending = false;
      state.diskusiAbortController = null;
      renderDiskusiMessages(true);
    }
  }

  function askQuickDiskusi(idx) {
    const q = activeDiskusiChips[idx];
    if (!q) return;
    sendDiskusiMessage(q);
  }

  function handleDiskusiInputKeydown(event) {
    if (event.key === 'Enter' && !event.shiftKey && window.innerWidth >= 768) {
      event.preventDefault();
      sendDiskusiMessage();
    }
  }

  function cancelDiskusiRequest() {
    state.diskusiCancelled = true;
    if (state.diskusiAbortController) {
      try { state.diskusiAbortController.abort(); } catch (e) {}
      state.diskusiAbortController = null;
    }
    state.isDiskusiSending = false;
    renderDiskusiMessages(false);
    showToast('Pertanyaan Diskusi dibatalkan.', 'info');
  }

  function clearDiskusiChat() {
    if (state.isDiskusiSending) cancelDiskusiRequest();
    state.diskusiMessages = [];
    saveDiskusiMessages();
    renderDiskusiContextBar();
    renderDiskusiQuickChips();
    renderDiskusiMessages(false);
    showToast('Obrolan Diskusi direset.', 'info');
  }

  function openDiskusiWithContext(source = 'auto') {
    state.diskusiFocus = (source === 'futures' || source === 'harcheck') ? source : 'auto';
    switchMode('diskusi');
    if (window.innerWidth >= 768) {
      setTimeout(() => document.getElementById('diskusiInput')?.focus(), 120);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  // =========================================================================
  // 11. EXPOSE HANDLERS & BOOTSTRAP
  // =========================================================================
  Object.assign(window, {
    handleManualRefresh,
    openSettingsModal,
    closeSettingsModal,
    toggleApiKeyVisibility,
    togglePasswordVisibility,
    fetchAndPopulateGeminiModels,
    saveSettings,
    testBinanceProxy,
    selectCoin,
    removeFuturesCoin,
    toggleInlineAddCoin,
    submitInlineAddCoin,
    quickAddPair,
    switchMode,
    setChartLayout,
    selectActiveTf,
    toggleSignalOverlay,
    selectNtDuration,
    runGaskanAnalysis,
    cancelActiveGeminiRequest,
    closeAnalysisPanel,
    copyMastercallSignal,
    updatePositionCalcUI,
    setHistoryStatus,
    deleteHistoryItem,
    clearAllHistory,
    auditSignalHistoryWithCandles,
    setHcDir,
    updateHcDraftPreview,
    saveHcManualPosition,
    deleteHcManualPosition,
    syncBinancePositions,
    runHarCheckSingle,
    runHarCheckAll,
    checkHcManualDraft,
    closeHarCheckAudit,
    copyHarCheckReport,
    openDiskusiWithContext,
    sendDiskusiMessage,
    askQuickDiskusi,
    handleDiskusiInputKeydown,
    cancelDiskusiRequest,
    clearDiskusiChat
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      connectBinanceLiveStream(getActiveSymbol());
      refreshAllData(false);
    }
  });

  window.addEventListener('resize', () => {
    if (state.mode === 'futures') scheduleChartRepaint(false);
  });

  window.addEventListener('load', async () => {
    initPWA();
    updateWibClocks();
    updateHistoryCountBadge();
    updateHcBadges();

    const ntTag = document.getElementById('ntPairTag');
    if (ntTag) ntTag.textContent = state.ntSymbol;

    renderPairPills();
    buildFuturesChartCards();

    document.querySelectorAll('.nt-dur-btn').forEach(btn => {
      btn.className = 'nt-dur-btn py-2 px-2.5 rounded-lg text-xs font-bold transition text-slate-300 hover:text-white';
    });
    const initDurBtn = document.getElementById(`ntDur_${state.ntDuration}`);
    if (initDurBtn) initDurBtn.className = 'nt-dur-btn py-2 px-2.5 rounded-lg text-xs font-extrabold transition bg-hc-gold text-black';

    await refreshAllData(true);

    // Lightweight, mobile-battery-friendly timers
    state.refreshTimer = setInterval(() => {
      refreshAllData(false);
    }, 15000);

    state.tickerPollTimer = setInterval(() => {
      pollFastLivePrice(getActiveSymbol());
    }, 4000);

    state.clockTimer = setInterval(() => {
      updateWibClocks();
      if (state.mode === 'naikturun') {
        const cacheKey = `${state.ntSymbol}_${state.ntDuration}`;
        if (state.ntCache[cacheKey]) {
          updateLiveSessionHeader(state.ntCache[cacheKey].audit);
        }
      }
    }, 1000);
  });
})();
