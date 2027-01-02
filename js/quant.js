(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HarCriptQuant = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SCALPER_TFS = ['5m', '15m', '30m', '1h'];
  const VISIBLE_CANDLES = 172;
  const FETCH_CANDLES = 290;

  const TF_MS_MAP = {
    '1m': 60 * 1000,
    '5m': 5 * 60 * 1000,
    '15m': 15 * 60 * 1000,
    '30m': 30 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '1d': 24 * 60 * 60 * 1000
  };

  // =========================================================================
  // 1. SAFE FORMATTING, ESCAPING & PARSING
  // =========================================================================
  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatPrice(val) {
    const num = Number(val);
    if (!isFinite(num) || isNaN(num)) return '--';
    const abs = Math.abs(num);
    let decimals = 2;
    if (abs === 0) decimals = 2;
    else if (abs < 0.0001) decimals = 8;
    else if (abs < 0.01) decimals = 6;
    else if (abs < 1) decimals = 5;
    else if (abs < 20) decimals = 4;
    else if (abs < 500) decimals = 3;
    else decimals = 2;

    return num.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function formatCompactNumber(val) {
    const num = Number(val);
    if (!isFinite(num) || isNaN(num)) return '--';
    const abs = Math.abs(num);
    const sign = num < 0 ? '-' : '';
    if (abs >= 1e9) return sign + (abs / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return sign + (abs / 1e6).toFixed(2) + 'M';
    if (abs >= 1e3) return sign + (abs / 1e3).toFixed(2) + 'K';
    if (abs >= 1) return sign + abs.toFixed(1);
    return sign + abs.toFixed(3);
  }

  function parseNumericPrice(val) {
    if (typeof val === 'number') {
      return isFinite(val) && val > 0 ? val : NaN;
    }
    if (val === null || val === undefined) return NaN;
    const raw = String(val)
      .replace(/[$,~≈₹€£Rp\s]/gi, '')
      .replace(/[^0-9.,\-+eE]/g, '');
    if (!raw) return NaN;

    // Normalize thousands commas (e.g. "68,500.25" or "1,234")
    const cleaned = raw.replace(/,/g, '');
    const match = cleaned.match(/[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?/);
    if (!match) return NaN;
    const num = parseFloat(match[0]);
    return isFinite(num) && num > 0 ? num : NaN;
  }

  function getSessionWindowMs(tsMs, durationKey) {
    const stepMs = TF_MS_MAP[durationKey] || (5 * 60 * 1000);
    if (durationKey === '1d') {
      // 23:00 WIB (UTC+7) == 16:00 UTC
      const offsetMs = 16 * 60 * 60 * 1000;
      const shifted = tsMs - offsetMs;
      const start = Math.floor(shifted / stepMs) * stepMs + offsetMs;
      return { start, end: start + stepMs };
    }
    const start = Math.floor(tsMs / stepMs) * stepMs;
    return { start, end: start + stepMs };
  }

  // =========================================================================
  // 2. VOLATILITY PROFILE & CONFIDENCE TIER
  // =========================================================================
  function getAssetVolatilityProfile(symbol) {
    const s = String(symbol || '').toUpperCase();
    if (s === 'SOLUSDT' || s === 'SUIUSDT' || s === 'AVAXUSDT') {
      return { label: 'High-Beta Major Asset', bufferPct: 1.15, fallbackMovePct: 1.75, atrMult: 1.45 };
    }
    if (s === 'BTCUSDT' || s === 'ETHUSDT') {
      return { label: 'Low Volatility Major Asset', bufferPct: 0.75, fallbackMovePct: 1.25, atrMult: 1.35 };
    }
    if (['BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'LINKUSDT', 'DOGEUSDT'].includes(s)) {
      return { label: 'High-Cap Altcoin Asset', bufferPct: 1.00, fallbackMovePct: 1.55, atrMult: 1.40 };
    }
    return { label: 'High Volatility Altcoin Asset', bufferPct: 1.35, fallbackMovePct: 2.00, atrMult: 1.55 };
  }

  function getConfidenceTier(confNum) {
    const c = Math.max(0, Math.min(100, Number(confNum) || 0));
    if (c < 65) {
      return {
        tier: 'red',
        label: 'SKIP (<65%)',
        badgeClass: 'bg-hc-red text-white border-hc-red',
        cardBorder: 'border-hc-red/80 bg-hc-red/[0.08]',
        textClass: 'text-hc-red',
        barClass: 'bg-hc-red'
      };
    }
    if (c < 80) {
      return {
        tier: 'yellow',
        label: 'PERTIMBANGKAN (65-79%)',
        badgeClass: 'bg-hc-gold text-black border-hc-gold',
        cardBorder: 'border-hc-gold/80 bg-hc-gold/[0.08]',
        textClass: 'text-hc-gold',
        barClass: 'bg-hc-gold'
      };
    }
    return {
      tier: 'green',
      label: 'GASKAN (≥80%)',
      badgeClass: 'bg-hc-green text-black border-hc-green',
      cardBorder: 'border-hc-green/80 bg-hc-green/[0.08]',
      textClass: 'text-hc-green',
      barClass: 'bg-hc-green'
    };
  }

  // =========================================================================
  // 3. TECHNICAL INDICATORS (EMA, SMA, OBV, RSI, ATR, MACD, DIVERGENCE)
  // =========================================================================
  function calcEMA(values, period) {
    const result = new Array(values.length).fill(null);
    if (!Array.isArray(values) || values.length < period || period <= 0) return result;
    let sum = 0;
    let validCount = 0;
    let startIdx = -1;

    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (v === null || v === undefined || !isFinite(Number(v))) {
        sum = 0;
        validCount = 0;
        continue;
      }
      sum += Number(v);
      validCount++;
      if (validCount === period) {
        startIdx = i;
        break;
      }
    }
    if (startIdx === -1) return result;

    let prevEma = sum / period;
    result[startIdx] = prevEma;
    const k = 2 / (period + 1);
    for (let i = startIdx + 1; i < values.length; i++) {
      const raw = values[i];
      const v = raw === null || raw === undefined || !isFinite(Number(raw)) ? prevEma : Number(raw);
      prevEma = v * k + prevEma * (1 - k);
      result[i] = prevEma;
    }
    return result;
  }

  function calcSMA(values, period) {
    const result = new Array(values.length).fill(null);
    if (!Array.isArray(values) || values.length === 0 || period <= 0) return result;
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += Number(values[i]) || 0;
      if (i >= period) sum -= Number(values[i - period]) || 0;
      if (i >= period - 1) result[i] = sum / period;
    }
    return result;
  }

  function calcOBV(candles) {
    if (!Array.isArray(candles)) return [];
    const obv = new Array(candles.length).fill(0);
    for (let i = 1; i < candles.length; i++) {
      if (candles[i].close > candles[i - 1].close) {
        obv[i] = obv[i - 1] + (Number(candles[i].volume) || 0);
      } else if (candles[i].close < candles[i - 1].close) {
        obv[i] = obv[i - 1] - (Number(candles[i].volume) || 0);
      } else {
        obv[i] = obv[i - 1];
      }
    }
    return obv;
  }

  function calcRSI(closes, period) {
    const rsi = new Array(closes.length).fill(null);
    if (!Array.isArray(closes) || closes.length <= period || period <= 0) return rsi;

    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gainSum += diff;
      else lossSum -= diff;
    }

    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    rsi[period] = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss));

    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      rsi[i] = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss));
    }
    return rsi;
  }

  function calcATR(candles, period = 14) {
    const n = Array.isArray(candles) ? candles.length : 0;
    const atr = new Array(n).fill(null);
    if (n <= period || period <= 0) return atr;

    const tr = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      if (i === 0) {
        tr[i] = Math.max(0, c.high - c.low);
      } else {
        const prevClose = candles[i - 1].close;
        tr[i] = Math.max(
          c.high - c.low,
          Math.abs(c.high - prevClose),
          Math.abs(c.low - prevClose)
        );
      }
    }

    let sum = 0;
    for (let i = 1; i <= period; i++) sum += tr[i];
    let prevAtr = sum / period;
    atr[period] = prevAtr;

    for (let i = period + 1; i < n; i++) {
      prevAtr = (prevAtr * (period - 1) + tr[i]) / period;
      atr[i] = prevAtr;
    }
    return atr;
  }

  function calcMACD(closes, fast = 12, slow = 26, signal = 9) {
    const n = Array.isArray(closes) ? closes.length : 0;
    const macdLine = new Array(n).fill(null);
    const signalLine = new Array(n).fill(null);
    const histogram = new Array(n).fill(null);
    if (n < slow + signal) return { macdLine, signalLine, histogram };

    const emaFast = calcEMA(closes, fast);
    const emaSlow = calcEMA(closes, slow);

    for (let i = 0; i < n; i++) {
      if (emaFast[i] !== null && emaSlow[i] !== null) {
        macdLine[i] = emaFast[i] - emaSlow[i];
      }
    }

    const sigCalc = calcEMA(macdLine, signal);
    for (let i = 0; i < n; i++) {
      signalLine[i] = sigCalc[i];
      if (macdLine[i] !== null && signalLine[i] !== null) {
        histogram[i] = macdLine[i] - signalLine[i];
      }
    }
    return { macdLine, signalLine, histogram };
  }

  function detectRsiDivergence(candles, rsi14, lookback = 30) {
    const n = Array.isArray(candles) ? candles.length : 0;
    if (n < 16 || !Array.isArray(rsi14) || rsi14.length !== n) return 'NONE';

    const start = Math.max(2, n - lookback);
    const mid = start + Math.floor((n - start) * 0.52);

    // Find swing highs & lows in earlier half vs recent half
    let earlyLowIdx = -1, lateLowIdx = -1;
    let earlyHighIdx = -1, lateHighIdx = -1;

    for (let i = start; i < mid; i++) {
      if (rsi14[i] === null || !isFinite(rsi14[i])) continue;
      if (earlyLowIdx === -1 || candles[i].low < candles[earlyLowIdx].low) earlyLowIdx = i;
      if (earlyHighIdx === -1 || candles[i].high > candles[earlyHighIdx].high) earlyHighIdx = i;
    }
    for (let i = mid; i < n - 1; i++) {
      if (rsi14[i] === null || !isFinite(rsi14[i])) continue;
      if (lateLowIdx === -1 || candles[i].low < candles[lateLowIdx].low) lateLowIdx = i;
      if (lateHighIdx === -1 || candles[i].high > candles[lateHighIdx].high) lateHighIdx = i;
    }

    if (
      earlyHighIdx !== -1 && lateHighIdx !== -1 &&
      candles[lateHighIdx].high > candles[earlyHighIdx].high * 1.0005 &&
      rsi14[lateHighIdx] < rsi14[earlyHighIdx] - 2.5 &&
      rsi14[earlyHighIdx] >= 55
    ) {
      return 'BEARISH_DIV';
    }

    if (
      earlyLowIdx !== -1 && lateLowIdx !== -1 &&
      candles[lateLowIdx].low < candles[earlyLowIdx].low * 0.9995 &&
      rsi14[lateLowIdx] > rsi14[earlyLowIdx] + 2.5 &&
      rsi14[earlyLowIdx] <= 45
    ) {
      return 'BULLISH_DIV';
    }

    return 'NONE';
  }

  function computeTimeframeData(allCandles, visibleCandles = VISIBLE_CANDLES) {
    if (!Array.isArray(allCandles) || allCandles.length === 0) {
      return {
        candles: [], ema7: [], ema25: [], ema99: [],
        volMa5: [], volMa10: [], obv: [], obvEma10: [],
        rsi6: [], rsi14: [], rsi24: [], atr14: [], macdHist: []
      };
    }

    const closes = allCandles.map(c => c.close);
    const vols = allCandles.map(c => c.volume);

    const ema7All = calcEMA(closes, 7);
    const ema25All = calcEMA(closes, 25);
    const ema99All = calcEMA(closes, 99);

    const volMa5All = calcSMA(vols, 5);
    const volMa10All = calcSMA(vols, 10);

    const obvAll = calcOBV(allCandles);
    const obvEma10All = calcEMA(obvAll, 10);

    const rsi6All = calcRSI(closes, 6);
    const rsi14All = calcRSI(closes, 14);
    const rsi24All = calcRSI(closes, 24);

    const atr14All = calcATR(allCandles, 14);
    const macd = calcMACD(closes, 12, 26, 9);

    const start = Math.max(0, allCandles.length - visibleCandles);
    return {
      candles: allCandles.slice(start),
      ema7: ema7All.slice(start),
      ema25: ema25All.slice(start),
      ema99: ema99All.slice(start),
      volMa5: volMa5All.slice(start),
      volMa10: volMa10All.slice(start),
      obv: obvAll.slice(start),
      obvEma10: obvEma10All.slice(start),
      rsi6: rsi6All.slice(start),
      rsi14: rsi14All.slice(start),
      rsi24: rsi24All.slice(start),
      atr14: atr14All.slice(start),
      macdHist: macd.histogram.slice(start)
    };
  }

  // =========================================================================
  // 4. TELEMETRY COLLECTION & SNAPSHOT
  // =========================================================================
  function collectTelemetryMetrics(symbol, ticker, chartsData, futuresMeta = {}) {
    const sym = String(symbol || 'BTCUSDT').toUpperCase();
    const volProfile = getAssetVolatilityProfile(sym);
    const t = ticker || {};
    let candleFallbackClose = 0;
    for (const tf of SCALPER_TFS) {
      const d = chartsData && chartsData[tf];
      if (d && Array.isArray(d.candles) && d.candles.length > 0) {
        const cl = Number(d.candles[d.candles.length - 1].close);
        if (isFinite(cl) && cl > 0) {
          candleFallbackClose = cl;
          break;
        }
      }
    }
    const last = (Number(t.lastPrice) > 0 ? Number(t.lastPrice) : 0) || candleFallbackClose || 100;
    const mark = (Number(t.markPrice) > 0 ? Number(t.markPrice) : 0) || last;
    const high24 = Number(t.highPrice) || last * 1.015;
    const low24 = Number(t.lowPrice) || last * 0.985;
    const chg24 = Number(t.priceChangePercent) || 0;
    const markSpreadPct = last > 0 ? ((mark - last) / last) * 100 : 0;

    const fundingRate = isFinite(Number(futuresMeta.fundingRate)) ? Number(futuresMeta.fundingRate) : null;
    const nextFundingTime = futuresMeta.nextFundingTime || null;
    const openInterest = isFinite(Number(futuresMeta.openInterest)) ? Number(futuresMeta.openInterest) : null;

    const tfStats = {};
    SCALPER_TFS.forEach(tf => {
      const d = chartsData && chartsData[tf];
      if (!d || !Array.isArray(d.candles) || d.candles.length === 0) return;

      const candles = d.candles;
      const n = candles.length - 1;
      const c = candles[n];
      const recentSlice = candles.slice(Math.max(0, candles.length - 24));

      const swingHigh172 = Math.max(...candles.map(x => x.high));
      const swingLow172 = Math.min(...candles.map(x => x.low));
      const recentHigh24 = Math.max(...recentSlice.map(x => x.high));
      const recentLow24 = Math.min(...recentSlice.map(x => x.low));

      const ema7 = d.ema7[n] !== null && d.ema7[n] !== undefined ? d.ema7[n] : c.close;
      const ema25 = d.ema25[n] !== null && d.ema25[n] !== undefined ? d.ema25[n] : c.close;
      const ema99 = d.ema99[n] !== null && d.ema99[n] !== undefined ? d.ema99[n] : c.close;

      const ema7PrevIdx = Math.max(0, n - 5);
      const ema7Prev = d.ema7[ema7PrevIdx] !== null && d.ema7[ema7PrevIdx] !== undefined ? d.ema7[ema7PrevIdx] : ema7;
      const ema7SlopePct = ema7Prev > 0 ? ((ema7 - ema7Prev) / ema7Prev) * 100 : 0;

      let emaTrend = 'MIXED';
      if (ema7 > ema25 && ema25 > ema99 && c.close >= ema25) emaTrend = 'BULL_STACK';
      else if (ema7 < ema25 && ema25 < ema99 && c.close <= ema25) emaTrend = 'BEAR_STACK';

      const atr14Raw = d.atr14 && d.atr14[n] !== null && d.atr14[n] !== undefined ? d.atr14[n] : (c.close * (volProfile.bufferPct / 100) * 0.5);
      const atr14 = isFinite(atr14Raw) && atr14Raw > 0 ? atr14Raw : c.close * 0.004;
      const atrPct = c.close > 0 ? (atr14 / c.close) * 100 : 0.4;

      const macdHist = d.macdHist && d.macdHist[n] !== null && d.macdHist[n] !== undefined ? d.macdHist[n] : 0;
      const macdPrev = d.macdHist && n >= 2 && d.macdHist[n - 2] !== null && d.macdHist[n - 2] !== undefined ? d.macdHist[n - 2] : macdHist;
      const macdSlope = macdHist - macdPrev;

      const ma5 = d.volMa5[n] !== null && d.volMa5[n] !== undefined ? d.volMa5[n] : c.volume;
      const ma10 = d.volMa10[n] !== null && d.volMa10[n] !== undefined ? d.volMa10[n] : c.volume;
      const volRatio = ma5 > 0 ? c.volume / ma5 : 1;

      const obv = d.obv[n] || 0;
      const obvEma10 = d.obvEma10[n] !== null && d.obvEma10[n] !== undefined ? d.obvEma10[n] : obv;
      const obvTrend = obv >= obvEma10 ? 'ACCUM' : 'DISTRIB';

      const rsi6 = d.rsi6[n] !== null && d.rsi6[n] !== undefined ? d.rsi6[n] : 50;
      const rsi14 = d.rsi14[n] !== null && d.rsi14[n] !== undefined ? d.rsi14[n] : 50;
      const rsi24 = d.rsi24[n] !== null && d.rsi24[n] !== undefined ? d.rsi24[n] : 50;
      const rsiDivergence = detectRsiDivergence(candles, d.rsi14, 30);

      tfStats[tf] = {
        close: c.close,
        swingHigh: swingHigh172,
        swingLow: swingLow172,
        swingHigh172,
        swingLow172,
        recentHigh24,
        recentLow24,
        ema7, ema25, ema99,
        emaTrend,
        ema7SlopePct,
        atr14,
        atrPct,
        macdHist,
        macdSlope,
        vol: c.volume,
        ma5,
        ma10,
        volRatio,
        obv,
        obvEma10,
        obvTrend,
        rsi6, rsi14, rsi24,
        rsiDivergence
      };
    });

    return {
      sym,
      volProfile,
      last,
      mark,
      high24,
      low24,
      chg24,
      markSpreadPct,
      fundingRate,
      nextFundingTime,
      openInterest,
      tfStats
    };
  }

  function buildTechnicalSnapshotSummary(m) {
    const fundingStr = m.fundingRate !== null ? `${(m.fundingRate * 100).toFixed(4)}%` : 'N/A';
    const oiStr = m.openInterest !== null ? formatCompactNumber(m.openInterest) : 'N/A';

    const lines = [
      `PAIR:${m.sym} LAST:${formatPrice(m.last)} MARK:${formatPrice(m.mark)} SPREAD:${m.markSpreadPct.toFixed(3)}% 24H:${m.chg24 >= 0 ? '+' : ''}${m.chg24.toFixed(2)}% H24:${formatPrice(m.high24)} L24:${formatPrice(m.low24)}`,
      `FUTURES_META FUNDING:${fundingStr} OI:${oiStr} PROFILE:${m.volProfile.label} BUF:${m.volProfile.bufferPct.toFixed(2)}%`
    ];

    SCALPER_TFS.forEach(tf => {
      const s = m.tfStats[tf];
      if (!s) return;
      lines.push(
        `${tf.toUpperCase()}: C=${formatPrice(s.close)} S24=[${formatPrice(s.recentLow24)}..${formatPrice(s.recentHigh24)}] S172=[${formatPrice(s.swingLow172)}..${formatPrice(s.swingHigh172)}] ` +
        `EMA=${formatPrice(s.ema7)}/${formatPrice(s.ema25)}/${formatPrice(s.ema99)}(${s.emaTrend},slp:${s.ema7SlopePct >= 0 ? '+' : ''}${s.ema7SlopePct.toFixed(2)}%) ` +
        `ATR=${s.atrPct.toFixed(2)}% MACD=${s.macdHist >= 0 ? '+' : ''}${s.macdHist.toExponential(2)}(${s.macdSlope >= 0 ? 'up' : 'dn'}) ` +
        `VOL=${s.volRatio.toFixed(2)}xMA5 OBV=${s.obvTrend} RSI=${s.rsi6.toFixed(1)}/${s.rsi14.toFixed(1)}/${s.rsi24.toFixed(1)}(${s.rsiDivergence})`
      );
    });
    return lines.join('\n');
  }

  // =========================================================================
  // 5. ATR-CALIBRATED SIGNAL LEVELS (STRICT ORDERING & R:R GUARANTEE)
  // =========================================================================
  function calibrateSignalLevels(isLong, m) {
    const fallbackTf = {
      close: m.last,
      ema7: m.last,
      ema25: m.last,
      ema99: m.last,
      swingHigh172: m.high24,
      swingLow172: m.low24,
      recentHigh24: m.high24,
      recentLow24: m.low24,
      atrPct: m.volProfile.bufferPct * 0.5
    };
    const s5 = m.tfStats['5m'] || fallbackTf;
    const s15 = m.tfStats['15m'] || s5;
    const s30 = m.tfStats['30m'] || s15;
    const s1h = m.tfStats['1h'] || s30;

    // Effective volatility uses blended 15m/5m ATR with profile guardrails
    const rawAtrPct = Math.max(
      (s15.atrPct || 0.4) * 0.65 + (s5.atrPct || 0.35) * 0.35,
      m.volProfile.bufferPct * 0.35
    );
    const effectiveAtrPct = Math.min(3.2, Math.max(0.28, rawAtrPct));
    const atrFrac = effectiveAtrPct / 100;
    const antiWickBufPct = Math.min(2.0, Math.max(0.32, Math.max(atrFrac * 0.75 * 100, m.volProfile.bufferPct * 0.55)));
    const bufFrac = antiWickBufPct / 100;

    if (!isLong) {
      // SHORT: Entry pullback slightly above last price near 5m EMA7/25
      const emaRef = (s5.ema7 + s5.ema25) / 2;
      let entry = emaRef > m.last ? emaRef : m.last * (1 + Math.min(0.006, Math.max(0.0018, atrFrac * 0.45)));
      entry = Math.max(m.last * 1.001, Math.min(m.last * 1.0085, entry));

      // Anchor above recent 24-bar high / 15m swing high
      const anchorLevel = Math.max(s5.recentHigh24 || m.last, s15.recentHigh24 || m.last, entry * 1.004);
      const rawSl = anchorLevel * (1 + bufFrac * 0.65);

      const minSlDist = Math.max(entry * 0.006, entry * atrFrac * 1.25);
      const maxSlDist = Math.max(minSlDist * 1.2, entry * Math.min(0.045, atrFrac * 3.1));
      let slDist = rawSl - entry;
      if (slDist < minSlDist) slDist = minSlDist;
      if (slDist > maxSlDist) slDist = maxSlDist;
      const sl = entry + slDist;

      // Multi-TF support/EMA clusters below entry for TP1 & TP FINAL
      const tp1Base = entry - slDist * 0.90;
      const cluster1 = [s15.ema25, s30.ema99, s1h.ema7, s5.ema99, s15.recentLow24]
        .filter(v => isFinite(v) && v < entry - slDist * 0.72 && v >= entry - slDist * 1.25);
      let tp1 = cluster1.length > 0 ? Math.max(...cluster1) : tp1Base;
      if (!(tp1 < entry)) tp1 = tp1Base;

      const tpFinalBase = entry - slDist * 1.65;
      const cluster2 = [s15.ema99, s30.ema25, s1h.ema25, s30.recentLow24, s1h.recentLow24]
        .filter(v => isFinite(v) && v < Math.min(tp1, entry - slDist * 1.35) && v >= entry - slDist * 2.8);
      let tpFinal = cluster2.length > 0 ? Math.min(tpFinalBase, Math.max(...cluster2)) : tpFinalBase;

      // Strictly enforce ordering & minimum R:R >= 1.25
      if (tp1 >= entry) tp1 = entry - slDist * 0.85;
      if (tpFinal >= tp1 || (entry - tpFinal) / slDist < 1.25) {
        tpFinal = Math.min(tp1 - slDist * 0.45, entry - slDist * 1.50);
      }

      const invalidation = Math.max(anchorLevel, sl - slDist * 0.20);
      const riskPts = sl - entry;
      const rew1Pts = entry - tp1;
      const rewFinalPts = entry - tpFinal;

      return {
        entry, sl, tp1, tpFinal,
        riskPts, rew1Pts, rewFinalPts,
        rr1: riskPts > 0 ? rew1Pts / riskPts : 0.9,
        rrFinal: riskPts > 0 ? rewFinalPts / riskPts : 1.5,
        anchorLevel,
        anchorHigh: anchorLevel,
        invalidation,
        effectiveAtrPct,
        antiWickBufPct
      };
    }

    // LONG: Entry pullback slightly below last price near 5m EMA7/25
    const emaRef = (s5.ema7 + s5.ema25) / 2;
    let entry = emaRef < m.last ? emaRef : m.last * (1 - Math.min(0.006, Math.max(0.0018, atrFrac * 0.45)));
    entry = Math.min(m.last * 0.999, Math.max(m.last * 0.9915, entry));

    // Anchor below recent 24-bar low / 15m swing low
    const anchorLevel = Math.min(s5.recentLow24 || m.last, s15.recentLow24 || m.last, entry * 0.996);
    const rawSl = anchorLevel * (1 - bufFrac * 0.65);

    const minSlDist = Math.max(entry * 0.006, entry * atrFrac * 1.25);
    const maxSlDist = Math.max(minSlDist * 1.2, entry * Math.min(0.045, atrFrac * 3.1));
    let slDist = entry - rawSl;
    if (slDist < minSlDist) slDist = minSlDist;
    if (slDist > maxSlDist) slDist = maxSlDist;
    const sl = Math.max(entry * 0.5, entry - slDist);
    const actualRisk = entry - sl;

    const tp1Base = entry + actualRisk * 0.90;
    const cluster1 = [s15.ema25, s30.ema99, s1h.ema7, s5.ema99, s15.recentHigh24]
      .filter(v => isFinite(v) && v > entry + actualRisk * 0.72 && v <= entry + actualRisk * 1.25);
    let tp1 = cluster1.length > 0 ? Math.min(...cluster1) : tp1Base;
    if (!(tp1 > entry)) tp1 = tp1Base;

    const tpFinalBase = entry + actualRisk * 1.65;
    const cluster2 = [s15.ema99, s30.ema25, s1h.ema25, s30.recentHigh24, s1h.recentHigh24]
      .filter(v => isFinite(v) && v > Math.max(tp1, entry + actualRisk * 1.35) && v <= entry + actualRisk * 2.8);
    let tpFinal = cluster2.length > 0 ? Math.max(tpFinalBase, Math.min(...cluster2)) : tpFinalBase;

    if (tp1 <= entry) tp1 = entry + actualRisk * 0.85;
    if (tpFinal <= tp1 || (tpFinal - entry) / actualRisk < 1.25) {
      tpFinal = Math.max(tp1 + actualRisk * 0.45, entry + actualRisk * 1.50);
    }

    const invalidation = Math.min(anchorLevel, sl + actualRisk * 0.20);
    const rew1Pts = tp1 - entry;
    const rewFinalPts = tpFinal - entry;

    return {
      entry, sl, tp1, tpFinal,
      riskPts: actualRisk, rew1Pts, rewFinalPts,
      rr1: actualRisk > 0 ? rew1Pts / actualRisk : 0.9,
      rrFinal: actualRisk > 0 ? rewFinalPts / actualRisk : 1.5,
      anchorLevel,
      anchorLow: anchorLevel,
      invalidation,
      effectiveAtrPct,
      antiWickBufPct
    };
  }

  function buildRiskRewardStrings(lvl) {
    const riskPct = lvl.entry > 0 ? (lvl.riskPts / lvl.entry) * 100 : 0;
    const rew1Pct = lvl.entry > 0 ? (lvl.rew1Pts / lvl.entry) * 100 : 0;
    const rewFPct = lvl.entry > 0 ? (lvl.rewFinalPts / lvl.entry) * 100 : 0;

    return {
      riskSummary: `Risk: ~${formatPrice(lvl.riskPts)} (${riskPct.toFixed(2)}%) • ${formatPrice(lvl.entry)} → ${formatPrice(lvl.sl)}`,
      rewardSummary: `Reward TP FINAL: ~${formatPrice(lvl.rewFinalPts)} (+${rewFPct.toFixed(2)}%) | TP1: ~${formatPrice(lvl.rew1Pts)} (+${rew1Pct.toFixed(2)}%, 1:${lvl.rr1.toFixed(2)})`,
      rrSummary: `RR Target Utama ≈ 1 : ${lvl.rrFinal.toFixed(2)} (Ambil TP1 di ${formatPrice(lvl.tp1)} & geser SL ke BEP begitu tersentuh)`
    };
  }

  // =========================================================================
  // 6. LOCAL QUANT MASTER CALL ENGINE
  // =========================================================================
  function generateFullLocalMastercall(m) {
    const s5 = m.tfStats['5m'] || {};
    const s15 = m.tfStats['15m'] || {};
    const s30 = m.tfStats['30m'] || {};
    const s1h = m.tfStats['1h'] || {};

    let bullScore = 0;
    let bearScore = 0;

    SCALPER_TFS.forEach(tf => {
      const s = m.tfStats[tf];
      if (!s) return;
      const w = tf === '1h' ? 3.0 : tf === '30m' ? 2.5 : tf === '15m' ? 1.8 : 1.2;

      // EMA Stack + slope
      if (s.emaTrend === 'BULL_STACK') bullScore += w;
      else if (s.emaTrend === 'BEAR_STACK') bearScore += w;
      else if (s.close > s.ema25) bullScore += w * 0.45;
      else bearScore += w * 0.45;

      if (s.ema7SlopePct > 0.08) bullScore += 0.6;
      else if (s.ema7SlopePct < -0.08) bearScore += 0.6;

      // MACD Histogram & momentum
      if (s.macdHist > 0) bullScore += 0.7;
      else if (s.macdHist < 0) bearScore += 0.7;
      if (s.macdSlope > 0) bullScore += 0.4;
      else if (s.macdSlope < 0) bearScore += 0.4;

      // OBV & Volume confirmation
      const volWeight = s.volRatio >= 1.15 ? 1.2 : 0.7;
      if (s.obvTrend === 'ACCUM') bullScore += volWeight;
      else bearScore += volWeight;

      // RSI Divergence bonus
      if (s.rsiDivergence === 'BULLISH_DIV') bullScore += tf === '5m' ? 1.2 : 1.8;
      else if (s.rsiDivergence === 'BEARISH_DIV') bearScore += tf === '5m' ? 1.2 : 1.8;
    });

    // 24H range extremes + HTF RSI mean reversion filter
    const range24 = Math.max(m.high24 - m.low24, m.last * 0.002);
    const posIn24h = (m.last - m.low24) / range24;
    if (posIn24h > 0.86 && ((s30.rsi14 || 50) > 68 || (s1h.rsi6 || 50) > 72)) bearScore += 2.2;
    if (posIn24h < 0.14 && ((s30.rsi14 || 50) < 32 || (s1h.rsi6 || 50) < 28)) bullScore += 2.2;

    // Funding rate crowding check
    let fundingNote = '';
    if (m.fundingRate !== null) {
      if (m.fundingRate >= 0.0005) {
        bearScore += 1.0;
        fundingNote = `Funding Rate tinggi (+${(m.fundingRate * 100).toFixed(4)}%) menandakan crowded Long.`;
      } else if (m.fundingRate <= -0.0003) {
        bullScore += 1.0;
        fundingNote = `Funding Rate negatif (${(m.fundingRate * 100).toFixed(4)}%) menandakan crowded Short / potensi squeeze.`;
      } else {
        fundingNote = `Funding Rate netral (${(m.fundingRate * 100).toFixed(4)}%).`;
      }
    }

    const isLong = bullScore >= bearScore;
    const direction = isLong ? 'LONG' : 'SHORT';

    const totalScore = Math.max(1, bullScore + bearScore);
    const dominance = Math.abs(bullScore - bearScore) / totalScore;
    const confidence = Math.round(Math.min(91, Math.max(46, 52 + dominance * 46)));

    const lvl = calibrateSignalLevels(isLong, m);
    const rr = buildRiskRewardStrings(lvl);
    const chgSign = m.chg24 >= 0 ? '+' : '';
    const oiTxt = m.openInterest !== null ? ` • Open Interest: ${formatCompactNumber(m.openInterest)}` : '';

    const divFlags = SCALPER_TFS
      .map(tf => m.tfStats[tf] && m.tfStats[tf].rsiDivergence !== 'NONE' ? `${tf.toUpperCase()}:${m.tfStats[tf].rsiDivergence}` : null)
      .filter(Boolean);
    const divSummary = divFlags.length > 0 ? divFlags.join(', ') : 'Tidak ada divergensi ekstrem';

    const alasanKuat = [
      `Struktur 4-TF & EMA (${isLong ? 'Bullish Bias' : 'Bearish Bias'}): Harga ${formatPrice(m.last)} (${chgSign}${m.chg24.toFixed(2)}%) — TF 1H: ${s1h.emaTrend || 'MIXED'} (EMA7/25/99: ${formatPrice(s1h.ema7)}/${formatPrice(s1h.ema25)}/${formatPrice(s1h.ema99)}), 30M: ${s30.emaTrend || 'MIXED'}, 15M: ${s15.emaTrend || 'MIXED'}, 5M: ${s5.emaTrend || 'MIXED'}.`,
      `Momentum RSI(6/14/24) & MACD: 1H RSI ${Number(s1h.rsi6 || 50).toFixed(1)}/${Number(s1h.rsi14 || 50).toFixed(1)}/${Number(s1h.rsi24 || 50).toFixed(1)}, 30M ${Number(s30.rsi6 || 50).toFixed(1)}/${Number(s30.rsi14 || 50).toFixed(1)}/${Number(s30.rsi24 || 50).toFixed(1)}, 5M ${Number(s5.rsi6 || 50).toFixed(1)}/${Number(s5.rsi14 || 50).toFixed(1)}/${Number(s5.rsi24 || 50).toFixed(1)}. Divergensi: ${divSummary}.`,
      `Volume, OBV & Volatilitas ATR(14): Vol vs MA5 → 1H:${Number(s1h.volRatio || 1).toFixed(2)}x, 30M:${Number(s30.volRatio || 1).toFixed(2)}x, 15M:${Number(s15.volRatio || 1).toFixed(2)}x, 5M:${Number(s5.volRatio || 1).toFixed(2)}x. ATR efektif ~${lvl.effectiveAtrPct.toFixed(2)}%. ${fundingNote}${oiTxt}`
    ];

    const confluenceHeadline = isLong
      ? `Bullish Confluence (${bullScore.toFixed(1)} vs ${bearScore.toFixed(1)}) • Support ${formatPrice(lvl.anchorLevel)}`
      : `Bearish Confluence (${bearScore.toFixed(1)} vs ${bullScore.toFixed(1)}) • Resistance ${formatPrice(lvl.anchorLevel)}`;

    const entryKenapa = isLong
      ? [
          `Limit/retest pullback terukur di ${formatPrice(lvl.entry)} dekat EMA7/25 TF 5M agar tidak FOMO di pucuk candle.`,
          `Terproteksi di atas swing low 24-bar (${formatPrice(lvl.anchorLevel)}) dengan R:R target utama 1:${lvl.rrFinal.toFixed(2)}.`
        ]
      : [
          `Limit/retest pullback terukur di ${formatPrice(lvl.entry)} dekat EMA7/25 TF 5M agar tidak mengejar dump di dasar range.`,
          `Terproteksi di bawah swing high 24-bar (${formatPrice(lvl.anchorLevel)}) dengan R:R target utama 1:${lvl.rrFinal.toFixed(2)}.`
        ];

    const slAnchorDesc = isLong
      ? `Swing Low 24-bar (${formatPrice(lvl.anchorLevel)}) + buffer dinamis ATR(14) Anti-Fake-Wick ~${lvl.antiWickBufPct.toFixed(2)}%`
      : `Swing High 24-bar (${formatPrice(lvl.anchorLevel)}) + buffer dinamis ATR(14) Anti-Fake-Wick ~${lvl.antiWickBufPct.toFixed(2)}%`;

    const slMathFormula = isLong
      ? `${formatPrice(lvl.anchorLevel)} - ATR buffer (${lvl.antiWickBufPct.toFixed(2)}%) ≈ ${formatPrice(lvl.sl)}`
      : `${formatPrice(lvl.anchorLevel)} + ATR buffer (${lvl.antiWickBufPct.toFixed(2)}%) ≈ ${formatPrice(lvl.sl)}`;

    const slKelebihan = [
      `Berbasis volatilitas aktual ATR(14) (~${lvl.effectiveAtrPct.toFixed(2)}%), bukan angka tebakan statis.`,
      isLong
        ? `Di bawah struktur support lokal ${formatPrice(lvl.anchorLevel)} untuk meredam fake-wick liquidity sweep.`
        : `Di atas struktur resistance lokal ${formatPrice(lvl.anchorLevel)} untuk meredam fake-wick liquidity sweep.`,
      `Risk terukur (${lvl.entry > 0 ? ((lvl.riskPts / lvl.entry) * 100).toFixed(2) : '0.00'}% dari entry) agar sizing leverage tetap aman.`
    ];

    const tp1Reason = `Target awal 1:${lvl.rr1.toFixed(2)} menuju kluster EMA/structure terdekat (${formatPrice(lvl.tp1)}). Segera geser SL ke BEP setelah tercapai.`;
    const tpFinalReason = `Target utama 1:${lvl.rrFinal.toFixed(2)} menuju kluster EMA/swing lanjutan (${formatPrice(lvl.tpFinal)}).`;

    const validasiList = [
      `Skor Konfluensi 4-TF → Bull ${bullScore.toFixed(1)} vs Bear ${bearScore.toFixed(1)} (${direction})`,
      `ATR Dynamic Calibration → ATR(14) efektif ${lvl.effectiveAtrPct.toFixed(2)}%, Anti-Jarum ${lvl.antiWickBufPct.toFixed(2)}%`,
      `RSI Divergence Check → ${divSummary}`,
      `Futures Sentiment → ${fundingNote || 'Data Futures terpantau'}`
    ];

    const expiryCondition = isLong
      ? `Jika dalam 4 candle 5M harga close bertahan di bawah ${formatPrice(lvl.invalidation)} (break support lokal ${formatPrice(lvl.anchorLevel)}),`
      : `Jika dalam 4 candle 5M harga close bertahan di atas ${formatPrice(lvl.invalidation)} (break resistance lokal ${formatPrice(lvl.anchorLevel)}),`;

    return {
      pair: m.sym,
      direction,
      confidence,
      volatilityProfileLabel: m.volProfile.label,
      confluenceHeadline,
      alasanKuat,
      entryPrice: formatPrice(lvl.entry),
      entryKenapa,
      slAnchorDesc,
      slMathFormula,
      slFinal: formatPrice(lvl.sl),
      slKelebihan,
      tp1Price: formatPrice(lvl.tp1),
      tp1Reason,
      tpFinalPrice: formatPrice(lvl.tpFinal),
      tpFinalReason,
      riskSummary: rr.riskSummary,
      rewardSummary: rr.rewardSummary,
      rrSummary: rr.rrSummary,
      validasiList,
      expiryCondition,
      levels: lvl,
      levelsAutoCorrected: false,
      source: 'local'
    };
  }

  // =========================================================================
  // 7. AI SANITY CHECK & NORMALIZER
  // =========================================================================
  function validateAndSanitizeMastercall(aiRaw, metrics, localBaseline) {
    const raw = aiRaw && typeof aiRaw === 'object' ? aiRaw : {};
    const base = localBaseline || generateFullLocalMastercall(metrics);

    const dirRaw = String(raw.direction || base.direction || 'SHORT').toUpperCase();
    const direction = dirRaw.includes('LONG') ? 'LONG' : 'SHORT';
    const isLong = direction === 'LONG';

    const last = metrics && isFinite(metrics.last) && metrics.last > 0 ? metrics.last : base.levels.entry;

    const pEntry = parseNumericPrice(raw.entryPrice);
    const pSl = parseNumericPrice(raw.slFinal);
    const pTp1 = parseNumericPrice(raw.tp1Price);
    const pTpFinal = parseNumericPrice(raw.tpFinalPrice);

    let levelsValid = isFinite(pEntry) && isFinite(pSl) && isFinite(pTp1) && isFinite(pTpFinal);
    if (levelsValid) {
      const entryDistPct = Math.abs(pEntry - last) / last;
      const slDistPct = Math.abs(pSl - pEntry) / pEntry;
      const tpFinalDistPct = Math.abs(pTpFinal - pEntry) / pEntry;
      const orderingOk = isLong
        ? (pSl < pEntry && pEntry < pTp1 && pTp1 < pTpFinal)
        : (pSl > pEntry && pEntry > pTp1 && pTp1 > pTpFinal);
      const riskPts = Math.abs(pEntry - pSl);
      const rewFinalPts = Math.abs(pTpFinal - pEntry);
      const rrOk = riskPts > 0 && (rewFinalPts / riskPts) >= 1.25;
      const sym = metrics && metrics.sym ? metrics.sym : (raw.pair || base.pair || '');
      const volProfile = getAssetVolatilityProfile(sym);
      const minSlDistPct = (volProfile.bufferPct * 0.85) / 100;

      levelsValid =
        orderingOk &&
        rrOk &&
        entryDistPct <= 0.04 &&
        slDistPct >= minSlDistPct &&
        slDistPct <= 0.12 &&
        tpFinalDistPct <= 0.25;
    }

    let levels;
    let levelsAutoCorrected = false;
    if (levelsValid) {
      const riskPts = Math.abs(pEntry - pSl);
      const rew1Pts = Math.abs(pTp1 - pEntry);
      const rewFinalPts = Math.abs(pTpFinal - pEntry);
      const cal = calibrateSignalLevels(isLong, metrics);
      levels = {
        entry: pEntry,
        sl: pSl,
        tp1: pTp1,
        tpFinal: pTpFinal,
        riskPts,
        rew1Pts,
        rewFinalPts,
        rr1: riskPts > 0 ? rew1Pts / riskPts : 0,
        rrFinal: riskPts > 0 ? rewFinalPts / riskPts : 0,
        anchorLevel: cal.anchorLevel,
        invalidation: cal.invalidation,
        effectiveAtrPct: cal.effectiveAtrPct,
        antiWickBufPct: cal.antiWickBufPct
      };
    } else {
      levelsAutoCorrected = true;
      levels = calibrateSignalLevels(isLong, metrics);
    }

    const rr = buildRiskRewardStrings(levels);
    const confRaw = Number(raw.confidence);
    const confidence = isFinite(confRaw)
      ? Math.round(Math.max(40, Math.min(95, confRaw)))
      : base.confidence;

    const toStringArray = (arr, fallback) => {
      if (Array.isArray(arr)) {
        const cleaned = arr.map(x => String(x || '').trim()).filter(Boolean);
        if (cleaned.length > 0) return cleaned;
      }
      return fallback;
    };

    const pickStr = (val, fallback) => {
      const s = typeof val === 'string' ? val.trim() : '';
      return s.length > 0 ? s : fallback;
    };

    return {
      pair: metrics ? metrics.sym : base.pair,
      direction,
      confidence,
      volatilityProfileLabel: pickStr(raw.volatilityProfileLabel, base.volatilityProfileLabel),
      confluenceHeadline: pickStr(raw.confluenceHeadline, base.confluenceHeadline),
      alasanKuat: toStringArray(raw.alasanKuat, base.alasanKuat),
      entryPrice: formatPrice(levels.entry),
      entryKenapa: toStringArray(raw.entryKenapa, base.entryKenapa),
      slAnchorDesc: levelsAutoCorrected ? base.slAnchorDesc : pickStr(raw.slAnchorDesc, base.slAnchorDesc),
      slMathFormula: levelsAutoCorrected
        ? `${formatPrice(levels.anchorLevel)} ${isLong ? '-' : '+'} ATR buffer (${levels.antiWickBufPct.toFixed(2)}%) ≈ ${formatPrice(levels.sl)}`
        : pickStr(raw.slMathFormula, base.slMathFormula),
      slFinal: formatPrice(levels.sl),
      slKelebihan: toStringArray(raw.slKelebihan, base.slKelebihan),
      tp1Price: formatPrice(levels.tp1),
      tp1Reason: pickStr(raw.tp1Reason, base.tp1Reason),
      tpFinalPrice: formatPrice(levels.tpFinal),
      tpFinalReason: pickStr(raw.tpFinalReason, base.tpFinalReason),
      riskSummary: rr.riskSummary,
      rewardSummary: rr.rewardSummary,
      rrSummary: rr.rrSummary,
      validasiList: toStringArray(raw.validasiList, base.validasiList),
      expiryCondition: pickStr(raw.expiryCondition, base.expiryCondition),
      levels,
      levelsAutoCorrected,
      source: 'ai'
    };
  }

  // =========================================================================
  // 8. POSITION & RISK SIZING CALCULATOR
  // =========================================================================
  function calcPositionSizing(params) {
    const p = params || {};
    const marginUsdt = Math.max(1, Number(p.marginUsdt) || 100);
    const leverage = Math.max(1, Math.min(125, Number(p.leverage) || 10));
    const riskPct = Math.max(0.1, Math.min(50, Number(p.riskPct) || 2));
    const isLong = String(p.direction || 'LONG').toUpperCase() === 'LONG';

    const entry = Number(p.entry) || 0;
    const sl = Number(p.sl) || 0;
    const tp1 = Number(p.tp1) || 0;
    const tpFinal = Number(p.tpFinal) || 0;

    if (entry <= 0 || sl <= 0 || Math.abs(entry - sl) === 0) {
      return {
        stopDistPct: 0, riskUsdt: 0, notionalUsdt: 0, qtyCoin: 0,
        requiredMarginUsdt: 0, estLossSlUsdt: 0, estProfitTp1Usdt: 0,
        estProfitTpFinalUsdt: 0, estLiqPrice: 0, liqWarning: false
      };
    }

    const stopDist = Math.abs(entry - sl);
    const stopDistPct = (stopDist / entry) * 100;
    const riskUsdt = marginUsdt * (riskPct / 100);

    // Raw position size based on risk budget, capped at max buying power (margin * leverage)
    const maxNotional = marginUsdt * leverage;
    const idealNotional = riskUsdt / (stopDist / entry);
    const notionalUsdt = Math.min(idealNotional, maxNotional);
    const qtyCoin = notionalUsdt / entry;
    const requiredMarginUsdt = notionalUsdt / leverage;

    const estLossSlUsdt = qtyCoin * stopDist;
    const estProfitTp1Usdt = qtyCoin * Math.abs(tp1 - entry);
    const estProfitTpFinalUsdt = qtyCoin * Math.abs(tpFinal - entry);

    // Approximate isolated liquidation price (including ~0.4% maintenance margin factor)
    const maintFactor = 0.004;
    const liqDistFrac = Math.max(0.002, (1 / leverage) - maintFactor);
    const estLiqPrice = isLong
      ? Math.max(0, entry * (1 - liqDistFrac))
      : entry * (1 + liqDistFrac);

    const liqWarning = isLong ? sl <= estLiqPrice : sl >= estLiqPrice;

    return {
      stopDistPct,
      riskUsdt,
      notionalUsdt,
      qtyCoin,
      requiredMarginUsdt,
      estLossSlUsdt,
      estProfitTp1Usdt,
      estProfitTpFinalUsdt,
      estLiqPrice,
      liqWarning,
      isCappedByLeverage: idealNotional > maxNotional
    };
  }

  // =========================================================================
  // 9. HARCHECK FLOATING POSITION & HEDGE AUDIT ENGINE
  // =========================================================================
  function calcFloatingPositionMetrics(pos, liveMark) {
    const p = pos || {};
    const isLong = String(p.dir || 'LONG').toUpperCase() === 'LONG';
    const entry = Number(p.entry) || 0;
    const mark = Number(liveMark) > 0 ? Number(liveMark) : (Number(p.markPrice) > 0 ? Number(p.markPrice) : entry);
    const sizeCoin = Math.max(0, Number(p.size) || 0);
    const lev = Math.max(1, Number(p.lev) || 1);
    const liqPrice = Number(p.liqPrice) > 0 ? Number(p.liqPrice) : null;
    const tp = Number(p.tp) > 0 ? Number(p.tp) : null;
    const sl = Number(p.sl) > 0 ? Number(p.sl) : null;

    if (entry <= 0 || mark <= 0) {
      return {
        entry, mark, sizeCoin, lev, rawPct: 0, roiPct: 0,
        pnlUsdt: null, isProfit: false,
        distToLiqPct: null, distToTpPct: null, distToSlPct: null
      };
    }

    const rawPct = isLong
      ? ((mark - entry) / entry) * 100
      : ((entry - mark) / entry) * 100;
    const roiPct = rawPct * lev;

    let pnlUsdt = null;
    const syncedMark = Number(p.markPrice) || 0;
    const markMatchesSynced = p.source === 'binance' && syncedMark > 0 && Math.abs(mark - syncedMark) / syncedMark < 0.0005;
    if (markMatchesSynced && p.pnlUsdt !== null && p.pnlUsdt !== undefined && isFinite(Number(p.pnlUsdt))) {
      pnlUsdt = Number(p.pnlUsdt);
    } else if (sizeCoin > 0) {
      pnlUsdt = sizeCoin * (isLong ? (mark - entry) : (entry - mark));
    }

    const isProfit = pnlUsdt !== null ? pnlUsdt >= 0 : rawPct >= 0;
    const distToLiqPct = liqPrice ? (Math.abs(mark - liqPrice) / mark) * 100 : null;
    const distToTpPct = tp ? (Math.abs(tp - mark) / mark) * 100 : null;
    const distToSlPct = sl ? (Math.abs(mark - sl) / mark) * 100 : null;

    return {
      entry,
      mark,
      sizeCoin,
      lev,
      rawPct,
      roiPct,
      pnlUsdt,
      isProfit,
      distToLiqPct,
      distToTpPct,
      distToSlPct
    };
  }

  function generateLocalPositionAudit(pos, metrics, options = {}) {
    const p = pos || {};
    const m = metrics || {};
    const isLong = String(p.dir || 'LONG').toUpperCase() === 'LONG';
    const dir = isLong ? 'LONG' : 'SHORT';
    const switchSide = isLong ? 'SHORT' : 'LONG';
    const hasOppositeHedge = Boolean(options.hasOppositeHedge);

    const mark = Number(m.mark) || Number(p.markPrice) || Number(p.entry) || 100;
    const flt = calcFloatingPositionMetrics(p, mark);

    const fallbackTf = {
      close: mark, ema7: mark, ema25: mark, ema99: mark,
      emaTrend: 'MIXED', ema7SlopePct: 0, atrPct: 0.6,
      macdHist: 0, macdSlope: 0, volRatio: 1,
      obvTrend: 'ACCUM', rsi6: 50, rsi14: 50, rsi24: 50,
      rsiDivergence: 'NONE', recentHigh24: mark * 1.015, recentLow24: mark * 0.985
    };
    const s5 = (m.tfStats && m.tfStats['5m']) || fallbackTf;
    const s15 = (m.tfStats && m.tfStats['15m']) || s5;
    const s30 = (m.tfStats && m.tfStats['30m']) || s15;
    const s1h = (m.tfStats && m.tfStats['1h']) || s30;

    // Score 4-TF trend direction
    let bullScore = 0;
    let bearScore = 0;
    SCALPER_TFS.forEach(tf => {
      const s = m.tfStats && m.tfStats[tf];
      if (!s) return;
      const w = tf === '1h' ? 3.0 : tf === '30m' ? 2.5 : tf === '15m' ? 1.8 : 1.2;
      if (s.emaTrend === 'BULL_STACK') bullScore += w;
      else if (s.emaTrend === 'BEAR_STACK') bearScore += w;
      else if (s.close >= s.ema25) bullScore += w * 0.45;
      else bearScore += w * 0.45;

      if (s.ema7SlopePct > 0.06) bullScore += 0.6;
      else if (s.ema7SlopePct < -0.06) bearScore += 0.6;
      if (s.macdHist > 0) bullScore += 0.65;
      else if (s.macdHist < 0) bearScore += 0.65;
      if (s.obvTrend === 'ACCUM') bullScore += 0.8;
      else bearScore += 0.8;
      if (s.rsiDivergence === 'BULLISH_DIV') bullScore += 1.4;
      else if (s.rsiDivergence === 'BEARISH_DIV') bearScore += 1.4;
    });

    const totalScore = Math.max(1, bullScore + bearScore);
    const isMarketBull = bullScore >= bearScore;
    const dominance = Math.abs(bullScore - bearScore) / totalScore;
    const trendStatus = dominance < 0.14 ? 'SIDEWAYS' : (isMarketBull ? 'BULLISH' : 'BEARISH');
    const aligned = isLong ? isMarketBull : !isMarketBull;
    const isStrongFlip = !aligned && dominance >= 0.34;

    const exhaustionAgainstPos = isLong
      ? (s15.rsi6 >= 70 || s30.rsi14 >= 68 || s15.rsiDivergence === 'BEARISH_DIV' || s30.rsiDivergence === 'BEARISH_DIV' || s15.macdSlope < 0)
      : (s15.rsi6 <= 30 || s30.rsi14 <= 32 || s15.rsiDivergence === 'BULLISH_DIV' || s30.rsiDivergence === 'BULLISH_DIV' || s15.macdSlope > 0);

    const atrPct = Math.max(0.35, Math.min(2.8, (s15.atrPct || 0.5) * 0.65 + (s5.atrPct || 0.45) * 0.35));
    const atrDist = mark * (atrPct / 100);

    const lockSlPrice = isLong
      ? Math.max(flt.entry * 1.001, mark - atrDist * 0.85)
      : Math.min(flt.entry * 0.999, mark + atrDist * 0.85);
    const trailingSlPrice = isLong
      ? Math.min(mark - atrDist * 1.05, Math.max(s15.ema25, s15.recentLow24, flt.entry * 1.0005))
      : Math.max(mark + atrDist * 1.05, Math.min(s15.ema25, s15.recentHigh24, flt.entry * 0.9995));
    const defensiveSlPrice = isLong
      ? Math.min(mark - atrDist * 1.1, s15.ema99, s15.recentLow24)
      : Math.max(mark + atrDist * 1.1, s15.ema99, s15.recentHigh24);

    const nearTpPrice = isLong
      ? Math.max(mark + atrDist * 0.6, s15.recentHigh24)
      : Math.min(mark - atrDist * 0.6, s15.recentLow24);
    const stretchTpPrice = isLong
      ? Math.max(s30.recentHigh24, s1h.recentHigh24, mark + atrDist * 1.8)
      : Math.min(s30.recentLow24, s1h.recentLow24, mark - atrDist * 1.8);

    const hedgeTriggerPrice = isLong
      ? Math.min(mark * 0.997, s15.ema25)
      : Math.max(mark * 1.003, s15.ema25);

    const retestWaitLevel = isLong
      ? Math.min(s15.recentLow24, s30.recentLow24, mark - atrDist * 0.9)
      : Math.max(s15.recentHigh24, s30.recentHigh24, mark + atrDist * 0.9);

    let verdict, verdictTone, healthScore, ringkasan, rekomendasiSl, rekomendasiTp, aksiKonkret, hedgeNote = '';

    if (flt.isProfit) {
      if (aligned && !exhaustionAgainstPos && trendStatus !== 'SIDEWAYS') {
        verdict = 'HOLD / TRAILING PROFIT';
        verdictTone = 'green';
        healthScore = Math.round(Math.min(92, Math.max(72, 74 + dominance * 22)));
        ringkasan = `Posisi ${dir} sedang PROFIT dan tren 4-TF (${trendStatus}) masih kuat mendukung. Jangan buru-buru tutup semua — biarkan profit berjalan dengan trailing SL di ${formatPrice(trailingSlPrice)}.`;
        rekomendasiSl = `${formatPrice(trailingSlPrice)} (Trailing Profit Lock / di atas BEP ${formatPrice(flt.entry)})`;
        rekomendasiTp = `${formatPrice(stretchTpPrice)} (area Swing / likuiditas 30M–1H)`;
        aksiKonkret = [
          `JANGAN close 100% sekarang — struktur tren ${trendStatus} masih utuh.`,
          `Geser SL pengaman ke ${formatPrice(trailingSlPrice)} supaya profit tidak berubah jadi minus.`,
          `Target lanjutan/TP penuh di ${formatPrice(stretchTpPrice)} (ambil parsial 30% dulu di ${formatPrice(nearTpPrice)} bila mulai ragu).`
        ];
        if (hasOppositeHedge) {
          hedgeNote = `⚖️ Terdeteksi Hedge: Jangan tutup kaki ${dir} yang profit terlalu cepat selama tren ${trendStatus} masih kuat, agar kaki ${switchSide} tidak makin tertekan.`;
        }
      } else {
        verdict = isLong ? 'KUNCI PROFIT / TURUNKAN TP' : 'KUNCI PROFIT / NAIKKAN TP';
        verdictTone = 'gold';
        healthScore = Math.round(Math.min(72, Math.max(52, 62 - dominance * 12)));
        ringkasan = `Posisi ${dir} sudah PROFIT, tapi momentum 4-TF mulai melemah / rawan koreksi (${trendStatus}). Amankan sebagian profit dan ${isLong ? 'turunkan' : 'naikkan'} target TP agar profit tidak berbalik jadi minus.`;
        rekomendasiSl = `${formatPrice(lockSlPrice)} (Kunci profit di atas/bawah BEP ${formatPrice(flt.entry)})`;
        rekomendasiTp = `${formatPrice(nearTpPrice)} (${isLong ? 'turunkan' : 'naikkan'} TP mendekati harga Mark ${formatPrice(mark)})`;
        aksiKonkret = [
          `Ambil profit parsial 30%–50% sekarang di sekitar ${formatPrice(mark)}.`,
          `Geser SL sisa posisi ke ${formatPrice(lockSlPrice)} untuk mengunci profit (anti balik minus).`,
          `${isLong ? 'Turunkan' : 'Naikkan'} TP ke area ${formatPrice(nearTpPrice)} agar cepat terealisasi sebelum tren berbalik.`
        ];
        if (hasOppositeHedge) {
          hedgeNote = `⚖️ Terdeteksi Hedge: Karena momentum mulai melemah, aman ambil 30%–50% profit ${dir} di ${formatPrice(mark)} untuk cicil kurangi beban kaki ${switchSide} — sisanya tetap jaga pakai SL ${formatPrice(lockSlPrice)}.`;
        }
      }
    } else if (hasOppositeHedge) {
      if (!aligned || isStrongFlip) {
        verdict = 'TAHAN HEDGE / JANGAN BUKA TAMENG';
        verdictTone = 'gold';
        healthScore = Math.round(Math.max(32, Math.min(55, 48 - dominance * 18)));
        ringkasan = `Posisi ${dir} sedang minus dan tren 4-TF masih melawan (${trendStatus}). Karena kamu punya posisi Hedge (${switchSide}), TAHAN dulu — jangan tutup kaki ${switchSide} sebelum muncul konfirmasi balik arah di ${formatPrice(retestWaitLevel)}.`;
        rekomendasiSl = `Gunakan kaki Hedge ${switchSide} sebagai tameng (level pantau kritis ${formatPrice(defensiveSlPrice)})`;
        rekomendasiTp = `${formatPrice(flt.entry)} (titik BEP rata-rata setelah recovery)`;
        aksiKonkret = [
          `JANGAN tambah ukuran ${dir} di tengah momentum ${trendStatus} yang masih kuat.`,
          `Biarkan kaki Hedge ${switchSide} tetap terbuka sampai harga menguji ${formatPrice(retestWaitLevel)}.`,
          `Baru cicil tutup sebagian ${switchSide} saat RSI 15M/30M menunjukkan pelemahan atau divergensi di dekat ${formatPrice(retestWaitLevel)}.`
        ];
        hedgeNote = `⚖️ Strategi Hedge aktif (${p.symbol} LONG + SHORT): Prioritas utama adalah menjaga jarak likuidasi tetap aman dan tidak membuka tameng terlalu cepat.`;
      } else {
        verdict = 'SIAP CICIL RECOVERY';
        verdictTone = 'green';
        healthScore = 64;
        ringkasan = `Tren 4-TF mulai berpihak kembali ke posisi ${dir} (${trendStatus}). Kamu bisa mulai menyiapkan skenario recovery bertahap saat harga bertahan di ${formatPrice(mark)}.`;
        rekomendasiSl = `${formatPrice(defensiveSlPrice)} (invalidasi pemulihan tren)`;
        rekomendasiTp = `${formatPrice(flt.entry)} (target BEP) / ${formatPrice(nearTpPrice)}`;
        aksiKonkret = [
          `Pantau penutupan candle 15M di ${isLong ? 'atas' : 'bawah'} ${formatPrice(s15.ema25)} sebagai konfirmasi lanjut.`,
          `Ambil profit bertahap kaki ${switchSide} (30%–50%) hanya jika tren ${trendStatus} bertahan.`,
          `Pasang batas pengaman ketat di ${formatPrice(defensiveSlPrice)} bila pemulihan gagal.`
        ];
        hedgeNote = `⚖️ Recovery Hedge: Tutup bertahap kaki yang sudah profit, hindari menutup 100% sekaligus tanpa SL pengaman.`;
      }
    } else if (aligned) {
      verdict = 'HOLD & PANTAU PEMULIHAN';
      verdictTone = 'green';
      healthScore = Math.round(Math.min(74, Math.max(55, 58 + dominance * 18)));
      ringkasan = `Posisi ${dir} masih floating minus, tetapi struktur 4-TF (${trendStatus}) masih sejalan untuk pemulihan menuju entry ${formatPrice(flt.entry)}.`;
      rekomendasiSl = `${formatPrice(defensiveSlPrice)} (di luar EMA99 / Swing 15M)`;
      rekomendasiTp = `${formatPrice(flt.entry)} (BEP) / ${formatPrice(nearTpPrice)}`;
      aksiKonkret = [
        `Pertahankan posisi ${dir} dengan SL pengaman di ${formatPrice(defensiveSlPrice)}.`,
        `Target pemulihan awal di BEP ${formatPrice(flt.entry)} (kurangi porsi bila tertolak).`,
        `Jika candle 15M close menembus ${formatPrice(defensiveSlPrice)}, segera batasi risiko atau siapkan Hedge ${switchSide}.`
      ];
    } else if (isStrongFlip) {
      verdict = `CUT LOSS / HEDGE ${switchSide} SEKARANG`;
      verdictTone = 'red';
      healthScore = Math.round(Math.max(18, Math.min(36, 36 - dominance * 20)));
      ringkasan = `PERINGATAN: Tren 4-TF berbalik kuat menjadi ${trendStatus} melawan posisi ${dir} kamu (Mark ${formatPrice(mark)}). Tanpa SL ketat atau Hedge, floating minus berisiko makin dalam.`;
      rekomendasiSl = `${formatPrice(defensiveSlPrice)} (batas darurat anti-liq)`;
      rekomendasiTp = `${formatPrice(flt.entry)} (tunda sampai tren berbalik)`;
      aksiKonkret = [
        `Pasang SL darurat di ${formatPrice(defensiveSlPrice)} agar risiko terkunci.`,
        `Tren 4-TF terkonfirmasi berbalik menjadi ${switchSide} (Mark ${formatPrice(mark)}).`,
        `Pertimbangkan cut sebagian atau buka Hedge ${switchSide} di dekat ${formatPrice(mark)} agar minus ${dir} tidak makin melebar.`
      ];
    } else {
      verdict = `GESER SL KETAT / SIAP HEDGE`;
      verdictTone = 'gold';
      healthScore = 44;
      ringkasan = `Tren 4-TF melemah melawan posisi ${dir} (${trendStatus}), namun belum flip ekstrem. Amankan risiko di ${formatPrice(defensiveSlPrice)} dan siapkan order jaga-jaga.`;
      rekomendasiSl = `${formatPrice(defensiveSlPrice)} (batas invalidasi 15M)`;
      rekomendasiTp = `${formatPrice(flt.entry)} (BEP terdekat)`;
      aksiKonkret = [
        `Pasang SL ketat di ${formatPrice(defensiveSlPrice)}.`,
        `Jika candle 15M close menembus ${formatPrice(defensiveSlPrice)}, segera tutup sebagian atau Hedge ${switchSide}.`,
        `Order jaga-jaga ${switchSide} dapat disiapkan di sekitar ${formatPrice(hedgeTriggerPrice)}.`
      ];
    }

    const liqWarn = flt.distToLiqPct !== null && flt.distToLiqPct < 6
      ? `PERINGATAN LIKUIDASI: Jarak Mark ke Liq hanya ${flt.distToLiqPct.toFixed(2)}% ($${formatPrice(p.liqPrice)})!`
      : 'Disiplin manajemen risiko: gunakan ukuran posisi yang aman terhadap jarak likuidasi.';

    return {
      symbol: String(p.symbol || m.sym || '').toUpperCase(),
      dir,
      entry: flt.entry,
      size: flt.sizeCoin,
      lev: flt.lev,
      markPrice: mark,
      flt,
      verdict,
      verdictTone,
      healthScore,
      trendStatus,
      ringkasan,
      analisa4Tf: [
        `TF 5M & 15M: Mark ${formatPrice(mark)} vs EMA25(15M) ${formatPrice(s15.ema25)} & EMA99(15M) ${formatPrice(s15.ema99)}. RSI(6/14) 15M: ${Number(s15.rsi6).toFixed(1)}/${Number(s15.rsi14).toFixed(1)} (${s15.rsiDivergence}).`,
        `TF 30M & 1H: 30M ${s30.emaTrend}, 1H ${s1h.emaTrend} (EMA99 1H: ${formatPrice(s1h.ema99)}). RSI(14) 1H: ${Number(s1h.rsi14).toFixed(1)}.`,
        `Momentum & Flow: Vol 15M ${Number(s15.volRatio).toFixed(2)}xMA5, OBV ${s15.obvTrend}, ATR efektif ~${atrPct.toFixed(2)}%.`
      ],
      rekomendasiSl,
      rekomendasiTp,
      aksiKonkret,
      peringatan: liqWarn,
      hedgeNote,
      source: 'local'
    };
  }

  function validatePositionAudit(aiRaw, fallbackLocal) {
    const raw = aiRaw && typeof aiRaw === 'object' ? aiRaw : {};
    const base = fallbackLocal;

    const pickStr = (v, fb) => {
      const s = typeof v === 'string' ? v.trim() : '';
      return s.length > 0 ? s : fb;
    };
    const pickArr = (v, fb) => {
      if (Array.isArray(v)) {
        const cleaned = v.map(x => String(x || '').trim()).filter(Boolean);
        if (cleaned.length > 0) return cleaned;
      }
      return fb;
    };

    const rawScore = Number(raw.healthScore);
    const healthScore = isFinite(rawScore)
      ? Math.round(Math.max(10, Math.min(95, rawScore)))
      : base.healthScore;

    const trendRaw = String(raw.trendStatus || base.trendStatus || 'SIDEWAYS').toUpperCase();
    const trendStatus = trendRaw.includes('BULL') ? 'BULLISH' : trendRaw.includes('BEAR') ? 'BEARISH' : 'SIDEWAYS';

    const verdictTone = healthScore >= 68 ? 'green' : healthScore >= 45 ? 'gold' : 'red';

    return {
      ...base,
      verdict: pickStr(raw.verdict, base.verdict),
      verdictTone,
      healthScore,
      trendStatus,
      ringkasan: pickStr(raw.ringkasan, base.ringkasan),
      analisa4Tf: pickArr(raw.analisa4Tf, base.analisa4Tf),
      rekomendasiSl: pickStr(raw.rekomendasiSl, base.rekomendasiSl),
      rekomendasiTp: pickStr(raw.rekomendasiTp, base.rekomendasiTp),
      aksiKonkret: pickArr(raw.aksiKonkret, base.aksiKonkret),
      peringatan: pickStr(raw.peringatan, base.peringatan),
      hedgeNote: pickStr(raw.hedgeNote, base.hedgeNote),
      source: 'ai'
    };
  }

  // =========================================================================
  // 10. EXECUTION SPLIT (MARKET VS LIMIT) & CANDLE HISTORY AUDITOR
  // =========================================================================
  function calcExecutionSplit(params = {}) {
    const isLong = String(params.direction || 'LONG').toUpperCase() === 'LONG';
    const conf = Math.round(Number(params.confidence) || 0);
    const livePrice = Number(params.livePrice);
    const entry = Number(params.entry);
    const sl = Number(params.sl) || 0;
    const tp1 = Number(params.tp1) || 0;

    if (!isFinite(livePrice) || !isFinite(entry) || entry <= 0 || livePrice <= 0) {
      return {
        marketPct: 0,
        limitPct: 100,
        tone: 'yellow',
        badge: '0% MARKET / 100% LIMIT',
        label: '0% Market / 100% Limit',
        reason: 'Harga live belum tersedia — siapkan Limit Order sesuai angka Entry.',
        absDiffPct: 0,
        priceRelation: 'unknown'
      };
    }

    const diffPct = ((livePrice - entry) / entry) * 100;
    const absDiffPct = Math.abs(diffPct);

    if ((isLong && sl > 0 && livePrice <= sl) || (!isLong && sl > 0 && livePrice >= sl)) {
      return {
        marketPct: 0,
        limitPct: 0,
        tone: 'red',
        badge: 'INVALID (LEWAT SL)',
        label: 'Tunda — Harga Sudah Lewat SL',
        reason: 'Harga live sudah menembus batas Stop Loss. Jangan eksekusi setup ini.',
        absDiffPct,
        priceRelation: 'past_sl'
      };
    }

    if (conf < 65) {
      return {
        marketPct: 0,
        limitPct: 0,
        tone: 'red',
        badge: 'TUNDA ENTRY (SKIP)',
        label: 'Tunda Entry — Skor < 65% (SKIP)',
        reason: 'Konfluensi 4-TF masih lemah/choppy. Jangan masuk Market maupun Limit.',
        absDiffPct,
        priceRelation: 'skip'
      };
    }

    if ((isLong && tp1 > 0 && livePrice >= tp1) || (!isLong && tp1 > 0 && livePrice <= tp1)) {
      return {
        marketPct: 0,
        limitPct: 100,
        tone: 'red',
        badge: '0% MARKET / 100% LIMIT',
        label: '0% Market / 100% Limit (Sudah Lewat TP1)',
        reason: 'Harga sudah melewati area TP1. Jangan kejar harga — tunggu pullback ke Entry atau cari setup baru.',
        absDiffPct,
        priceRelation: 'past_tp1'
      };
    }

    const isFavorablePrice = isLong ? (livePrice <= entry) : (livePrice >= entry);
    if (isFavorablePrice) {
      if (conf >= 80) {
        return {
          marketPct: 70,
          limitPct: 30,
          tone: 'green',
          badge: '70% MARKET / 30% LIMIT',
          label: '70% Market / 30% Limit',
          reason: 'Harga sudah di zona Entry (atau lebih baik) & skor ≥80% — aman masuk porsi utama, sisanya limit.',
          absDiffPct,
          priceRelation: 'favorable'
        };
      }
      return {
        marketPct: 50,
        limitPct: 50,
        tone: 'yellow',
        badge: '50% MARKET / 50% LIMIT',
        label: '50% Market / 50% Limit',
        reason: 'Harga di zona Entry, tapi skor 65–79% — cicil bertahap dengan risiko dikurangi 50%.',
        absDiffPct,
        priceRelation: 'favorable'
      };
    }

    // Price moving away from Entry toward TP
    if (absDiffPct <= 0.20) {
      if (conf >= 80) {
        return {
          marketPct: 70,
          limitPct: 30,
          tone: 'green',
          badge: '70% MARKET / 30% LIMIT',
          label: '70% Market / 30% Limit',
          reason: 'Selisih ke Entry masih tipis (≤0.20%) & skor ≥80% — boleh masuk mayoritas Market, sisa Limit.',
          absDiffPct,
          priceRelation: 'near'
        };
      }
      return {
        marketPct: 40,
        limitPct: 60,
        tone: 'yellow',
        badge: '40% MARKET / 60% LIMIT',
        label: '40% Market / 60% Limit',
        reason: 'Dekat Entry (≤0.20%), skor 65–79% — cicil kecil Market, mayoritas tunggu Limit agar R:R lebih rapi.',
        absDiffPct,
        priceRelation: 'near'
      };
    }

    if (absDiffPct <= 0.55) {
      if (conf >= 80) {
        return {
          marketPct: 30,
          limitPct: 70,
          tone: 'yellow',
          badge: '30% MARKET / 70% LIMIT',
          label: '30% Market / 70% Limit',
          reason: 'Harga mulai menjauh dari Entry — boleh cicil 30% Market, sisanya wajib pasang Limit pullback.',
          absDiffPct,
          priceRelation: 'moderate'
        };
      }
      return {
        marketPct: 20,
        limitPct: 80,
        tone: 'yellow',
        badge: '20% MARKET / 80% LIMIT',
        label: '20% Market / 80% Limit',
        reason: 'Harga menjauh & skor belum ≥80% — utamakan Limit di Entry supaya jarak SL tidak melebar.',
        absDiffPct,
        priceRelation: 'moderate'
      };
    }

    return {
      marketPct: 0,
      limitPct: 100,
      tone: 'red',
      badge: '0% MARKET / 100% LIMIT',
      label: '0% Market / 100% Limit',
      reason: 'Harga sudah lari jauh (>0.55% dari Entry). Jangan kejar harga (FOMO) agar SL tidak melebar — wajib tunggu Limit.',
      absDiffPct,
      priceRelation: 'far'
    };
  }

  function evaluateSignalAgainstCandles(item, candles, nowMs = Date.now(), expiryMs = 90 * 60 * 1000) {
    if (!item || item.status === 'SKIP' || Number(item.confidence) < 65) {
      return {
        status: 'SKIP',
        entryFilled: false,
        auditNote: 'Sinyal SKIP (<65%) tidak dihitung ke winrate'
      };
    }

    const isLong = String(item.direction || '').toUpperCase() === 'LONG';
    const ts = Number(item.timestamp) || 0;
    const entry = Number(item.entry);
    const sl = Number(item.sl);
    const tp1 = Number(item.tp1);
    const tpFinal = Number(item.tpFinal);
    const createdPrice = Number(item.createdPrice) || 0;

    if (!isFinite(entry) || !isFinite(sl) || !isFinite(tp1) || !isFinite(tpFinal)) {
      return {
        status: item.status || 'ACTIVE',
        entryFilled: Boolean(item.entryFilled),
        auditNote: 'Data level sinyal tidak lengkap'
      };
    }

    const relevant = (Array.isArray(candles) ? candles : [])
      .filter(c => c && isFinite(c.openTime) && isFinite(c.closeTime) && c.closeTime > ts)
      .sort((a, b) => a.openTime - b.openTime);

    let entryFilled = Boolean(item.entryFilled || item.status === 'TP1');
    if (!entryFilled && createdPrice > 0 && Math.abs((createdPrice - entry) / entry) * 100 <= 0.20) {
      entryFilled = true;
    }

    let fillIdx = entryFilled ? 0 : -1;
    if (!entryFilled) {
      for (let i = 0; i < relevant.length; i++) {
        const c = relevant[i];
        if (c.openTime > ts + expiryMs) break;
        const touched = isLong ? c.low <= entry : c.high >= entry;
        if (touched) {
          entryFilled = true;
          fillIdx = i;
          break;
        }
      }
    }

    let hitTp1 = item.status === 'TP1';
    if (entryFilled && fillIdx >= 0) {
      for (let i = fillIdx; i < relevant.length; i++) {
        const c = relevant[i];
        if (isLong) {
          if (c.low <= sl) {
            return {
              status: hitTp1 ? 'TP1' : 'SL',
              entryFilled: true,
              hitTime: c.closeTime,
              auditNote: hitTp1 ? 'Sudah TP1 lalu kembali ke SL/BEP' : 'Menyentuh Stop Loss'
            };
          }
          if (c.high >= tpFinal) {
            return {
              status: 'TP_FINAL',
              entryFilled: true,
              hitTime: c.closeTime,
              auditNote: 'Menyentuh TP Final'
            };
          }
          if (c.high >= tp1) hitTp1 = true;
        } else {
          if (c.high >= sl) {
            return {
              status: hitTp1 ? 'TP1' : 'SL',
              entryFilled: true,
              hitTime: c.closeTime,
              auditNote: hitTp1 ? 'Sudah TP1 lalu kembali ke SL/BEP' : 'Menyentuh Stop Loss'
            };
          }
          if (c.low <= tpFinal) {
            return {
              status: 'TP_FINAL',
              entryFilled: true,
              hitTime: c.closeTime,
              auditNote: 'Menyentuh TP Final'
            };
          }
          if (c.low <= tp1) hitTp1 = true;
        }
      }
    }

    if (hitTp1) {
      return {
        status: 'TP1',
        entryFilled: true,
        auditNote: 'Sudah kena TP1 (menuju TP Final)'
      };
    }
    if (entryFilled) {
      return {
        status: 'ACTIVE',
        entryFilled: true,
        auditNote: 'Entry terjemput — posisi sedang berjalan'
      };
    }
    if (nowMs - ts > expiryMs) {
      return {
        status: 'EXPIRED',
        entryFilled: false,
        auditNote: 'Harga tidak menjemput Entry dalam 90 menit'
      };
    }
    return {
      status: 'ACTIVE',
      entryFilled: false,
      auditNote: 'Menunggu harga menjemput Limit Entry'
    };
  }

  return {
    SCALPER_TFS,
    VISIBLE_CANDLES,
    FETCH_CANDLES,
    TF_MS_MAP,
    escapeHtml,
    formatPrice,
    formatCompactNumber,
    parseNumericPrice,
    getSessionWindowMs,
    getAssetVolatilityProfile,
    getConfidenceTier,
    calcEMA,
    calcSMA,
    calcOBV,
    calcRSI,
    calcATR,
    calcMACD,
    detectRsiDivergence,
    computeTimeframeData,
    collectTelemetryMetrics,
    buildTechnicalSnapshotSummary,
    calibrateSignalLevels,
    buildRiskRewardStrings,
    generateFullLocalMastercall,
    validateAndSanitizeMastercall,
    calcPositionSizing,
    calcFloatingPositionMetrics,
    generateLocalPositionAudit,
    validatePositionAudit,
    calcExecutionSplit,
    evaluateSignalAgainstCandles
  };
});
