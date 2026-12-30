(function (root) {
  'use strict';

  const Q = root.HarCriptQuant;
  const TF_LABELS = {
    '5m': '5mnt',
    '15m': '15mnt',
    '30m': '30mnt',
    '1h': '1jam'
  };

  function formatWibShort(ms) {
    try {
      const d = new Date(ms);
      const dateStr = new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: '2-digit'
      }).format(d);
      const timeStr = new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(d).replace(/\./g, ':');
      return `${dateStr} ${timeStr} WIB`;
    } catch (e) {
      return '--:--';
    }
  }

  function renderBinanceChartToCanvas(canvas, tf, tfData, options = {}) {
    if (!canvas || !tfData || !Array.isArray(tfData.candles) || tfData.candles.length === 0) return;

    const isCompact = Boolean(options.compact);
    const dpr = isCompact ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const parentW = canvas.parentElement ? canvas.parentElement.clientWidth : 0;
    const width = Math.max(300, options.width || canvas.clientWidth || parentW || 360);
    const height = Math.max(250, options.height || canvas.clientHeight || 420);

    if (!isCompact) {
      const targetW = Math.floor(width * dpr);
      const targetH = Math.floor(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const BG = '#161A1E';
    const GRID = '#22272E';
    const BORDER = '#2B3139';
    const TEXT_AXIS = '#EAECEF';
    const TEXT_BRIGHT = '#FFFFFF';
    const GREEN = '#0ECB81';
    const RED = '#F6465D';
    const YELLOW = '#FCD535';
    const MAGENTA = '#E84393';
    const PURPLE = '#A855F7';
    const CYAN = '#00CEC9';
    const ORANGE = '#FF9F1C';

    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, width, height);

    const rightAxisW = isCompact ? 56 : 76;
    const plotW = Math.max(140, width - rightAxisW);

    const mainTop = 0;
    const mainH = Math.floor(height * 0.56);
    const volTop = mainTop + mainH;
    const volH = Math.floor(height * 0.15);
    const obvTop = volTop + volH;
    const obvH = Math.floor(height * 0.14);
    const rsiTop = obvTop + obvH;
    const rsiH = height - rsiTop;

    const smallFont = isCompact ? 8.5 : 10;
    ctx.font = `600 ${smallFont}px "JetBrains Mono", monospace`;
    ctx.textBaseline = 'middle';

    const candles = tfData.candles;
    const count = candles.length;
    const slotW = plotW / count;
    const bodyW = Math.max(1.5, Math.min(slotW * 0.72, 7.2));

    // Store layout metrics on canvas for crosshair hit-testing
    canvas._hcLayout = { plotW, rightAxisW, mainTop, mainH, volTop, volH, obvTop, obvH, rsiTop, rsiH, count, slotW, height };

    // Grid lines
    ctx.strokeStyle = GRID;
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      const gx = Math.round((plotW / 5) * i) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
    }
    for (let i = 1; i <= 4; i++) {
      const gy = Math.round(mainTop + (mainH / 5) * i) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(plotW, gy);
      ctx.stroke();
    }

    // Pane dividers
    ctx.strokeStyle = BORDER;
    [volTop, obvTop, rsiTop].forEach(yPos => {
      ctx.beginPath();
      ctx.moveTo(0, Math.round(yPos) + 0.5);
      ctx.lineTo(width, Math.round(yPos) + 0.5);
      ctx.stroke();
    });
    ctx.beginPath();
    ctx.moveTo(Math.round(plotW) + 0.5, 0);
    ctx.lineTo(Math.round(plotW) + 0.5, height);
    ctx.stroke();

    // Price scale calculation
    let minPrice = Infinity;
    let maxPrice = -Infinity;
    let swingHighIdx = 0;
    let swingLowIdx = 0;

    for (let i = 0; i < count; i++) {
      const c = candles[i];
      if (c.high > maxPrice) {
        maxPrice = c.high;
        swingHighIdx = i;
      }
      if (c.low < minPrice) {
        minPrice = c.low;
        swingLowIdx = i;
      }
      [tfData.ema7[i], tfData.ema25[i], tfData.ema99[i]].forEach(v => {
        if (v !== null && v !== undefined && isFinite(v)) {
          if (v > maxPrice) maxPrice = v;
          if (v < minPrice) minPrice = v;
        }
      });
    }

    const lastCandle = candles[count - 1];
    const ticker = options.ticker || {};
    const liveLast = Number(ticker.lastPrice) || lastCandle.close;
    const liveMark = Number(ticker.markPrice) || liveLast;

    if (liveLast > maxPrice) maxPrice = liveLast;
    if (liveLast < minPrice) minPrice = liveLast;

    const candleSpan = Math.max(maxPrice - minPrice, maxPrice * 0.0005, 1e-8);

    // Optionally gently expand scale to fit signal overlay levels (up to 2x candle span)
    const sig = options.showSignalOverlay && options.signalLevels ? options.signalLevels : null;
    if (sig && isFinite(sig.entry) && isFinite(sig.sl) && isFinite(sig.tpFinal)) {
      const sigPrices = [sig.entry, sig.sl, sig.tp1, sig.tpFinal].filter(v => isFinite(v) && v > 0);
      sigPrices.forEach(sp => {
        if (sp >= minPrice - candleSpan * 1.15 && sp <= maxPrice + candleSpan * 1.15) {
          if (sp > maxPrice) maxPrice = sp;
          if (sp < minPrice) minPrice = sp;
        }
      });
    }

    const rawRange = Math.max(maxPrice - minPrice, maxPrice * 0.0005, 1e-8);
    const scaleMax = maxPrice + rawRange * 0.14;
    const scaleMin = minPrice - rawRange * 0.13;
    const scaleSpan = scaleMax - scaleMin;
    const priceToY = p => mainTop + ((scaleMax - p) / scaleSpan) * mainH;

    // Right price ticks
    ctx.fillStyle = TEXT_AXIS;
    ctx.textAlign = 'left';
    for (let i = 1; i <= 4; i++) {
      const pTick = scaleMax - (scaleSpan / 5) * i;
      ctx.fillText(Q.formatPrice(pTick), plotW + 5, priceToY(pTick));
    }

    // Translucent Risk/Reward Zone Shading (behind candles)
    if (sig && isFinite(sig.entry) && isFinite(sig.sl) && isFinite(sig.tpFinal)) {
      const clampY = y => Math.max(mainTop + 18, Math.min(mainTop + mainH - 2, y));
      const yEntry = clampY(priceToY(sig.entry));
      const ySl = clampY(priceToY(sig.sl));
      const yTpFinal = clampY(priceToY(sig.tpFinal));

      // Risk Zone (Entry <-> SL)
      ctx.fillStyle = 'rgba(246, 70, 93, 0.10)';
      ctx.fillRect(0, Math.min(yEntry, ySl), plotW, Math.max(1, Math.abs(ySl - yEntry)));

      // Reward Zone (Entry <-> TP FINAL)
      ctx.fillStyle = 'rgba(14, 203, 129, 0.10)';
      ctx.fillRect(0, Math.min(yEntry, yTpFinal), plotW, Math.max(1, Math.abs(yTpFinal - yEntry)));
    }

    // Candlesticks
    for (let i = 0; i < count; i++) {
      const c = candles[i];
      const color = c.close >= c.open ? GREEN : RED;
      const cx = i * slotW + slotW * 0.5;
      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      const bTop = Math.min(yOpen, yClose);
      const bH = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(cx - bodyW / 2, bTop, bodyW, bH);
    }

    function drawSeriesLine(series, color, yMapper, lineW = 1.5) {
      if (!Array.isArray(series)) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = lineW;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < series.length; i++) {
        const val = series[i];
        if (val === null || val === undefined || isNaN(val) || !isFinite(val)) continue;
        const x = i * slotW + slotW * 0.5;
        const y = yMapper(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }

    drawSeriesLine(tfData.ema7, YELLOW, priceToY, 1.5);
    drawSeriesLine(tfData.ema25, MAGENTA, priceToY, 1.5);
    drawSeriesLine(tfData.ema99, PURPLE, priceToY, 1.6);

    // Swing High/Low callouts
    function drawSwingCallout(idx, priceVal, isHigh) {
      const xTip = idx * slotW + slotW * 0.5;
      const yTip = priceToY(priceVal);
      const label = `${isHigh ? 'H:' : 'L:'}${Q.formatPrice(priceVal)}`;
      ctx.font = `700 ${smallFont}px "JetBrains Mono", monospace`;

      const goLeft = idx > count * 0.62;
      const elbowX = goLeft ? xTip - 14 : xTip + 14;
      const elbowY = isHigh
        ? Math.max(mainTop + 25, yTip - 8)
        : Math.min(mainTop + mainH - 10, yTip + 8);

      ctx.strokeStyle = TEXT_BRIGHT;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(xTip, yTip);
      ctx.lineTo(elbowX, elbowY);
      ctx.lineTo(goLeft ? elbowX - 6 : elbowX + 6, elbowY);
      ctx.stroke();

      ctx.fillStyle = TEXT_BRIGHT;
      ctx.textAlign = goLeft ? 'right' : 'left';
      ctx.fillText(label, goLeft ? elbowX - 8 : elbowX + 8, elbowY);
    }

    drawSwingCallout(swingHighIdx, candles[swingHighIdx].high, true);
    drawSwingCallout(swingLowIdx, candles[swingLowIdx].low, false);

    function drawRightAxisBadge(yPos, text, bgColor, textColor = '#FFFFFF', tag = '') {
      const clampedY = Math.max(mainTop + 11, Math.min(mainTop + mainH - 10, yPos));
      const badgeH = isCompact ? 13 : 15;
      ctx.fillStyle = bgColor;
      ctx.fillRect(plotW + 1, clampedY - badgeH / 2, rightAxisW - 2, badgeH);

      ctx.fillStyle = textColor;
      ctx.font = `700 ${Math.max(8, smallFont - 0.5)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.fillText(text, plotW + 3.5, clampedY + 0.5);

      if (tag && !isCompact) {
        ctx.font = `800 9px "JetBrains Mono", monospace`;
        const tagW = ctx.measureText(tag).width + 8;
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(plotW - tagW - 2, clampedY - badgeH / 2, tagW, badgeH);
        ctx.strokeStyle = bgColor;
        ctx.lineWidth = 1;
        ctx.strokeRect(plotW - tagW - 2, clampedY - badgeH / 2, tagW, badgeH);
        ctx.fillStyle = bgColor === '#4A2906' ? ORANGE : (bgColor === YELLOW ? YELLOW : textColor);
        ctx.textAlign = 'left';
        ctx.fillText(tag, plotW - tagW + 2, clampedY + 0.5);
      }
    }

    // Active Signal Level Lines & Badges (Entry, SL, TP1, TP FINAL)
    if (sig && isFinite(sig.entry) && isFinite(sig.sl) && isFinite(sig.tpFinal)) {
      const levelDefs = [
        { key: 'SL', price: sig.sl, color: RED, textColor: '#FFFFFF' },
        { key: 'ENTRY', price: sig.entry, color: YELLOW, textColor: '#000000' },
        { key: 'TP1', price: sig.tp1, color: CYAN, textColor: '#000000' },
        { key: 'TPF', price: sig.tpFinal, color: GREEN, textColor: '#000000' }
      ];

      levelDefs.forEach(lvl => {
        if (!isFinite(lvl.price) || lvl.price <= 0) return;
        const rawY = priceToY(lvl.price);
        const outTop = rawY < mainTop + 14;
        const outBot = rawY > mainTop + mainH - 10;
        const yDraw = outTop ? mainTop + 16 : (outBot ? mainTop + mainH - 10 : rawY);
        const arrow = outTop ? '↑' : (outBot ? '↓' : '');

        if (!outTop && !outBot) {
          ctx.save();
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = lvl.color;
          ctx.lineWidth = lvl.key === 'ENTRY' ? 1.5 : 1.25;
          ctx.beginPath();
          ctx.moveTo(0, Math.round(yDraw) + 0.5);
          ctx.lineTo(plotW, Math.round(yDraw) + 0.5);
          ctx.stroke();
          ctx.restore();
        }

        drawRightAxisBadge(
          yDraw,
          Q.formatPrice(lvl.price),
          lvl.color,
          lvl.textColor,
          `${arrow}${lvl.key}`
        );
      });
    }

    // Mark Price dashed line
    const yMark = priceToY(liveMark);
    if (yMark >= mainTop + 14 && yMark <= mainTop + mainH - 8) {
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = ORANGE;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(0, yMark);
      ctx.lineTo(plotW, yMark);
      ctx.stroke();
      ctx.restore();

      if (!sig && Math.abs(priceToY(liveLast) - yMark) > 16) {
        drawRightAxisBadge(yMark, Q.formatPrice(liveMark), '#4A2906', ORANGE, 'Mark');
      }
    }

    // Last Price dashed line
    const isLastUp = lastCandle.close >= lastCandle.open;
    const lastColor = isLastUp ? GREEN : RED;
    const yLast = priceToY(liveLast);
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = lastColor;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, yLast);
    ctx.lineTo(plotW, yLast);
    ctx.stroke();
    ctx.restore();
    drawRightAxisBadge(yLast, Q.formatPrice(liveLast), lastColor, '#FFFFFF');

    // Crosshair active index
    const hoverIdx = typeof options.crosshairIdx === 'number' && options.crosshairIdx >= 0 && options.crosshairIdx < count
      ? options.crosshairIdx
      : null;

    // Top HUD bar (shows crosshair candle details if inspecting, otherwise latest EMA)
    ctx.fillStyle = 'rgba(22, 26, 30, 0.94)';
    ctx.fillRect(0, 0, plotW, isCompact ? 17 : 20);
    ctx.font = `700 ${smallFont}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'left';

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW - 3, isCompact ? 17 : 20);
    ctx.clip();

    let hx = 6;
    const hy = isCompact ? 9 : 10.5;
    if (hoverIdx !== null) {
      const hc = candles[hoverIdx];
      const hcCol = hc.close >= hc.open ? GREEN : RED;
      const items = [
        { text: formatWibShort(hc.openTime), color: YELLOW },
        { text: `O:${Q.formatPrice(hc.open)}`, color: hcCol },
        { text: `H:${Q.formatPrice(hc.high)}`, color: hcCol },
        { text: `L:${Q.formatPrice(hc.low)}`, color: hcCol },
        { text: `C:${Q.formatPrice(hc.close)}`, color: hcCol }
      ];
      items.forEach(item => {
        if (hx > plotW - 10) return;
        ctx.fillStyle = item.color;
        ctx.fillText(item.text, hx, hy);
        hx += ctx.measureText(item.text).width + 6;
      });
    } else {
      [
        { text: `[${TF_LABELS[tf] || tf}]`, color: TEXT_BRIGHT },
        { text: `E7:${Q.formatPrice(tfData.ema7[count - 1])}`, color: YELLOW },
        { text: `E25:${Q.formatPrice(tfData.ema25[count - 1])}`, color: MAGENTA },
        { text: `E99:${Q.formatPrice(tfData.ema99[count - 1])}`, color: PURPLE }
      ].forEach(item => {
        if (hx > plotW - 10) return;
        ctx.fillStyle = item.color;
        ctx.fillText(item.text, hx, hy);
        hx += ctx.measureText(item.text).width + (isCompact ? 5 : 8);
      });
    }
    ctx.restore();

    // Sub-Pane 1: VOL
    let maxVol = 0;
    for (let i = 0; i < count; i++) {
      if (candles[i].volume > maxVol) maxVol = candles[i].volume;
      if (tfData.volMa5[i] > maxVol) maxVol = tfData.volMa5[i];
      if (tfData.volMa10[i] > maxVol) maxVol = tfData.volMa10[i];
    }
    maxVol = maxVol || 1;
    const volInnerTop = volTop + (isCompact ? 14 : 17);
    const volInnerH = Math.max(10, volH - (isCompact ? 16 : 19));
    const volToY = v => volInnerTop + volInnerH - (v / maxVol) * volInnerH;

    for (let i = 0; i < count; i++) {
      const c = candles[i];
      const cx = i * slotW + slotW * 0.5;
      const vy = volToY(c.volume);
      ctx.fillStyle = c.close >= c.open ? 'rgba(14, 203, 129, 0.92)' : 'rgba(246, 70, 93, 0.92)';
      ctx.fillRect(cx - bodyW / 2, vy, bodyW, Math.max(1.3, volTop + volH - vy));
    }
    drawSeriesLine(tfData.volMa5, YELLOW, volToY, 1.3);
    drawSeriesLine(tfData.volMa10, MAGENTA, volToY, 1.3);

    ctx.fillStyle = TEXT_AXIS;
    ctx.fillText(Q.formatCompactNumber(maxVol), plotW + 5, volInnerTop + 4);

    const vIdx = hoverIdx !== null ? hoverIdx : count - 1;
    let vx = 6;
    const vyHdr = volTop + (isCompact ? 7.5 : 9);
    [
      { text: `VOL:${Q.formatCompactNumber(candles[vIdx].volume)}`, color: TEXT_BRIGHT },
      { text: `MA5:${Q.formatCompactNumber(tfData.volMa5[vIdx])}`, color: YELLOW },
      { text: `MA10:${Q.formatCompactNumber(tfData.volMa10[vIdx])}`, color: MAGENTA }
    ].forEach(item => {
      if (vx > plotW - 24) return;
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, vx, vyHdr);
      vx += ctx.measureText(item.text).width + (isCompact ? 5 : 8);
    });

    // Sub-Pane 2: OBV
    let minObv = Infinity;
    let maxObv = -Infinity;
    for (let i = 0; i < count; i++) {
      const o = tfData.obv[i];
      const oe = tfData.obvEma10[i];
      if (o < minObv) minObv = o;
      if (o > maxObv) maxObv = o;
      if (oe !== null && isFinite(oe)) {
        if (oe < minObv) minObv = oe;
        if (oe > maxObv) maxObv = oe;
      }
    }
    const obvSpan = Math.max(maxObv - minObv, 1);
    const obvInnerTop = obvTop + (isCompact ? 14 : 17);
    const obvInnerH = Math.max(10, obvH - (isCompact ? 17 : 21));
    const obvToY = v => obvInnerTop + ((maxObv - v) / obvSpan) * obvInnerH;

    drawSeriesLine(tfData.obv, CYAN, obvToY, 1.4);
    drawSeriesLine(tfData.obvEma10, ORANGE, obvToY, 1.3);

    ctx.fillStyle = TEXT_AXIS;
    ctx.fillText(Q.formatCompactNumber(maxObv), plotW + 5, obvInnerTop + 4);
    ctx.fillText(Q.formatCompactNumber(minObv), plotW + 5, obvTop + obvH - 6);

    let ox = 6;
    const oyHdr = obvTop + (isCompact ? 7.5 : 9);
    [
      { text: `OBV:${Q.formatCompactNumber(tfData.obv[vIdx])}`, color: CYAN },
      { text: `E10:${Q.formatCompactNumber(tfData.obvEma10[vIdx])}`, color: ORANGE }
    ].forEach(item => {
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, ox, oyHdr);
      ox += ctx.measureText(item.text).width + (isCompact ? 6 : 8);
    });

    // Sub-Pane 3: RSI
    const rsiInnerTop = rsiTop + (isCompact ? 14 : 17);
    const rsiInnerH = Math.max(10, rsiH - (isCompact ? 17 : 21));
    const rsiToY = v => rsiInnerTop + ((100 - v) / 100) * rsiInnerH;

    ctx.save();
    ctx.setLineDash([2, 3]);
    ctx.strokeStyle = '#3F5175';
    ctx.lineWidth = 1;
    [70, 30].forEach(lvl => {
      const ry = Math.round(rsiToY(lvl)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(plotW, ry);
      ctx.stroke();

      ctx.fillStyle = TEXT_AXIS;
      ctx.fillText(String(lvl), plotW + 5, ry);
    });
    ctx.restore();

    drawSeriesLine(tfData.rsi6, YELLOW, rsiToY, 1.3);
    drawSeriesLine(tfData.rsi14, MAGENTA, rsiToY, 1.3);
    drawSeriesLine(tfData.rsi24, CYAN, rsiToY, 1.3);

    const r6 = tfData.rsi6[vIdx];
    const r14 = tfData.rsi14[vIdx];
    const r24 = tfData.rsi24[vIdx];
    let rx = 6;
    const ryHdr = rsiTop + (isCompact ? 7.5 : 9);
    [
      { text: `RSI6:${r6 !== null && isFinite(r6) ? r6.toFixed(1) : '--'}`, color: YELLOW },
      { text: `RSI14:${r14 !== null && isFinite(r14) ? r14.toFixed(1) : '--'}`, color: MAGENTA },
      { text: `RSI24:${r24 !== null && isFinite(r24) ? r24.toFixed(1) : '--'}`, color: CYAN }
    ].forEach(item => {
      if (rx > plotW - 24) return;
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, rx, ryHdr);
      rx += ctx.measureText(item.text).width + (isCompact ? 5 : 8);
    });

    // Draw vertical & horizontal crosshair line
    if (hoverIdx !== null) {
      const cx = Math.round(hoverIdx * slotW + slotW * 0.5) + 0.5;
      const cy = Math.round(priceToY(candles[hoverIdx].close)) + 0.5;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, 18);
      ctx.lineTo(cx, height);
      ctx.stroke();

      if (cy >= mainTop + 18 && cy <= mainTop + mainH) {
        ctx.beginPath();
        ctx.moveTo(0, cy);
        ctx.lineTo(plotW, cy);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.restore();
  }

  function attachCrosshairHandlers(canvas, tf, onHoverChange) {
    if (!canvas || canvas._hcCrosshairBound) return;
    canvas._hcCrosshairBound = true;
    canvas.style.touchAction = 'pan-y';

    let dragging = false;
    let startX = 0;
    let startY = 0;

    function resolveIdx(clientX) {
      const rect = canvas.getBoundingClientRect();
      const layout = canvas._hcLayout;
      if (!layout || rect.width <= 0) return null;
      const x = clientX - rect.left;
      if (x < 0 || x > layout.plotW) return null;
      const idx = Math.floor(x / layout.slotW);
      if (idx < 0 || idx >= layout.count) return null;
      return idx;
    }

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      startX = e.clientX;
      startY = e.clientY;
      dragging = true;
      const idx = resolveIdx(e.clientX);
      if (idx !== null && typeof onHoverChange === 'function') {
        onHoverChange(tf, idx);
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') {
        const idx = resolveIdx(e.clientX);
        if (typeof onHoverChange === 'function') onHoverChange(tf, idx);
        return;
      }
      if (!dragging) return;
      const dx = Math.abs(e.clientX - startX);
      const dy = Math.abs(e.clientY - startY);
      if (dx > dy) {
        const idx = resolveIdx(e.clientX);
        if (idx !== null && typeof onHoverChange === 'function') {
          onHoverChange(tf, idx);
        }
      }
    });

    const clearIfMouse = (e) => {
      dragging = false;
      if (e.pointerType === 'mouse' && typeof onHoverChange === 'function') {
        onHoverChange(tf, null);
      }
    };

    canvas.addEventListener('pointerup', () => {
      dragging = false;
    });
    canvas.addEventListener('pointercancel', clearIfMouse);
    canvas.addEventListener('pointerleave', clearIfMouse);

    canvas.addEventListener('dblclick', () => {
      if (typeof onHoverChange === 'function') onHoverChange(tf, null);
    });
  }

  root.HarCriptChart = {
    TF_LABELS,
    renderBinanceChartToCanvas,
    attachCrosshairHandlers
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
