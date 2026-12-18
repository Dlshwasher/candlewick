/* Candlewick: Point & Figure charts, built the StockCharts way.
 * - Traditional scaling: the box size depends on the price level (e.g. 500-point boxes above 25,000).
 * - High/Low method by default: in an X column, extend if the high reaches the next box; otherwise reverse into
 *   an O column if the low falls `reversal` boxes below the top (and the mirror image for O columns).
 *   The Close method uses closing prices for both checks.
 * - The first box recorded in a new month shows the month (1-9, A, B, C) instead of an X/O; columns where a new
 *   year starts are labeled with the 2-digit year.
 * - Signals: double/triple top breakouts and double/triple bottom breakdowns.
 */
(function (global) {
  'use strict';

  // StockCharts "Traditional" box sizes: [price below, box size]
  const TRADITIONAL = [[0.25, 0.0625], [1, 0.125], [5, 0.25], [20, 0.5], [100, 1], [200, 2], [500, 4], [1000, 5], [25000, 50], [Infinity, 500]];
  const MONTH_CHARS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B', 'C'];
  const round = (v) => Math.round(v * 1e8) / 1e8;

  function boxAt(p) { for (const [lim, s] of TRADITIONAL) if (p < lim) return s; return 500; }

  // Ascending box boundaries covering [lo, hi] plus a few boxes either side.
  function ladder(lo, hi) {
    let p = Math.floor(lo / boxAt(lo)) * boxAt(lo);
    for (let k = 0; k < 4 && p > 0; k++) p = Math.max(0, round(p - boxAt(Math.max(p * 0.999999, 1e-9))));
    const out = [];
    while (out.length < 20000) {
      out.push(round(p));
      if (p > hi + boxAt(hi) * 4) break;
      p = round(p + boxAt(p * 1.0000001));
    }
    return out;
  }

  // Percent scaling: each box is `pct` percent above the one below (better for very low-priced assets).
  function ladderPct(lo, hi, pct) {
    const f = 1 + pct / 100, out = [];
    let p = lo / f ** 4;
    while (out.length < 20000) { out.push(p); if (p > hi * f ** 4) break; p *= f; }
    return out;
  }

  function build(candles, opts = {}) {
    const reversal = opts.reversal || 3, closeOnly = opts.method === 'close';
    const pct = Number(opts.scale) > 0 ? Number(opts.scale) : 0; // 0 = Traditional
    if (!candles || !candles.length) return null;
    let lo = Infinity, hi = -Infinity;
    for (const c of candles) { const l = closeOnly ? c.c : c.l, h = closeOnly ? c.c : c.h; if (l < lo) lo = l; if (h > hi) hi = h; }
    if (!(lo > 0) || !(hi >= lo)) return null;
    const L = pct ? ladderPct(lo, hi, pct) : ladder(lo, hi), eps = pct ? 0 : 1e-9;
    // index of the highest box boundary at or below p / lowest at or above p
    const fl = (p) => { let a = 0, b = L.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (L[m] <= p + eps) a = m; else b = m - 1; } return a; };
    const cl = (p) => { let a = 0, b = L.length - 1; while (a < b) { const m = (a + b) >> 1; if (L[m] >= p - eps) b = m; else a = m + 1; } return a; };

    const cols = [], signals = [];
    let cur = null, lastMonth = null, lastYear = null;

    function addBoxes(col, from, to, bar) {
      const d = new Date(bar.t), mo = d.getMonth(), yr = d.getFullYear(), step = from <= to ? 1 : -1;
      for (let i = from; i !== to + step; i += step) {
        let mark = null;
        if (lastMonth === null) { lastMonth = mo; lastYear = yr; }
        else if (mo !== lastMonth || yr !== lastYear) {
          mark = MONTH_CHARS[mo];
          if (yr !== lastYear && col.year == null) col.year = String(yr).slice(2);
          lastMonth = mo; lastYear = yr;
        }
        col.boxes.set(i, mark);
      }
      col.endT = bar.t;
    }
    function newCol(dir, from, to, bar) {
      const col = { dir, top: Math.max(from, to), bot: Math.min(from, to), boxes: new Map(), startT: bar.t, endT: bar.t, year: null };
      cols.push(col);
      addBoxes(col, from, to, bar);
      return col;
    }
    function checkSignal(col, bar) {
      checkPole(col, bar);
      if (col.signal) return;
      const k = cols.length - 1, prev = cols[k - 2], prev2 = cols[k - 4];
      if (!prev) return;
      if (col.dir === 'X' && col.top > prev.top) {
        const triple = prev2 && prev2.dir === 'X' && prev2.top === prev.top;
        col.signal = { name: triple ? 'Triple Top Breakout' : 'Double Top Breakout', bullish: true, t: bar.t };
        signals.push(col.signal);
      } else if (col.dir === 'O' && col.bot < prev.bot) {
        const triple = prev2 && prev2.dir === 'O' && prev2.bot === prev.bot;
        col.signal = { name: triple ? 'Triple Bottom Breakdown' : 'Double Bottom Breakdown', bullish: false, t: bar.t };
        signals.push(col.signal);
      }
    }

    // Pole patterns (StockCharts): Low Pole Reversal = an O column falling at least 3 boxes below the previous
    // O column's low, then an X column retracing at least half of it. High Pole Warning is the mirror image.
    function checkPole(col, bar) {
      if (col.pole) return;
      const k = cols.length - 1, pole = cols[k - 1], before = cols[k - 3];
      if (!pole || !before) return;
      const len = pole.top - pole.bot;
      if (col.dir === 'X' && pole.dir === 'O' && before.bot - pole.bot >= 3 && col.top - pole.bot >= len / 2) {
        col.pole = { name: 'Low Pole Reversal', bullish: true, t: bar.t };
        signals.push(col.pole);
      } else if (col.dir === 'O' && pole.dir === 'X' && pole.top - before.top >= 3 && pole.top - col.bot >= len / 2) {
        col.pole = { name: 'High Pole Warning', bullish: false, t: bar.t };
        signals.push(col.pole);
      }
    }

    let iMin = null, iMax = null; // start-up: wait until prices have moved across at least one full box
    for (const bar of candles) {
      const hP = closeOnly ? bar.c : bar.h, lP = closeOnly ? bar.c : bar.l;
      if (!cur) {
        const a = cl(lP), b = fl(hP);
        iMin = iMin === null ? a : Math.min(iMin, a);
        iMax = iMax === null ? b : Math.max(iMax, b);
        if (iMax > iMin) {
          const up = b === iMax && (a !== iMin || bar.c >= bar.o); // direction of the move that completed the box
          cur = up ? newCol('X', iMin, iMax, bar) : newCol('O', iMax, iMin, bar);
        }
        continue;
      }
      if (cur.dir === 'X') {
        const t = fl(hP);
        if (t > cur.top) { addBoxes(cur, cur.top + 1, t, bar); cur.top = t; checkSignal(cur, bar); }
        else {
          const b = cl(lP);
          if (cur.top - b >= reversal) { cur = newCol('O', cur.top - 1, b, bar); checkSignal(cur, bar); }
        }
      } else {
        const b = cl(lP);
        if (b < cur.bot) { addBoxes(cur, cur.bot - 1, b, bar); cur.bot = b; checkSignal(cur, bar); }
        else {
          const t = fl(hP);
          if (t - cur.bot >= reversal) { cur = newCol('X', cur.bot + 1, t, bar); checkSignal(cur, bar); }
        }
      }
    }
    return { levels: L, cols, signals, lastSignal: signals[signals.length - 1] || null, reversal, method: closeOnly ? 'close' : 'hl', pct, indexAtOrBelow: fl };
  }

  global.PnF = { build, boxAt, ladder, TRADITIONAL };
})(window);
