/* Candlewick — data feeds.
 * BinanceFeed: free public market data (no API key) over REST + WebSocket.
 * SimFeed:     locally generated random-walk markets, so the app works offline.
 */
(function (global) {
  'use strict';

  const INTERVALS = [
    { id: '1m', label: '1m', ms: 60e3 },
    { id: '5m', label: '5m', ms: 300e3 },
    { id: '15m', label: '15m', ms: 900e3 },
    { id: '30m', label: '30m', ms: 1800e3 },
    { id: '1h', label: '1H', ms: 3600e3 },
    { id: '4h', label: '4H', ms: 14400e3 },
    { id: '1d', label: '1D', ms: 86400e3 },
    { id: '1w', label: '1W', ms: 604800e3 },
  ];
  const IV = Object.fromEntries(INTERVALS.map((i) => [i.id, i]));

  const bn = (symbol, name) => ({ symbol, name, source: 'binance' });
  const yf = (symbol, name, type = 'stock') => ({ symbol, name, source: 'yahoo', type });
  const HL_NAMES = {
    SP500: 'S&P 500', XYZ100: 'XYZ100 tech index', GOLD: 'Gold', SILVER: 'Silver', CL: 'WTI crude oil', BRENTOIL: 'Brent crude oil',
    NATGAS: 'Natural gas', COPPER: 'Copper', PLATINUM: 'Platinum', PALLADIUM: 'Palladium', HO: 'Heating oil', JP225: 'Nikkei 225',
    KR200: 'KOSPI 200', NIFTY: 'Nifty 50', EUR: 'EUR / USD', GBP: 'GBP / USD', JPY: 'USD / JPY', BTC: 'Bitcoin', ETH: 'Ethereum',
    SOL: 'Solana', XRP: 'XRP', DOGE: 'Dogecoin', HYPE: 'Hyperliquid', NVDA: 'NVIDIA', TSLA: 'Tesla', AAPL: 'Apple',
  };
  // Hyperliquid coins: "BTC" on the main market, "xyz:GOLD" on the xyz market. Our symbol id is "HL:" + coin.
  const hl = (coin) => {
    const base = coin.split(':').pop();
    return { symbol: 'HL:' + coin, coin, name: `${HL_NAMES[base] || base} perpetual`, source: 'hyperliquid', type: 'perp' };
  };
  // Live CME-group futures through the user's own Schwab account (front month, e.g. "/ES"). Symbol id: "SCH:/ES".
  const SCH_NAMES = {
    '/ES': 'E-mini S&P 500', '/MES': 'Micro E-mini S&P 500', '/NQ': 'E-mini Nasdaq-100', '/MNQ': 'Micro E-mini Nasdaq-100',
    '/YM': 'E-mini Dow', '/RTY': 'E-mini Russell 2000', '/CL': 'WTI crude oil', '/MCL': 'Micro WTI crude oil', '/GC': 'Gold',
    '/MGC': 'Micro gold', '/SI': 'Silver', '/NG': 'Natural gas', '/HG': 'Copper', '/ZN': '10-Year T-Note', '/ZB': 'U.S. Treasury Bond',
    '/6E': 'Euro FX', '/ZC': 'Corn', '/ZS': 'Soybeans', '/ZW': 'Wheat',
  };
  // U.S. Treasury yields from the Treasury's daily par yield curve. Symbol id: "UST:2Y" (shown as US02Y).
  const UST_NAMES = { '1M': '1-Month T-Bill', '3M': '3-Month T-Bill', '6M': '6-Month T-Bill', '1Y': '1-Year T-Bill', '2Y': '2-Year T-Note', '3Y': '3-Year T-Note',
    '5Y': '5-Year T-Note', '7Y': '7-Year T-Note', '10Y': '10-Year T-Note', '20Y': '20-Year T-Bond', '30Y': '30-Year T-Bond' };
  const ust = (tenor) => ({ symbol: 'UST:' + tenor, tenor, name: `${UST_NAMES[tenor] || tenor} yield (U.S. Treasury, daily)`, source: 'treasury', type: 'bond' });
  // NYSE breadth thrust charts, computed from the NYSE advance/decline count (ThrustFeed). "BREADTH:ZWEIG" shows as ZWEIG.
  const THRUST_NAMES = { ZWEIG: 'Zweig Breadth Thrust (NYSE breadth, daily)', WHALEY: 'Whaley Breadth Thrust (NYSE breadth, daily)' };
  const thr = (id) => ({ symbol: 'BREADTH:' + id, thrust: id.toLowerCase(), name: THRUST_NAMES[id], source: 'thrust', type: 'index' });
  const sch = (root) => ({ symbol: 'SCH:' + root, root, name: `${SCH_NAMES[root] || root} futures`, source: 'schwab', type: 'future', yahoo: root.slice(1) + '=F' });

  const SYMBOLS = [
    ...Object.keys(SCH_NAMES).map(sch),
    yf('AAPL', 'Apple Inc.'),
    yf('NVDA', 'NVIDIA Corporation'),
    yf('MSFT', 'Microsoft Corporation'),
    yf('TSLA', 'Tesla, Inc.'),
    yf('AMZN', 'Amazon.com, Inc.'),
    yf('GOOGL', 'Alphabet Inc. Class A'),
    yf('META', 'Meta Platforms, Inc.'),
    yf('AMD', 'Advanced Micro Devices, Inc.'),
    yf('SPY', 'SPDR S&P 500 ETF Trust', 'etf'),
    yf('QQQ', 'Invesco QQQ Trust', 'etf'),
    yf('SMH', 'VanEck Semiconductor ETF', 'etf'),
    yf('^GSPC', 'S&P 500', 'index'),
    yf('^IXIC', 'Nasdaq Composite', 'index'),
    yf('^DJI', 'Dow Jones Industrial Average', 'index'),
    yf('^VIX', 'CBOE Volatility Index', 'index'),
    // Forex (Yahoo spot rates)
    yf('EURUSD=X', 'EUR / USD', 'fx'),
    yf('GBPUSD=X', 'GBP / USD', 'fx'),
    yf('USDJPY=X', 'USD / JPY', 'fx'),
    yf('AUDUSD=X', 'AUD / USD', 'fx'),
    yf('USDCAD=X', 'USD / CAD', 'fx'),
    yf('USDCHF=X', 'USD / CHF', 'fx'),
    yf('NZDUSD=X', 'NZD / USD', 'fx'),
    yf('EURJPY=X', 'EUR / JPY', 'fx'),
    yf('GBPJPY=X', 'GBP / JPY', 'fx'),
    yf('EURGBP=X', 'EUR / GBP', 'fx'),
    yf('USDMXN=X', 'USD / MXN', 'fx'),
    yf('DX-Y.NYB', 'U.S. Dollar Index', 'index'),
    // Bonds: Treasury yields in percent, shortest maturity first (this order is the top of the Bonds tab).
    // 5Y/10Y/30Y are Cboe yield indexes on Yahoo (intraday; the 3-month ^IRX isn't included); Yahoo has no 2Y or 20Y, so those are the Treasury's daily closes.
    ust('2Y'),
    yf('^FVX', '5-Year T-Note yield', 'index'),
    yf('^TNX', '10-Year T-Note yield', 'index'),
    ust('20Y'),
    thr('ZWEIG'),
    thr('WHALEY'),
    yf('^TYX', '30-Year T-Bond yield', 'index'),
    yf('TLT', 'iShares 20+ Year Treasury Bond ETF', 'etf'),
    yf('IEF', 'iShares 7-10 Year Treasury Bond ETF', 'etf'),
    yf('SHY', 'iShares 1-3 Year Treasury Bond ETF', 'etf'),
    yf('AGG', 'iShares Core U.S. Aggregate Bond ETF', 'etf'),
    yf('BND', 'Vanguard Total Bond Market ETF', 'etf'),
    yf('LQD', 'iShares Investment Grade Corporate Bond ETF', 'etf'),
    yf('HYG', 'iShares High Yield Corporate Bond ETF', 'etf'),
    yf('TIP', 'iShares TIPS Bond ETF', 'etf'),
    // Real-time perpetual futures (Hyperliquid) — crypto, plus index/commodity/FX/stock perps on its "xyz" market
    hl('BTC'), hl('ETH'), hl('SOL'), hl('HYPE'), hl('XRP'), hl('DOGE'),
    hl('xyz:SP500'), hl('xyz:XYZ100'), hl('xyz:GOLD'), hl('xyz:SILVER'), hl('xyz:CL'), hl('xyz:BRENTOIL'),
    hl('xyz:NATGAS'), hl('xyz:COPPER'), hl('xyz:PLATINUM'), hl('xyz:JP225'), hl('xyz:EUR'), hl('xyz:JPY'),
    hl('xyz:NVDA'), hl('xyz:TSLA'), hl('xyz:AAPL'),
    // CME / CBOT / NYMEX / COMEX futures via Yahoo — the exchange contracts, delayed ~10 minutes
    yf('ES=F', 'E-mini S&P 500 futures', 'future'),
    yf('NQ=F', 'E-mini Nasdaq-100 futures', 'future'),
    yf('YM=F', 'E-mini Dow futures', 'future'),
    yf('RTY=F', 'E-mini Russell 2000 futures', 'future'),
    yf('CL=F', 'WTI crude oil futures', 'future'),
    yf('GC=F', 'Gold futures', 'future'),
    yf('SI=F', 'Silver futures', 'future'),
    yf('NG=F', 'Natural gas futures', 'future'),
    yf('HG=F', 'Copper futures', 'future'),
    // Treasury futures (CBOT), short to long. ZB delivers 15–25-year bonds (the 20-year point); UB, 25+ years (the 30-year).
    yf('ZT=F', '2-Year T-Note futures', 'future'),
    yf('ZF=F', '5-Year T-Note futures', 'future'),
    yf('ZN=F', '10-Year T-Note futures', 'future'),
    yf('ZB=F', 'U.S. Treasury Bond futures (20-year, 15–25 yr)', 'future'),
    yf('UB=F', 'Ultra U.S. Treasury Bond futures (30-year, 25+ yr)', 'future'),
    yf('6E=F', 'Euro FX futures', 'future'),
    yf('ZC=F', 'Corn futures', 'future'),
    yf('ZS=F', 'Soybean futures', 'future'),
    yf('BTC=F', 'CME Bitcoin futures', 'future'),
    bn('BTCUSDT', 'Bitcoin / TetherUS'),
    bn('ETHUSDT', 'Ethereum / TetherUS'),
    bn('SOLUSDT', 'Solana / TetherUS'),
    bn('BNBUSDT', 'BNB / TetherUS'),
    bn('XRPUSDT', 'XRP / TetherUS'),
    bn('DOGEUSDT', 'Dogecoin / TetherUS'),
    bn('ADAUSDT', 'Cardano / TetherUS'),
    bn('LINKUSDT', 'Chainlink / TetherUS'),
    bn('AVAXUSDT', 'Avalanche / TetherUS'),
    bn('LTCUSDT', 'Litecoin / TetherUS'),
    bn('DOTUSDT', 'Polkadot / TetherUS'),
    bn('TRXUSDT', 'TRON / TetherUS'),
    bn('SUIUSDT', 'Sui / TetherUS'),
    bn('NEARUSDT', 'NEAR Protocol / TetherUS'),
    bn('ATOMUSDT', 'Cosmos / TetherUS'),
    bn('PEPEUSDT', 'Pepe / TetherUS'),
    bn('SHIBUSDT', 'Shiba Inu / TetherUS'),
    bn('ETHBTC', 'Ethereum / Bitcoin'),
    { symbol: 'SIM:ACME', name: 'Acme Robotics (simulated)', source: 'sim', base: 184.2, vol: 0.024, tick: 0.01, volBase: 9e6 },
    { symbol: 'SIM:NOVA', name: 'Nova Energy (simulated)', source: 'sim', base: 42.75, vol: 0.035, tick: 0.01, volBase: 2.4e7 },
    { symbol: 'SIM:EURUSD', name: 'Euro / US Dollar (simulated)', source: 'sim', base: 1.0842, vol: 0.006, tick: 0.00001, volBase: 1e9 },
    { symbol: 'SIM:GOLD', name: 'Gold spot (simulated)', source: 'sim', base: 2650, vol: 0.011, tick: 0.1, volBase: 2e5 },
  ];
  const DEFAULT_WATCHLIST = ['AAPL', 'NVDA', 'TSLA', 'SPY', '^GSPC', 'HL:xyz:SP500', 'ES=F', 'HL:xyz:GOLD', 'HL:xyz:CL', 'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'SIM:ACME', 'SIM:NOVA'];
  const STOCK_DEFAULTS = ['AAPL', 'NVDA', 'TSLA', 'SPY', '^GSPC'];
  const FUTURES_DEFAULTS = ['HL:xyz:SP500', 'ES=F', 'HL:xyz:GOLD', 'HL:xyz:CL'];

  /* Symbols learned from search results (name, source, type), so a stock picked once is recognised later. */
  let learned = {};
  try { learned = JSON.parse(localStorage.getItem('cw.symbols') || '{}') || {}; } catch (_) {}
  function learn(info) {
    if (info && info.under) info = info.under; // "-AAPL": remember AAPL
    if (!info || !info.symbol || SYMBOLS.some((s) => s.symbol === info.symbol)) return;
    learned[info.symbol] = { symbol: info.symbol, name: info.name, source: info.source, type: info.type, exchange: info.exchange };
    try { localStorage.setItem('cw.symbols', JSON.stringify(learned)); } catch (_) {}
  }

  // Binance pairs end in a quote asset (BTCUSDT, ETHBTC); everything else (AAPL, ^GSPC, GC=F, BRK-B) is treated as a stock.
  const looksCrypto = (sym) => sym.length >= 6 && /^[A-Z0-9]{2,12}(USDT|USDC|FDUSD|BTC|ETH|BNB|TRY|EUR)$/.test(sym);

  /* "-AAPL" = AAPL upside down (every price negated, so highs and lows swap): a mirror image of the chart.
     It keeps the underlying symbol's info in `under` and is served by InvertFeed. */
  function inverse(b) {
    return { symbol: '-' + b.symbol, name: 'Inverse of ' + (b.name || b.symbol), source: 'invert', type: b.type, exchange: b.exchange, under: b };
  }

  function symbolInfo(sym) {
    if (sym.length > 1 && sym[0] === '-') return inverse(symbolInfo(sym.slice(1)));
    const found = SYMBOLS.find((s) => s.symbol === sym) || learned[sym];
    if (found) return found;
    if (sym.startsWith('SIM:')) {
      return { symbol: sym, name: sym.slice(4) + ' (simulated)', source: 'sim', base: 100, vol: 0.02, tick: 0.01, volBase: 1e6 };
    }
    if (sym.startsWith('HL:')) return hl(sym.slice(3));
    if (sym.startsWith('SCH:')) return sch(sym.slice(4));
    if (sym.startsWith('UST:') && UST_COLS[sym.slice(4)]) return ust(sym.slice(4));
    if (sym.startsWith('BREADTH:') && THRUST_NAMES[sym.slice(8)]) return thr(sym.slice(8));
    if (looksCrypto(sym)) return { symbol: sym, name: sym, source: 'binance' };
    return { symbol: sym, name: sym, source: 'yahoo', type: 'stock' };
  }

  /* Asset classes for the symbol-search tabs. A symbol can be in more than one (BTC perp: Crypto + Futures). */
  const BOND_TICKERS = new Set(['^IRX', '^FVX', '^TNX', '^TYX', 'TLT', 'IEF', 'SHY', 'AGG', 'BND', 'LQD', 'HYG', 'TIP', 'GOVT', 'BIL', 'SGOV',
    'JNK', 'MUB', 'EMB', 'VGLT', 'VGIT', 'VGSH', 'BNDX', 'EDV', 'ZROZ', 'TLH', 'SPTL', 'TMF', 'TBT', 'TBF', 'VCIT', 'VCSH', 'IGSB', 'SCHZ']);
  const BOND_FUTURE = /^(SCH:\/)?(ZN|ZB|ZF|ZT|UB|TN)(=F)?$/;
  const BOND_NAME = /\b(bonds?|treasury|treasuries|t-bill|t-note|fixed income|aggregate|municipal|muni|tips)\b/i;
  const HL_FX = new Set(['EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF']), HL_STOCKS = /^(SP500|XYZ100|JP225|KR200|NIFTY)$/;
  function assetClasses(i) {
    if (i.under) return assetClasses(i.under);
    const s = i.symbol, out = new Set();
    if (i.source === 'treasury') out.add('bonds');
    else if (i.source === 'binance') out.add('crypto');
    else if (i.source === 'sim') out.add(/USD$/.test(s) ? 'forex' : /GOLD$/.test(s) ? 'futures' : 'stocks');
    else if (i.source === 'hyperliquid') {
      out.add('perps');
      out.add('futures');
      const base = (i.coin || s.slice(3)).split(':').pop();
      if (!(i.coin || s.slice(3)).includes(':')) out.add('crypto');
      else if (HL_FX.has(base)) out.add('forex');
    } else if (i.source === 'schwab' || i.type === 'future' || /=F$/.test(s)) {
      out.add('futures');
      if (BOND_FUTURE.test(s)) out.add('bonds');
      if (/^(BTC|ETH|MBT|MET)=F$/.test(s)) out.add('crypto');
    } else if (i.type === 'fx' || /=X$/.test(s)) out.add('forex');
    else if (i.type === 'crypto' || /-(USD|USDT|EUR|BTC)$/.test(s)) out.add('crypto');
    else if (BOND_TICKERS.has(s) || ((i.type === 'etf' || i.type === 'fund') && BOND_NAME.test(i.name || ''))) out.add('bonds');
    else if (s === 'DX-Y.NYB') out.add('forex');
    else out.add('stocks');
    return out;
  }

  function tagFor(info) {
    if (info.under) { const t = tagFor(info.under); return { label: 'INVERSE · ' + t.label, cls: t.cls }; }
    if (info.source === 'sim') return { label: 'SIM', cls: 'sim' };
    if (info.source === 'binance') return { label: 'CRYPTO', cls: 'crypto' };
    if (info.source === 'hyperliquid') return { label: 'PERP · LIVE', cls: 'perp' };
    if (info.source === 'schwab') return { label: 'FUTURE · SCHWAB LIVE', cls: 'schwab' };
    if (info.source === 'treasury') return { label: 'YIELD · DAILY', cls: 'stock' };
    if (info.source === 'thrust') return { label: 'BREADTH · DAILY', cls: 'stock' };
    const t = info.type || 'stock';
    if (t === 'future') return { label: 'FUTURE · DELAYED', cls: 'future' };
    return { label: t === 'fx' ? 'FOREX' : t.toUpperCase(), cls: 'stock' };
  }

  /* ---------- WebSocket with reconnect + endpoint fallback ---------- */
  // opts.onOpen(ws): send subscriptions; opts.pingMs/pingMsg: keep-alive for servers that drop idle sockets.
  function openSocket(urls, onMessage, onStatus, opts = {}) {
    let closed = false, ws = null, attempt = 0, idx = 0, timer = null, ping = null;
    const status = (s) => onStatus && onStatus(s);
    const schedule = () => {
      attempt++;
      timer = setTimeout(connect, Math.min(15000, 1000 * 2 ** Math.min(attempt, 4)));
    };
    function connect() {
      if (closed) return;
      status(attempt ? 'reconnecting' : 'connecting');
      try { ws = new WebSocket(urls[idx % urls.length]); } catch (e) { idx++; schedule(); return; }
      const sock = ws;
      ws.onopen = () => {
        attempt = 0;
        status('live');
        if (opts.onOpen) opts.onOpen(sock);
        clearInterval(ping);
        if (opts.pingMs) ping = setInterval(() => { try { sock.send(opts.pingMsg); } catch (_) {} }, opts.pingMs);
      };
      ws.onmessage = (e) => { try { onMessage(JSON.parse(e.data)); } catch (_) { /* ignore bad frame */ } };
      ws.onerror = () => { try { ws.close(); } catch (_) {} };
      ws.onclose = () => { clearInterval(ping); if (closed) return; status('reconnecting'); idx++; schedule(); };
    }
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(ping);
      if (ws) { ws.onclose = null; ws.onerror = null; try { ws.close(); } catch (_) {} }
    };
  }

  /* ---------- Binance public market data ---------- */
  class BinanceFeed {
    constructor() {
      this.label = 'Binance';
      this.restBases = ['https://data-api.binance.vision', 'https://api.binance.com'];
      this.wsBases = ['wss://data-stream.binance.vision', 'wss://stream.binance.com:9443'];
      this.ri = 0;
    }

    async get(path) {
      let err;
      for (let k = 0; k < this.restBases.length; k++) {
        const i = (this.ri + k) % this.restBases.length;
        try {
          const ctl = new AbortController();
          const tm = setTimeout(() => ctl.abort(), 10000);
          const r = await fetch(this.restBases[i] + path, { signal: ctl.signal });
          clearTimeout(tm);
          if (r.status === 400) {
            const j = await r.json().catch(() => ({}));
            const e = new Error(j.msg || 'Invalid symbol');
            e.fatal = true;
            throw e;
          }
          if (!r.ok) throw new Error('HTTP ' + r.status);
          this.ri = i;
          return await r.json();
        } catch (e) {
          err = e;
          if (e.fatal) throw e;
        }
      }
      throw err;
    }

    async history(info, interval, opts = {}) {
      let q = `/api/v3/klines?symbol=${encodeURIComponent(info.symbol)}&interval=${interval}&limit=1000`;
      if (opts.endTime) q += `&endTime=${opts.endTime}`;
      const rows = await this.get(q);
      return rows.map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }));
    }

    subscribeKlines(info, interval, lastBar, onBar, onStatus) {
      const s = info.symbol.toLowerCase();
      const urls = this.wsBases.map((b) => `${b}/ws/${s}@kline_${interval}`);
      return openSocket(urls, (m) => {
        const k = m && m.k;
        if (k) onBar({ t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v });
      }, onStatus);
    }

    async snapshotTickers(infos, onTick) {
      const toTick = (t) => ({
        symbol: t.symbol, last: +t.lastPrice, open: +t.openPrice, high: +t.highPrice,
        low: +t.lowPrice, vol: +t.volume, qvol: +t.quoteVolume,
      });
      const syms = infos.map((i) => i.symbol);
      try {
        const rows = await this.get(`/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(syms))}`);
        rows.forEach((r) => onTick(toTick(r)));
      } catch (e) {
        // One bad symbol fails the whole batch — fall back to one request each.
        await Promise.all(syms.map(async (s) => {
          try { onTick(toTick(await this.get(`/api/v3/ticker/24hr?symbol=${encodeURIComponent(s)}`))); } catch (_) {}
        }));
      }
    }

    subscribeTickers(infos, onTick, onStatus) {
      if (!infos.length) return () => {};
      this.snapshotTickers(infos, onTick);
      const streams = infos.map((i) => i.symbol.toLowerCase() + '@miniTicker').join('/');
      return openSocket(this.wsBases.map((b) => `${b}/stream?streams=${streams}`), (m) => {
        const d = m && m.data;
        if (d && d.s) onTick({ symbol: d.s, last: +d.c, open: +d.o, high: +d.h, low: +d.l, vol: +d.v, qvol: +d.q });
      }, onStatus);
    }
  }

  /* ---------- Simulated markets ---------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function gaussFn(rng) {
    return () => {
      let u = 0;
      while (!u) u = rng();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
    };
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  class SimFeed {
    constructor() {
      this.label = 'Simulated';
      this.markets = {};
      this.subs = new Set();
      this.g = gaussFn(Math.random);
      setInterval(() => this._tick(), 1000);
    }

    _round(info, v) {
      const t = info.tick || 0.01;
      const d = Math.max(0, Math.ceil(-Math.log10(t) - 1e-9));
      return +(Math.round(v / t) * t).toFixed(d);
    }

    _market(info) {
      let m = this.markets[info.symbol];
      if (!m) {
        const r = mulberry32(hashStr(info.symbol + Math.floor(Date.now() / 864e5)));
        const g = gaussFn(r);
        const price = this._round(info, info.base * Math.exp(g() * info.vol * 2));
        const open = price * Math.exp(-g() * info.vol);
        m = this.markets[info.symbol] = {
          info, price, open,
          high: Math.max(price, open) * (1 + Math.abs(g()) * info.vol * 0.4),
          low: Math.min(price, open) * (1 - Math.abs(g()) * info.vol * 0.4),
          vol: info.volBase * (0.6 + r() * 0.8),
        };
      }
      return m;
    }

    _tick() {
      for (const sym in this.markets) {
        const m = this.markets[sym];
        const sig = (m.info.vol / Math.sqrt(86400)) * 5;
        m.price = this._round(m.info, m.price * Math.exp(this.g() * sig));
        m.high = Math.max(m.high, m.price);
        m.low = Math.min(m.low, m.price);
        m.vol += (m.info.volBase / 86400) * (0.5 + Math.random());
      }
      for (const fn of this.subs) fn();
    }

    async history(info, interval, opts = {}) {
      await sleep(80);
      const m = this._market(info);
      const ms = IV[interval].ms;
      const lastT = Math.floor((opts.endTime || Date.now()) / ms) * ms;
      const n = opts.endTime ? 1000 : 1500;
      const r = mulberry32(hashStr(info.symbol + interval + lastT));
      const g = gaussFn(r);
      const sigma = info.vol * Math.sqrt(ms / 864e5);
      const phase = r() * 6.283;
      let c = opts.anchor != null ? opts.anchor : m.price;
      const out = new Array(n);
      // Generate backwards so the newest bar closes exactly at the current price.
      for (let k = n - 1; k >= 0; k--) {
        const t = lastT - (n - 1 - k) * ms;
        const drift = Math.sin(t / ms / 90 + phase) * sigma * 0.12;
        const ret = g() * sigma + drift;
        const o = this._round(info, c / Math.exp(ret));
        const h = this._round(info, Math.max(o, c) * (1 + Math.abs(g()) * sigma * 0.45));
        const l = this._round(info, Math.min(o, c) * (1 - Math.abs(g()) * sigma * 0.45));
        const v = info.volBase * (ms / 864e5) * (0.4 + r() * 0.9) * (1 + (Math.abs(ret) / sigma) * 0.6);
        out[k] = { t, o, h: Math.max(h, o, c), l: Math.min(l, o, c), c, v };
        c = o;
      }
      return out;
    }

    subscribeKlines(info, interval, lastBar, onBar, onStatus) {
      if (onStatus) onStatus('sim');
      const ms = IV[interval].ms;
      const m = this._market(info);
      let bar = { ...lastBar };
      const fn = () => {
        const p = m.price;
        const t = Math.floor(Date.now() / ms) * ms;
        if (t > bar.t) bar = { t, o: bar.c, h: Math.max(bar.c, p), l: Math.min(bar.c, p), c: p, v: 0 };
        else { bar.c = p; bar.h = Math.max(bar.h, p); bar.l = Math.min(bar.l, p); }
        bar.v += (info.volBase / 86400) * (0.5 + Math.random());
        onBar({ ...bar });
      };
      this.subs.add(fn);
      return () => this.subs.delete(fn);
    }

    subscribeTickers(infos, onTick) {
      infos.forEach((i) => this._market(i));
      const fn = () => {
        for (const i of infos) {
          const m = this.markets[i.symbol];
          onTick({ symbol: i.symbol, last: m.price, open: m.open, high: m.high, low: m.low, vol: m.vol });
        }
      };
      fn();
      this.subs.add(fn);
      return () => this.subs.delete(fn);
    }
  }

  /* ---------- Stocks, ETFs, indices, futures, forex: Yahoo Finance ----------
   * Requests go to /yf/* on the local server (serve.ps1), which forwards them to Yahoo,
   * because Yahoo does not allow direct browser requests. Data is polled (no streaming).
   */
  // CME futures trade from 6 PM to 5 PM New York time, and that session is the next calendar day's trading day.
  // Daily bars are stamped at New York midnight, so moving a time 6 hours later puts it on its trading day.
  const FUT_SHIFT = 6 * 36e5;
  // The trading day a futures time belongs to, as its daily bar's time (00:00 New York, either side of DST).
  function futDay(t) {
    const [y, mo, d] = nyClock(t + FUT_SHIFT).date.split('-').map(Number), u = Date.UTC(y, mo - 1, d);
    return nyClock(u + 4 * 36e5).min === 0 ? u + 4 * 36e5 : u + 5 * 36e5;
  }
  // UTC time of a New York wall-clock time (min = minutes after midnight) on a calendar date (mo 1-12), either side of DST.
  function nyAt(y, mo, d, min) {
    const u = Date.UTC(y, mo - 1, d) + min * 60e3;
    return nyClock(u + 4 * 36e5).min === min ? u + 4 * 36e5 : u + 5 * 36e5;
  }
  /* Yahoo's previousClose for a futures contract is the settlement of the session before the live one, until the
   * live session settles in the afternoon (1-4 PM New York time, depending on the contract). From then until the next
   * session opens at 6 PM it is the live session's own settlement (seen 2026-12-17 17:52: NQ=F gave 27668, today's
   * settlement, which was put on the 12-16 candle). Trust it only outside that window, and only when it lies inside
   * the session's high-low range (b). qt = the quote time. */
  function futSettle(settle, b, qt) {
    if (!(settle > 0) || !b || settle < b.l || settle > b.h) return null;
    const m = nyClock(qt || Date.now()).min;
    return m >= 13 * 60 && m < 18 * 60 ? null : settle;
  }
  const YF = {
    '1m': { iv: '1m', range: '5d', span: 7 * 864e5, pollRange: '1d', poll: 5000 },
    '5m': { iv: '5m', range: '60d', span: 0, pollRange: '1d', poll: 8000 },
    '15m': { iv: '15m', range: '60d', span: 0, pollRange: '1d', poll: 8000 },
    '30m': { iv: '30m', range: '60d', span: 0, pollRange: '1d', poll: 8000 },
    '1h': { iv: '1h', range: '1y', span: 365 * 864e5, pollRange: '5d', poll: 10000 },
    '4h': { iv: '1h', range: '1y', span: 365 * 864e5, pollRange: '5d', poll: 10000, agg: 4 },
    '1d': { iv: '1d', range: '10y', span: 3650 * 864e5, pollRange: '5d', poll: 10000 },
    // Not range=max: for long histories Yahoo silently swaps weekly bars for 3-month ones.
    '1w': { iv: '1wk', range: '20y', span: 7300 * 864e5, pollRange: '1mo', poll: 30000 },
  };
  const YF_TYPES = { EQUITY: 'stock', ETF: 'etf', INDEX: 'index', FUTURE: 'future', CURRENCY: 'fx', CRYPTOCURRENCY: 'crypto', MUTUALFUND: 'fund' };

  class YahooFeed {
    constructor() {
      this.label = 'Yahoo Finance';
      this.meta = {};
    }

    async get(path) {
      const ctl = new AbortController();
      const tm = setTimeout(() => ctl.abort(), 15000);
      let r;
      try { r = await fetch('/yf/' + path, { signal: ctl.signal }); }
      catch (e) { throw new Error(location.protocol === 'file:' ? 'Stock data needs the bundled server — run serve.ps1 and open http://localhost:8080' : 'Stock data server unreachable'); }
      finally { clearTimeout(tm); }
      let j = null;
      try { j = await r.json(); } catch (_) {}
      if (!r.ok || !j) {
        const msg = j && ((j.chart && j.chart.error && j.chart.error.description) || (j.finance && j.finance.error && j.finance.error.description));
        throw new Error(msg || (j ? 'HTTP ' + r.status : 'Stock data needs the bundled server — run serve.ps1 and open http://localhost:8080'));
      }
      return j;
    }

    async chart(symbol, params) {
      const j = await this.get(`v8/finance/chart/${encodeURIComponent(symbol)}?${params}&includePrePost=false`);
      const res = j.chart && j.chart.result && j.chart.result[0];
      if (!res) throw new Error((j.chart && j.chart.error && j.chart.error.description) || 'No data found');
      const m = res.meta || {};
      this.meta[symbol] = m;
      if (m.longName || m.shortName) {
        const cur = symbolInfo(symbol);
        if (cur.name === symbol) learn({ symbol, name: m.longName || m.shortName, source: 'yahoo', type: YF_TYPES[m.instrumentType] || 'stock', exchange: m.fullExchangeName });
      }
      return res;
    }

    parse(res, ivMs) {
      const ts = res.timestamp || [], q = ((res.indicators || {}).quote || [])[0] || {};
      const meta = res.meta || {};
      const out = [];
      for (let i = 0; i < ts.length; i++) {
        const o = q.open && q.open[i], h = q.high && q.high[i], l = q.low && q.low[i], c = q.close && q.close[i];
        if (o == null || h == null || l == null || c == null) continue;
        const bar = { t: ts[i] * 1000, o, h, l, c, v: (q.volume && q.volume[i]) || 0 };
        const prev = out[out.length - 1];
        if (prev && bar.t <= prev.t) continue;
        // On daily/weekly data Yahoo's final point is the live quote, stamped with the quote time (it changes on
        // every refresh). Put it on the regular bar schedule so it updates one candle instead of adding a new
        // candle each time. It can be more than one bar after the previous candle (holidays, weekends).
        const isLive = i === ts.length - 1 && (ts[i] === meta.regularMarketTime || ts[i] % 60 !== 0);
        if (prev && isLive && ivMs >= 864e5) {
          // Futures: the trading day starts at 6 PM New York time the evening before, so a quote after 6 PM
          // belongs to the next day's candle (FUT_SHIFT), not today's.
          const steps = Math.floor((bar.t + (meta.instrumentType === 'FUTURE' ? FUT_SHIFT : 0) - prev.t) / ivMs);
          if (steps < 1) { prev.h = Math.max(prev.h, bar.h); prev.l = Math.min(prev.l, bar.l); prev.c = bar.c; prev.v = Math.max(prev.v, bar.v); continue; }
          bar.t = prev.t + steps * ivMs;
        }
        if (prev && bar.t - prev.t < ivMs * 0.9) {
          // Yahoo appends the latest quote as an extra, off-grid point: fold it into the in-progress bar.
          prev.h = Math.max(prev.h, bar.h); prev.l = Math.min(prev.l, bar.l); prev.c = bar.c; prev.v = Math.max(prev.v, bar.v);
          continue;
        }
        out.push(bar);
      }
      // After the close Yahoo adds a flat, zero-volume "closing print" bar; fold it into the last real bar.
      const z = out[out.length - 1], p = out[out.length - 2];
      if (p && z.v === 0 && z.o === z.h && z.h === z.l && z.l === z.c && ivMs < 864e5) { p.c = z.c; p.h = Math.max(p.h, z.c); p.l = Math.min(p.l, z.c); out.pop(); }
      // Yahoo sometimes stops publishing intraday bars (e.g. futures around holidays) while the quote keeps updating.
      // If the quote is >30 min newer than the last bar, add it as a bar on the same time grid so the chart isn't stale.
      const m = res.meta || {}, last = out[out.length - 1];
      if (last && ivMs < 864e5 && m.regularMarketPrice != null && m.regularMarketTime) {
        const qt = m.regularMarketTime * 1000, px = m.regularMarketPrice;
        if (qt - last.t > ivMs + 30 * 60e3) out.push({ t: last.t + Math.floor((qt - last.t) / ivMs) * ivMs, o: px, h: px, l: px, c: px, v: 0 });
      }
      return out;
    }

    // Build 4-hour candles from hourly ones: within each trading day, every 4 hourly bars make one candle.
    agg(bars, n, gmt) {
      const out = [];
      let day = null, k = 0, cur = null;
      for (const b of bars) {
        const d = Math.floor((b.t / 1000 + gmt) / 86400);
        if (d !== day) { day = d; k = 0; }
        const bucket = Math.floor(k / n);
        if (!cur || cur.d !== d || cur.b !== bucket) { cur = { d, b: bucket, bar: { ...b } }; out.push(cur); }
        else { const x = cur.bar; x.h = Math.max(x.h, b.h); x.l = Math.min(x.l, b.l); x.c = b.c; x.v += b.v; }
        k++;
      }
      return out.map((x) => x.bar);
    }

    // Extended-hours price for stocks/ETFs (pre-market, after hours, or overnight 24-hour trading).
    // Yahoo's `fulldayPrice` is the latest price including those sessions; `regularMarketPrice` is the regular close.
    // Returns null during the regular session or when there's no separate extended-hours price.
    extended(meta) {
      if (!meta || !meta.hasPrePostMarketData || !['EQUITY', 'ETF'].includes(meta.instrumentType)) return null;
      const price = meta.fulldayPrice, reg = meta.regularMarketPrice;
      if (price == null || reg == null || price === reg) return null;
      const p = meta.currentTradingPeriod || {}, now = Date.now() / 1000;
      const inside = (s) => s && now >= s.start && now < s.end;
      if (inside(p.regular)) return null;
      const label = inside(p.pre) ? 'Pre-market' : inside(p.post) ? 'After hours' : 'Overnight';
      return { price, label, change: price - reg, pct: ((price - reg) / reg) * 100 };
    }

    isOpen(meta) {
      const p = meta && meta.currentTradingPeriod && meta.currentTradingPeriod.regular;
      if (!p) return true;
      const now = Date.now() / 1000;
      return now >= p.start && now < p.end;
    }

    async history(info, interval, opts = {}) {
      const cfg = YF[interval];
      const ivMs = cfg.agg ? 36e5 : IV[interval].ms;
      let params = `interval=${cfg.iv}`;
      if (opts.endTime) {
        if (!cfg.span) return [];
        let p2 = Math.floor(opts.endTime / 1000);
        if (cfg.agg) { const g = (this.meta[info.symbol] || {}).gmtoffset || 0; p2 = Math.floor((p2 + g) / 86400) * 86400 - g; } // whole days only
        params += `&period1=${p2 - cfg.span / 1000}&period2=${p2}`;
      } else {
        params += `&range=${cfg.range}`;
      }
      const res = await this.chart(info.symbol, params);
      let bars = this.parse(res, ivMs);
      if (cfg.agg) bars = this.agg(bars, cfg.agg, (res.meta && res.meta.gmtoffset) || 0);
      else if (ivMs >= 864e5) bars = await this.fillGaps(info.symbol, res, bars, ivMs);
      if (ivMs >= 864e5 && !cfg.agg && (res.meta || {}).instrumentType === 'FUTURE') bars = await this.futVolume(info.symbol, bars, ivMs);
      if (ivMs === 864e5 && !opts.endTime && (res.meta || {}).instrumentType === 'FUTURE') bars = this.futDays(res.meta, bars, await this.futHourly(info.symbol));
      if (opts.endTime) bars = bars.filter((b) => b.t < opts.endTime);
      return bars;
    }

    /* Futures daily/weekly volume around contract rolls (seen on NQ=F every quarter: 2026-06-15..17, 09-15..17,
     * 12-15..17). Yahoo's daily and weekly series stay on the expiring contract until its expiry, so the volume falls
     * to a fraction as traders move to the next contract (Dec 17: 89K while the March contract traded 668K), and it
     * sometimes repeats the previous day's figure (Dec 21 = Dec 18 = 681,155). Yahoo's hourly series has already
     * rolled, and its session totals match the exchange's (Jun 16: 601,664 vs Schwab's 601,677). So for each bar in
     * the last ~2 years (hourly data's limit) whose volume is under 60% (weeks: 70%) of the median of the 10 bars before it, or a copy of the
     * one before, add up the hourly bars of its sessions (6 PM the evening before to 5 PM) and use that total when
     * it is clearly larger (or differs from a copy). Yahoo's hourly data only rolls early since about late 2025:
     * for June 2025 it stayed on the expiring contract too, so older roll weeks keep their low volume. The last bar (in progress) is left to futDays()/the live feed.
     * Requests: one per cluster of such bars (about one per roll), cached for the page load. */
    async futVolume(symbol, bars, ivMs) {
      const now = Date.now(), oldest = now - 725 * 864e5, sus = [];
      // A roll week holds a couple of normal days, so weekly bars drop less (NQ Jun 15, 2026: 60.4% of the median).
      const low = ivMs >= 7 * 864e5 ? 0.7 : 0.6;
      for (let i = 1; i < bars.length - 1; i++) {
        const b = bars[i];
        if (b.t < oldest) continue;
        const before = bars.slice(Math.max(0, i - 10), i).map((x) => x.v).filter((v) => v > 0).sort((a, c) => a - c);
        const med = before.length >= 3 ? before[before.length >> 1] : 0;
        const copy = b.v > 0 && b.v === bars[i - 1].v;
        if (copy || (med && b.v < med * low)) sus.push({ i, copy });
      }
      if (!sus.length) return bars;
      const gap = ivMs >= 7 * 864e5 ? 21 * 864e5 : 10 * 864e5, groups = [];
      for (const s of sus) {
        const g = groups[groups.length - 1];
        if (g && bars[s.i].t - bars[g[g.length - 1].i].t <= gap) g.push(s); else groups.push([s]);
      }
      const cache = (this.volCache = this.volCache || new Map());
      const keep = this.meta[symbol];
      const sessions = async (g) => {
        const p1 = Math.floor((bars[g[0].i].t - FUT_SHIFT - 36e5) / 1000);
        const p2 = Math.floor(Math.min(now, bars[g[g.length - 1].i].t + ivMs) / 1000);
        const key = `${symbol}|${p1}|${p2}`;
        if (cache.has(key)) return cache.get(key);
        let out = null;
        try {
          const hr = await this.chart(symbol, `interval=1h&period1=${p1}&period2=${p2}`);
          out = new Map();
          for (const b of this.parse(hr, 36e5)) { const t = futDay(b.t); out.set(t, (out.get(t) || 0) + (b.v || 0)); }
          if (p2 * 1000 < now - 3 * 864e5) cache.set(key, out); // recent windows can still change
        } catch (_) { /* keep Yahoo's volume */ }
        return out;
      };
      const out = bars.slice();
      try {
        for (let k = 0; k < groups.length; k += 4) {
          const part = groups.slice(k, k + 4), maps = await Promise.all(part.map(sessions));
          part.forEach((g, n) => {
            const m = maps[n];
            if (!m || !m.size) return;
            for (const s of g) {
              const b = out[s.i];
              // The sessions whose trading day falls in this bar (a 2-hour margin covers daylight-saving changes).
              let sum = 0;
              for (const [t, v] of m) if (t >= b.t - 72e5 && t < b.t + ivMs - 72e5) sum += v;
              // Hourly totals run ~5% under Yahoo's daily figure on normal days, so 15% more means a different contract.
              if (sum > b.v * 1.15 || (s.copy && sum > 0 && Math.abs(sum - b.v) > b.v * 0.05)) out[s.i] = { ...b, v: sum };
            }
          });
        }
      } finally { if (keep) this.meta[symbol] = keep; }
      return out;
    }

    // The last 5 days of hourly bars for a futures symbol (null on failure); keeps the daily meta in this.meta.
    async futHourly(symbol) {
      const keep = this.meta[symbol];
      try { return await this.chart(symbol, 'interval=1h&range=5d'); } catch (_) { return null; } finally { if (keep) this.meta[symbol] = keep; }
    }

    /* Futures daily bars for the last few sessions, checked against hourly bars. In the evening, once the next
     * session has started at 6 PM New York time, Yahoo's daily futures data goes wrong (seen 2026-12-15 18:52 on
     * NQ=F, ES=F, CL=F): the session that just ended is missing, its slot holds the new evening session, and the day
     * before has a high/low/close that match neither session (and a copy of an older day's volume). Rebuild each
     * full session in the hourly window (6 PM the evening before to 5 PM) where Yahoo's bar is missing or its
     * high/low are off by more than 0.1%, and put the live quote on the trading day it belongs to. A rebuilt session
     * just before the live one closes at the settlement (previousClose, which only the hourly answer carries). */
    futDays(meta, bars, hr) {
      if (!hr || !bars.length) return bars;
      const days = new Map();
      for (const b of this.parse(hr, 36e5)) {
        const t = futDay(b.t);
        const s = days.get(t);
        if (!s) { days.set(t, { t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0, first: b.t, last: b.t }); continue; }
        s.h = Math.max(s.h, b.h); s.l = Math.min(s.l, b.l); s.c = b.c; s.v += b.v || 0; s.last = b.t;
      }
      const sess = [...days.values()].sort((a, b) => a.t - b.t);
      if (sess.length && sess[0].first > sess[0].t - FUT_SHIFT) sess.shift(); // the window starts mid-session
      const px = meta.regularMarketPrice, qt = (meta.regularMarketTime || 0) * 1000;
      const liveT = px != null && qt ? futDay(qt) : null;
      if (liveT != null) {
        const s = sess[sess.length - 1];
        if (s && s.t === liveT) { if (qt >= s.last) { s.c = px; s.h = Math.max(s.h, px); s.l = Math.min(s.l, px); } }
        else if (!s || liveT > s.t) sess.push({ t: liveT, o: px, h: px, l: px, c: px, v: 0 });
      }
      const out = bars.slice(), at = new Map(out.map((b, i) => [b.t, i]));
      const off = (a, b) => Math.abs(a - b) > Math.abs(b) * 0.001;
      const pc = (hr.meta && hr.meta.previousClose) || meta.previousClose;
      sess.forEach((s, k) => {
        const i = at.get(s.t), live = s.t === liveT;
        // Yahoo's bar is right when its high/low match the hourly session. The live session's bar is also checked
        // for its open (seen 2026-12-17 19:41: after 6 PM, Yahoo's new NQ=F/ES=F/RTY=F day kept the previous
        // session's open), but only when hourly bars cover it (a quote-only session has nothing to check against).
        const ok = (b) => !off(b.h, s.h) && !off(b.l, s.l) && (!live || !off(b.o, s.o));
        if (i != null && ((live && s.first == null) || ok(out[i]))) {
          // Prices right, but the volume can be the expiring contract's (roll week) or a copy of the day before
          // (2026-12-21 = 12-18 on NQ=F): use the hourly session total when it is clearly different.
          const b = out[i], copy = i > 0 && b.v > 0 && b.v === out[i - 1].v;
          if (!live && s.first != null && (s.v > b.v * 1.15 || (copy && Math.abs(s.v - b.v) > b.v * 0.05))) out[i] = { ...b, v: s.v };
          return;
        }
        const bar = { t: s.t, o: s.o, h: s.h, l: s.l, c: s.c, v: s.v };
        const settle = !live && sess[k + 1] && sess[k + 1].t === liveT ? futSettle(pc, bar, qt) : null;
        if (settle) bar.c = settle;
        if (i != null) out[i] = bar; else out.push(bar);
      });
      return out.sort((a, b) => a.t - b.t);
    }

    /* Yahoo sometimes returns daily/weekly bars with no prices: for a while after a stock split (SNDK's 8-for-1 on
     * 2026-11-20 left a week of empty days), and occasionally on other days. parse() skips those, so the chart would
     * jump over them and measure the day's change against the wrong close. Rebuild them from Yahoo's hourly bars,
     * which stay complete (hourly data only goes back about two years, so older gaps are left as they are). */
    async fillGaps(symbol, res, bars, ivMs) {
      const ts = res.timestamp || [], q = ((res.indicators || {}).quote || [])[0] || {};
      const now = Date.now(), oldest = now - 700 * 864e5;
      const missing = [];
      for (let i = 0; i < ts.length; i++) {
        const t = ts[i] * 1000;
        if (q.close && q.close[i] == null && t >= oldest && t < now) missing.push({ t, end: i + 1 < ts.length ? ts[i + 1] * 1000 : t + ivMs });
      }
      if (!missing.length) return bars;
      const keep = this.meta[symbol]; // chart() records the meta of whatever it fetched; keep the daily one
      let hourly, hMeta = {};
      try {
        const p1 = Math.floor(missing[0].t / 1000) - 86400, p2 = Math.floor(Math.min(now, missing[missing.length - 1].end + 86400e3) / 1000);
        const hr = await this.chart(symbol, `interval=1h&period1=${p1}&period2=${p2}`);
        hMeta = hr.meta || {};
        hourly = this.parse(hr, 36e5);
      } catch (_) { return bars; } finally { if (keep) this.meta[symbol] = keep; }
      const add = [], fut = (res.meta || {}).instrumentType === 'FUTURE';
      for (const m of missing) {
        // A futures day runs from 6 PM New York time the evening before to 5 PM (the day's bar is stamped midnight).
        const inside = fut ? hourly.filter((b) => b.t >= m.t - FUT_SHIFT && b.t < m.t + ivMs - FUT_SHIFT)
          : hourly.filter((b) => b.t >= m.t && b.t < Math.min(m.end, m.t + ivMs));
        if (!inside.length) continue;
        add.push({ t: m.t, o: inside[0].o, h: Math.max(...inside.map((b) => b.h)), l: Math.min(...inside.map((b) => b.l)), c: inside[inside.length - 1].c, v: inside.reduce((s, b) => s + (b.v || 0), 0) });
      }
      if (!add.length) return bars;
      const have = new Set(bars.map((b) => b.t));
      const out = bars.concat(add.filter((b) => !have.has(b.t))).sort((a, b) => a.t - b.t);
      // The last hourly bar's close isn't the official close (that's set in the closing auction). For the day right
      // before today's bar, use the official previous close Yahoo gives with the quote, so today's change is right.
      const m = res.meta || {}, n = out.length;
      if (n >= 2 && ivMs === 864e5 && m.regularMarketPrice != null && m.regularMarketChangePercent != null && add.some((b) => b.t === out[n - 2].t)) {
        // Futures: the exact settlement price (previousClose, which only the hourly answer carries). Otherwise from
        // the % change, which Yahoo rounds, so round to the price's decimals (7053.000411 -> 7053).
        const dp = Math.min(6, Math.max(0, m.priceHint != null ? m.priceHint : 2));
        const prev = out[n - 2];
        const settle = fut && futSettle(m.previousClose || hMeta.previousClose, prev, (m.regularMarketTime || 0) * 1000);
        const pc = fut ? settle : +(m.regularMarketPrice / (1 + m.regularMarketChangePercent / 100)).toFixed(dp);
        if (Number.isFinite(pc) && pc > 0) { prev.c = pc; prev.h = Math.max(prev.h, pc); prev.l = Math.min(prev.l, pc); }
      }
      return out;
    }

    subscribeKlines(info, interval, lastBar, onBar, onStatus, onExt) {
      const cfg = YF[interval];
      const ivMs = cfg.agg ? 36e5 : IV[interval].ms;
      let stopped = false, timer = null, anchor = lastBar ? { t: lastBar.t } : null;
      const status = (s) => onStatus && onStatus(s);
      // Daily/weekly: put each refreshed bar on the chart's own bar schedule. parse() can only do that when the
      // short refresh range holds an earlier priced bar; when it doesn't (SNDK after its 2026-11-20 split: every day
      // in the 5-day range came back empty except the live quote), the quote kept its own time, which changes on
      // every refresh, and each refresh added a new candle.
      const align = (b) => {
        if (cfg.agg || ivMs < 864e5 || !anchor) return b;
        if (b.t > anchor.t) b = { ...b, t: anchor.t + Math.floor((b.t - anchor.t) / ivMs) * ivMs };
        if (b.t > anchor.t) anchor = { t: b.t };
        return b;
      };
      status(this.isOpen(this.meta[info.symbol]) ? 'poll' : 'closed');
      let hr = null, hrAt = 0; // futures daily: hourly bars for futDays(), re-read at most once a minute
      const run = async () => {
        if (stopped) return;
        if (global.document && document.hidden) { timer = setTimeout(run, 3000); return; } // paused while not on screen
        let delay = cfg.poll;
        try {
          const res = await this.chart(info.symbol, `interval=${cfg.iv}&range=${cfg.pollRange}`);
          if (stopped) return;
          let bars = this.parse(res, ivMs);
          if (cfg.agg) bars = this.agg(bars, cfg.agg, (res.meta && res.meta.gmtoffset) || 0);
          else if (ivMs === 864e5 && (res.meta || {}).instrumentType === 'FUTURE') {
            if (Date.now() - hrAt > 60000) { hrAt = Date.now(); hr = (await this.futHourly(info.symbol)) || hr; if (stopped) return; }
            bars = this.futDays(res.meta, bars, hr);
          }
          bars.slice(-2).forEach((b) => onBar(align(b)));
          if (onExt) onExt(this.extended(res.meta));
          const open = this.isOpen(res.meta);
          status(open ? 'poll' : 'closed');
          if (!open) delay = 60000; // market closed: check back once a minute
        } catch (e) {
          status('reconnecting');
          delay = 15000;
        }
        if (!stopped) timer = setTimeout(run, delay);
      };
      timer = setTimeout(run, cfg.poll);
      return () => { stopped = true; clearTimeout(timer); };
    }

    // Watchlist row from a Yahoo chart "meta" object.
    _tickFromMeta(symbol, m) {
      const last = m.regularMarketPrice;
      if (last == null) return null;
      const prev = m.regularMarketChangePercent != null ? last / (1 + m.regularMarketChangePercent / 100) : (m.previousClose != null ? m.previousClose : m.chartPreviousClose);
      return {
        symbol, last, open: prev, prevClose: prev, high: m.regularMarketDayHigh, low: m.regularMarketDayLow,
        vol: m.regularMarketVolume || 0, exchange: m.fullExchangeName || m.exchangeName, currency: m.currency,
        marketOpen: this.isOpen(m), ext: this.extended(m), source: 'yahoo',
      };
    }

    // Latest chart "meta" for many symbols at once: {symbol: meta}. On the WordPress plugin that's /yfq (40 per
    // request, cached and shared on the server: budget hosts refuse bursts); elsewhere Yahoo's spark API through
    // /yf/ (20 per request, Yahoo's maximum). Throws {busy: true} when the host says it's overloaded.
    // parallel: how many requests at once (the S&P 500 heatmap uses 4); the website always goes one at a time.
    async metas(symbols, parallel = 1) {
      const out = {}, wp = !!global.CANDLEWICK_WP, size = wp ? 40 : 20;
      let busy = false;
      const chunks = [];
      for (let k = 0; k < symbols.length; k += size) chunks.push(symbols.slice(k, k + size));
      const worker = async () => { for (let chunk; (chunk = chunks.shift());) await one(chunk); };
      const one = async (chunk) => {
        try {
          if (wp) {
            const r = await fetch('/yfq?symbols=' + encodeURIComponent(chunk.join(',')));
            if (!r.ok) { if ([429, 503, 508].includes(r.status)) busy = true; return; }
            Object.assign(out, ((await r.json()) || {}).results || {});
          } else {
            const j = await this.get(`v7/finance/spark?symbols=${chunk.map(encodeURIComponent).join(',')}&range=1d&interval=1d`);
            for (const row of (j.spark && j.spark.result) || []) {
              const m = row.response && row.response[0] && row.response[0].meta;
              if (m) out[row.symbol] = m;
            }
          }
        } catch (_) { /* skip this chunk this round */ }
      };
      await Promise.all(Array.from({ length: wp ? 1 : Math.max(1, parallel) }, worker));
      return { metas: out, busy };
    }

    subscribeTickers(infos, onTick) {
      if (!infos.length) return () => {};
      let stopped = false, timer = null;
      const run = async () => {
        // Nothing to update while Candlewick isn't on screen: check back shortly instead.
        if (global.document && document.hidden) { timer = setTimeout(run, 3000); return; }
        let delay = 15000, anyOpen = false;
        const { metas, busy } = await this.metas(infos.map((i) => i.symbol));
        for (const i of infos) {
          const m = metas[i.symbol];
          if (!m || stopped) continue;
          this.meta[i.symbol] = m;
          if ((m.longName || m.shortName) && symbolInfo(i.symbol).name === i.symbol) {
            learn({ symbol: i.symbol, name: m.longName || m.shortName, source: 'yahoo', type: YF_TYPES[m.instrumentType] || 'stock', exchange: m.fullExchangeName });
          }
          const t = this._tickFromMeta(i.symbol, m);
          if (t) { onTick(t); if (t.marketOpen || t.ext) anyOpen = true; }
        }
        // Every market in the list closed (and no pre-market / after-hours prices): prices won't move, check once a minute.
        if (busy || (Object.keys(metas).length && !anyOpen)) delay = 60000;
        if (!stopped) timer = setTimeout(run, delay);
      };
      run();
      return () => { stopped = true; clearTimeout(timer); };
    }

    /* Past and upcoming earnings for a stock, oldest first:
     * [{t, actual, estimate, surprise, quarter} ... , {t, upcoming: true, estimate, low, high, unconfirmed}].
     * The server route /earn/<symbol> returns Yahoo's company summary (always current: the last 4 reports and the
     * next date) and its earnings calendar (reports back to the 1990s, but it can stop early); merged here, keeping
     * the summary's entry when both have the same report. Kept 3 hours per symbol. */
    async earnings(symbol) {
      const cache = this._earn || (this._earn = {});
      const hit = cache[symbol];
      if (hit && Date.now() - hit.at < 3 * 3600e3) return hit.list;
      const r = await fetch('/earn/' + encodeURIComponent(symbol));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const now = Date.now(), list = [];
      const num = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);
      const raw = (o) => (o && typeof o === 'object' ? o.raw : o);
      const near = (t) => list.some((e) => Math.abs(e.t - t) < 5 * 864e5);
      const sum = j && j.summary && j.summary.quoteSummary && j.summary.quoteSummary.result && j.summary.quoteSummary.result[0];
      const quarterly = (sum && sum.earnings && sum.earnings.earningsChart && sum.earnings.earningsChart.quarterly) || [];
      for (const e of quarterly) {
        const t = raw(e.reportedDate) * 1000;
        if (!t || t > now || near(t)) continue;
        list.push({ t, actual: num(raw(e.actual)), estimate: num(raw(e.estimate)), surprise: num(e.surprisePct), quarter: e.calendarQuarter || e.date || '' });
      }
      const res = j && j.history && j.history.finance && j.history.finance.result && j.history.finance.result[0];
      const doc = res && res.documents && res.documents[0];
      if (doc && doc.columns && doc.rows) {
        const col = {};
        doc.columns.forEach((c, i) => { col[c.id] = i; });
        for (const row of doc.rows) {
          const t = Date.parse(row[col.startdatetime]), actual = num(row[col.epsactual]);
          // Rows without a reported EPS are other events (e.g. shareholder meetings) or not reported yet.
          if (!t || t > now || actual == null || near(t)) continue;
          list.push({ t, actual, estimate: num(row[col.epsestimate]), surprise: num(row[col.epssurprisepct]) });
        }
      }
      const ce = sum && sum.calendarEvents && sum.calendarEvents.earnings;
      const next = ce && ce.earningsDate && ce.earningsDate.length ? raw(ce.earningsDate[0]) * 1000 : 0;
      if (next && next > now - 864e5 && !near(next)) {
        list.push({ t: next, upcoming: true, estimate: num(raw(ce.earningsAverage)), low: num(raw(ce.earningsLow)), high: num(raw(ce.earningsHigh)), unconfirmed: !!ce.isEarningsDateEstimate });
      }
      list.sort((a, b) => a.t - b.t);
      cache[symbol] = { at: Date.now(), list };
      return list;
    }

    async search(q) {
      const j = await this.get(`v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0&listsCount=0`);
      return (j.quotes || [])
        .filter((x) => x.symbol && x.isYahooFinance !== false && x.quoteType !== 'OPTION')
        .map((x) => ({
          symbol: x.symbol.toUpperCase(), name: x.longname || x.shortname || x.symbol,
          source: 'yahoo', type: YF_TYPES[x.quoteType] || 'stock', exchange: x.exchDisp,
        }));
    }
  }

  /* ---------- Real-time perpetual futures: Hyperliquid (public API, no key, browser-friendly) ---------- */
  class HyperliquidFeed {
    constructor() {
      this.label = 'Hyperliquid';
      this.url = 'https://api.hyperliquid.xyz/info';
      this.ws = ['wss://api.hyperliquid.xyz/ws'];
      this.universe = null;
    }

    async post(body) {
      const ctl = new AbortController();
      const tm = setTimeout(() => ctl.abort(), 12000);
      try {
        const r = await fetch(this.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
        if (!r.ok) throw new Error(r.status === 500 ? 'Unknown market on Hyperliquid' : 'HTTP ' + r.status);
        return await r.json();
      } finally { clearTimeout(tm); }
    }

    coin(info) { return info.coin || info.symbol.slice(3); }

    async history(info, interval, opts = {}) {
      const ms = IV[interval].ms, end = opts.endTime || Date.now();
      const n = opts.endTime ? 2000 : 1500; // Hyperliquid serves at most the latest 5000 candles
      const rows = await this.post({ type: 'candleSnapshot', req: { coin: this.coin(info), interval, startTime: end - n * ms, endTime: end } });
      if (!Array.isArray(rows)) throw new Error('Unknown market on Hyperliquid');
      return rows.map((r) => ({ t: r.t, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v })).filter((b) => !opts.endTime || b.t < opts.endTime);
    }

    subscribeKlines(info, interval, lastBar, onBar, onStatus) {
      const coin = this.coin(info);
      return openSocket(this.ws, (m) => {
        const k = m && m.channel === 'candle' && m.data;
        if (k && k.s === coin && k.i === interval) onBar({ t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v });
      }, onStatus, {
        onOpen: (ws) => ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'candle', coin, interval } })),
        pingMs: 30000, pingMsg: '{"method":"ping"}',
      });
    }

    _tick(coin, ctx) {
      const last = +(ctx.midPx || ctx.markPx);
      return {
        symbol: 'HL:' + coin, last, open: +ctx.prevDayPx, prevClose: +ctx.prevDayPx, mark: +ctx.markPx, oracle: +ctx.oraclePx,
        vol: +ctx.dayBaseVlm, qvol: +ctx.dayNtlVlm, funding: +ctx.funding, oi: +ctx.openInterest, source: 'hyperliquid',
      };
    }

    subscribeTickers(infos, onTick, onStatus) {
      if (!infos.length) return () => {};
      const coins = infos.map((i) => this.coin(i));
      // Snapshot over REST (one request per market), then stream changes.
      const dexes = [...new Set(coins.map((c) => (c.includes(':') ? c.split(':')[0] : '')))];
      dexes.forEach((dex) => {
        this.post(dex ? { type: 'metaAndAssetCtxs', dex } : { type: 'metaAndAssetCtxs' }).then(([meta, ctxs]) => {
          meta.universe.forEach((u, i) => { if (coins.includes(u.name)) onTick(this._tick(u.name, ctxs[i])); });
        }).catch(() => {});
      });
      return openSocket(this.ws, (m) => {
        const d = m && m.channel === 'activeAssetCtx' && m.data;
        if (d && d.ctx && coins.includes(d.coin)) onTick(this._tick(d.coin, d.ctx));
      }, onStatus, {
        onOpen: (ws) => coins.forEach((coin) => ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'activeAssetCtx', coin } }))),
        pingMs: 30000, pingMsg: '{"method":"ping"}',
      });
    }

    async markets() {
      if (this.universe) return this.universe;
      const out = [];
      for (const dex of ['', 'xyz']) {
        const m = await this.post(dex ? { type: 'meta', dex } : { type: 'meta' });
        m.universe.forEach((u) => { if (!u.isDelisted) out.push(hl(u.name)); });
      }
      return (this.universe = out);
    }

    async search(q) {
      const Q = q.toUpperCase();
      return (await this.markets()).filter((i) => i.coin.toUpperCase().includes(Q) || i.name.toUpperCase().includes(Q)).slice(0, 12);
    }
  }

  /* ---------- Live futures via the user's Schwab account (pricing only) ----------
   * The local server (serve.ps1) holds the Schwab sign-in and hands the page a short-lived access token
   * for the streamer login. Schwab allows ONE streamer connection per user, so chart + watchlist share it.
   * Schwab's API has no futures price history, so older candles come from Yahoo (delayed) and live
   * level-one ticks build the current candles on top.
   */
  const schwabApi = (path, opts = {}) => fetch(path, { ...opts, headers: { 'X-Candlewick': '1', 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  // LEVELONE_FUTURES field numbers (from the schwab-py client library)
  const F = { SYMBOL: '0', BID: '1', ASK: '2', LAST: '3', VOLUME: '8', QUOTE_TIME: '10', TRADE_TIME: '11', HIGH: '12', LOW: '13', CLOSE: '14', OPEN: '18', NET_CHANGE: '19', PCT: '20', MARK: '24', ACTIVE_SYMBOL: '34' };

  class SchwabStreamer {
    constructor() {
      this.ws = null; this.info = null; this.loggedIn = false; this.connecting = false;
      this.reqId = 0; this.retry = 0; this.timer = null;
      this.refs = {};            // root -> number of watchers
      this.alias = {};           // streamed key (e.g. /ESZ26) -> root (/ES)
      this.state = {};           // root -> merged level-one fields
      this.listeners = new Set();
      this.statusListeners = new Set();
      this.status = 'idle';
      this.lastError = '';
    }

    setStatus(s) { this.status = s; this.statusListeners.forEach((f) => f(s)); }

    watch(root, onData, onStatus) {
      this.refs[root] = (this.refs[root] || 0) + 1;
      this.listeners.add(onData);
      if (onStatus) { this.statusListeners.add(onStatus); onStatus(this.status === 'idle' ? 'connecting' : this.status); }
      if (this.refs[root] === 1) { this.resolve([root]); this.sendSubs(); }
      this.ensure();
      return () => {
        this.listeners.delete(onData);
        if (onStatus) this.statusListeners.delete(onStatus);
        if (--this.refs[root] <= 0) { delete this.refs[root]; this.sendSubs(); }
      };
    }

    // Schwab's quote answer is keyed by the active contract ("/ESZ26" for "/ES"), with the root in reference.product.
    static quoteFor(j, root) {
      if (j[root]) return { key: root, q: j[root] };
      for (const [key, q] of Object.entries(j || {})) if (q && q.reference && q.reference.product === root) return { key, q };
      return null;
    }
    // A Schwab quote as level-one stream fields, so the stream and the quote fallback feed the chart the same way.
    static fieldsOf(qt) {
      const out = {}, put = (f, v) => { if (v != null) out[f] = v; };
      put(F.LAST, qt.lastPrice); put(F.BID, qt.bidPrice); put(F.ASK, qt.askPrice); put(F.CLOSE, qt.closePrice);
      put(F.HIGH, qt.highPrice); put(F.LOW, qt.lowPrice); put(F.OPEN, qt.openPrice); put(F.VOLUME, qt.totalVolume);
      put(F.MARK, qt.mark); put(F.QUOTE_TIME, qt.quoteTime); put(F.TRADE_TIME, qt.tradeTime);
      return out;
    }

    // Look up the active contract (e.g. /ES -> /ESZ26) so we can subscribe to it as well as the root.
    async resolve(roots) {
      try {
        const r = await schwabApi('/schwab/quotes?symbols=' + encodeURIComponent(roots.join(',')));
        if (!r.ok) return;
        const j = await r.json();
        for (const root of roots) {
          const hit = SchwabStreamer.quoteFor(j, root);
          if (!hit) continue;
          const q = hit.q;
          const active = (q.reference && (q.reference.futureActiveSymbol || q.reference.activeContract)) || (q.quote && q.quote.futureActiveSymbol) || hit.key;
          if (active && active !== root) { this.alias[active] = root; this.sendSubs(); }
          const seed = SchwabStreamer.fieldsOf(q.quote || {});
          if (Object.keys(seed).length) this.emit(root, seed, true);
        }
      } catch (_) { /* streaming still works with the root symbol */ }
    }

    /* Quote fallback: when Schwab won't open the live stream for this app (the stream's login details need the
     * "Accounts and Trading" API product, which some apps don't have), fetch the latest quotes every 2 seconds
     * instead (Schwab allows about 120 requests a minute). Paused while Candlewick is hidden. */
    startPolling() {
      if (this.polling) return;
      this.polling = true;
      this.setStatus('poll');
      const tick = async () => {
        if (!this.polling) return;
        const roots = Object.keys(this.refs);
        if (!roots.length) { this.polling = false; return; }
        if (!(global.document && document.hidden)) {
          try {
            const r = await schwabApi('/schwab/quotes?symbols=' + encodeURIComponent(roots.join(',')));
            if (r.status === 401) { this.polling = false; this.setStatus('schwab-off'); this.schedule(30000); return; }
            if (r.ok) {
              const j = await r.json();
              for (const root of roots) {
                const hit = SchwabStreamer.quoteFor(j, root);
                if (hit && hit.q.quote) this.emit(root, SchwabStreamer.fieldsOf(hit.q.quote), false);
              }
              if (this.status !== 'poll') this.setStatus('poll');
            }
          } catch (_) { this.setStatus('reconnecting'); }
        }
        if (this.polling) this.pollTimer = setTimeout(tick, 2000);
      };
      tick();
    }

    keys() {
      const roots = Object.keys(this.refs);
      return roots.concat(Object.keys(this.alias).filter((k) => roots.includes(this.alias[k])));
    }

    async ensure() {
      if (this.ws || this.connecting || this.polling || !Object.keys(this.refs).length) return;
      this.connecting = true;
      this.setStatus(this.retry ? 'reconnecting' : 'connecting');
      try {
        const r = await schwabApi('/schwab/stream');
        if (r.status === 401) {
          this.connecting = false;
          // Signed in but no stream for this app: use the quote fallback. Not signed in: say so.
          const s = await schwabApi('/schwab/status').then((x) => (x.ok ? x.json() : null)).catch(() => null);
          if (s && s.connected) { this.startPolling(); return; }
          this.setStatus('schwab-off'); this.schedule(30000); return;
        }
        const info = await r.json();
        if (!r.ok) throw new Error(info.error || 'HTTP ' + r.status);
        this.info = info;
        const ws = new WebSocket(info.socketUrl);
        this.ws = ws;
        ws.onopen = () => this.send({
          service: 'ADMIN', command: 'LOGIN',
          parameters: { Authorization: info.accessToken, SchwabClientChannel: info.channel, SchwabClientFunctionId: info.functionId },
        });
        ws.onmessage = (e) => { try { this.onMessage(JSON.parse(e.data)); } catch (_) {} };
        ws.onerror = () => { try { ws.close(); } catch (_) {} };
        ws.onclose = () => {
          if (this.ws !== ws) return;
          this.ws = null; this.loggedIn = false; this.connecting = false;
          if (Object.keys(this.refs).length) { this.setStatus('reconnecting'); this.schedule(); }
        };
      } catch (e) {
        this.connecting = false;
        this.lastError = e.message;
        this.setStatus('error');
        this.schedule();
      }
    }

    schedule(ms) {
      clearTimeout(this.timer);
      this.retry++;
      this.timer = setTimeout(() => this.ensure(), ms || Math.min(30000, 1000 * 2 ** Math.min(this.retry, 5)));
    }

    // Called after the user connects/disconnects Schwab in the app.
    reset() {
      clearTimeout(this.timer);
      clearTimeout(this.pollTimer);
      this.polling = false;
      this.retry = 0;
      if (this.ws) { const ws = this.ws; this.ws = null; try { ws.close(); } catch (_) {} }
      this.loggedIn = false; this.connecting = false;
      this.ensure();
    }

    send(req) {
      if (!this.ws || this.ws.readyState !== 1) return;
      req.requestid = String(this.reqId++);
      req.SchwabClientCustomerId = this.info.customerId;
      req.SchwabClientCorrelId = this.info.correlId;
      this.ws.send(JSON.stringify({ requests: [req] }));
    }

    sendSubs() {
      if (!this.loggedIn) return;
      const keys = this.keys();
      if (!keys.length) return;
      this.send({ service: 'LEVELONE_FUTURES', command: 'SUBS', parameters: { keys: keys.join(','), fields: Object.values(F).join(',') } });
    }

    onMessage(m) {
      for (const r of m.response || []) {
        if (r.command !== 'LOGIN') continue;
        if (r.content && r.content.code === 0) {
          this.loggedIn = true; this.connecting = false; this.retry = 0;
          this.setStatus('live');
          this.sendSubs();
        } else {
          this.lastError = (r.content && r.content.msg) || 'Login refused';
          this.setStatus('error');
          try { this.ws.close(); } catch (_) {}
        }
      }
      for (const d of m.data || []) {
        if (d.service !== 'LEVELONE_FUTURES') continue;
        for (const c of d.content || []) {
          const key = c.key || c[F.SYMBOL];
          const root = this.refs[key] ? key : this.alias[key];
          if (root) this.emit(root, c, false);
        }
      }
    }

    emit(root, delta, snapshot) {
      const st = (this.state[root] = Object.assign(this.state[root] || {}, delta));
      this.listeners.forEach((f) => f(root, st, delta, snapshot));
    }
  }

  // Chart timeframes Schwab's minute history serves directly (minutes per bar).
  const SCHWAB_MIN = { '1m': 1, '5m': 5, '15m': 15, '30m': 30 };

  class SchwabFeed {
    constructor() { this.label = 'Schwab'; this.stream = new SchwabStreamer(); }

    /* History: Yahoo's exchange data for depth (it runs ~10 minutes behind), with the last 24 hours replaced by
     * Schwab's own live minute bars on 1m-30m charts, so there's no gap or jump where the delayed data ends.
     * Older pages (endTime) and longer timeframes are Yahoo only. If Schwab can't answer, Yahoo alone. */
    async schwabBars(root, freq, start, end) {
      const r = await schwabApi(`/schwab/history?symbol=${encodeURIComponent(root)}&freq=${freq}&start=${Math.floor(start)}&end=${Math.floor(end)}`);
      if (!r.ok) return null;
      const j = await r.json();
      return (j.candles || []).map((c) => ({ t: c.datetime, o: +c.open, h: +c.high, l: +c.low, c: +c.close, v: +c.volume || 0 }));
    }

    /* Daily and weekly futures bars from Schwab (2026-12-22, user: "if connected to schwab use the schwab data").
     * Schwab's continuous /NQ moves to the next contract about a week before expiry, so its volume stays real through
     * roll weeks, where Yahoo's drops to the expiring contract's (see YahooFeed.futVolume). Daily history goes back
     * to 2006. Schwab stamps each trading day at midnight Central; bars use Yahoo's times (00:00 New York of the
     * trading day; weeks Monday 00:00), so drawings stay put. Weeks are added up from the days, because Schwab's own
     * weekly bar for the current week has no volume. null when Schwab can't answer (Yahoo is used instead). */
    async schwabDays(root, weekly, start, end) {
      const r = await schwabApi(`/schwab/bars?symbol=${encodeURIComponent(root)}&type=daily&freq=1&start=${Math.floor(start)}&end=${Math.floor(end)}`);
      if (!r.ok) return null;
      const j = await r.json();
      const days = (j.candles || []).map((c) => {
        const x = new Date(c.datetime + 12 * 36e5), y = x.getUTCFullYear(), mo = x.getUTCMonth() + 1, d = x.getUTCDate();
        return { t: nyAt(y, mo, d, 0), o: +c.open, h: +c.high, l: +c.low, c: +c.close, v: +c.volume || 0, wk: weekly ? nyAt(y, mo, d - ((x.getUTCDay() + 6) % 7), 0) : 0 };
      }).filter((b) => b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0);
      if (!weekly) return days.map(({ wk, ...b }) => b);
      const out = [];
      for (const b of days) {
        const w = out[out.length - 1];
        if (w && w.t === b.wk) { w.h = Math.max(w.h, b.h); w.l = Math.min(w.l, b.l); w.c = b.c; w.v += b.v; }
        else out.push({ t: b.wk, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
      }
      return out;
    }

    async history(info, interval, opts = {}) {
      const yInfo = { symbol: info.yahoo, source: 'yahoo', type: 'future' };
      if (interval === '1d' || interval === '1w') {
        const end = opts.endTime ? opts.endTime - 1 : Date.now(), span = (interval === '1d' ? 3650 : 7300) * 864e5;
        let sb = null;
        try { sb = await this.schwabDays(info.root, interval === '1w', end - span, end); } catch (_) { /* Yahoo below */ }
        if (sb && sb.length) {
          if (opts.endTime) sb = sb.filter((b) => b.t < opts.endTime);
          if (sb.length) return sb;
        }
        return DataFeed.yahoo.history(yInfo, interval, opts); // older than Schwab keeps (before 2006), or no answer
      }
      const yahoo = DataFeed.yahoo.history(yInfo, interval, opts);
      const freq = SCHWAB_MIN[interval];
      if (!freq || opts.endTime) return yahoo;
      const now = Date.now();
      const [y, s] = await Promise.allSettled([yahoo, this.schwabBars(info.root, freq, now - 864e5, now)]);
      const sb = s.status === 'fulfilled' && s.value && s.value.length ? s.value : null;
      if (y.status !== 'fulfilled') { if (sb) return sb; throw y.reason; }
      if (!sb) return y.value;
      const cut = sb[0].t;
      return y.value.filter((b) => b.t < cut).concat(sb);
    }

    subscribeKlines(info, interval, lastBar, onBar, onStatus) {
      const ms = IV[interval].ms, freq = SCHWAB_MIN[interval];
      let bar = { ...lastBar }, lastVol = null, stopped = false, timer = null;
      /* Live prices arrive as quotes (every couple of seconds when polling), which can miss a bar's true high, low
       * and volume. Every 15 s, re-read the last few bars from Schwab's minute history and correct them. */
      const correct = async () => {
        if (stopped) return;
        if (!(global.document && document.hidden)) {
          try {
            const now = Date.now();
            const sb = freq ? await this.schwabBars(info.root, freq, now - Math.max(10 * 60e3, 4 * ms), now)
              : ((await this.schwabDays(info.root, interval === '1w', now - (interval === '1w' ? 21 : 6) * 864e5, now)) || []).slice(-2);
            if (!stopped && sb) {
              for (const b of sb) {
                if (b.t < bar.t) onBar(b);
                else if (b.t === bar.t) {
                  bar.o = b.o; bar.h = Math.max(bar.h, b.h); bar.l = Math.min(bar.l, b.l); bar.v = Math.max(bar.v, b.v);
                  onBar({ ...bar });
                } else { bar = { ...b }; onBar({ ...bar }); }
              }
            }
          } catch (_) { /* the quotes keep the chart moving */ }
        }
        if (!stopped) timer = setTimeout(correct, freq ? 15000 : 60000);
      };
      // 1m-30m: Schwab's minute bars every 15 s. Daily/weekly: Schwab's daily bars once a minute (true high, low and
      // volume for the session). 1h/4h stay on the quotes (their history is Yahoo's).
      if (freq) timer = setTimeout(correct, 15000);
      else if (interval === '1d' || interval === '1w') timer = setTimeout(correct, 60000);
      const unwatch = this.stream.watch(info.root, (root, st, delta, snapshot) => {
        if (root !== info.root || snapshot || delta[F.LAST] == null) return; // only real trades move the chart
        const px = +delta[F.LAST];
        // Daily/weekly: trades from 6 PM New York time belong to the next trading day's candle.
        const t = +(st[F.TRADE_TIME] || st[F.QUOTE_TIME] || Date.now()) + (ms >= 864e5 ? FUT_SHIFT : 0);
        if (t >= bar.t + ms) {
          bar = { t: bar.t + Math.floor((t - bar.t) / ms) * ms, o: px, h: px, l: px, c: px, v: 0 };
        } else {
          bar.c = px; bar.h = Math.max(bar.h, px); bar.l = Math.min(bar.l, px);
        }
        if (st[F.VOLUME] != null) {
          const tv = +st[F.VOLUME];
          if (lastVol != null && tv >= lastVol) bar.v += tv - lastVol;
          lastVol = tv;
        }
        onBar({ ...bar });
      }, onStatus);
      return () => { stopped = true; clearTimeout(timer); unwatch(); };
    }

    subscribeTickers(infos, onTick, onStatus) {
      const unsubs = infos.map((info) => this.stream.watch(info.root, (root, st) => {
        if (root !== info.root || st[F.LAST] == null) return;
        const prev = st[F.CLOSE] != null ? +st[F.CLOSE] : null;
        onTick({
          symbol: info.symbol, last: +st[F.LAST], open: prev, prevClose: prev,
          high: st[F.HIGH] != null ? +st[F.HIGH] : null, low: st[F.LOW] != null ? +st[F.LOW] : null,
          vol: +(st[F.VOLUME] || 0), mark: st[F.MARK] != null ? +st[F.MARK] : null, source: 'schwab',
        });
      }, onStatus));
      return () => unsubs.forEach((u) => u());
    }

    /* ---- options (live from Schwab, pricing only) ---- */
    // Schwab's name for a chart symbol's options: indexes use $ names (^GSPC -> $SPX); share classes use a slash (BRK-B -> BRK/B).
    optionsSymbol(sym) {
      const IDX = { '^GSPC': '$SPX', '^SPX': '$SPX', '^NDX': '$NDX', '^RUT': '$RUT', '^DJI': '$DJX', '^VIX': '$VIX', '^XSP': '$XSP' };
      if (IDX[sym]) return IDX[sym];
      return /^[A-Z][A-Z0-9.]{0,6}(-[A-Z])?$/.test(sym) ? sym.replace('-', '/') : null;
    }
    // [{date: 'yyyy-mm-dd', days, type: 'W' weekly | 'R' regular monthly | 'Q' quarterly ...}]
    async expirations(sym) {
      const r = await schwabApi('/schwab/expirations?symbol=' + encodeURIComponent(sym));
      if (r.status === 401) throw new Error('Schwab sign-in needed');
      if (!r.ok) throw new Error('Schwab returned ' + r.status);
      const j = await r.json();
      return ((j && j.expirationList) || []).map((e) => ({ date: e.expirationDate, days: e.daysToExpiration, type: e.expirationType, standard: e.standard !== false }));
    }
    // The chain for expiries from..to (yyyy-mm-dd): Schwab's answer (underlying quote, callExpDateMap, putExpDateMap).
    async chain(sym, from, to, strikes) {
      const r = await schwabApi(`/schwab/chains?symbol=${encodeURIComponent(sym)}&from=${from}&to=${to || from}${strikes ? '&strikes=' + strikes : ''}`);
      if (r.status === 401) throw new Error('Schwab sign-in needed');
      if (!r.ok) throw new Error('Schwab returned ' + r.status);
      const j = await r.json();
      if (j.status && j.status !== 'SUCCESS') throw new Error('No options for this symbol');
      return j;
    }
    // Today's volume over every expiry, added up by serve.ps1 /schwab/optstats: {calls, puts, top: {strike, calls, puts},
    // topCall/topPut: {strike, exp, volume}, exps: [{date, calls, puts, top}], expiries, failed, at}.
    // null when the server is older than this route (404).
    async optionStats(sym) {
      const r = await schwabApi('/schwab/optstats?symbol=' + encodeURIComponent(sym));
      if (r.status === 404) return null;
      if (r.status === 401) throw new Error('Schwab sign-in needed');
      if (!r.ok) throw new Error('Schwab returned ' + r.status);
      return r.json();
    }
    // Live 30-day at-the-money implied volatility: the expiry closest to 30 days out (at least 7), averaging the
    // call and put IV at the strike nearest the price. Same method as the delayed Yahoo version.
    async atmIv(sym) {
      const exps = (await this.expirations(sym)).filter((e) => e.days >= 7).sort((a, b) => Math.abs(a.days - 30) - Math.abs(b.days - 30));
      if (!exps.length) throw new Error('No expiry far enough out');
      const e = exps[0], j = await this.chain(sym, e.date, e.date, 4), px = j.underlyingPrice;
      const all = [];
      for (const m of [j.callExpDateMap, j.putExpDateMap]) for (const byStrike of Object.values(m || {})) for (const list of Object.values(byStrike)) all.push(...list);
      if (!all.length || !px) throw new Error('No usable at-the-money quotes right now');
      const atm = all.map((o) => o.strikePrice).sort((a, b) => Math.abs(a - px) - Math.abs(b - px))[0];
      const ivs = all.filter((o) => o.strikePrice === atm && o.volatility > 0.1 && o.volatility < 500).map((o) => o.volatility);
      if (!ivs.length) throw new Error('No usable at-the-money quotes right now');
      return { iv: Math.round((ivs.reduce((a, b) => a + b, 0) / ivs.length) * 100) / 100, strike: atm, price: px, days: e.days };
    }

    async status() { try { const r = await schwabApi('/schwab/status'); return r.ok ? await r.json() : null; } catch (_) { return null; } }
    async authorizeUrl() { const r = await schwabApi('/schwab/authorize-url'); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j.url; }
    async connect(redirectUrl) {
      const r = await schwabApi('/schwab/connect', { method: 'POST', body: JSON.stringify({ redirectUrl }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Connection failed');
      this.stream.reset();
      return j;
    }
    async disconnect() { await schwabApi('/schwab/disconnect', { method: 'POST', body: '{}' }); this.stream.reset(); }
  }

  /* ---------- Stocks, ETFs and US indexes from Schwab (when a Schwab account is connected) ----------
   * DataFeed.for() sends Yahoo stock/ETF/index symbols here while Schwab is connected (the app turns this on and off
   * from /schwab/status, and reloads the chart and watchlist when it changes). History: Schwab pricehistory, regular
   * hours (1-30 minute bars back ~8 months, 1-minute ~7 weeks, daily back decades). 1H/4H are built from 30-minute
   * bars. Live: Schwab quotes every 3 s, one request for every symbol on screen. Bar times follow Yahoo's (daily
   * 9:30 New York, weekly Monday 00:00, hourly from 9:30), so drawings stay put when switching sources. Anything
   * Schwab can't answer (unknown symbol, older pages it doesn't have, errors) comes from Yahoo instead. */
  const SCH_EQ = {
    '1m': { type: 'minute', freq: 1, span: 5 * 864e5 },
    '5m': { type: 'minute', freq: 5, span: 30 * 864e5 },
    '15m': { type: 'minute', freq: 15, span: 60 * 864e5 },
    '30m': { type: 'minute', freq: 30, span: 90 * 864e5 },
    '1h': { type: 'minute', freq: 30, span: 180 * 864e5, hours: 1 },
    '4h': { type: 'minute', freq: 30, span: 365 * 864e5, hours: 4 },
    '1d': { type: 'daily', freq: 1, span: 3650 * 864e5 },
    '1w': { type: 'weekly', freq: 1, span: 7300 * 864e5 },
  };
  const SCH_IDX = { '^GSPC': '$SPX', '^SPX': '$SPX', '^NDX': '$NDX', '^IXIC': '$COMPX', '^DJI': '$DJI', '^RUT': '$RUT', '^VIX': '$VIX', '^XSP': '$XSP' };
  const ymd = (date) => date.split('-').map(Number);

  class SchwabStockFeed {
    constructor() {
      this.label = 'Schwab';
      this.on = false;          // a Schwab account is connected
      this.onChange = null;     // set by the app: called with true/false when that changes
      this.bad = new Set();     // Yahoo symbols Schwab doesn't know (they stay on Yahoo)
      this.meta = {};           // Yahoo symbol -> latest Schwab quote
      this.watchers = new Map(); // Schwab symbol -> Set of quote callbacks
      this.polling = false;
    }

    setOn(v) { v = !!v; if (v === this.on) return; this.on = v; if (this.onChange) this.onChange(v); }

    // Schwab's symbol for a Yahoo stock/ETF/index symbol (BRK-B -> BRK/B, ^GSPC -> $SPX), or null to use Yahoo.
    symbolFor(info) {
      if (!this.on || !info || info.source !== 'yahoo' || info.under || this.bad.has(info.symbol)) return null;
      const s = info.symbol;
      if (SCH_IDX[s]) return SCH_IDX[s];
      if (info.type && !['stock', 'etf', 'fund'].includes(info.type)) return null;
      return /^[A-Z][A-Z0-9]{0,5}(-[A-Z])?$/.test(s) ? s.replace('-', '/') : null;
    }

    async bars(sym, cfg, start, end) {
      const r = await schwabApi(`/schwab/bars?symbol=${encodeURIComponent(sym)}&type=${cfg.type}&freq=${cfg.freq}&start=${Math.floor(start)}&end=${Math.floor(end)}`);
      if (r.status === 401) { this.setOn(false); throw new Error('Schwab sign-in needed'); }
      if (!r.ok) throw new Error('Schwab returned ' + r.status);
      const j = await r.json();
      let out = (j.candles || []).map((c) => ({ t: c.datetime, o: +c.open, h: +c.high, l: +c.low, c: +c.close, v: +c.volume || 0 }));
      if (cfg.type !== 'minute') {
        // Schwab stamps days and weeks at midnight Central time: use the date, at Yahoo's time of day.
        out = out.map((b) => { const x = new Date(b.t + 12 * 36e5); return { ...b, t: nyAt(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate(), cfg.type === 'daily' ? 570 : 0) }; });
      } else if (cfg.hours) {
        out = this.hours(out);
        if (cfg.hours === 4) out = DataFeed.yahoo.agg(out, 4, -5 * 3600);
      }
      return out;
    }

    // Hourly bars from 30-minute ones, starting at 9:30 New York time like Yahoo's.
    hours(bars) {
      const out = [];
      let key = null, cur = null;
      for (const b of bars) {
        const c = nyClock(b.t), slot = Math.floor((c.min - 570) / 60), k = c.date + '|' + slot;
        if (k !== key) { key = k; const [y, mo, d] = ymd(c.date); cur = { ...b, t: nyAt(y, mo, d, 570 + slot * 60) }; out.push(cur); }
        else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; }
      }
      return out;
    }

    async history(info, interval, opts = {}) {
      const sym = this.symbolFor(info), cfg = SCH_EQ[interval];
      const yahoo = () => DataFeed.yahoo.history(info, interval, opts);
      if (!sym || !cfg) return yahoo();
      const end = opts.endTime ? opts.endTime - 1 : Date.now();
      let bars;
      try { bars = await this.bars(sym, cfg, end - cfg.span, end); } catch (_) { return yahoo(); }
      if (!bars.length) return yahoo(); // e.g. older than Schwab keeps
      // Yahoo supplies the full company name (Schwab's is upper case), once per new symbol.
      if (!opts.endTime && symbolInfo(info.symbol).name === info.symbol) await DataFeed.yahoo.chart(info.symbol, 'interval=1d&range=1d').catch(() => {});
      return bars;
    }

    // One quote request every 3 s for every Schwab symbol on screen (chart and watchlist). Paused while hidden.
    watch(sym, fn) {
      if (!this.watchers.has(sym)) this.watchers.set(sym, new Set());
      this.watchers.get(sym).add(fn);
      if (!this.polling) { this.polling = true; this.poll(); }
      return () => { const s = this.watchers.get(sym); if (s) { s.delete(fn); if (!s.size) this.watchers.delete(sym); } };
    }

    async poll() {
      const syms = [...this.watchers.keys()];
      if (!syms.length) { this.polling = false; return; }
      let delay = 3000;
      if (global.document && document.hidden) delay = 1000;
      else {
        try {
          const r = await schwabApi('/schwab/quotes?symbols=' + encodeURIComponent(syms.join(',')));
          if (r.status === 401) { this.setOn(false); delay = 30000; }
          else if (r.ok) {
            const j = await r.json(), invalid = (j.errors && j.errors.invalidSymbols) || [];
            for (const s of syms) {
              const fns = this.watchers.get(s), q = j[s];
              if (fns) [...fns].forEach((f) => { try { f(q || null, invalid.includes(s)); } catch (_) {} });
            }
          } else delay = 10000;
        } catch (_) { delay = 10000; }
      }
      setTimeout(() => this.poll(), delay);
    }

    static price(q) {
      const rg = q.regular || {}, qt = q.quote || {};
      return rg.regularMarketLastPrice != null ? rg.regularMarketLastPrice : qt.lastPrice;
    }

    isOpenNow(q) {
      const c = nyClock(Date.now());
      if (!c.weekday || c.min < 570 || c.min >= 960) return false;
      const t = (q.regular && q.regular.regularMarketTradeTime) || (q.quote && q.quote.tradeTime);
      return !(t && c.min > 600 && nyClock(t).date !== c.date); // no trade yet today well after the open: a holiday
    }

    // Pre-market / after-hours / overnight price, in the same shape as YahooFeed.extended().
    extended(q) {
      if (!q || !q.quote || !q.regular) return null;
      const reg = q.regular.regularMarketLastPrice, price = q.quote.lastPrice;
      if (reg == null || price == null || price === reg) return null;
      const c = nyClock(Date.now());
      if (c.weekday && c.min >= 570 && c.min < 960) return null;
      const label = c.weekday && c.min >= 240 && c.min < 570 ? 'Pre-market' : c.weekday && c.min >= 960 && c.min < 1200 ? 'After hours' : 'Overnight';
      return { price, label, change: price - reg, pct: ((price - reg) / reg) * 100 };
    }

    subscribeTickers(infos, onTick) {
      const offs = [];
      const toYahoo = (list) => { if (list.length) offs.push(DataFeed.yahoo.subscribeTickers(list, onTick)); };
      toYahoo(infos.filter((i) => !this.symbolFor(i)));
      for (const info of infos.filter((i) => this.symbolFor(i))) {
        let handed = false;
        offs.push(this.watch(this.symbolFor(info), (q, invalid) => {
          if (handed) return;
          if (invalid) { handed = true; this.bad.add(info.symbol); toYahoo([info]); return; }
          if (!q || !q.quote) return;
          this.meta[info.symbol] = q;
          const qt = q.quote, last = SchwabStockFeed.price(q);
          if (last == null) return;
          const prev = qt.closePrice != null ? qt.closePrice : null;
          onTick({
            symbol: info.symbol, last, open: prev, prevClose: prev, high: qt.highPrice, low: qt.lowPrice, vol: qt.totalVolume || 0,
            exchange: q.reference && q.reference.exchangeName, marketOpen: this.isOpenNow(q), ext: this.extended(q), source: 'schwab',
          });
        }));
      }
      return () => offs.forEach((u) => u && u());
    }

    subscribeKlines(info, interval, lastBar, onBar, onStatus, onExt) {
      const sym = this.symbolFor(info), cfg = SCH_EQ[interval];
      if (!sym || !cfg) return DataFeed.yahoo.subscribeKlines(info, interval, lastBar, onBar, onStatus, onExt);
      const daily = cfg.type === 'daily', weekly = cfg.type === 'weekly';
      const step = cfg.hours ? cfg.hours * 60 : cfg.type === 'minute' ? cfg.freq : 0; // minutes per intraday bar
      let bar = { ...lastBar }, lastVol = null, stopped = false, timer = null, yahooOff = null;
      // The candle a regular-hours trade at time t belongs to (null outside regular hours).
      const slotOf = (t) => {
        const c = nyClock(t);
        let min = c.min;
        if (min >= 960 && min < 1000) min = 959; // the closing print, stamped 4:00 PM
        if (!c.weekday || min < 570 || min >= 960) return null;
        let [y, mo, d] = ymd(c.date);
        if (daily) return nyAt(y, mo, d, 570);
        if (weekly) {
          const m = new Date(Date.UTC(y, mo - 1, d) - ((new Date(Date.UTC(y, mo - 1, d)).getUTCDay() + 6) % 7) * 864e5);
          return nyAt(m.getUTCFullYear(), m.getUTCMonth() + 1, m.getUTCDate(), 0);
        }
        return nyAt(y, mo, d, 570 + Math.floor((min - 570) / step) * step);
      };
      const unwatch = this.watch(sym, (q, invalid) => {
        if (stopped) return;
        if (invalid) { // Schwab doesn't know it: Yahoo from here on
          this.bad.add(info.symbol); stopped = true; clearTimeout(timer); unwatch();
          yahooOff = DataFeed.yahoo.subscribeKlines(info, interval, bar, onBar, onStatus, onExt);
          return;
        }
        if (!q || !q.quote) return;
        this.meta[info.symbol] = q;
        if (onExt) onExt(this.extended(q));
        if (onStatus) onStatus(this.isOpenNow(q) ? 'live' : 'closed');
        const px = SchwabStockFeed.price(q), t = (q.regular && q.regular.regularMarketTradeTime) || q.quote.tradeTime;
        const slot = px != null && t ? slotOf(t) : null;
        if (slot == null || slot < bar.t) return;
        if (slot > bar.t) { bar = { t: slot, o: px, h: px, l: px, c: px, v: 0 }; lastVol = null; }
        else { bar.c = px; bar.h = Math.max(bar.h, px); bar.l = Math.min(bar.l, px); }
        const tv = +q.quote.totalVolume || 0;
        if (daily) bar.v = Math.max(bar.v, tv);
        else if (!weekly) { if (lastVol != null && tv > lastVol) bar.v += tv - lastVol; lastVol = tv; }
        onBar({ ...bar });
      });
      // Quotes can miss a candle's true high, low and volume: every 20 s, re-read the latest candles and correct them.
      const correct = async () => {
        if (stopped) return;
        if (!(global.document && document.hidden)) {
          try {
            const back = daily ? 4 * 864e5 : weekly ? 21 * 864e5 : cfg.hours ? 864e5 + 8 * 36e5 : Math.max(10 * 60e3, 3 * step * 60e3);
            const sb = await this.bars(sym, cfg, bar.t - back, Date.now());
            for (const b of sb || []) {
              if (stopped || b.t < bar.t) continue;
              if (b.t === bar.t) { bar.o = b.o; bar.h = Math.max(bar.h, b.h); bar.l = Math.min(bar.l, b.l); bar.v = Math.max(bar.v, b.v); }
              else bar = { ...b };
              onBar({ ...bar });
            }
          } catch (_) { /* the quotes keep the chart moving */ }
        }
        if (!stopped) timer = setTimeout(correct, 20000);
      };
      timer = setTimeout(correct, 20000);
      return () => { stopped = true; clearTimeout(timer); unwatch(); if (yahooOff) yahooOff(); };
    }
  }

  /* ---------- U.S. Treasury yields: official daily par yield curve (home.treasury.gov via serve.ps1 /ust/<year>) ----------
   * End-of-day only (published each business day after the close), so every interval shows daily bars (weekly on 1W).
   * Used for maturities Yahoo doesn't carry (2-year, 20-year). Bars: open = previous close, close = that day's yield. */
  const UST_COLS = { '1M': '1 Mo', '3M': '3 Mo', '6M': '6 Mo', '1Y': '1 Yr', '2Y': '2 Yr', '3Y': '3 Yr', '5Y': '5 Yr', '7Y': '7 Yr', '10Y': '10 Yr', '20Y': '20 Yr', '30Y': '30 Yr' };
  class TreasuryFeed {
    constructor() { this.label = 'U.S. Treasury (daily close)'; this.years = {}; }
    barMs(interval) { return interval === '1w' ? IV['1w'].ms : IV['1d'].ms; }
    year(y) {
      if (!this.years[y]) {
        this.years[y] = fetch('/ust/' + y).then((r) => { if (!r.ok) throw new Error('Treasury data unavailable (HTTP ' + r.status + ')'); return r.text(); })
          .then((csv) => {
            const lines = csv.trim().split(/\r?\n/), head = lines.shift().split(',').map((h) => h.replace(/"/g, '').trim());
            return lines.map((ln) => {
              const c = ln.split(','), [m, d, yy] = c[0].split('/').map(Number), row = { t: Date.UTC(yy, m - 1, d) };
              head.forEach((h, i) => { if (i && c[i] !== '' && c[i] != null) row[h] = +c[i]; });
              return row;
            });
          })
          .catch((e) => { delete this.years[y]; throw e; });
      }
      return this.years[y];
    }
    async daily(info, fromYear, toYear) {
      const col = UST_COLS[info.tenor];
      const ys = []; for (let y = fromYear; y <= toYear; y++) ys.push(y);
      const rows = (await Promise.all(ys.map((y) => this.year(y).catch(() => [])))).flat().filter((r) => r[col] != null).sort((a, b) => a.t - b.t);
      return rows.map((r) => ({ t: r.t, c: r[col] }));
    }
    toBars(pts, prevClose, interval) {
      let bars = [], prev = prevClose;
      for (const p of pts) { const o = prev != null ? prev : p.c; bars.push({ t: p.t, o, h: Math.max(o, p.c), l: Math.min(o, p.c), c: p.c, v: 0 }); prev = p.c; }
      if (interval === '1w') { // weeks starting Monday 00:00 UTC
        const wk = [];
        for (const b of bars) {
          const t = b.t - ((new Date(b.t).getUTCDay() + 6) % 7) * 864e5, w = wk[wk.length - 1];
          if (w && w.t === t) { w.h = Math.max(w.h, b.h); w.l = Math.min(w.l, b.l); w.c = b.c; } else wk.push({ ...b, t });
        }
        bars = wk;
      }
      return bars;
    }
    async history(info, interval, opts = {}) {
      const endY = opts.endTime ? new Date(opts.endTime).getUTCFullYear() : new Date().getUTCFullYear();
      const span = interval === '1w' ? 10 : 3;
      if (opts.endTime && endY < 1990) return [];
      const pts = (await this.daily(info, Math.max(1990, endY - span), endY)).filter((p) => !opts.endTime || p.t < opts.endTime);
      return this.toBars(pts.slice(1), pts.length ? pts[0].c : null, interval);
    }
    subscribeKlines(info, interval, lastBar, onBar, onStatus) {
      if (onStatus) onStatus('closed');
      return () => {}; // published once a day; reload the chart to pick up a new day
    }
    subscribeTickers(infos, onTick) {
      let stopped = false;
      const run = () => infos.forEach(async (i) => {
        try {
          const y = new Date().getUTCFullYear(), pts = await this.daily(i, y - 1, y);
          const last = pts[pts.length - 1], prev = pts[pts.length - 2];
          if (stopped || !last) return;
          onTick({ symbol: i.symbol, last: last.c, open: prev ? prev.c : last.c, prevClose: prev ? prev.c : last.c, high: Math.max(last.c, prev ? prev.c : last.c), low: Math.min(last.c, prev ? prev.c : last.c), vol: 0, marketOpen: false, source: 'treasury' });
        } catch (_) {}
      });
      run();
      const timer = setInterval(() => { infos.forEach((i) => delete this.years[new Date().getUTCFullYear()]); run(); }, 30 * 60e3);
      return () => { stopped = true; clearInterval(timer); };
    }
  }

  /* ---------- NYSE breadth: daily advancing / declining issue counts (for the McClellan Oscillator) ----------
   * No free source publishes these, so they're counted here from Yahoo's daily closes for every NYSE-listed issue
   * (js/nyse-symbols.js, refreshed by update-nyse-list.ps1), 20 symbols per "spark" request (Yahoo's maximum).
   * Ten years (Yahoo's daily limit; two in the Android app) are fetched once and kept in this browser; the last year is re-checked once a
   * week (older days are kept), and in between only the last 5 days are re-fetched (at most every 15 minutes) to
   * keep today's count current. Older years count only today's NYSE list (delisted issues are missing). A day counts an issue as advancing if it closed
   * above its previous close, declining if below. Days: [{t: UTC midnight ms, adv, dec, n}]. */
  const BREADTH_KEY = 'cw.sync.breadth'; // "cw.sync." keys stay in this browser and are never synced
  // How far back the count goes: ten years, but two in the Android app (the first ten-year count is a large
  // download for a phone on mobile data). Days kept after top-ups: a little over that span.
  const breadthSpan = () => (global.CandlewickNative ? '2y' : '10y');
  const breadthKeep = (span) => (span === '2y' ? 520 : 3000);
  // New York (NYSE) clock: is it a weekday, minutes after midnight, and the date (yyyy-mm-dd).
  const NY_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function nyClock(t) {
    const p = {};
    NY_FMT.formatToParts(new Date(t)).forEach((x) => { p[x.type] = x.value; });
    return { weekday: p.weekday !== 'Sat' && p.weekday !== 'Sun', min: (+p.hour % 24) * 60 + +p.minute, date: `${p.year}-${p.month}-${p.day}` };
  }
  class BreadthFeed {
    constructor() { this.busy = null; }

    _read() { try { return JSON.parse(localStorage.getItem(BREADTH_KEY)) || null; } catch (_) { return null; } }
    _write(s) { try { localStorage.setItem(BREADTH_KEY, JSON.stringify(s)); } catch (_) {} }

    // symbol -> Map(UTC day ms -> close), fetched 4 requests at a time.
    async _closes(range, onProgress) {
      const syms = global.CW_NYSE || [];
      if (!syms.length) throw new Error('NYSE symbol list missing');
      const chunks = [];
      for (let i = 0; i < syms.length; i += 20) chunks.push(syms.slice(i, i + 20));
      const total = chunks.length, out = new Map();
      let done = 0, failed = 0;
      const worker = async () => {
        while (chunks.length) {
          const c = chunks.shift();
          try {
            const r = await fetch(`/yf/v7/finance/spark?symbols=${c.map(encodeURIComponent).join(',')}&range=${range}&interval=1d`);
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const j = await r.json();
            for (const row of (j.spark && j.spark.result) || []) {
              const resp = row.response && row.response[0], ts = resp && resp.timestamp, q = resp && resp.indicators && resp.indicators.quote && resp.indicators.quote[0];
              if (!ts || !q || !q.close) continue;
              const m = new Map();
              ts.forEach((t, k) => { if (q.close[k] != null) m.set(Math.floor(t / 86400) * 864e5, q.close[k]); });
              out.set(row.symbol, m);
            }
          } catch (_) { failed++; }
          done++;
          if (onProgress) onProgress(done / total);
        }
      };
      await Promise.all([0, 1, 2, 3].map(worker));
      if (failed > total * 0.1) throw new Error(`Yahoo didn't answer ${failed} of ${total} requests`);
      return out;
    }

    // Advancers / decliners per day, from each issue's close vs. its close on the previous trading day.
    _count(closes) {
      const days = [...new Set([...closes.values()].flatMap((m) => [...m.keys()]))].sort((a, b) => a - b);
      const out = [];
      for (let k = 1; k < days.length; k++) {
        const d0 = days[k - 1], d1 = days[k];
        let adv = 0, dec = 0, n = 0;
        for (const m of closes.values()) {
          const a = m.get(d0), b = m.get(d1);
          if (a == null || b == null) continue;
          n++;
          if (b > a) adv++; else if (b < a) dec++;
        }
        out.push({ t: d1, adv, dec, n });
      }
      // A day only a handful of issues report (a stray quote, a holiday) isn't a real session.
      // (0.4: ten years back, today's list has fewer issues that were trading then.)
      const top = Math.max(0, ...out.map((d) => d.n));
      return out.filter((d) => d.n >= top * 0.4);
    }

    // On the WordPress plugin the site counts once for every visitor (route /breadth, counted in slices); keep
    // asking while it says "counting". If a top-up is under way and there's already a count, show that and let
    // the top-up finish in the background.
    async _fromServer(onProgress) {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let k = 0; k < 150; k++) {
        const r = await fetch('/breadth');
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        if (j.days && j.days.length) {
          const s = { full: j.full, at: j.at, deep: j.deep, symbols: j.symbols, days: j.days.map(([t, adv, dec, n]) => ({ t, adv, dec, n })) };
          this._write(s);
          if (j.counting && !this.nudging) {
            this.nudging = true;
            (async () => {
              try { for (let n = 0; n < 150; n++) { await sleep(2000); const x = await (await fetch('/breadth')).json(); if (!x.counting) break; } } catch (_) {}
              this.nudging = false;
            })();
          }
          return s;
        }
        if (onProgress && j.progress != null) onProgress(j.progress);
        await sleep(1000);
      }
      throw new Error('the website is still counting');
    }

    async _refresh(onProgress) {
      const s = this._read(), now = Date.now();
      const hidden = !!(global.document && document.hidden);
      // A saved count is topped up with the last 5 days; the last year is re-checked when it's a week old (to fix
      // any stray day) or too many days were missed for 5 days to cover; ten years only when there's no ten-year
      // count yet (s.deep: when it was made; counts saved before 2026-12-25 held one year).
      // s.span: how far back that count went ('2y' in the Android app; counts made before it was saved are '10y').
      const span = breadthSpan(), deep = s && s.days && s.deep && (s.span || '10y') === span;
      const recent = deep && now - s.full < 7 * 864e5 && now - s.at < 4 * 864e5;
      let due = !recent;
      if (recent) {
        // The counts only change while the NYSE trades: every 15 minutes from 9:30 to 4:15 New York time on
        // weekdays, then once after the close. Never while Candlewick is hidden. (Holidays cost one wasted check.)
        const c = nyClock(now), a = nyClock(s.at);
        const open = c.weekday && c.min >= 570 && c.min < 975;
        const afterClose = c.weekday && c.min >= 975 && !(a.date === c.date && a.min >= 975);
        due = (open && now - s.at >= 15 * 60e3) || afterClose;
      }
      if (s && s.days && (!due || hidden)) return s;
      if (global.CANDLEWICK_WP) return this._fromServer(onProgress);
      if (deep) { // top up: the last 5 days, or the last year once a week; days before that are kept
        const latest = this._count(await this._closes(recent ? '5d' : '1y', onProgress));
        const map = new Map(s.days.map((d) => [d.t, d]));
        latest.forEach((d) => map.set(d.t, d));
        const next = { ...s, at: now, full: recent ? s.full : now, days: [...map.values()].sort((x, y) => x.t - y.t).slice(-breadthKeep(span)) };
        this._write(next);
        return next;
      }
      const days = this._count(await this._closes(span, onProgress));
      if (days.length < 60) throw new Error('not enough history from Yahoo');
      const next = { full: now, at: now, deep: now, span, symbols: (global.CW_NYSE || []).length, days };
      this._write(next);
      return next;
    }

    // Cached copy right away if there is one; otherwise waits for the count. onProgress(fraction) while counting.
    cached() { const s = this._read(); return s && s.days ? s : null; }
    load(onProgress) {
      if (!this.busy) this.busy = this._refresh(onProgress).finally(() => { this.busy = null; });
      return this.busy;
    }
  }

  /* ---------- Option chains, for the put-selling scanner (js/scanner.js). Pricing only. ----------
   * yahoo(sym, date): Yahoo's chain (route /yfo/, answered by serve.ps1, the Android app and the WordPress plugin).
   * Without a date: the expiry list, the quote (price, next earnings date) and the nearest expiry's chain; with one
   * (unix seconds): that expiry's calls and puts. 15-minute delayed quotes, IV per contract, no Greeks.
   * schwabPuts(sym, from, to): Schwab's puts (real time, with delta and IV) for expiries between two dates
   * (yyyy-mm-dd), the 60 strikes nearest the price; only while a Schwab account is connected (PC). */
  class OptionsFeed {
    async yahoo(sym, date) {
      const r = await fetch('/yfo/' + encodeURIComponent(sym) + (date ? '?date=' + date : ''));
      if (!r.ok) throw new Error('Yahoo returned ' + r.status);
      const j = await r.json();
      const res = j && j.optionChain && j.optionChain.result && j.optionChain.result[0];
      if (!res) throw new Error('no listed options');
      return res;
    }
    // Schwab allows about 120 requests a minute per app, and the watchlist's quote poll already uses ~20, so chain
    // requests from the scanner are spaced 750 ms apart (at most 80 a minute).
    async schwabPuts(sym, from, to) {
      const now = Date.now(), at = Math.max(now, (this._next || 0));
      this._next = at + 750;
      if (at > now) await new Promise((ok) => setTimeout(ok, at - now));
      const r = await schwabApi(`/schwab/chains?symbol=${encodeURIComponent(sym)}&from=${from}&to=${to}&put=1&strikes=60`);
      if (r.status === 401) { DataFeed.schwabStocks.setOn(false); throw new Error('Schwab sign-in needed'); }
      if (!r.ok) throw new Error('Schwab returned ' + r.status);
      return r.json();
    }
  }

  /* ---------- Breadth thrust charts (ZWEIG, WHALEY) ----------
   * Daily values worked out from the NYSE advance/decline count above (Indicators.thrust has the math), so they
   * share its downloads and 15-minute top-ups and need no requests of their own. About ten years of history (two in the Android app).
   * Bars: open = previous day's value, close = that day's value (weekly bars on 1W). */
  class ThrustFeed {
    constructor(breadth) { this.breadth = breadth; this.label = 'NYSE breadth counted from Yahoo closes (daily)'; }
    barMs(interval) { return interval === '1w' ? IV['1w'].ms : IV['1d'].ms; }
    async _calc(info) {
      const s = await this.breadth.load();
      const r = global.Indicators.thrust[info.thrust](s.days);
      const pts = [];
      s.days.forEach((d, k) => { if (Number.isFinite(r.vals[k])) pts.push({ t: d.t, c: r.vals[k] }); });
      return { at: s.at, pts, marks: r.signals.map((x) => ({ t: s.days[x.k].t, kind: x.kind })) };
    }
    _bars(pts, interval) { return TreasuryFeed.prototype.toBars(pts.slice(1), pts.length ? pts[0].c : null, interval); }
    // Reference levels and signal days for the chart (ChartEngine.setGuides), from the count already in hand.
    guides(info) {
      const s = this.breadth.cached(), L = global.Indicators.thrust.levels[info.thrust];
      if (!s) return null;
      const r = global.Indicators.thrust[info.thrust](s.days);
      return { levels: [{ v: L.hi, kind: 0, name: L.hiName }, { v: L.lo, kind: 1, name: L.loName }],
        marks: r.signals.map((x) => ({ t: s.days[x.k].t, kind: x.kind })) };
    }
    async history(info, interval, opts = {}) {
      if (opts.endTime) return []; // the whole count (ten years, two on Android) comes at once: nothing older to page in
      return this._bars((await this._calc(info)).pts, interval);
    }
    // Picks up each new count (every 15 minutes while the NYSE trades) and redraws the latest bar.
    subscribeKlines(info, interval, lastBar, onBar, onStatus) {
      let stopped = false, at = 0;
      if (onStatus) onStatus('daily');
      const tick = async () => {
        try {
          const c = await this._calc(info);
          if (stopped || c.at === at) return;
          at = c.at;
          this._bars(c.pts, interval).slice(-2).forEach((b) => onBar(b));
        } catch (_) {}
      };
      const timer = setInterval(tick, 5 * 60e3);
      return () => { stopped = true; clearInterval(timer); };
    }
    subscribeTickers(infos, onTick) {
      let stopped = false;
      const run = () => infos.forEach(async (i) => {
        try {
          const { pts } = await this._calc(i), last = pts[pts.length - 1], prev = pts[pts.length - 2];
          if (stopped || !last) return;
          const p = prev ? prev.c : last.c;
          onTick({ symbol: i.symbol, last: last.c, open: p, prevClose: p, high: Math.max(last.c, p), low: Math.min(last.c, p), vol: 0, marketOpen: false, source: 'thrust' });
        } catch (_) {}
      });
      if (infos.length) run();
      const timer = infos.length ? setInterval(run, 15 * 60e3) : null;
      return () => { stopped = true; if (timer) clearInterval(timer); };
    }
  }

  /* Mirror image of another symbol's feed ("-AAPL"): the same data with every price negated, so the chart is
     upside down. One wrapper per underlying symbol, because barMs()/label depend on the underlying feed. */
  const neg = (v) => (v == null ? v : -v);
  const negBar = (b) => (b && { ...b, o: -b.o, h: -b.l, l: -b.h, c: -b.c });
  const negExt = (x) => (x && { ...x, price: -x.price, change: -x.change, pct: -x.pct });
  const negTick = (t) => t && { ...t, symbol: '-' + t.symbol, last: neg(t.last), open: neg(t.open), prevClose: neg(t.prevClose),
    high: neg(t.low), low: neg(t.high), mark: neg(t.mark), oracle: neg(t.oracle), ext: negExt(t.ext) };
  const inverted = {};
  function invertFeed(info) {
    const key = info.under.symbol;
    if (inverted[key]) return inverted[key];
    const base = () => DataFeed.for(info.under);
    const f = {
      get label() { return base().label + ' · inverted'; },
      async history(i, interval, opts) {
        const o = opts ? { ...opts, anchor: neg(opts.anchor) } : opts;
        return (await base().history(i.under, interval, o)).map(negBar);
      },
      subscribeKlines(i, interval, lastBar, onBar, onStatus, onExt) {
        return base().subscribeKlines(i.under, interval, negBar(lastBar), (b) => onBar(negBar(b)), onStatus,
          onExt && ((x) => onExt(negExt(x))));
      },
      // Any inverted symbols (not only this one), batched per underlying feed: the watchlist sends them all here.
      subscribeTickers(infos, onTick, onStatus) {
        const bySrc = new Map();
        infos.forEach((x) => { const s = DataFeed.for(x.under); if (!bySrc.has(s)) bySrc.set(s, []); bySrc.get(s).push(x.under); });
        const offs = [...bySrc].map(([s, list]) => s.subscribeTickers(list, (t) => onTick(negTick(t)), onStatus));
        return () => offs.forEach((u) => u && u());
      },
    };
    if (base().barMs) f.barMs = (iv) => base().barMs(iv);
    return (inverted[key] = f);
  }

  // A chart in the Grids view (index.html?cell=N, a frame of the main page) uses the main page's feeds instead of
  // making its own: one Schwab quote request every 3 s and one Schwab stream (Schwab allows one per account) for the
  // whole grid, and shared caches and Schwab on/off state. Yahoo and Binance bars are still fetched per chart. Each chart still subscribes to what it shows and unsubscribes when it closes (app.js).
  const parentFeed = (() => {
    try {
      if (/[?&]cell=\d+/.test(global.location.search) && global.parent !== global && global.parent.CW && global.parent.CW.DataFeed) return global.parent.CW.DataFeed;
    } catch (_) { /* not the same site: make our own */ }
    return null;
  })();
  const breadthFeed = parentFeed ? null : new BreadthFeed();
  const DataFeed = parentFeed || {
    breadth: breadthFeed,
    thrust: new ThrustFeed(breadthFeed),
    options: new OptionsFeed(),
    treasury: new TreasuryFeed(),
    binance: new BinanceFeed(),
    sim: new SimFeed(),
    yahoo: new YahooFeed(),
    hyperliquid: new HyperliquidFeed(),
    schwab: new SchwabFeed(),
    schwabStocks: new SchwabStockFeed(),
    for(info) {
      if (info.under) return invertFeed(info);
      if (info.source === 'yahoo' && this.schwabStocks.symbolFor(info)) return this.schwabStocks;
      return this[info.source] || this.binance;
    },
  };

  global.CW = { INTERVALS, IV, SYMBOLS, DEFAULT_WATCHLIST, STOCK_DEFAULTS, FUTURES_DEFAULTS, symbolInfo, inverse, learn, looksCrypto, tagFor, assetClasses, DataFeed };
})(window);
