/* Candlewick — application shell: state, toolbar, watchlist, modals, persistence. */
(function () {
  'use strict';

  const { INTERVALS, IV, SYMBOLS, DEFAULT_WATCHLIST, STOCK_DEFAULTS, FUTURES_DEFAULTS, symbolInfo, inverse, learn, looksCrypto, tagFor, assetClasses, DataFeed } = window.CW;
  const DEFS = Indicators.DEFS;
  const isApp = () => document.documentElement.classList.contains('android'); // running in the Android app (js/native.js)
  const fmtNum = ChartEngine.fmtNum, fmtVol = ChartEngine.fmtVol, precisionFor = ChartEngine.precisionFor;

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const disp = (sym) => (sym.length > 1 && sym[0] === '-' ? '-' + disp(sym.slice(1)) // "-AAPL": AAPL inverted
    : sym.startsWith('SIM:') ? sym.slice(4) : sym.startsWith('SCH:') ? sym.slice(4)
    : sym.startsWith('UST:') ? 'US' + sym.slice(4).padStart(3, '0') // UST:2Y -> US02Y
    : sym.startsWith('BREADTH:') ? sym.slice(8) // BREADTH:ZWEIG -> ZWEIG
    : sym.startsWith('HL:') ? sym.slice(3).split(':').pop() + '-PERP' : sym);
  const baseInfo = (info) => info.under || info; // an inverted symbol ("-AAPL") behaves like its underlying
  const isCmeFuture = (info) => baseInfo(info).source === 'yahoo' && info.type === 'future';
  const srcLabel = (info) => (isCmeFuture(info) ? 'Yahoo · exchange data ~10 min delayed' : DataFeed.for(info).label);
  const fmtP = (v) => fmtNum(v, precisionFor(v));

  /* ---------- persistence (best effort) ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
  };

  // Grids view (several charts on one screen): the main page shows each chart in a frame that loads
  // index.html?cell=N. A cell is a full chart of its own: its symbol, timeframe, chart type and indicators are kept
  // in cw.cell.N; theme, colors and chart settings are shared with the main page (cw.state); drawings are per
  // symbol as always (cw.drawings.<symbol>), so the same symbol shows the same drawings everywhere.
  const CELL = (() => { const m = /[?&]cell=(\d+)/.exec(location.search); return m && window.parent !== window ? Number(m[1]) : null; })();
  const IN_CELL = CELL != null;
  if (IN_CELL) document.documentElement.classList.add('cw-cell');

  // Scanner page (index.html?scanner=1, opened in its own tab/window by the Scanner button on the PC, so the chart
  // stays usable beside it): only the put-selling scanner, nothing else of the app starts. It shares this browser's
  // storage: the watchlist is read from cw.state at each scan; its own settings live in cw.sync.scan (never written
  // to cw.state, which the main page owns). A row click switches the main window's chart (postMessage 'pick').
  if (/[?&]scanner=1/.test(location.search) && !IN_CELL) { scannerPage(); return; }
  function scannerPage() {
    const root = document.documentElement;
    root.classList.add('cw-scanpage');
    document.title = 'Scanner · Candlewick';
    const main = () => { try { return window.opener && !window.opener.closed && window.opener.location.origin === location.origin ? window.opener : null; } catch (_) { return null; } };
    // Theme: the main window's (custom colours included); without it, the saved theme name.
    const theme = () => {
      const m = main();
      root.dataset.theme = (m && m.document.documentElement.dataset.theme) || store.get('cw.state', {}).theme || 'dark';
      root.removeAttribute('style');
      if (m) root.setAttribute('style', m.document.documentElement.getAttribute('style') || '');
    };
    theme();
    addEventListener('storage', (e) => { if (e.key === 'cw.state') theme(); });
    addEventListener('focus', theme);
    const host = el('div', 'scan-page');
    document.body.appendChild(host);
    const sc = new CandlewickScanner(host, {
      settings: store.get('cw.sync.scan', null) || store.get('cw.state', {}).scan,
      onSettings: (s) => store.set('cw.sync.scan', s),
      // Every watchlist's symbols (the scanner keeps only the stocks and ETFs); read at each scan.
      watchlist: () => {
        const w = store.get('cw.watchlists', null);
        const lists = w && Array.isArray(w.lists) ? w.lists.map((l) => l.symbols || []) : [store.get('cw.watchlist', [])];
        return [...new Set([].concat(...lists))];
      },
      onPick: (sym) => {
        const m = main();
        if (m) { m.postMessage({ cw: 'pick', symbol: sym }, location.origin); try { m.focus(); } catch (_) {} return; }
        // Main window closed: open it on that stock.
        store.set('cw.state', { ...store.get('cw.state', {}), symbol: sym });
        window.open(location.pathname, 'candlewick-main');
      },
    });
    // Schwab for the chains while connected (PC server only), then the first scan.
    (async () => {
      let s = null;
      try { if (DataFeed.schwab && !window.CANDLEWICK_WP) s = await DataFeed.schwab.status(); } catch (_) {}
      DataFeed.schwabStocks.setOn(!!(s && s.connected));
      sc.show();
    })();
  }

  let gridOn = false; // main page: the Grids view is showing (its own chart is put away meanwhile)
  const SHARED_KEYS = ['theme', 'themev', 'colors', 'opts', 'magnet', 'magnetv'];
  const saved = (() => {
    const s = store.get('cw.state', {});
    if (!IN_CELL) return s;
    const c = { ...s, ...store.get('cw.cell.' + CELL, {}) };
    SHARED_KEYS.forEach((k) => { c[k] = s[k]; });
    return c;
  })();
  // grid: null = follow the theme (the grey theme has no grid).
  const OPT_DEFAULTS = { volume: true, grid: null, watermark: true, lastLine: true, countdown: true };
  // Defaults (the same on the PC, the Android app and the WordPress plugin): daily candles with RSI and the volume
  // profile; no EMA 20/50 or VWAP (anyone can add them from Indicators).
  const state = {
    symbol: saved.symbol || 'BTCUSDT',
    interval: IV[saved.interval] ? saved.interval : '1d',
    type: saved.type || 'candles',
    indicators: Array.isArray(saved.indicators) ? saved.indicators.filter((i) => DEFS[i.id]) : [
      { uid: 3, id: 'rsi', params: { length: 14 } },
    ],
    theme: saved.theme && saved.themev === 2 ? saved.theme : 'grey', // grey scheme is the default (one-time switch for older saves)
    colors: saved.colors && typeof saved.colors === 'object' ? saved.colors : {}, // per-theme color overrides
    paneHeights: saved.paneHeights && typeof saved.paneHeights === 'object' ? saved.paneHeights : {}, // dragged pane sizes
    pf: { on: false, reversal: 3, method: 'hl', ...(saved.pf || {}) },                                // Point & Figure
    toolPick: saved.toolPick && typeof saved.toolPick === 'object' ? saved.toolPick : {},             // toolbar group -> tool shown
    toolsOpen: saved.toolsOpen !== false, // Android app: the bottom drawing toolbar shows unless the pencil hid it
    heatIndex: saved.heatIndex || 'sp500', // which index the heatmap shows: 'sp500' or 'ndx'
    scan: saved.scan || null, // put-selling scanner settings (js/scanner.js): target delta, days to expiry, list, filters, sort
    heatPeriod: saved.heatPeriod || '1d', // heatmap timeframe: '1d', '1w', '1m', '3m', '6m' or '1y'
    opts: { ...OPT_DEFAULTS, ...(saved.opts || {}) },
    // The watchlist always shows when the page opens, at any screen size. The watchlist button
    // hides it for this visit; on narrow screens (where it covers the chart) picking a symbol also closes it.
    sidebar: !IN_CELL, // a chart in the Grids view has no watchlist of its own (the main page's is beside the grid)
    // magnetv 2 (2026-12-07): the magnet now locks onto wicks, so it's switched on once.
    magnet: saved.magnetv === 2 ? saved.magnet !== false : true,
    tool: 'cursor',
    watchlist: store.get('cw.watchlist', DEFAULT_WATCHLIST),
  };
  // A first visit (no saved watchlist) starts with the default list only: the watchlist upgrades below were for
  // lists saved by older versions, and the third one adds the owner's own crypto list.
  // The share version (share\make-share.ps1) adds js/start-lists.js, which sets window.CW_START_LISTS: on a first
  // visit there, the new user starts with those named lists instead.
  const START = store.get('cw.watchlist', null) === null && window.CW_START_LISTS && Array.isArray(window.CW_START_LISTS.lists)
    ? window.CW_START_LISTS : null;
  if (START) {
    (START.yahoo || []).forEach(([symbol, name]) => learn({ symbol, name, source: 'yahoo', type: 'crypto' }));
    const act = START.lists.find((l) => l.id === START.active) || START.lists[0];
    state.watchlist = act.symbols.slice();
    store.set('cw.watchlists', { active: act.id, lists: START.lists.map((l) => ({ id: l.id, name: l.name, symbols: l === act ? state.watchlist : l.symbols.slice() })) });
    store.set('cw.watchlist', state.watchlist);
  }
  if (store.get('cw.watchlist', null) === null) store.set('cw.wlv', 5);
  if (START) store.set('cw.wlv', 5);
  // One-time upgrade: watchlists saved before stock support get a few stocks added at the top.
  if (store.get('cw.wlv', 1) < 2) {
    state.watchlist = [...STOCK_DEFAULTS.filter((s) => !state.watchlist.includes(s)), ...state.watchlist];
    store.set('cw.watchlist', state.watchlist);
    store.set('cw.wlv', 2);
  }
  // Second upgrade: add a few futures right after the stocks.
  if (store.get('cw.wlv', 1) < 3) {
    const add = FUTURES_DEFAULTS.filter((s) => !state.watchlist.includes(s));
    let at = state.watchlist.findIndex((s) => symbolInfo(s).source !== 'yahoo');
    if (at < 0) at = state.watchlist.length;
    state.watchlist.splice(at, 0, ...add);
    store.set('cw.watchlist', state.watchlist);
    store.set('cw.wlv', 3);
  }
  // Third upgrade (27 Nov 2026): the user's crypto list, plus the Shanghai Composite. Binance pairs where Binance
  // trades them; the rest come from Yahoo (BTTUSDT became BTTCUSDT on Binance).
  if (store.get('cw.wlv', 1) < 4) {
    const fromYahoo = [
      ['000001.SS', 'SSE Composite Index', 'index'], ['BOSON-USD', 'Boson Protocol', 'crypto'], ['CRO-USD', 'Cronos', 'crypto'],
      ['ELF-USD', 'aelf', 'crypto'], ['EWT-USD', 'Energy Web Token', 'crypto'], ['HTR-USD', 'Hathor', 'crypto'],
      ['KCS-USD', 'KuCoin Token', 'crypto'], ['MTV-USD', 'MultiVAC', 'crypto'], ['TEL-USD', 'Telcoin', 'crypto'],
    ];
    fromYahoo.forEach(([symbol, name, type]) => learn({ symbol, name, source: 'yahoo', type }));
    const list = ('000001.SS 1INCHUSDT AAVEUSDT ADAUSDT ALGOUSDT ANKRUSDT ARPAUSDT ATOMUSDT AUDIOUSDT AVAXUSDT AXSUSDT BANDUSDT ' +
      'BATUSDT BCHUSDT BNBUSDT BNTUSDT BOSON-USD BTCUSDT BTTCUSDT CAKEUSDT CELRUSDT CHRUSDT CHZUSDT COMPUSDT COTIUSDT ' +
      'CRO-USD CRVUSDT CTSIUSDT DASHUSDT DGBUSDT DIAUSDT DODOUSDT DOGEUSDT DOTUSDT DUSKUSDT ELF-USD ENJUSDT ETCUSDT ' +
      'ETHUSDT EWT-USD FETUSDT FILUSDT GRTUSDT HBARUSDT HIVEUSDT HOTUSDT HTR-USD IOSTUSDT IOTAUSDT KAVAUSDT KCS-USD ' +
      'KNCUSDT LINKUSDT LSKUSDT LTCUSDT LUNAUSDT MANAUSDT MINAUSDT MOVRUSDT MTLUSDT MTV-USD NEARUSDT NEOUSDT OGNUSDT ' +
      'ONEUSDT ONGUSDT ONTUSDT QTUMUSDT RLCUSDT ROSEUSDT RSRUSDT RVNUSDT SCUSDT SHIBUSDT SOLUSDT STXUSDT SUSHIUSDT ' +
      'TEL-USD TFUELUSDT THETAUSDT TKOUSDT TRBUSDT TRXUSDT UMAUSDT UNIUSDT VETUSDT WINUSDT XLMUSDT XRPUSDT XTZUSDT ' +
      'ZECUSDT ZILUSDT ZRXUSDT').split(' ');
    state.watchlist.push(...list.filter((s) => !state.watchlist.includes(s)));
    store.set('cw.watchlist', state.watchlist);
    store.set('cw.wlv', 4);
  }
  // Zweig / Whaley were panes for a few days before becoming full charts: drop any saved pane copies.
  state.indicators = state.indicators.filter((i) => DEFS[i.id] && !DEFS[i.id].chart);
  let nextUid = state.indicators.reduce((m, i) => Math.max(m, i.uid), 0) + 1;
  // One-time (27 Nov 2026): add a 5-year volume profile to the chart in every browser.
  if (store.get('cw.indv', 1) < 2) {
    if (!state.indicators.some((i) => i.id === 'vp')) state.indicators.push({ uid: nextUid++, id: 'vp', params: Indicators.defaults('vp') });
    store.set('cw.indv', 2);
  }
  // One-time: existing volume profiles switch from a fixed 5 years to Auto (still 5 years on the daily chart).
  if (store.get('cw.indv', 1) < 3) {
    state.indicators.forEach((i) => { if (i.id === 'vp' && Number(i.params.years) === 5) i.params.years = 0; });
    store.set('cw.indv', 3);
  }
  // One-time: volume profile. Narrower (15%) and the new blue/slate colors, unless customized.
  if (store.get('cw.indv', 1) < 4) {
    state.indicators.forEach((i) => { if (i.id === 'vp' && Number(i.params.width) === 30) i.params.width = 15; });
    store.set('cw.indv', 4);
  }
  // One-time (Nov 2026): VWAP reset to its defaults (−2/+2 deviation bands, DAY, magenta, width 1).
  if (store.get('cw.indv', 1) < 5) {
    const preset = { uid: 0, id: 'vwap', params: Indicators.defaults('vwap') };
    const existing = state.indicators.filter((i) => i.id === 'vwap');
    if (existing.length) existing.forEach((i) => { i.params = { ...preset.params }; delete i.colors; delete i.width; });
    // (It no longer adds a VWAP to charts that don't have one: VWAP isn't a default any more.)
    store.set('cw.indv', 5);
  }
  // One-time (28 Nov 2026: the same chart everywhere): saved charts drop the old default EMA 20,
  // EMA 50 and VWAP and switch to the daily timeframe, matching the defaults above. Runs once per browser/phone.
  let saveNow = false;
  if (store.get('cw.indv', 1) < 6) {
    state.indicators = state.indicators.filter((i) =>
      !(i.id === 'vwap' || (i.id === 'ema' && [20, 50].includes(Number(i.params && i.params.length)))));
    state.interval = '1d';
    store.set('cw.indv', 6);
    saveNow = true; // saved right below, so a reload doesn't bring the old chart back
  }
  const saveState = () => {
    if (IN_CELL) { // this chart's own settings, plus any change to the shared look (written only when it changed)
      store.set('cw.cell.' + CELL, {
        symbol: state.symbol, interval: state.interval, type: state.type, indicators: state.indicators,
        paneHeights: state.paneHeights, pf: state.pf, toolPick: state.toolPick,
      });
      const s = store.get('cw.state', {}), look = { theme: state.theme, themev: 2, colors: state.colors, opts: state.opts, magnet: state.magnet, magnetv: 2 };
      if (SHARED_KEYS.some((k) => JSON.stringify(s[k]) !== JSON.stringify(look[k]))) store.set('cw.state', { ...s, ...look });
      return;
    }
    store.set('cw.state', {
      symbol: state.symbol, interval: state.interval, type: state.type, indicators: state.indicators,
      theme: state.theme, themev: 2, sidebar: state.sidebar, magnet: state.magnet, magnetv: 2, colors: state.colors, opts: state.opts,
      paneHeights: state.paneHeights, pf: state.pf, toolPick: state.toolPick, toolsOpen: state.toolsOpen,
      heatIndex: state.heatIndex, heatPeriod: state.heatPeriod, scan: state.scan,
    });
  };
  if (saveNow) saveState();
  // Multiple named watchlists live in cw.watchlists ({active, lists: [{id, name, symbols}]}). cw.watchlist stays a
  // copy of the active list's symbols, so the older single-list code (and everything that reads state.watchlist) keeps working.
  const wls = (() => {
    const w = store.get('cw.watchlists', null);
    if (w && Array.isArray(w.lists) && w.lists.length) {
      const act = w.lists.find((l) => l.id === w.active) || w.lists[0];
      w.active = act.id;
      act.symbols = state.watchlist; // cw.watchlist is the source of truth for the active list
      return w;
    }
    return { active: 'main', lists: [{ id: 'main', name: 'Main', symbols: state.watchlist }] };
  })();
  const activeList = () => wls.lists.find((l) => l.id === wls.active);
  const saveWatchlist = () => {
    activeList().symbols = state.watchlist;
    store.set('cw.watchlists', wls);
    store.set('cw.watchlist', state.watchlist);
  };
  if (!store.get('cw.watchlists', null)) store.set('cw.watchlists', wls);
  // One-time (27 Nov 2026): popular Binance coins (top by 24h USDT volume) the user's Crypto list didn't have yet.
  if (store.get('cw.wlv', 1) < 5) {
    const list = wls.lists.find((l) => /crypto/i.test(l.name)) || activeList();
    const add = ['PORTALUSDT', 'HYPEUSDT', 'PEPEUSDT', 'HAEDALUSDT', 'SUIUSDT', 'WLFIUSDT', 'ENAUSDT', 'MMTUSDT', 'INITUSDT', 'BLURUSDT', 'TAOUSDT', 'WLDUSDT']
      .filter((s) => !list.symbols.includes(s));
    list.symbols.push(...add); // same array as state.watchlist when this list is the active one
    store.set('cw.watchlists', wls);
    store.set('cw.watchlist', state.watchlist);
    store.set('cw.wlv', 5);
  }

  /* ---------- toasts & sound ---------- */
  function toast(msg, kind = 'info', ms = 4500, action) {
    const t = el('div', 'toast ' + kind);
    t.textContent = msg;
    if (action) { // optional button, e.g. "Reload"
      const b = el('button', 'toast-btn', esc(action.label));
      b.onclick = () => { t.remove(); action.fn(); };
      t.appendChild(b);
    }
    $('#toasts').appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
  }
  function beep() {
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.18].forEach((d) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(ac.destination);
        g.gain.setValueAtTime(0.0001, ac.currentTime + d);
        g.gain.exponentialRampToValueAtTime(0.2, ac.currentTime + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + d + 0.15);
        o.start(ac.currentTime + d); o.stop(ac.currentTime + d + 0.16);
      });
    } catch (_) {}
  }

  /* ---------- chart engine ---------- */
  const engine = new ChartEngine($('#chart'), {
    onIndicatorAction(act, uid) {
      const ind = state.indicators.find((i) => i.uid === uid);
      if (!ind) return;
      if (act === 'remove') state.indicators = state.indicators.filter((i) => i !== ind);
      else if (act === 'toggle') ind.hidden = !ind.hidden;
      else if (act === 'edit') { openIndicatorSettings(ind); return; }
      applyIndicators();
    },
    onDrawingsChange(list) {
      store.set('cw.drawings.' + state.symbol, list);
      try { phoneSoon(); } catch (_) {} // phone alerts: tell the server about added, moved or removed alerts
    },
    onToolChange(t) { setTool(t, false); },
    onAutoScale(on) { $('#autoBtn').classList.toggle('active', on); },
    onNeedHistory() { loadOlder(); },
    onContextMenu(info) { openChartMenu(info); },
    onPaneHeights(map) { state.paneHeights = map; saveState(); },
    onEditText(d, isNew) { openTextEditor(d, isNew); },
    onCopied(d) { toast(`${(DRAW_NAMES[d.type] || 'Drawing')} copied. Paste with Ctrl+V, on this or any chart.`); },
    onAlert(d, price) {
      toast(`🔔 ${disp(state.symbol)} crossed ${fmtP(d.points[0].p)} (last ${fmtP(price)})`, 'alert', 9000);
      beep();
      try { reportAlert(d, price); } catch (_) {} // phone alerts, if turned on
    },
  });

  window.CandlewickEngine = engine; // handy for debugging and automated checks from the browser console

  function applyIndicators() { engine.setIndicators(state.indicators); saveState(); ensureProfile(); ensureIV(); ensureBreadth(); renderPaneBar(); }

  /* ---------- bottom bar: one-click on/off for the indicators along the bottom of the chart ---------- */
  // Which buttons the bar shows is the user's choice (cw.paneChips): the "+" button at the end adds or removes them,
  // and the small × on a button removes that button (the indicator itself stays as it is).
  const PANE_DEFAULT = ['volume', 'rsi', 'macd', 'stoch', 'atr', 'iv'];
  const PANE_ALL = [...PANE_DEFAULT, ...Object.keys(DEFS).filter((k) => !DEFS[k].overlay && !PANE_DEFAULT.includes(k)),
    ...Object.keys(DEFS).filter((k) => DEFS[k].overlay)];
  let paneChips = (store.get('cw.paneChips', null) || PANE_DEFAULT).filter((k) => PANE_ALL.includes(k));
  const chipLabel = (k) => k === 'volume' ? 'Volume' : DEFS[k].name;
  const chipTitle = (k) => k === 'volume' ? 'volume bars' : k === 'iv' ? 'implied volatility' : DEFS[k].full;
  function setPaneChips(list) { paneChips = list; store.set('cw.paneChips', list); renderPaneBar(); }
  function renderPaneBar() {
    const bar = document.getElementById('panebar');
    if (!bar) return;
    bar.innerHTML = '<span class="pb-label">Bottom:</span>' + paneChips.map((k) => {
      const on = k === 'volume' ? state.opts.volume !== false : state.indicators.some((i) => i.id === k);
      return `<button class="pb-chip${on ? ' on' : ''}" data-pane="${k}" aria-pressed="${on}" title="${on ? 'Turn off' : 'Turn on'} ${esc(chipTitle(k))}">` +
        `<span class="pb-mark">${on ? '✓' : '+'}</span>${esc(chipLabel(k))}` +
        `<span class="pb-x" data-unpin="${k}" title="Remove this button from the bar">×</span></button>`;
    }).join('') + '<button class="pb-chip pb-more" data-pane="edit" title="Add or remove buttons on this bar">+</button>';
  }
  function openPaneChipMenu(btn) {
    const r = btn.getBoundingClientRect();
    const item = (k) => ({
      label: chipLabel(k) + (k === 'volume' ? '' : ` · ${DEFS[k].full}`), on: paneChips.includes(k),
      icon: paneChips.includes(k) ? '✓' : '', hint: paneChips.includes(k) ? 'remove' : 'add',
      action: () => {
        setPaneChips(paneChips.includes(k) ? paneChips.filter((x) => x !== k) : PANE_ALL.filter((x) => x === k || paneChips.includes(x)));
        openPaneChipMenu(btn); // stay open so several can be changed in a row
      },
    });
    const pane = PANE_ALL.filter((k) => k === 'volume' || !DEFS[k].overlay), over = PANE_ALL.filter((k) => k !== 'volume' && DEFS[k].overlay);
    showMenu(r.left, r.top, [
      { header: 'Bottom panes' }, ...pane.map(item),
      { header: 'On the price chart' }, ...over.map(item),
      { sep: true },
      { label: 'Reset to default buttons', action: () => setPaneChips(PANE_DEFAULT.slice()) },
      { label: 'All indicators…', action: () => openIndicators() },
    ]);
    // Open upward from the bar.
    const m = document.querySelector('.ctx-menu');
    if (m) m.style.top = Math.max(4, r.top - m.getBoundingClientRect().height - 4) + 'px';
  }
  document.getElementById('panebar').addEventListener('click', (e) => {
    const x = e.target.closest('[data-unpin]');
    if (x) { e.stopPropagation(); setPaneChips(paneChips.filter((k) => k !== x.dataset.unpin)); return; }
    const b = e.target.closest('[data-pane]');
    if (!b) return;
    const k = b.dataset.pane;
    if (k === 'edit') { openPaneChipMenu(b); return; }
    if (k === 'volume') {
      state.opts = { ...state.opts, volume: state.opts.volume === false };
      applyTheme();
      saveState();
      return;
    }
    if (state.indicators.some((i) => i.id === k)) state.indicators = state.indicators.filter((i) => i.id !== k);
    else state.indicators.push({ uid: nextUid++, id: k, params: Indicators.defaults(k) });
    applyIndicators();
  });

  // Saved per-tool drawing defaults ({ trend: { color, width }, ... }).
  const drawDefaults = store.get('cw.drawDefaults', {}) || {};
  engine.setDrawingDefaults(drawDefaults);

  /* ---------- volume profile data ----------
   * Each timeframe gets a lookback that suits it, built from finer bars than the chart's own (finer bars = a more
   * accurate profile, since each bar's volume is spread over a smaller price range). 1m/5m show today's session.
   * The data is loaded separately from the chart and cached; short spans refresh as the day goes on. */
  const D = 864e5, Y = 365.25 * D;
  const PROFILE_AUTO = {
    '1w': { res: '1w', span: 10 * Y, label: 'Last 10 years', refresh: 3600e3 },
    '1d': { res: '1d', span: 5 * Y, label: 'Last 5 years', refresh: 3600e3 },
    '4h': { res: '1h', span: 182 * D, label: 'Last 6 months', refresh: 900e3 },
    '1h': { res: '15m', span: 30 * D, label: 'Last month', refresh: 900e3 },
    '30m': { res: '5m', span: 10 * D, label: 'Last 10 days', refresh: 300e3 },
    '15m': { res: '5m', span: 5 * D, label: 'Last 5 days', refresh: 300e3 },
    '5m': { res: '1m', session: true, label: 'Session', refresh: 60e3 },
    '1m': { res: '1m', session: true, label: 'Session', refresh: 60e3 },
  };
  const RES_NAME = { '1m': '1-min', '5m': '5-min', '15m': '15-min', '1h': '1-hour', '1d': 'daily', '1w': 'weekly' };
  function profileSpec(ind) {
    const yrs = Number(ind.params.years) || 0; // 0 = auto by timeframe
    if (yrs > 0) return { res: '1d', span: yrs * Y, label: yrs === 1 ? 'Last year' : `Last ${yrs} years`, refresh: 3600e3 };
    return PROFILE_AUTO[state.interval] || PROFILE_AUTO['1d'];
  }

  // Bars at `res` back to `cutoff`, paging older as needed (stops early if the source has no more history).
  async function loadBars(info, res, cutoff) {
    const feed = DataFeed.for(info);
    let bars = await feed.history(info, res);
    for (let k = 0; k < 10 && bars.length && bars[0].t > cutoff; k++) {
      const older = await feed.history(info, res, { endTime: bars[0].t - 1, anchor: bars[0].o }).catch(() => []);
      const add = older.filter((b) => b.t < bars[0].t);
      if (!add.length) break;
      bars = add.concat(bars);
    }
    return bars.filter((b) => b.t >= cutoff);
  }

  // Today's session: everything after the last trading break of 45+ minutes (stocks close overnight, CME futures
  // pause daily). Markets with no breaks (crypto, perps) use the current UTC day.
  function sessionSlice(bars) {
    for (let i = bars.length - 1; i > 0; i--) if (bars[i].t - bars[i - 1].t > 45 * 60e3) return { bars: bars.slice(i), utc: false };
    if (!bars.length) return { bars, utc: false };
    const day = Math.floor(bars[bars.length - 1].t / D) * D;
    return { bars: bars.filter((b) => b.t >= day), utc: true };
  }

  const profileCache = {}, profileInflight = {};
  async function ensureProfile() {
    const vps = state.indicators.filter((i) => DEFS[i.id] && DEFS[i.id].profile);
    const sym = state.symbol, iv = state.interval, token = loadToken, info = symbolInfo(sym);
    for (const ind of vps) {
      const spec = profileSpec(ind);
      const key = `${sym}|${spec.res}|${spec.session ? 'session' : spec.span}`;
      let c = profileCache[key];
      // Same bar size as the chart and the chart already reaches back far enough (e.g. 5 years of daily bars on a
      // daily chart): use the chart's own bars, which are always current, instead of downloading them again.
      const own = engine.candles, from = Date.now() - (spec.session ? 3 * D : spec.span);
      if (spec.res === iv && chartSymbol === sym && own.length && (own[0].t <= from || spec.session)) c = { bars: own, at: Date.now() };
      else if (!c || Date.now() - c.at > spec.refresh) {
        profileInflight[key] = profileInflight[key] || loadBars(info, spec.res, Date.now() - (spec.session ? 3 * D : spec.span))
          .then((bars) => (profileCache[key] = { bars, at: Date.now() }))
          .catch(() => (profileCache[key] = { bars: [], at: Date.now() }))
          .finally(() => { delete profileInflight[key]; });
        c = await profileInflight[key];
      }
      if (token !== loadToken || sym !== state.symbol || iv !== state.interval) return;
      let bars = c.bars, label;
      if (spec.session) {
        // Ignore zero-volume bars (e.g. the latest-quote bar added when Yahoo's intraday data lags), or a lone
        // quote bar after a data gap would look like a whole new session.
        const s = sessionSlice(bars.filter((b) => b.v > 0));
        bars = s.bars;
        const d = bars.length ? new Date(bars[0].t) : new Date();
        const date = d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(s.utc ? { timeZone: 'UTC' } : {}) });
        label = `Session ${date}${s.utc ? ' (UTC day)' : ''} · ${RES_NAME[spec.res]} bars`;
      } else {
        bars = bars.filter((b) => b.t >= Date.now() - spec.span);
        label = `${spec.label} · ${RES_NAME[spec.res]} bars`;
      }
      engine.setProfileData(ind.uid, bars, { label });
    }
  }
  // Keeps profiles, IV and breadth current while Candlewick is on screen; catches up as soon as it's shown again.
  const refreshExtras = () => { if (engine.candles.length && !document.hidden && !gridOn) { ensureProfile(); ensureIV(); ensureBreadth(); ensureEarnings(); } };
  setInterval(refreshExtras, 60e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshExtras(); });

  /* ---------- implied volatility ----------
   * IV comes from options markets, not from price candles, so each symbol is matched to a source:
   *  - a CBOE volatility index with full history (VIX for the S&P 500, VXN Nasdaq-100, VXD Dow, GVZ gold,
   *    OVX crude, VXAPL/VXAZN/VXGOG for Apple/Amazon/Google, VVIX for VIX itself), via Yahoo;
   *  - Deribit's DVOL index for BTC and ETH (full history);
   *  - otherwise the symbol's own options chain: today's 30-day at-the-money IV (via serve.ps1), saved once a
   *    day in this browser so a history builds up over time. */
  const IV_INDEX = {
    '^GSPC': '^VIX', SPY: '^VIX', VOO: '^VIX', IVV: '^VIX', 'ES=F': '^VIX', 'HL:xyz:SP500': '^VIX', 'SCH:/ES': '^VIX', 'SCH:/MES': '^VIX',
    '^IXIC': '^VXN', '^NDX': '^VXN', QQQ: '^VXN', 'NQ=F': '^VXN', 'SCH:/NQ': '^VXN', 'SCH:/MNQ': '^VXN', 'HL:xyz:XYZ100': '^VXN',
    '^DJI': '^VXD', DIA: '^VXD', 'YM=F': '^VXD', 'SCH:/YM': '^VXD',
    'GC=F': '^GVZ', GLD: '^GVZ', 'HL:xyz:GOLD': '^GVZ', 'SCH:/GC': '^GVZ', 'SCH:/MGC': '^GVZ', 'SIM:GOLD': '^GVZ',
    'CL=F': '^OVX', USO: '^OVX', 'HL:xyz:CL': '^OVX', 'SCH:/CL': '^OVX', 'SCH:/MCL': '^OVX',
    AAPL: '^VXAPL', 'HL:xyz:AAPL': '^VXAPL', AMZN: '^VXAZN', GOOGL: '^VXGOG', GOOG: '^VXGOG', '^VIX': '^VVIX',
  };
  const IV_INDEX_NAMES = {
    '^VIX': 'S&P 500', '^VXN': 'Nasdaq-100', '^VXD': 'Dow', '^GVZ': 'gold', '^OVX': 'crude oil',
    '^VXAPL': 'Apple', '^VXAZN': 'Amazon', '^VXGOG': 'Google', '^VVIX': 'VIX',
  };
  function ivSource(sym) {
    const info = symbolInfo(sym);
    if (IV_INDEX[sym]) return { kind: 'index', symbol: IV_INDEX[sym] };
    const s = sym.toUpperCase();
    const coin = /^(BTC|ETH)/.test(s.replace(/^HL:/, '')) ? s.replace(/^HL:/, '').slice(0, 3) : null;
    if (coin && (info.source === 'binance' || info.source === 'hyperliquid' || /^(BTC|ETH)(-USD|=F)$/.test(s))) return { kind: 'dvol', currency: coin };
    if (info.source === 'yahoo' && ['stock', 'etf'].includes(info.type || 'stock')) return { kind: 'options', symbol: sym };
    if (info.source === 'hyperliquid' && info.coin && info.coin.startsWith('xyz:') && /^[A-Z]{1,5}$/.test(info.coin.slice(4))) return { kind: 'options', symbol: info.coin.slice(4) };
    return null;
  }

  async function loadDvol(currency, startMs) {
    const span = Date.now() - startMs;
    const res = [60, 3600, 43200].find((r) => span / (r * 1000) <= 4000);
    const resolution = res ? String(res) : '1D';
    let end = Date.now(), pts = [];
    for (let k = 0; k < 6; k++) {
      const url = `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=${currency}&start_timestamp=${Math.floor(startMs)}&end_timestamp=${end}&resolution=${resolution}`;
      const j = await fetch(url).then((r) => r.json());
      const data = (j.result && j.result.data) || [];
      pts = data.map((d) => ({ t: d[0], v: d[4] })).concat(pts);
      if (!j.result || !j.result.continuation || !data.length) break;
      end = j.result.continuation;
    }
    pts.sort((a, b) => a.t - b.t);
    return pts.filter((p, i) => i === 0 || p.t !== pts[i - 1].t);
  }

  function ivSnapshots(sym, today) {
    const key = 'cw.ivsnap.' + sym, snaps = store.get(key, {}) || {};
    const day = new Date().toISOString().slice(0, 10);
    // Save only a new reading: every save also re-uploads the settings file.
    if (today != null && snaps[day] !== today) {
      snaps[day] = today;
      const days = Object.keys(snaps).sort();
      while (days.length > 800) delete snaps[days.shift()];
      store.set(key, snaps);
    }
    return Object.keys(snaps).sort().map((d) => ({ t: Date.parse(d + 'T00:00:00Z'), v: snaps[d] }));
  }

  const ivCache = {}, ivInflight = {};
  async function loadIV(sym, iv, startMs) {
    const src = ivSource(sym);
    if (!src) return { points: [], status: 'No implied-volatility source for this symbol', meta: {} };
    if (src.kind === 'index') {
      const bars = await DataFeed.yahoo.history({ symbol: src.symbol, source: 'yahoo', type: 'index' }, iv);
      const out = { points: bars.map((b) => ({ t: b.t, v: b.c })), meta: { label: `${src.symbol.slice(1)} · ${IV_INDEX_NAMES[src.symbol] || ''} 30-day implied vol (Cboe)` } };
      // Yahoo's single-stock Cboe indexes (VXAPL, VXAZN, VXGOG) lag by days, so take today's reading from the
      // stock's own options chain and keep the index for the history.
      const last = bars.length ? bars[bars.length - 1].t : 0;
      const singleStock = /^\^VX(APL|AZN|GOG)$/.test(src.symbol), under = sym.replace(/^HL:xyz:/, '');
      // Schwab connected: today's reading for those stocks comes live from Schwab (every minute), history stays Cboe's.
      const schSym = singleStock && schwabReady && DataFeed.schwab.optionsSymbol(under);
      if (schSym) {
        try {
          const j = await DataFeed.schwab.atmIv(schSym);
          out.current = j.iv;
          out.ttl = 60e3;
          out.meta.label += ` to ${new Date(last).toLocaleDateString([], { month: 'short', day: 'numeric' })}; today live from Schwab (${j.days}-day ATM)`;
          return out;
        } catch (_) { /* fall back to Yahoo's delayed chain below */ }
      }
      if (singleStock && Date.now() - last > 2 * 864e5) {
        const j = await fetch('/iv/' + encodeURIComponent(under)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (j && j.iv != null) {
          out.current = j.iv;
          out.meta.label += ` to ${new Date(last).toLocaleDateString([], { month: 'short', day: 'numeric' })}; today from options (${j.days}-day ATM)`;
        }
      }
      return out;
    }
    if (src.kind === 'dvol') {
      const points = await loadDvol(src.currency, startMs);
      return { points, meta: { label: `DVOL · ${src.currency} 30-day implied vol (Deribit)` } };
    }
    // Schwab connected (PC): today's reading live from Schwab's options chain, refreshed every minute; the day-by-day
    // history is the same saved readings as before. Falls back to Yahoo's delayed chain if Schwab can't answer.
    const schSym = schwabReady && DataFeed.schwab.optionsSymbol(src.symbol);
    if (schSym) {
      try {
        const j = await DataFeed.schwab.atmIv(schSym);
        const points = ivSnapshots(src.symbol, j.iv);
        const label = `30-day ATM IV · live from Schwab (${j.days}-day expiry, strike ${j.strike})` + (points.length < 5 ? ' · history builds up daily from today' : '');
        return { points, current: j.iv, meta: { label }, ttl: 60e3 };
      } catch (_) { /* use Yahoo's delayed chain below */ }
    }
    const r = await fetch('/iv/' + encodeURIComponent(src.symbol));
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.iv == null) {
      return { points: ivSnapshots(src.symbol), status: j.error ? `Options IV unavailable: ${j.error}` : 'Options IV needs the local server (serve.ps1)', meta: {} };
    }
    const points = ivSnapshots(src.symbol, j.iv);
    const label = `30-day ATM options IV (${j.days}-day expiry, strike ${j.strike})` + (points.length < 5 ? ' · history builds up daily from today' : '');
    return { points, current: j.iv, meta: { label } };
  }

  async function ensureIV() {
    const ivs = state.indicators.filter((i) => DEFS[i.id] && DEFS[i.id].external);
    if (!ivs.length || !engine.candles.length) return;
    const sym = state.symbol, iv = state.interval, token = loadToken;
    const key = `${sym}|${iv}`;
    let c = ivCache[key];
    // Implied volatility moves slowly; every 15 minutes is plenty (index sources re-download their history).
    // Schwab's live reading (a small request) refreshes every minute.
    if (!c || Date.now() - c.at > ((c.data && c.data.ttl) || 15 * 60e3)) {
      ivInflight[key] = ivInflight[key] || loadIV(sym, iv, engine.candles[0].t)
        .catch((e) => ({ points: [], status: 'Implied volatility unavailable right now', meta: {} }))
        .then((data) => (ivCache[key] = { data, at: Date.now() }))
        .finally(() => { delete ivInflight[key]; });
      c = await ivInflight[key];
    }
    if (token !== loadToken || sym !== state.symbol || iv !== state.interval) return;
    for (const ind of ivs) engine.setSeriesData(ind.uid, c.data);
  }

  /* NYSE breadth for the McClellan Oscillator (see BreadthFeed in datafeed.js): counted from Yahoo once a day,
   * today's count refreshed every 15 minutes while the indicator is on. A saved count shows straight away. */
  function setBreadth(s, status) {
    Indicators.breadth = s && s.days
      ? { days: s.days, status, label: `NYSE advances/declines counted from ${s.symbols || 'all'} NYSE issues (Yahoo closes)` }
      : { days: null, status };
    engine.refreshIndicators();
  }
  let breadthAt = 0; // when the count on screen was made: skip redrawing when nothing new came in
  async function ensureBreadth() {
    if (!state.indicators.some((i) => DEFS[i.id] && DEFS[i.id].breadth)) return;
    const feed = DataFeed.breadth;
    if (!Indicators.breadth || !Indicators.breadth.days) {
      const c = feed.cached();
      setBreadth(c, c ? '' : 'counting NYSE advances/declines…');
      breadthAt = c ? c.at : 0;
    }
    try {
      const s = await feed.load((f) => {
        if (!Indicators.breadth.days) setBreadth(null, `counting NYSE advances/declines (about 150 requests)… ${Math.round(f * 100)}%`);
      });
      if (s.at === breadthAt && Indicators.breadth.days) return;
      breadthAt = s.at;
      setBreadth(s, '');
    } catch (e) {
      const c = feed.cached(); // an older count is better than nothing
      setBreadth(c, c ? '' : `NYSE breadth unavailable right now (${e.message || e})`);
    }
  }

  /* Earnings markers ("Show earnings" in the right-click menu, saved in state.opts.earnings): past reports and the
   * next one for stocks (Yahoo). Loaded per symbol and kept a few hours (DataFeed.yahoo.earnings). */
  function earningsSymbol() {
    const info = symbolInfo(state.symbol);
    return info.source === 'yahoo' && (info.type || 'stock') === 'stock' ? info.symbol : null;
  }
  async function ensureEarnings() {
    const sym = state.symbol, token = loadToken, s = state.opts.earnings ? earningsSymbol() : null;
    if (!s) { engine.setEarnings(null); return; }
    try {
      const list = await DataFeed.yahoo.earnings(s);
      if (token === loadToken && sym === state.symbol && state.opts.earnings) engine.setEarnings(list);
    } catch (_) { if (token === loadToken) engine.setEarnings(null); }
  }

  /* ---------- options chain (right-click → Show Options Chain; live from Schwab, PC only, pricing only) ----------
   * Every expiry as a tab; for the picked expiry every strike, calls on the left and puts on the right, with bid, ask,
   * last, change, volume, open interest, implied volatility and delta. In-the-money sides are shaded and a line marks
   * the current price. Refreshes every 5 seconds while it's open and Candlewick is on screen. */
  function optionsUnderlying() {
    const info = symbolInfo(state.symbol);
    if (info.source === 'yahoo') return state.symbol;
    if (info.source === 'hyperliquid' && info.coin && /^xyz:[A-Z]{1,5}$/.test(info.coin)) return info.coin.slice(4); // a stock perp: its stock's options
    return null;
  }
  function openOptionsChain() {
    // under: the chart-style symbol shown (AAPL, ^GSPC); sch: Schwab's name for its options (AAPL, $SPX).
    // Both change when another ticker is typed into the chain's ticker box.
    let under = optionsUnderlying(), sch = under && DataFeed.schwab.optionsSymbol(under);
    if (!sch) return;
    const nm = () => (sch.startsWith('$') ? sch.slice(1) : disp(under)); // shown name: SPX for the S&P 500 index, else the ticker
    // Columns, left to right: calls (outside in), expiry + strike, puts (inside out).
    const CALL_COLS = [['netChange', 'Net Chng'], ['volatility', 'Impl Vol'], ['openInterest', 'Open Int'], ['totalVolume', 'Volume'],
      ['last', 'Last'], ['askSize', 'AS'], ['bidSize', 'BS'], ['bid', 'Bid'], ['ask', 'Ask']];
    const PUT_COLS = [['bid', 'Bid'], ['ask', 'Ask'], ['netChange', 'Net Chng'], ['volatility', 'Impl Vol'], ['openInterest', 'Open Int'],
      ['totalVolume', 'Volume'], ['last', 'Last'], ['askSize', 'AS'], ['bidSize', 'BS']];
    const NC = CALL_COLS.length + 2 + PUT_COLS.length;
    const TIPS = { AS: 'Ask size (contracts)', BS: 'Bid size (contracts)', 'Impl Vol': 'Implied volatility', 'Open Int': 'Open interest', 'Net Chng': "Change from yesterday's close" };
    const th = ([, h]) => `<th${TIPS[h] ? ` title="${TIPS[h]}"` : ''}>${h}</th>`;
    const body = el('div', 'oc',
      '<div class="oc-quote"></div>' +
      '<div class="oc-head"><form class="oc-ticker" title="Type a stock, ETF or index ticker (e.g. NVDA, SPY, SPX) and press Enter">' +
      '<input type="text" spellcheck="false" autocomplete="off" aria-label="Ticker"><button type="submit">Show</button></form>' +
      '<span class="oc-status">loading expiry dates…</span><span class="spacer"></span>' +
      '<label class="oc-strikes">Strikes <select><option value="0">All</option><option value="10">10</option><option value="20">20</option><option value="50">50</option></select></label></div>' +
      '<div class="oc-exps" role="tablist"></div>' +
      '<div class="oc-wrap"><table class="oc-table"><thead>' +
      `<tr class="oc-sides"><th colspan="${CALL_COLS.length}">CALLS</th><th colspan="2"></th><th colspan="${PUT_COLS.length}">PUTS</th></tr>` +
      '<tr>' + CALL_COLS.map(th).join('') + '<th class="oc-x">Exp</th><th class="oc-k">Strike</th>' + PUT_COLS.map(th).join('') + '</tr>' +
      '</thead><tbody></tbody></table></div>' +
      '<div class="oc-stats"><div class="oc-st oc-st-exp"></div><div class="oc-st oc-st-all"></div></div>');
    let closed = false, timer = null, exps = [], cur = null, firstDraw = true, last = null;
    let stats = null, statsTimer = null, statsGen = 0, expStats = null; // today's volume: all expiries (server) / this expiry (chain)
    const box = openModal(`${nm()} options chain`, body, () => { closed = true; clearTimeout(timer); clearTimeout(statsTimer); });
    box.classList.add('modal-chain');
    const $s = (q) => body.querySelector(q), status = $s('.oc-status'), tbody = $s('tbody'), wrap = $s('.oc-wrap'), strikeSel = $s('.oc-strikes select');
    // A Strikes choice asks Schwab for just that many strikes (around the price), so refetch rather than redraw.
    strikeSel.onchange = () => { firstDraw = true; last = null; expStats = null; drawStats(); refresh(); };
    // How often to refresh: options trade 9:30–4:15 New York time on weekdays; outside that nothing changes, so once
    // a minute. While trading: every 5 s for a Strikes subset, every 10 s for the whole chain (a much bigger download).
    const NY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const trading = () => {
      const p = {};
      NY.formatToParts(new Date()).forEach((x) => { p[x.type] = x.value; });
      const min = (+p.hour % 24) * 60 + +p.minute;
      return p.weekday !== 'Sat' && p.weekday !== 'Sun' && min >= 570 && min < 975;
    };
    const every = () => (!trading() ? 60e3 : Number(strikeSel.value) ? 5e3 : 10e3);
    const tickerIn = $s('.oc-ticker input');
    tickerIn.value = nm();
    // Another ticker: index names as people type them (SPX, $SPX) become the chart symbols; BRK.B -> BRK-B.
    $s('.oc-ticker').onsubmit = (e) => {
      e.preventDefault();
      const IDX = { SPX: '^GSPC', $SPX: '^GSPC', '^SPX': '^GSPC', NDX: '^NDX', $NDX: '^NDX', RUT: '^RUT', $RUT: '^RUT', VIX: '^VIX', $VIX: '^VIX', DJX: '^DJI', $DJX: '^DJI', XSP: '^XSP', $XSP: '^XSP' };
      const t = tickerIn.value.trim().toUpperCase();
      if (!t) return;
      const u = IDX[t] || t.replace('.', '-'), s = DataFeed.schwab.optionsSymbol(u);
      if (!s) { status.textContent = `"${t}" isn't a stock, ETF or index ticker Schwab has options for.`; return; }
      tickerIn.blur();
      setSymbol(u); // the chart follows the chain (no-op if it already shows this symbol)
      if (s === sch) return;
      under = u; sch = s;
      box.querySelector('.modal-head span').textContent = `${nm()} options chain`;
      loadExpirations();
    };
    tickerIn.addEventListener('focus', () => tickerIn.select());
    const n2 = (v) => (v == null || !Number.isFinite(v) || v <= -999 ? '–' : v.toFixed(2));
    const int = (v) => (v == null || !Number.isFinite(v) ? '–' : Math.round(v).toLocaleString());
    const cell = (o, key) => {
      if (!o) return '<td>–</td>';
      const v = o[key];
      if (key === 'netChange') return v == null || !Number.isFinite(v) || v === 0 ? '<td>0</td>' : `<td class="${v > 0 ? 'oc-up' : 'oc-dn'}">${v > 0 ? '+' : ''}${v.toFixed(2)}</td>`;
      if (key === 'volatility') return `<td>${v == null || !Number.isFinite(v) || v <= 0 || v > 900 ? '–' : v.toFixed(2) + '%'}</td>`;
      if (key === 'openInterest' || key === 'totalVolume' || key === 'askSize' || key === 'bidSize') return `<td>${int(v)}</td>`;
      return `<td>${key === 'last' && !v ? 'N/A' : n2(v)}</td>`;
    };
    const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const expName = (date) => { const d = new Date(date + 'T12:00:00Z'); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`; };
    const tabName = (e) => { const d = new Date(e.date + 'T12:00:00Z'); const m = MON[d.getUTCMonth()]; return `${m[0]}${m.slice(1).toLowerCase()} ${d.getUTCDate()}${d.getUTCFullYear() !== new Date().getFullYear() ? " '" + String(d.getUTCFullYear()).slice(2) : ''}`; };
    // Monthly = the standard third-Friday expiry (Schwab marks it 'R'); quarterly = end of quarter ('Q'); the rest weekly.
    const kind = (e) => {
      if (e.type === 'Q') return 'quarterly';
      const d = new Date(e.date + 'T12:00:00Z');
      return e.type === 'R' || (d.getUTCDay() === 5 && d.getUTCDate() >= 15 && d.getUTCDate() <= 21) ? 'monthly' : 'weekly';
    };

    // Today's volume panel under the chain. Left: the expiry in view (from the chain itself when every strike is
    // loaded, else from the server's per-expiry totals). Right: every expiry added up by the server.
    const kStr = (k) => (k % 1 ? Number(k).toFixed(2) : Number(k).toFixed(0));
    const shortDate = (d) => tabName({ date: d });
    function statCard(title, s, extra) {
      if (!s) return `<div class="oc-st-t">${title}</div><div class="oc-st-none">${extra || ''}</div>`;
      const tot = s.calls + s.puts, cp = tot ? (s.calls / tot) * 100 : 50;
      const top = s.top && (s.top.calls + s.top.puts) > 0 ? s.top : null;
      const row = (label, val, cls) => `<div><span>${label}</span><b class="${cls || ''}">${val}</b></div>`;
      return `<div class="oc-st-t">${title}</div>` +
        '<div class="oc-st-nums">' +
        row('Calls traded', int(s.calls), 'oc-up') + row('Puts traded', int(s.puts), 'oc-dn') +
        row('Put/Call', s.calls ? (s.puts / s.calls).toFixed(2) : '–') +
        (s.topExp ? row('Most traded expiry', `${shortDate(s.topExp.date)} <small>${int(s.topExp.calls + s.topExp.puts)} · ${int(s.topExp.calls)} C · ${int(s.topExp.puts)} P</small>`) : '') +
        row('Most traded strike', top ? `${kStr(top.strike)}${top.exp ? ' ' + shortDate(top.exp) : ''} <small>${int(top.calls)} C · ${int(top.puts)} P</small>` : '–') +
        (s.topCall && s.topCall.volume ? row('Busiest call', `${kStr(s.topCall.strike)} C${s.topCall.exp ? ' ' + shortDate(s.topCall.exp) : ''} <small>${int(s.topCall.volume)}</small>`, 'oc-up') : '') +
        (s.topPut && s.topPut.volume ? row('Busiest put', `${kStr(s.topPut.strike)} P${s.topPut.exp ? ' ' + shortDate(s.topPut.exp) : ''} <small>${int(s.topPut.volume)}</small>`, 'oc-dn') : '') +
        '</div>' +
        `<div class="oc-st-bar" title="Calls ${cp.toFixed(0)}% · Puts ${(100 - cp).toFixed(0)}% of contracts traded today"><i style="width:${cp.toFixed(1)}%"></i></div>` +
        (extra ? `<div class="oc-st-note">${extra}</div>` : '');
    }
    function drawStats() {
      if (closed) return;
      const expName_ = cur ? expName(cur.date) : '';
      let es = expStats, note = '';
      if (!es && cur && stats && stats.exps) { // Strikes subset on screen: the server's full totals for this expiry
        const e = stats.exps.find((x) => x.date === cur.date);
        if (e) es = { calls: e.calls, puts: e.puts, top: e.top };
      }
      // No totals yet: still loading, or (Strikes subset, and the server has none for this expiry) only All can show them.
      if (!es) note = !cur || !last || (stats === null && Number(strikeSel.value)) ? 'loading…' : 'Pick Strikes: All to see this expiry\'s totals.';
      $s('.oc-st-exp').innerHTML = statCard(`Today · ${expName_ || 'this expiry'}`, es, note);
      let allNote = '';
      if (stats === false) allNote = 'Restart Candlewick to see the totals for every expiry.';
      else if (stats && stats.error) allNote = esc(stats.error);
      else if (!stats) allNote = 'adding up every expiry…';
      else allNote = `${stats.failed ? `${stats.failed} of ${stats.expiries} expiries didn't load · ` : ''}as of ${new Date(stats.at * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
      // Over every expiry: the expiry with the most contracts traded, and the most traded strike within one expiry
      // (calls + puts at that strike and date), from the server's per-expiry totals.
      let all = stats && !stats.error ? stats : null;
      if (all && all.exps && all.exps.length) {
        const vol = (x) => (x ? x.calls + x.puts : -1);
        const topExp = all.exps.reduce((a, b) => (vol(b) > vol(a) ? b : a));
        const best = all.exps.reduce((a, b) => (b.top && vol(b.top) > vol(a && a.top) ? b : a), null);
        all = { ...all, topExp: vol(topExp) > 0 ? topExp : null, top: best && vol(best.top) > 0 ? { ...best.top, exp: best.date } : null };
      }
      $s('.oc-st-all').innerHTML = statCard(`Today · all ${stats && stats.expiries ? stats.expiries + ' ' : ''}expiries`, all, allNote);
    }
    // Every expiry is ~0.5 MB from Schwab (the server fetches them all and sends back a few numbers), so once a
    // minute while options trade and every 5 minutes otherwise.
    async function loadStats() {
      clearTimeout(statsTimer);
      const g = ++statsGen, want = sch;
      if (closed) return;
      if (!document.hidden) {
        try {
          const j = await DataFeed.schwab.optionStats(want);
          if (closed || g !== statsGen || want !== sch) return;
          stats = j === null ? false : j;
        } catch (e) {
          if (closed || g !== statsGen || want !== sch) return;
          if (!stats || stats.error) stats = { error: `Couldn't add up the expiries: ${e.message || e}` };
        }
        drawStats();
        if (stats === false) return; // old server: no route, don't keep asking
      }
      if (!closed && g === statsGen) statsTimer = setTimeout(loadStats, trading() ? 60e3 : 300e3);
    }

    function draw(j) {
      last = j;
      const u = j.underlying || {}, px = j.underlyingPrice || u.last;
      const ch = u.change, pc = u.percentChange, cls = ch > 0 ? 'oc-up' : ch < 0 ? 'oc-dn' : '';
      const q = (label, val, c) => `<div><span>${label}</span><b class="${c || ''}">${val}</b></div>`;
      $s('.oc-quote').innerHTML = `<div class="oc-sym"><b>${esc(nm())}</b><span>${esc(u.description || '')}</span></div>` +
        q('Last', n2(px)) + q('Net Chng', ch == null ? '–' : `${ch > 0 ? '+' : ''}${n2(ch)}${pc != null ? ` (${pc > 0 ? '+' : ''}${pc.toFixed(2)}%)` : ''}`, cls) +
        q('Bid', n2(u.bid)) + q('Ask', n2(u.ask)) + q('Size', `${int(u.bidSize)} x ${int(u.askSize)}`) + q('Volume', int(u.totalVolume)) +
        q('Open', n2(u.openPrice)) + q('High', n2(u.highPrice)) + q('Low', n2(u.lowPrice));
      const ek = Object.keys(j.callExpDateMap || j.putExpDateMap || {})[0] || '';
      const calls = (j.callExpDateMap || {})[ek] || {}, puts = (j.putExpDateMap || {})[ek] || {};
      const key = (k) => Object.keys(calls).concat(Object.keys(puts)).find((s) => Number(s) === k);
      let strikes = [...new Set([...Object.keys(calls), ...Object.keys(puts)].map(Number))].sort((a, b) => a - b);
      const all = strikes.length, limit = Number(strikeSel.value);
      if (limit && px != null) { // the N strikes nearest the price
        const near = [...strikes].sort((a, b) => Math.abs(a - px) - Math.abs(b - px)).slice(0, limit);
        strikes = strikes.filter((k) => near.includes(k));
      }
      const get = (m, k) => (m[key(k)] || [])[0];
      // This expiry's volume (only when Schwab sent every strike; a subset would undercount).
      expStats = null;
      if (!limit) {
        const es = { calls: 0, puts: 0, top: null, topCall: null, topPut: null }, by = {};
        for (const [m, side] of [[calls, 'calls'], [puts, 'puts']]) {
          for (const ks of Object.keys(m)) {
            const o = (m[ks] || [])[0], v = o && Number.isFinite(o.totalVolume) ? o.totalVolume : 0, k = Number(ks);
            es[side] += v;
            (by[k] = by[k] || { strike: k, calls: 0, puts: 0 })[side] += v;
            const tk = side === 'calls' ? 'topCall' : 'topPut';
            if (v > 0 && (!es[tk] || v > es[tk].volume)) es[tk] = { strike: k, volume: v };
          }
        }
        for (const b of Object.values(by)) if (!es.top || b.calls + b.puts > es.top.calls + es.top.puts) es.top = b;
        expStats = es;
      }
      // Expiry header: date, days left, contract size; the expiry's at-the-money IV and the expected move to expiry.
      const days = cur ? cur.days : Number((ek.split(':')[1]) || 0);
      const atmK = px != null && strikes.length ? [...strikes].sort((a, b) => Math.abs(a - px) - Math.abs(b - px))[0] : null;
      const atmIvs = atmK == null ? [] : [get(calls, atmK), get(puts, atmK)].filter((o) => o && o.volatility > 0 && o.volatility < 900).map((o) => o.volatility);
      const atmIv = atmIvs.length ? atmIvs.reduce((a, b) => a + b, 0) / atmIvs.length : null;
      const move = atmIv != null && px != null ? px * (atmIv / 100) * Math.sqrt(Math.max(days, 0.5) / 365) : null;
      const mult = (get(calls, atmK) || get(puts, atmK) || {}).multiplier || 100;
      let html = `<tr class="oc-exph"><td colspan="${NC}"><span>${cur ? expName(cur.date) : ''} <em>(${days})</em> ${mult}${cur ? ` <i class="oc-kind ${kind(cur)}">${kind(cur)}</i>` : ''}</span>` +
        `<span class="oc-em">${atmIv != null ? `${atmIv.toFixed(2)}% (±${move.toFixed(3)})` : ''}</span></td></tr>`;
      let spotDone = false;
      const exp = cur ? expName(cur.date) : '';
      for (const k of strikes) {
        if (!spotDone && px != null && k > px) { html += `<tr class="oc-spot"><td colspan="${NC}">▲ ${esc(nm())} ${n2(px)}</td></tr>`; spotDone = true; }
        const c = get(calls, k), p = get(puts, k);
        html += '<tr>' + CALL_COLS.map(([f]) => cell(c, f)).join('').replace(/<td/g, `<td${k < px ? ' data-itm' : ''}`) +
          `<td class="oc-x">${exp}</td><td class="oc-k">${k % 1 ? k.toFixed(2) : k.toFixed(0)}</td>` +
          PUT_COLS.map(([f]) => cell(p, f)).join('').replace(/<td/g, `<td${k > px ? ' data-itm' : ''}`) + '</tr>';
      }
      if (!spotDone && px != null) html += `<tr class="oc-spot"><td colspan="${NC}">▲ ${esc(nm())} ${n2(px)}</td></tr>`;
      const strikesShown = strikes.length;
      const top = wrap.scrollTop;
      tbody.innerHTML = strikesShown ? html : `<tr><td colspan="${NC}" class="oc-none">No strikes for this expiry.</td></tr>`;
      if (firstDraw) { // open centred on the current price
        firstDraw = false;
        const spot = tbody.querySelector('.oc-spot');
        if (spot) wrap.scrollTop += spot.getBoundingClientRect().top - wrap.getBoundingClientRect().top - wrap.clientHeight / 2;
      } else wrap.scrollTop = top;
      drawStats();
      status.textContent = `${strikesShown}${strikesShown < all ? ' of ' + all : ''} strikes · live from Schwab · updated ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })} · ` +
        (trading() ? `refreshes every ${every() / 1000} s` : 'market closed: refreshes every minute');
    }
    let gen = 0; // only the newest refresh carries on (a Strikes change or expiry pick starts a new one)
    async function refresh() {
      clearTimeout(timer);
      const g = ++gen;
      if (closed || !cur) return;
      if (!document.hidden) {
        const want = cur;
        try {
          const j = await DataFeed.schwab.chain(sch, want.date, want.date, Number(strikeSel.value) || 0);
          if (closed || g !== gen || want !== cur) return;
          draw(j);
        } catch (e) { if (!closed && g === gen) status.textContent = `Couldn't load the chain: ${e.message || e}`; }
      }
      if (!closed && g === gen) timer = setTimeout(refresh, every());
    }
    function pick(e) {
      cur = e; firstDraw = true; expStats = null; last = null;
      body.querySelectorAll('.oc-exps button').forEach((b) => b.classList.toggle('on', b.dataset.date === e.date));
      tbody.innerHTML = `<tr><td colspan="${NC}" class="oc-none">loading…</td></tr>`;
      drawStats();
      refresh();
    }
    // Expiry dates for the current ticker (on open, and again when another ticker is typed in).
    function loadExpirations() {
      clearTimeout(timer);
      const want = sch;
      exps = []; cur = null; last = null; firstDraw = true; expStats = null;
      if (stats !== false) { stats = null; loadStats(); }
      drawStats();
      $s('.oc-exps').innerHTML = '';
      $s('.oc-quote').innerHTML = `<div class="oc-sym"><b>${esc(nm())}</b><span></span></div>`;
      status.textContent = 'loading expiry dates…';
      tbody.innerHTML = `<tr><td colspan="${NC}" class="oc-none">loading…</td></tr>`;
      DataFeed.schwab.expirations(sch).then((list) => {
        if (closed || want !== sch) return; // closed, or another ticker typed meanwhile
        exps = list;
        if (!exps.length) { status.textContent = `No listed options for ${nm()}.`; tbody.innerHTML = ''; return; }
        const tabs = $s('.oc-exps');
        tabs.innerHTML = exps.map((e) => `<button data-date="${e.date}" class="oc-${kind(e)}" title="${e.date} · ${e.days} day${e.days === 1 ? '' : 's'} · ${kind(e)}">${tabName(e)}<small>${e.days}d</small></button>`).join('') +
          '<span class="oc-legend"><i class="oc-monthly"></i>monthly <i class="oc-weekly"></i>weekly <i class="oc-quarterly"></i>quarterly</span>';
        tabs.querySelectorAll('button').forEach((b) => { b.onclick = () => pick(exps.find((e) => e.date === b.dataset.date)); });
        pick(exps[0]);
      }).catch((e) => {
        if (closed || want !== sch) return;
        status.textContent = `Couldn't load options for ${nm()}: ${e.message || e}`;
        tbody.innerHTML = '';
      });
    }
    loadExpirations();
  }

  /* ---------- loading data ---------- */
  let loadToken = 0, unsubKlines = null, olderBusy = false, olderDone = false;
  let chartSymbol = null; // symbol whose candles the chart currently holds

  async function load() {
    const token = ++loadToken;
    if (unsubKlines) { unsubKlines(); unsubKlines = null; }
    const info = symbolInfo(state.symbol);
    const feed = DataFeed.for(info);
    const iv = IV[state.interval];
    $('#symbolLabel').textContent = disp(info.symbol);
    const dailyOnly = feed.barMs && feed.barMs(state.interval) !== iv.ms; // e.g. Treasury yields on an intraday timeframe
    engine.setInfo({ symbol: disp(info.symbol), logo: logoHtml(info), name: info.name, interval: dailyOnly ? '1D (daily data only)' : iv.label, source: srcLabel(info), countdown: !['yahoo', 'treasury', 'thrust'].includes(baseInfo(info).source) });
    engine.setStatus(`Loading ${esc(disp(info.symbol))} · ${iv.label}…`);
    engine.setExtended(null);
    engine.clearProfiles();
    engine.clearSeries();
    engine.setEarnings(null);
    engine.setGuides(null);
    chartSymbol = null;
    document.title = `${disp(info.symbol)} · Candlewick`;
    followActiveSymbol();
    olderDone = false;
    try {
      const candles = await feed.history(info, state.interval);
      if (token !== loadToken) return true;
      if (!candles.length) throw new Error('No data returned');
      engine.setData(candles, feed.barMs ? feed.barMs(state.interval) : iv.ms); // Treasury yields: daily bars on every timeframe
      chartSymbol = state.symbol;
      if (feed.guides) engine.setGuides(feed.guides(info)); // breadth thrust charts: their levels and signal days
      engine.setInfo({ name: symbolInfo(state.symbol).name }); // Yahoo supplies the full company name on first load
      if (feed.extended) engine.setExtended(feed.extended(feed.meta[info.symbol])); // pre-market / after hours / overnight
      ensureProfile();
      ensureIV();
      ensureBreadth();
      ensureEarnings();
      engine.setDrawings(store.get('cw.drawings.' + state.symbol, []));
      engine.setStatus(null);
      unsubKlines = feed.subscribeKlines(info, state.interval, candles[candles.length - 1], (bar) => {
        if (token === loadToken) { engine.update(bar); if (feed.guides) engine.setGuides(feed.guides(info)); }
      }, (s) => { if (token === loadToken) setConn(isCmeFuture(info) && s === 'poll' ? 'delayed' : s, srcLabel(info)); },
      (ext) => { if (token === loadToken) engine.setExtended(ext); });
      return true;
    } catch (err) {
      if (token !== loadToken) return true;
      setConn('error', feed.label);
      engine.setStatus(
        `<b>Couldn't load ${esc(disp(info.symbol))}</b><div style="margin-top:6px;color:var(--muted)">${esc(err.message || err)}.` +
        (info.source === 'binance' ? ' Binance may be unreachable from your network — the <a data-sim>simulated symbols</a> work offline.' : '') +
        (info.source === 'yahoo' ? ' Check the ticker (Yahoo format, e.g. BRK-B, ^GSPC, SHOP.TO) and that the app was opened from serve.ps1.' : '') +
        '</div>', 'error');
      const a = $('#chart [data-sim]');
      if (a) a.onclick = () => setSymbol('SIM:ACME');
      return false;
    } finally {
      if (token === loadToken) { renderWatchlistActive(); renderDetails(); saveState(); tellGrid('cell'); }
    }
  }

  async function loadOlder() {
    if (olderBusy || olderDone || !engine.candles.length) return;
    const token = loadToken, info = symbolInfo(state.symbol), first = engine.candles[0];
    olderBusy = true;
    try {
      const older = await DataFeed.for(info).history(info, state.interval, { endTime: first.t - 1, anchor: first.o });
      if (token !== loadToken) return;
      const added = engine.prepend(older);
      if (!added || engine.candles.length > 20000 || (info.source === 'sim' && engine.candles.length >= 6000)) olderDone = true;
      else setTimeout(() => engine._needHistory(), 0); // zoomed far out: keep loading until the left edge is filled
    } catch (_) {
      olderDone = true;
    } finally {
      olderBusy = false;
    }
  }

  async function setSymbol(sym) {
    if (gridOn) { gridSymbol(sym); return; } // Grids view: the symbol goes to the selected chart
    if (heatmap && heatmap.open) setHeatmap(false); // picking a symbol anywhere goes back to the chart
    if (scanner && scanner.open) setScanner(false);
    if (!/^-?HL:/.test(sym)) sym = sym.toUpperCase(); // Hyperliquid coin ids are case-sensitive (xyz:GOLD, kPEPE)
    if (sym === state.symbol && engine.candles.length) return;
    const prev = state.symbol;
    state.symbol = sym;
    const ok = await load();
    if (!ok && baseInfo(symbolInfo(sym)).name === sym.replace(/^-/, '') && prev !== sym) { // unknown custom symbol → go back
      toast(`"${sym}" wasn't found on Binance.`, 'error');
      state.symbol = prev;
      load();
    }
  }

  function setInterval_(id) {
    if (state.interval === id) return;
    state.interval = id;
    document.querySelectorAll('#intervals button').forEach((b) => b.classList.toggle('active', b.dataset.iv === id));
    const sel = $('#intervalSel');
    if (sel) sel.value = id;
    load();
  }

  const CONN = {
    live: (src) => `Live · ${src}`, connecting: () => 'Connecting…', reconnecting: () => 'Reconnecting…',
    sim: () => 'Simulated feed (local)', error: (src) => `${src} unavailable`,
    poll: (src) => `Live · ${src} (updates every few seconds)`, closed: (src) => `Market closed · ${src}`,
    delayed: (src) => `Delayed · ${src}`, daily: (src) => `Daily · ${src}`,
    'schwab-off': () => 'Schwab sign-in needed: click Connect Schwab',
  };
  function setConn(s, src) {
    const c = $('#conn');
    c.className = 'conn ' + s;
    c.lastElementChild.textContent = (CONN[s] || CONN.connecting)(src);
  }

  /* ---------- top bar ---------- */
  const ivWrap = $('#intervals');
  INTERVALS.forEach((iv) => {
    const b = el('button', iv.id === state.interval ? 'active' : '', iv.label);
    b.dataset.iv = iv.id;
    b.title = iv.label + ' candles';
    b.onclick = () => setInterval_(iv.id);
    ivWrap.appendChild(b);
  });
  // Phones and touch screens get the timeframes as one dropdown instead of a row of buttons (saves top-bar room).
  const ivSel = $('#intervalSel');
  ivSel.innerHTML = INTERVALS.map((iv) => `<option value="${iv.id}">${iv.label}</option>`).join('');
  ivSel.value = state.interval;
  ivSel.onchange = () => setInterval_(ivSel.value);
  const typeSel = $('#chartType');
  typeSel.value = state.type;
  typeSel.onchange = () => { state.type = typeSel.value; engine.setType(state.type); saveState(); };
  $('#symbolBtn').onclick = () => openSymbolSearch('');
  $('#addSymbolBtn').onclick = () => openSymbolSearch('');
  $('#indicatorsBtn').onclick = openIndicators;
  $('#autoBtn').onclick = () => { engine.setAutoScale(true); $('#autoBtn').classList.add('active'); };
  $('#snapshotBtn').onclick = () => {
    const a = document.createElement('a'), when = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    if (heatmap && heatmap.open) { // on the heatmap: a picture of the heatmap, not the chart under it
      const s = heatmap.snapshot();
      a.href = s.url;
      a.download = `${s.name}_${when}.png`;
    } else {
      a.href = engine.snapshot();
      a.download = `${disp(state.symbol)}_${state.interval}_${when}.png`;
    }
    a.click();
    if (!isApp()) toast(heatmap && heatmap.open ? 'Heatmap image saved.' : 'Chart image saved.'); // the Android app says where it saved it
  };
  const THEME_LIST = [
    { id: 'grey', name: 'Grey', desc: 'Soft grey, blue and red' },
    { id: 'light', name: 'Light', desc: 'Clean white' },
    { id: 'dark', name: 'Dark', desc: 'Charcoal' },
    { id: 'classic', name: 'Classic', desc: 'Warm parchment, sienna accents' },
    { id: 'traditional', name: 'Traditional', desc: 'Black & white, hollow ups' },
    { id: 'modern', name: 'Modern', desc: 'Zinc, blue & amber, color-blind friendly' },
    { id: 'ocean', name: 'Ocean', desc: 'Blue/orange, color-blind friendly' },
    { id: 'terminal', name: 'Night Trader', desc: 'Black & amber, monospace' }, // id kept so saved choices still work
    { id: 'sunset', name: 'Sunset', desc: 'Dusk sky, sun-orange & lavender' },
    { id: 'neon', name: 'Neon', desc: 'Ultraviolet, lime & pink' },
    { id: 'custom', name: 'Custom', desc: 'Your own colors' },
  ];
  const themeName = (id) => (THEME_LIST.find((t) => t.id === id) || { name: cap(id) }).name;
  // A theme's own colors (Custom is worked out from the five colors the user picked).
  const baseTheme = (id) => (id === 'custom' ? ChartEngine.customTheme(state.colors.custom) : ChartEngine.THEMES[id] || ChartEngine.THEMES.dark);
  const customColors = () => ({ ...ChartEngine.CUSTOM_DEFAULT, ...(state.colors.custom || {}) });
  // Custom theme: the rest of the screen (panels, borders, buttons) follows the picked colors via CSS variables.
  const CUSTOM_VARS = ['--bg', '--panel', '--panel2', '--border', '--text', '--muted', '--hover', '--accent', '--accent-weak', '--on-accent', '--up', '--down', '--shadow'];
  function applyCustomVars() {
    const st = document.documentElement.style;
    if (state.theme !== 'custom') { CUSTOM_VARS.forEach((v) => st.removeProperty(v)); st.removeProperty('color-scheme'); return; }
    const c = customColors(), { mix, rgba, isDark } = ChartEngine.color, dark = isDark(c.bg);
    const vars = {
      '--bg': c.bg, '--panel': mix(c.bg, c.text, 0.03), '--panel2': mix(c.bg, c.text, 0.07), '--border': mix(c.bg, c.text, 0.16),
      '--text': c.text, '--muted': mix(c.text, c.bg, 0.4), '--hover': mix(c.bg, c.text, 0.1),
      '--accent': c.accent, '--accent-weak': rgba(c.accent, 0.16), '--on-accent': isDark(c.accent) ? '#ffffff' : '#111111',
      '--up': c.up, '--down': c.down, '--shadow': `0 16px 48px rgba(0, 0, 0, ${dark ? 0.55 : 0.18})`,
    };
    Object.entries(vars).forEach(([k, v]) => st.setProperty(k, v));
    st.setProperty('color-scheme', dark ? 'dark' : 'light');
  }

  // Custom theme editor: five colors, applied and saved as you pick them (no Save button). "Start from" copies
  // another theme's colors as a starting point.
  function openCustomTheme() {
    closeCtx();
    if (themePopClose) themePopClose();
    if (state.theme !== 'custom') { state.theme = 'custom'; applyTheme(); saveState(); }
    const body = el('div', 'form settings');
    const FIELDS = [['bg', 'Background'], ['text', 'Text'], ['accent', 'Accent (lines, buttons)'], ['up', 'Up candles'], ['down', 'Down candles']];
    const render = () => {
      const c = customColors();
      body.innerHTML =
        `<p class="note">Pick your colors; the chart and the whole screen change as you go, and it's saved automatically.</p>` +
        FIELDS.map(([k, label]) => `<label class="f-row"><span>${label}</span><input type="color" data-cc="${k}" value="${c[k]}"></label>`).join('') +
        `<label class="f-row"><span>Start from</span><select data-from><option value="">Pick a theme…</option>${THEME_LIST.filter((t) => t.id !== 'custom').map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label>` +
        `<div class="f-foot"><button class="btn" data-reset>Reset</button><span class="spacer"></span><button class="btn primary" data-done>Done</button></div>`;
    };
    const save = (c) => {
      // A fresh palette replaces any wick colors set in Chart settings, so the wicks follow the new candles.
      state.colors = { ...state.colors, custom: c };
      applyTheme(); saveState();
    };
    body.addEventListener('input', (e) => {
      const k = e.target.dataset.cc;
      if (!k) return;
      const c = { ...(state.colors.custom || {}), [k]: e.target.value };
      if (k === 'up') delete c.upWick;
      if (k === 'down') delete c.downWick;
      save(c);
    });
    body.addEventListener('change', (e) => {
      if (!e.target.matches('[data-from]') || !e.target.value) return;
      const T = { ...ChartEngine.THEMES[e.target.value], ...(state.colors[e.target.value] || {}) };
      save({ bg: T.bg, text: T.strong, accent: T.line, up: T.up, down: T.down });
      render();
    });
    body.addEventListener('click', (e) => {
      if (e.target.closest('[data-reset]')) { save({ ...ChartEngine.CUSTOM_DEFAULT }); render(); }
      else if (e.target.closest('[data-done]')) closeModal();
    });
    render();
    openModal('Custom theme', body);
    body.closest('.modal-back').classList.add('soft');
  }

  // Small preview: background, a grid line, and a run of candles in the theme's (customized) colors.
  function themePreview(id) {
    const T = { ...baseTheme(id) }, o = state.colors[id] || {};
    const up = o.up || T.up, dn = o.down || T.down, bg = o.bg || T.bg;
    const uw = o.upWick || (o.up ? o.up : T.upWick || T.up), dw = o.downWick || (o.down ? o.down : T.downWick || T.down);
    const seq = [[30, 18, 26, 22, 1], [26, 14, 20, 16, 1], [20, 12, 22, 14, 0], [24, 10, 14, 12, 1], [16, 6, 12, 8, 1], [12, 8, 22, 10, 0], [22, 16, 30, 18, 0], [30, 22, 34, 26, 0]];
    const candles = seq.map(([o1, c1, h1, l1, isUp], k) => {
      // values are distance from top; isUp: 1 = up candle (close above open)
      const x = 14 + k * 13, top = Math.min(o1, c1) + 6, bot = Math.max(o1, c1) + 6, col = isUp ? up : dn, wick = isUp ? uw : dw;
      const hollow = isUp && T.hollowUp && !o.up;
      return `<line x1="${x}" y1="${Math.min(h1, l1)}" x2="${x}" y2="${Math.max(h1, l1) + 18}" stroke="${wick}" stroke-width="1"/>` +
        `<rect x="${x - 4}" y="${top}" width="8" height="${Math.max(2, bot - top)}" fill="${hollow ? bg : col}" stroke="${col}" stroke-width="${hollow ? 1 : 0}"/>`;
    }).join('');
    const grid = T.grid === 'rgba(0,0,0,0)' ? '' : `<line x1="0" y1="28" x2="130" y2="28" stroke="${T.grid}"/>`;
    const sky = T.sky && !o.bg ? `<defs><linearGradient id="sky-${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${T.sky[0]}"/><stop offset="1" stop-color="${T.sky[1]}"/></linearGradient></defs>` : '';
    return `<svg viewBox="0 0 130 56" preserveAspectRatio="none">${sky}<rect width="130" height="56" fill="${sky ? `url(#sky-${id})` : bg}"/>${grid}${candles}</svg>`;
  }

  let themePopClose = null;
  function openThemePicker() {
    if (themePopClose) { themePopClose(); return; }
    closeCtx();
    const pop = el('div', 'theme-pop');
    const render = () => {
      pop.innerHTML = `<h4>Chart theme</h4><div class="theme-grid">${THEME_LIST.map((t) =>
        `<button class="theme-card${t.id === state.theme ? ' on' : ''}" data-theme-id="${t.id}">${themePreview(t.id)}<span class="tn">${esc(t.name)}</span><span class="td">${esc(t.desc)}</span></button>`).join('')}</div>` +
        `<div class="theme-foot"><span class="note">Customize any theme's colors; changes are kept per theme.</span>` +
        (state.theme === 'custom' ? `<button class="btn" data-edit-custom>Edit Custom…</button>` : '') + `<button class="btn" data-custom>Customize…</button></div>`;
    };
    render();
    document.body.appendChild(pop);
    const r = $('#themeBtn').getBoundingClientRect();
    pop.style.top = r.bottom + 6 + 'px';
    pop.style.left = Math.max(8, Math.min(r.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.addEventListener('click', (e) => {
      const card = e.target.closest('[data-theme-id]');
      if (card) {
        const first = card.dataset.themeId === 'custom' && !state.colors.custom; // first time: open the editor
        state.theme = card.dataset.themeId; applyTheme(); saveState(); render();
        if (first) openCustomTheme();
        return;
      }
      if (e.target.closest('[data-edit-custom]')) { openCustomTheme(); return; }
      if (e.target.closest('[data-custom]')) { themePopClose(); openChartSettings(); }
    });
    const outside = (e) => { if (!pop.contains(e.target) && !e.target.closest('#themeBtn')) themePopClose(); };
    const onKey = (e) => { if (e.key === 'Escape') themePopClose(); };
    setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
    document.addEventListener('keydown', onKey, true);
    themePopClose = () => { pop.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', onKey, true); themePopClose = null; };
  }
  $('#themeBtn').onclick = openThemePicker;
  $('#settingsBtn').onclick = () => openChartSettings();

  // Point & Figure: the P&F button switches the chart; reversal and price method sit next to it while it's on.
  function applyPF() {
    engine.setPF({ reversal: Number(state.pf.reversal) || 3, method: state.pf.method === 'close' ? 'close' : 'hl', scale: state.pf.scale || 'trad' });
    $('#pfScale').value = state.pf.scale || 'trad';
    engine.setMode(state.pf.on ? 'pf' : 'chart');
    $('#app').classList.toggle('pf-mode', state.pf.on);
    $('#pfBtn').classList.toggle('active', state.pf.on);
    $('#pfBtn').setAttribute('aria-pressed', String(state.pf.on));
    $('#pfRev').value = String(state.pf.reversal);
    $('#pfMethod').value = state.pf.method;
  }
  $('#pfBtn').onclick = () => { state.pf.on = !state.pf.on; applyPF(); saveState(); };
  $('#pfRev').onchange = (e) => { state.pf.reversal = Number(e.target.value); applyPF(); saveState(); };
  $('#pfMethod').onchange = (e) => { state.pf.method = e.target.value; applyPF(); saveState(); };
  $('#pfScale').onchange = (e) => { state.pf.scale = e.target.value; applyPF(); saveState(); };

  /* S&P 500 heatmap (js/heatmap.js): covers the chart area while it's on; the Heatmap button (or picking any
   * symbol) goes back to the chart. Clicking a company opens its chart. */
  let heatmap = null;
  let scanner = null; // the put-selling scanner (set up the first time it's opened; see setScanner)
  function setHeatmap(on) {
    if (on && scanner && scanner.open) setScanner(false);
    if (on && !heatmap) {
      heatmap = new CandlewickHeatmap($('.chart-wrap'), {
        index: state.heatIndex,
        onIndex: (id) => { state.heatIndex = id; saveState(); }, // S&P 500 or Nasdaq-100, remembered
        period: state.heatPeriod,
        onPeriod: (id) => { state.heatPeriod = id; saveState(); }, // 1D / 1W / 1M / 3M / 6M / 1Y, remembered
        onPick: (sym) => {
          const row = [...(window.CW_SP500 || []), ...(window.CW_NDX100 || []), ...(window.CW_DJI30 || []), ...(window.CW_R2000 || [])].find((r) => r[0] === sym);
          if (row) learn({ symbol: sym, name: row[1], source: 'yahoo', type: 'stock' });
          setHeatmap(false);
          setSymbol(sym);
        },
      });
    }
    if (on && state.sidebar && innerWidth <= 1000) { state.sidebar = false; applySidebar(); } // the watchlist would cover it
    if (heatmap) { if (on) heatmap.show(); else heatmap.hide(); }
    $('#heatBtn').classList.toggle('active', on);
    $('#heatBtn').setAttribute('aria-pressed', on);
    $('#app').classList.toggle('heat-mode', on);
  }
  $('#heatBtn').onclick = () => setHeatmap(!(heatmap && heatmap.open));

  /* Put-selling scanner (js/scanner.js): covers the chart area like the heatmap; the Scanner button (or picking any
   * symbol) goes back to the chart. Clicking a row opens that stock's chart. Settings are remembered (state.scan). */

  function setScanner(on) {
    if (on && heatmap && heatmap.open) setHeatmap(false);
    if (on && !scanner) {
      scanner = new CandlewickScanner($('.chart-wrap'), {
        settings: state.scan,
        onSettings: (s) => { state.scan = s; saveState(); },
        watchlist: () => [...new Set([].concat(...wls.lists.map((l) => l.symbols || [])))], // every watchlist's symbols
        onPick: (sym) => { setScanner(false); setSymbol(sym); },
      });
    }
    if (on && state.sidebar && innerWidth <= 1000) { state.sidebar = false; applySidebar(); } // the watchlist would cover it
    if (scanner) { if (on) scanner.show(); else scanner.hide(); }
    $('#scanBtn').classList.toggle('active', on);
    $('#scanBtn').setAttribute('aria-pressed', on);
    $('#app').classList.toggle('scan-mode', on);
  }
  // On the PC (and the shared copy) the Scanner button opens the scanner in its own tab/window (index.html?scanner=1,
  // see scannerPage) so the chart stays usable; clicking the button again brings that window forward. A row click
  // there switches this window's chart. The website and the Android app keep it over the chart.
  const scanOwnPage = !IN_CELL && !window.CANDLEWICK_WP && !isApp();
  if (scanOwnPage) {
    $('#scanBtn').title = 'Put-selling scanner in its own window: one put per stock with IV, earnings, spread, yield and more';
    window.name = window.name || 'candlewick-main'; // the scanner page reopens this window by name if needed
    window.addEventListener('message', (e) => {
      if (e.origin !== location.origin || !e.data || e.data.cw !== 'pick' || typeof e.data.symbol !== 'string') return;
      setSymbol(e.data.symbol);
      try { window.focus(); } catch (_) {}
    });
  }
  $('#scanBtn').onclick = () => {
    if (!scanOwnPage) { setScanner(!(scanner && scanner.open)); return; }
    // An empty address finds the scanner window if it's already open without reloading it (a reload would rescan).
    const w = window.open('', 'candlewick-scanner');
    if (!w) { setScanner(!(scanner && scanner.open)); return; } // pop-up blocked: show it here instead
    let fresh = true;
    try { fresh = !/[?&]scanner=1/.test(w.location.search); } catch (_) {}
    if (fresh) w.location.href = location.pathname + '?scanner=1';
    try { w.focus(); } catch (_) {}
  };
  $('#sidebarBtn').onclick =() => { state.sidebar = !state.sidebar; applySidebar(); saveState(); };
  // Phones: the drawing toolbar is folded away; the pencil button in the top bar shows or hides it.
  // Android app: the toolbar is a slim bar along the bottom that shows by default; the pencil's choice is remembered.
  function showTools(open) {
    $('#app').classList.toggle('tools-open', open);
    $('#toolsBtn').classList.toggle('active', open);
    $('#toolsBtn').setAttribute('aria-pressed', open);
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
  $('#toolsBtn').onclick = () => {
    const open = !$('#app').classList.contains('tools-open');
    showTools(open);
    if (isApp()) { state.toolsOpen = open; saveState(); }
  };
  if (isApp() && state.toolsOpen) showTools(true);

  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  function applyTheme() {
    document.documentElement.dataset.theme = state.theme;
    applyCustomVars();
    engine.setTheme(state.theme);
    const grid = state.opts.grid == null ? ChartEngine.THEMES[state.theme].grid !== 'rgba(0,0,0,0)' : state.opts.grid;
    // Charts in the Grids view leave out the big faded ticker behind the candles (the chart's own top bar names it).
    engine.setAppearance(state.colors[state.theme] || {}, { ...state.opts, grid, ...(IN_CELL ? { watermark: false } : {}) });
    engine.setType(state.type);
    typeSel.value = state.type;
    engine.setMagnet(state.magnet);
    const mg = document.querySelector('#toolbar [data-tool=magnet]');
    if (mg) mg.classList.toggle('active', state.magnet);
    $('#themeBtn').title = `Theme: ${themeName(state.theme)} (click for all themes)`;
    renderPaneBar(); // the Volume button mirrors the "Volume bars" chart setting
  }
  function applySidebar() {
    $('#app').classList.toggle('no-sidebar', !state.sidebar);
    $('#sidebarBtn').classList.toggle('active', state.sidebar);
  }

  /* ---------- drawing toolbar ---------- */
  const svg = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
  const TOOLS = [
    { id: 'cursor', title: 'Crosshair / select (Esc)', icon: svg('<path d="M12 3v7M12 14v7M3 12h7M14 12h7"/>') },
    { sep: true },
    // Lines
    { id: 'trend', title: 'Trend line (Alt+T)', icon: svg('<path d="M5 19 19 5"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/>') },
    { id: 'ray', title: 'Ray (Alt+Y)', icon: svg('<path d="M5 18 22 6"/><circle cx="5" cy="18" r="2"/><circle cx="12" cy="13" r="2"/>') },
    { id: 'hline', title: 'Horizontal line (Alt+H)', icon: svg('<path d="M3 12h18"/><circle cx="12" cy="12" r="2"/>') },
    { id: 'hray', title: 'Horizontal ray (Alt+J)', icon: svg('<path d="M8 12h13"/><circle cx="6" cy="12" r="2"/>') },
    { id: 'vline', title: 'Vertical line (Alt+V)', icon: svg('<path d="M12 3v18"/><circle cx="12" cy="12" r="2"/>') },
    { id: 'arrow', title: 'Arrow (Alt+W)', icon: svg('<path d="M5 19 18 6"/><path d="M10 5h9v9"/>') },
    { id: 'channel', title: 'Parallel channel (Alt+P): 3 clicks', icon: svg('<path d="M3 14 15 4M9 20 21 10"/><circle cx="3" cy="14" r="1.6"/><circle cx="21" cy="10" r="1.6"/>') },
    { sep: true },
    // Brushes, arrows and shapes
    { id: 'brush', title: 'Brush (Alt+B): drag to draw freehand', icon: svg('<path d="M3 21c3 0 4-2 4-4a3 3 0 0 1 3-3c1.2 0 2 .6 2.5 1.5"/><path d="m12 15 8.5-11"/>') },
    { id: 'highlighter', title: 'Highlighter: drag to mark an area', icon: svg('<path d="m7 15 7-11 5 3-7 11z"/><path d="m7 15-2.5 5h5l2.5-2"/>') },
    { id: 'arrowmarker', title: 'Arrow marker: 2 clicks', icon: svg('<path d="M5 19l8-8-3-3h9v9l-3-3-8 8z"/>') },
    { id: 'markup', title: 'Arrow mark up: click to place', icon: svg('<path d="M12 4l7 8h-4v8H9v-8H5z"/>') },
    { id: 'markdown', title: 'Arrow mark down: click to place', icon: svg('<path d="M12 20l7-8h-4V4H9v8H5z"/>') },
    { id: 'rect', title: 'Rectangle (Alt+R): hold Shift for a square', icon: svg('<rect x="4" y="6" width="16" height="12" rx="1"/>') },
    { id: 'rrect', title: 'Rotated rectangle: 2 clicks for a side, 1 for the width', icon: svg('<path d="M7 3l14 7-5 10L2 13z"/>') },
    { id: 'path', title: 'Path: click points, double-click to finish (ends in an arrow)', icon: svg('<path d="M3 18l5-6 4 3 6-8"/><path d="M14 7h4v4"/>') },
    { id: 'circle', title: 'Circle (Alt+C): center, then radius', icon: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="1"/>') },
    { id: 'ellipse', title: 'Ellipse (Alt+E): hold Shift for a circle', icon: svg('<ellipse cx="12" cy="12" rx="9" ry="6"/>') },
    { id: 'polyline', title: 'Polyline: click points, double-click to finish', icon: svg('<path d="M3 18l5-9 5 6 4-10 4 5"/>') },
    { id: 'triangle', title: 'Triangle (Alt+G): 3 clicks', icon: svg('<path d="M12 4 21 19H3z"/>') },
    { id: 'arc', title: 'Arc: start, end, then the bulge', icon: svg('<path d="M4 18a8 8 0 0 1 16 0"/><path d="M4 18h16" stroke-dasharray="2 2"/>') },
    { id: 'curve', title: 'Curve: start, end, then the bend', icon: svg('<path d="M4 18C8 5 16 5 20 18"/>') },
    { id: 'dcurve', title: 'Double curve: start, end, then two bends', icon: svg('<path d="M3 16c3-9 6-9 9 0s6 9 9 0"/>') },
    { id: 'text', title: 'Text (Alt+N): click to place, double-click to edit', icon: svg('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>') },
    { sep: true },
    // Analysis
    { id: 'pct', title: 'Percent change (Alt+5): click two points to see the % up or down', icon: svg('<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.6"/><circle cx="17" cy="17" r="2.6"/>') },
    { id: 'fib', title: 'Fib retracement (Alt+F)', icon: svg('<path d="M3 5h18M3 9.5h18M3 14.5h18M3 19h18"/>') },
    { id: 'measure', title: 'Measure % (Alt+M). Tip: Shift+drag anywhere for a quick measure', icon: svg('<path d="M4 4v16h16"/><path d="M8 16l4-5 3 3 5-6"/>') },
    { id: 'alert', title: 'Price alert (Alt+A)', icon: svg('<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 8 2.5 8h-17S6 15 6 9"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/>') },
    { sep: true },
    { id: 'magnet', toggle: true, title: 'Magnet: drawing points lock onto candle wicks', icon: svg('<path d="M6 4v7a6 6 0 0 0 12 0V4h-4v7a2 2 0 0 1-4 0V4z"/><path d="M6 8h4M14 8h4"/>') },
    { id: 'clear', action: true, title: 'Remove all drawings', icon: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>') },
  ];
  /* Toolbar groups: each group's button uses its current tool; the arrow on the right edge
   * opens every tool in the group. The pick becomes the group's button (remembered). */
  const TOOL_GROUPS = [
    { id: 'cursor', tools: ['cursor'] },
    { sep: true },
    { id: 'lines', name: 'Lines', tools: ['trend', 'ray', 'hline', 'hray', 'vline', 'channel'] },
    {
      id: 'draw', name: 'Brushes, arrows & shapes', sections: [
        { name: 'Brushes', tools: ['brush', 'highlighter'] },
        { name: 'Arrows', tools: ['arrowmarker', 'arrow', 'markup', 'markdown'] },
        { name: 'Shapes', tools: ['rect', 'rrect', 'path', 'circle', 'ellipse', 'polyline', 'triangle', 'arc', 'curve', 'dcurve'] },
      ],
    },
    { id: 'text', tools: ['text'] },
    { id: 'measure', name: 'Measure', tools: ['pct', 'measure', 'fib'] },
    { id: 'alert', tools: ['alert'] },
    { sep: true },
  ];
  TOOL_GROUPS.forEach((g) => { if (g.sections) g.tools = g.sections.flatMap((s) => s.tools); });
  const toolDef = (id) => TOOLS.find((t) => t.id === id) || {};
  const groupOf = (id) => TOOL_GROUPS.find((g) => g.tools && g.tools.includes(id));
  state.toolPick = state.toolPick || {};
  const groupTool = (g) => (g.tools.includes(state.toolPick[g.id]) ? state.toolPick[g.id] : g.tools[0]);
  const CHEVRON = '<svg viewBox="0 0 8 12"><path d="M2 2l4 4-4 4"/></svg>';

  const tb = $('#toolbar');
  for (const g of TOOL_GROUPS) {
    if (g.sep) { tb.appendChild(el('div', 'tool-sep')); continue; }
    const wrap = el('div', 'tool-group');
    wrap.dataset.group = g.id;
    const b = el('button', 'tool');
    b.onclick = () => { const t = b.dataset.tool; setTool(state.tool === t && t !== 'cursor' ? 'cursor' : t); };
    wrap.appendChild(b);
    if (g.tools.length > 1) {
      const more = el('button', 'tool-more', CHEVRON);
      more.title = `All ${g.name.toLowerCase()} tools`;
      more.onclick = (e) => { e.stopPropagation(); openToolFlyout(g, wrap); };
      wrap.appendChild(more);
    }
    tb.appendChild(wrap);
    showGroupTool(g);
  }
  for (const t of TOOLS.filter((x) => x.id === 'magnet' || x.id === 'clear')) {
    const b = el('button', 'tool', t.icon);
    b.title = t.title;
    b.dataset.tool = t.id;
    b.onclick = () => {
      if (t.id === 'magnet') { state.magnet = !state.magnet; engine.setMagnet(state.magnet); b.classList.toggle('active', state.magnet); saveState(); }
      else confirmClear();
    };
    tb.appendChild(b);
  }

  // Put a group's current tool on its button.
  function showGroupTool(g) {
    const id = groupTool(g), t = toolDef(id), b = tb.querySelector(`.tool-group[data-group="${g.id}"] > .tool`);
    if (!b) return;
    b.innerHTML = t.icon || '';
    b.title = t.title || id;
    b.dataset.tool = id;
  }

  function openToolFlyout(g, wrap) {
    const r = wrap.getBoundingClientRect(), more = wrap.querySelector('.tool-more');
    more.classList.add('open');
    const row = (id) => ({
      label: DRAW_NAMES[id] || id, icon: toolDef(id).icon, hint: altHint(id), on: state.tool === id || groupTool(g) === id,
      action: () => setTool(id),
    });
    const items = g.sections
      ? g.sections.flatMap((s, i) => [...(i ? [{ sep: true }] : []), { header: s.name }, ...s.tools.map(row)])
      : [{ header: g.name }, ...g.tools.map(row)];
    // Android held upright: the toolbar is a row along the bottom, so the list opens upward from it.
    const bottomBar = isApp() && matchMedia('(orientation: portrait)').matches;
    showMenu(bottomBar ? r.left : r.right + 6, r.top, items);
    const fly = document.querySelector('body > .ctx-menu:last-of-type');
    if (fly) {
      fly.style.overflowY = 'auto'; // long lists scroll on short windows
      if (bottomBar) {
        const room = r.top - 8;
        fly.style.maxHeight = room + 'px';
        fly.style.top = Math.max(4, r.top - 6 - Math.min(fly.offsetHeight, room)) + 'px';
        fly.style.left = Math.max(4, Math.min(r.left, innerWidth - fly.offsetWidth - 4)) + 'px';
      } else fly.style.maxHeight = (innerHeight - 8) + 'px';
    }
    // un-highlight the arrow when the flyout closes
    const watch = setInterval(() => { if (!ctxClose) { more.classList.remove('open'); clearInterval(watch); } }, 150);
  }

  function setTool(id, push = true) {
    state.tool = id;
    if (push) engine.setTool(id);
    const g = groupOf(id);
    if (g && g.tools.length > 1 && state.toolPick[g.id] !== id) { state.toolPick[g.id] = id; showGroupTool(g); saveState(); }
    tb.querySelectorAll('.tool').forEach((b) => {
      if (b.dataset.tool !== 'magnet') b.classList.toggle('active', b.dataset.tool === id);
    });
  }
  tb.querySelector('[data-tool=magnet]').classList.toggle('active', state.magnet);

  function confirmClear() {
    const n = engine.visibleDrawings().length; // only the chart in view: candles or Point & Figure
    if (!n) { toast('No drawings on this chart.'); return; }
    const body = el('div', '', `<p class="confirm-text">Remove all ${n} drawing(s) and alerts from the ${esc(disp(state.symbol))} ${state.pf.on ? 'Point &amp; Figure chart' : 'chart'}?</p>
      <div class="form"><div class="f-foot"><button class="btn" data-x>Cancel</button><button class="btn danger" data-ok>Remove all</button></div></div>`);
    openModal('Remove drawings', body);
    $('[data-x]', body).onclick = closeModal;
    $('[data-ok]', body).onclick = () => { engine.clearDrawings(); closeModal(); };
  }

  /* ---------- watchlist ---------- */
  const tickers = {};
  let tickerUnsubs = [];

  function subscribeTickers() {
    tickerUnsubs.forEach((u) => u());
    tickerUnsubs = [];
    if (IN_CELL) { followActiveSymbol(); return; } // a chart in the Grids view only follows its own symbol
    const infos = state.watchlist.map(symbolInfo);
    tickerUnsubs = [
      DataFeed.binance.subscribeTickers(infos.filter((i) => i.source === 'binance'), onTick),
      DataFeed.sim.subscribeTickers(infos.filter((i) => i.source === 'sim'), onTick),
      // Stocks, ETFs and indexes come from Schwab while it's connected (DataFeed.for picks), otherwise Yahoo.
      DataFeed.yahoo.subscribeTickers(infos.filter((i) => i.source === 'yahoo' && DataFeed.for(i) === DataFeed.yahoo), onTick),
      DataFeed.schwabStocks.subscribeTickers(infos.filter((i) => i.source === 'yahoo' && DataFeed.for(i) === DataFeed.schwabStocks), onTick),
      DataFeed.hyperliquid.subscribeTickers(infos.filter((i) => i.source === 'hyperliquid'), onTick),
      DataFeed.treasury.subscribeTickers(infos.filter((i) => i.source === 'treasury'), onTick),
      DataFeed.thrust.subscribeTickers(infos.filter((i) => i.source === 'thrust'), onTick),
    ];
    const inv = infos.filter((i) => i.under); // "-AAPL": its underlying's quotes, inverted
    if (inv.length) tickerUnsubs.push(DataFeed.for(inv[0]).subscribeTickers(inv, onTick));
  }

  function onTick(t) {
    const prev = tickers[t.symbol];
    tickers[t.symbol] = t;
    paintTicker(t.symbol, prev);
    if (t.symbol === state.symbol) { renderDetails(); updateTitle(); }
  }

  // Browser tab title: "SPCX 131.57 ▲ +3.24%". Price is the chart's latest price (it updates
  // fastest); the change is versus the reference from the quote feed (previous close / 24h ago).
  function updateTitle() {
    const sym = state.symbol, t = tickers[sym], c = chartSymbol === sym ? engine.candles : [];
    const price = c.length ? c[c.length - 1].c : t ? t.last : null;
    if (price == null) { document.title = `${disp(sym)} · Candlewick`; return; }
    let text = `${disp(sym)} ${fmtP(price)}`;
    if (t && t.open) {
      const pct = ((price - t.open) / Math.abs(t.open)) * 100;
      text += ` ${pct >= 0 ? '▲' : '▼'} ${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(2)}%`;
    }
    document.title = `${text} · Candlewick`;
  }

  // The quote feed only covers watchlist symbols, so also follow the charted symbol when it isn't in the watchlist.
  let activeTickerUnsub = null;
  function followActiveSymbol() {
    if (activeTickerUnsub) { activeTickerUnsub(); activeTickerUnsub = null; }
    if (!IN_CELL && state.watchlist.includes(state.symbol)) return;
    const info = symbolInfo(state.symbol);
    activeTickerUnsub = DataFeed.for(info).subscribeTickers([info], onTick);
  }

  /* Company logos for stocks and ETFs (Financial Modeling Prep's free logo images, looked up by ticker; no key).
     If there's no logo for a ticker, a letter badge is shown instead. */
  const hasLogo = (i) => i.source === 'yahoo' && ['stock', 'etf', 'fund'].includes(i.type || 'stock') && /^[A-Z0-9.\-]+$/.test(i.symbol) && !/=/.test(i.symbol);
  const logoLetter = (sym) => `<span class="logo logo-txt">${esc(sym.replace(/[^A-Z0-9]/g, '').charAt(0) || '?')}</span>`;
  function logoHtml(info) {
    info = baseInfo(info);
    if (!hasLogo(info)) return '';
    return `<span class="logo" data-letter="${esc(info.symbol.charAt(0))}"><img src="https://financialmodelingprep.com/image-stock/${encodeURIComponent(info.symbol)}.png" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`;
  }
  // A logo that fails to load becomes the letter badge (error events don't bubble, so listen in the capture phase).
  document.addEventListener('error', (e) => {
    const box = e.target.tagName === 'IMG' && e.target.parentElement && e.target.parentElement.classList.contains('logo') ? e.target.parentElement : null;
    if (box) box.outerHTML = logoLetter(box.dataset.letter || '?');
  }, true);

  function renderWatchlist() {
    const wl = $('#watchlist');
    wl.innerHTML = '';
    $('#wlName').textContent = activeList().name;
    for (const sym of state.watchlist) {
      const info = symbolInfo(sym);
      const row = el('div', 'wl-row' + (sym === state.symbol ? ' active' : ''),
        `<span class="wl-sym">${logoHtml(info) || `<span class="wl-dot ${baseInfo(info).source}"></span>`}<span class="nm" title="${esc(info.name)}">${esc(disp(sym))}</span></span>` +
        `<span class="wl-last-cell"><span class="wl-last">—</span></span><span class="wl-chg">—</span><button class="wl-x" title="Remove from watchlist">×</button>`);
      row.dataset.sym = sym;
      wl.appendChild(row);
      paintTicker(sym);
    }
    if (!state.watchlist.length) wl.innerHTML = '<div class="ss-empty">Your watchlist is empty. Press + to add symbols.</div>';
  }
  function renderWatchlistActive() {
    document.querySelectorAll('.wl-row').forEach((r) => r.classList.toggle('active', r.dataset.sym === state.symbol));
  }
  function paintTicker(sym, prev) {
    const row = document.querySelector(`.wl-row[data-sym="${CSS.escape(sym)}"]`), t = tickers[sym];
    if (!row || !t) return;
    const last = row.querySelector('.wl-last'), chgEl = row.querySelector('.wl-chg');
    const chg = t.open ? ((t.last - t.open) / Math.abs(t.open)) * 100 : 0;
    last.textContent = fmtP(t.last);
    chgEl.textContent = (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%';
    chgEl.className = 'wl-chg ' + (chg >= 0 ? 'up' : 'down');
    if (prev && prev.last !== t.last) {
      last.classList.remove('flash-up', 'flash-down');
      void last.offsetWidth; // restart the animation
      last.classList.add(t.last > prev.last ? 'flash-up' : 'flash-down');
    }
  }
  // Keyboard stepping: after clicking a watchlist row, ↓/↑ move to the next/previous ticker and change the chart.
  // Clicking anywhere outside the watchlist hands the arrow keys back to the chart (zoom).
  let wlKeys = false;
  const setWlKeys = (on) => { wlKeys = on; $('#watchlist').classList.toggle('kbd', on); };
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#watchlist')) setWlKeys(false); }, true);
  function stepWatchlist(dir) {
    const list = state.watchlist;
    if (!list.length) return;
    const at = list.indexOf(state.symbol);
    const next = at < 0 ? (dir > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, at + dir));
    if (list[next] === state.symbol) return;
    setSymbol(list[next]);
    const row = document.querySelector(`.wl-row[data-sym="${CSS.escape(list[next])}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  $('#watchlist').addEventListener('click', (e) => {
    const row = e.target.closest('.wl-row');
    if (!row) return;
    if (e.target.closest('.wl-x')) { toggleWatch(row.dataset.sym); return; }
    setWlKeys(true);
    setSymbol(row.dataset.sym);
    if (innerWidth <= 1000) { state.sidebar = false; applySidebar(); }
  });
  /* ---------- multiple watchlists ---------- */
  function switchWatchlist(id) {
    saveWatchlist();
    wls.active = id;
    state.watchlist = activeList().symbols;
    saveWatchlist();
    renderWatchlist();
    subscribeTickers();
    followActiveSymbol();
  }
  function askName(title, value, okLabel, onOk) {
    const body = el('div', '', `<div class="form"><label class="f-row"><span>Name</span><input type="text" class="txt-input" maxlength="40" spellcheck="false"></label>` +
      `<div class="f-foot"><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div></div>`);
    openModal(title, body);
    const inp = $('input', body);
    inp.value = value;
    const ok = () => { const v = inp.value.trim(); if (!v) { inp.focus(); return; } closeModal(); onOk(v.slice(0, 40)); };
    $('[data-x]', body).onclick = closeModal;
    $('[data-ok]', body).onclick = ok;
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    inp.focus();
    inp.select();
  }
  const newListId = () => 'wl' + Date.now().toString(36);
  function openWatchlistMenu() {
    const btn = $('#wlMenuBtn'), r = btn.getBoundingClientRect(), cur = activeList();
    const lists = wls.lists.map((l) => ({
      label: `${l.name}`, hint: String(l.symbols.length), on: l.id === wls.active,
      icon: l.id === wls.active ? '✓' : '', action: () => { if (l.id !== wls.active) switchWatchlist(l.id); },
    }));
    showMenu(r.left, r.bottom + 4, [
      { header: 'Watchlists' }, ...lists, { sep: true },
      { label: 'New watchlist…', icon: '+', action: () => askName('New watchlist', '', 'Create', (name) => {
        saveWatchlist();
        wls.lists.push({ id: newListId(), name, symbols: [] });
        switchWatchlist(wls.lists[wls.lists.length - 1].id);
        toast(`Created "${name}". Add symbols with + or from search.`);
      }) },
      { label: 'Make a copy…', icon: '⧉', action: () => askName('Copy watchlist', `${cur.name} copy`, 'Create', (name) => {
        saveWatchlist();
        wls.lists.push({ id: newListId(), name, symbols: [...cur.symbols] });
        switchWatchlist(wls.lists[wls.lists.length - 1].id);
      }) },
      { label: 'Sort A → Z', icon: '↓', disabled: cur.symbols.length < 2, action: () => sortWatchlist(1) },
      { label: 'Sort Z → A', icon: '↑', disabled: cur.symbols.length < 2, action: () => sortWatchlist(-1) },
      { label: 'Rename…', icon: '✎', action: () => askName('Rename watchlist', cur.name, 'Rename', (name) => { cur.name = name; saveWatchlist(); renderWatchlist(); }) },
      { label: 'Delete this watchlist', icon: '×', danger: true, disabled: wls.lists.length < 2, action: () => {
        const body = el('div', '', `<p class="confirm-text">Delete the watchlist "${esc(cur.name)}" (${cur.symbols.length} symbols)? Your charts and drawings aren't affected.</p>` +
          `<div class="form"><div class="f-foot"><button class="btn" data-x>Cancel</button><button class="btn danger" data-ok>Delete</button></div></div>`);
        openModal('Delete watchlist', body);
        $('[data-x]', body).onclick = closeModal;
        $('[data-ok]', body).onclick = () => {
          closeModal();
          wls.lists = wls.lists.filter((l) => l.id !== cur.id);
          wls.active = wls.lists[0].id;
          state.watchlist = activeList().symbols;
          switchWatchlist(wls.active);
          toast(`Deleted "${cur.name}".`);
        };
      } },
    ]);
  }
  $('#wlMenuBtn').onclick = openWatchlistMenu;

  // Sorts the active watchlist by ticker as shown (ES=F, SP500-PERP, US02Y…) and saves that order.
  // Leading ^ / - are ignored so ^GSPC files under G and -AAPL sits next to AAPL. dir: 1 = A→Z, -1 = Z→A.
  function sortWatchlist(dir) {
    const key = (s) => disp(s).replace(/^[\^\/-]+/, '');
    state.watchlist.sort((a, b) => dir * (key(a).localeCompare(key(b), undefined, { numeric: true, sensitivity: 'base' }) || a.localeCompare(b)));
    saveWatchlist();
    renderWatchlist();
    toast(`Sorted "${activeList().name}" ${dir > 0 ? 'A → Z' : 'Z → A'}.`);
  }
  // Clicking the "Symbol" column title sorts too: A→Z, or Z→A when the list is already A→Z.
  const wlSymCol = $('.wl-cols span');
  wlSymCol.classList.add('wl-sort');
  wlSymCol.title = 'Sort A → Z (click again for Z → A)';
  wlSymCol.onclick = () => {
    const before = state.watchlist.join();
    sortWatchlist(1);
    if (state.watchlist.join() === before) sortWatchlist(-1);
  };

  function toggleWatch(sym) {
    if (state.watchlist.includes(sym)) state.watchlist = state.watchlist.filter((s) => s !== sym);
    else state.watchlist.push(sym);
    saveWatchlist();
    renderWatchlist();
    subscribeTickers();
    followActiveSymbol(); // the charted symbol may have just joined or left the watchlist
  }

  // Breadth thrust charts: every signal day, newest first, with how long ago it was; click one to scroll the chart there.
  function thrustList(info) {
    const g = DataFeed.thrust.guides(info), marks = g ? g.marks.slice().reverse() : [];
    if (!marks.length) return '<div class="thrust-list"><div class="lbl">Breadth thrusts</div><div class="thrust-none">None in the history yet.</div></div>';
    const fmt = (t) => new Date(t).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
    const ago = (t) => {
      const d = Math.max(0, Math.round((Date.now() - t) / 864e5));
      return d < 1 ? 'today' : d < 14 ? d + (d === 1 ? ' day ago' : ' days ago') : d < 60 ? Math.round(d / 7) + ' weeks ago'
        : d < 730 ? Math.round(d / 30.4) + ' months ago' : (d / 365.25).toFixed(1) + ' years ago';
    };
    const kind = (m) => (info.thrust === 'zweig' ? 'thrust' : m.kind === 1 ? 'bearish' : 'bullish');
    const recent = Date.now() - marks[0].t < 14 * 864e5;
    return '<div class="thrust-list"><div class="lbl">Breadth thrusts (' + marks.length + ') · click one to see it</div>' +
      (recent ? `<div class="thrust-now ${marks[0].kind === 1 ? 'down' : 'up'}">Fired ${ago(marks[0].t)} (${fmt(marks[0].t)})</div>` : '') +
      marks.map((m) => `<button class="thrust-row" data-thrust-t="${m.t}"><span class="${m.kind === 1 ? 'down' : 'up'}">&#9679;</span>` +
        `<span>${fmt(m.t)}</span><span class="k">${kind(m)} · ${ago(m.t)}</span></button>`).join('') + '</div>';
  }
  $('#details').addEventListener('click', (e) => {
    const b = e.target.closest('[data-thrust-t]');
    if (b && chartSymbol === state.symbol) engine.showTime(+b.dataset.thrustT);
  });

  function renderDetails() {
    const info = symbolInfo(state.symbol), t = tickers[state.symbol], d = $('#details');
    const src = baseInfo(info).source, tg = tagFor(info), stock = src === 'yahoo';
    const tag = `<span class="tag ${tg.cls}">${tg.label}</span>`;
    let html = `<div class="d-top"><span class="d-sym">${esc(disp(info.symbol))}</span>${tag}` +
      (stock && t ? `<span class="mkt ${t.marketOpen ? 'open' : ''}">${t.marketOpen ? 'Market open' : 'Market closed'}</span>` : '') +
      `</div><div class="d-name">${esc(info.name)}${stock && t && t.exchange ? ' · ' + esc(t.exchange) : ''}</div>`;
    if (stock) { renderStockDetails(d, html, info, t); return; }
    if (src === 'hyperliquid') { renderPerpDetails(d, html, info, t); return; }
    let last = t && t.last, open = t && t.open;
    if (!t && engine.candles.length) { last = engine.candles[engine.candles.length - 1].c; }
    if (last != null) {
      const ch = open ? last - open : 0, pct = open ? (ch / Math.abs(open)) * 100 : 0, cls = ch >= 0 ? 'up' : 'down', p = precisionFor(last);
      html += `<div class="d-price"><span class="big">${fmtNum(last, p)}</span>` +
        (open ? `<span class="${cls}">${ch >= 0 ? '+' : ''}${fmtNum(ch, p)} (${ch >= 0 ? '+' : ''}${pct.toFixed(2)}%)</span>` : '') + '</div>';
      if (t && src === 'treasury') {
        const lastBar = engine.candles.length && chartSymbol === info.symbol ? engine.candles[engine.candles.length - 1] : null;
        html += `<div class="d-grid"><div><div class="lbl">Previous close</div>${fmtNum(t.prevClose, 2)}%</div>` +
          `<div><div class="lbl">Change</div>${((last - t.prevClose) * 100).toFixed(0)} bp</div>` +
          (lastBar ? `<div><div class="lbl">As of</div>${new Date(lastBar.t).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })}</div>` : '') +
          `<div><div class="lbl">Source</div>U.S. Treasury daily par yield curve (published after each business day's close)</div></div>`;
      } else if (src === 'thrust') {
        const lastBar = engine.candles.length && chartSymbol === info.symbol ? engine.candles[engine.candles.length - 1] : null;
        const L = Indicators.thrust.levels[info.thrust], prev = t ? t.prevClose : null;
        html += '<div class="d-grid">' + (prev != null ? `<div><div class="lbl">Previous day</div>${fmtNum(prev, p)}</div>` : '') +
          (lastBar ? `<div><div class="lbl">As of</div>${new Date(lastBar.t).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })}</div>` : '') +
          `<div><div class="lbl">${info.thrust === 'zweig' ? 'Thrust / oversold' : 'Bullish / bearish'}</div>${L.hi} / ${L.lo}</div>` +
          `<div style="grid-column:1/-1"><div class="lbl">How it's worked out</div>${info.thrust === 'zweig'
            ? '10-day average of NYSE advances ÷ (advances + declines). A thrust (green marker) is a climb from under 0.40 to over 0.615 within 10 trading days.'
            : '5-day total of NYSE advances ÷ (advances + declines), in %. Above 73.66% is a bullish thrust (green marker), below 19.05% a bearish one (red).'}</div>` +
          '<div style="grid-column:1/-1"><div class="lbl">Source</div>NYSE advances / declines counted from Yahoo closes (' + (isApp() ? 'about two years in the Android app' : 'about ten years; older years count only the current NYSE list') + ')</div></div>';
        html += thrustList(info);
      } else if (t) {
        const pos = t.high > t.low ? Math.min(100, Math.max(0, ((last - t.low) / (t.high - t.low)) * 100)) : 50;
        const sch = src === 'schwab'; // Schwab futures: session figures, and "open" is the previous settlement
        html += `<div class="d-range"><div class="lbl" style="color:var(--muted);font-size:11px">${sch ? "Day's range" : '24h range'}</div><div class="bar"><span class="dot" style="left:${pos}%"></span></div>` +
          `<div class="ends"><span>${fmtNum(t.low, p)}</span><span>${fmtNum(t.high, p)}</span></div></div>` +
          `<div class="d-grid"><div><div class="lbl">${sch ? 'Prev settle' : '24h open'}</div>${fmtNum(t.open, p)}</div><div><div class="lbl">${sch ? 'Volume' : '24h volume'}</div>${fmtVol(t.vol)}</div>` +
          (t.qvol ? `<div><div class="lbl">24h turnover</div>${fmtVol(t.qvol)}</div>` : '') +
          `<div><div class="lbl">Source</div>${src === 'sim' ? 'Local simulation' : sch ? 'Schwab (live)' : 'Binance public data'}</div></div>`;
      }
    }
    d.innerHTML = html;
  }

  function renderPerpDetails(d, html, info, t) {
    const last = t ? t.last : engine.candles.length ? engine.candles[engine.candles.length - 1].c : null;
    if (last != null) {
      const p = precisionFor(last);
      html += `<div class="d-price"><span class="big">${fmtNum(last, p)}</span>`;
      if (t && t.prevClose) {
        const ch = last - t.prevClose, pct = (ch / Math.abs(t.prevClose)) * 100, cls = ch >= 0 ? 'up' : 'down', sg = ch >= 0 ? '+' : '';
        html += `<span class="${cls}">${sg}${fmtNum(ch, p)} (${sg}${pct.toFixed(2)}%) 24h</span>`;
      }
      html += '</div>';
      if (t) {
        const f = Number.isFinite(t.funding) ? t.funding : null;
        html += `<div class="d-grid">` +
          `<div><div class="lbl">Mark price</div>${fmtNum(t.mark, p)}</div>` +
          `<div><div class="lbl">Oracle (index)</div>${fmtNum(t.oracle, p)}</div>` +
          `<div><div class="lbl">Funding / hour</div>${f == null ? '—' : `<span class="${f >= 0 ? 'up' : 'down'}">${(f * 100).toFixed(4)}%</span> <span style="color:var(--muted)">(${(f * 24 * 365 * 100).toFixed(1)}%/yr)</span>`}</div>` +
          `<div><div class="lbl">Open interest</div>$${fmtVol(t.oi * last)}</div>` +
          `<div><div class="lbl">24h volume</div>$${fmtVol(t.qvol)}</div>` +
          `<div><div class="lbl">Source</div>Hyperliquid (real-time)</div></div>`;
      }
      if (info.coin && info.coin.includes(':')) {
        html += `<div class="d-note">A 24/7 perpetual contract on Hyperliquid, not the exchange-listed future. It tracks the underlying via an oracle and can drift from it while the underlying market is closed.</div>`;
      }
    }
    d.innerHTML = html;
  }

  function renderStockDetails(d, html, info, t) {
    const last = t ? t.last : engine.candles.length ? engine.candles[engine.candles.length - 1].c : null;
    if (last != null) {
      const p = precisionFor(last), cur = t && t.currency && t.currency !== 'USD' ? ` <span class="cur">${esc(t.currency)}</span>` : '';
      html += `<div class="d-price"><span class="big">${fmtNum(last, p)}</span>${cur}`;
      if (t && t.prevClose) {
        const ch = last - t.prevClose, pct = (ch / Math.abs(t.prevClose)) * 100, cls = ch >= 0 ? 'up' : 'down', sg = ch >= 0 ? '+' : '';
        html += `<span class="${cls}">${sg}${fmtNum(ch, p)} (${sg}${pct.toFixed(2)}%)</span>`;
      }
      html += '</div>';
      if (t && t.ext) {
        const e = t.ext, sg = e.change >= 0 ? '+' : '';
        html += `<div class="d-ext"><span class="ext-tag">${esc(e.label)}</span><b>${fmtNum(e.price, p)}</b>` +
          `<span class="${e.change >= 0 ? 'up' : 'down'}">${sg}${fmtNum(e.change, p)} (${sg}${e.pct.toFixed(2)}%)</span></div>`;
      }
      if (t && t.high != null && t.low != null) {
        const pos = t.high > t.low ? Math.min(100, Math.max(0, ((last - t.low) / (t.high - t.low)) * 100)) : 50;
        html += `<div class="d-range"><div class="lbl" style="color:var(--muted);font-size:11px">Day's range</div><div class="bar"><span class="dot" style="left:${pos}%"></span></div>` +
          `<div class="ends"><span>${fmtNum(t.low, p)}</span><span>${fmtNum(t.high, p)}</span></div></div>`;
      }
      if (t) {
        html += `<div class="d-grid"><div><div class="lbl">Prev close</div>${t.prevClose ? fmtNum(t.prevClose, p) : '—'}</div>` +
          `<div><div class="lbl">Volume</div>${t.vol ? fmtVol(t.vol) : '—'}</div>` +
          `<div><div class="lbl">Exchange</div>${esc(t.exchange || '—')}</div><div><div class="lbl">Source</div>Yahoo Finance</div></div>`;
      }
      if (isCmeFuture(info)) html += `<div class="d-note">Exchange futures data from Yahoo is delayed about 10 minutes (real-time CME data requires a paid license). For a live price, see the matching <b>-PERP</b> contract.</div>`;
    }
    d.innerHTML = html;
  }

  /* ---------- modal helpers ---------- */
  let modalClose = null;
  function openModal(title, body, onClose) {
    closeModal();
    const back = el('div', 'modal-back'), box = el('div', 'modal');
    box.appendChild(el('div', 'modal-head', `<span>${esc(title)}</span><button class="icon-btn" title="Close">×</button>`));
    box.appendChild(body);
    back.appendChild(box);
    $('#modalRoot').appendChild(back);
    back.addEventListener('mousedown', (e) => { if (e.target === back) closeModal(); });
    box.querySelector('.modal-head button').onclick = closeModal;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeModal(); } };
    document.addEventListener('keydown', onKey, true);
    modalClose = () => { document.removeEventListener('keydown', onKey, true); back.remove(); modalClose = null; if (onClose) onClose(); };
    return box;
  }
  function closeModal() { if (modalClose) modalClose(); }

  function listNav(input, getCount, getHi, setHi, onEnter) {
    input.addEventListener('keydown', (e) => {
      const n = getCount();
      if (e.key === 'ArrowDown') { setHi(Math.min(n - 1, getHi() + 1)); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { setHi(Math.max(0, getHi() - 1)); e.preventDefault(); }
      else if (e.key === 'Enter') { onEnter(); e.preventDefault(); }
    });
  }

  /* ---------- symbol search ---------- */
  const SS_TABS = [['all', 'All'], ['stocks', 'Stocks'], ['futures', 'Futures'], ['crypto', 'Crypto'], ['bonds', 'Bonds'], ['forex', 'Forex'], ['perps', 'Perps']];
  let ssTab = 'all'; // remembered while the page is open
  // Perps tab: every listed Hyperliquid perpetual (main crypto market + the xyz market), fetched once per page load.
  let allPerps = null, perpsLoad = null;
  // Top of the Bonds tab: the Treasury curve as futures (2Y to 30Y), then the cash yields for the same maturities.
  const BOND_PIN = ['ZT=F', 'ZF=F', 'ZN=F', 'ZB=F', 'UB=F', 'UST:2Y', '^FVX', '^TNX', 'UST:20Y', '^TYX'];
  function openSymbolSearch(prefill) {
    const body = el('div', 'ss',
      `<div class="ss-input"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>` +
      `<input type="text" placeholder="Search — e.g. AAPL, Tesla, SPY, BTC, ^GSPC" spellcheck="false" autocomplete="off"></div>` +
      `<div class="ss-tabs" role="tablist">${SS_TABS.map(([id, label]) => `<button class="ss-tab" role="tab" data-tab="${id}">${label}</button>`).join('')}</div>` +
      `<div class="ss-list"></div><div class="ss-foot"><b>PERP</b> = real-time perpetual futures from Hyperliquid (crypto, S&amp;P 500, gold, oil, FX, stocks; trades 24/7). ` +
      `<b>FUTURE</b> = exchange futures (ES=F, CL=F…), delayed ~10 min. Stocks, ETFs and indices come from Yahoo Finance. ` +
      `Crypto streams live from Binance. SIM symbols are generated locally and work offline. ` +
      `Put <b>-</b> in front of a ticker (<b>-AAPL</b>) to see its chart upside down.</div>`);
    openModal('Symbol search', body);
    const input = $('input', body), list = $('.ss-list', body);
    let items = [], hi = 0, remote = [], remoteQ = '', searching = false, seq = 0, debounce = null;
    const universe = () => [...new Set([...state.watchlist, ...SYMBOLS.map((s) => s.symbol)])].map(symbolInfo)
      .filter((i) => i.source !== 'schwab' || schwabReady); // Schwab futures only once Schwab is connected
    // "-AAPL" searches for AAPL and offers the inverted (upside-down) chart of each match.
    const typed = () => input.value.trim().toUpperCase();
    const invQ = () => typed().length > 1 && typed()[0] === '-';
    const query = () => (invQ() ? typed().slice(1).trim() : typed());

    /* Ranking. 0 = the ticker itself ("/NQ" or "NQ" for Schwab's /NQ, "NQ" for NQ=F, "AAPL"), 1 = ticker starts with
     * it, 2 = a word of the name starts with it ("tesla"), 3 = anywhere in the name ("coin" in Telcoin) last. */
    const matchRank = (i, q) => {
      const qq = q.replace(/^\//, ''), t = disp(i.symbol).toUpperCase().replace(/^\//, '');
      if (t === qq || t.replace(/=F$/, '') === qq || i.symbol.toUpperCase() === q) return 0;
      if (t.startsWith(qq)) return 1;
      const nm = (i.name || '').toUpperCase();
      return nm.startsWith(qq) || /[\s.,&(-]/.test(nm) && nm.split(/[\s.,&(-]+/).some((w) => w.startsWith(qq)) ? 2 : 3;
    };
    // Ties: stocks/ETFs/indices, then Schwab live futures, crypto pairs, delayed exchange futures, Hyperliquid perps,
    // simulated last. Typing a leading "/" (Schwab's futures style) puts the Schwab future first.
    const kindRank = (i, q) => (i.source === 'schwab' ? (q[0] === '/' ? -1 : 1)
      : i.source === 'yahoo' ? (i.type === 'future' ? 3 : 0) : { binance: 2, hyperliquid: 4 }[i.source] ?? 5);
    let enterPending = false, searchingQ = '', ahead = '', pendingText = ''; // Enter pressed before the stock results arrived: pick once they're in
    const inTab = (i) => ssTab === 'all' || assetClasses(i).has(ssTab);
    const tabs = body.querySelectorAll('.ss-tab');
    tabs.forEach((b) => b.addEventListener('click', () => { ssTab = b.dataset.tab; hi = 0; render(); input.focus(); }));

    function render() {
      tabs.forEach((b) => { const on = b.dataset.tab === ssTab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
      const q = query();
      const hit = (i) => !q || i.symbol.toUpperCase().includes(q) || i.name.toUpperCase().includes(q);
      const local = universe().filter(hit);
      const seen = new Set(local.map((i) => i.symbol));
      if (ssTab === 'perps') {
        // The whole perpetual list, not just search hits: built-in and watchlist perps first, then the rest in Hyperliquid's order.
        if (!allPerps && !perpsLoad) {
          perpsLoad = DataFeed.hyperliquid.markets()
            .then((m) => { allPerps = m; })
            .catch(() => {})
            .finally(() => { perpsLoad = null; if (body.isConnected) render(); });
        }
        items = local.concat((allPerps || []).filter((i) => hit(i) && !seen.has(i.symbol))).filter(inTab);
      } else items = local.concat(remoteQ === q ? remote.filter((i) => !seen.has(i.symbol)) : []).filter(inTab);
      if (q) {
        // Best match first (matchRank), ties to the primary listing (kindRank).
        items = items.map((i, n) => ({ i, n })).sort((a, b) => matchRank(a.i, q) - matchRank(b.i, q) || kindRank(a.i, q) - kindRank(b.i, q) || a.n - b.n).map((x) => x.i);
      }
      if (!q && ssTab === 'bonds') {
        // Treasury curve first, shortest maturity to longest (BOND_PIN).
        const at = (i) => { const k = BOND_PIN.indexOf(i.symbol); return k < 0 ? 99 : k; };
        items = items.map((i, n) => ({ i, n })).sort((a, b) => at(a.i) - at(b.i) || a.n - b.n).map((x) => x.i);
      }
      if (q.length >= 2 && /^[A-Z0-9]+$/.test(q) && !q.startsWith('SIM') && (ssTab === 'all' || ssTab === 'crypto')) {
        const guess = looksCrypto(q) ? q : q + 'USDT';
        if (!items.some((i) => i.symbol === guess)) items.push({ symbol: guess, name: 'Look up crypto pair on Binance', source: 'binance' });
      }
      if (invQ()) {
        const seenInv = new Set();
        items = items.map((i) => (i.under ? i : inverse(i))).filter((i) => !seenInv.has(i.symbol) && seenInv.add(i.symbol));
      }
      hi = Math.max(0, Math.min(hi, items.length - 1));
      list.innerHTML = (items.length ? items.map((i, k) => {
        const inWl = state.watchlist.includes(i.symbol), tg = tagFor(i);
        return `<div class="ss-row${k === hi ? ' hi' : ''}" data-k="${k}"><span class="ss-sym">${logoHtml(i) || '<span class="logo logo-none"></span>'}<span class="ss-tk">${esc(disp(i.symbol))}</span></span>` +
          `<span class="ss-name">${esc(i.name)}${i.exchange ? ` <span class="ss-exch">${esc(i.exchange)}</span>` : ''}</span><span class="tag ${tg.cls}">${tg.label}</span>` +
          `<button class="ss-add${inWl ? ' on' : ''}" data-add="${k}" title="${inWl ? 'Remove from watchlist' : 'Add to watchlist'}">${inWl ? '✓' : '+'}</button></div>`;
      }).join('') : '') + (ssTab === 'perps' && perpsLoad ? '<div class="ss-empty">Loading all perpetuals from Hyperliquid…</div>'
        : ssTab === 'perps' && !allPerps && !q ? '<div class="ss-empty">Couldn\'t load the full perpetual list from Hyperliquid. Close and reopen search to try again.</div>'
        : searching && ssTab !== 'perps' ? '<div class="ss-empty">Searching stocks…</div>' : !items.length ? `<div class="ss-empty">No matches${ssTab === 'all' ? '' : ' in ' + SS_TABS.find((t) => t[0] === ssTab)[1]}.</div>` : '');
      const h = list.querySelector('.hi');
      if (h) h.scrollIntoView({ block: 'nearest' });
    }
    function searchRemote() {
      const q = query(), my = ++seq;
      if (q.length < 1 || q.startsWith('SIM')) { searching = false; render(); return; }
      searching = true; searchingQ = q;
      render();
      Promise.all([DataFeed.hyperliquid.search(q).catch(() => []), DataFeed.yahoo.search(q).catch(() => [])])
        .then(([perps, stocks]) => { if (my === seq) { remote = perps.concat(stocks); remoteQ = q; } })
        .catch(() => { if (my === seq) { remote = []; remoteQ = q; } })
        .finally(() => {
          if (my !== seq) return;
          searching = false; render();
          if (enterPending) {
            const a = ahead;
            enterPending = false; ahead = '';
            choose(items[0]);
            if (a) openSymbolSearch(a);
          }
        });
    }
    // Enter on the top row while stocks are still being looked up and nothing matches the ticker exactly yet
    // (e.g. "coin" shows Telcoin before Coinbase arrives): wait for the results, then take the top one.
    // Also when Enter comes so fast that the lookup hasn't started yet: start it now.
    function enter() {
      const q = query();
      const ready = remoteQ === q || q.startsWith('SIM');
      if (!ready && hi === 0 && q && !(items[0] && matchRank(items[0], q) === 0)) {
        enterPending = true; pendingText = input.value;
        clearTimeout(debounce);
        if (!(searching && searchingQ === q)) searchRemote();
        return;
      }
      choose(items[hi]);
    }
    const pick = (i) => { if (baseInfo(i).source === 'yahoo') learn(i); return i; };
    // After a pick, leave the keyboard with the page itself, so typing straight away starts the next ticker.
    function choose(i) {
      if (!i) return;
      pick(i); closeModal(); setSymbol(i.symbol);
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    }
    // Typing on while Enter is waiting for the stock results: hold those keys, and once the pick is made they
    // start the next search (searchRemote's finally).
    input.addEventListener('keydown', (e) => {
      if (!enterPending || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Backspace') ahead = ahead.slice(0, -1);
      else if (/^[a-z0-9\/-]$/i.test(e.key)) ahead += e.key;
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
    });
    list.addEventListener('click', (e) => {
      const add = e.target.closest('[data-add]');
      if (add) { toggleWatch(pick(items[+add.dataset.add]).symbol); render(); return; }
      const row = e.target.closest('.ss-row');
      if (row) choose(items[+row.dataset.k]);
    });
    input.addEventListener('input', () => {
      if (enterPending) {
        // Text added another way (paste, on-screen keyboard) while Enter waits: hold it for the next search too.
        const was = pendingText;
        if (input.value.startsWith(was)) { ahead += input.value.slice(was.length); input.value = was; return; }
        enterPending = false; ahead = '';
      }
      hi = 0; render(); clearTimeout(debounce); debounce = setTimeout(searchRemote, 250);
    });
    if (prefill) { clearTimeout(debounce); debounce = setTimeout(searchRemote, 250); }
    listNav(input, () => items.length, () => hi, (v) => { hi = v; enterPending = false; render(); }, enter);
    input.value = prefill || '';
    render();
    input.focus();
  }

  /* ---------- indicators ---------- */
  function openIndicators() {
    const body = el('div', 'ss',
      `<div class="ss-input"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>` +
      `<input type="text" placeholder="Search indicators" spellcheck="false" style="text-transform:none"></div><div class="ss-list"></div>`);
    openModal('Indicators', body);
    const input = $('input', body), list = $('.ss-list', body);
    // In the Android app there's no bottom bar: this list is where indicators (and volume) go on and off,
    // so a tap toggles and the list stays open. In a browser a click adds one (you can add two SMAs) and closes.
    const toggleMode = isApp();
    const VOL = { name: 'Volume', full: 'Volume bars', overlay: true };
    const defOf = (id) => (id === 'volume' ? VOL : DEFS[id]);
    const isOn = (id) => (id === 'volume' ? state.opts.volume !== false : DEFS[id].chart ? state.symbol === DEFS[id].chart : state.indicators.some((i) => i.id === id));
    let ids = [], hi = 0;
    function render() {
      const q = input.value.trim().toLowerCase();
      ids = (toggleMode ? ['volume', ...Object.keys(DEFS)] : Object.keys(DEFS))
        .filter((id) => !q || defOf(id).name.toLowerCase().includes(q) || defOf(id).full.toLowerCase().includes(q));
      hi = Math.max(0, Math.min(hi, ids.length - 1));
      list.innerHTML = ids.map((id, k) => {
        const d = defOf(id), on = isOn(id);
        return `<div class="ind-row${k === hi && !toggleMode ? ' hi' : ''}${on ? ' on' : ''}" data-id="${id}"><span class="ind-check">${on ? '✓' : ''}</span>` +
          `<span class="nm">${d.name}</span><span class="full">${d.full}</span>` +
          (id === 'volume' ? '' : `<span class="tag${d.overlay ? '' : ' sim'}">${d.chart ? 'CHART' : d.overlay ? 'OVERLAY' : 'PANE'}</span>`) + '</div>';
      }).join('') || '<div class="ss-empty">No matches.</div>';
    }
    function add(id) {
      if (!id) return;
      if (DEFS[id] && DEFS[id].chart) { closeModal(); setSymbol(DEFS[id].chart); return; } // a full chart, not a pane
      if (toggleMode) {
        if (id === 'volume') { state.opts = { ...state.opts, volume: state.opts.volume === false }; applyTheme(); saveState(); }
        else {
          if (isOn(id)) state.indicators = state.indicators.filter((i) => i.id !== id);
          else state.indicators.push({ uid: nextUid++, id, params: Indicators.defaults(id) });
          applyIndicators();
        }
        const top = list.scrollTop;
        render();
        list.scrollTop = top;
        return;
      }
      state.indicators.push({ uid: nextUid++, id, params: Indicators.defaults(id) });
      applyIndicators();
      closeModal();
      toast(`Added ${DEFS[id].full}. Hover its label on the chart to edit or remove it.`);
    }
    list.addEventListener('click', (e) => { const r = e.target.closest('.ind-row'); if (r) add(r.dataset.id); });
    input.addEventListener('input', () => { hi = 0; render(); });
    listNav(input, () => ids.length, () => hi, (v) => { hi = v; render(); }, () => add(ids[hi]));
    render();
    if (!matchMedia('(pointer: coarse)').matches) input.focus(); // on a phone, don't pop the keyboard up over the list
  }

  function openIndicatorSettings(ind) {
    const def = DEFS[ind.id];
    const colors = def.colors.map((c, k) => (ind.colors && ind.colors[k]) || c);
    const body = el('div', 'form',
      def.params.map((p) => {
        const v = ind.params[p.key] != null ? ind.params[p.key] : p.def;
        return p.options
          ? `<label class="f-row"><span>${p.label}</span><select data-p="${p.key}">${p.options.map(([ov, ol]) => `<option value="${ov}"${Number(v) === ov ? ' selected' : ''}>${esc(ol)}</option>`).join('')}</select></label>`
          : `<label class="f-row"><span>${p.label}</span><input type="number" data-p="${p.key}" value="${v}" min="${p.min}" max="${p.max}" step="${p.step}"></label>`;
      }).join('') +
      colors.map((c, k) => `<label class="f-row"><span>${def.lineNames[k]} color</span><input type="color" data-c="${k}" value="${c}"></label>`).join('') +
      (def.profile ? '' : `<label class="f-row"><span>Line thickness</span><select data-w>${[1, 1.5, 2, 3, 4].map((w) =>
        `<option value="${w}"${(ind.width || def.lineWidth || 1.5) === w ? ' selected' : ''}>${w === (def.lineWidth || 1.5) ? `${w} (standard)` : w} px</option>`).join('')}</select></label>`) +
      `<div class="f-foot"><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>Apply</button></div>`);
    openModal(def.full, body);
    $('[data-x]', body).onclick = closeModal;
    const apply = () => {
      body.querySelectorAll('[data-p]').forEach((inp) => {
        const p = def.params.find((x) => x.key === inp.dataset.p);
        const v = parseFloat(inp.value);
        ind.params[p.key] = Number.isFinite(v) ? Math.min(p.max, Math.max(p.min, p.step < 1 ? v : Math.round(v))) : p.def;
      });
      ind.colors = [...body.querySelectorAll('[data-c]')].map((i) => i.value);
      const w = body.querySelector('[data-w]');
      if (w) { const v = parseFloat(w.value); if (v === (def.lineWidth || 1.5)) delete ind.width; else ind.width = v; }
      applyIndicators();
      closeModal();
    };
    $('[data-ok]', body).onclick = apply;
    body.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
    const first = body.querySelector('input');
    if (first) first.focus();
  }

  /* ---------- Schwab connection (PC only: serve.ps1 keeps the sign-in; pricing only) ----------
   * Status-bar button + dialog: set-up help, then "open Schwab sign-in, paste the address it lands on".
   * Schwab live futures appear in search only once connected. The button stays hidden where /schwab/status
   * doesn't answer (WordPress, the Android app, any other web server). */
  let schwabReady = false, schwabInfo = null;
  const SCHWAB_WARN_MS = 86400000; // flag the button when the 7-day Schwab sign-in has under a day left
  function showSchwab(s) {
    schwabInfo = s;
    const was = schwabReady;
    schwabReady = !!(s && s.connected);
    // Just connected (or confirmed at startup): switch the IV indicator to Schwab's live reading right away.
    if (schwabReady && !was) { for (const k of Object.keys(ivCache)) delete ivCache[k]; ensureIV(); }
    const b = $('#schwabBtn');
    if (!b) return;
    b.hidden = !s;
    if (!s) return;
    const soon = s.connected && s.signInExpires * 1000 - Date.now() < SCHWAB_WARN_MS;
    b.className = 'sb-btn' + (s.connected ? (soon ? ' warn' : ' on') : '');
    b.textContent = s.connected ? (soon ? 'Schwab: sign in again soon' : 'Schwab connected') : 'Connect Schwab';
    b.title = s.connected ? `Live prices for stocks, ETFs, indexes and futures from your Schwab account. Sign-in lasts until ${fmtTime(s.signInExpires * 1000)}.` : 'Live prices for stocks, ETFs, indexes and futures from your own Schwab account (pricing only)';
  }
  async function refreshSchwab() {
    let s = null;
    try { if (DataFeed.schwab && !window.CANDLEWICK_WP) s = await DataFeed.schwab.status(); } catch (_) {}
    showSchwab(s);
    // Stocks/ETFs/indexes from Schwab while connected. (A chart in the Grids view shares the main page's feeds,
    // so only the main page switches them.)
    if (!IN_CELL) DataFeed.schwabStocks.setOn(!!(s && s.connected));
    return s;
  }
  // Schwab connected or disconnected (or its sign-in ran out): reload the chart and watchlist from the other source.
  function onSchwabStocks(on) {
    subscribeTickers();
    followActiveSymbol();
    if (gridOn) gridFrames().forEach((f) => f.contentWindow && f.contentWindow.postMessage({ cw: 'schwab' }, location.origin)); // the charts check too
    else if (symbolInfo(state.symbol).source === 'yahoo' || symbolInfo(state.symbol).under) load();
    if (IN_CELL) return; // the main page says it once
    toast(on ? 'Stocks, ETFs and indexes now use live prices from Schwab.' : 'Stocks, ETFs and indexes now use Yahoo Finance prices.', 'info', 5000);
  }
  const schwabChecked = refreshSchwab();

  /* ---------- phone alerts (PC only: serve.ps1 watches every alert and sends through ntfy.sh) ----------
   * The browser tells the server which alerts are armed, on every chart, and where each price comes from
   * (PUT /alerts/watch). The server checks them every 20 s even with the browser closed, and sends a phone
   * notification when one is crossed. Alerts the server fired come back (GET /alerts/fired) and are marked
   * triggered here, with the usual message and beep. An alert the chart sees cross is reported (POST) so the
   * phone gets it too; the server sends each alert once. Hidden on the website and in the Android app. */
  let phone = null; // the server's /alerts/status, or null where there's no Candlewick server
  const alertApi = (path, opts = {}) => fetch(path, { ...opts, headers: { 'X-Candlewick': '1', 'Content-Type': 'application/json' } });
  // An alert's identity: re-arming (arm) or moving it (level) makes a new one, which can fire again.
  const alertKey = (sym, d) => `${sym}|${d.id}|${d.points[0].p}|${d.arm || 0}`;
  function alertSource(sym) {
    const info = symbolInfo(sym), b = info.under || info;
    const s = b.source === 'yahoo' ? { src: 'yahoo', q: b.symbol }
      : b.source === 'schwab' ? { src: 'schwab', q: b.root, y: b.yahoo }
      : b.source === 'binance' ? { src: 'binance', q: b.symbol }
      : b.source === 'hyperliquid' ? { src: 'hyperliquid', q: b.coin } : null;
    return s && { ...s, inv: !!info.under }; // inverted chart ("-AAPL"): the server uses 1 / price
  }
  const alertInfo = (sym, d) => ({ key: alertKey(sym, d), sym, label: disp(sym), level: d.points[0].p, dp: precisionFor(d.points[0].p) });
  // Every armed alert on every chart (drawings are kept per symbol as cw.drawings.<symbol>).
  function armedAlerts() {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('cw.drawings.')) continue;
      const sym = k.slice(12), src = alertSource(sym);
      if (!src) continue;
      // The open chart's own copy is the newest (until it has loaded, the saved one).
      const list = !gridOn && sym === state.symbol && engine.drawings.length ? engine.drawings : store.get(k, []);
      for (const d of list || []) {
        if (d.type === 'alert' && !d.triggered && d.points && d.points[0]) out.push({ ...alertInfo(sym, d), ...src });
      }
    }
    return out;
  }
  // Alerts the server fired: mark them triggered and say so.
  function applyFired(keys) {
    if (!keys || !keys.length) return;
    const fired = new Set(keys);
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('cw.drawings.')) continue;
      const sym = k.slice(12), here = !gridOn && sym === state.symbol && engine.drawings.length > 0;
      const list = here ? engine.drawings : store.get(k, []);
      let changed = false;
      for (const d of list || []) {
        if (d.type !== 'alert' || d.triggered || !d.points || !d.points[0] || !fired.has(alertKey(sym, d))) continue;
        if (here) engine.setDrawingStyle(d, { triggered: true }); else { d.triggered = true; changed = true; }
        toast(`🔔 ${disp(sym)} crossed ${fmtP(d.points[0].p)} (sent to your phone)`, 'alert', 9000);
        beep();
      }
      if (changed) store.set(k, list);
    }
  }
  let phonePushed = null;
  async function syncPhoneAlerts() {
    if (!phone || document.hidden) return;
    const list = armedAlerts(), js = JSON.stringify(list);
    try {
      if (js !== phonePushed) {
        const r = await alertApi('/alerts/watch', { method: 'PUT', body: JSON.stringify({ alerts: list }) });
        if (r.ok) { phonePushed = js; applyFired((await r.json()).fired); }
      } else if (phone.enabled) {
        const r = await alertApi('/alerts/fired');
        if (r.ok) applyFired((await r.json()).fired);
      }
    } catch (_) { /* the server keeps watching what it last got */ }
  }
  async function refreshPhone() {
    try {
      if (window.CANDLEWICK_WP || isApp() || IN_CELL) return null; // Grids view: the main page tells the server
      const r = await alertApi('/alerts/status');
      phone = r.ok ? await r.json() : null;
    } catch (_) { phone = null; }
    return phone;
  }
  refreshPhone().then((p) => { if (p) { syncPhoneAlerts(); setInterval(syncPhoneAlerts, 15000); } });
  let phoneTimer = 0;
  function phoneSoon() { if (phone) { clearTimeout(phoneTimer); phoneTimer = setTimeout(syncPhoneAlerts, 800); } }
  // The chart saw an alert cross: the phone gets it too (the server sends each alert only once).
  function reportAlert(d, price) {
    if (!phone || !phone.enabled) return;
    const body = { ...alertInfo(state.symbol, d), ...(alertSource(state.symbol) || { src: 'chart' }), price };
    alertApi('/alerts/fired', { method: 'POST', body: JSON.stringify(body) }).catch(() => {});
  }

  async function openPhoneAlerts() {
    const body = el('div', 'form schwab-dlg');
    const box = openModal('Phone alerts', body);
    box.classList.add('modal-schwab');
    const foot = (html) => `<div class="f-foot">${html}</div>`;
    const p = (await refreshPhone()) || {};
    const note = '<p class="sync-line">Only the symbol, alert price, last price and time are sent, through the free ntfy.sh service. Alerts are checked by this computer while Candlewick is running (the browser can be closed), every 20 seconds; nothing is checked while the computer is off or asleep. Phone alerts are set per computer, so turn them on on one computer only.</p>';
    if (!p.enabled) {
      body.innerHTML =
        '<p class="sync-line">Get a notification on your phone when a price alert is crossed, on any chart, even when Candlewick isn\'t open in your browser.</p>' +
        '<ol class="schwab-steps"><li>Install the free <b>ntfy</b> app: <a href="https://apps.apple.com/us/app/ntfy/id1625396347" target="_blank" rel="noopener">iPhone</a> or <a href="https://play.google.com/store/apps/details?id=io.heckel.ntfy" target="_blank" rel="noopener">Android</a>. No account needed.</li>' +
        '<li>Click <b>Turn on</b> below. Candlewick makes a private channel name for you.</li>' +
        '<li>In the ntfy app, tap <b>+</b> and subscribe to that name, then send a test.</li></ol>' + note +
        foot('<button class="btn" data-close>Close</button><button class="btn primary" data-on>Turn on</button>');
      $('[data-close]', body).onclick = closeModal;
      $('[data-on]', body).onclick = async () => {
        try { await alertApi('/alerts/config', { method: 'POST', body: JSON.stringify({ enabled: true }) }); } catch (_) {}
        phonePushed = null; await refreshPhone(); syncPhoneAlerts(); openPhoneAlerts();
      };
      return;
    }
    const last = p.lastCheck ? `last checked ${fmtTime(p.lastCheck * 1000)}` : 'not checked yet';
    body.innerHTML =
      `<p class="sync-line"><b>On.</b> Watching ${p.watching} alert${p.watching === 1 ? '' : 's'} · ${last}${p.error ? ` · <span class="neg">${esc(p.error)}</span>` : ''}</p>` +
      `<p class="sync-line">In the ntfy app, tap <b>+</b> and subscribe to this name (server ntfy.sh, the app's default):</p>` +
      `<div class="f-row"><code class="phone-topic">${esc(p.topic)}</code><button class="btn" data-copy>Copy</button></div>` +
      `<p class="sync-line">Keep the name to yourself: anyone who knows it could read these notifications. If it gets out, make a new one.</p>` + note +
      foot('<button class="btn" data-off>Turn off</button><button class="btn" data-new>New name</button><span class="spacer"></span><button class="btn" data-test>Send test</button><button class="btn primary" data-close>Done</button>');
    $('[data-close]', body).onclick = closeModal;
    $('[data-copy]', body).onclick = () => { navigator.clipboard.writeText(p.topic).then(() => toast('Channel name copied.'), () => {}); };
    $('[data-test]', body).onclick = async (e) => {
      e.target.disabled = true;
      try {
        const r = await alertApi('/alerts/test', { method: 'POST' });
        toast(r.ok ? 'Test sent. It should appear on your phone in a few seconds.' : 'ntfy didn\'t accept the test. Check the internet connection and try again.', r.ok ? 'info' : 'error');
      } catch (_) { toast('Couldn\'t reach the Candlewick server.', 'error'); }
      e.target.disabled = false;
    };
    $('[data-new]', body).onclick = async () => {
      try { await alertApi('/alerts/config', { method: 'POST', body: JSON.stringify({ newTopic: true }) }); } catch (_) {}
      toast('New channel name made. Subscribe to it in the ntfy app (and remove the old one).');
      openPhoneAlerts();
    };
    $('[data-off]', body).onclick = async () => {
      try { await alertApi('/alerts/config', { method: 'POST', body: JSON.stringify({ enabled: false }) }); } catch (_) {}
      await refreshPhone(); openPhoneAlerts();
    };
  }

  function openSchwab(signInAgain) {
    const s = schwabInfo || {};
    const body = el('div', 'form schwab-dlg');
    const box = openModal('Schwab live futures', body);
    box.classList.add('modal-schwab');
    const foot = (html) => `<div class="f-foot">${html}</div>`;
    const note = s.shared
      ? '<p class="sync-line">Pricing only: Candlewick reads futures prices and can\'t see balances or place trades. The sign-in is <b>shared</b> through the Candlewick folder, encrypted with your passphrase, so every computer you set up with <code>-ShareSchwab</code> uses it.</p>'
      : '<p class="sync-line">Pricing only: Candlewick reads futures prices and can\'t see balances or place trades. The sign-in is stored encrypted on this PC, for this Windows user only.</p>';
    if (!s.configured) {
      body.innerHTML =
        '<p class="sync-line">Schwab isn\'t set up on this computer yet. It takes three steps, once:</p>' +
        '<ol class="schwab-steps">' +
        '<li>At <a href="https://developer.schwab.com" target="_blank" rel="noopener">developer.schwab.com</a>, sign in, create an app with the callback URL <code>https://127.0.0.1</code>, and wait until it says <b>Ready For Use</b>.</li>' +
        '<li>In PowerShell, in the Candlewick folder, run<br><code>powershell -ExecutionPolicy Bypass -File serve.ps1 -SetupSchwab</code><br>and paste the app\'s App Key and Secret.</li>' +
        '<li>Click <b>Check again</b>.</li></ol>' +
        '<p class="sync-line">Already set up on another computer with a shared sign-in? Instead, run<br><code>powershell -ExecutionPolicy Bypass -File serve.ps1 -ShareSchwab</code><br>type the same passphrase, and restart Candlewick.</p>' + note +
        foot('<button class="btn" data-close>Close</button><button class="btn primary" data-check>Check again</button>');
      $('[data-close]', body).onclick = closeModal;
      $('[data-check]', body).onclick = async () => { await refreshSchwab(); openSchwab(); };
      return;
    }
    if (s.connected && !signInAgain) {
      body.innerHTML =
        `<p class="sync-line"><b>Connected.</b> Live futures from Schwab are in symbol search (try <b>/ES</b> or <b>/CL</b>).</p>` +
        `<p class="sync-line">Schwab asks you to sign in again every 7 days. This sign-in lasts until <b>${fmtTime(s.signInExpires * 1000)}</b>.</p>` + note +
        foot('<button class="btn" data-off>Disconnect</button><span class="spacer"></span><button class="btn" data-again>Sign in again</button><button class="btn primary" data-close>Done</button>');
      $('[data-close]', body).onclick = closeModal;
      $('[data-again]', body).onclick = () => openSchwab(true);
      $('[data-off]', body).onclick = async () => {
        try { await DataFeed.schwab.disconnect(); } catch (_) {}
        await refreshSchwab();
        toast('Schwab disconnected. Futures charts use Yahoo\'s delayed prices.', 'info');
        openSchwab();
      };
      return;
    }
    body.innerHTML =
      '<ol class="schwab-steps">' +
      '<li><button class="btn primary" data-open disabled>Open Schwab sign-in</button><br>Sign in and allow access.</li>' +
      `<li>Schwab then sends you to a page that won't load (its address starts with <code>${esc(s.callback || 'https://127.0.0.1')}/?code=</code>). That's expected. Copy the whole address from the address bar and paste it here straight away: the code only works for about 30 seconds.</li></ol>` +
      '<input class="txt-line" type="text" placeholder="Paste the address here" spellcheck="false" autocomplete="off">' +
      '<p class="sync-line schwab-err" hidden></p>' + note +
      foot('<button class="btn" data-close>Cancel</button><button class="btn primary" data-connect>Connect</button>');
    const openBtn = $('[data-open]', body), input = $('input', body), err = $('.schwab-err', body), go = $('[data-connect]', body);
    const showErr = (m) => { err.textContent = m; err.hidden = !m; };
    let authUrl = null;
    DataFeed.schwab.authorizeUrl().then((u) => { authUrl = u; openBtn.disabled = false; }).catch((e) => showErr(e.message || String(e)));
    openBtn.onclick = () => { if (authUrl) window.open(authUrl, '_blank', 'noopener'); input.focus(); };
    $('[data-close]', body).onclick = closeModal;
    const connect = async () => {
      const v = input.value.trim();
      if (!v) { showErr('Paste the address Schwab sent you to first.'); input.focus(); return; }
      showErr(''); go.disabled = true; go.textContent = 'Connecting…';
      try {
        await DataFeed.schwab.connect(v);
        await refreshSchwab();
        toast('Schwab connected: live futures are now in symbol search.', 'info');
        openSchwab();
      } catch (e) {
        showErr(e.message || String(e));
        go.disabled = false; go.textContent = 'Connect';
      }
    };
    go.onclick = connect;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); connect(); } });
  }
  if ($('#schwabBtn')) $('#schwabBtn').onclick = () => openSchwab();

  /* ---------- settings sync (see sync.js) ---------- */
  const Sync = window.CWSync || { available: false };
  const fmtTime = (t) => (t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never');
  function syncStatusHtml() {
    if (window.CANDLEWICK_WP && window.CANDLEWICK_WP.guest) return `You're using the charts as a guest, so drawings, watchlists and settings aren't saved: they reset when you leave or reload. <a href="${esc(window.CANDLEWICK_WP.login)}" target="_top">Sign in</a> to keep them. Export still works.`;
    if (!Sync.available) return 'Auto-save is off because Candlewick wasn\'t opened through <b>Start Candlewick</b> / serve.ps1. Export still works.';
    return `Saved automatically to <b>${esc(Sync.file())}</b>${window.CANDLEWICK_WP ? '' : ' (in the Candlewick folder)'}, so your other browsers and computers get the same settings.<br>Last saved: <b>${fmtTime(Sync.lastSaved)}</b>`;
  }
  if (Sync.available) {
    Sync.onEvent((ev) => {
      if (ev.type === 'remote') {
        toast('Your settings were changed on another computer or browser.', 'info', 15000, { label: 'Load them', fn: () => { Sync.useRemote(ev.file); location.reload(); } });
      } else if (ev.type === 'error') {
        toast(`Couldn't save settings to ${Sync.place || 'the Candlewick folder'} right now; will retry on the next change.`, 'error');
      }
    });
  }
  // First time a browser that already has its own settings meets a saved settings file: ask, never overwrite.
  function askSyncChoice() {
    const f = Sync.pendingChoice;
    if (!f) return;
    const n = Object.keys(f.data || {}).filter((k) => k.startsWith('cw.drawings.')).length;
    const body = el('div', 'form',
      `<p class="sync-line">Settings saved from another browser or computer were found (saved <b>${fmtTime(f.savedAt)}</b>, drawings on ${n} symbol${n === 1 ? '' : 's'}). This browser also has its own settings.</p>` +
      `<p class="sync-line">Choose which to use from now on. The other set is replaced.</p>` +
      `<div class="f-foot"><button class="btn" data-keep>Keep this browser's</button><button class="btn primary" data-use>Use saved settings</button></div>`);
    openModal('Saved settings found', body, () => {});
    $('[data-use]', body).onclick = () => { Sync.resolveChoice(true); location.reload(); };
    $('[data-keep]', body).onclick = async () => { closeModal(); await Sync.resolveChoice(false); toast('Saved this browser\'s settings; other browsers and computers will now use them.'); };
  }
  function exportSettings() {
    const blob = new Blob([JSON.stringify(Sync.exportData ? Sync.exportData() : { app: 'Candlewick', version: 1, data: {} }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `candlewick-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Settings exported (drawings, watchlist, indicators, theme and more).');
  }
  function importSettings() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = async () => {
      try {
        const obj = JSON.parse(await inp.files[0].text());
        if (Sync.importData) await Sync.importData(obj);
        location.reload();
      } catch (e) { toast('That file isn\'t a Candlewick settings file.', 'error'); }
    };
    inp.click();
  }

  /* ---------- right-click menu ---------- */
  const DRAW_NAMES = {
    trend: 'Trend line', ray: 'Ray', xline: 'Extended line', hline: 'Horizontal line', hray: 'Horizontal ray', vline: 'Vertical line',
    arrow: 'Arrow', channel: 'Parallel channel', rect: 'Rectangle', ellipse: 'Ellipse', triangle: 'Triangle', text: 'Text',
    brush: 'Brush', highlighter: 'Highlighter', arrowmarker: 'Arrow marker', markup: 'Arrow mark up', markdown: 'Arrow mark down',
    rrect: 'Rotated rectangle', path: 'Path', circle: 'Circle', polyline: 'Polyline', arc: 'Arc', curve: 'Curve', dcurve: 'Double curve',
    fib: 'Fib retracement', measure: 'Measure', alert: 'Price alert', pct: 'Percent change',
  };
  // Tools offered for new drawings (Extended line is no longer offered, but old ones still show and can be removed).
  const NEW_TOOLS = TOOLS.filter((t) => DRAW_NAMES[t.id]).map((t) => t.id);
  const SWATCHES = ['#2196f3', '#1565c0', '#f44336', '#ff9800', '#fdd835', '#4caf50', '#9c27b0', '#00bcd4', '#000000', '#787b86', '#ffffff'];
  const ICONS = {
    gear: svg('<path d="M10.6 5.24L10.59 2.61L13.41 2.61L13.4 5.24A6.9 6.9 0 0 1 15.79 6.23L17.64 4.36L19.64 6.36L17.77 8.21A6.9 6.9 0 0 1 18.76 10.6L21.39 10.59L21.39 13.41L18.76 13.4A6.9 6.9 0 0 1 17.77 15.79L19.64 17.64L17.64 19.64L15.79 17.77A6.9 6.9 0 0 1 13.4 18.76L13.41 21.39L10.59 21.39L10.6 18.76A6.9 6.9 0 0 1 8.21 17.77L6.36 19.64L4.36 17.64L6.23 15.79A6.9 6.9 0 0 1 5.24 13.4L2.61 13.41L2.61 10.59L5.24 10.6A6.9 6.9 0 0 1 6.23 8.21L4.36 6.36L6.36 4.36L8.21 6.23A6.9 6.9 0 0 1 10.6 5.24Z"/><circle cx="12" cy="12" r="2.8"/>'),
    fx: svg('<path d="M3 17l5-6 4 4 8-10"/><path d="M3 21h18"/>'),
    reset: svg('<path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.7"/><path d="M4 4v4.7h4.7"/>'),
    eye: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    clone: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/><path d="M14 11v6M11 14h6"/>'),
    copy: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/>'),
    paste: svg('<path d="M9 4h6v3H9z"/><path d="M15 5h3v15H6V5h3"/>'),
  };
  const toolIcon = (id) => (TOOLS.find((t) => t.id === id) || {}).icon || '';
  const altHint = (id) => { const k = Object.keys(ALT_TOOLS).find((x) => ALT_TOOLS[x] === id); return k ? 'Alt+' + k.toUpperCase() : ''; };

  // Drawing styles: a color/thickness chosen on a drawing is applied to it and remembered as that tool's default.
  function styleDrawing(d, style) {
    engine.setDrawingStyle(d, style);
    drawDefaults[d.type] = { ...(drawDefaults[d.type] || {}), ...style };
    store.set('cw.drawDefaults', drawDefaults);
    engine.setDrawingDefaults(drawDefaults);
  }
  function resetDrawingStyle(d) {
    delete d.color; delete d.width;
    engine.setDrawingStyle(d, {});
    delete drawDefaults[d.type];
    store.set('cw.drawDefaults', drawDefaults);
    engine.setDrawingDefaults(drawDefaults);
    toast(`${DRAW_NAMES[d.type] || 'Drawing'} back to the standard style; new ones will use it too.`);
  }

  // Text labels: type the note, pick size/color/background. Size, color and background become the text tool's defaults.
  function openTextEditor(d, isNew) {
    if (!d) return;
    closeCtx();
    let done = false;
    const sizes = [11, 12, 14, 16, 18, 20, 24, 28, 32, 40];
    const body = el('div', 'form',
      `<textarea class="txt-input" rows="3" placeholder="Type your note… (Ctrl+Enter to save)">${esc(d.text || '')}</textarea>` +
      `<label class="f-row"><span>Size</span><select data-size>${sizes.map((s) => `<option value="${s}"${(d.size || 14) === s ? ' selected' : ''}>${s}px</option>`).join('')}</select></label>` +
      `<label class="f-row"><span>Color</span><input type="color" data-color value="${d.color || engine.defaultDrawingColor(d)}"></label>` +
      `<label class="f-row"><span>Background box</span><input type="checkbox" data-bg${d.bg ? ' checked' : ''}></label>` +
      `<div class="f-foot"><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>OK</button></div>`);
    openModal(isNew ? 'Add text' : 'Edit text', body, () => { if (!done && isNew) engine.removeDrawing(d); });
    const ta = $('textarea', body);
    const save = () => {
      const text = ta.value.replace(/\s+$/, '');
      if (!text.trim()) { closeModal(); if (!isNew) engine.removeDrawing(d); return; } // empty text = no label
      done = true;
      const style = { size: Number($('[data-size]', body).value), bg: $('[data-bg]', body).checked, color: $('[data-color]', body).value };
      engine.setDrawingStyle(d, { text, ...style });
      drawDefaults.text = { ...(drawDefaults.text || {}), ...style };
      store.set('cw.drawDefaults', drawDefaults);
      engine.setDrawingDefaults(drawDefaults);
      closeModal();
    };
    $('[data-ok]', body).onclick = save;
    $('[data-x]', body).onclick = closeModal;
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } });
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  let ctxClose = null;
  function closeCtx() { if (ctxClose) ctxClose(); }

  function buildMenu(container, items) {
    for (const it of items) {
      if (it.sep) { container.appendChild(el('div', 'ctx-sep')); continue; }
      if (it.header) { container.appendChild(el('div', 'ctx-head', esc(it.header))); continue; }
      if (it.swatches) {
        const row = el('div', 'ctx-swatches');
        for (const c of it.swatches) {
          const b = el('button', 'sw' + (c.toLowerCase() === String(it.current).toLowerCase() ? ' on' : ''));
          b.style.background = c;
          b.title = c;
          b.onclick = () => { closeCtx(); it.onPick(c); };
          row.appendChild(b);
        }
        if (it.custom) {
          // Any color: the native color picker, applied when it closes.
          const lab = el('label', 'sw sw-custom', '+');
          lab.title = 'Custom color';
          const inp = el('input');
          inp.type = 'color';
          inp.value = /^#[0-9a-f]{6}$/i.test(it.current) ? it.current : '#2196f3';
          inp.addEventListener('change', () => { closeCtx(); it.onPick(inp.value); });
          lab.appendChild(inp);
          row.appendChild(lab);
        }
        container.appendChild(row);
        continue;
      }
      if (it.widths) {
        const row = el('div', 'ctx-widths');
        for (const w of it.widths) {
          const b = el('button', 'wb' + (w === it.current ? ' on' : ''), `<span style="height:${w}px"></span>`);
          b.title = `${w}px`;
          b.onclick = () => { closeCtx(); it.onPick(w); };
          row.appendChild(b);
        }
        container.appendChild(row);
        continue;
      }
      const item = el('div', 'ctx-item' + (it.danger ? ' danger' : '') + (it.disabled ? ' disabled' : '') + (it.submenu ? ' has-sub' : '') + (it.on ? ' on' : ''),
        `<span class="ci">${it.icon || ''}</span><span class="cl">${esc(it.label)}</span><span class="ch">${it.submenu ? '›' : esc(it.hint || '')}</span>`);
      item.setAttribute('role', 'menuitem');
      if (it.submenu) {
        const sub = el('div', 'ctx-menu ctx-sub');
        buildMenu(sub, it.submenu);
        item.appendChild(sub);
        item.addEventListener('mouseenter', () => {
          sub.classList.remove('left');
          const r = sub.getBoundingClientRect();
          if (r.right > innerWidth - 4) sub.classList.add('left');
          if (r.bottom > innerHeight - 4) sub.style.top = `${innerHeight - 4 - r.bottom - 5}px`;
        });
      } else if (!it.disabled) {
        item.onclick = (e) => {
          e.stopPropagation();
          if (Date.now() - menuOpenedAt < 350) return; // the finger lifting after a long press isn't a tap
          closeCtx(); it.action();
        };
      }
      container.appendChild(item);
    }
  }

  let menuOpenedAt = 0;
  function showMenu(x, y, items) {
    closeCtx();
    menuOpenedAt = Date.now();
    const m = el('div', 'ctx-menu');
    m.setAttribute('role', 'menu');
    buildMenu(m, items);
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
    const outside = (e) => { if (!m.contains(e.target)) closeCtx(); };
    setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
    window.addEventListener('blur', closeCtx);
    window.addEventListener('resize', closeCtx);
    ctxClose = () => {
      m.remove();
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('blur', closeCtx);
      window.removeEventListener('resize', closeCtx);
      ctxClose = null;
    };
  }

  function openChartMenu(info) {
    const items = [], n = engine.visibleDrawings().length;
    const d = info.drawing;
    if (d) {
      const name = DRAW_NAMES[d.type] || 'Drawing';
      items.push({ header: name });
      // Color (not for Measure, which is green/red by direction) and thickness. Each choice also becomes the
      // default for new drawings of this tool.
      if (d.type !== 'measure') {
        items.push({ swatches: SWATCHES, custom: true, current: d.color || engine.defaultDrawingColor(d), onPick: (c) => styleDrawing(d, { color: c }) });
      }
      if (d.type === 'text') {
        items.push({ label: 'Edit text…', icon: toolIcon('text'), hint: 'double-click', action: () => openTextEditor(d, false) });
      } else if (d.type === 'highlighter') {
        items.push({ widths: [6, 12, 18, 24], current: d.width || 12, onPick: (w) => styleDrawing(d, { width: w }) });
      } else if (d.type !== 'markup' && d.type !== 'markdown') {
        const baseW = d.type === 'fib' || d.type === 'measure' ? 1 : 1.5;
        items.push({ widths: [1, 2, 3, 4], current: Math.round(d.width || baseW), onPick: (w) => styleDrawing(d, { width: w }) });
      }
      if (d.color || d.width || drawDefaults[d.type]) {
        items.push({ label: 'Reset to standard style', icon: ICONS.reset, action: () => resetDrawingStyle(d) });
      }
      if (d.type === 'alert' && d.triggered) items.push({ label: 'Re-arm alert', icon: toolIcon('alert'), action: () => engine.setDrawingStyle(d, { triggered: false, arm: (d.arm || 0) + 1 }) });
      if (d.type === 'alert' && phone) items.push({ label: phone.enabled ? 'Phone alerts…' : 'Send alerts to my phone…', icon: toolIcon('alert'), action: openPhoneAlerts });
      items.push({ sep: true });
      items.push({ label: 'Clone', icon: ICONS.clone, hint: 'adds a copy beside it', action: () => engine.cloneDrawing(d) });
      items.push({ label: 'Copy', icon: ICONS.copy, hint: 'Ctrl+C', action: () => { engine.copyDrawing(d); toast(`${name} copied. Paste it with Ctrl+V or right-click → Paste, on this or any chart.`); } });
      items.push({ label: `Remove ${name.toLowerCase()}`, icon: toolIcon('clear'), hint: 'Del', danger: true, action: () => engine.removeDrawing(d) });
      items.push({ sep: true });
    }
    const ind = info.indicator && state.indicators.find((i) => i.uid === info.indicator.uid);
    if (ind) {
      items.push({ header: Indicators.label(ind) });
      items.push({ label: 'Indicator settings…', icon: ICONS.gear, action: () => openIndicatorSettings(ind) });
      items.push({ label: ind.hidden ? 'Show indicator' : 'Hide indicator', icon: ICONS.eye, action: () => { ind.hidden = !ind.hidden; applyIndicators(); } });
      items.push({ label: 'Remove indicator', icon: toolIcon('clear'), danger: true, action: () => { state.indicators = state.indicators.filter((i) => i !== ind); applyIndicators(); } });
      items.push({ sep: true });
    }
    if (info.point && !d) {
      const px = fmtNum(info.point.p, engine.precision);
      items.push({ label: `Add alert at ${px}`, icon: toolIcon('alert'), action: () => engine.addDrawing('alert', info.point) });
      items.push({ label: `Add horizontal line at ${px}`, icon: toolIcon('hline'), action: () => engine.addDrawing('hline', info.point) });
      items.push({ label: 'Add text here…', icon: toolIcon('text'), action: () => openTextEditor(engine.addDrawing('text', info.point), true) });
      if (engine.hasClipboard()) items.push({ label: 'Paste drawing', icon: ICONS.paste, hint: 'Ctrl+V', action: () => engine.pasteDrawing() });
    }
    items.push({
      label: 'Add drawing', icon: toolIcon('trend'),
      submenu: NEW_TOOLS.map((id) => ({ label: DRAW_NAMES[id], icon: toolIcon(id), hint: altHint(id), action: () => setTool(id) })),
    });
    if (info.pf) { // Point & Figure: drawings only (no indicators, earnings or candle view settings there)
      items.push({ sep: true });
      items.push({ label: n ? `Remove all drawings (${n})` : 'Remove all drawings', icon: toolIcon('clear'), danger: true, disabled: !n, action: confirmClear });
      showMenu(info.clientX, info.clientY, items);
      return;
    }
    items.push({ label: 'Add indicator…', icon: ICONS.fx, action: openIndicators });
    items.push({
      label: state.opts.earnings ? 'Show earnings ✓' : 'Show earnings', icon: ICONS.eye, hint: state.opts.earnings ? 'on' : 'off',
      action: () => {
        state.opts = { ...state.opts, earnings: !state.opts.earnings };
        saveState();
        if (state.opts.earnings && !earningsSymbol()) toast('Earnings are shown on stock charts. They\'ll appear when you open a stock.', 'info');
        ensureEarnings();
      },
    });
    // Live options (Schwab, PC): stocks, ETFs and the big indexes.
    if (schwabReady && optionsUnderlying() && DataFeed.schwab.optionsSymbol(optionsUnderlying())) {
      items.push({ label: 'Show Options Chain', icon: ICONS.fx, hint: 'live', action: openOptionsChain });
    }
    items.push({ sep: true });
    items.push({ label: 'Reset chart view', icon: ICONS.reset, action: () => { engine.resetView(); engine.setAutoScale(true); $('#autoBtn').classList.add('active'); } });
    items.push({ label: n ? `Remove all drawings (${n})` : 'Remove all drawings', icon: toolIcon('clear'), danger: true, disabled: !n, action: confirmClear });
    items.push({ sep: true });
    items.push({ label: 'Chart settings…', icon: ICONS.gear, action: openChartSettings });
    showMenu(info.clientX, info.clientY, items);
  }

  /* ---------- chart settings ---------- */
  function openChartSettings() {
    closeCtx();
    let before = JSON.stringify({ theme: state.theme, type: state.type, colors: state.colors, opts: state.opts, magnet: state.magnet });
    let ok = false;
    const body = el('div', 'form settings');
    openModal('Chart settings', body, () => {
      if (!ok) { Object.assign(state, JSON.parse(before)); applyTheme(); } // closed without OK: undo the live preview
    });
    body.closest('.modal-back').classList.add('soft');

    const colorOf = (k) => {
      const b = baseTheme(state.theme), o = state.colors[state.theme] || {};
      if (o[k]) return o[k];
      if (k === 'upWick') return o.up || b.upWick || b.up;
      if (k === 'downWick') return o.down || b.downWick || b.down;
      return b[k];
    };
    const check = (key, label, on) => `<label class="f-row"><span>${label}</span><input type="checkbox" data-o="${key}"${on ? ' checked' : ''}></label>`;
    function render() {
      const grid = state.opts.grid == null ? ChartEngine.THEMES[state.theme].grid !== 'rgba(0,0,0,0)' : state.opts.grid;
      body.innerHTML =
        `<div class="set-sec">Appearance</div>` +
        `<label class="f-row"><span>Theme</span><select data-k="theme">${THEME_LIST.map((t) => `<option value="${t.id}"${t.id === state.theme ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>` +
        `<label class="f-row"><span>Chart type</span><select data-k="type">${[...typeSel.options].map((o) => `<option value="${o.value}"${o.value === state.type ? ' selected' : ''}>${o.text}</option>`).join('')}</select></label>` +
        `<label class="f-row"><span>Background</span><input type="color" data-c="bg" value="${colorOf('bg')}"></label>` +
        check('grid', 'Grid lines', grid) + check('watermark', 'Symbol watermark', state.opts.watermark) +
        `<div class="set-sec">Candles <span class="set-note">body · wick</span></div>` +
        `<div class="f-row"><span>Up</span><span class="f-pair"><input type="color" data-c="up" value="${colorOf('up')}" title="Up body"><input type="color" data-c="upWick" value="${colorOf('upWick')}" title="Up wick"></span></div>` +
        `<div class="f-row"><span>Down</span><span class="f-pair"><input type="color" data-c="down" value="${colorOf('down')}" title="Down body"><input type="color" data-c="downWick" value="${colorOf('downWick')}" title="Down wick"></span></div>` +
        `<div class="set-sec">Scales &amp; tools</div>` +
        check('volume', 'Volume bars', state.opts.volume) + check('lastLine', 'Last price line', state.opts.lastLine) +
        check('countdown', 'Countdown to bar close', state.opts.countdown) + check('magnet', 'Magnet (drawing points lock onto candle wicks)', state.magnet) +
        `<div class="set-sec">Your data</div><p class="sync-line">${syncStatusHtml()}</p>` +
        `<div class="f-row"><span>Backup file (drawings, watchlist, everything)</span><span class="f-pair"><button class="btn" data-export>Export…</button><button class="btn" data-import>Import…</button></span></div>` +
        (phone ? `<div class="set-sec">Phone alerts</div><div class="f-row"><span>${phone.enabled ? '<b>On:</b> crossed price alerts are sent to your phone' : 'Get a phone notification when a price alert is crossed'}</span><button class="btn" data-phone>${phone.enabled ? 'Settings…' : 'Set up…'}</button></div>` : '') +
        `<div class="f-foot"><button class="btn" data-reset title="Restore the ${cap(state.theme)} theme's colors and default options">Reset</button><span class="spacer"></span>` +
        `<button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>OK</button></div>`;
    }
    body.addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.k === 'theme') {
        // A new theme is saved straight away (no OK needed); other changes still wait for OK. Cancel keeps the theme.
        state.theme = t.value;
        const now = JSON.stringify({ theme: state.theme, type: state.type, colors: state.colors, opts: state.opts, magnet: state.magnet });
        const keep = JSON.parse(before); keep.theme = state.theme; before = JSON.stringify(keep);
        Object.assign(state, keep); saveState(); Object.assign(state, JSON.parse(now));
        applyTheme(); render(); return;
      }
      if (t.dataset.k === 'type') state.type = t.value;
      else if (t.dataset.c) {
        const o = { ...(state.colors[state.theme] || {}) };
        o[t.dataset.c] = t.value;
        // Changing a body color moves its wick too, unless the wick was set separately.
        if (t.dataset.c === 'up' || t.dataset.c === 'down') {
          const w = body.querySelector(`[data-c="${t.dataset.c}Wick"]`);
          if (!o[t.dataset.c + 'Wick'] && w) w.value = t.value;
        }
        state.colors[state.theme] = o;
      } else if (t.dataset.o === 'magnet') state.magnet = t.checked;
      else if (t.dataset.o) state.opts = { ...state.opts, [t.dataset.o]: t.checked };
      applyTheme();
    });
    body.addEventListener('click', (e) => {
      if (e.target.closest('[data-export]')) { exportSettings(); return; }
      if (e.target.closest('[data-import]')) { importSettings(); return; }
      if (e.target.closest('[data-phone]')) { ok = true; saveState(); openPhoneAlerts(); return; } // keeps any changes made here
      if (e.target.closest('[data-reset]')) { delete state.colors[state.theme]; state.opts = { ...OPT_DEFAULTS }; state.magnet = true; applyTheme(); render(); }
      else if (e.target.closest('[data-x]')) closeModal();
      else if (e.target.closest('[data-ok]')) { ok = true; saveState(); closeModal(); }
    });
    render();
  }

  /* ---------- Grids: several charts on one screen ----------
   * The Grids button picks a grid (rows x columns, up to 3 rows x 4 columns). Each chart in the grid is the full chart page in
   * a frame (index.html?cell=N, see the top of this file), so every one has its own symbol, timeframe, chart type,
   * indicators and drawing tools. Click a chart to select it (blue outline): the watchlist, symbol search and typing
   * a ticker on this page change the selected chart. 1 x 1 brings back the single chart. The layout is remembered
   * (cw.layout). Not on the website plugin or in the Android app. */
  const MAX_ROWS = 3, MAX_COLS = 4; // at most 12 charts
  const fitTo = (max) => (n) => Math.min(max, Math.max(1, Math.round(Number(n)) || 1));
  const fitRows = fitTo(MAX_ROWS), fitCols = fitTo(MAX_COLS);
  const gridAllowed = !IN_CELL && !window.CANDLEWICK_WP && !isApp();
  const layout = (() => {
    const l = store.get('cw.layout', null) || {};
    const out = { rows: fitRows(l.rows), cols: fitCols(l.cols), active: Math.max(0, Number(l.active) || 0) };
    if (typeof l.view === 'string') out.view = l.view; // name of the saved view on screen, if any
    return out;
  })();
  const cellSym = {}; // cell number -> the symbol it shows (as the cells report it)

  // Inside a cell: tell the main page which symbol this chart shows ('cell') or that it was clicked ('focus').
  function tellGrid(type) {
    if (IN_CELL) try { window.parent.postMessage({ cw: type, cell: CELL, symbol: state.symbol }, location.origin); } catch (_) {}
  }
  if (IN_CELL) {
    document.addEventListener('pointerdown', () => tellGrid('focus'), true);
    // The feeds belong to the main page (datafeed.js), so a chart that closes (grid made smaller, 1 x 1, reload)
    // must take its subscriptions off them, or the main page would keep fetching for it.
    const stopFeeds = () => {
      loadToken++;
      if (unsubKlines) { unsubKlines(); unsubKlines = null; }
      if (activeTickerUnsub) { activeTickerUnsub(); activeTickerUnsub = null; }
      tickerUnsubs.forEach((u) => u()); tickerUnsubs = [];
    };
    window.CWCellStop = stopFeeds; // called by the main page before it removes the frame
    window.addEventListener('pagehide', stopFeeds);
    window.addEventListener('message', (e) => {
      if (e.origin !== location.origin || e.source !== window.parent || !e.data) return;
      if (e.data.cw === 'schwab') { onSchwabStocks(); return; } // Schwab connected or disconnected (shared feeds): reload
      if (e.data.cw !== 'symbol') return;
      if (typeof e.data.symbol === 'string' && e.data.symbol) setSymbol(e.data.symbol);
    });
    // Theme, colors and chart settings changed in the main page or another chart; drawings changed in another
    // chart showing the same symbol.
    window.addEventListener('storage', (e) => {
      if (e.key === 'cw.state') {
        const s = store.get('cw.state', {});
        let changed = false;
        SHARED_KEYS.forEach((k) => {
          if (k === 'themev' || k === 'magnetv' || s[k] === undefined || JSON.stringify(s[k]) === JSON.stringify(state[k])) return;
          state[k] = k === 'opts' ? { ...OPT_DEFAULTS, ...s.opts } : s[k];
          changed = true;
        });
        if (changed) applyTheme();
      } else if (e.key === 'cw.drawings.' + state.symbol && chartSymbol === state.symbol && e.newValue !== JSON.stringify(engine.drawings)) {
        try { engine.setDrawings(JSON.parse(e.newValue || '[]')); } catch (_) {}
      }
    });
  }

  function gridFrames() { const g = $('#grid'); return g ? [...g.querySelectorAll('iframe')] : []; }
  const stopFrame = (f) => { try { if (f && f.contentWindow && f.contentWindow.CWCellStop) f.contentWindow.CWCellStop(); } catch (_) {} };
  function gridSymbol(sym) {
    const f = gridFrames()[layout.active];
    if (f && f.contentWindow) f.contentWindow.postMessage({ cw: 'symbol', symbol: sym }, location.origin);
  }
  function gridSelect(n) {
    layout.active = n;
    store.set('cw.layout', layout);
    gridFrames().forEach((f, i) => f.parentElement.classList.toggle('on', i === n));
    if (cellSym[n] && cellSym[n] !== state.symbol) { // the watchlist and details follow the selected chart
      state.symbol = cellSym[n];
      $('#symbolLabel').textContent = disp(state.symbol);
      followActiveSymbol();
      renderWatchlistActive();
      renderDetails();
      saveState(); // back on 1 x 1, the single chart opens on this symbol
    }
  }
  if (gridAllowed) {
    window.addEventListener('message', (e) => {
      if (!gridOn || e.origin !== location.origin || !e.data || !['cell', 'focus'].includes(e.data.cw)) return;
      const n = gridFrames().findIndex((f) => f.contentWindow === e.source);
      if (n < 0) return;
      if (typeof e.data.symbol === 'string') cellSym[n] = e.data.symbol;
      if (e.data.cw === 'focus' || n === layout.active) gridSelect(n);
    });
  }

  function applyLayout() {
    if (!gridAllowed) return;
    const n = layout.rows * layout.cols, on = n > 1;
    let grid = $('#grid');
    if (!on) {
      if (grid) { gridFrames().forEach(stopFrame); grid.remove(); }
      if (gridOn) {
        gridOn = false;
        $('#app').classList.remove('grid-mode');
        state.sidebar = true; applySidebar(); // the watchlist comes back with the single chart
        if (Sync.followFrames) Sync.followFrames(false);
        load();
      }
      return;
    }
    // Each new chart starts on the next watchlist symbol (the first on the symbol the single chart had), with the
    // single chart's timeframe, type and indicators.
    const base = store.get('cw.state', {}), used = new Set([state.symbol]);
    for (let i = 0; i < n; i++) { const c = store.get('cw.cell.' + i, null); if (c && c.symbol) used.add(c.symbol); }
    const pool = state.watchlist.filter((s) => !used.has(s)); // symbols no chart in the grid shows yet
    let next = 0;
    for (let i = 0; i < n; i++) {
      if (store.get('cw.cell.' + i, null)) continue;
      const sym = i === 0 ? state.symbol : pool[next++] || state.symbol;
      store.set('cw.cell.' + i, { symbol: sym, interval: base.interval || state.interval, type: base.type || state.type, indicators: base.indicators || state.indicators, pf: { ...state.pf, on: false } });
    }
    if (!gridOn) {
      gridOn = true;
      if (heatmap && heatmap.open) setHeatmap(false);
      if (scanner && scanner.open) setScanner(false);
      loadToken++; // the single chart is put away while the grid shows
      if (unsubKlines) { unsubKlines(); unsubKlines = null; }
      engine.setStatus(null);
      $('#app').classList.add('grid-mode');
      state.sidebar = false; applySidebar(); // more room for the charts; the watchlist button still opens it
      if (Sync.followFrames) Sync.followFrames(true);
      $('#conn').className = 'conn live';
    }
    if (!grid) {
      grid = el('div', 'cell-grid');
      grid.id = 'grid';
      $('.main').insertBefore(grid, $('#sidebar'));
    }
    grid.style.gridTemplateRows = `repeat(${layout.rows}, minmax(0, 1fr))`;
    grid.style.gridTemplateColumns = `repeat(${layout.cols}, minmax(0, 1fr))`;
    const have = [...grid.children];
    for (let i = have.length; i < n; i++) {
      const box = el('div', 'cell-box'), f = document.createElement('iframe');
      f.title = 'Chart ' + (i + 1);
      f.src = location.pathname + '?cell=' + i;
      box.appendChild(f);
      grid.appendChild(box);
    }
    for (let i = have.length - 1; i >= n; i--) { stopFrame(have[i].querySelector('iframe')); have[i].remove(); delete cellSym[i]; }
    $('#conn').lastElementChild.textContent = `${layout.view ? `"${layout.view}" · ` : ''}${n} charts (${layout.rows} × ${layout.cols}) · click a chart to select it`;
    gridSelect(layout.active < n ? layout.active : 0);
  }

  function openWindows() {
    const cells = [];
    for (let r = 1; r <= MAX_ROWS; r++) for (let c = 1; c <= MAX_COLS; c++) cells.push(`<button class="wp-cell" data-r="${r}" data-c="${c}" title="${r} × ${c}"></button>`);
    const body = el('div', 'form win-pick',
      `<p class="sync-line">Show several charts on one screen. Click a size, or set rows and columns. Each chart has its own symbol, timeframe and indicators; click a chart to select it, then pick a symbol from the watchlist.</p>` +
      `<div class="wp-grid" style="grid-template-columns: repeat(${MAX_COLS}, 1fr)">${cells.join('')}</div>` +
      `<div class="wp-label"></div>` +
      `<div class="wp-nums"><label>Rows <input type="number" min="1" max="${MAX_ROWS}" data-rows></label><span>×</span><label>Columns <input type="number" min="1" max="${MAX_COLS}" data-cols></label></div>` +
      `<p class="sync-line">Each chart loads its own prices, so a big grid uses more of the computer. Up to ${MAX_ROWS} rows × ${MAX_COLS} columns.</p>` +
      `<div class="f-foot"><button class="btn" data-one>Single chart</button><button class="btn primary" data-ok>Apply</button></div>`);
    openModal('Grids', body);
    const rows = $('[data-rows]', body), cols = $('[data-cols]', body);
    let pick = { r: layout.rows, c: layout.cols };
    const show = (r, c, set) => {
      if (set) { pick = { r, c }; rows.value = r; cols.value = c; }
      body.querySelectorAll('.wp-cell').forEach((b) => b.classList.toggle('on', +b.dataset.r <= r && +b.dataset.c <= c));
      $('.wp-label', body).textContent = r * c === 1 ? '1 × 1 · single chart' : `${r} × ${c} · ${r * c} charts`;
    };
    show(pick.r, pick.c, true);
    const grid = $('.wp-grid', body);
    grid.addEventListener('mouseover', (e) => { const b = e.target.closest('.wp-cell'); if (b) show(+b.dataset.r, +b.dataset.c); });
    grid.addEventListener('mouseleave', () => show(pick.r, pick.c));
    const apply = (r, c) => {
      closeModal();
      setLayout(r, c, r === layout.rows && c === layout.cols ? layout.view : null); // a new size is no longer the saved view
    };
    grid.addEventListener('click', (e) => { const b = e.target.closest('.wp-cell'); if (b) apply(+b.dataset.r, +b.dataset.c); });
    const typed = () => { pick = { r: fitRows(rows.value), c: fitCols(cols.value) }; show(pick.r, pick.c); };
    rows.oninput = typed; cols.oninput = typed;
    body.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(fitRows(rows.value), fitCols(cols.value)); } });
    $('[data-ok]', body).onclick = () => apply(fitRows(rows.value), fitCols(cols.value));
    $('[data-one]', body).onclick = () => apply(1, 1);
  }
  function setLayout(rows, cols, view) {
    layout.rows = rows; layout.cols = cols;
    if (view) layout.view = view; else delete layout.view;
    store.set('cw.layout', layout);
    applyLayout();
  }

  /* Saved views (cw.views): a named grid with every chart's setup (symbol, timeframe, chart type, indicators), so a
   * set of charts can be put back in one click. Hovering the Grids button lists them. */
  const getViews = () => { const v = store.get('cw.views', []); return Array.isArray(v) ? v.filter((x) => x && x.name && Array.isArray(x.cells)) : []; };
  const viewSyms = (v) => v.cells.map((c) => disp((c && c.symbol) || '?'));
  function saveView() {
    if (!gridOn) return;
    const n = layout.rows * layout.cols, cells = [];
    for (let i = 0; i < n; i++) cells.push(store.get('cw.cell.' + i, {}) || {});
    askName('Save this view', layout.view || viewSyms({ cells }).slice(0, 3).join(', '), 'Save', (name) => {
      const views = getViews(), old = views.find((v) => v.name.toLowerCase() === name.toLowerCase());
      const view = { id: old ? old.id : 'v' + Date.now().toString(36), name, rows: layout.rows, cols: layout.cols, cells };
      if (old) views[views.indexOf(old)] = view; else views.push(view);
      store.set('cw.views', views);
      layout.view = name;
      store.set('cw.layout', layout);
      applyLayout();
      toast(old ? `Updated the view "${name}".` : `Saved the view "${name}". Hover Grids to open it again.`);
    });
  }
  function openView(v) {
    const n = v.rows * v.cols;
    for (let i = 0; i < n; i++) store.set('cw.cell.' + i, v.cells[i] || { symbol: state.symbol });
    if ($('#grid')) { gridFrames().forEach(stopFrame); $('#grid').remove(); } // every chart reloads with the view's setup
    Object.keys(cellSym).forEach((k) => delete cellSym[k]);
    layout.active = 0;
    setLayout(v.rows, v.cols, v.name);
  }
  function deleteView(v) {
    store.set('cw.views', getViews().filter((x) => x.id !== v.id));
    if (layout.view === v.name) { delete layout.view; store.set('cw.layout', layout); applyLayout(); }
    toast(`Deleted the view "${v.name}".`);
  }

  // The hover list under the Grids button.
  let winMenu = null, winTimer = 0;
  function closeWinMenu() { clearTimeout(winTimer); if (winMenu) { winMenu.remove(); winMenu = null; } }
  function openWinMenu() {
    closeWinMenu();
    if (modalClose) return;
    const views = getViews(), btn = $('#windowsBtn'), r = btn.getBoundingClientRect();
    const m = el('div', 'win-menu');
    m.innerHTML = `<div class="wm-head">Saved views</div>` +
      (views.length ? views.map((v, i) => `<div class="wm-row${v.name === layout.view && gridOn ? ' on' : ''}" data-i="${i}">` +
        `<div class="wm-top"><span class="wm-name">${esc(v.name)}</span><span class="wm-size">${v.rows} × ${v.cols}</span>` +
        `<button class="wm-x" data-del="${i}" title="Delete this view">×</button></div>` +
        `<div class="wm-syms">${esc(viewSyms(v).join(', '))}</div></div>`).join('')
        : `<div class="wm-empty">No saved views yet. Set up a grid, then "Save this view".</div>`) +
      `<div class="wm-sep"></div>` +
      (gridOn ? `<button class="wm-act" data-save>💾 Save this view…</button>` : '') +
      `<button class="wm-act" data-pick>▦ Choose a layout…</button>` +
      (gridOn ? `<button class="wm-act" data-single>▢ Single chart</button>` : '');
    document.body.appendChild(m);
    m.style.top = r.bottom + 4 + 'px';
    m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
    m.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]'), row = e.target.closest('.wm-row');
      if (del) { e.stopPropagation(); deleteView(views[+del.dataset.del]); openWinMenu(); return; }
      closeWinMenu();
      if (row) openView(views[+row.dataset.i]);
      else if (e.target.closest('[data-save]')) saveView();
      else if (e.target.closest('[data-pick]')) openWindows();
      else if (e.target.closest('[data-single]')) setLayout(1, 1);
    });
    m.addEventListener('mouseenter', () => clearTimeout(winTimer));
    m.addEventListener('mouseleave', () => { winTimer = setTimeout(closeWinMenu, 250); });
    winMenu = m;
  }

  if (gridAllowed) {
    const wb = $('#windowsBtn');
    wb.onclick = () => { closeWinMenu(); openWindows(); };
    wb.addEventListener('mouseenter', () => { clearTimeout(winTimer); if (!winMenu) winTimer = setTimeout(openWinMenu, 150); });
    wb.addEventListener('mouseleave', () => { clearTimeout(winTimer); if (winMenu) winTimer = setTimeout(closeWinMenu, 250); });
    $('#singleBtn').onclick = () => setLayout(1, 1);
  } else {
    if ($('#windowsBtn')) $('#windowsBtn').remove();
    if ($('#singleBtn')) $('#singleBtn').remove();
  }

  /* ---------- keyboard ---------- */
  const ALT_TOOLS = {
    t: 'trend', y: 'ray', h: 'hline', j: 'hray', v: 'vline', w: 'arrow', p: 'channel',
    r: 'rect', e: 'ellipse', g: 'triangle', n: 'text', 5: 'pct', f: 'fib', m: 'measure', a: 'alert', b: 'brush', c: 'circle',
  };
  window.addEventListener('keydown', (e) => {
    if (ctxClose) { if (e.key === 'Escape') { closeCtx(); e.preventDefault(); } return; }
    if (modalClose) return;
    // A top-bar dropdown (chart type, timeframe) keeps the keyboard after it's used, and letters would change it
    // ("L" = Line): letters and digits start a ticker search instead, like anywhere else on the page.
    if (e.target.tagName === 'SELECT' && !e.ctrlKey && !e.metaKey && !e.altKey && /^[a-z0-9\/-]$/i.test(e.key)) {
      e.target.blur(); openSymbolSearch(e.key); e.preventDefault(); return;
    }
    if (e.target.closest && e.target.closest('input, select, textarea')) return;
    if (wlKeys && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      stepWatchlist(e.key === 'ArrowDown' ? 1 : -1); e.preventDefault(); return;
    }
    if (engine.handleKey(e)) { e.preventDefault(); return; }
    if (e.altKey && !e.ctrlKey && ALT_TOOLS[e.key.toLowerCase()]) { setTool(ALT_TOOLS[e.key.toLowerCase()]); e.preventDefault(); return; }
    // Typing a ticker opens symbol search; "-" starts an inverted symbol (-AAPL), "/" a Schwab future (/NQ).
    if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[a-z0-9\/-]$/i.test(e.key)) { openSymbolSearch(e.key); e.preventDefault(); }
  });

  /* ---------- clock (also drives the bar-close countdown) ---------- */
  function tick() {
    const d = new Date(), off = -d.getTimezoneOffset() / 60;
    $('#clock').textContent = `${d.toLocaleTimeString([], { hour12: false })} (UTC${off >= 0 ? '+' : ''}${off})`;
    // A full redraw each second only for the bar-close countdown (crypto, futures, perps); stock charts and the
    // main page behind the Grids view skip it (new prices redraw them anyway).
    if (!gridOn && engine.needsClock()) engine.requestRender();
    updateTitle();
  }
  setInterval(tick, 1000);

  /* ---------- boot ---------- */
  applyTheme();
  applySidebar();
  engine.setType(state.type);
  engine.setMagnet(state.magnet);
  engine.setPaneHeights(state.paneHeights);
  engine.setIndicators(state.indicators);
  applyPF();
  renderWatchlist();
  tick();
  // Waits for the (local, quick) Schwab status check first: it decides where stock prices come from (Schwab when
  // connected, else Yahoo), and a chart left on a Schwab future switches to the same contract from Yahoo (e.g.
  // /CL -> CL=F) only when there's no connection.
  // (At most 3 s: if the check answers later, onSchwabStocks switches sources then.)
  Promise.race([schwabChecked, new Promise((r) => setTimeout(r, 3000))]).then(() => {
    if (state.symbol.startsWith('SCH:') && !schwabReady) {
      const alt = symbolInfo(state.symbol).yahoo;
      if (alt) { toast(`${disp(state.symbol)} needs a Schwab connection, so this chart now shows ${alt} (same contract, ~10 min delayed).`, 'info', 9000); state.symbol = alt; }
    }
    if (!IN_CELL) DataFeed.schwabStocks.onChange = onSchwabStocks; // from now on, connecting/disconnecting switches sources
    subscribeTickers();
    if (gridAllowed && layout.rows * layout.cols > 1) applyLayout(); // the Grids view, as it was left
    else load();
  });
  if (!IN_CELL) setTimeout(askSyncChoice, 600); // only shows if this browser's settings and the saved ones need a decision
})();
