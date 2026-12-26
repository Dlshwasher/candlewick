/* Candlewick — technical indicators. Every series is a Float64Array aligned to the candles (NaN = no value). */
(function (global) {
  'use strict';

  const blank = (n) => new Float64Array(n).fill(NaN);
  const firstValid = (a) => { for (let i = 0; i < a.length; i++) if (!Number.isNaN(a[i])) return i; return a.length; };

  function sma(src, n) {
    const len = src.length, out = blank(len), s = firstValid(src);
    let sum = 0;
    for (let i = s; i < len; i++) {
      sum += src[i];
      if (i - s >= n) sum -= src[i - n];
      if (i - s >= n - 1) out[i] = sum / n;
    }
    return out;
  }

  function smooth(src, n, k) { // seeded with an SMA, then exponential
    const len = src.length, out = blank(len), s = firstValid(src);
    if (s + n > len) return out;
    let prev = 0;
    for (let i = s; i < s + n; i++) prev += src[i];
    prev /= n;
    out[s + n - 1] = prev;
    for (let i = s + n; i < len; i++) { prev = src[i] * k + prev * (1 - k); out[i] = prev; }
    return out;
  }
  const ema = (src, n) => smooth(src, n, 2 / (n + 1));
  const rma = (src, n) => smooth(src, n, 1 / n); // Wilder's smoothing

  function stdev(src, n, mean) {
    const out = blank(src.length);
    for (let i = n - 1; i < src.length; i++) {
      if (Number.isNaN(mean[i])) continue;
      let s = 0;
      for (let j = i - n + 1; j <= i; j++) s += (src[j] - mean[i]) ** 2;
      out[i] = Math.sqrt(s / n);
    }
    return out;
  }

  function rsi(close, n) {
    const len = close.length, up = blank(len), dn = blank(len);
    for (let i = 1; i < len; i++) { const d = close[i] - close[i - 1]; up[i] = Math.max(d, 0); dn[i] = Math.max(-d, 0); }
    const au = rma(up, n), ad = rma(dn, n), out = blank(len);
    for (let i = 0; i < len; i++) {
      if (Number.isNaN(au[i])) continue;
      out[i] = ad[i] === 0 ? 100 : 100 - 100 / (1 + au[i] / ad[i]);
    }
    return out;
  }

  /* Rolling highest high / lowest low over n bars, O(len) with monotonic deques (index queues). Same results as
   * scanning each window with `h[j] > hh` / `l[j] < ll` starting from -Infinity / Infinity: NaNs are skipped, and an
   * all-NaN window gives -Infinity / Infinity. Values are only meaningful from index n - 1 on. Calls fn(i, hh, ll)
   * for i = n - 1 .. len - 1. Returns false (does nothing) when n is not a positive whole number, so callers can
   * fall back to the plain scan for odd inputs. */
  function rollingHL(h, l, n, len, fn) {
    if (!Number.isInteger(n) || n < 1) return false;
    const qh = new Int32Array(len), ql = new Int32Array(len);
    let hf = 0, hb = 0, lf = 0, lb = 0; // front (inclusive) / back (exclusive)
    for (let i = 0; i < len; i++) {
      const hv = h[i], lv = l[i];
      if (hv === hv) { while (hb > hf && h[qh[hb - 1]] <= hv) hb--; qh[hb++] = i; }
      if (lv === lv) { while (lb > lf && l[ql[lb - 1]] >= lv) lb--; ql[lb++] = i; }
      const start = i - n + 1;
      while (hf < hb && qh[hf] < start) hf++;
      while (lf < lb && ql[lf] < start) lf++;
      if (start >= 0) fn(i, hf < hb ? h[qh[hf]] : -Infinity, lf < lb ? l[ql[lf]] : Infinity);
    }
    return true;
  }

  function stoch(h, l, c, k, d, sm) {
    const len = c.length, raw = blank(len);
    const done = rollingHL(h, l, k, len, (i, hh, ll) => { raw[i] = hh === ll ? 50 : ((c[i] - ll) / (hh - ll)) * 100; });
    if (!done) {
      for (let i = k - 1; i < len; i++) {
        let hh = -Infinity, ll = Infinity;
        for (let j = i - k + 1; j <= i; j++) { if (h[j] > hh) hh = h[j]; if (l[j] < ll) ll = l[j]; }
        raw[i] = hh === ll ? 50 : ((c[i] - ll) / (hh - ll)) * 100;
      }
    }
    const K = sma(raw, sm);
    return [K, sma(K, d)];
  }

  function atr(h, l, c, n) {
    const tr = new Float64Array(c.length);
    for (let i = 0; i < c.length; i++) {
      tr[i] = i === 0 ? h[i] - l[i] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    }
    return rma(tr, n);
  }

  /* VWAP with standard-deviation bands:
   *   VWAP = Σ(price·vol) / Σvol;  deviation = √max(Σ(price²·vol)/Σvol − VWAP², 0)
   *   UpperBand = VWAP + numDevUp·deviation;  LowerBand = VWAP + numDevDn·deviation (numDevDn is negative)
   * Sums restart each DAY / WEEK (Monday) / MONTH, in UTC (a US stock's regular session sits inside one UTC day).
   * Price is the bar's typical price (high+low+close)/3, the usual stand-in for a bar's own VWAP. */
  const TF_NAMES = { 1: 'DAY', 2: 'WEEK', 3: 'MONTH' };
  function periodKey(t, tf) {
    const day = Math.floor(t / 864e5);
    if (tf === 2) return Math.floor((day + 3) / 7); // weeks starting Monday
    if (tf === 3) { const d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }
    return day;
  }
  function vwapBands(candles, tf, devUp, devDn) {
    const n = candles.length, mid = blank(n), hi = blank(n), lo = blank(n);
    let sv = 0, spv = 0, sp2v = 0, key = null;
    for (let i = 0; i < n; i++) {
      const k = candles[i], pk = periodKey(k.t, tf);
      if (pk !== key) { sv = 0; spv = 0; sp2v = 0; key = pk; }
      const tp = (k.h + k.l + k.c) / 3, v = k.v || 0;
      sv += v; spv += tp * v; sp2v += tp * tp * v;
      const m = sv ? spv / sv : tp;
      const dev = sv ? Math.sqrt(Math.max(sp2v / sv - m * m, 0)) : 0;
      mid[i] = m; hi[i] = m + devUp * dev; lo[i] = m + devDn * dev;
    }
    return [mid, hi, lo];
  }

  /* Volume profile of the given bars (the app picks the span and bar size per timeframe). Each bar's volume is
   * spread evenly across the price rows its high-low range covers, so finer bars give a more accurate profile.
   * Volume is split into up-bar and down-bar volume. Returns the rows plus the point of control (busiest row)
   * and the value area (rows around the POC holding `va` percent of all volume). */
  function volumeProfile(source, p) {
    if (!source) return { lines: [], profile: null, status: 'loading' };
    const bars = source.filter((b) => b.v > 0 && b.h >= b.l);
    if (!bars.length) return { lines: [], profile: null, status: 'no volume data' };
    let lo = Infinity, hi = -Infinity;
    for (const b of bars) { if (b.l < lo) lo = b.l; if (b.h > hi) hi = b.h; }
    if (hi <= lo) hi = lo + Math.abs(lo) * 0.001 + 1e-9;
    // p.step (set by the chart): a fixed row height in price, so rows stay thin on screen however wide the span's
    // price range is; rows then start on a round price. Without it: p.rows rows across the whole range.
    let n, step;
    if (p.step > 0) {
      step = Math.max(p.step, (hi - lo) / 5000); // never more than 5000 rows
      lo = Math.floor(lo / step) * step;
      n = Math.max(1, Math.ceil((hi - lo) / step - 1e-9));
    } else {
      n = Math.max(2, Math.round(p.rows));
      step = (hi - lo) / n;
    }
    const up = new Float64Array(n), dn = new Float64Array(n);
    for (const b of bars) {
      const i0 = Math.min(n - 1, Math.max(0, Math.floor((b.l - lo) / step)));
      const i1 = Math.min(n - 1, Math.max(0, Math.floor((b.h - lo) / step)));
      const share = b.v / (i1 - i0 + 1), arr = b.c >= b.o ? up : dn;
      for (let i = i0; i <= i1; i++) arr[i] += share;
    }
    let total = 0, poc = 0;
    for (let i = 0; i < n; i++) { const t = up[i] + dn[i]; total += t; if (t > up[poc] + dn[poc]) poc = i; }
    // Value area: grow outward from the POC, always taking the heavier neighbouring row.
    let a = poc, z = poc, sum = up[poc] + dn[poc];
    const target = total * (p.va / 100);
    while (sum < target && (a > 0 || z < n - 1)) {
      const below = a > 0 ? up[a - 1] + dn[a - 1] : -1, above = z < n - 1 ? up[z + 1] + dn[z + 1] : -1;
      if (above >= below) { z++; sum += above; } else { a--; sum += below; }
    }
    return {
      lines: [], status: 'ok',
      profile: { lo, step, up, dn, poc, vaLo: a, vaHi: z, from: bars[0].t, to: bars[bars.length - 1].t, pocPrice: lo + (poc + 0.5) * step, val: lo + a * step, vah: lo + (z + 1) * step },
    };
  }

  const P = (key, label, def, min = 1, max = 500, step = 1) => ({ key, label, def, min, max, step });

  const DEFS = {
    sma: { name: 'SMA', full: 'Simple Moving Average', overlay: true, params: [P('length', 'Length', 20)], colors: ['#f5a623'], lineNames: ['SMA'] },
    ema: { name: 'EMA', full: 'Exponential Moving Average', overlay: true, params: [P('length', 'Length', 50)], colors: ['#2f7cf6'], lineNames: ['EMA'] },
    bb: { name: 'BB', full: 'Bollinger Bands', overlay: true, params: [P('length', 'Length', 20), P('mult', 'StdDev', 2, 0.1, 10, 0.1)], colors: ['#ff6d00', '#2196f3', '#2196f3'], lineNames: ['Basis', 'Upper', 'Lower'], fill: [1, 2] },
    vp: {
      name: 'VP', full: 'Volume Profile (auto range by timeframe)', overlay: true, profile: true,
      params: [
        {
          ...P('years', 'Lookback', 0, 0, 20),
          options: [[0, 'Auto (by timeframe)'], [1, '1 year (daily bars)'], [2, '2 years (daily bars)'], [3, '3 years (daily bars)'],
            [5, '5 years (daily bars)'], [10, '10 years (daily bars)'], [20, '20 years (daily bars)']],
        },
        P('rows', 'Price rows (across the chart height)', 70, 10, 300), P('va', 'Value area %', 70, 10, 95), P('width', 'Width % of chart', 15, 5, 50),
      ],
      // One blue for all volume (set different up/down colors to split them), dark POC marker.
      colors: ['#3f96e3', '#3f96e3', '#334459'], lineNames: ['Up volume', 'Down volume', 'POC'],
    },
    // Defaults: num dev dn −2.0, num dev up 2.0, time frame DAY, magenta, width 1,
    // with value bubbles on the price axis.
    vwap: {
      name: 'VWAP', full: 'VWAP with deviation bands', overlay: true, bubble: true, lineWidth: 1,
      params: [
        P('dn', 'Num dev dn', -2, -10, 10, 0.1), P('up', 'Num dev up', 2, -10, 10, 0.1),
        { ...P('tf', 'Time frame', 1, 1, 3), options: [[1, 'DAY'], [2, 'WEEK'], [3, 'MONTH']] },
      ],
      colors: ['#ff66ff', '#ff8080', '#ffa040'], lineNames: ['VWAP', 'UpperBand', 'LowerBand'],
      label: (p) => `VWAP ${TF_NAMES[p.tf] || 'DAY'} ${Number(p.dn).toFixed(1)} / ${Number(p.up).toFixed(1)}`,
    },
    rsi: { name: 'RSI', full: 'Relative Strength Index', overlay: false, params: [P('length', 'Length', 14)], colors: ['#7e57c2'], lineNames: ['RSI'], levels: [30, 50, 70], band: [30, 70], range: [0, 100] },
    macd: { name: 'MACD', full: 'Moving Average Convergence Divergence', overlay: false, params: [P('fast', 'Fast length', 12), P('slow', 'Slow length', 26), P('signal', 'Signal length', 9)], colors: ['#2962ff', '#ff6d00'], lineNames: ['MACD', 'Signal'], hist: true, levels: [0] },
    stoch: { name: 'Stoch', full: 'Stochastic Oscillator', overlay: false, params: [P('k', '%K length', 14), P('d', '%D smoothing', 3), P('smooth', '%K smoothing', 3)], colors: ['#2962ff', '#ff6d00'], lineNames: ['%K', '%D'], levels: [20, 80], band: [20, 80], range: [0, 100] },
    // Implied volatility (annualized %, from options markets). Data is loaded by the app per symbol: CBOE
    // volatility indexes (VIX, VXN, VXD, GVZ, OVX, VXAPL…), Deribit DVOL for BTC/ETH, or the 30-day at-the-money
    // IV from the symbol's own options chain.
    iv: { name: 'IV', full: 'Implied volatility', overlay: false, external: true, unit: '%', params: [], colors: ['#ab47bc'], lineNames: ['IV'] },
    atr: { name: 'ATR', full: 'Average True Range', overlay: false, params: [P('length', 'Length', 14)], colors: ['#f23645'], lineNames: ['ATR'] },
    // NYSE McClellan Oscillator (defaults: NYSE, 19, 39, 80, -80, ratio adjusted):
    // EMA(fast) − EMA(slow) of daily NYSE net advances; ratio-adjusted = (adv − dec) / (adv + dec) × 1000.
    // The advance/decline counts come from the app (Indicators.breadth), counted from Yahoo closes.
    mcclellan: {
      name: 'McClellan', full: 'McClellan Oscillator (NYSE breadth)', overlay: false, breadth: true,
      params: [
        P('fast', 'Fast length', 19), P('slow', 'Slow length', 39),
        P('ob', 'Over bought', 80, -2000, 2000), P('os', 'Over sold', -80, -2000, 2000),
        { ...P('ratio', 'Ratio adjusted', 1, 0, 1), options: [[1, 'yes'], [0, 'no']] },
      ],
      colors: ['#00bcd4', '#f23645', '#f23645', '#ff9800'], lineNames: ['McClellanOsc', 'OverBought', 'OverSold', 'ZeroLine'],
      widths: [1.5, 1, 1, 1],
      label: (p) => `McClellanOscillator (NYSE, ${p.fast}, ${p.slow}, ${p.ob}, ${p.os}, ${Number(p.ratio) ? 'yes' : 'no'})`,
    },
    // Zweig / Whaley Breadth Thrust are full charts of their own (symbols BREADTH:ZWEIG / BREADTH:WHALEY, drawn by
    // ThrustFeed in datafeed.js); picking one in Indicators switches the chart to it. Math: Indicators.thrust below.
    zweig: { name: 'Zweig', full: 'Zweig Breadth Thrust (NYSE breadth)', overlay: false, chart: 'BREADTH:ZWEIG', params: [], colors: [], lineNames: [] },
    whaley: { name: 'Whaley', full: 'Whaley Breadth Thrust (NYSE breadth)', overlay: false, chart: 'BREADTH:WHALEY', params: [], colors: [], lineNames: [] },
    // "Hindenturd": three stochastics of the bar midpoint (short, mid, long) with 80 / 20 / 50 lines.
    // The long line turns red above 80, green below 20, orange in between.
    hindenturd: {
      name: 'Hindenturd', full: 'Hindenturd (short / mid / long stochastics)', overlay: false,
      params: [
        P('sk', 'ShortKPeriod', 5), P('sp', 'ShortPercentK', 3), P('mk', 'MidKPeriod', 17),
        P('mp', 'MidPercentK', 5), P('lk', 'LongKPeriod', 28), P('lp', 'LongPercentK', 14),
      ],
      colors: ['#4caf50', '#2962ff', '#f23645', '#787b86', '#787b86', '#b2b5be'],
      lineNames: ['STF', 'MTF', 'LTF', 'OverBought', 'OverSold', 'MidLine'],
      widths: [1.5, 2, 3, 1, 1, 1],
      valueColor: { line: 2, color: (v) => (v > 80 ? '#f23645' : v < 20 ? '#4caf50' : '#ff9800') },
      range: [0, 100],
      label: (p) => `Hindenturd (${p.sk}, ${p.sp}, ${p.mk}, ${p.mp}, ${p.lk}, ${p.lp})`,
    },
  };

  // Stochastic %K of the bar midpoint (high+low)/2 over n bars: ((high+low)/2 − Lowest(low, n)) / (Highest − Lowest) × 100.
  function midStoch(h, l, n) {
    const len = h.length, out = blank(len);
    const done = rollingHL(h, l, n, len, (i, hh, ll) => { out[i] = hh === ll ? 50 : (((h[i] + l[i]) / 2 - ll) / (hh - ll)) * 100; });
    if (done) return out;
    for (let i = n - 1; i < len; i++) {
      let hh = -Infinity, ll = Infinity;
      for (let j = i - n + 1; j <= i; j++) { if (h[j] > hh) hh = h[j]; if (l[j] < ll) ll = l[j]; }
      out[i] = hh === ll ? 50 : (((h[i] + l[i]) / 2 - ll) / (hh - ll)) * 100;
    }
    return out;
  }

  // Exponential average seeded with the first value, then α = 2 / (n + 1).
  function expAverage(src, n) {
    const out = new Float64Array(src.length), a = 2 / (n + 1);
    for (let i = 0; i < src.length; i++) out[i] = i === 0 ? src[0] : out[i - 1] + a * (src[i] - out[i - 1]);
    return out;
  }

  // McClellan on the daily breadth series, then lined up with the chart: each bar shows the latest day that
  // started before the bar ended (intraday bars show today's running value). The first slow-length days are left
  // blank while the averages settle.
  function mcclellan(candles, p, intervalMs) {
    const n = candles.length, osc = blank(n), b = Indicators.breadth;
    const flat = (v) => new Float64Array(n).fill(v);
    const lines = [osc, flat(Number(p.ob)), flat(Number(p.os)), flat(0)];
    if (!b || !b.days || !b.days.length) return { lines, status: (b && b.status) || 'loading NYSE breadth…' };
    const days = b.days, net = new Float64Array(days.length);
    days.forEach((d, k) => { const tot = d.adv + d.dec; net[k] = Number(p.ratio) ? (tot ? ((d.adv - d.dec) / tot) * 1000 : 0) : d.adv - d.dec; });
    const f = expAverage(net, p.fast), s = expAverage(net, p.slow);
    let j = -1;
    for (let i = 0; i < n; i++) {
      const end = candles[i].t + intervalMs;
      while (j + 1 < days.length && days[j + 1].t < end) j++;
      if (j >= p.slow) osc[i] = f[j] - s[j];
    }
    return { lines, status: b.status, meta: { label: b.label } };
  }

  /* Breadth thrusts on NYSE advance/decline days [{t, adv, dec}]: one value per day (NaN while it settles).
   * Zweig (Marty Zweig): 10-day EMA of adv / (adv + dec); a thrust when it crosses above 0.615 having been under
   * 0.40 within the last 10 days. Whaley (Wayne Whaley, 2010): 5-day total adv / (adv + dec) in %; bullish when it
   * crosses above 73.66, bearish below 19.05. Signals: [{k: day index, kind: 0 bullish | 1 bearish}]. */
  const THRUST = {
    zweig: { length: 10, hi: 0.615, lo: 0.4, within: 10, hiName: 'Thrust 0.615', loName: 'Oversold 0.40' },
    whaley: { length: 5, hi: 73.66, lo: 19.05, hiName: 'Bullish 73.66', loName: 'Bearish 19.05' },
  };
  function zweigDays(days) {
    const p = THRUST.zweig, ratio = days.map((d) => (d.adv + d.dec ? d.adv / (d.adv + d.dec) : 0.5));
    const z = expAverage(ratio, p.length), settle = p.length - 1, vals = blank(days.length), signals = [];
    for (let k = settle; k < days.length; k++) vals[k] = z[k];
    for (let k = settle + 1; k < days.length; k++) {
      if (!(z[k] > p.hi && z[k - 1] <= p.hi)) continue; // crossed up through the thrust level today
      for (let m = Math.max(settle, k - p.within); m < k; m++) if (z[m] < p.lo) { signals.push({ k, kind: 0 }); break; }
    }
    return { vals, signals };
  }
  function whaleyDays(days) {
    const p = THRUST.whaley, vals = blank(days.length), signals = [];
    let adv = 0, tot = 0;
    days.forEach((d, k) => {
      adv += d.adv; tot += d.adv + d.dec;
      if (k >= p.length) { adv -= days[k - p.length].adv; tot -= days[k - p.length].adv + days[k - p.length].dec; }
      if (k >= p.length - 1 && tot) vals[k] = (adv / tot) * 100;
    });
    for (let k = p.length; k < days.length; k++) {
      if (vals[k] > p.hi && !(vals[k - 1] > p.hi)) signals.push({ k, kind: 0 });
      else if (vals[k] < p.lo && !(vals[k - 1] < p.lo)) signals.push({ k, kind: 1 });
    }
    return { vals, signals };
  }
  const thrust = { zweig: zweigDays, whaley: whaleyDays, levels: THRUST };
  function defaults(id) {
    const p = {};
    DEFS[id].params.forEach((d) => { p[d.key] = d.def; });
    return p;
  }

  function compute(id, candles, params, intervalMs) {
    const p = { ...defaults(id), ...params };
    const n = candles.length;
    const c = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n);
    for (let i = 0; i < n; i++) { c[i] = candles[i].c; h[i] = candles[i].h; l[i] = candles[i].l; }
    switch (id) {
      case 'sma': return { lines: [sma(c, p.length)] };
      case 'ema': return { lines: [ema(c, p.length)] };
      case 'bb': {
        const mid = sma(c, p.length), sd = stdev(c, p.length, mid);
        const up = mid.map((v, i) => v + p.mult * sd[i]), lo = mid.map((v, i) => v - p.mult * sd[i]);
        return { lines: [mid, up, lo] };
      }
      case 'vwap': return { lines: vwapBands(candles, Number(p.tf) || 1, Number(p.up), Number(p.dn)) };
      case 'rsi': return { lines: [rsi(c, p.length)] };
      case 'macd': {
        const a = ema(c, p.fast), b = ema(c, p.slow);
        const m = a.map((v, i) => v - b[i]);
        const s = ema(m, p.signal);
        return { lines: [m, s], hist: m.map((v, i) => v - s[i]) };
      }
      case 'stoch': return { lines: stoch(h, l, c, p.k, p.d, p.smooth) };
      case 'atr': return { lines: [atr(h, l, c, p.length)] };
      case 'mcclellan': return mcclellan(candles, p, intervalMs);
      case 'hindenturd': {
        const flat = (v) => new Float64Array(n).fill(v);
        return { lines: [sma(midStoch(h, l, p.sk), p.sp), sma(midStoch(h, l, p.mk), p.mp), sma(midStoch(h, l, p.lk), p.lp), flat(80), flat(20), flat(50)] };
      }
      default: return { lines: [] };
    }
  }

  function label(ind) {
    const def = DEFS[ind.id];
    if (def.label) return def.label({ ...defaults(ind.id), ...(ind.params || {}) });
    const vals = def.params.map((d) => (ind.params && ind.params[d.key] != null ? ind.params[d.key] : d.def));
    return def.name + (vals.length ? ' ' + vals.join(' ') : '');
  }

  // breadth: NYSE advance/decline days for the McClellan Oscillator, set by the app ({days, status, label}).
  const Indicators = { DEFS, compute, defaults, label, volumeProfile, breadth: null, thrust };
  global.Indicators = Indicators;
})(window);
