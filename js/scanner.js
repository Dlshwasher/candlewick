/* Candlewick — put-selling scanner (the "Scanner" button in the top bar). Pricing only: it reads option prices and
 * never places orders. For each stock it picks one put, the strike nearest a target delta (0.20 by default) in an
 * expiry window (4-10 up to 45-60 days), scores it 0-100 (see score() for the research behind each part), and shows
 * what put sellers usually check (strategy presets set the delta, days, minimum IV and filters in one go):
 *   IV (at the money) vs. HV (how much it has actually moved: average of 30-day and 1-year), IV rank once enough IV history is saved,
 *   the next earnings date (and whether it falls before the expiry), bid/ask spread, open interest, premium,
 *   annualized return on the cash set aside, cushion below today's price, chance of expiring worthless, and trend.
 * Sources: Schwab (real time, with delta) for each stock while a Schwab account is connected, otherwise Yahoo
 * (15-minute delayed; delta worked out here with Black-Scholes from the contract's IV). Earnings dates and the
 * expiry list always come from Yahoo's chain; daily closes (HV, 50/200-day averages) from Yahoo in batches of 20.
 * A scan runs when the scanner is first opened and on "Scan again"; results stay until then.
 * IV history: each scan saves every stock's at-the-money IV for the day in this browser (cw.sync.ivhist, never
 * synced), so IV rank (where today's IV sits between the lowest and highest saved) appears after 20 saved days. */
(function (global) {
  'use strict';

  // The 200 most heavily traded optionable stocks and ETFs (tight spreads, deep open interest, most have weeklies).
  const POPULAR = ('SPY QQQ IWM DIA XLF XLE XLK XLV XLY XLP XLI XLU XLB XLC XLRE SMH SOXX XBI KRE GDX GDXJ GLD SLV TLT HYG EEM EFA FXI EWZ ARKK USO IBIT ' +
    'AAPL MSFT NVDA AMZN GOOGL META TSLA AMD AVGO NFLX INTC MU QCOM ORCL CRM ADBE CSCO IBM TXN AMAT ' +
    'ASML TSM ARM MRVL LRCX ON DELL SMCI ANET PANW CRWD FTNT ZS NET SNOW DDOG NOW INTU WDAY ADSK ACN MDB ' +
    'PLTR SHOP UBER DASH ABNB PYPL XYZ COIN HOOD SOFI AFRM UPST MSTR MARA RIOT SNAP PINS ROKU DKNG RBLX SPOT TTD APP ' +
    'EBAY CVNA CHWY BKNG MAR HLT RCL NCLH CCL DAL UAL AAL ' +
    'JPM BAC C WFC GS MS SCHW V MA AXP COF BLK BX KKR ' +
    'XOM CVX OXY COP SLB HAL DVN EOG MPC VLO PSX FCX NEM ' +
    'BA CAT DE GE HON MMM LMT RTX NOC UNP UPS FDX F GM RIVN LCID NIO ' +
    'DIS NKE SBUX MCD CMG KO PEP PG CL MDLZ PM WMT COST TGT HD LOW TJX LULU ULTA DG ' +
    'T VZ TMUS CMCSA CHTR PFE MRK JNJ ABBV LLY UNH CVS CI BMY GILD AMGN REGN VRTX ISRG TMO ABT MRNA HIMS ' +
    'BABA JD PDD BIDU').split(' ');

  // Liquid stocks and ETFs whose options usually carry high implied volatility (more premium, bigger moves).
  const HIGH_IV = ('MSTR SMCI CVNA AFRM UPST COIN MARA RIOT CLSK HOOD SOFI PLTR RIVN LCID NIO PLUG GME AMC ' +
    'TSLA AMD ARM IONQ RGTI OKLO SMR HIMS RKLB ASTS CELH ENPH FSLR RUN U SNOW NET CRWD DDOG MDB ROKU DKNG CHWY ' +
    'TQQQ SOXL TNA LABU BITO MRNA').split(' ');

  const DELTAS = [0.05, 0.10, 0.15, 0.20, 0.25, 0.30];
  // Days to expiry. Short windows suit weekly options; each picks the expiry nearest its middle.
  const WINDOWS = [{ id: '4-10', min: 4, max: 10 }, { id: '7-14', min: 7, max: 14 }, { id: '14-21', min: 14, max: 21 },
    { id: '21-35', min: 21, max: 35 }, { id: '30-45', min: 30, max: 45 }, { id: '45-60', min: 45, max: 60 }];
  const LISTS = [{ id: 'all', label: 'Everything (about 250)' }, { id: 'both', label: 'Watchlists + popular 200' }, { id: 'watch', label: 'Watchlists' },
    { id: 'popular', label: 'Popular 200' }, { id: 'highiv', label: 'High-IV names' }];
  // How the strike is chosen: nearest a delta, or the farthest-out strike that still pays this much a week.
  const TARGETS = [{ v: 0, label: 'Delta' }, { v: 0.5, label: '≥ 0.5% a week' }, { v: 1, label: '≥ 1% a week' }, { v: 1.5, label: '≥ 1.5% a week' }, { v: 2, label: '≥ 2% a week' }];
  const MIN_IV = [0, 30, 40, 50, 60, 80];
  const FILTERS = [
    { id: 'noEarn', label: 'No earnings before expiry', test: (r) => !r.earnBefore },
    { id: 'spread', label: 'Spread ≤ 10%', test: (r) => r.spread <= 10 },
    { id: 'oi', label: 'Open interest ≥ 100', test: (r) => r.oi >= 100 },
    { id: 'trend', label: 'Not in a downtrend', test: (r) => r.trend !== 'down' },
    { id: 'ivhv', label: 'IV above HV', test: (r) => r.ivhv > 1 },
    { id: 'sd1', label: 'Strike ≥ 1 expected move below', test: (r) => r.sd >= 1 },
    { id: 'skew', label: 'No steep put skew', test: (r) => !r.steep },
    { id: 'score', label: 'Score ≥ 60', test: (r) => r.score >= 60 },
  ];
  // Strategy presets: each sets how the strike is chosen, the days, minimum IV and filters, then scans everything
  // (watchlists, the popular 200 and the high-IV names). Changing any of those by hand turns the preset back to "Custom".
  const ALL = { list: 'all', target: 0 };
  const PRESETS = [
    { id: 'custom', label: 'Custom' },
    { id: 'pct1', label: '1% a week (weekly)', tip: 'Weeklies 4–10 days out: the farthest-out strike that still pays at least 1% of the cash set aside per week, no earnings before expiry',
      set: { ...ALL, target: 1, window: '4-10', minIv: 0, filters: ['noEarn'] } },
    { id: 'monthly', label: 'Classic monthly', tip: '30–45 days, 0.20 delta, tight spreads: the most-studied way to sell puts (sort by Score to put IV above HV first)',
      set: { ...ALL, delta: 0.2, window: '30-45', minIv: 0, filters: ['noEarn', 'spread'] } },
    { id: 'weekly', label: 'Short-dated weekly', tip: '7–14 days, 0.10 delta: smaller premiums collected more often; spreads matter more',
      set: { ...ALL, delta: 0.1, window: '7-14', minIv: 0, filters: ['noEarn', 'spread', 'oi'] } },
    { id: 'highiv', label: 'High IV premium', tip: 'IV 40%+, 21–35 days, 0.20 delta, no steep skew; Score ranks how much IV runs above HV',
      set: { ...ALL, delta: 0.2, window: '21-35', minIv: 40, filters: ['noEarn', 'skew'] } },
    { id: 'far', label: 'Far out of the money', tip: '0.10 delta at least one expected move below the price, IV 30%+, 30–45 days',
      set: { ...ALL, delta: 0.1, window: '30-45', minIv: 30, filters: ['noEarn', 'sd1'] } },
    { id: 'wheel', label: 'Stocks to own (wheel)', tip: '0.30 delta, 30–45 days, not in a downtrend: for stocks you would be glad to buy at the strike',
      set: { ...ALL, delta: 0.3, window: '30-45', minIv: 0, filters: ['noEarn', 'oi', 'trend'] } },
  ];
  const DEFAULTS = { v: 2, preset: 'custom', delta: 0.2, target: 0, window: '30-45', list: 'all', minIv: 0, filters: ['noEarn'], sort: 'score', dir: -1, maxCash: 0 };
  const STEEP = 6; // put skew steeper than this many IV points per expected move counts as "steep"
  const RATE = 0.04; // risk-free rate for Black-Scholes delta (Yahoo chains): close enough for a 30-60 day put
  const IVHIST_KEY = 'cw.sync.ivhist';

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DAY = 864e5;
  const dateFmt = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
  const addedFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }); // local date, for when a put was tracked

  // Standard normal CDF (Abramowitz-Stegun 7.1.26, error < 1.5e-7) and the Black-Scholes put delta.
  function ncdf(x) {
    const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x / 2);
    return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
  }
  function putDelta(S, K, T, iv) {
    if (!(S > 0 && K > 0 && T > 0 && iv > 0)) return NaN;
    const d1 = (Math.log(S / K) + (RATE + iv * iv / 2) * T) / (iv * Math.sqrt(T));
    return ncdf(d1) - 1;
  }

  // Annualized volatility of daily log returns over the last n days, in %.
  function histVol(closes, n) {
    if (closes.length < n + 1) return NaN;
    const r = [];
    for (let i = closes.length - n; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]));
    const m = r.reduce((a, b) => a + b, 0) / r.length;
    const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1);
    return Math.sqrt(v * 252) * 100;
  }
  const avg = (a, n) => (a.length >= n ? a.slice(-n).reduce((x, y) => x + y, 0) / n : NaN);

  // Saved at-the-money IV per stock per day (this browser only), kept small so a year of daily scans of ~170 stocks
  // stays around 0.3 MB of the browser's ~5 MB: {SYM: {d: first day (days since 1970), v: [IV × 10 per calendar
  // day, 0 = no scan that day]}}, the last 365 days. Stocks not scanned for a year are dropped. The first version
  // saved {SYM: [[dayMs, iv], ...]}; that is converted on read.
  const KEEP_DAYS = 365;
  function ivHistory() {
    let h;
    try { h = JSON.parse(localStorage.getItem(IVHIST_KEY)) || {}; } catch (_) { return {}; }
    for (const k of Object.keys(h)) {
      if (!Array.isArray(h[k])) continue; // old format
      const o = { d: 0, v: [] };
      for (const [ms, iv] of h[k]) {
        const day = Math.floor(ms / DAY);
        if (!o.v.length) o.d = day;
        if (day - o.d >= 0) o.v[day - o.d] = Math.round(iv * 10);
      }
      for (let i = 0; i < o.v.length; i++) if (!o.v[i]) o.v[i] = 0;
      h[k] = o;
    }
    return h;
  }
  function saveIvHistory(h) {
    const today = Math.floor(Date.now() / DAY);
    for (const k of Object.keys(h)) if (!h[k].v || h[k].d + h[k].v.length < today - KEEP_DAYS) delete h[k];
    try { localStorage.setItem(IVHIST_KEY, JSON.stringify(h)); } catch (_) {}
  }
  // Records today's IV and returns the saved values (in %) for IV rank.
  function addIv(h, sym, iv) {
    const today = Math.floor(Date.now() / DAY);
    const o = h[sym] || (h[sym] = { d: today, v: [] });
    for (let i = o.v.length; i < today - o.d; i++) o.v[i] = 0; // days without a scan
    o.v[today - o.d] = Math.round(iv * 10);
    if (o.v.length > KEEP_DAYS) { const cut = o.v.length - KEEP_DAYS; o.v.splice(0, cut); o.d += cut; }
    return o.v.filter((x) => x > 0).map((x) => x / 10);
  }
  function ivRank(list, iv) {
    if (!list || list.length < 20) return { rank: NaN, days: list ? list.length : 0 };
    let lo = Infinity, hi = -Infinity;
    for (const v of list) { if (v < lo) lo = v; if (v > hi) hi = v; }
    return { rank: hi > lo ? ((iv - lo) / (hi - lo)) * 100 : 50, days: list.length };
  }

  // Black-Scholes put value (rate RATE), used for the fair value at a forecast volatility.
  function bsPut(S, K, T, v) {
    if (!(S > 0 && K > 0 && T > 0 && v > 0)) return NaN;
    const sq = v * Math.sqrt(T), d1 = (Math.log(S / K) + (RATE + v * v / 2) * T) / sq, d2 = d1 - sq;
    return K * Math.exp(-RATE * T) * ncdf(-d2) - S * ncdf(-d1);
  }
  // Volatility forecast for the option's life, in %: a blend of the last week, month and year of realized volatility
  // (the HAR idea of Corsi 2009: recent moves matter most, but volatility drifts back toward its long-run level).
  function forecastVol(closes) {
    const parts = [[histVol(closes, 5), 0.2], [histVol(closes, 21), 0.45], [histVol(closes, Math.min(250, closes.length - 1)), 0.35]]
      .filter(([v]) => Number.isFinite(v) && v > 0);
    const w = parts.reduce((a, [, x]) => a + x, 0);
    return w ? parts.reduce((a, [v, x]) => a + v * x, 0) / w : NaN;
  }
  // History check: over every stretch of the same length in the last ~5 years of this stock's prices (with its
  // average drift taken out, so a big run-up doesn't flatter it), the share of times the put would have ended below
  // the strike, the average payout owed, and the worst. Returns per share, or null with under a year of stretches.
  function historyCheck(closes, price, strike, days) {
    const n = Math.max(1, Math.round(days * 252 / 365)), m = closes.length - n;
    if (m < 250) return null;
    const lr = new Float64Array(m);
    let mean = 0;
    for (let i = 0; i < m; i++) { lr[i] = Math.log(closes[i + n] / closes[i]); mean += lr[i]; }
    mean /= m;
    let itm = 0, sum = 0, worst = 0;
    for (let i = 0; i < m; i++) {
      const owe = strike - price * Math.exp(lr[i] - mean);
      if (owe > 0) { itm++; sum += owe; if (owe > worst) worst = owe; }
    }
    return { itm: (itm / m) * 100, loss: sum / m, worst, windows: m, years: closes.length / 252 };
  }

  // Score 0-100: how well the put fits what research on put selling found matters, weighted roughly by how strong
  // that evidence is. A screening aid, not a forecast.
  //   25  Edge: the premium against its fair value at the forecast volatility (forecastVol). Put writing earns its keep
  //       when options price in more movement than follows (Cboe PutWrite studies; Goyal & Saretto 2009). Without
  //       enough price history, IV against HV stands in.
  //   10  History check: premium minus the average payout the same put would have owed over ~5 years of this stock's
  //       own moves (fat tails included, which the model in Edge misses).
  //   25  Pay for the risk: yield per year (up to 15) and how many expected moves the strike sits below (up to 10).
  //   20  Cost: bid/ask spread (up to 15; it eats short-dated trades most) and open interest (up to 5).
  //   10  IV against its own saved history (IV rank; 5 until 20 days are saved). Evidence here is mixed, so weight is low.
  //   10  Trend: above the 50- and 200-day averages 10, mixed 5, below both 0.
  //  -25  Earnings before expiry (options tend to be cheap going into earnings: Chung & Louis 2017; Gao, Xing & Zhang 2018).
  //  -10  Steep put skew (a steep skew has preceded weaker stock returns: Xing, Zhang & Zhao 2010).
  //  -15  Premium under $10 a contract (fees and the spread take most of it).
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x || 0);
  // Return per week on the cash set aside: premium ÷ (strike − premium), scaled to 7 days.
  const weekly = (prem, strike, days) => (prem / (strike - prem)) * (7 / Math.max(1, days)) * 100;

  function score(r) {
    let s = Number.isFinite(r.edgePct) ? 25 * clamp01((r.edgePct + 10) / 50) : Number.isFinite(r.ivhv) ? 25 * clamp01((r.ivhv - 0.9) / 0.6) : 8;
    s += Number.isFinite(r.histPct) ? 10 * clamp01((r.histPct + 20) / 60) : 5;
    s += 15 * clamp01(r.yield / 40) + 10 * clamp01(r.sd / 1.5);
    s += 15 * clamp01((25 - r.spread) / 22) + 5 * clamp01(r.oi / 500);
    s += Number.isFinite(r.ivr) ? 10 * clamp01(r.ivr / 50) : 5;
    s += r.trend === 'up' ? 10 : r.trend === 'mixed' || !r.trend ? 5 : 0;
    if (r.earnBefore) s -= 25;
    if (r.steep) s -= 10;
    if (r.prem * 100 < 10) s -= 15; // under $10 a contract: fees and the spread take most of it
    return Math.max(0, Math.min(100, Math.round(s)));
  }

  // Daily closes (split-adjusted) for many symbols, 20 per Yahoo "spark" request: Map(symbol -> [close...]).
  // Five years by default: enough for the history check to include a bear market (2022).
  async function closesFor(syms, range = '5y') {
    const out = new Map(), chunks = [];
    for (let i = 0; i < syms.length; i += 20) chunks.push(syms.slice(i, i + 20));
    await Promise.all(chunks.map(async (c) => {
      try {
        const r = await fetch(`/yf/v7/finance/spark?symbols=${c.map(encodeURIComponent).join(',')}&range=${range}&interval=1d`);
        if (!r.ok) return;
        const j = await r.json();
        for (const row of (j.spark && j.spark.result) || []) {
          const q = row.response && row.response[0] && row.response[0].indicators && row.response[0].indicators.quote && row.response[0].indicators.quote[0];
          if (q && q.close) out.set(row.symbol, q.close.filter((v) => v != null && v > 0));
        }
      } catch (_) {}
    }));
    return out;
  }

  // Results tracker: puts followed to expiry, so you can see how picks actually turn out (pricing only; nothing is
  // sent anywhere). Local-only key: [{g: 'mine' | 'top10', sym, t: added ms, exp: expiry ms (00:00 UTC), days,
  // strike, prem (mid), bid, price, delta, score, res: {close, pnl per share} once expired}].
  const TRACK_KEY = 'cw.sync.track';
  const tkey = (t) => `${t.sym}|${t.exp}|${t.strike}`;
  function loadTrack() { try { const a = JSON.parse(localStorage.getItem(TRACK_KEY)); return Array.isArray(a) ? a : []; } catch (_) { return []; } }
  function saveTrack(a) { try { localStorage.setItem(TRACK_KEY, JSON.stringify(a)); } catch (_) {} }
  const trackEntry = (r, g) => ({ g, sym: r.sym, t: Date.now(), exp: r.exp, days: r.days, strike: r.strike, prem: +r.prem.toFixed(3), bid: r.bid, price: +r.price.toFixed(2), delta: +r.delta.toFixed(3), score: r.score });
  // Fills in the close on the expiry day for tracked puts that have expired (US options stop at 21:00 UTC).
  async function resolveTrack(list) {
    const due = list.filter((t) => !t.res && Date.now() > t.exp + 22 * 36e5), bySym = new Map();
    for (const t of due) (bySym.get(t.sym) || bySym.set(t.sym, []).get(t.sym)).push(t);
    let changed = false;
    await Promise.all([...bySym].map(async ([sym, ts]) => {
      try {
        const from = Math.min(...ts.map((t) => t.exp)) / 1000 - 7 * 86400, to = Math.max(...ts.map((t) => t.exp)) / 1000 + 4 * 86400;
        const j = await (await fetch(`/yf/v8/finance/chart/${encodeURIComponent(sym)}?period1=${Math.floor(from)}&period2=${Math.floor(to)}&interval=1d`)).json();
        const res = j.chart.result[0], cl = res.indicators.quote[0].close, days = res.timestamp.map((s) => isoDay(s * 1000));
        for (const t of ts) {
          const d = isoDay(t.exp);
          if (!days.some((x) => x >= d)) continue; // the expiry day's bar isn't in yet
          let close = NaN;
          for (let i = 0; i < days.length; i++) if (days[i] <= d && cl[i] > 0) close = cl[i];
          if (!(close > 0)) continue;
          t.res = { close: +close.toFixed(2), pnl: +(t.prem - Math.max(0, t.strike - close)).toFixed(3) };
          changed = true;
        }
      } catch (_) {}
    }));
    return changed;
  }

  // Market check shown above the table: VIX, VIX ÷ VIX3M (above 1 = backwardation: near-term fear above longer-term,
  // when swings run much wider and short-volatility strategies have taken their worst losses) and SPY against its
  // 200-day average. A sizing signal, not a forecast of direction.
  async function marketCheck() {
    const c = await closesFor(['^VIX', '^VIX3M', 'SPY'], '1y');
    const last = (s) => { const a = c.get(s) || []; return a[a.length - 1]; };
    const vix = last('^VIX'), v3 = last('^VIX3M'), spy = c.get('SPY') || [];
    const sma200 = avg(spy, 200), spyNow = spy[spy.length - 1];
    if (!(vix > 0)) return null;
    const ratio = v3 > 0 ? vix / v3 : NaN;
    const level = ratio >= 1 ? 'bad' : ratio >= 0.95 || vix >= 25 || spyNow < sma200 ? 'warn' : 'ok';
    return { vix, v3, ratio, spyAbove: Number.isFinite(sma200) ? spyNow > sma200 : null, level };
  }

  // The "How to use" page (the ? button in the scanner's header): opens in its own tab/window with the app's theme
  // colours; where a new window can't open (pop-up blocked, Android app), it shows over the scanner instead.
  const HELP = `
<h1>How to use the put-selling scanner</h1>
<p class="note">Pricing only, not advice. The scanner reads option prices and never places orders. Selling a put means
you may have to buy 100 shares at the strike, so a stock that falls hard can lose far more than the premium you collected.</p>

<h2>Quick start</h2>
<ol>
<li>Pick a <b>Strategy</b> at the top (start with <b>Classic monthly</b>). It sets the delta, days to expiry, minimum IV and filters, then scans.</li>
<li>Wait for the status line to say <b>scanned</b> (about a minute; a few minutes with Schwab connected).</li>
<li>The list is sorted by <b>Score</b>, best first. The <b>#</b> column is each put's rank by score (1 = best), whatever column you sort by.</li>
<li>Work down from the top with the checklist below. Hover a row for the company name, data source and breakeven.</li>
<li>Click a row to open that stock's chart in the main window and look for support below the strike.</li>
</ol>

<h2>Ranking: best to worst</h2>
<p>Click the <b>Score</b> heading so its arrow points down (▼): highest score first, lowest last. Click again to reverse it.
Any heading sorts that way, and the <b>#</b> column keeps showing the score rank so you can sort by yield or expiry and still see which puts rate best.</p>
<p>What the score means:</p>
<table>
<tr><th>Score</th><th>Reading</th></tr>
<tr><td class="up">60–100</td><td>Fits most of what research found matters: IV well above how much the stock really moves, a fair yield, a strike well below the price, tight spreads, no earnings before expiry.</td></tr>
<tr><td>35–59</td><td>Mixed: one or two weak spots. Hover and check the columns to see which.</td></tr>
<tr><td class="down">0–34</td><td>Weak: usually IV at or below real volatility, earnings before expiry, wide spreads or a tiny premium.</td></tr>
</table>
<p>How it adds up (100 points):</p>
<ul>
<li><b>25</b> Edge: the premium against what the put is worth if the stock keeps moving as it has lately. Options pricing in more movement than follows is the main reason put selling has paid over time. (IV ÷ HV stands in when there isn't enough price history.)</li>
<li><b>10</b> History check: the premium against what the same put would have owed, on average, over about 5 years of this stock's own moves.</li>
<li><b>25</b> Yield per year (15) and how many expected moves the strike sits below the price (10).</li>
<li><b>20</b> Bid/ask spread (15) and open interest (5): what it costs to get in and out.</li>
<li><b>10</b> IV rank, once 20 days of IV are saved (the evidence for it is mixed, so it counts for little).</li>
<li><b>10</b> Trend: up 10, mixed 5, down 0.</li>
<li>Minus <b>25</b> for earnings before expiry, <b>15</b> for a premium under $10 a contract, <b>10</b> for a steep put skew.</li>
</ul>
<p>The score is a screening aid, not a forecast. Two puts with the same score can carry very different risk, so use the checklist.</p>

<h2>Checklist before you pick one</h2>
<ol>
<li><b>Would you be happy to own 100 shares at the strike?</b> If not, skip it, whatever the score.</li>
<li><b>Earnings</b> isn't red (red means the report comes before the expiry).</li>
<li><b>Market</b> line (above the filters) isn't red. Red means near-term fear is above longer-term (VIX above VIX3M), when put sellers have taken their worst losses: many sellers go smaller or wait.</li>
<li><b>Edge</b> positive, ideally 15% or more (shown green), and <b>Hist net</b> positive: the premium has covered this stock's own drops in the past.</li>
<li><b>Moves</b> of about 1 or more: the stock would need roughly a one-standard-deviation drop to reach the strike.</li>
<li><b>Spread</b> under 10% and <b>Open int.</b> over 100 (red when not), so you can get out at a fair price.</li>
<li><b>Skew</b> not red. Red means far-out puts are priced unusually rich, which has tended to come before bad news.</li>
<li><b>Cash</b> (strike × 100) fits what you'd set aside, and you aren't stacking several puts on the same kind of stock.</li>
<li>On the chart, the strike sits near or below a level where the stock has found support before.</li>
</ol>

<h2>The settings</h2>
<ul>
<li><b>Strategy:</b> ready-made setups. Every one scans everything (your watchlists, the popular 200 and the high-IV names).
<ul>
<li><i>1% a week (weekly)</i>: weeklies 4–10 days out, at the farthest-out strike that still pays at least 1% a week on the cash set aside. See the note on 1% a week below.</li>
<li><i>Classic monthly</i>: 30–45 days, 0.20 delta. The most-studied approach.</li>
<li><i>Short-dated weekly</i>: 7–14 days, 0.10 delta. Smaller premiums, collected more often; spreads matter more.</li>
<li><i>High IV premium</i>: IV 40%+, 21–35 days. Bigger premiums, bigger moves.</li>
<li><i>Far out of the money</i>: 0.10 delta, at least one expected move below the price. More room, less premium.</li>
<li><i>Stocks to own (wheel)</i>: 0.30 delta, not in a downtrend. For stocks you'd be glad to buy.</li>
</ul>
Changing any setting by hand switches it to <i>Custom</i>.</li>
<li><b>Strike by:</b> <i>Delta</i> picks the strike nearest the delta you choose. <i>≥ 1% a week</i> (or 0.5%, 1.5%, 2%) picks the lowest strike whose premium still pays that much per week on the cash set aside, so you get the most room for the return you want. Stocks that can't pay it in the chosen days don't show. Delta is greyed out while this is on.</li>
<li><b>Delta:</b> roughly the chance the put ends in the money. Lower (0.05–0.15) puts the strike farther below the price with less premium; higher (0.25–0.30) is closer, with more premium and more risk of being assigned.</li>
<li><b>Days to expiry:</b> 4–10 and 7–14 for weekly options, up to 45–60. The scanner picks the expiry nearest the middle.</li>
<li><b>Min IV:</b> hides stocks whose at-the-money IV is below it. Use it to find richer premiums.</li>
<li><b>Stocks:</b> <i>Everything</i> (about 250: all your watchlists, the 200 most-traded optionable stocks and ETFs, and about 45 high-IV names), or any one of those. A full scan takes about a minute on Yahoo, a few minutes with Schwab.</li>
<li><b>Max cash $:</b> hides puts that tie up more than this per contract.</li>
<li><b>Filters</b> (tick boxes): hide puts that fail them. The score already counts most of these, so if a preset shows nothing, untick a filter and sort by score instead.</li>
</ul>

<h2>The columns</h2>
<ul>
<li><b>#</b>: rank by score (1 = best). <b>Score</b>: 0–100, as above.</li>
<li><b>IV</b>: implied volatility at the money for that expiry. <b>HV</b>: how much the stock really moved (hover for 30-day and 1-year). <b>IV/HV</b>: above 1 means options price in more movement than the stock has had.</li>
<li><b>IV rank</b>: where today's IV sits between the lowest (0) and highest (100) the scanner has saved. Until 20 days are saved it shows how many days it has (for example "3d"). Scan once a day to build it up.</li>
<li><b>Earnings</b>: next report; red when before the expiry, "?" when the date isn't confirmed.</li>
<li><b>Expiry</b>, <b>Strike</b>, <b>Delta</b>, <b>Bid / ask</b>, <b>Spread</b> (ask − bid as a % of the middle price), <b>Open int.</b> (contracts open at that strike).</li>
<li><b>Premium</b>: the middle price per share; × 100 for one contract.</li>
<li><b>Ret/wk</b>: premium ÷ (strike − premium) per week, on the cash set aside. Uses the mid price.</li>
<li><b>Yield/yr</b>: premium ÷ (strike − premium), annualized. Short expiries annualize to big numbers from small premiums, so compare like with like.</li>
<li><b>Cushion</b>: how far the price can fall before reaching the strike. <b>Moves</b>: that drop measured in expected moves (price × IV × √(days ÷ 365)); hover for the dollar amount.</li>
<li><b>Skew</b>: the strike's IV minus the at-the-money IV, in points. Red = steep; grey = below −3, almost always stale after-hours quotes.</li>
<li><b>Chance OTM</b>: rough chance of expiring worthless (1 − delta). <b>Trend</b>: up = above the 50- and 200-day averages, down = below both. <b>Cash</b>: strike × 100.</li>
</ul>

<h2>Edge, history check and the market line</h2>
<ul>
<li><b>Edge</b>: how much the premium is above (+) or below (−) what the put is worth if the stock keeps moving as it has, using a blend of its last week, month and year of price moves. Hover for the fair value and the dollars per contract. It's the most direct measure of what put sellers get paid for. It assumes smooth, bell-curve moves, so for far-out strikes it runs a little high; the history check covers that.</li>
<li><b>Hist ITM</b>: of every stretch of the same number of days in the last ~5 years, the share when this stock ended below this strike (its average drift taken out, so a big run-up doesn't flatter it). Compare it with 100% − Chance OTM: a much higher number means the stock drops harder than its options suggest.</li>
<li><b>Hist net</b>: the premium minus the average the put would have owed over those stretches, in dollars per contract. Green means the premium has more than paid for this stock's own drops; red means it hasn't. Hover for the worst case. The past doesn't promise the future, but a put that would have lost money on average over 5 years deserves a second look.</li>
<li><b>Market</b> (the line above the filters): VIX, VIX ÷ VIX3M and SPY against its 200-day average. Green: calm, the usual backdrop for put selling. Amber: fear rising, VIX high or SPY in a downtrend. Red: VIX above VIX3M (backwardation), when swings run much wider and short-volatility strategies have taken their worst losses. It's a signal to size down, not a forecast of direction.</li>
</ul>

<h2>Tracking results</h2>
<ul>
<li>Click <b>☆</b> at the start of a row to follow that put to expiry (it turns ★). <b>Track top 10</b> follows the 10 best-ranked puts shown, as a benchmark for the scanner's own picks.</li>
<li><b>Tracked</b> shows each one: open puts with how far the price is above the strike; ended ones with whether they expired worthless and the profit or loss per contract (premium minus what was owed at the expiry-day close).</li>
<li>The summary at the top gives, for your picks and for the top 10 separately: how many expired worthless, the total and worst result, and the average return per week. After a couple of months it tells you whether a strategy actually works for you, which no score can.</li>
<li>Results assume the put was sold at the middle price when you tracked it and held to expiry. Nothing is sent to a broker; tracked puts are saved in this browser only.</li>
</ul>

<h2>Tips</h2>
<ul>
<li><b>Scan during market hours.</b> Outside them Yahoo's quotes go stale and wide, so spreads, skew and scores look worse than they really are.</li>
<li><b>Connect Schwab</b> (PC) for real-time prices and Schwab's own delta and IV. Without it, prices are 15 minutes delayed.</li>
<li><b>Low scores across the board</b> usually mean implied volatility is below what stocks have actually been doing, a time when put selling has paid least. Waiting is a choice too.</li>
<li><b>Don't chase yield.</b> A very high yield usually means the market expects a big move. Check Earnings, Skew and the chart first.</li>
<li><b>Spread your risk</b> across different kinds of stocks, and keep the cash for assignment set aside.</li>
<li><b>Managing:</b> many sellers buy back the put at about half the premium, or with about 21 days left on a monthly. Studies disagree on whether that beats holding to expiry, but it frees up cash and cuts the time you're exposed.</li>
<li><b>Weekly puts</b> collect premium more often but leave little room for mistakes: stick to tight spreads and avoid earnings weeks.</li>
</ul>

<h2>About 1% a week</h2>
<ul>
<li>1% a week is about 52% a year before compounding. Only options pricing in big moves pay that: usually stocks with IV of 40–60% or more, at strikes close to the price (often a 0.25–0.35 delta).</li>
<li>That means being assigned in a fair share of weeks, often one in four or more. One bad week can wipe out months of 1% weeks, so the gap to the strike (Cushion and Moves) matters as much as the return.</li>
<li>Ret/wk uses the mid price. Fills are often nearer the bid, so the real return can be a bit lower; tight spreads keep the two close.</li>
<li>To see which stocks can pay it with the most room, use the <i>1% a week</i> preset and sort by <b>Cushion</b> or <b>Moves</b>; to lean on the research, sort by <b>Score</b>.</li>
</ul>
`;

  function openHelp(host) {
    const css = getComputedStyle(document.documentElement), v = (n) => css.getPropertyValue(n).trim();
    const style = `:root{--bg:${v('--bg')};--panel:${v('--panel')};--border:${v('--border')};--text:${v('--text')};--muted:${v('--muted')};--accent:${v('--accent')};--up:${v('--up')};--down:${v('--down')};color-scheme:${css.colorScheme || 'dark'}}` +
      'body{margin:0;background:var(--bg);color:var(--text);font:14px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
      '.wrap{max-width:820px;margin:0 auto;padding:24px 28px 48px}h1{font-size:22px;margin:0 0 12px}h2{font-size:17px;margin:28px 0 8px;padding-top:12px;border-top:1px solid var(--border)}' +
      'b{color:var(--text)}li{margin:4px 0}ul ul{margin:4px 0}.note{color:var(--muted);background:var(--panel);border:1px solid var(--border);border-radius:8px;padding:10px 12px}' +
      'table{border-collapse:collapse;margin:8px 0}th,td{border:1px solid var(--border);padding:6px 10px;text-align:left;vertical-align:top}th{background:var(--panel);color:var(--muted)}' +
      '.up{color:var(--up);font-weight:700}.down{color:var(--down);font-weight:700}';
    let w = null;
    // Not in the Android app: its WebView would load the new page in place of the app.
    if (!document.documentElement.classList.contains('android')) try { w = window.open('', 'candlewick-scanner-help'); } catch (_) { w = null; }
    if (w) {
      try {
        w.document.open();
        w.document.write(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>How to use the scanner · Candlewick</title><style>${style}</style></head><body><div class="wrap">${HELP}</div></body></html>`);
        w.document.close();
        w.focus();
        return;
      } catch (_) {}
    }
    // No new window: show it over the scanner, with a Close button.
    let p = host.querySelector('.sc-help');
    if (!p) {
      p = document.createElement('div');
      p.className = 'sc-help';
      p.innerHTML = `<button class="btn sc-help-close">Close</button><div class="sc-help-body">${HELP}</div>`;
      p.querySelector('.sc-help-close').onclick = () => p.remove();
      host.appendChild(p);
    }
  }

  class Scanner {
    constructor(host, opts) {
      this.host = host;
      this.opts = opts; // {settings, onSettings(s), watchlist(): [symbols], onPick(sym)}
      this.s = { ...DEFAULTS, ...(opts.settings || {}) };
      // Settings saved before the popular 200: the High IV preset used to switch to its 46 names, and that stuck.
      if (!(opts.settings || {}).v) this._set({ v: 2, list: 'all' });
      this.el = document.createElement('div');
      this.el.className = 'scanner';
      this.el.innerHTML =
        '<div class="sc-head">' +
          '<b class="sc-title">Put-selling scanner</b>' +
          `<label>Strategy <select data-k="preset">${PRESETS.map((p) => `<option value="${p.id}"${p.tip ? ` title="${esc(p.tip)}"` : ''}>${p.label}</option>`).join('')}</select></label>` +
          `<label title="Delta: the strike nearest the delta below. A % a week: the farthest-out strike whose premium is at least that much of the cash set aside, per week">Strike by <select data-k="target">${TARGETS.map((t) => `<option value="${t.v}">${t.label}</option>`).join('')}</select></label>` +
          `<label class="sc-delta" title="Lower delta = strike farther below the price: less premium, more room">Delta <select data-k="delta">${DELTAS.map((d) => `<option value="${d}">${d.toFixed(2)}</option>`).join('')}</select></label>` +
          `<label>Days to expiry <select data-k="window">${WINDOWS.map((w) => `<option value="${w.id}">${w.min}–${w.max}</option>`).join('')}</select></label>` +
          `<label title="At-the-money implied volatility">Min IV <select data-k="minIv">${MIN_IV.map((v) => `<option value="${v}">${v ? v + '%' : 'any'}</option>`).join('')}</select></label>` +
          `<label>Stocks <select data-k="list">${LISTS.map((l) => `<option value="${l.id}">${l.label}</option>`).join('')}</select></label>` +
          '<label title="Leave empty for no limit">Max cash $ <input data-k="maxCash" type="number" min="0" step="500" placeholder="any"></label>' +
          '<button class="btn sc-go">Scan again</button>' +
          '<button class="btn sc-help-btn" title="How to use the scanner: settings, columns, ranking and tips (opens a new page)">? Help</button>' +
          '<button class="btn sc-top10" title="Track the 10 best-ranked puts shown, to see how the scanner\'s picks turn out">Track top 10</button>' +
          '<button class="btn sc-tracked" title="Tracked puts: how they are doing, and how they ended">Tracked</button>' +
          '<span class="sc-status"></span>' +
        '</div>' +
        '<div class="sc-market"></div>' +
        `<div class="sc-filters">${FILTERS.map((f) => `<label><input type="checkbox" data-f="${f.id}"> ${f.label}</label>`).join('')}</div>` +
        '<div class="sc-body"><table class="sc-table"><thead></thead><tbody></tbody></table><div class="sc-trackview" hidden></div></div>' +
        '<div class="sc-foot">Pricing only, not advice. Selling a put can lose far more than the premium if the stock falls. ' +
          'One put per stock: the strike nearest the chosen delta (or the farthest-out strike paying the chosen % a week) in the expiry closest to the middle of the range. ' +
          'Yield/yr = premium ÷ (strike − premium), annualized; Ret/wk is the same per week. Chance OTM ≈ 1 − delta. Expected move = price × IV × √(days ÷ 365). ' +
          'IV rank appears after 20 days of saved IV. Click a row to open the chart. ' +
          '<details><summary>How the score works</summary>' +
          '<b>25</b> Edge: the premium against its value if the stock keeps moving as it has (last week, month and year blended): put selling pays when options price in more movement than follows. ' +
          '<b>10</b> History check: the premium against what the same put would have owed, on average, over about 5 years of this stock\'s own moves. ' +
          '<b>25</b> Yield per year and how many expected moves the strike sits below. ' +
          '<b>20</b> Bid/ask spread and open interest: costs eat short-dated trades most. ' +
          '<b>10</b> IV rank (evidence for it is mixed, so it counts for little). ' +
          '<b>10</b> Trend. Minus <b>25</b> for earnings before expiry, <b>15</b> for a premium under $10 a contract, and <b>10</b> for a steep put skew (far-out puts priced much richer than at the money, which has tended to come before weaker stock returns). ' +
          'Many sellers also take profits at about half the premium or close with about 21 days left on monthly trades; studies disagree on whether that beats holding to expiry.</details></div>';
      host.appendChild(this.el);
      this.status = this.el.querySelector('.sc-status');
      this.tbody = this.el.querySelector('tbody');
      this.thead = this.el.querySelector('thead');
      this.el.querySelectorAll('[data-k]').forEach((x) => {
        const k = x.dataset.k;
        x.onchange = () => {
          const v = k === 'delta' || k === 'minIv' || k === 'target' ? Number(x.value) : k === 'maxCash' ? Math.max(0, Number(x.value) || 0) : x.value;
          if (k === 'preset') {
            const p = PRESETS.find((q) => q.id === v);
            this._set({ preset: v, ...(p && p.set ? { ...p.set, sort: 'score', dir: -1 } : {}) });
            this._sync();
            if (p && p.set) this.scan();
            return;
          }
          this._set({ [k]: v, ...(['delta', 'target', 'window', 'minIv', 'list'].includes(k) ? { preset: 'custom' } : {}) });
          this._sync();
          // A new delta, window or list needs new contracts; min IV and max cash only filter what's there.
          if (k === 'maxCash' || k === 'minIv') this.render(); else this.scan();
        };
      });
      this.el.querySelectorAll('[data-f]').forEach((x) => {
        x.onchange = () => {
          const f = new Set(this.s.filters);
          if (x.checked) f.add(x.dataset.f); else f.delete(x.dataset.f);
          this._set({ filters: [...f], preset: 'custom' });
          this._sync();
          this.render();
        };
      });
      this._sync();
      this.el.querySelector('.sc-go').onclick = () => this.scan();
      this.el.querySelector('.sc-help-btn').onclick = () => openHelp(this.el);
      this.thead.onclick = (e) => {
        const th = e.target.closest('[data-sort]');
        if (!th) return;
        const k = th.dataset.sort;
        this._set(this.s.sort === k ? { dir: -this.s.dir } : { sort: k, dir: k === 'sym' || k === 'spread' || k === 'earn' || k === 'rank' || k === 'histItm' ? 1 : -1 });
        this.render();
      };
      this.tbody.onclick = (e) => {
        const tr = e.target.closest('tr[data-sym]');
        if (!tr) return;
        if (e.target.closest('.sc-trk')) { // ☆: track / stop tracking this put
          const r = (this.shown || []).find((x) => x.sym === tr.dataset.sym);
          if (!r) return;
          const list = loadTrack(), i = list.findIndex((t) => t.g === 'mine' && tkey(t) === tkey(r));
          if (i >= 0) list.splice(i, 1); else list.push(trackEntry(r, 'mine'));
          saveTrack(list);
          this._trackBtn();
          this.render();
          return;
        }
        if (this.opts.onPick) this.opts.onPick(tr.dataset.sym);
      };
      this.market = this.el.querySelector('.sc-market');
      this.table = this.el.querySelector('.sc-table');
      this.trackView = this.el.querySelector('.sc-trackview');
      this.el.querySelector('.sc-top10').onclick = () => {
        const top = (this.shown || []).slice().sort((a, b) => a.rank - b.rank).slice(0, 10);
        if (!top.length) { this.status.textContent = 'Scan first: nothing to track yet.'; return; }
        const list = loadTrack(), have = new Set(list.filter((t) => t.g === 'top10').map(tkey));
        const add = top.filter((r) => !have.has(tkey(r)));
        saveTrack(list.concat(add.map((r) => trackEntry(r, 'top10'))));
        this.status.textContent = add.length ? `Tracking the top ${add.length} as the scanner's picks. See Tracked.` : 'Those are already tracked.';
        this._trackBtn();
      };
      this.el.querySelector('.sc-tracked').onclick = () => this._showTrack(this.trackView.hidden);
      this.trackView.onclick = (e) => {
        const x = e.target.closest('[data-del]'), b = e.target.closest('.sc-back'), c = e.target.closest('.sc-clear');
        if (b) return this._showTrack(false);
        if (x) { const list = loadTrack(); list.splice(+x.dataset.del, 1); saveTrack(list); this._renderTrack(); }
        if (c) {
          if (!c.dataset.sure) { c.dataset.sure = '1'; c.textContent = 'Click again to clear them all'; return; }
          saveTrack([]); this._renderTrack();
        }
      };
      this._trackBtn();
      this.open = false; this.rows = null; this.run = 0;
    }

    _trackBtn() {
      const n = loadTrack().length;
      this.el.querySelector('.sc-tracked').textContent = n ? `Tracked (${n})` : 'Tracked';
    }
    _showTrack(on) {
      this.trackView.hidden = !on;
      this.table.hidden = on;
      this.el.querySelector('.sc-tracked').classList.toggle('on', on);
      if (on) this._renderTrack(); else this.render();
    }
    // The Tracked view: a summary for your picks and the scanner's top 10, then every tracked put.
    async _renderTrack() {
      const tv = this.trackView;
      let list = loadTrack();
      if (!list.length) {
        tv.innerHTML = '<p class="sc-tnote">Nothing tracked yet. Click ☆ on a row to follow that put to expiry, or <b>Track top 10</b> to follow the scanner\'s best-ranked puts. ' +
          'After each expiry the result fills in here, so over a few weeks you can see how often the puts expired worthless and what they made. <button class="btn sc-back">Back to the scan</button></p>';
        return;
      }
      tv.innerHTML = '<p class="sc-tnote">Checking prices…</p>';
      if (await resolveTrack(list)) saveTrack(list); else list = loadTrack();
      const open = [...new Set(list.filter((t) => !t.res).map((t) => t.sym))];
      const now = open.length ? await closesFor(open, '5d') : new Map();
      if (tv.hidden) return;
      const money = (v) => (Number.isFinite(v) ? (v >= 0 ? '+$' : '−$') + Math.abs(Math.round(v)).toLocaleString() : '—');
      const wk = (t) => (t.res ? (t.res.pnl / (t.strike - t.prem)) * (7 / Math.max(1, t.days)) * 100 : NaN);
      const sum = (g, label) => {
        const a = list.filter((t) => t.g === g), done = a.filter((t) => t.res);
        if (!a.length) return '';
        const won = done.filter((t) => t.res.close >= t.strike).length, pnl = done.reduce((s, t) => s + t.res.pnl * 100, 0);
        const avgWk = done.length ? done.reduce((s, t) => s + wk(t), 0) / done.length : NaN;
        const worst = done.length ? Math.min(...done.map((t) => t.res.pnl * 100)) : NaN;
        return `<div class="sc-tsum"><b>${label}</b> ${a.length} tracked · ${a.length - done.length} open` +
          (done.length ? ` · ${done.length} ended: <b>${Math.round((won / done.length) * 100)}%</b> expired worthless · total <b class="${pnl >= 0 ? 'up' : 'down'}">${money(pnl)}</b> (one contract each) · ` +
            `average <b>${(avgWk >= 0 ? '+' : '−') + Math.abs(avgWk).toFixed(2)}%</b> a week · worst ${money(worst)}` : ' · no results until the first expiry') + '</div>';
      };
      const rows = list.map((t, i) => ({ t, i })).sort((a, b) => a.t.exp - b.t.exp || a.t.sym.localeCompare(b.t.sym)).map(({ t, i }) => {
        const c = now.get(t.sym), px = t.res ? t.res.close : c && c[c.length - 1];
        const status = t.res ? (t.res.close >= t.strike ? '<span class="up">Expired worthless</span>' : '<span class="down">Ended below the strike</span>')
          : px > 0 ? (px >= t.strike ? `<span class="muted">Open · ${(((px - t.strike) / px) * 100).toFixed(1)}% above the strike</span>` : '<span class="down">Open · below the strike</span>') : '<span class="muted">Open</span>';
        return `<tr><td class="muted">${t.g === 'mine' ? 'Yours' : 'Top 10'}</td><td class="sym">${esc(t.sym)}</td><td>${addedFmt.format(t.t)}</td><td>${dateFmt.format(t.exp)}</td>` +
          `<td>${t.strike.toFixed(2)}</td><td>${t.prem.toFixed(2)}</td><td>${t.price.toFixed(2)}</td><td>${px > 0 ? px.toFixed(2) : '—'}</td><td>${status}</td>` +
          `<td class="${t.res ? (t.res.pnl >= 0 ? 'up' : 'down') : ''}">${t.res ? money(t.res.pnl * 100) : '—'}</td><td>${t.res ? wk(t).toFixed(2) + '%' : '—'}</td>` +
          `<td><button class="sc-del" data-del="${i}" title="Stop tracking">×</button></td></tr>`;
      }).join('');
      tv.innerHTML = '<div class="sc-thead"><button class="btn sc-back">Back to the scan</button> <button class="btn sc-clear">Clear all</button></div>' +
        sum('mine', 'Your picks:') + sum('top10', 'Scanner\'s top 10:') +
        '<table class="sc-table"><thead><tr><th>Who</th><th>Symbol</th><th>Added</th><th>Expiry</th><th>Strike</th><th>Premium</th><th>Price then</th>' +
        '<th title="Latest price while open; the close on the expiry day once ended">Price now</th><th>Result</th><th title="Premium minus what was owed at expiry, per contract">P&amp;L</th><th>Ret/wk</th><th></th></tr></thead>' +
        `<tbody>${rows}</tbody></table>` +
        '<p class="sc-tnote">Results assume the put was sold at the middle price when tracked and held to expiry (fills are often nearer the bid). ' +
        'A put that ends below the strike counts the loss at the expiry-day close, as if the shares were sold then. Saved in this browser only.</p>';
      this._trackBtn();
    }

    async _market() {
      let m = null;
      try { m = await marketCheck(); } catch (_) {}
      if (!m) { this.market.innerHTML = ''; return; }
      const txt = m.level === 'bad' ? 'Backwardation: near-term fear is above longer-term. Swings run much wider now, and put sellers have taken their worst losses in times like this. Many sellers go smaller or wait.'
        : m.level === 'warn' ? (m.ratio >= 0.95 ? 'VIX is close to its 3-month level: fear is rising. Consider smaller positions.' : m.vix >= 25 ? 'VIX is high: premiums are rich, but swings are big.' : 'SPY is below its 200-day average: markets in a downtrend have seen deeper drops.')
        : 'Calm: VIX below its 3-month level, the usual backdrop for put selling.';
      this.market.className = 'sc-market ' + m.level;
      this.market.innerHTML = `<b>Market</b> VIX ${m.vix.toFixed(1)} · VIX ÷ VIX3M ${Number.isFinite(m.ratio) ? m.ratio.toFixed(2) : '—'} · SPY ${m.spyAbove == null ? '—' : m.spyAbove ? 'above' : 'below'} its 200-day · <span>${txt}</span>`;
    }

    _set(p) { this.s = { ...this.s, ...p }; if (this.opts.onSettings) this.opts.onSettings(this.s); }
    // Show the settings in the controls (after a preset changes several at once).
    _sync() {
      this.el.querySelectorAll('[data-k]').forEach((x) => { const k = x.dataset.k; x.value = k === 'maxCash' ? (this.s.maxCash || '') : String(this.s[k]); });
      this.el.querySelectorAll('[data-f]').forEach((x) => { x.checked = this.s.filters.includes(x.dataset.f); });
      // Delta doesn't apply while the strike is chosen by a weekly return.
      const d = this.el.querySelector('.sc-delta');
      d.classList.toggle('off', this.s.target > 0);
      d.querySelector('select').disabled = this.s.target > 0;
    }

    show() { this.open = true; this.el.classList.add('open'); if (!this.rows && !this.busy) this.scan(); else this.render(); }
    hide() { this.open = false; this.el.classList.remove('open'); }

    // Which stocks: the watchlist's stocks and ETFs (no indexes, futures, crypto, forex or inverted symbols), and/or POPULAR.
    universe() {
      const watch = (this.opts.watchlist() || []).filter((s) => /^[A-Z][A-Z0-9]{0,5}(-[A-Z])?$/.test(s) && global.CW.symbolInfo(s).source === 'yahoo');
      const L = this.s.list;
      const l = L === 'watch' ? watch : L === 'popular' ? POPULAR : L === 'highiv' ? HIGH_IV : L === 'all' ? [...watch, ...POPULAR, ...HIGH_IV] : [...watch, ...POPULAR];
      return [...new Set(l)];
    }

    async scan() {
      const run = ++this.run, syms = this.universe(), F = global.CW.DataFeed;
      const win = WINDOWS.find((w) => w.id === this.s.window) || WINDOWS.find((w) => w.id === '30-45');
      this.busy = true;
      this.rows = [];
      this.errors = 0;
      this.notFound = 0;
      this.render();
      if (!syms.length) { this.busy = false; this.status.textContent = 'No stocks in this list.'; return; }
      this.status.textContent = `Scanning ${syms.length} stocks…`;
      this._market();
      const closes = await closesFor(syms);
      if (run !== this.run) return;
      const hist = ivHistory(), queue = syms.slice();
      let done = 0;
      const worker = async () => {
        while (queue.length && run === this.run) {
          const sym = queue.shift();
          try {
            const row = await this._one(sym, win, closes.get(sym) || [], F);
            if (run !== this.run) return;
            if (row) {
              if (Number.isFinite(row.iv)) Object.assign(row, (({ rank, days }) => ({ ivr: rank, ivrDays: days }))(ivRank(addIv(hist, sym, row.iv), row.iv)));
              row.score = score(row);
              this.rows.push(row);
            }
          } catch (e) { this.errors++; if (/ 404$/.test(e && e.message)) this.notFound++; }
          done++;
          if (run === this.run) {
            this.status.textContent = `Scanning… ${done} of ${syms.length}`;
            if (done % 8 === 0) this.render();
          }
        }
      };
      await Promise.all([0, 1, 2, 3].map(worker));
      if (run !== this.run) return;
      saveIvHistory(hist);
      this.busy = false;
      this.at = Date.now();
      this.render();
    }

    // One stock: the put nearest the target delta in the expiry closest to the middle of the window, or null.
    async _one(sym, win, closes, F) {
      const y = await F.options.yahoo(sym);
      const q = y.quote || {}, now = Date.now();
      let price = q.regularMarketPrice;
      if (!(price > 0) || !y.expirationDates || !y.expirationDates.length) return null;
      const mid = (win.min + win.max) / 2;
      // Expiries a little outside the range still count (half the range's width either side, at least 2 days), so a
      // stock with only monthly options still shows; short ranges stay short.
      const tol = Math.max(2, Math.ceil((win.max - win.min) / 2));
      const exps = y.expirationDates.map((e) => ({ e, days: (e * 1000 - now) / DAY })).filter((x) => x.days >= Math.max(1, win.min - tol) && x.days <= win.max + tol)
        .sort((a, b) => Math.abs(a.days - mid) - Math.abs(b.days - mid));
      if (!exps.length) return null;
      // A newly listed weekly can carry only a few strikes near the money, so when the best put there is well off the
      // target delta, the next two nearest expiries are tried and the closest match kept.
      // With Schwab connected, one chain request covers all three expiries (Schwab's per-minute limit).
      const tries = exps.slice(0, 3);
      let sj = null;
      const info = global.CW.symbolInfo(sym), sch = F.schwabStocks.symbolFor(info);
      if (sch && !/^\$/.test(sch)) {
        const ms = tries.map((x) => x.e * 1000);
        try { sj = await F.options.schwabPuts(sch, isoDay(Math.min(...ms)), isoDay(Math.max(...ms))); } catch (_) { sj = null; } // Schwab hiccup: Yahoo instead
      }
      let best = null;
      for (const exp of tries) {
        const r = await this._expiry(sym, exp, price, F, sj);
        if (r && (!best || r.miss < best.miss)) best = r;
        if (best && best.miss <= Math.max(0.02, this.s.delta * 0.25)) break; // close enough (tighter for far-out deltas); a met % target is 0
      }
      if (!best) return null;
      const { exp, pick, atmIv, source } = best;
      price = best.price;
      // Next earnings: Yahoo gives a single date or a start/end range when it isn't confirmed yet.
      const earnT = [q.earningsTimestampStart, q.earningsTimestamp, q.earningsTimestampEnd].map((t) => (t ? t * 1000 : 0)).filter((t) => t > now - DAY).sort((a, b) => a - b)[0] || 0;
      const expMs = exp.e * 1000;
      // HV = the average of 30-day and 1-year historical volatility (just 30-day for a stock with under ~6 months of
      // history), so one wild month doesn't hide or fake the gap between implied and realized volatility.
      const prem = (pick.bid + pick.ask) / 2, hv30 = histVol(closes, 30), iv = atmIv * 100;
      const hv1y = closes.length > 120 ? histVol(closes, Math.min(250, closes.length - 1)) : NaN;
      const hvs = [hv30, hv1y].filter(Number.isFinite), hv = hvs.length ? hvs.reduce((a, b) => a + b, 0) / hvs.length : NaN;
      const s50 = avg(closes, 50), s200 = avg(closes, 200);
      const trend = !Number.isFinite(s50) ? '' : price > s50 && (!Number.isFinite(s200) || price > s200) ? 'up' : price < s50 && (!Number.isFinite(s200) || price < s200) ? 'down' : 'mixed';
      // Expected move by expiry (one standard deviation from the at-the-money IV) and how many of them the strike
      // sits below the price. Skew: the strike's IV over the at-the-money IV, in points per expected move.
      const move = price * atmIv * Math.sqrt(Math.max(exp.days, 0.5) / 365);
      const sd = move > 0 ? (price - pick.strike) / move : NaN;
      const skew = Number.isFinite(pick.iv) && atmIv > 0 ? (pick.iv - atmIv) * 100 : NaN;
      const slope = Number.isFinite(skew) && sd > 0 ? skew / Math.max(0.5, sd) : NaN;
      // Edge: the premium against the put's value at the forecast volatility (what it would be worth if the stock moves
      // as it has been), per share. History check: the same put over ~5 years of this stock's own moves.
      const fv = forecastVol(closes), fair = bsPut(price, pick.strike, Math.max(exp.days, 0.5) / 365, fv / 100);
      const h = historyCheck(closes, price, pick.strike, exp.days);
      return {
        fv, fair, edge: prem - fair, edgePct: Number.isFinite(fair) && prem > 0 ? ((prem - fair) / prem) * 100 : NaN,
        histItm: h ? h.itm : NaN, histLoss: h ? h.loss : NaN, histWorst: h ? h.worst : NaN, histYears: h ? h.years : 0,
        histNet: h ? prem - h.loss : NaN, histPct: h && prem > 0 ? ((prem - h.loss) / prem) * 100 : NaN,
        sym, name: q.shortName || q.longName || sym, price, source, iv, hv, hv30, hv1y, ivhv: iv / hv, move, sd, skew, slope, steep: slope > STEEP,
        earn: earnT, earnBefore: !!earnT && earnT <= expMs + DAY, earnRange: !!(q.earningsTimestampStart && q.earningsTimestampEnd && q.earningsTimestampStart !== q.earningsTimestampEnd),
        exp: expMs, days: Math.round(exp.days), strike: pick.strike, delta: pick.delta, bid: pick.bid, ask: pick.ask, prem,
        spread: prem > 0 ? ((pick.ask - pick.bid) / prem) * 100 : Infinity, oi: pick.oi, vol: pick.vol,
        yield: (prem / (pick.strike - prem)) * (365 / Math.max(1, exp.days)) * 100, wk: weekly(prem, pick.strike, exp.days),
        cushion: ((price - pick.strike) / price) * 100, otm: (1 - Math.abs(pick.delta)) * 100, trend, cash: pick.strike * 100,
        breakeven: pick.strike - prem,
      };
    }

    // One expiry of one stock: its puts (Schwab when connected, else Yahoo) and the one nearest the target delta.
    async _expiry(sym, exp, price, F, sj) {
      const expMs = exp.e * 1000, T = Math.max(exp.days, 0.5) / 365;
      let puts = null, source = 'Yahoo';
      if (sj) {
        // Schwab keys its expiries "2027-02-05:38"; Yahoo's date is that day at 00:00 UTC.
        const map = sj.putExpDateMap || {}, key = Object.keys(map).find((k) => k.slice(0, 10) === isoDay(expMs));
        if (key) {
          puts = [];
          for (const k of Object.keys(map[key])) {
            const c = map[key][k][0];
            if (!c) continue;
            puts.push({ strike: +c.strikePrice, bid: +c.bid, ask: +c.ask, delta: Number.isFinite(+c.delta) && +c.delta > -1.01 ? +c.delta : NaN,
              iv: +c.volatility > 0 && +c.volatility < 500 ? +c.volatility / 100 : NaN, oi: +c.openInterest || 0, vol: +c.totalVolume || 0 });
          }
          if (sj.underlyingPrice > 0) price = +sj.underlyingPrice;
          source = 'Schwab';
        }
      }
      if (!puts) {
        const c = await F.options.yahoo(sym, exp.e);
        const list = (c.options && c.options[0] && c.options[0].puts) || [];
        puts = list.map((p) => ({ strike: +p.strike, bid: +p.bid || 0, ask: +p.ask || 0, iv: +p.impliedVolatility > 0.02 && +p.impliedVolatility < 5 ? +p.impliedVolatility : NaN,
          oi: +p.openInterest || 0, vol: +p.volume || 0, delta: NaN }));
      }
      if (!puts.length) return null;
      // At-the-money IV: the two strikes either side of the price (Yahoo's IV on a stale strike can be off, so both).
      const near = puts.filter((p) => Number.isFinite(p.iv)).sort((a, b) => Math.abs(a.strike - price) - Math.abs(b.strike - price)).slice(0, 2);
      const atmIv = near.length ? near.reduce((s, p) => s + p.iv, 0) / near.length : NaN;
      for (const p of puts) if (!Number.isFinite(p.delta)) p.delta = putDelta(price, p.strike, T, Number.isFinite(p.iv) ? p.iv : atmIv);
      const ok = puts.filter((p) => p.strike < price && p.bid > 0 && p.ask >= p.bid && Number.isFinite(p.delta));
      if (this.s.target > 0) {
        // % a week: the lowest strike whose mid pays the target. Wide quotes (spread over 40% of the mid) are skipped,
        // since a fill there would be nearer the bid and the return a mirage.
        const pick = ok.filter((p) => (p.ask - p.bid) <= 0.4 * ((p.ask + p.bid) / 2) && weekly((p.bid + p.ask) / 2, p.strike, exp.days) >= this.s.target)
          .sort((a, b) => a.strike - b.strike)[0];
        return pick ? { exp, pick, atmIv, source, price, miss: 0 } : null;
      }
      const target = this.s.delta;
      const pick = ok.sort((a, b) => Math.abs(Math.abs(a.delta) - target) - Math.abs(Math.abs(b.delta) - target))[0];
      if (!pick) return null;
      return { exp, pick, atmIv, source, price, miss: Math.abs(Math.abs(pick.delta) - target) };
    }

    render() {
      const COLS = [
        ['trk', '☆'], ['sym', 'Symbol'], ['rank', '#'], ['score', 'Score'], ['price', 'Price'], ['iv', 'IV'], ['hv', 'HV'], ['ivhv', 'IV/HV'], ['edgePct', 'Edge'], ['ivr', 'IV rank'], ['earn', 'Earnings'],
        ['exp', 'Expiry'], ['strike', 'Strike'], ['delta', 'Delta'], ['bidask', 'Bid / ask'], ['spread', 'Spread'], ['oi', 'Open int.'],
        ['prem', 'Premium'], ['wk', 'Ret/wk'], ['yield', 'Yield/yr'], ['cushion', 'Cushion'], ['sd', 'Moves'], ['skew', 'Skew'], ['otm', 'Chance OTM'], ['histItm', 'Hist ITM'], ['histNet', 'Hist net'], ['trend', 'Trend'], ['cash', 'Cash'],
      ];
      const TIPS = {
        trk: 'Track a put: click ☆ on a row to follow it to expiry in "Tracked" (pricing only, nothing is sent anywhere)',
        rank: 'Rank by score among the puts shown: 1 = best. Click to list best to worst',
        edgePct: 'How much the premium is above (+) or below (−) the put\'s value if the stock keeps moving as it has lately (a blend of its last week, month and year). Hover a number for dollars',
        histItm: 'Share of all same-length stretches in the last ~5 years when this stock ended below this strike (trend taken out). Compare with 1 − Chance OTM',
        histNet: 'Premium minus the average the put would have owed over those stretches, per contract. Negative: the premium hasn\'t covered this stock\'s own drops. Hover for the worst case',
        score: '0–100: how well this put fits what research on put selling found matters (see "How the score works" below). Not a forecast',
        sd: 'How many expected moves (price × IV × √(days ÷ 365)) the strike sits below the price. 1 ≈ a one-standard-deviation drop',
        skew: 'The strike\'s IV minus the at-the-money IV, in points. Red when steep for how far out the strike is',
        iv: 'Implied volatility at the money for that expiry', hv: 'How much the stock actually moved: the average of 30-day and 1-year historical volatility (hover a number for each)',
        ivhv: 'Above 1: options are pricing in more movement than the stock has had', ivr: 'Where today\'s IV sits between the lowest (0) and highest (100) saved in this browser',
        earn: 'Next earnings date; red when it falls before the expiry', spread: '(ask − bid) ÷ mid price', oi: 'Open interest on this strike',
        prem: 'Mid price per share (× 100 per contract)', yield: 'Premium ÷ (strike − premium), annualized',
        wk: 'Return per week on the cash set aside: premium ÷ (strike − premium) × 7 ÷ days. From the mid price; fills are often nearer the bid', cushion: 'How far the stock can fall before the strike',
        otm: 'Rough chance of expiring worthless (1 − delta)', trend: 'Up: above its 50- and 200-day averages; down: below both', cash: 'Cash set aside for one contract (strike × 100)',
      };
      const s = this.s, dir = s.dir;
      this.thead.innerHTML = '<tr>' + COLS.map(([k, l]) => `<th${k === 'trk' ? '' : ` data-sort="${k === 'bidask' ? 'spread' : k}"`}${TIPS[k] ? ` title="${esc(TIPS[k])}"` : ''}${s.sort === k ? ` class="on ${dir > 0 ? 'asc' : 'desc'}"` : ''}>${l}</th>`).join('') + '</tr>';
      const all = this.rows || [];
      const active = FILTERS.filter((f) => s.filters.includes(f.id));
      let rows = all.filter((r) => active.every((f) => f.test(r)) && (!s.maxCash || r.cash <= s.maxCash) && (!s.minIv || r.iv >= s.minIv));
      // Rank among the puts shown: 1 = highest score (ties: higher yield first), whatever column the list is sorted by.
      rows.slice().sort((a, b) => b.score - a.score || (b.yield || 0) - (a.yield || 0)).forEach((r, i) => { r.rank = i + 1; });
      const key = s.sort, val = (r) => (key === 'sym' ? r.sym : key === 'trend' ? ({ up: 2, mixed: 1, down: 0 }[r.trend] ?? -1) : key === 'earn' ? r.earn || Infinity : r[key]);
      rows = rows.slice().sort((a, b) => {
        const x = val(a), y = val(b);
        if (typeof x === 'string') return x.localeCompare(y) * dir;
        const fx = Number.isFinite(x), fy = Number.isFinite(y);
        if (fx !== fy) return fx ? -1 : 1; // blanks last either way
        return ((x || 0) - (y || 0)) * dir;
      });
      const f2 = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
      const pct = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) + '%' : '—');
      const money = (v) => (Number.isFinite(v) ? '$' + Math.round(v).toLocaleString() : '—');
      this.shown = rows;
      const mine = new Set(loadTrack().filter((t) => t.g === 'mine').map((t) => tkey(t)));
      const signed = (v, d = 0) => (Number.isFinite(v) ? (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d) : '—');
      this.tbody.innerHTML = rows.map((r) => {
        const on = mine.has(tkey(r));
        const edge = `<td class="${r.edgePct >= 15 ? 'up' : r.edgePct < 0 ? 'down' : ''}" title="Fair value ${f2(r.fair)} at ${pct(r.fv)} forecast volatility · edge ${signed(r.edge * 100)} $ a contract">${Number.isFinite(r.edgePct) ? signed(r.edgePct) + '%' : '—'}</td>`;
        const hist = Number.isFinite(r.histItm)
          ? `<td title="Over ${r.histYears.toFixed(1)} years of prices">${pct(r.histItm)}</td>` +
            `<td class="${r.histNet > 0 ? 'up' : 'down'}" title="Average owed ${f2(r.histLoss)} a share · worst ${money(r.histWorst * 100)} a contract · ${signed(r.histPct)}% of the premium">${signed(r.histNet * 100)}</td>`
          : '<td>—</td><td>—</td>';
        const earn = r.earn ? `<span class="${r.earnBefore ? 'down' : ''}" title="${r.earnBefore ? 'Before the expiry' : 'After the expiry'}${r.earnRange ? ' (estimated)' : ''}">${dateFmt.format(r.earn)}${r.earnRange ? '?' : ''}</span>` : '—';
        const trend = r.trend === 'up' ? '<span class="up">▲ up</span>' : r.trend === 'down' ? '<span class="down">▼ down</span>' : r.trend === 'mixed' ? '<span class="muted">mixed</span>' : '—';
        return `<tr data-sym="${esc(r.sym)}" title="${esc(r.name)} · ${r.source}${r.source === 'Yahoo' ? ' (15-min delayed; delta worked out from IV)' : ' (real time)'} · breakeven ${f2(r.breakeven)}">` +
          `<td><button class="sc-trk${on ? ' on' : ''}" title="${on ? 'Tracked: click to stop tracking' : 'Track this put to expiry'}">${on ? '★' : '☆'}</button></td>` +
          `<td class="sym">${esc(r.sym)}</td><td class="muted">${r.rank}</td><td><b class="${r.score >= 60 ? 'up' : r.score < 35 ? 'down' : ''}">${r.score}</b></td>` +
          `<td>${f2(r.price)}</td><td>${pct(r.iv)}</td><td title="30-day ${pct(r.hv30)} · 1-year ${pct(r.hv1y)}">${pct(r.hv)}</td>` +
          `<td class="${r.ivhv >= 1.2 ? 'up' : r.ivhv < 1 ? 'muted' : ''}">${f2(r.ivhv)}</td>${edge}` +
          `<td title="${r.ivrDays ? r.ivrDays + ' days of saved IV' : 'No saved IV yet'}">${Number.isFinite(r.ivr) ? Math.round(r.ivr) : `<span class="muted">${r.ivrDays || 0}d</span>`}</td>` +
          `<td>${earn}</td><td>${dateFmt.format(r.exp)} <span class="muted">${r.days}d</span></td><td>${f2(r.strike)}</td><td>${f2(r.delta)}</td>` +
          `<td>${f2(r.bid)} / ${f2(r.ask)}</td><td class="${r.spread > 10 ? 'down' : ''}">${pct(r.spread)}</td>` +
          `<td class="${r.oi < 100 ? 'down' : ''}">${r.oi.toLocaleString()}</td><td>${f2(r.prem)}</td><td>${pct(r.wk, 2)}</td><td><b>${pct(r.yield, 1)}</b></td>` +
          `<td>${pct(r.cushion, 1)}</td><td title="Expected move ${f2(r.move)}">${f2(r.sd, 1)}</td>` +
          // A put skew below about −3 points is almost always stale quotes (outside market hours), so it's greyed out.
          `<td class="${r.steep ? 'down' : r.skew < -3 ? 'muted' : ''}"${r.skew < -3 ? ' title="Probably stale quotes: far-out puts rarely trade below at-the-money IV"' : ''}>${Number.isFinite(r.skew) ? (r.skew >= 0 ? '+' : '') + r.skew.toFixed(1) : '—'}</td>` +
          `<td>${pct(r.otm)}</td>${hist}<td>${trend}</td><td>${money(r.cash)}</td></tr>`;
      }).join('') || `<tr><td colspan="${COLS.length}" class="sc-empty">${this.busy ? 'Working…' : all.length ? 'No stocks pass the filters. Untick some to see more.' : 'Nothing yet.'}</td></tr>`;
      if (!this.busy && this.at) {
        const srcs = new Set(all.map((r) => r.source));
        this.status.textContent = `${rows.length} of ${all.length} shown · scanned ${new Date(this.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ` +
          `${srcs.has('Schwab') ? (srcs.has('Yahoo') ? 'Schwab (real time) and Yahoo' : 'Schwab, real time') : 'Yahoo, 15-min delayed'}` +
          (this.errors ? ` · ${this.errors} couldn't be read` : '');
        // Every stock 404'd: the PC server predates the /yfo/ options route (added with the scanner) and needs a restart.
        if (!all.length && this.notFound && this.notFound === this.errors)
          this.status.textContent = 'No option prices came back. If Candlewick was started before the scanner was added, close it and start it again, then scan.';
      }
    }
  }

  Scanner.POPULAR = POPULAR;
  Scanner.putDelta = putDelta;
  Scanner.histVol = histVol;
  global.CandlewickScanner = Scanner;
})(window);
