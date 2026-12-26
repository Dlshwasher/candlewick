/* Candlewick — canvas chart engine: rendering, pan/zoom, crosshair, indicators, drawing tools, alerts. */
(function (global) {
  'use strict';

  const AXIS_W = 78, TIME_H = 28, PAD_T = 12, PAD_B = 8;
  // Narrowest candle spacing (px per bar) when zooming out: under 1 px so a daily chart can show decades.
  const MIN_SPACING = 0.1;
  const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const FONT = '11px ' + FONT_FAMILY;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const EXT_COLOR = '#8e24aa'; // extended-hours price (purple, as in the reference chart)
  // How many clicks each drawing tool takes to place.
  const TOOL_POINTS = {
    hline: 1, hray: 1, vline: 1, alert: 1, text: 1, markup: 1, markdown: 1,
    trend: 2, ray: 2, xline: 2, arrow: 2, rect: 2, ellipse: 2, fib: 2, measure: 2, pct: 2, circle: 2, arrowmarker: 2,
    channel: 3, triangle: 3, rrect: 3, arc: 3, curve: 3,
    dcurve: 4,
    path: Infinity, polyline: Infinity, // click points; double-click / Enter / right-click to finish
  };
  const FREEHAND = { brush: true, highlighter: true }; // drawn by dragging
  const STYLE_KEYS = ['color', 'width', 'size', 'bg']; // style properties a tool's default can carry
  // Colours for drawings on the Point & Figure chart, which is always white whatever the theme.
  const PF_DRAW_THEME = { draw: '#2962ff', alert: '#f57c00', handleFill: '#ffffff', strong: '#101010', text: '#787b86', up: '#089981', down: '#f23645' };
  const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
  const FIB_COLORS = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86'];

  const THEMES = {
    dark: {
      bg: '#0f1117', grid: 'rgba(255,255,255,0.045)', text: '#8a90a2', strong: '#d1d4dc', border: '#262b38',
      up: '#22ab94', down: '#f23645', upVol: 'rgba(34,171,148,0.32)', downVol: 'rgba(242,54,69,0.32)',
      cross: 'rgba(209,212,220,0.5)', crossLabel: '#363c4e', line: '#2f7cf6',
      areaTop: 'rgba(47,124,246,0.35)', areaBot: 'rgba(47,124,246,0.02)', watermark: 'rgba(255,255,255,0.1)',
      draw: '#2f7cf6', alert: '#ff9800', handleFill: '#0f1117',
    },
    light: {
      bg: '#ffffff', grid: 'rgba(0,0,0,0.055)', text: '#6a6f80', strong: '#131722', border: '#e0e3eb',
      up: '#089981', down: '#f23645', upVol: 'rgba(8,153,129,0.28)', downVol: 'rgba(242,54,69,0.28)',
      cross: 'rgba(19,23,34,0.45)', crossLabel: '#131722', line: '#2962ff',
      areaTop: 'rgba(41,98,255,0.28)', areaBot: 'rgba(41,98,255,0.02)', watermark: 'rgba(0,0,0,0.1)',
      draw: '#2962ff', alert: '#f57c00', handleFill: '#ffffff',
    },
    // Flat grey "classic" scheme: blue up / red down candles, wicks a shade lighter, neutral grey volume, no grid.
    grey: {
      bg: '#d8d8d8', grid: 'rgba(0,0,0,0)', text: '#000000', strong: '#000000', border: '#787878',
      up: '#2196f3', down: '#f44336', upWick: '#5b9cf6', downWick: '#f23645', upVol: '#c8c8c8', downVol: '#c8c8c8',
      cross: 'rgba(0,0,0,0.45)', crossLabel: '#4a4a4a', line: '#2196f3',
      areaTop: 'rgba(33,150,243,0.30)', areaBot: 'rgba(33,150,243,0.02)', watermark: '#b6b6b6',
      draw: '#1565c0', alert: '#e65100', handleFill: '#d8d8d8',
    },
    // Warm parchment chart: olive-green/brick-red bodies with dark brown wicks, sienna accents.
    classic: {
      bg: '#f8f1e3', grid: 'rgba(120,80,30,0.08)', text: '#6b5a45', strong: '#2b2117', border: '#d9c8a8',
      up: '#3d7a35', down: '#b83a26', upWick: '#2b2117', downWick: '#2b2117', upVol: 'rgba(61,122,53,0.25)', downVol: 'rgba(184,58,38,0.25)',
      cross: 'rgba(43,33,23,0.45)', crossLabel: '#4a3826', line: '#a0522d',
      areaTop: 'rgba(160,82,45,0.25)', areaBot: 'rgba(160,82,45,0.02)', watermark: 'rgba(90,60,20,0.12)',
      draw: '#a0522d', alert: '#d35400', handleFill: '#f8f1e3',
    },
    // Newspaper black & white: hollow up candles, solid black down candles.
    traditional: {
      bg: '#ffffff', grid: 'rgba(0,0,0,0.08)', text: '#444444', strong: '#000000', border: '#bdbdbd',
      up: '#000000', down: '#000000', upWick: '#000000', downWick: '#000000', hollowUp: true,
      upVol: 'rgba(0,0,0,0.16)', downVol: 'rgba(0,0,0,0.38)',
      cross: 'rgba(0,0,0,0.5)', crossLabel: '#000000', line: '#000000',
      areaTop: 'rgba(0,0,0,0.14)', areaBot: 'rgba(0,0,0,0.01)', watermark: 'rgba(0,0,0,0.1)',
      draw: '#000000', alert: '#c62828', handleFill: '#ffffff',
    },
    // Modern: neutral zinc with periwinkle-blue up / amber down candles (blue vs yellow stays clear with red-green
    // color blindness) and a monochrome white accent.
    modern: {
      bg: '#27272a', grid: 'rgba(255,255,255,0.05)', text: '#a1a1aa', strong: '#fafafa', border: '#3f3f46',
      up: '#93a5ff', down: '#fbbf24', upVol: 'rgba(147,165,255,0.28)', downVol: 'rgba(251,191,36,0.26)',
      cross: 'rgba(250,250,250,0.4)', crossLabel: '#52525b', line: '#e4e4e7',
      areaTop: 'rgba(147,165,255,0.3)', areaBot: 'rgba(147,165,255,0.02)', watermark: 'rgba(255,255,255,0.06)',
      draw: '#e4e4e7', alert: '#f472b6', handleFill: '#27272a',
    },
    // Blue up / orange down: easy to tell apart with red-green color blindness.
    // Deep blue sea: one solid blue-green (no gradient), light blue up candles so they don't sink into it.
    ocean: {
      bg: '#062e45', grid: 'rgba(160,220,240,0.06)', text: '#9bb4d0', strong: '#e8f1fb', border: '#1a4a63',
      up: '#5ab8ff', down: '#ff9f43', upVol: 'rgba(90,184,255,0.28)', downVol: 'rgba(255,159,67,0.28)',
      cross: 'rgba(232,241,251,0.45)', crossLabel: '#1d5270', line: '#5ab8ff',
      areaTop: 'rgba(90,184,255,0.3)', areaBot: 'rgba(90,184,255,0.02)', watermark: 'rgba(160,210,255,0.1)',
      draw: '#7dd3fc', alert: '#ffd166', handleFill: '#062e45',
    },
    // Trading-terminal look: black, amber text, bright green/red.
    terminal: {
      bg: '#000000', grid: 'rgba(255,160,40,0.08)', text: '#ffa028', strong: '#ffb84d', border: '#3a2a10',
      up: '#00d26a', down: '#ff3b30', upVol: 'rgba(0,210,106,0.3)', downVol: 'rgba(255,59,48,0.3)',
      cross: 'rgba(255,160,40,0.55)', crossLabel: '#4a3410', line: '#ffa028',
      areaTop: 'rgba(255,160,40,0.3)', areaBot: 'rgba(255,160,40,0.02)', watermark: 'rgba(255,160,40,0.2)',
      draw: '#ffa028', alert: '#ffd60a', handleFill: '#000000',
    },
    // Sunset: a dusk sky (deep violet at the top fading to a warm ember glow at the bottom), sun-orange up candles
    // and lavender-purple down candles, coral accent. `sky` = [top, bottom] gradient behind the chart.
    sunset: {
      bg: '#331835', sky: ['#1d1032', '#4a1f33'], grid: 'rgba(255,200,170,0.07)', text: '#d9b3c7', strong: '#fbe9df', border: '#6a3460',
      up: '#ffb547', down: '#c9a7ff', upVol: 'rgba(255,181,71,0.28)', downVol: 'rgba(201,167,255,0.28)',
      cross: 'rgba(251,233,223,0.45)', crossLabel: '#5e2c5a', line: '#ff8a65',
      areaTop: 'rgba(255,138,101,0.32)', areaBot: 'rgba(255,138,101,0.02)', watermark: 'rgba(255,200,170,0.1)',
      draw: '#ff8a65', alert: '#7ee0ff', handleFill: '#331835',
    },
    // Neon sign: deep ultraviolet with electric lime up / pink-red down candles and cyan accents.
    neon: {
      bg: '#34107a', grid: 'rgba(0,229,255,0.08)', text: '#bfb0ec', strong: '#f4ecff', border: '#5a2bb0',
      up: '#c6ff00', down: '#ff5c7a', upVol: 'rgba(198,255,0,0.22)', downVol: 'rgba(255,92,122,0.25)',
      cross: 'rgba(242,233,255,0.45)', crossLabel: '#5e30b8', line: '#00e5ff',
      areaTop: 'rgba(0,229,255,0.32)', areaBot: 'rgba(0,229,255,0.02)', watermark: 'rgba(0,229,255,0.12)',
      draw: '#00e5ff', alert: '#ff9e00', handleFill: '#34107a',
    },
  };

  /* Custom theme: the user picks five colors ({bg, text, accent, up, down}, kept in the app's colors.custom) and
   * everything else (grid, labels, crosshair, volume, area fill) is worked out from them. */
  const CUSTOM_DEFAULT = { bg: '#1b2030', text: '#d6dae4', accent: '#4f8cff', up: '#26a69a', down: '#ef5350' };
  const hexRgb = (h) => {
    let s = String(h || '').replace('#', '');
    if (s.length === 3) s = s.split('').map((c) => c + c).join('');
    const n = parseInt(s, 16);
    return s.length === 6 && !isNaN(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : null;
  };
  const mixHex = (a, b, t) => { // a → b by t (0..1)
    const x = hexRgb(a), y = hexRgb(b);
    if (!x || !y) return a;
    return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
  };
  const rgbaHex = (h, a) => { const x = hexRgb(h) || [128, 128, 128]; return `rgba(${x[0]},${x[1]},${x[2]},${a})`; };
  const isDarkHex = (h) => { const x = hexRgb(h) || [0, 0, 0]; return 0.299 * x[0] + 0.587 * x[1] + 0.114 * x[2] < 140; };
  function customTheme(c) {
    c = { ...CUSTOM_DEFAULT, ...(c || {}) };
    const dark = isDarkHex(c.bg);
    return {
      bg: c.bg, grid: rgbaHex(c.text, 0.07), text: mixHex(c.text, c.bg, 0.35), strong: c.text, border: mixHex(c.bg, c.text, 0.18),
      up: c.up, down: c.down, upVol: rgbaHex(c.up, 0.28), downVol: rgbaHex(c.down, 0.28),
      cross: rgbaHex(c.text, 0.45), crossLabel: dark ? mixHex(c.bg, c.text, 0.25) : mixHex(c.text, c.bg, 0.1), line: c.accent,
      areaTop: rgbaHex(c.accent, 0.3), areaBot: rgbaHex(c.accent, 0.02), watermark: rgbaHex(c.text, 0.1),
      draw: c.accent, alert: '#ff9800', handleFill: c.bg,
    };
  }
  THEMES.custom = customTheme();

  const ICON = {
    eye: '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><path d="M10.6 5.24L10.59 2.61L13.41 2.61L13.4 5.24A6.9 6.9 0 0 1 15.79 6.23L17.64 4.36L19.64 6.36L17.77 8.21A6.9 6.9 0 0 1 18.76 10.6L21.39 10.59L21.39 13.41L18.76 13.4A6.9 6.9 0 0 1 17.77 15.79L19.64 17.64L17.64 19.64L15.79 17.77A6.9 6.9 0 0 1 13.4 18.76L13.41 21.39L10.59 21.39L10.6 18.76A6.9 6.9 0 0 1 8.21 17.77L6.36 19.64L4.36 17.64L6.23 15.79A6.9 6.9 0 0 1 5.24 13.4L2.61 13.41L2.61 10.59L5.24 10.6A6.9 6.9 0 0 1 6.23 8.21L4.36 6.36L6.36 4.36L8.21 6.23A6.9 6.9 0 0 1 10.6 5.24Z"/><circle cx="12" cy="12" r="2.8"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  };

  /* ---------- helpers ---------- */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pad2 = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function hexA(hex, a) {
    if (!hex || hex[0] !== '#') return hex;
    let h = hex.slice(1);
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  // Is point p inside the polygon (array of {x, y})? Ray casting.
  function inPolygon(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  // Darken a #rrggbb color by `amt` (0..1) toward black.
  function shade(hex, amt) {
    if (!hex || hex[0] !== '#' || hex.length !== 7) return hex;
    const n = parseInt(hex.slice(1), 16), f = (v) => Math.round(v * (1 - amt));
    return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }
  function distSeg(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
    const t = L ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / L, 0, 1) : 0;
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }
  const nf = {};
  function fmtNum(v, d) {
    if (!Number.isFinite(v)) return '—';
    d = clamp(d | 0, 0, 10);
    if (!nf[d]) nf[d] = new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
    return nf[d].format(v);
  }
  function fmtVol(v) {
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(2) + 'K';
    return v.toFixed(a < 10 ? 2 : 0);
  }
  function fmtAuto(v) {
    const a = Math.abs(v);
    if (v === 0) return '0';
    return fmtNum(v, a >= 10 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 4 : 6);
  }
  function precisionFor(p) {
    p = Math.abs(p); // inverted charts ("-AAPL") have negative prices
    if (!Number.isFinite(p) || p <= 0) return 2;
    if (p >= 10) return 2;
    if (p >= 1) return 4;
    return Math.min(8, Math.ceil(-Math.log10(p)) + 4);
  }
  function niceStep(raw) {
    if (!(raw > 0)) return 1;
    const p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }
  const stepDecimals = (step) => clamp(Math.ceil(-Math.log10(step) - 1e-9), 0, 10);
  function fmtDur(ms) {
    const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5), m = Math.floor((ms % 36e5) / 6e4);
    return [d && d + 'd', h && h + 'h', m && m + 'm'].filter(Boolean).join(' ') || '0m';
  }
  function heikin(c) {
    const out = new Array(c.length);
    for (let i = 0; i < c.length; i++) {
      const k = c[i];
      const cl = (k.o + k.h + k.l + k.c) / 4;
      const op = i ? (out[i - 1].o + out[i - 1].c) / 2 : (k.o + k.c) / 2;
      out[i] = { t: k.t, o: op, c: cl, h: Math.max(k.h, op, cl), l: Math.min(k.l, op, cl), v: k.v };
    }
    return out;
  }
  let uidSeq = 0;
  const newId = () => Date.now().toString(36) + (uidSeq++).toString(36);

  // Dates under circled breadth thrusts ("Apr 24, 2025"); bar times are UTC days.
  const GUIDE_DATE = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });

  class ChartEngine {
    constructor(el, cb = {}) {
      this.el = el;
      this.cb = cb;
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'chart-canvas';
      el.appendChild(this.canvas);
      this.ctx = this.canvas.getContext('2d');
      // Transparent canvas on top for what only follows the pointer (crosshair and its axis labels), so a plain
      // mouse move repaints just this layer. Input still goes to the main canvas (pointer-events: none).
      this.ocanvas = document.createElement('canvas');
      this.ocanvas.className = 'chart-canvas-top';
      this.ocanvas.style.cssText = 'position:absolute;left:0;top:0;display:block;pointer-events:none;';
      el.appendChild(this.ocanvas);
      this.octx = this.ocanvas.getContext('2d');
      this._oraf = 0;
      this._rect = null;   // cached canvas getBoundingClientRect for _pos
      this._gen = 0;       // bumped on every full render; the legend is rebuilt when it or the bar under the pointer changes
      this._legendKey = '';
      this.legendEl = document.createElement('div');
      this.legendMin = innerWidth <= 700; // phones: indicator list folded away (tap the symbol name to open it)
      this.legendEl.className = 'legend' + (this.legendMin ? ' min' : '');
      el.appendChild(this.legendEl);
      this.overlayEl = document.createElement('div');
      this.overlayEl.className = 'chart-overlay';
      el.appendChild(this.overlayEl);
      this.paneLegendEls = [];

      this.candles = [];
      this.view = [];
      this.intervalMs = 3600e3;
      this.spacing = 8;
      this.right = 0;
      this.type = 'candles';
      this.indicators = [];
      this._textBoxes = new WeakMap(); // text drawing -> on-screen box, for hit-testing
      this.seriesData = {};            // indicator uid -> external series (implied volatility)
      this.mode = 'chart';             // 'chart' or 'pf' (Point & Figure)
      this.pfOpts = { reversal: 3, method: 'hl' };
      this.pfView = { offset: 0, bs: null }; // P&F: columns scrolled back from the latest, box size (null = auto)
      this.quick = null;               // Shift+drag quick measurement (not saved)
      this.paneFrac = {}; // indicator uid -> pane height as a fraction of the chart height (when resized)
      this.profileData = {};
      this.drawings = [];
      this.tool = 'cursor';
      this.magnet = true;
      this.selected = null;
      this.hover = null;
      this.draft = null;
      this.drag = null;
      this.mouse = null;
      this.autoScale = true;
      this.manual = null;
      this.theme = THEMES.dark;
      this.themeName = 'dark';
      this.overrides = {};
      this.opts = { volume: true, grid: true, watermark: true, lastLine: true, countdown: true };
      this.precision = 2;
      this.info = { symbol: '', name: '', interval: '', source: '' };
      this.w = 0; this.h = 0; this.dpr = 1;
      this.panes = [];
      this.plotW = 0; this.bottom = 0;
      this.plotL = 0;    // left edge of the drawing area (the P&F grid starts further right)
      this._pfMap = null; // P&F: the grid's column/price mapping from the last P&F render (drawings use it)
      this._raf = 0;

      this._buildLegend();
      this._bind();
      new ResizeObserver(() => this.resize()).observe(el);
      this.resize();
    }

    /* ================= public API ================= */
    setInfo(info) { this.info = { ...this.info, ...info }; this._legendTitle(); this.requestRender(); }
    /* Reference lines and signal days on the main chart (the breadth thrust charts): {levels: [{v, kind, name}],
     * marks: [{t, kind}]}; kind 0 = bullish (theme up colour), 1 = bearish (theme down colour). null clears. */
    setGuides(g) { this.guides = g || null; this.requestRender(); }
    setTheme(name) { this.themeName = THEMES[name] ? name : 'dark'; this._applyTheme(); }

    /* Color overrides on top of the theme ({bg, up, down, upWick, downWick}) plus display options. */
    setAppearance(overrides, opts) {
      this.overrides = { ...(overrides || {}) };
      this.opts = { ...this.opts, ...(opts || {}) };
      this._applyTheme();
    }

    // Chart background: the theme's color, or its sky gradient (top to bottom of the whole chart).
    _bgFill() {
      const T = this.theme;
      if (!T.sky) return T.bg;
      const g = this.ctx.createLinearGradient(0, 0, 0, this.h || 1);
      g.addColorStop(0, T.sky[0]); g.addColorStop(1, T.sky[1]);
      return g;
    }

    _applyTheme() {
      const o = this.overrides, T = this.themeName === 'custom' ? customTheme(o) : { ...THEMES[this.themeName] };
      if (o.up) { T.up = o.up; T.upWick = o.up; }
      if (o.down) { T.down = o.down; T.downWick = o.down; }
      if (o.upWick) T.upWick = o.upWick;
      if (o.downWick) T.downWick = o.downWick;
      if (o.bg) { T.bg = o.bg; T.handleFill = o.bg; delete T.sky; } // a picked background replaces a sky gradient
      this.theme = T;
      this.requestRender();
    }

    // Extended-hours price ({ price, label: 'Pre-market' | 'After hours' | 'Overnight' }) or null to hide.
    setExtended(ext) {
      const same = (a, b) => (!a && !b) || (a && b && a.price === b.price && a.label === b.label);
      if (same(this.ext, ext)) return;
      this.ext = ext || null;
      this.requestRender();
    }

    setPaneHeights(map) { this.paneFrac = { ...(map || {}) }; this.requestRender(); }

    /* ---------- Point & Figure mode ---------- */
    setMode(mode) {
      const next = mode === 'pf' ? 'pf' : 'chart';
      if (next !== this.mode) { if (this.draft) this._cancelDraft(); this.selected = null; this.hover = null; this.quick = null; }
      this.mode = next;
      const show = this.mode === 'chart' ? '' : 'none'; // legends belong to the candle chart
      this.legendEl.style.display = show;
      this.paneLegendEls.forEach((e) => { e.style.display = show; });
      this._cursor();
      this.requestRender();
    }
    setPF(opts) { this.pfOpts = { ...this.pfOpts, ...opts }; this._pfKey = null; this.requestRender(); }

    _pfModel() {
      const c = this.candles, n = c.length;
      if (!n || !global.PnF) return null;
      const l = c[n - 1], key = `${n}|${c[0].t}|${l.t}|${l.h}|${l.l}|${l.c}|${this.pfOpts.reversal}|${this.pfOpts.method}|${this.pfOpts.scale}`;
      if (key !== this._pfKey) { this._pfKey = key; this._pfM = global.PnF.build(c, this.pfOpts); }
      return this._pfM;
    }

    // StockCharts-style P&F: white background, light grey box grid, black X/O, crimson month markers,
    // green latest box, price labels on both axes, 2-digit years under the columns where a year starts.
    _renderPF() {
      const ctx = this.ctx, W = this.w, H = this.h;
      const INK = '#101010', GRID = '#c0c0c0', MARK = '#a0083c', GREEN = '#10b010';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);
      const m = this._pfModel(), c = this.candles, n = c.length;
      this._pfMap = null;
      // Narrow screens (phones): prices on the right only, so the boxes get the width.
      const narrow = W < 600;
      const HEAD = this._pfHeader(m), LEFT = narrow ? 8 : 66, RIGHT = narrow ? 64 : 86, BOTTOM = 22;
      if (!m || !m.cols.length) {
        ctx.fillStyle = '#404040'; ctx.font = '13px Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const msg = n ? 'Not enough price movement yet for a Point & Figure chart at this box size.' : 'Loading…';
        if (narrow && n) { ctx.fillText('Not enough price movement yet', W / 2, H / 2 - 9); ctx.fillText('at this box size.', W / 2, H / 2 + 9); }
        else ctx.fillText(msg, W / 2, H / 2);
        return;
      }
      const x0 = LEFT, x1 = W - RIGHT, cols = m.cols, L = m.levels, avail = H - BOTTOM - HEAD;
      let bs = this.pfView.bs;
      if (!bs) {
        let lo = Infinity, hi = -Infinity;
        for (const col of cols) { lo = Math.min(lo, col.bot); hi = Math.max(hi, col.top); }
        // StockCharts-sized boxes (~11×12 px) by default (a little bigger on a phone, for fingers and eyes);
        // bigger still if everything fits. Scroll/pinch to zoom, drag for history.
        bs = clamp(Math.min((x1 - x0) / (cols.length + 4), avail / (hi - lo + 5)), 11.2, 16);
        if (narrow) {
          // Phone: the biggest boxes (up to 20 px, and at least ~15 columns across) for which the most recent
          // columns that fit across also fit top to bottom.
          for (let b = clamp(Math.floor((x1 - x0) / 18), 13, 20); b >= 13; b -= 0.5) {
            const k0 = Math.max(0, cols.length - Math.max(1, Math.floor((x1 - x0) / b) - 3));
            let a = Infinity, z = -Infinity;
            for (let k = k0; k < cols.length; k++) { a = Math.min(a, cols[k].bot); z = Math.max(z, cols[k].top); }
            bs = b;
            if ((z - a + 5) * b * 1.07 <= avail) break;
          }
        }
      }
      this._pfBs = bs;
      const last = c[n - 1], priceIdx = m.indexAtOrBelow(last.c);
      // Which columns and price rows show at box width w.
      const fit = (w) => {
        const shown = Math.max(1, Math.floor((x1 - x0) / w) - 3); // keep a couple of empty columns at the right
        this.pfView.offset = clamp(this.pfView.offset, 0, Math.max(0, cols.length - shown));
        const start = Math.max(0, cols.length - shown - this.pfView.offset), end = Math.min(cols.length, start + shown);
        let minI = Infinity, maxI = -Infinity;
        for (let k = start; k < end; k++) { minI = Math.min(minI, cols[k].bot); maxI = Math.max(maxI, cols[k].top); }
        if (this.pfView.offset === 0) { minI = Math.min(minI, priceIdx); maxI = Math.max(maxI, priceIdx); }
        minI = Math.max(0, minI - 2); maxI = Math.min(L.length - 2, maxI + 2);
        return { start, end, minI, maxI, rows: maxI - minI + 1 };
      };
      let bw = bs, win = fit(bw), bh = Math.min(bw * 1.07, avail / win.rows);
      // Short screens (a phone held sideways): rather than squeezing the rows into wide, flat boxes, keep the boxes
      // square and, if the price range is too tall for the screen, show part of it (drag up/down for the rest).
      let clipped = false;
      if (bh < bw * 0.95) {
        if (!this.pfView.bs) {
          // Auto size: the biggest square boxes (10–20 px) for which the columns that fit across also fit top to bottom;
          // if none do, standard 11 px boxes.
          let found = false;
          for (let s = 20; s >= 10; s -= 0.5) { win = fit(s); if (win.rows * s * 1.07 <= avail) { bw = s; found = true; break; } }
          if (!found) { bw = 11.2; win = fit(bw); }
        }
        bh = bw * 1.07;
        clipped = win.rows * bh > avail;
      }
      if (!clipped) this.pfView.vOff = 0;
      let { minI, maxI, rows } = win;
      if (clipped) {
        // Too many price rows for the height: show the rows that fit, centered on the latest price (or on the
        // columns in view when scrolled back); drag up/down to see higher or lower prices.
        const fitRows = Math.max(3, Math.floor(avail / bh));
        const center = this.pfView.offset === 0 ? priceIdx : Math.round((win.minI + win.maxI) / 2);
        const lo = clamp(center - Math.floor(fitRows / 2) + Math.round(this.pfView.vOff || 0), win.minI, win.maxI - fitRows + 1);
        this.pfView.vOff = lo - (center - Math.floor(fitRows / 2));
        minI = lo; maxI = lo + fitRows - 1; rows = fitRows;
      }
      const { start, end } = win;
      this._pfBw = bw;
      this._pfBh = bh;
      // The grid hangs from just under the header (any spare room ends up below it, not above).
      const top = HEAD, y1 = top + rows * bh;
      const rowY = (i) => y1 - (i - minI + 1) * bh;      // top edge of box row i
      const colX = (k) => x0 + (k - start + 1) * bw;     // one empty column at the left

      // grid
      ctx.strokeStyle = GRID; ctx.lineWidth = 1; ctx.beginPath();
      for (let x = x0; x <= x1 + 0.5; x += bw) { const xx = Math.round(x) + 0.5; ctx.moveTo(xx, top); ctx.lineTo(xx, y1); }
      for (let i = 0; i <= rows; i++) { const yy = Math.round(y1 - i * bh) + 0.5; ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); }
      ctx.stroke();

      // X / O columns
      const lastCol = cols[cols.length - 1], lastIdx = lastCol.dir === 'X' ? lastCol.top : lastCol.bot;
      const px = Math.max(1.5, bw * 0.16), py = Math.max(1.5, bh * 0.16);
      ctx.lineWidth = bs >= 12 ? 1.25 : 1;
      for (let k = start; k < end; k++) {
        const col = cols[k], x = colX(k);
        for (const [i, mark] of col.boxes) {
          if (i < minI || i > maxI) continue;
          const y = rowY(i), green = col === lastCol && i === lastIdx;
          if (mark) {
            ctx.fillStyle = green ? GREEN : MARK;
            ctx.font = `italic ${Math.max(8, Math.round(bh * 0.86))}px Arial, sans-serif`;
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(mark, x + bw / 2, y + bh / 2 + 0.5);
            continue;
          }
          ctx.strokeStyle = green ? GREEN : INK;
          ctx.beginPath();
          if (col.dir === 'X') {
            ctx.moveTo(x + px, y + py); ctx.lineTo(x + bw - px, y + bh - py);
            ctx.moveTo(x + bw - px, y + py); ctx.lineTo(x + px, y + bh - py);
          } else {
            ctx.ellipse(x + bw / 2, y + bh / 2, Math.max(1, bw / 2 - px), Math.max(1, bh / 2 - py), 0, 0, Math.PI * 2);
          }
          ctx.stroke();
        }
        if (col.year) {
          ctx.fillStyle = '#000'; ctx.font = '10px Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
          ctx.fillText(col.year, x + bw / 2, y1 + 6);
        }
      }

      // Drawings made on the P&F chart (d.pf). They keep real dates and prices: a date maps to its column (and a
      // fraction of the way to the next column's start date), a price to its box row (a fraction of the way up the
      // box), so they stay put as new columns form and follow the boxes when the box size or reversal changes.
      // The drawing code works on this through x()/idxAt()/timeToIndex()/indexToTime() and a stand-in price pane.
      {
        const nC = cols.length, first = cols[0].startT, lastT = cols[nC - 1].startT;
        const D = nC > 1 && lastT > first ? (lastT - first) / (nC - 1) : this.intervalMs || 864e5; // time per column beyond the ends
        const rowOf = (p) => {
          let a = 0, b = L.length - 2;
          while (a < b) { const mid = (a + b + 1) >> 1; if (L[mid] <= p) a = mid; else b = mid - 1; }
          return a + (p - L[a]) / (L[a + 1] - L[a]);
        };
        const priceOf = (r) => { const i = clamp(Math.floor(r), 0, L.length - 2); return L[i] + (r - i) * (L[i + 1] - L[i]); };
        this._pfMap = { cols, start, x0, x1, top, y1, bw, bh, D, rowOf, priceOf };
        const pane = {
          kind: 'main', top, h: y1 - top, min: priceOf(minI), max: priceOf(maxI + 1), ticks: [],
          y: (p) => y1 - (rowOf(p) - minI) * bh,
          v: (y) => priceOf(minI + (y1 - y) / bh),
        };
        pane.ppx = (pane.max - pane.min) / Math.max(1, y1 - top);
        this.panes = [pane];
        this.plotL = x0; this.plotW = x1; this.bottom = y1;
        const T0 = this.theme;
        this.theme = { ...T0, ...PF_DRAW_THEME }; // the P&F chart is always black on white
        ctx.save();
        ctx.beginPath(); ctx.rect(x0, top, x1 - x0, y1 - top); ctx.clip();
        try { this._drawDrawings(pane); } finally { this.theme = T0; ctx.restore(); }
      }

      // price labels on both axes (every row when there's room), current price row in crimson
      const dec = (p) => (m.pct ? this.precision : Math.max(2, stepDecimals(global.PnF.boxAt(p))));
      const every = bh >= 9.5 ? 1 : bh >= 5 ? 2 : 5;
      const priceY = (() => {
        const lo = L[priceIdx], hi = L[priceIdx + 1] || lo + global.PnF.boxAt(lo);
        return rowY(priceIdx) + bh - ((last.c - lo) / (hi - lo)) * bh;
      })();
      ctx.font = `${bh >= 11 ? 10 : 9}px Arial, sans-serif`;
      ctx.textBaseline = 'middle';
      for (let i = minI; i <= maxI; i++) {
        if ((i - minI) % every && i !== priceIdx) continue;
        const y = rowY(i) + bh / 2, txt = L[i].toFixed(dec(L[i]));
        ctx.fillStyle = i === priceIdx ? MARK : '#000';
        if (!narrow) { ctx.textAlign = 'right'; ctx.fillText(txt, x0 - 3, y); }
        if (Math.abs(y - priceY) >= bh) { ctx.fillStyle = '#000'; ctx.textAlign = 'left'; ctx.fillText(txt, x1 + 3, y); }
      }
      if (this.pfView.offset === 0 && priceY >= top && priceY <= y1) {
        ctx.fillStyle = MARK; ctx.textAlign = 'left';
        ctx.fillText('<<' + last.c.toFixed(dec(last.c)), x1 + 3, priceY);
      }
      // frame
      ctx.strokeStyle = '#a0a0a0'; ctx.strokeRect(Math.round(x0) + 0.5, Math.round(top) + 0.5, Math.round(x1 - x0), Math.round(y1 - top));
    }

    _pfHeader(m) {
      const ctx = this.ctx, c = this.candles, n = c.length, i = this.info;
      const MON3 = MON, d2 = (t) => { const d = this._date(t); return `${pad2(d.getDate())}-${MON3[d.getMonth()]}-${d.getFullYear()}`; };
      const words = { '1D': 'daily', '1W': 'weekly', '1H': 'hourly', '4H': '4-hour' };
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      // Every line wraps at the chart's width, so the header fits a phone; returns where the grid can start.
      const maxX = this.w - 10;
      let y = 16;
      const write = (txt, font, color, x, lineH) => { // word-wrapped text starting at x; returns the x after it
        ctx.font = font; ctx.fillStyle = color;
        let line = '';
        for (const w of String(txt).split(' ')) {
          const t = line ? line + ' ' + w : w;
          if (line && x + ctx.measureText(t).width > maxX) { ctx.fillText(line, x, y); y += lineH; x = 10; line = w; } else line = t;
        }
        ctx.fillText(line, x, y);
        return x + ctx.measureText(line).width;
      };
      const fits = (txt, font, x) => { ctx.font = font; return x + ctx.measureText(txt).width <= maxX; };
      let x = write(i.symbol || '', 'bold 14px Arial, sans-serif', '#000', 10, 17) + 8;
      if (i.name) {
        ctx.font = '12px Arial, sans-serif';
        let nm = i.name;
        while (nm.length > 4 && x + ctx.measureText(nm).width > maxX) nm = nm.slice(0, -2).trimEnd() + '…';
        if (x + ctx.measureText(nm).width <= maxX) { ctx.fillStyle = '#000'; ctx.fillText(nm, x, y); }
      }
      y += 16;
      if (n) {
        const l = c[n - 1], prev = n > 1 ? c[n - 2].c : l.o, ch = l.c - prev, f = (v) => fmtNum(v, this.precision).replace(/,/g, '');
        const t = new Date(l.t);
        // Daily/weekly bars are stamped with the session open, so show just the date for those.
        const when = this.intervalMs >= 864e5 ? d2(l.t) : `${d2(l.t)}, ${pad2(t.getHours())}:${pad2(t.getMinutes())}`;
        write(`${when}, ${words[i.interval] || i.interval}, O: ${f(l.o)}, H: ${f(l.h)}, L: ${f(l.l)}, C: ${f(l.c)}, V: ${Math.round(l.v)}, Chg: ${ch >= 0 ? '+' : ''}${f(ch)} (${prev ? ((ch / Math.abs(prev)) * 100).toFixed(2) : '0.00'}%)`,
          '11px Arial, sans-serif', '#404040', 10, 14);
        y += 18;
      }
      x = write('P&F Pattern', 'bold 14px Arial, sans-serif', '#00aa00', 10, 17) + 8;
      const sig = m && m.lastSignal, sigText = sig ? `${sig.name} on ${d2(sig.t)}` : 'No breakout signal in this data';
      if (!fits(sigText, '12px Arial, sans-serif', x)) { y += 16; x = 10; }
      write(sigText, '12px Arial, sans-serif', '#000', x, 15);
      y += 15;
      const pct = Number(this.pfOpts.scale) > 0 ? Number(this.pfOpts.scale) : 0;
      const few = m && m.cols.length < 12 && !pct ? ' (few columns at this price: try Percent scaling)' : '';
      write(`Scaling: ${pct ? `Percent [${pct}%, Reversal: ${this.pfOpts.reversal}]` : `Traditional [Reversal: ${this.pfOpts.reversal}]`}${this.pfOpts.method === 'close' ? ' · Close only' : ''}${few}`,
        '11px Arial, sans-serif', '#404040', 10, 14);
      return y + 9;
    }

    // The bottom pane whose top edge (the divider above it) is under the pointer, if any.
    _dividerAt(p) {
      if (!p || p.x >= this.plotW) return null;
      return this.panes.slice(1).find((pane) => Math.abs(p.y - pane.top) <= 4) || null;
    }

    // Per-tool defaults for new drawings: { trend: { color, width }, hline: {...}, ... }
    setDrawingDefaults(map) { this.drawDefaults = map || {}; }

    // Drawings made on the P&F chart carry pf: 1 and show only there; the others show only on the candle chart.
    _vis(d) { return !!d.pf === (this.mode === 'pf'); }
    visibleDrawings() { return this.drawings.filter((d) => this._vis(d)); }

    _newDrawing(type, points) {
      const d = { id: newId(), type, points };
      if (this.mode === 'pf') d.pf = 1;
      const df = (this.drawDefaults || {})[type] || {};
      for (const k of STYLE_KEYS) if (df[k] != null) d[k] = df[k];
      return d;
    }

    /* ---------- clone / copy / paste ---------- */
    // A copy shifted a few bars to the right so it doesn't sit exactly on top of the original.
    _duplicate(src, shiftBars) {
      const d = JSON.parse(JSON.stringify(src));
      d.id = newId();
      delete d.triggered;
      if (this.mode === 'pf') d.pf = 1; else delete d.pf; // a pasted drawing lands on the chart it's pasted on
      d.points = d.points.map((q) => ({ t: this.indexToTime(this.timeToIndex(q.t) + shiftBars), p: q.p }));
      this.drawings.push(d);
      this.selected = d;
      this._commit();
      this.requestRender();
      return d;
    }
    cloneDrawing(d) { return this._duplicate(d, 3); }
    copyDrawing(d) { this.clipboard = JSON.parse(JSON.stringify(d)); this.pasteCount = 0; }
    hasClipboard() { return !!this.clipboard; }
    pasteDrawing() {
      if (!this.clipboard) return null;
      this.pasteCount = (this.pasteCount || 0) + 1;
      return this._duplicate(this.clipboard, 3 * this.pasteCount); // repeated pastes fan out instead of stacking
    }

    // Change a drawing's look ({ color?, width? }) and save it.
    setDrawingStyle(d, style) {
      Object.assign(d, style);
      this._commit();
      this.requestRender();
    }

    addDrawing(type, pt) {
      const d = this._newDrawing(type, [pt]);
      this.drawings.push(d);
      this.selected = d;
      this._commit();
      this.requestRender();
      return d;
    }

    removeDrawing(d) {
      this.drawings = this.drawings.filter((x) => x !== d);
      if (this.selected === d) this.selected = null;
      if (this.hover === d) this.hover = null;
      this._commit();
      this.requestRender();
    }

    setDrawingColor(d, color) {
      d.color = color;
      this._commit();
      this.requestRender();
    }

    defaultDrawingColor(d) { return this._color(d); }
    setType(t) { this.type = t; this._recalcView(); this.requestRender(); }
    setMagnet(on) { this.magnet = !!on; }
    setAutoScale(on) { this.autoScale = !!on; if (on) this.manual = null; this.requestRender(); }
    setTool(t) {
      if (this.draft) this._cancelDraft();
      this.tool = t;
      this.selected = null;
      this._cursor();
      this.requestRender();
    }

    setStatus(html, kind) {
      if (!html) { this.overlayEl.className = 'chart-overlay'; this.overlayEl.innerHTML = ''; return; }
      this.overlayEl.className = 'chart-overlay show';
      this.overlayEl.innerHTML = kind === 'error'
        ? `<div class="ov-box err">${html}</div>`
        : `<div class="ov-box"><span class="spinner"></span>${html}</div>`;
    }

    setData(candles, intervalMs) {
      this.candles = candles.slice();
      this.intervalMs = intervalMs;
      this.manual = null;
      this.autoScale = true;
      if (this.cb.onAutoScale) this.cb.onAutoScale(true);
      this.precision = precisionFor(candles.length ? candles[candles.length - 1].c : 1);
      this._recalcView();
      this._recalcIndicators();
      this.resetView();
    }

    prepend(older) {
      if (!this.candles.length) return 0;
      const first = this.candles[0].t;
      const add = older.filter((c) => c.t < first);
      if (!add.length) return 0;
      this.candles = add.concat(this.candles);
      this.right += add.length;
      this._recalcView();
      this._recalcIndicators();
      this.requestRender();
      return add.length;
    }

    update(bar) {
      const n = this.candles.length;
      if (!n) return;
      const last = this.candles[n - 1];
      const prevClose = last.c;
      if (bar.t === last.t) this.candles[n - 1] = bar;
      else if (bar.t > last.t) {
        const following = this.right >= n - 1; // keep the newest bar in view
        this.candles.push(bar);
        if (following) this.right += 1;
      } else {
        // A correction to a recent bar (a feed re-reading its last few bars): replace it in place.
        let i = n - 2;
        while (i >= 0 && i >= n - 60 && this.candles[i].t > bar.t) i--;
        if (i < 0 || i < n - 60 || this.candles[i].t !== bar.t) return;
        this.candles[i] = bar;
        this._recalcView();
        this._recalcIndicators();
        this.requestRender();
        return;
      }
      this._checkAlerts(prevClose, bar.c);
      this._recalcView();
      this._recalcIndicators();
      this.requestRender();
    }

    setIndicators(list) {
      this.indicators = list.map((i) => ({ ...i }));
      this._recalcIndicators();
      this._buildLegend();
      this.requestRender();
    }

    setDrawings(list) {
      this.drawings = Array.isArray(list) ? list : [];
      this.selected = null;
      this.draft = null;
      this.requestRender();
    }

    clearDrawings() { // the ones on the chart in view (candles or P&F)
      this.drawings = this.drawings.filter((d) => !this._vis(d));
      this.selected = null;
      this.draft = null;
      this._commit();
      this.requestRender();
    }

    resetView() {
      const n = this.candles.length;
      this.spacing = clamp(this.spacing || 8, 2, 40);
      // Leave empty space after the last candle; with a volume profile showing, enough to fit it there.
      let margin = 6;
      const vp = this.indicators.find((i) => Indicators.DEFS[i.id].profile && !i.hidden);
      if (vp) {
        const plotW = Math.max(10, this.w - this._axisWidth());
        margin = Math.max(6, (plotW * (Number(vp.params.width) || 15) / 100 + 2 * this.spacing + 30) / this.spacing);
      }
      this.right = n - 1 + margin;
      this.requestRender();
    }

    // Scrolls so the bar at time t sits in the middle of the chart (e.g. a breadth thrust picked in the side panel).
    showTime(t) {
      if (!this.candles.length) return;
      this.right = Math.round(this.timeToIndex(t)) + this.plotW / this.spacing / 2;
      this._clampRight(); this._needHistory(); this.requestRender();
    }
    pan(bars) { this.right += bars; this._clampRight(); this._needHistory(); this.requestRender(); }
    zoom(f) { this._zoomAt(this.plotW, f); this.requestRender(); }

    snapshot() {
      this.render();
      const c = document.createElement('canvas');
      c.width = this.canvas.width; c.height = this.canvas.height;
      const x = c.getContext('2d');
      x.drawImage(this.canvas, 0, 0);
      if (this.mode === 'pf') return c.toDataURL('image/png'); // the P&F chart has its own header with symbol and prices
      x.scale(this.dpr, this.dpr);
      x.fillStyle = this.theme.strong;
      x.textBaseline = 'top';
      x.font = '600 14px ' + FONT_FAMILY;
      x.fillText(`${this.info.symbol} · ${this.info.interval} · ${this.info.source}`, 10, 8);
      const last = this.candles[this.candles.length - 1];
      if (last) {
        x.font = FONT;
        x.fillStyle = this.theme.text;
        const f = (v) => fmtNum(v, this.precision);
        x.fillText(`O ${f(last.o)}  H ${f(last.h)}  L ${f(last.l)}  C ${f(last.c)}   ${new Date().toLocaleString()}`, 10, 28);
      }
      return c.toDataURL('image/png');
    }

    handleKey(e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'c' || e.key === 'C') && this.selected) {
        this.copyDrawing(this.selected);
        if (this.cb.onCopied) this.cb.onCopied(this.selected);
        return true;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'v' || e.key === 'V') && this.clipboard) {
        this.pasteDrawing();
        return true;
      }
      if ((e.key === 'Enter' || e.key === 'Escape') && this._isMultiDraft()) { this._finishMulti(); return true; }
      if (e.key === 'Escape') {
        if (this.quick) { this.quick = null; this.quickPending = false; this.requestRender(); return true; }
        if (this.draft) { this._cancelDraft(); return true; }
        if (this.tool !== 'cursor') { this.setTool('cursor'); if (this.cb.onToolChange) this.cb.onToolChange('cursor'); return true; }
        if (this.selected) { this.selected = null; this.requestRender(); return true; }
        return false;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) {
        this.drawings = this.drawings.filter((d) => d !== this.selected);
        this.selected = null;
        this._commit();
        this.requestRender();
        return true;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { this.pan(e.key === 'ArrowLeft' ? -5 : 5); return true; }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { this.zoom(e.key === 'ArrowUp' ? 1.15 : 1 / 1.15); return true; }
      return false;
    }

    // Whether the chart shows the bar-close countdown (the only thing that changes with the clock alone), so the
    // app's 1-second tick redraws only charts that need it.
    needsClock() {
      return this.candles.length > 0 && this.intervalMs <= 864e5 && this.info.countdown !== false && !!this.opts.countdown;
    }

    requestRender() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); });
    }

    // Repaint only the pointer layer (crosshair + legend values). A pending full render paints it anyway.
    requestOverlay() {
      if (this._raf || this._oraf) return;
      this._oraf = requestAnimationFrame(() => { this._oraf = 0; if (!this._raf) this._renderOverlay(); });
    }

    resize() {
      const r = this.el.getBoundingClientRect();
      this._rect = null;
      this.w = Math.max(0, Math.floor(r.width));
      this.h = Math.max(0, Math.floor(r.height));
      this.dpr = window.devicePixelRatio || 1;
      for (const cv of [this.canvas, this.ocanvas]) {
        cv.width = Math.round(this.w * this.dpr);
        cv.height = Math.round(this.h * this.dpr);
        cv.style.width = this.w + 'px';
        cv.style.height = this.h + 'px';
      }
      this.render();
    }

    /* ================= coordinates ================= */
    // On the P&F chart the "index" is the column number (column centres at whole numbers) instead of the bar number.
    _pf() { return this.mode === 'pf' ? this._pfMap : null; }
    x(i) { const g = this._pf(); return g ? g.x0 + (i - g.start + 1.5) * g.bw : this.plotW - (this.right - i) * this.spacing; }
    idxAt(x) { const g = this._pf(); return g ? (x - g.x0) / g.bw - 1.5 + g.start : this.right - (this.plotW - x) / this.spacing; }

    timeToIndex(t) {
      const g = this._pf();
      if (g) {
        const cols = g.cols, n = cols.length;
        if (t <= cols[0].startT) return (t - cols[0].startT) / g.D;
        if (t >= cols[n - 1].startT) return n - 1 + (t - cols[n - 1].startT) / g.D;
        let lo = 0, hi = n - 1;
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cols[mid].startT <= t) lo = mid; else hi = mid; }
        const span = cols[hi].startT - cols[lo].startT;
        return lo + (span > 0 ? (t - cols[lo].startT) / span : 0);
      }
      const c = this.candles, n = c.length, ms = this.intervalMs;
      if (!n) return 0;
      if (t <= c[0].t) return (t - c[0].t) / ms;
      if (t >= c[n - 1].t) return n - 1 + (t - c[n - 1].t) / ms;
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid].t <= t) lo = mid; else hi = mid; }
      return lo + (t - c[lo].t) / (c[hi].t - c[lo].t);
    }

    indexToTime(i) {
      const g = this._pf();
      if (g) {
        const cols = g.cols, n = cols.length;
        if (i <= 0) return cols[0].startT + i * g.D;
        if (i >= n - 1) return cols[n - 1].startT + (i - n + 1) * g.D;
        const lo = Math.floor(i);
        return cols[lo].startT + (i - lo) * (cols[lo + 1].startT - cols[lo].startT);
      }
      const c = this.candles, n = c.length, ms = this.intervalMs;
      if (!n) return 0;
      if (i <= 0) return c[0].t + i * ms;
      if (i >= n - 1) return c[n - 1].t + (i - n + 1) * ms;
      const lo = Math.floor(i);
      return c[lo].t + (i - lo) * (c[lo + 1].t - c[lo].t);
    }

    _clampRight() {
      const n = this.candles.length;
      const visible = this.plotW / this.spacing;
      this.right = clamp(this.right, Math.min(n - 1, 5), n - 1 + visible * 0.8);
    }

    _zoomAt(x, f) {
      const i = this.idxAt(x), last = this.candles.length - 1;
      const gapPx = (this.right - last) * this.spacing; // empty space after the last candle
      this.spacing = clamp(this.spacing * f, MIN_SPACING, 80);
      this.right = i + (this.plotW - x) / this.spacing;
      // Zooming out: don't let the empty space on the right grow, so older candles come in from the left.
      if (f < 1 && gapPx > 0) this.right = Math.min(this.right, last + gapPx / this.spacing);
      this._clampRight();
      this._needHistory();
    }

    _needHistory() {
      if (this.candles.length && this.idxAt(0) < 60 && this.cb.onNeedHistory) this.cb.onNeedHistory();
    }

    /* ================= data derivations ================= */
    _recalcView() { this.view = this.type === 'heikin' ? heikin(this.candles) : this.candles; }
    _recalcIndicators() {
      for (const ind of this.indicators) {
        if (Indicators.DEFS[ind.id].profile) {
          this._profileFor(ind, ind.result ? ind.result.step : 0);
          continue;
        }
        if (Indicators.DEFS[ind.id].external) { ind.result = this._alignSeries(this.seriesData[ind.uid]); continue; }
        ind.result = Indicators.compute(ind.id, this.candles, ind.params, this.intervalMs);
      }
    }

    /* External series (e.g. implied volatility): {points: [{t, v}], current, meta: {label}, status} from the app,
     * lined up with the chart's candles: each bar shows the latest value at or before the end of that bar. */
    setSeriesData(uid, data) { this.seriesData[uid] = data || null; this._recalcIndicators(); this.requestRender(); }
    clearSeries() { this.seriesData = {}; this._recalcIndicators(); this.requestRender(); }
    // Recompute after outside data an indicator reads changes (e.g. Indicators.breadth for the McClellan Oscillator).
    refreshIndicators() { this._recalcIndicators(); this.requestRender(); }
    _alignSeries(sd) {
      const n = this.candles.length, arr = new Float64Array(n).fill(NaN);
      if (!sd) return { lines: [arr], status: 'loading…' };
      const pts = sd.points || [];
      let j = 0, last = NaN;
      for (let i = 0; i < n; i++) {
        const end = this.candles[i].t + this.intervalMs;
        while (j < pts.length && pts[j].t < end) { last = pts[j].v; j++; }
        arr[i] = last;
      }
      if (n && sd.current != null) arr[n - 1] = sd.current;
      return { lines: [arr], current: sd.current, meta: sd.meta || {}, status: sd.status };
    }

    // Bars for one volume-profile indicator (by uid), with meta.label describing the span; null while loading.
    setProfileData(uid, bars, meta) {
      this.profileData[uid] = bars ? { bars, meta: meta || {} } : null;
      this._recalcIndicators();
      this.requestRender();
    }
    clearProfiles() { this.profileData = {}; this._recalcIndicators(); this.requestRender(); }

    // (Re)computes a volume profile from its own separately loaded bars, with rows `step` (price) tall. Only redone
    // when that data, the row height or the settings change.
    _profileFor(ind, step) {
      const pd = this.profileData[ind.uid] || null;
      const params = { ...Indicators.defaults(ind.id), ...ind.params };
      const key = `${step}|${params.rows}|${params.va}`;
      if (ind.result && ind.result.src === pd && ind.result.key === key) return;
      ind.result = Indicators.volumeProfile(pd && pd.bars, { ...params, step });
      Object.assign(ind.result, { src: pd, meta: pd && pd.meta, key, step });
    }

    // Row height for volume profiles: "Price rows" rows across the visible price range, rounded to a tidy step
    // (1, 2, 2.5 or 5 × 10ⁿ) so small zooms don't recompute. Rows stay thin even when the profile's span (say a
    // month) covers a much wider price range than the screen.
    _profileStep(p, ind) {
      const rows = Number(ind.params.rows) || Indicators.defaults(ind.id).rows || 70;
      const raw = (p.max - p.min) / rows;
      if (!(raw > 0) || !isFinite(raw)) return 0;
      const p10 = 10 ** Math.floor(Math.log10(raw));
      for (const f of [1, 2, 2.5, 5, 10]) if (f * p10 >= raw * 0.999) return f * p10;
      return raw;
    }

    _drawProfiles(p) {
      const ctx = this.ctx;
      for (const ind of this.indicators) {
        if (Indicators.DEFS[ind.id].profile && !ind.hidden) this._profileFor(ind, this._profileStep(p, ind));
        const pr = ind.result && ind.result.profile;
        if (!pr || ind.hidden) continue;
        const cols = this._colors(ind), n = pr.up.length;
        // Bar lengths are scaled to the busiest row on screen, so the visible part fills the profile width even
        // when the span's busiest prices (e.g. years ago) are far off screen. The POC line still marks the true POC.
        const visLo = p.min, visHi = p.max;
        let maxTot = 0, maxAll = 0;
        for (let i = 0; i < n; i++) {
          const t = pr.up[i] + pr.dn[i], rLo = pr.lo + i * pr.step;
          maxAll = Math.max(maxAll, t);
          if (rLo + pr.step >= visLo && rLo <= visHi) maxTot = Math.max(maxTot, t);
        }
        if (!maxTot) maxTot = maxAll;
        if (!maxTot) continue;
        // The profile starts just right of the last candle and grows to the right.
        const x0 = Math.round(this.x(this.candles.length - 1) + Math.max(2 * this.spacing, 10));
        const width = Math.min(this.plotW * (Number(ind.params.width) || 15) / 100, this.plotW - x0 - 6);
        if (width < 4) continue; // panned so far right that there's no room after the last candle
        const rowY = (i) => [p.y(pr.lo + (i + 1) * pr.step), p.y(pr.lo + i * pr.step)];

        // Value area: light translucent box across the full profile width, from VAL to VAH.
        const [vaTop] = rowY(pr.vaHi), [, vaBot] = rowY(pr.vaLo);
        ctx.fillStyle = 'rgba(69,156,229,0.15)';
        ctx.fillRect(x0, vaTop, width, vaBot - vaTop);

        for (let i = 0; i < n; i++) {
          const [yTop, yBot] = rowY(i);
          if (yBot < p.top || yTop > p.top + p.h) continue;
          const h = Math.max(1, yBot - yTop - (yBot - yTop > 3 ? 1 : 0));
          const wu = (pr.up[i] / maxTot) * width, wd = (pr.dn[i] / maxTot) * width;
          const poc = i === pr.poc;
          // The POC row is drawn a shade darker.
          ctx.fillStyle = poc ? shade(cols[0], 0.15) : cols[0];
          ctx.fillRect(x0, yTop, wu, h);
          ctx.fillStyle = poc ? shade(cols[1], 0.15) : cols[1];
          ctx.fillRect(x0 + wu, yTop, wd, h);
        }
        // Point of control marker: a thin line across the profile at the busiest price.
        const [pocTop] = rowY(pr.poc);
        ctx.fillStyle = cols[2];
        ctx.fillRect(x0, Math.round(pocTop), width, 2);
      }
    }
    _colors(ind) { const def = Indicators.DEFS[ind.id]; return def.colors.map((c, k) => (ind.colors && ind.colors[k]) || c); }

    /* ================= layout & scales ================= */
    // Price-axis width: just wide enough for this symbol's price labels (and the candle countdown), 48–78 px.
    _axisWidth() {
      const n = this.candles.length;
      const ref = n ? fmtNum(this.candles[n - 1].c * 1.3, this.precision) : '0000.00'; // keeps the minus sign of an inverted chart
      if (ref.length === this._awLen) return this._aw;
      this._awLen = ref.length;
      const ctx = this.ctx;
      ctx.save();
      ctx.font = FONT;
      const w = Math.max(ctx.measureText(ref).width, ctx.measureText('00:00:00').width);
      ctx.restore();
      this._aw = clamp(Math.ceil(w) + 15, 48, AXIS_W);
      return this._aw;
    }

    _layout() {
      const plotW = Math.max(10, this.w - this._axisWidth()), bottom = Math.max(60, this.h - TIME_H);
      const subs = this.indicators.filter((i) => !Indicators.DEFS[i.id].overlay);
      // Each bottom pane's height: dragged size (saved as a fraction of the chart height) or the standard size.
      const std = clamp(bottom * 0.2, 70, 150);
      let hs = subs.map((i) => Math.max(40, this.paneFrac[i.uid] ? this.paneFrac[i.uid] * bottom : std));
      const room = bottom - 120, total = hs.reduce((a, b) => a + b, 0);
      if (total > room && total > 0) hs = hs.map((h) => Math.max(30, (h * room) / total)); // keep the price chart usable
      const mainH = bottom - hs.reduce((a, b) => a + b, 0);
      this.plotW = plotW;
      this.bottom = bottom;
      this.plotL = 0;
      this.panes = [{ kind: 'main', top: 0, h: mainH }];
      let top = mainH;
      subs.forEach((ind, k) => { this.panes.push({ kind: 'ind', ind, top, h: hs[k] }); top += hs[k]; });
    }

    _setScale(p, min, max) {
      if (!(max > min)) { const m = Number.isFinite(min) ? min : 0; min = m - (Math.abs(m) * 0.01 || 1); max = m + (Math.abs(m) * 0.01 || 1); }
      p.min = min; p.max = max;
      const top = p.top + PAD_T, h = Math.max(1, p.h - PAD_T - PAD_B), span = max - min;
      p.y = (v) => top + ((max - v) / span) * h;
      p.v = (y) => max - ((y - top) / h) * span;
      p.ppx = span / h;
    }

    _mainRange(from, to) {
      if (!this.autoScale && this.manual) return this.manual;
      let lo = Infinity, hi = -Infinity;
      const v = this.view, closeOnly = this.type === 'line' || this.type === 'area';
      for (let i = from; i <= to; i++) {
        const k = v[i];
        if (closeOnly) { lo = Math.min(lo, k.c); hi = Math.max(hi, k.c); }
        else { lo = Math.min(lo, k.l); hi = Math.max(hi, k.h); }
      }
      for (const ind of this.indicators) {
        if (ind.hidden || !Indicators.DEFS[ind.id].overlay || !ind.result) continue;
        for (const line of ind.result.lines) {
          for (let i = from; i <= to; i++) { const x = line[i]; if (x === x) { if (x < lo) lo = x; if (x > hi) hi = x; } }
        }
      }
      if (this.ext && this.opts.lastLine && Number.isFinite(lo)) { lo = Math.min(lo, this.ext.price); hi = Math.max(hi, this.ext.price); }
      if (this.guides && Number.isFinite(lo)) for (const g of this.guides.levels || []) { lo = Math.min(lo, g.v); hi = Math.max(hi, g.v); }
      if (!Number.isFinite(lo)) return { min: 0, max: 1 };
      const span = hi - lo || Math.abs(hi) * 0.01 || 1;
      return { min: lo - span * 0.12, max: hi + span * 0.08 };
    }

    _indRange(ind, from, to) {
      const def = Indicators.DEFS[ind.id];
      if (def.range) { const s = def.range[1] - def.range[0]; return { min: def.range[0] - s * 0.04, max: def.range[1] + s * 0.04 }; }
      let lo = Infinity, hi = -Infinity;
      const r = ind.result;
      if (r) {
        const series = r.hist ? r.lines.concat([r.hist]) : r.lines;
        for (const line of series) for (let i = from; i <= to; i++) { const x = line[i]; if (x === x) { if (x < lo) lo = x; if (x > hi) hi = x; } }
        if (r.hist) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
        if (Number.isFinite(r.current)) { lo = Math.min(lo, r.current); hi = Math.max(hi, r.current); }
      }
      if (!Number.isFinite(lo)) return { min: 0, max: 1 };
      const span = hi - lo || 1;
      return { min: lo - span * 0.08, max: hi + span * 0.08 };
    }

    // A price label about every 28 px on the price chart (34 px on bottom panes), on round steps (1, 2, 2.5, 5 × 10ⁿ).
    // Zooming in (or a lower timeframe) narrows the price range, so the steps get finer and more prices appear.
    _priceTicks(p) {
      const count = Math.max(2, Math.floor(p.h / (p.kind === 'main' ? 28 : 34)));
      const raw = (p.max - p.min) / count, pxPer = p.h / (p.max - p.min || 1);
      // The round step nearest the target spacing, but never closer than 18 px (labels would touch).
      const p10 = 10 ** Math.floor(Math.log10(raw || 1));
      let step = 0;
      for (const f of [0.5, 1, 2, 2.5, 5, 10, 20]) {
        const s = f * p10;
        if (s * pxPer < 18) continue;
        if (!step || Math.abs(Math.log(s / raw)) < Math.abs(Math.log(step / raw))) step = s;
      }
      if (!step) step = niceStep(raw);
      p.step = step;
      const out = [];
      for (let v = Math.ceil(p.min / step) * step; v <= p.max && out.length < 60; v += step) out.push(+v.toFixed(10));
      return out;
    }

    /* Times of the bars after the last candle (future dates on the time axis and crosshair; user's request
     * 2026-12-22: "I want to be able to see the dates and time in the future"). They follow the market's own
     * pattern over the last three weeks, by local weekday and clock time: stock days skip weekends, intraday bars
     * skip nights, futures keep their 5-6 PM break, 24/7 markets just step. Holidays aren't known, so a future
     * holiday still gets a label. Only for labels: drawings keep indexToTime()'s plain steps, so they don't move. */
    _futureTimes(count) {
      const c = this.candles, n = c.length, ms = this.intervalMs, last = c[n - 1].t;
      const f = this._fut;
      if (f && f.last === last && f.n === n && f.ms === ms && f.times.length >= count) return f.times;
      const times = [];
      const linear = () => { for (let k = times.length + 1; times.length < count; k++) times.push(last + k * ms); };
      const day = ms >= 864e5;
      if (ms >= 6048e5 || ms < 60e3 || (day && last % 864e5 === 0)) linear(); // weeks+, or 24/7 daily bars at UTC midnight
      else {
        const wk = (d) => d.getDay() * 1440 + d.getHours() * 60 + d.getMinutes();
        const set = new Set(), clock = new Map();
        for (let i = n - 1; i >= 0 && c[i].t > last - 21 * 864e5; i--) {
          const d = new Date(c[i].t);
          if (day) { set.add(d.getDay() * 1440); const m = d.getHours() * 60 + d.getMinutes(); clock.set(m, (clock.get(m) || 0) + 1); }
          else set.add(wk(d));
        }
        // Daily bars: one per weekday, at the usual time of day (half days are stamped at another time).
        const at = day ? [...clock].sort((a, b) => b[1] - a[1])[0][0] : 0;
        const slots = [...set].map((s) => s + at).sort((a, b) => a - b);
        if (slots.length < 2 || slots.length >= (7 * 1440 * 60e3) / ms * 0.97) linear();
        else {
          const d = new Date(last), cur = wk(d);
          let base = new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay()); // Sunday 00:00 of that week
          let j = slots.findIndex((s) => s > cur);
          if (j < 0) { j = 0; base = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 7); }
          while (times.length < count) {
            times.push(new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, slots[j]).getTime());
            if (++j >= slots.length) { j = 0; base = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 7); }
          }
        }
      }
      this._fut = { last, n, ms, times };
      return times;
    }

    // The time of bar i (a whole number): a candle's own time, or a future bar's from _futureTimes().
    _barTime(i) {
      const n = this.candles.length;
      if (i < n && i >= 0) return this.candles[i].t;
      if (i < 0 || !n) return this.indexToTime(i);
      return this._futureTimes(i - n + 1)[i - n];
    }

    _timeTicks(from, to) {
      // Labels get finer as you zoom in, down to every bar (each day on daily charts, each hour on hourly), as long
      // as they fit: ~28 px apart for day numbers, ~50 px for clock times (overlaps are skipped when drawn).
      const px = this.intervalMs >= 864e5 ? 28 : 50;
      const need = (px / this.spacing) * this.intervalMs;
      const STEPS = [60e3, 300e3, 900e3, 1800e3, 3600e3, 7200e3, 10800e3, 14400e3, 21600e3, 43200e3, 864e5, 1728e5, 6048e5, 12096e5];
      const step = STEPS.find((s) => s >= need && s >= this.intervalMs);
      const months = step ? 0 : [1, 2, 3, 6, 12, 24, 60, 120].find((m) => m * 30.4 * 864e5 >= need) || 240;
      const ticks = [];
      let prevKey = null, lastTick = null;
      // Past the last candle the axis keeps going with future dates, to the right edge of the chart.
      const end = Math.max(to, Math.ceil(this.right) + 1);
      for (let i = Math.max(0, from - 1); i <= end; i++) {
        const d = this._date(this._barTime(i)), local = d.getTime() - d.getTimezoneOffset() * 60000;
        let key;
        if (months) key = Math.floor((d.getFullYear() * 12 + d.getMonth()) / months);
        else if (step >= 6048e5) key = Math.floor((Math.floor(local / 864e5) + 3) / (step / 864e5)); // weeks start Monday
        else key = Math.floor(local / step);
        if (prevKey !== null && key !== prevKey && i >= from) {
          // Compare with the previous *label* so month/day boundaries between labels are shown.
          ticks.push({ i, ...this._tickLabel(d, lastTick || this._date(this._barTime(i - 1)), step, months) });
          lastTick = d;
        }
        prevKey = key;
      }
      return ticks;
    }

    _tickLabel(d, prev, step, months) {
      if (months) {
        return d.getMonth() === 0 || months >= 12 ? { label: String(d.getFullYear()), major: true } : { label: MON[d.getMonth()] };
      }
      if (step >= 864e5) {
        if (prev && d.getFullYear() !== prev.getFullYear()) return { label: String(d.getFullYear()), major: true };
        if (prev && d.getMonth() !== prev.getMonth()) return { label: MON[d.getMonth()], major: true };
        return { label: String(d.getDate()) };
      }
      if (prev && d.getDate() !== prev.getDate()) return { label: `${d.getDate()} ${MON[d.getMonth()]}`, major: true };
      return { label: `${pad2(d.getHours())}:${pad2(d.getMinutes())}` };
    }

    // The calendar date a bar belongs to. Crypto and perp daily/weekly/monthly bars start at midnight UTC, which is
    // the previous evening in the Americas, so they're dated by their UTC day (else today's Sunday bar reads "Sat").
    // Everything else (intraday bars, stock bars stamped at the session open) uses local time as before.
    // Returns a Date whose local getters give that calendar date.
    _date(t) {
      const d = new Date(t);
      return this.intervalMs >= 864e5 && t % 864e5 === 0 ? new Date(t + d.getTimezoneOffset() * 60000) : d;
    }

    _fmtFull(t) {
      const d = this._date(t);
      const s = `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`;
      return this.intervalMs < 864e5 ? `${s}  ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : s;
    }

    _bodyW() {
      let bw = Math.max(1, Math.floor(this.spacing * 0.72));
      if (bw > 2 && bw % 2 === 0) bw--;
      return bw;
    }

    /* ================= rendering ================= */
    render() {
      const ctx = this.ctx, T = this.theme, W = this.w, H = this.h;
      if (!W || !H) return;
      this._gen++;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      if (this.mode === 'pf') { this._renderPF(); this._clearOverlay(); return; }
      ctx.fillStyle = this._bgFill();
      ctx.fillRect(0, 0, W, H);
      ctx.font = FONT;
      ctx.textBaseline = 'middle';
      this._layout();
      this._positionLegends();
      const n = this.candles.length;
      if (!n) { this._clearOverlay(); return; }
      this._clampRight();

      const from = clamp(Math.floor(this.idxAt(0)), 0, n - 1);
      const to = clamp(Math.ceil(this.right), 0, n - 1);
      for (const p of this.panes) {
        const r = p.kind === 'main' ? this._mainRange(from, to) : this._indRange(p.ind, from, to);
        this._setScale(p, r.min, r.max);
        p.ticks = this._priceTicks(p);
      }
      const main = this.panes[0];
      const ticks = this._timeTicks(from, to);

      // watermark
      ctx.save();
      if (!this.opts.watermark) ctx.globalAlpha = 0;
      ctx.textAlign = 'center';
      ctx.fillStyle = T.watermark;
      const wm = clamp(Math.round(this.plotW / 10), 22, 72);
      ctx.font = `700 ${wm}px ${FONT_FAMILY}`;
      ctx.fillText(this.info.symbol || '', this.plotW / 2, main.top + main.h / 2 - wm * 0.3);
      ctx.font = `500 ${Math.round(wm * 0.32)}px ${FONT_FAMILY}`;
      ctx.fillText(this.info.name ? `${this.info.name} · ${this.info.interval}` : '', this.plotW / 2, main.top + main.h / 2 + wm * 0.45);
      ctx.restore();

      // grid
      if (this.opts.grid) {
        ctx.strokeStyle = T.grid === 'rgba(0,0,0,0)' ? 'rgba(0,0,0,0.07)' : T.grid; // themes without a grid get a faint one when it's switched on
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const tk of ticks) { const x = Math.round(this.x(tk.i)) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, this.bottom); }
        for (const p of this.panes) for (const v of p.ticks) { const y = Math.round(p.y(v)) + 0.5; ctx.moveTo(0, y); ctx.lineTo(this.plotW, y); }
        ctx.stroke();
      }

      this._clip(main, () => {
        if (this.opts.volume) this._drawVolume(main, from, to);
        this._drawProfiles(main);
        this._drawGuides(main, from, to);
        this._drawSeries(main, from, to);
        this._drawGuideRings(main, from, to);
        this._drawOverlays(main, from, to);
        if (this.opts.lastLine) this._drawLastLine(main);
        this._drawDrawings(main);
        this._drawEarnings(main, from);
      });
      for (const p of this.panes.slice(1)) this._clip(p, () => this._drawIndPane(p, from, to));

      ctx.strokeStyle = T.border;
      ctx.beginPath();
      for (const p of this.panes.slice(1)) { const y = Math.round(p.top) + 0.5; ctx.moveTo(0, y); ctx.lineTo(W, y); }
      ctx.stroke();

      this._drawPriceAxis();
      this._drawTimeAxis(ticks);
      this._renderOverlay();
    }

    _clearOverlay() {
      const o = this.octx;
      o.setTransform(1, 0, 0, 1, 0, 0);
      o.clearRect(0, 0, this.ocanvas.width, this.ocanvas.height);
    }

    // Pointer layer: crosshair lines and their price/time labels, plus the legend values for the bar under the
    // pointer. Uses the panes and scales of the last full render.
    _renderOverlay() {
      this._clearOverlay();
      if (!this.w || !this.h || this.mode === 'pf' || !this.candles.length || !this.panes.length) return;
      const base = this.ctx;
      this.octx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctx = this.octx; // the crosshair code draws through this.ctx (shared _axisLabel)
      try { this._drawCrosshair(); this._drawSnapRing(); this._drawEarningsTip(); } finally { this.ctx = base; }
      this._updateLegend();
    }

    /* ---------- earnings markers ("Show earnings" in the right-click menu) ----------
     * setEarnings([{t, actual, estimate, surprise, quarter} | {t, upcoming, estimate, low, high, unconfirmed}]):
     * an "E" at the bottom of the price pane on the bar of each report: green = EPS beat the estimate, red = missed,
     * grey = no estimate; the next report is a hollow blue "E" in the space to the right of the last bar, with a dashed
     * line. Hovering one shows the details (drawn on the pointer layer). Dates are New York dates. */
    setEarnings(list) { this.earnings = list && list.length ? list : null; this._earnHits = []; this.requestRender(); }

    _nyDay(t) { // New York calendar date of t as UTC-midnight ms, plus the minutes after midnight there
      if (!this._nyFmt) this._nyFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const p = {};
      this._nyFmt.formatToParts(new Date(t)).forEach((x) => { p[x.type] = x.value; });
      return { day: Date.UTC(+p.year, +p.month - 1, +p.day), min: (+p.hour % 24) * 60 + +p.minute };
    }

    // Bar index for an earnings date (fractional beyond the last bar), or null if it's before the first bar.
    _earnIdx(t) {
      const c = this.candles, n = c.length, ms = this.intervalMs;
      if (!n) return null;
      let target = t;
      if (ms >= 864e5) {
        target = this._nyDay(t).day + 864e5 - 1; // the bar that covers that day
        if (target > c[n - 1].t + ms) {
          if (ms !== 864e5) return n - 1 + Math.floor((target - c[n - 1].t) / ms);
          // Daily bars beyond the data: count the weekdays (stocks trade Monday to Friday).
          let k = 0;
          for (let d = Math.floor(c[n - 1].t / 864e5) * 864e5 + 864e5; d <= target; d += 864e5) { const w = new Date(d).getUTCDay(); if (w !== 0 && w !== 6) k++; }
          return n - 1 + k;
        }
      }
      if (target < c[0].t) return null;
      return Math.floor(this.timeToIndex(target));
    }

    _drawEarnings(main, from) {
      this._earnHits = [];
      if (!this.earnings || !this.candles.length) return;
      const ctx = this.ctx, y = Math.round(main.top + main.h - 11), r = 8;
      ctx.save();
      ctx.font = `700 10px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const e of this.earnings) {
        const i = this._earnIdx(e.t);
        // The next report further right than the chart shows: keep it in sight at the right edge.
        const pinned = e.upcoming && i != null && i > this.right;
        if (i == null || i < from - 1 || (i > this.right + 1 && !pinned)) continue;
        const x = pinned ? Math.round(this.plotW - r - 4) + 0.5 : Math.round(this.x(i)) + 0.5;
        if (e.upcoming && !pinned) {
          ctx.save();
          ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(41,98,255,0.45)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(x, main.top); ctx.lineTo(x, y - r); ctx.stroke();
          ctx.restore();
        }
        const col = e.upcoming ? '#2962ff' : e.actual == null || e.estimate == null ? '#9e9e9e' : e.actual >= e.estimate ? '#26a69a' : '#ef5350';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
        if (e.upcoming) { ctx.fillStyle = this.theme.bg; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = col; ctx.stroke(); ctx.fillStyle = col; }
        else { ctx.fillStyle = col; ctx.fill(); ctx.fillStyle = '#fff'; }
        ctx.fillText('E', x, y + 0.5);
        this._earnHits.push({ x, y, e });
      }
      ctx.restore();
    }

    _drawEarningsTip() {
      const m = this.mouse;
      if (!m || !this._earnHits || !this._earnHits.length) return;
      let best = null, bd = 11;
      for (const h of this._earnHits) { const d = Math.hypot(h.x - m.x, h.y - m.y); if (d < bd) { bd = d; best = h; } }
      if (!best) return;
      const e = best.e, ny = this._nyDay(e.t), d = new Date(ny.day);
      const date = `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]} '${String(d.getUTCFullYear()).slice(2)}`;
      // Report time: Yahoo gives midnight New York time when it doesn't know.
      const when = ny.min === 0 ? '' : ny.min < 570 ? ' · before the open' : ny.min >= 960 ? ' · after the close' : ' · during trading';
      const f = (v) => (v == null ? '—' : v.toFixed(2));
      const lines = [];
      if (e.upcoming) {
        lines.push(`Next earnings: ${date}${when}${e.unconfirmed ? ' (not confirmed)' : ''}`);
        if (e.estimate != null) lines.push(`EPS estimate ${f(e.estimate)}${e.low != null && e.high != null ? ` (range ${f(e.low)} – ${f(e.high)})` : ''}`);
      } else {
        lines.push(`Earnings: ${date}${when}${e.quarter ? ` · ${e.quarter.replace(/^(\d)Q(\d{4})$/, 'Q$1 $2')}` : ''}`);
        if (e.actual != null) {
          const s = e.surprise != null ? e.surprise : e.estimate ? ((e.actual - e.estimate) / Math.abs(e.estimate)) * 100 : null;
          lines.push(`EPS ${f(e.actual)}${e.estimate != null ? ` vs ${f(e.estimate)} expected` : ''}${s != null ? ` · ${s >= 0 ? '+' : ''}${s.toFixed(1)}% ${e.actual >= (e.estimate == null ? -Infinity : e.estimate) ? 'beat' : 'miss'}` : ''}`);
        }
      }
      const ctx = this.ctx;
      ctx.save();
      ctx.font = `12px ${FONT_FAMILY}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16, h = lines.length * 17 + 10;
      const bx = clamp(best.x - w / 2, 4, this.plotW - w - 4), by = best.y - 14 - h;
      ctx.fillStyle = 'rgba(30,34,45,0.95)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(bx, by, w, h, 5); else ctx.rect(bx, by, w, h);
      ctx.fill();
      ctx.fillStyle = '#fff';
      lines.forEach((l, k) => ctx.fillText(l, bx + 8, by + 5 + 8.5 + k * 17));
      ctx.restore();
    }

    _clip(p, fn) {
      const c = this.ctx;
      c.save();
      c.beginPath();
      c.rect(0, p.top, this.plotW, p.h);
      c.clip();
      fn();
      c.restore();
    }

    _drawVolume(p, from, to) {
      const ctx = this.ctx, T = this.theme, c = this.candles;
      let maxV = 0;
      for (let i = from; i <= to; i++) if (c[i].v > maxV) maxV = c[i].v;
      if (!maxV) return;
      const volH = p.h * 0.18, base = p.top + p.h, bw = this._bodyW(), half = (bw - 1) / 2;
      for (const up of [true, false]) {
        ctx.fillStyle = up ? T.upVol : T.downVol;
        for (let i = from; i <= to; i++) {
          if ((c[i].c >= c[i].o) !== up) continue;
          const h = Math.max(1, (c[i].v / maxV) * volH);
          ctx.fillRect(Math.round(this.x(i)) - half, Math.round(base - h), bw, Math.ceil(h));
        }
      }
    }

    _drawSeries(p, from, to) {
      const ctx = this.ctx, T = this.theme, v = this.view, type = this.type;
      if (type === 'line' || type === 'area') {
        if (type === 'area') {
          const g = ctx.createLinearGradient(0, p.top, 0, p.top + p.h);
          g.addColorStop(0, T.areaTop);
          g.addColorStop(1, T.areaBot);
          ctx.beginPath();
          for (let i = from; i <= to; i++) { const x = this.x(i), y = p.y(v[i].c); i === from ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
          ctx.lineTo(this.x(to), p.top + p.h);
          ctx.lineTo(this.x(from), p.top + p.h);
          ctx.closePath();
          ctx.fillStyle = g;
          ctx.fill();
        }
        ctx.beginPath();
        for (let i = from; i <= to; i++) { const x = this.x(i), y = p.y(v[i].c); i === from ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
        ctx.strokeStyle = T.line;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.stroke();
        return;
      }
      const bw = this._bodyW(), half = (bw - 1) / 2;
      for (const up of [true, false]) {
        const col = up ? T.up : T.down;
        ctx.strokeStyle = type === 'bars' ? col : (up ? T.upWick : T.downWick) || col;
        ctx.lineWidth = type === 'bars' && bw >= 5 ? 2 : 1;
        ctx.beginPath();
        for (let i = from; i <= to; i++) {
          const k = v[i];
          if ((k.c >= k.o) !== up) continue;
          const x = Math.round(this.x(i)) + 0.5;
          ctx.moveTo(x, Math.round(p.y(k.h)));
          ctx.lineTo(x, Math.round(p.y(k.l)));
          if (type === 'bars') {
            const t = Math.max(1, Math.round(bw / 2));
            const yo = Math.round(p.y(k.o)) + 0.5, yc = Math.round(p.y(k.c)) + 0.5;
            ctx.moveTo(x - t, yo); ctx.lineTo(x, yo);
            ctx.moveTo(x, yc); ctx.lineTo(x + t, yc);
          }
        }
        ctx.stroke();
        if (type === 'bars') continue;
        ctx.lineWidth = 1;
        for (let i = from; i <= to; i++) {
          const k = v[i];
          if ((k.c >= k.o) !== up) continue;
          const x = Math.round(this.x(i));
          const top = Math.round(p.y(Math.max(k.o, k.c))), bot = Math.round(p.y(Math.min(k.o, k.c)));
          const hgt = Math.max(1, bot - top);
          if ((type === 'hollow' || (T.hollowUp && type === 'candles')) && up && bw > 2) {
            ctx.strokeStyle = col;
            ctx.fillStyle = T.bg;
            ctx.fillRect(x - half, top, bw, hgt);
            ctx.strokeRect(x - half + 0.5, top + 0.5, bw - 1, Math.max(0, hgt - 1));
          } else {
            ctx.fillStyle = col;
            ctx.fillRect(x - half, top, bw, hgt);
          }
        }
      }
    }

    _path(values, p, from, to) {
      const ctx = this.ctx;
      ctx.beginPath();
      let pen = false;
      for (let i = from; i <= to; i++) {
        const v = values[i];
        if (v !== v) { pen = false; continue; }
        const x = this.x(i), y = p.y(v);
        if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
      }
      ctx.stroke();
    }

    // Like _path, but each segment takes the colour of the value it ends on.
    // Consecutive segments of the same colour go into one path (one stroke per colour run).
    _pathByValue(values, p, from, to, colorOf) {
      const ctx = this.ctx;
      let px = null, py = null, run = null, open = false; // run: colour of the path being built
      for (let i = from; i <= to; i++) {
        const v = values[i];
        if (v !== v) { px = null; continue; }
        const x = this.x(i), y = p.y(v);
        if (px !== null) {
          const col = colorOf(v);
          if (col !== run || !open) {
            if (open) ctx.stroke();
            ctx.strokeStyle = col; run = col;
            ctx.beginPath(); ctx.moveTo(px, py); open = true;
          }
          ctx.lineTo(x, y);
        } else if (open) { ctx.stroke(); open = false; } // a gap ends the run
        px = x; py = y;
      }
      if (open) ctx.stroke();
    }

    _drawOverlays(p, from, to) {
      const ctx = this.ctx;
      for (const ind of this.indicators) {
        const def = Indicators.DEFS[ind.id];
        if (!def.overlay || ind.hidden || !ind.result) continue;
        const cols = this._colors(ind), lines = ind.result.lines;
        if (def.fill) {
          const a = lines[def.fill[0]], b = lines[def.fill[1]];
          const idx = [];
          for (let i = from; i <= to; i++) if (a[i] === a[i] && b[i] === b[i]) idx.push(i);
          if (idx.length > 1) {
            ctx.beginPath();
            idx.forEach((i, k) => (k ? ctx.lineTo(this.x(i), p.y(a[i])) : ctx.moveTo(this.x(i), p.y(a[i]))));
            for (let k = idx.length - 1; k >= 0; k--) ctx.lineTo(this.x(idx[k]), p.y(b[idx[k]]));
            ctx.closePath();
            ctx.fillStyle = hexA(cols[def.fill[0]], 0.07);
            ctx.fill();
          }
        }
        ctx.lineWidth = ind.width || def.lineWidth || 1.5;
        ctx.lineJoin = 'round';
        lines.forEach((line, k) => { ctx.strokeStyle = cols[k]; this._path(line, p, from, to); });
      }
    }

    _drawIndPane(p, from, to) {
      const ctx = this.ctx, T = this.theme, ind = p.ind, def = Indicators.DEFS[ind.id];
      const cols = this._colors(ind);
      if (def.band) {
        const y1 = p.y(def.band[1]), y0 = p.y(def.band[0]);
        ctx.fillStyle = hexA(cols[0], 0.06);
        ctx.fillRect(0, y1, this.plotW, y0 - y1);
      }
      if (def.levels) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = hexA(T.text, 0.55);
        ctx.beginPath();
        for (const lv of def.levels) { const y = Math.round(p.y(lv)) + 0.5; ctx.moveTo(0, y); ctx.lineTo(this.plotW, y); }
        ctx.stroke();
        ctx.restore();
      }
      if (ind.hidden || !ind.result) return;
      const r = ind.result;
      if (r.hist) {
        // Bars grouped by their 4 colours: one fillStyle per group (rising/falling above zero, falling/rising below).
        const bw = this._bodyW(), half = (bw - 1) / 2, y0 = p.y(0);
        const HIST_COLS = ['#26a69a', '#b2dfdb', '#ff5252', '#ffcdd2'], groups = [[], [], [], []];
        for (let i = from; i <= to; i++) {
          const v = r.hist[i];
          if (v !== v) continue;
          const prev = i > 0 ? r.hist[i - 1] : v;
          groups[v >= 0 ? (v >= prev ? 0 : 1) : (v <= prev ? 2 : 3)].push(i);
        }
        groups.forEach((g, c) => {
          if (!g.length) return;
          ctx.fillStyle = HIST_COLS[c];
          for (const i of g) {
            const y = p.y(r.hist[i]);
            ctx.fillRect(Math.round(this.x(i)) - half, Math.min(y, y0), bw, Math.max(1, Math.abs(y - y0)));
          }
        });
      }
      ctx.lineJoin = 'round';
      r.lines.forEach((line, k) => {
        // def.widths: a width per line (e.g. Hindenturd's thin / medium / thick); otherwise the indicator's width.
        ctx.lineWidth = (def.widths && def.widths[k]) || ind.width || 1.5;
        const vc = def.valueColor;
        // def.valueColor: that line's colour follows its value (unless the user picked their own colour for it).
        if (vc && vc.line === k && !(ind.colors && ind.colors[k])) this._pathByValue(line, p, from, to, vc.color);
        else { ctx.strokeStyle = cols[k]; this._path(line, p, from, to); }
      });
      // External series with a current reading (e.g. today's options IV): dashed level across the pane.
      if (Number.isFinite(r.current)) {
        const y = Math.round(p.y(r.current)) + 0.5;
        ctx.save(); ctx.setLineDash([2, 3]); ctx.strokeStyle = cols[0]; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.plotW, y); ctx.stroke(); ctx.restore();
      }
    }

    // Breadth thrust charts: dashed reference levels with their names, and each signal day as a soft stripe behind
    // the candles (the circle and date go on top, in _drawGuideRings).
    _drawGuides(main, from, to) {
      const g = this.guides;
      if (!g) return;
      const ctx = this.ctx, T = this.theme, col = (k) => (k === 1 ? T.down : T.up);
      ctx.save();
      ctx.font = `11px ${FONT_FAMILY}`;
      ctx.textAlign = 'right';
      for (const lv of g.levels || []) {
        const y = Math.round(main.y(lv.v)) + 0.5;
        ctx.setLineDash([5, 4]); ctx.strokeStyle = col(lv.kind); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.plotW, y); ctx.stroke();
        ctx.fillStyle = col(lv.kind); ctx.fillText(lv.name, this.plotW - 8, y + (lv.kind === 1 ? 13 : -5));
      }
      ctx.setLineDash([]);
      const v = this.view, bw = Math.max(3, this._bodyW()), ms = this.intervalMs;
      let i = from;
      for (const m of g.marks || []) {
        while (i <= to && v[i].t + ms <= m.t) i++; // the bar that contains that day
        if (i > to) break;
        if (v[i].t > m.t) continue; // before the first bar on screen
        const x = Math.round(this.x(i));
        ctx.fillStyle = hexA(col(m.kind), 0.12);
        ctx.fillRect(x - bw / 2, main.top, bw, main.h);
      }
      ctx.restore();
    }

    // Each signal day circled: a ring around that bar (high to low) in the signal's colour, with the date and
    // "Zweig thrust" / "bullish" / "bearish" beside it, above the ring for bullish and below for bearish.
    _drawGuideRings(main, from, to) {
      const g = this.guides;
      if (!g || !g.marks || !g.marks.length) return;
      const ctx = this.ctx, T = this.theme, v = this.view, ms = this.intervalMs, bw = this._bodyW();
      const closeOnly = this.type === 'line' || this.type === 'area';
      ctx.save();
      ctx.lineWidth = 2;
      ctx.textAlign = 'center';
      ctx.font = `600 11px ${FONT_FAMILY}`;
      let i = from;
      for (const m of g.marks) {
        while (i <= to && v[i].t + ms <= m.t) i++;
        if (i > to) break;
        if (v[i].t > m.t) continue;
        const c = m.kind === 1 ? T.down : T.up, x = this.x(i);
        const yh = main.y(closeOnly ? v[i].c : v[i].h), yl = main.y(closeOnly ? v[i].c : v[i].l);
        const rx = Math.max(10, bw / 2 + 7), ry = Math.max(rx, (yl - yh) / 2 + 7), cy = (yh + yl) / 2;
        ctx.strokeStyle = c;
        ctx.beginPath(); ctx.ellipse(x, cy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
        // The date text and its width are worked out once per mark (they never change), not on every frame.
        if (!m.label) { m.label = GUIDE_DATE.format(m.t); m.labelW = ctx.measureText(m.label).width + 8; }
        const label = m.label, w = m.labelW;
        const ty = m.kind === 1 ? Math.min(cy + ry + 14, main.top + main.h - 4) : Math.max(cy - ry - 6, main.top + 12);
        ctx.fillStyle = T.bg; ctx.globalAlpha = 0.75;
        ctx.fillRect(x - w / 2, ty - 11, w, 14);
        ctx.globalAlpha = 1; ctx.fillStyle = c;
        ctx.fillText(label, x, ty);
      }
      ctx.restore();
    }

    _drawLastLine(main) {
      const ctx = this.ctx, last = this.candles[this.candles.length - 1];
      if (this.ext) {
        const ye = Math.round(main.y(this.ext.price)) + 0.5;
        ctx.save();
        ctx.setLineDash([1, 3]);
        ctx.strokeStyle = EXT_COLOR;
        ctx.beginPath();
        ctx.moveTo(0, ye);
        ctx.lineTo(this.plotW, ye);
        ctx.stroke();
        ctx.restore();
      }
      const y = Math.round(main.y(last.c)) + 0.5;
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = last.c >= last.o ? this.theme.up : this.theme.down;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(this.plotW, y);
      ctx.stroke();
      ctx.restore();
    }

    /* ---------- drawings ---------- */
    _sp(d) {
      const main = this.panes[0];
      return d.points.map((q) => ({ x: this.x(this.timeToIndex(q.t)), y: main.y(q.p) }));
    }
    _rayEnd(a, b) {
      const dx = b.x - a.x, dy = b.y - a.y;
      if (!dx && !dy) return b;
      const k = ((this.w + this.h) * 3) / Math.hypot(dx, dy);
      return { x: a.x + dx * k, y: a.y + dy * k };
    }
    _color(d) {
      if (d.color) return d.color;
      const T = d.pf ? { ...this.theme, ...PF_DRAW_THEME } : this.theme;
      return { alert: T.alert, text: T.strong, highlighter: '#ffd600', markup: '#26a69a', markdown: '#ef5350' }[d.type] || T.draw;
    }

    _drawDrawings(main) {
      const ctx = this.ctx, T = this.theme;
      const L0 = this.plotL; // left edge of the drawing area
      for (const d of this.drawings) {
        if (!this._vis(d)) continue;
        const s = this._sp(d), col = this._color(d), sel = d === this.selected || d === this.hover;
        ctx.save();
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        const lw = d.width || 1.5;
        ctx.lineWidth = sel ? lw + 0.5 : lw;
        ctx.font = FONT;
        switch (d.type) {
          case 'trend':
            ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y); ctx.lineTo(s[1].x, s[1].y); ctx.stroke();
            break;
          case 'ray': {
            const e = this._rayEnd(s[0], s[1]);
            ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y); ctx.lineTo(e.x, e.y); ctx.stroke();
            break;
          }
          case 'hline':
            ctx.beginPath(); ctx.moveTo(L0, Math.round(s[0].y) + 0.5); ctx.lineTo(this.plotW, Math.round(s[0].y) + 0.5); ctx.stroke();
            break;
          case 'alert': {
            const c = d.triggered ? T.text : col;
            ctx.strokeStyle = c; ctx.fillStyle = c;
            ctx.setLineDash([6, 4]);
            ctx.beginPath(); ctx.moveTo(L0, Math.round(s[0].y) + 0.5); ctx.lineTo(this.plotW, Math.round(s[0].y) + 0.5); ctx.stroke();
            ctx.textBaseline = 'bottom';
            ctx.fillText(d.triggered ? 'Alert triggered' : 'Alert', L0 + 8, s[0].y - 3);
            break;
          }
          case 'rect': {
            const x = Math.min(s[0].x, s[1].x), y = Math.min(s[0].y, s[1].y), w = Math.abs(s[1].x - s[0].x), h = Math.abs(s[1].y - s[0].y);
            ctx.fillStyle = hexA(col, 0.12);
            ctx.fillRect(x, y, w, h);
            ctx.strokeRect(x, y, w, h);
            break;
          }
          case 'fib': this._drawFib(d, s); break;
          case 'measure': this._drawMeasure(d, s); break;
          case 'xline': { // extended both ways
            const a = this._rayEnd(s[1], s[0]), b = this._rayEnd(s[0], s[1]);
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
            break;
          }
          case 'hray':
            ctx.beginPath(); ctx.moveTo(s[0].x, Math.round(s[0].y) + 0.5); ctx.lineTo(this.plotW, Math.round(s[0].y) + 0.5); ctx.stroke();
            break;
          case 'vline':
            ctx.beginPath(); ctx.moveTo(Math.round(s[0].x) + 0.5, main.top); ctx.lineTo(Math.round(s[0].x) + 0.5, main.top + main.h); ctx.stroke();
            break;
          case 'arrow': {
            ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y); ctx.lineTo(s[1].x, s[1].y); ctx.stroke();
            const ang = Math.atan2(s[1].y - s[0].y, s[1].x - s[0].x), len = 10 + 2 * lw;
            ctx.beginPath();
            ctx.moveTo(s[1].x, s[1].y);
            ctx.lineTo(s[1].x - len * Math.cos(ang - 0.45), s[1].y - len * Math.sin(ang - 0.45));
            ctx.lineTo(s[1].x - len * Math.cos(ang + 0.45), s[1].y - len * Math.sin(ang + 0.45));
            ctx.closePath(); ctx.fill();
            break;
          }
          case 'channel': this._drawChannel(d, s, col); break;
          case 'ellipse': {
            const cx = (s[0].x + s[1].x) / 2, cy = (s[0].y + s[1].y) / 2;
            const rx = Math.abs(s[1].x - s[0].x) / 2, ry = Math.abs(s[1].y - s[0].y) / 2;
            ctx.beginPath(); ctx.ellipse(cx, cy, Math.max(rx, 0.5), Math.max(ry, 0.5), 0, 0, Math.PI * 2);
            ctx.fillStyle = hexA(col, 0.12); ctx.fill(); ctx.stroke();
            break;
          }
          case 'triangle': {
            ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y); ctx.lineTo(s[1].x, s[1].y);
            if (s[2]) { ctx.lineTo(s[2].x, s[2].y); ctx.closePath(); ctx.fillStyle = hexA(col, 0.12); ctx.fill(); }
            ctx.stroke();
            break;
          }
          case 'text': this._drawText(d, s[0], col); break;
          case 'pct': this._drawPct(d, s, lw); break;
          case 'brush': case 'highlighter': {
            ctx.lineCap = 'round'; ctx.lineJoin = 'round';
            if (d.type === 'highlighter') { ctx.globalAlpha = 0.38; ctx.lineWidth = d.width || 12; }
            ctx.beginPath();
            ctx.moveTo(s[0].x, s[0].y);
            for (let i = 1; i < s.length - 1; i++) ctx.quadraticCurveTo(s[i].x, s[i].y, (s[i].x + s[i + 1].x) / 2, (s[i].y + s[i + 1].y) / 2);
            if (s.length > 1) ctx.lineTo(s[s.length - 1].x, s[s.length - 1].y);
            ctx.stroke();
            break;
          }
          case 'path': case 'polyline': {
            ctx.lineJoin = 'round';
            ctx.beginPath(); s.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
            if (d.type === 'path' && s.length > 1) this._arrowHead(s[s.length - 2], s[s.length - 1], lw);
            break;
          }
          case 'circle': {
            const r = Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y);
            ctx.beginPath(); ctx.arc(s[0].x, s[0].y, Math.max(r, 0.5), 0, Math.PI * 2);
            ctx.fillStyle = hexA(col, 0.12); ctx.fill(); ctx.stroke();
            break;
          }
          case 'rrect': {
            const c = this._rrectCorners(s);
            ctx.beginPath(); c.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
            if (c.length > 2) { ctx.closePath(); ctx.fillStyle = hexA(col, 0.12); ctx.fill(); }
            ctx.stroke();
            break;
          }
          case 'arc': case 'curve': case 'dcurve': {
            const pts = this._curvePts(d.type, s);
            ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
            if (d.type === 'arc' && s[2]) { ctx.closePath(); ctx.fillStyle = hexA(col, 0.12); ctx.fill(); }
            ctx.stroke();
            break;
          }
          case 'arrowmarker': {
            const poly = this._arrowMarkerPoly(s[0], s[1], lw);
            ctx.beginPath(); poly.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath();
            ctx.fillStyle = hexA(col, 0.85); ctx.fill();
            break;
          }
          case 'markup': case 'markdown': {
            const poly = this._markPoly(s[0], d.type === 'markup');
            ctx.beginPath(); poly.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath();
            ctx.fill();
            break;
          }
        }
        ctx.restore();
        if (d === this.selected && !FREEHAND[d.type]) { // freehand strokes have too many points for handles
          ctx.save();
          ctx.fillStyle = T.handleFill;
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.5;
          const hr = Date.now() - this._lastTouch < 60e3 ? 7 : 4.5; // bigger handles while using a touch screen
          for (const q of s) { ctx.beginPath(); ctx.arc(q.x, q.y, hr, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
          ctx.restore();
        }
      }
      // Shift+drag quick measurement (temporary; cleared on the next click).
      if (this.quick) { ctx.save(); this._drawMeasure(this.quick, this._sp(this.quick)); ctx.restore(); }
    }

    // Filled arrowhead at b, pointing from a to b.
    _arrowHead(a, b, lw) {
      const ctx = this.ctx, ang = Math.atan2(b.y - a.y, b.x - a.x), len = 10 + 2 * lw;
      ctx.beginPath(); ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - len * Math.cos(ang - 0.45), b.y - len * Math.sin(ang - 0.45));
      ctx.lineTo(b.x - len * Math.cos(ang + 0.45), b.y - len * Math.sin(ang + 0.45));
      ctx.closePath(); ctx.fill();
    }
    // Rotated rectangle: points 0-1 are one side; point 2 sets how wide it is (perpendicular to that side).
    _rrectCorners(s) {
      if (!s[2]) return [s[0], s[1]];
      const vx = s[1].x - s[0].x, vy = s[1].y - s[0].y, L = Math.hypot(vx, vy) || 1;
      const nx = -vy / L, ny = vx / L, dist = (s[2].x - s[0].x) * nx + (s[2].y - s[0].y) * ny;
      return [s[0], s[1], { x: s[1].x + nx * dist, y: s[1].y + ny * dist }, { x: s[0].x + nx * dist, y: s[0].y + ny * dist }];
    }
    // Points along a curve. Curve: start, end, bend point (control). Arc: start, end, and a point the arc passes
    // through. Double curve: start, end, two bend points (S-curve).
    _curvePts(type, s) {
      const a = s[0], b = s[1];
      if (!s[2]) return [a, b];
      let c1 = s[2], c2 = null;
      if (type === 'arc') c1 = { x: 2 * s[2].x - (a.x + b.x) / 2, y: 2 * s[2].y - (a.y + b.y) / 2 }; // passes through s[2]
      if (type === 'dcurve' && s[3]) c2 = s[3];
      const out = [];
      for (let i = 0; i <= 40; i++) {
        const t = i / 40, u = 1 - t;
        out.push(c2
          ? { x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x, y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y }
          : { x: u * u * a.x + 2 * u * t * c1.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c1.y + t * t * b.y });
      }
      return out;
    }
    // Solid block arrow from a to b.
    _arrowMarkerPoly(a, b, lw) {
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, nx = -uy, ny = ux;
      const w = 3 + lw * 1.5, hw = w * 2.6, h = Math.min(L * 0.5, 14 + lw * 4);
      const bx = b.x - ux * h, by = b.y - uy * h;
      return [
        { x: a.x + nx * w, y: a.y + ny * w }, { x: bx + nx * w, y: by + ny * w }, { x: bx + nx * hw, y: by + ny * hw }, b,
        { x: bx - nx * hw, y: by - ny * hw }, { x: bx - nx * w, y: by - ny * w }, { x: a.x - nx * w, y: a.y - ny * w },
      ];
    }
    // Arrow mark up/down: tip at the point.
    _markPoly(p, up) {
      const k = up ? 1 : -1, x = p.x, y = p.y;
      return [{ x, y }, { x: x + 9, y: y + 10 * k }, { x: x + 4, y: y + 10 * k }, { x: x + 4, y: y + 22 * k }, { x: x - 4, y: y + 22 * k }, { x: x - 4, y: y + 10 * k }, { x: x - 9, y: y + 10 * k }];
    }

    // Parallel channel: points 0-1 are the first line; point 2 sets how far away the parallel line sits.
    _channelLines(s) {
      const a = s[0], b = s[1];
      if (!s[2]) return [[a, b]];
      const dx = b.x - a.x;
      const off = Math.abs(dx) < 1e-6 ? { x: s[2].x - a.x, y: 0 } : { x: 0, y: s[2].y - (a.y + ((s[2].x - a.x) * (b.y - a.y)) / dx) };
      return [[a, b], [{ x: a.x + off.x, y: a.y + off.y }, { x: b.x + off.x, y: b.y + off.y }]];
    }
    _drawChannel(d, s, col) {
      const ctx = this.ctx, lines = this._channelLines(s);
      if (lines[1]) {
        const [[a, b], [c, e]] = lines;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(e.x, e.y); ctx.lineTo(c.x, c.y); ctx.closePath();
        ctx.fillStyle = hexA(col, 0.1); ctx.fill();
        // dashed middle line
        ctx.save(); ctx.setLineDash([4, 4]); ctx.globalAlpha = 0.6;
        ctx.beginPath(); ctx.moveTo((a.x + c.x) / 2, (a.y + c.y) / 2); ctx.lineTo((b.x + e.x) / 2, (b.y + e.y) / 2); ctx.stroke();
        ctx.restore();
      }
      for (const [p, q] of lines) { ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
    }

    // Percent change between two points: arrow from the first to the second point, dashed price guides at both
    // ends, and a label with the % up/down (green/red unless recolored) and the price change.
    _drawPct(d, s, lw) {
      const ctx = this.ctx, T = this.theme, a = s[0], b = s[1];
      const p1 = d.points[0].p, p2 = d.points[1].p, diff = p2 - p1, up = diff >= 0;
      const col = d.color || (up ? T.up : T.down);
      const x0 = Math.min(a.x, b.x) - 10, x1 = Math.max(a.x, b.x) + 10;
      ctx.save();
      ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.globalAlpha = 0.8;
      ctx.beginPath();
      ctx.moveTo(x0, Math.round(a.y) + 0.5); ctx.lineTo(x1, Math.round(a.y) + 0.5);
      ctx.moveTo(x0, Math.round(b.y) + 0.5); ctx.lineTo(x1, Math.round(b.y) + 0.5);
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      if (Math.hypot(b.x - a.x, b.y - a.y) > 6) {
        const ang = Math.atan2(b.y - a.y, b.x - a.x), len = 10 + 2 * lw;
        ctx.beginPath(); ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - len * Math.cos(ang - 0.45), b.y - len * Math.sin(ang - 0.45));
        ctx.lineTo(b.x - len * Math.cos(ang + 0.45), b.y - len * Math.sin(ang + 0.45));
        ctx.closePath(); ctx.fill();
      }
      const sg = up ? '+' : '−';
      const l1 = `${sg}${p1 ? Math.abs((diff / p1) * 100).toFixed(2) : '0.00'}%`;
      const l2 = `${sg}${fmtNum(Math.abs(diff), this.precision)}`;
      const F1 = `700 15px ${FONT_FAMILY}`;
      ctx.font = F1; const w1 = ctx.measureText(l1).width;
      ctx.font = FONT; const w2 = ctx.measureText(l2).width;
      const bw = Math.max(w1, w2) + 16, bh = 40;
      // Label beside the end point, flipped to the left near the price axis; above for gains, below for losses.
      let bx = b.x + 10;
      if (bx + bw > this.plotW - 4) bx = b.x - 10 - bw;
      const mp = this.panes[0];
      const by = clamp(up ? b.y - bh - 4 : b.y + 4, mp.top + 2, mp.top + mp.h - bh - 2);
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, 5); else ctx.rect(bx, by, bw, bh);
      ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = F1; ctx.fillText(l1, bx + bw / 2, by + 13);
      ctx.font = FONT; ctx.fillText(l2, bx + bw / 2, by + 29);
      this._textBoxes.set(d, { x: bx, y: by, w: bw, h: bh });
    }

    // Text label anchored at its point (top-left). Multi-line; optional background box. Records its box for hit-testing.
    _drawText(d, at, col) {
      const ctx = this.ctx, size = d.size || 14, lines = String(d.text || 'Text').split('\n');
      ctx.font = `${size}px ${FONT_FAMILY}`;
      const lh = Math.round(size * 1.3), pad = d.bg ? 6 : 2;
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + pad * 2, h = lines.length * lh + pad * 2;
      const x = at.x, y = at.y;
      if (d.bg) {
        ctx.fillStyle = hexA(col, 0.15); ctx.fillRect(x, y, w, h);
        ctx.lineWidth = 1; ctx.strokeStyle = col; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      }
      ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      lines.forEach((l, k) => ctx.fillText(l, x + pad, y + pad + k * lh + (lh - size) / 2));
      this._textBoxes.set(d, { x, y, w, h });
    }

    _drawFib(d, s) {
      const ctx = this.ctx, main = this.panes[0];
      const p1 = d.points[0].p, p2 = d.points[1].p;
      const x0 = Math.min(s[0].x, s[1].x), x1 = Math.max(s[0].x, s[1].x);
      const ys = FIB.map((lv) => main.y(p2 + (p1 - p2) * lv));
      const levelColor = (k) => d.color || FIB_COLORS[k]; // a chosen color applies to every level
      for (let k = 0; k < FIB.length - 1; k++) {
        ctx.fillStyle = hexA(levelColor(k + 1), 0.08);
        ctx.fillRect(x0, Math.min(ys[k], ys[k + 1]), x1 - x0, Math.abs(ys[k + 1] - ys[k]));
      }
      ctx.lineWidth = d.width || 1;
      ctx.textBaseline = 'bottom';
      FIB.forEach((lv, k) => {
        ctx.strokeStyle = levelColor(k);
        ctx.beginPath(); ctx.moveTo(x0, Math.round(ys[k]) + 0.5); ctx.lineTo(x1, Math.round(ys[k]) + 0.5); ctx.stroke();
        ctx.fillStyle = levelColor(k);
        ctx.fillText(`${lv} (${fmtNum(p2 + (p1 - p2) * lv, this.precision)})`, x0 + 4, ys[k] - 2);
      });
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = hexA('#787b86', 0.8);
      ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y); ctx.lineTo(s[1].x, s[1].y); ctx.stroke();
    }

    _drawMeasure(d, s) {
      const ctx = this.ctx, T = this.theme;
      const p1 = d.points[0].p, p2 = d.points[1].p, diff = p2 - p1, up = diff >= 0;
      const bars = Math.round(this.timeToIndex(d.points[1].t) - this.timeToIndex(d.points[0].t));
      const col = up ? T.up : T.down;
      const x = Math.min(s[0].x, s[1].x), y = Math.min(s[0].y, s[1].y), w = Math.abs(s[1].x - s[0].x), h = Math.abs(s[1].y - s[0].y);
      ctx.fillStyle = hexA(col, 0.16);
      ctx.fillRect(x, y, w, h); // shaded box only: no cross through the middle (it hid the candles)
      const mx = x + w / 2;
      // Percentage first and larger, then the price change, then bars and time.
      const sg = up ? '+' : '−';
      const l1 = `${sg}${p1 ? Math.abs((diff / p1) * 100).toFixed(2) : '0.00'}%`;
      const span = this._pf() ? `${Math.abs(bars)} column${Math.abs(bars) === 1 ? '' : 's'}` // P&F: columns, not time
        : `${Math.abs(bars)} bars, ${fmtDur(Math.abs(bars) * this.intervalMs)}`;
      const l2 = `${sg}${fmtNum(Math.abs(diff), this.precision)}  ·  ${span}`;
      const F1 = `700 15px ${FONT_FAMILY}`;
      ctx.font = F1; const w1 = ctx.measureText(l1).width;
      ctx.font = FONT; const w2 = ctx.measureText(l2).width;
      const bw = Math.max(w1, w2) + 18, bh = 42;
      const by = up ? y - bh - 6 : y + h + 6;
      ctx.fillStyle = col;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(mx - bw / 2, by, bw, bh, 5); else ctx.rect(mx - bw / 2, by, bw, bh);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = F1; ctx.fillText(l1, mx, by + 14);
      ctx.font = FONT; ctx.fillText(l2, mx, by + 31);
    }

    /* ---------- axes ---------- */
    _axisLabel(y, text, bg, fg, sub) {
      const ctx = this.ctx, x0 = this.plotW, h = sub ? 32 : 18;
      const top = clamp(y - 9, 0, this.bottom - h);
      ctx.fillStyle = bg;
      ctx.fillRect(x0 + 1, top, this.w - x0 - 1, h);
      ctx.fillStyle = fg;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = FONT;
      ctx.fillText(text, x0 + 7, top + 9);
      if (sub) ctx.fillText(sub, x0 + 7, top + 23);
    }

    _drawPriceAxis() {
      const ctx = this.ctx, T = this.theme, x0 = this.plotW, main = this.panes[0];
      ctx.fillStyle = this._bgFill();
      ctx.fillRect(x0, 0, this.w - x0, this.h);
      ctx.strokeStyle = T.border;
      ctx.beginPath(); ctx.moveTo(x0 + 0.5, 0); ctx.lineTo(x0 + 0.5, this.bottom); ctx.stroke();
      ctx.fillStyle = T.text;
      ctx.textAlign = 'left';
      ctx.font = FONT;
      for (const p of this.panes) {
        const d = p.kind === 'main' ? Math.min(stepDecimals(p.step), this.precision + 1) : stepDecimals(p.step);
        for (const v of p.ticks) {
          const y = p.y(v);
          if (y < p.top + 8 || y > p.top + p.h - 6) continue;
          ctx.fillText(fmtNum(v, d), x0 + 7, y);
        }
      }
      // Latest value of each bottom-pane indicator line, tagged on the axis at the line's height.
      const n = this.candles.length;
      for (const p of this.panes.slice(1)) {
        const ind = p.ind;
        if (ind.hidden || !ind.result || !n) continue;
        const cols = this._colors(ind), tags = [];
        const series = ind.result.lines.map((l, k) => ({ v: l[n - 1], c: cols[k] }));
        if (ind.result.hist) { const h = ind.result.hist[n - 1]; series.unshift({ v: h, c: h >= 0 ? '#26a69a' : '#ff5252' }); }
        for (const s of series) {
          if (!Number.isFinite(s.v)) continue;
          const y = p.y(s.v);
          if (y >= p.top && y <= p.top + p.h) tags.push({ y, s });
        }
        tags.sort((a, b) => a.y - b.y);
        for (let k = 1; k < tags.length; k++) if (tags[k].y - tags[k - 1].y < 18) tags[k].y = tags[k - 1].y + 18; // no overlaps
        const unit = Indicators.DEFS[ind.id].unit || '';
        for (const t of tags) this._axisLabel(t.y, fmtAuto(t.s.v) + unit, t.s.c, '#fff');
      }
      // Value bubbles for price-chart overlays that ask for them (VWAP and its bands).
      if (n) {
        const tags = [];
        for (const ind of this.indicators) {
          const def = Indicators.DEFS[ind.id];
          if (!def.overlay || !def.bubble || ind.hidden || !ind.result) continue;
          const cols = this._colors(ind);
          ind.result.lines.forEach((l, k) => {
            const v = l[n - 1];
            if (!Number.isFinite(v)) return;
            const y = main.y(v);
            if (y >= 0 && y <= main.h) tags.push({ y, v, c: cols[k] });
          });
        }
        tags.sort((a, b) => a.y - b.y);
        for (let k = 1; k < tags.length; k++) if (tags[k].y - tags[k - 1].y < 18) tags[k].y = tags[k - 1].y + 18;
        for (const t of tags) this._axisLabel(t.y, fmtNum(t.v, this.precision), t.c, '#000');
      }
      for (const dr of this.drawings) {
        if (dr.type !== 'hline' && dr.type !== 'alert') continue;
        const y = main.y(dr.points[0].p);
        if (y < 0 || y > main.h) continue;
        this._axisLabel(y, fmtNum(dr.points[0].p, this.precision), dr.type === 'alert' && dr.triggered ? T.text : this._color(dr), '#fff');
      }
      const last = this.candles[this.candles.length - 1];
      if (this.ext && this.opts.lastLine && last) {
        let ye = main.y(this.ext.price);
        const yl = main.y(last.c);
        if (Math.abs(ye - yl) < 19) ye = this.ext.price >= last.c ? yl - 19 : yl + 19; // don't cover the close label
        if (ye >= 0 && ye <= main.h) {
          this._axisLabel(ye, fmtNum(this.ext.price, this.precision), EXT_COLOR, '#fff');
          // Session tag just left of the axis, e.g. "Overnight".
          const ctx = this.ctx, text = this.ext.label, top = clamp(ye - 9, 0, this.bottom - 18);
          ctx.font = FONT;
          const w = ctx.measureText(text).width + 12;
          ctx.fillStyle = EXT_COLOR;
          ctx.fillRect(this.plotW - w, top, w, 18);
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'left';
          ctx.fillText(text, this.plotW - w + 6, top + 9);
        }
      }
      if (last) {
        const y = main.y(last.c);
        if (y >= 0 && y <= main.h) {
          let sub = '';
          const rem = last.t + this.intervalMs - Date.now();
          if (rem > 0 && this.intervalMs <= 864e5 && this.info.countdown !== false && this.opts.countdown) {
            const s = Math.floor(rem / 1000), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
            sub = hh ? `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}` : `${pad2(mm)}:${pad2(ss)}`;
          }
          this._axisLabel(y, fmtNum(last.c, this.precision), last.c >= last.o ? T.up : T.down, '#fff', sub);
        }
      }
    }

    _drawTimeAxis(ticks) {
      const ctx = this.ctx, T = this.theme;
      ctx.fillStyle = this._bgFill();
      ctx.fillRect(0, this.bottom, this.w, TIME_H);
      ctx.strokeStyle = T.border;
      ctx.beginPath(); ctx.moveTo(0, this.bottom + 0.5); ctx.lineTo(this.w, this.bottom + 0.5); ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let lastX = -Infinity;
      for (const tk of ticks) {
        const x = this.x(tk.i);
        ctx.font = (tk.major ? '600 ' : '') + FONT;
        const w = ctx.measureText(tk.label).width;
        if (x - w / 2 < lastX + 10 || x + w / 2 > this.plotW) continue;
        ctx.fillStyle = tk.major ? T.strong : T.text;
        ctx.fillText(tk.label, x, this.bottom + TIME_H / 2);
        lastX = x + w / 2;
      }
    }

    _drawCrosshair() {
      const m = this.mouse;
      if (!m || m.x < 0 || m.x >= this.plotW || m.y < 0 || m.y >= this.bottom) return;
      if (this.drag && (this.drag.kind === 'pan' || this.drag.kind === 'move')) return;
      const ctx = this.ctx, T = this.theme;
      const idx = Math.round(this.idxAt(m.x));
      const cx = Math.round(this.x(idx)) + 0.5, cy = Math.round(m.y) + 0.5;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = T.cross;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, 0); ctx.lineTo(cx, this.bottom);
      ctx.moveTo(0, cy); ctx.lineTo(this.plotW, cy);
      ctx.stroke();
      ctx.restore();
      const pane = this.panes.find((p) => m.y >= p.top && m.y < p.top + p.h);
      if (pane) {
        const v = pane.v(m.y);
        this._axisLabel(m.y, pane.kind === 'main' ? fmtNum(v, this.precision) : fmtAuto(v), T.crossLabel, '#fff');
      }
      const text = this._fmtFull(this._barTime(idx)); // future bars: the same dates as the time axis
      ctx.font = FONT;
      const w = ctx.measureText(text).width + 16;
      const bx = clamp(cx - w / 2, 0, this.plotW - w);
      ctx.fillStyle = T.crossLabel;
      ctx.fillRect(bx, this.bottom + 1, w, TIME_H - 1);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + w / 2, this.bottom + TIME_H / 2);
    }

    /* ================= legend (DOM) ================= */
    _buildLegend() {
      this._legendKey = '';
      this.legendEl.innerHTML = '<div class="lg-title"><span class="lg-head"></span><span class="lg-ohlc"></span></div><div class="lg-rows"></div>';
      this.paneLegendEls.forEach((e) => e.remove());
      this.paneLegendEls = [];
      this.refs = { head: this.legendEl.querySelector('.lg-head'), ohlc: this.legendEl.querySelector('.lg-ohlc'), inds: {} };
      const rows = this.legendEl.querySelector('.lg-rows');
      for (const ind of this.indicators) {
        const def = Indicators.DEFS[ind.id];
        const row = document.createElement('div');
        row.className = 'lg-row' + (def.profile ? ' lg-vp' : '') + (ind.hidden ? ' is-hidden' : '');
        row.dataset.uid = ind.uid;
        // Volume profile: plain-English name and an always-visible on/off eye, so it's one click to hide.
        const quickToggle = def.profile
          ? `<button class="lg-eye" data-act="toggle" title="${ind.hidden ? 'Show' : 'Hide'} volume profile" aria-pressed="${!ind.hidden}">${ind.hidden ? ICON.eyeOff : ICON.eye}</button>` : '';
        const name = def.profile ? 'Volume Profile' : Indicators.label(ind);
        row.innerHTML = `<span class="lg-name">${esc(name)}</span>${quickToggle}<span class="lg-vals"></span>` +
          `<span class="lg-btns">${def.profile ? '' : `<button data-act="toggle" title="${ind.hidden ? 'Show' : 'Hide'}">${ind.hidden ? ICON.eyeOff : ICON.eye}</button>`}` +
          `<button data-act="edit" title="Settings">${ICON.gear}</button><button data-act="remove" title="Remove">${ICON.close}</button></span>`;
        this.refs.inds[ind.uid] = row.querySelector('.lg-vals');
        // The volume profile's row goes first, right under the symbol (top left), and stays there with its eye
        // even when the legend is folded away on a phone.
        if (def.profile) rows.prepend(row);
        else if (def.overlay) rows.appendChild(row);
        else {
          const pl = document.createElement('div');
          pl.className = 'legend pane-legend';
          pl.appendChild(row);
          this.el.appendChild(pl);
          this.paneLegendEls.push(pl);
        }
      }
      this._legendTitle();
    }

    _legendTitle() {
      if (!this.refs) return;
      const i = this.info;
      // Symbol and timeframe only; the data source is shown in the status bar and the details panel.
      // i.logo: optional company-logo markup built (and escaped) by app.js.
      this.refs.head.innerHTML = `${i.logo || ''}<span class="lg-sym">${esc(i.symbol)}</span><span class="lg-meta">· ${esc(i.interval)}</span>`;
    }

    _positionLegends() {
      this.panes.slice(1).forEach((p, k) => { const el = this.paneLegendEls[k]; if (el) el.style.top = p.top + 4 + 'px'; });
    }

    _updateLegend() {
      const n = this.candles.length;
      if (!n || !this.refs) return;
      let i = n - 1;
      const m = this.mouse;
      if (m && m.x >= 0 && m.x < this.plotW && m.y >= 0 && m.y < this.bottom) i = clamp(Math.round(this.idxAt(m.x)), 0, n - 1);
      // Same bar and nothing redrawn since the last update (pointer moved within one bar): nothing to change.
      const key = i + '|' + this._gen;
      if (key === this._legendKey) return;
      this._legendKey = key;
      const k = this.view[i], raw = this.candles[i], prev = i > 0 ? this.candles[i - 1] : null;
      const base = prev ? prev.c : raw.o, ch = raw.c - base, pct = base ? (ch / Math.abs(base)) * 100 : 0;
      const cls = ch >= 0 ? 'up' : 'down', sg = ch >= 0 ? '+' : '', f = (v) => fmtNum(v, this.precision);
      this.refs.ohlc.innerHTML =
        `<span class="k">O</span><span class="${cls}">${f(k.o)}</span><span class="k">H</span><span class="${cls}">${f(k.h)}</span>` +
        `<span class="k">L</span><span class="${cls}">${f(k.l)}</span><span class="k">C</span><span class="${cls}">${f(k.c)}</span>` +
        `<span class="${cls}">${sg}${f(ch)} (${sg}${pct.toFixed(2)}%)</span><span class="k">Vol</span><span class="${cls}">${fmtVol(raw.v)}</span>`;
      for (const ind of this.indicators) {
        const el = this.refs.inds[ind.uid];
        if (!el || !ind.result) continue;
        const def = Indicators.DEFS[ind.id], cols = this._colors(ind);
        if (def.profile) {
          const pr = ind.result.profile, span = ind.result.meta && ind.result.meta.label;
          el.innerHTML = ind.hidden ? '' : pr
            ? `<span class="k">${esc(span || '')}</span><span style="color:${cols[2]}">POC ${f(pr.pocPrice)}</span><span class="k">VA</span><span>${f(pr.val)} – ${f(pr.vah)}</span>`
            : `<span class="k">${ind.result.status === 'loading' ? 'loading…' : esc(ind.result.status)}</span>`;
          continue;
        }
        const fv = (v) => (def.overlay ? f(v) : Number.isFinite(v) ? fmtAuto(v) + (def.unit || '') : '—');
        const vc = def.valueColor, colAt = (line, j) => (vc && vc.line === j && !(ind.colors && ind.colors[j]) && Number.isFinite(line[i]) ? vc.color(line[i]) : cols[j]);
        let html = ind.result.lines.map((line, j) => `<span style="color:${colAt(line, j)}">${fv(line[i])}</span>`).join('');
        if (ind.result.hist) { const h = ind.result.hist[i]; html = `<span class="${h >= 0 ? 'up' : 'down'}">${fv(h)}</span>` + html; }
        if (def.external || def.breadth) { // where the numbers come from, or why there are none
          const meta = ind.result.meta || {}, st = ind.result.status;
          html += `<span class="k">${esc(st && !meta.label ? st : meta.label || '')}</span>`;
        }
        el.innerHTML = html;
      }
    }

    /* ================= interaction ================= */
    _bind() {
      const c = this.canvas;
      // Touch (phones/tablets): one finger pans, two fingers pinch-zoom, a long press opens the menu that
      // right-click opens, and a tap leaves the crosshair where you tapped so the legend shows that bar.
      this._touches = new Map();
      this._pinch = null;
      this._lp = null;
      this._lastTouch = 0;
      const dropRect = () => { this._rect = null; };
      window.addEventListener('scroll', dropRect, { capture: true, passive: true });
      window.addEventListener('resize', dropRect);
      c.addEventListener('pointerenter', dropRect);
      c.addEventListener('pointerdown', (e) => { this._rect = null; if (e.pointerType === 'touch' && this._touchDown(e)) return; this._down(e); });
      window.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch' && this._touchMove(e)) return; this._move(e); });
      window.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch' && this._touchUp(e)) return; this._up(e); });
      window.addEventListener('pointercancel', (e) => { if (e.pointerType === 'touch') this._touchUp(e, true); });
      c.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch' && !this.drag) { this.mouse = null; this.requestOverlay(); } });
      c.addEventListener('wheel', (e) => this._wheel(e), { passive: false });
      c.addEventListener('dblclick', (e) => this._dbl(e));
      c.addEventListener('contextmenu', (e) => {
        if (Date.now() - this._lastTouch < 1500) { e.preventDefault(); return; } // touch: our own long press handles it
        this._context(e);
      });
      this.el.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-act]');
        if (!b) {
          // Tap the symbol title to fold the indicator list away (handy on a phone); tap a row to show its buttons.
          if (e.target.closest('.lg-head')) { this.legendMin = !this.legendMin; this.legendEl.classList.toggle('min', this.legendMin); return; }
          const r = e.target.closest('.lg-row');
          if (r) { const was = r.classList.contains('open'); this.el.querySelectorAll('.lg-row.open').forEach((x) => x.classList.remove('open')); r.classList.toggle('open', !was); }
          return;
        }
        const row = b.closest('.lg-row');
        if (row && this.cb.onIndicatorAction) this.cb.onIndicatorAction(b.dataset.act, Number(row.dataset.uid));
      });
    }

    // Returns true when the touch event was fully handled here (the mouse-style handlers are skipped).
    _touchDown(e) {
      this._lastTouch = Date.now();
      const p = this._pos(e);
      this._touches.set(e.pointerId, p);
      if (this._touches.size === 2 && this.candles.length) {
        this._cancelLongPress();
        if (this.drag && (this.drag.kind === 'pan' || this.drag.kind === 'pfpan')) this.drag = null;
        else if (this.drag) return true; // a drawing is being dragged: ignore the second finger
        const [a, b] = [...this._touches.values()];
        const mid = Math.min((a.x + b.x) / 2, this.plotW);
        this._pinch = { d0: Math.max(30, Math.hypot(a.x - b.x, a.y - b.y)), sp0: this.spacing, idx: this.idxAt(mid), bs0: this._pfBs || 11 };
        this.mouse = null;
        this.requestRender();
        return true;
      }
      if (this._touches.size > 1) return true;
      this._lp = { id: e.pointerId, x: p.x, y: p.y, cx: e.clientX, cy: e.clientY, timer: setTimeout(() => this._longPress(), 500) };
      return false;
    }
    _touchMove(e) {
      if (!this._touches.has(e.pointerId)) return false;
      const p = this._pos(e);
      this._touches.set(e.pointerId, p);
      if (this._lp && this._lp.id === e.pointerId && Math.hypot(p.x - this._lp.x, p.y - this._lp.y) > 8) this._cancelLongPress();
      if (this._pinch) {
        if (this._touches.size < 2) return true;
        const [a, b] = [...this._touches.values()];
        const f = Math.max(30, Math.hypot(a.x - b.x, a.y - b.y)) / this._pinch.d0;
        if (this.mode === 'pf') this.pfView.bs = clamp(this._pinch.bs0 * f, 5, 30);
        else {
          // Zoom, and keep the bar that started under the fingers under them (so two fingers also pan).
          this.spacing = clamp(this._pinch.sp0 * f, MIN_SPACING, 80);
          this.right = this._pinch.idx + (this.plotW - Math.min((a.x + b.x) / 2, this.plotW)) / this.spacing;
          this._clampRight();
          this._needHistory();
        }
        this.requestRender();
        return true;
      }
      return this._touches.size > 1;
    }
    _touchUp(e, cancelled) {
      if (!this._touches.has(e.pointerId)) return false;
      const start = this._lp && this._lp.id === e.pointerId ? this._lp : null;
      this._touches.delete(e.pointerId);
      this._cancelLongPress();
      if (this._pinch) {
        if (!this._touches.size) this._pinch = null;
        return true;
      }
      if (this._touches.size) return true;
      const wasPan = this.drag && this.drag.kind === 'pan';
      if (!cancelled) this._up(e); else { this.drag = null; this.requestRender(); }
      // A tap (no drag) leaves the crosshair there so the legend shows that bar; after a drag, hide it.
      const p = this._pos(e);
      const tap = start && Math.hypot(p.x - start.x, p.y - start.y) <= 8;
      if (!(tap && wasPan && this.tool === 'cursor')) this.mouse = null;
      this.requestRender();
      return true;
    }
    _cancelLongPress() { if (this._lp) { clearTimeout(this._lp.timer); this._lp = null; } }
    _longPress() {
      const lp = this._lp;
      this._lp = null;
      if (!lp || this._pinch) return;
      const d = this.drag;
      if (d && d.moved) return;
      if (d && d.kind !== 'pan' && d.kind !== 'pfpan' && d.kind !== 'move' && d.kind !== 'handle' && d.kind !== 'draft') return;
      this.drag = null;
      if (d && d.kind === 'draft') { this._cancelDraft(); return; } // like right-click: cancel the drawing
      this.mouse = null;
      this._context({ preventDefault() {}, clientX: lp.cx, clientY: lp.cy, touch: true });
    }

    // The canvas position is cached (reading it on every move forces a layout); dropped on resize, scroll,
    // window resize and whenever the pointer enters or presses on the canvas.
    _pos(e) {
      const r = this._rect || (this._rect = this.canvas.getBoundingClientRect());
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    _paneAt(y) { return this.panes.find((p) => y >= p.top && y < p.top + p.h); }

    _rawPt(p) { return { i: this.idxAt(p.x), p: this.panes[0].v(p.y) }; }
    _snap(p) {
      const main = this.panes[0];
      const i = Math.round(this.idxAt(p.x));
      let price = main.v(p.y);
      const g = this._pf();
      if (g) { // P&F: snaps to the column; with the magnet on, to the middle of the box too
        // ...except price levels (horizontal lines and rays, alerts), which lock onto the nearest box edge.
        const type = this.draft ? this.draft.type : this.drag && this.drag.kind === 'handle' ? this.drag.d.type : this.tool;
        const level = type === 'hline' || type === 'hray' || type === 'alert';
        if (this.magnet) price = g.priceOf(level ? Math.round(g.rowOf(price)) : Math.floor(g.rowOf(price)) + 0.5);
        return { t: this.indexToTime(i), p: price };
      }
      this._snapHit = null;
      if (this.magnet && this.view.length) {
        /* Magnet: points lock onto candle wicks. The high or low of the candle under the pointer, or of a neighbour
         * within ~20 px, grabs the point from up to 30 px away (40 px after a touch); open and close only from 10 px
         * on the candle under the pointer. The nearest wins, with sideways distance counting a little less. */
        const touch = Date.now() - (this._lastTouch || 0) < 60000;
        const wick = touch ? 40 : 30, body = touch ? 14 : 10;
        const bw = Math.abs(this.x(1) - this.x(0)) || 6;
        const span = Math.max(1, Math.min(3, Math.round(20 / bw)));
        let best = null, bd = Infinity;
        for (let j = i - span; j <= i + span; j++) {
          if (j < 0 || j >= this.view.length) continue;
          const k = this.view[j], dx = Math.abs(this.x(j) - p.x);
          const cands = j === i ? [[k.h, wick], [k.l, wick], [k.o, body], [k.c, body]] : [[k.h, wick], [k.l, wick]];
          for (const [v, r] of cands) {
            const dy = Math.abs(main.y(v) - p.y);
            if (v == null || dy > r) continue;
            const d = Math.hypot(dx * 0.6, dy) + (r === body ? 3 : 0);
            if (d < bd) { bd = d; best = { j, v }; }
          }
        }
        if (best) {
          this._snapHit = { x: this.x(best.j), y: main.y(best.v) };
          return { t: this.indexToTime(best.j), p: best.v };
        }
      }
      return { t: this.indexToTime(i), p: price };
    }

    // While placing a drawing or dragging one of its points with the magnet on: a ring where the point will lock.
    _drawSnapRing() {
      const m = this.mouse;
      if (!this.magnet || !m || m.x < 0 || m.x >= this.plotW || m.y < 0 || m.y >= this.bottom) return;
      const placing = this.tool !== 'cursor' && !FREEHAND[this.tool];
      const dragging = this.drag && this.drag.handle != null;
      if (!placing && !dragging) return;
      const main = this.panes[0];
      if (!main || m.y >= main.top + main.h) return;
      this._snap(m);
      const s = this._snapHit;
      if (!s) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = this.theme.crossLabel;
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(s.x, s.y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    // touch: a fingertip is far less precise than a mouse, so drawings (and especially the selected one and its
    // handles) can be grabbed from further away.
    _hit(p, touch) {
      try {
        if (this.selected && !FREEHAND[this.selected.type]) {
          const s = this._sp(this.selected), r = touch ? 22 : 8;
          let best = -1, bd = r;
          for (let k = 0; k < s.length; k++) { const dd = Math.hypot(p.x - s[k].x, p.y - s[k].y); if (dd < bd) { bd = dd; best = k; } }
          if (best >= 0) return { d: this.selected, handle: best };
          if (touch) { this._tol = 24; if (this._hitTest(this.selected, p)) return { d: this.selected, handle: null }; }
        }
        this._tol = touch ? 16 : 6;
        for (let j = this.drawings.length - 1; j >= 0; j--) {
          const d = this.drawings[j];
          if (d !== this.draft && this._vis(d) && this._hitTest(d, p)) return { d, handle: null };
        }
        return null;
      } finally {
        this._tol = 6;
      }
    }

    _hitTest(d, p) {
      const s = this._sp(d), tol = this._tol || 6;
      switch (d.type) {
        case 'trend': return distSeg(p, s[0], s[1]) < tol;
        case 'ray': return distSeg(p, s[0], this._rayEnd(s[0], s[1])) < tol;
        case 'hline': case 'alert': return Math.abs(p.y - s[0].y) < tol && p.x < this.plotW;
        case 'rect': case 'measure': {
          const x0 = Math.min(s[0].x, s[1].x) - tol, x1 = Math.max(s[0].x, s[1].x) + tol;
          const y0 = Math.min(s[0].y, s[1].y) - tol, y1 = Math.max(s[0].y, s[1].y) + tol;
          return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
        }
        case 'fib': {
          const x0 = Math.min(s[0].x, s[1].x) - tol, x1 = Math.max(s[0].x, s[1].x) + tol;
          if (p.x < x0 || p.x > x1) return false;
          const p1 = d.points[0].p, p2 = d.points[1].p, main = this.panes[0];
          return FIB.some((lv) => Math.abs(main.y(p2 + (p1 - p2) * lv) - p.y) < tol);
        }
        case 'xline': return distSeg(p, this._rayEnd(s[1], s[0]), this._rayEnd(s[0], s[1])) < tol;
        case 'hray': return Math.abs(p.y - s[0].y) < tol && p.x >= s[0].x - tol && p.x < this.plotW;
        case 'vline': return Math.abs(p.x - s[0].x) < tol;
        case 'arrow': return distSeg(p, s[0], s[1]) < tol + 2;
        case 'channel': {
          const lines = this._channelLines(s);
          if (lines.some(([a, b]) => distSeg(p, a, b) < tol)) return true;
          return lines[1] ? inPolygon(p, [lines[0][0], lines[0][1], lines[1][1], lines[1][0]]) : false;
        }
        case 'ellipse': {
          const cx = (s[0].x + s[1].x) / 2, cy = (s[0].y + s[1].y) / 2;
          const rx = Math.abs(s[1].x - s[0].x) / 2 + tol, ry = Math.abs(s[1].y - s[0].y) / 2 + tol;
          return ((p.x - cx) / rx) ** 2 + ((p.y - cy) / ry) ** 2 <= 1;
        }
        case 'triangle':
          if (!s[2]) return distSeg(p, s[0], s[1]) < tol;
          return inPolygon(p, s) || [[0, 1], [1, 2], [2, 0]].some(([a, b]) => distSeg(p, s[a], s[b]) < tol);
        case 'brush': case 'highlighter': case 'path': case 'polyline': {
          const extra = d.type === 'highlighter' ? (d.width || 12) / 2 : 0;
          for (let i = 0; i < s.length - 1; i++) if (distSeg(p, s[i], s[i + 1]) < tol + extra) return true;
          return false;
        }
        case 'circle': return Math.hypot(p.x - s[0].x, p.y - s[0].y) <= Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y) + tol;
        case 'rrect': {
          const c = this._rrectCorners(s);
          if (c.length < 4) return distSeg(p, c[0], c[1]) < tol;
          return inPolygon(p, c) || c.some((q, i) => distSeg(p, q, c[(i + 1) % 4]) < tol);
        }
        case 'arc': case 'curve': case 'dcurve': {
          const pts = this._curvePts(d.type, s);
          for (let i = 0; i < pts.length - 1; i++) if (distSeg(p, pts[i], pts[i + 1]) < tol) return true;
          return d.type === 'arc' && !!s[2] && inPolygon(p, pts);
        }
        case 'arrowmarker': return inPolygon(p, this._arrowMarkerPoly(s[0], s[1], d.width || 1.5)) || distSeg(p, s[0], s[1]) < tol;
        case 'markup': case 'markdown': return inPolygon(p, this._markPoly(s[0], d.type === 'markup')) || Math.hypot(p.x - s[0].x, p.y - s[0].y) < 10;
        case 'pct': {
          if (distSeg(p, s[0], s[1]) < tol + 2) return true;
          const b = this._textBoxes.get(d); // the % label is clickable too
          return !!b && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
        }
        case 'text': {
          const b = this._textBoxes.get(d);
          return !!b && p.x >= b.x - tol && p.x <= b.x + b.w + tol && p.y >= b.y - tol && p.y <= b.y + b.h + tol;
        }
      }
      return false;
    }

    _down(e) {
      if (e.button !== 0 || !this.candles.length) return;
      const p = this._pos(e);
      if (this.mode === 'pf') { this._pfDown(p, e); return; }
      this.mouse = p;
      const pane = this._paneAt(p.y), main = this.panes[0];
      if (p.x >= this.plotW) {
        if (pane === main) {
          this.manual = { min: main.min, max: main.max };
          this.autoScale = false;
          if (this.cb.onAutoScale) this.cb.onAutoScale(false);
          this.drag = { kind: 'pscale', y0: p.y, r0: { ...this.manual } };
        }
        return;
      }
      if (p.y >= this.bottom) { this.drag = { kind: 'tscale', x0: p.x, sp0: this.spacing }; return; }
      const divider = this._dividerAt(p);
      if (divider) { this.drag = { kind: 'divider', pane: divider, y0: p.y, h0: divider.h }; this._cursor(); return; }
      // Quick measure: Shift+drag (or Shift+click, move, click) anywhere on the price chart.
      if (this.quickPending) { this.quickPending = false; this.requestRender(); return; } // second click ends it
      if (this.quick) { this.quick = null; this.requestRender(); }                         // any click clears the last one
      if (e.shiftKey && this.tool === 'cursor' && pane === main) {
        const pt = this._snap(p);
        this.quick = { type: 'measure', points: [pt, { ...pt }] };
        this.drag = { kind: 'quick', x0: p.x, y0: p.y };
        this.requestRender();
        return;
      }
      if (this.tool !== 'cursor' && pane === main) { this._place(p, e); return; }
      if (pane === main) {
        const hit = this._hit(p, e.pointerType === 'touch');
        if (hit) {
          this.selected = hit.d;
          this.drag = { kind: hit.handle != null ? 'handle' : 'move', d: hit.d, handle: hit.handle, start: this._rawPt(p), orig: hit.d.points.map((q) => ({ ...q })), moved: false,
            x0: p.x, y0: p.y, touch: e.pointerType === 'touch' };
          this.requestRender();
          return;
        }
      }
      this.selected = null;
      this.drag = { kind: 'pan', x0: p.x, y0: p.y, right0: this.right, r0: !this.autoScale && this.manual ? { ...this.manual } : null, pane };
      this._cursor();
      this.requestRender();
    }

    // P&F chart: drawing tools, Shift+drag measure and picking/moving drawings work inside the box grid like on the
    // candle chart; a plain drag anywhere else (or on empty grid) scrolls through the columns.
    _inPfGrid(p) { const g = this._pf(); return !!g && p.x >= g.x0 && p.x < g.x1 && p.y >= g.top && p.y < g.y1; }
    _pfDown(p, e) {
      this.mouse = p;
      const inGrid = this._inPfGrid(p);
      if (this.quickPending) { this.quickPending = false; this.requestRender(); return; }
      if (this.quick) { this.quick = null; this.requestRender(); }
      if (inGrid && this.tool !== 'cursor') { this._place(p, e); return; }
      if (inGrid && e.shiftKey) {
        const pt = this._snap(p);
        this.quick = { type: 'measure', points: [pt, { ...pt }] };
        this.drag = { kind: 'quick', x0: p.x, y0: p.y };
        this.requestRender();
        return;
      }
      const hit = inGrid ? this._hit(p, e.pointerType === 'touch') : null;
      if (hit) {
        this.selected = hit.d;
        this.drag = { kind: hit.handle != null ? 'handle' : 'move', d: hit.d, handle: hit.handle, start: this._rawPt(p), orig: hit.d.points.map((q) => ({ ...q })), moved: false,
          x0: p.x, y0: p.y, touch: e.pointerType === 'touch' };
        this._cursor(p, hit);
        this.requestRender();
        return;
      }
      if (this.selected) { this.selected = null; this.requestRender(); }
      this.drag = { kind: 'pfpan', x0: p.x, y0: p.y, off0: this.pfView.offset, v0: this.pfView.vOff || 0 };
      this.canvas.style.cursor = 'grabbing';
    }

    _place(p, e) {
      if (FREEHAND[this.tool]) { // brush / highlighter: points are recorded while dragging
        this.draft = this._newDrawing(this.tool, [this._ptAt(p.x, p.y)]);
        this.drawings.push(this.draft);
        this.drag = { kind: 'brush', lx: p.x, ly: p.y };
        this.requestRender();
        return;
      }
      const need = TOOL_POINTS[this.tool] || 2;
      const pt = this.draft ? this.draft.points[this.draft.points.length - 1] : this._snap(p); // keeps a Shift-constrained point
      if (need === 1) {
        const d = this._newDrawing(this.tool, [pt]);
        this.drawings.push(d);
        this.selected = d;
        this._finishTool();
        if (d.type === 'text' && this.cb.onEditText) this.cb.onEditText(d, true);
        return;
      }
      if (!this.draft) {
        this.draft = this._newDrawing(this.tool, [pt, { ...pt }]);
        this.drawings.push(this.draft);
        // Two-point tools can also be drawn by press-drag-release.
        if (need === 2) this.drag = { kind: 'draft', x0: p.x, y0: p.y };
      } else if (this.draft.points.length < need) {
        this.draft.points.push({ ...pt }); // three-point tools: fix this point, start the next
      } else {
        this.selected = this.draft;
        this.draft = null;
        this._finishTool();
      }
      this.requestRender();
    }

    // Path / polyline: drop the point that was following the mouse (and double-click duplicates), then finish.
    _finishMulti() {
      const d = this.draft;
      if (!d) return;
      d.points.pop();
      d.points = d.points.filter((q, i, a) => i === 0 || Math.abs(this.timeToIndex(q.t) - this.timeToIndex(a[i - 1].t)) > 1e-6 || Math.abs(q.p - a[i - 1].p) > 1e-9);
      if (d.points.length < 2) { this._cancelDraft(); return; }
      this.selected = d;
      this.draft = null;
      this.drag = null;
      this._finishTool();
    }
    _isMultiDraft() { return !!this.draft && TOOL_POINTS[this.draft.type] === Infinity; }

    // Screen point -> {t, p} without snapping (used for Shift-constrained shapes).
    _ptAt(x, y) { return { t: this.indexToTime(this.idxAt(x)), p: this.panes[0].v(y) }; }

    // Where the moving point of a draft goes; with Shift, rectangles and ellipses become squares and circles.
    _draftPoint(p, e) {
      const d = this.draft;
      if (e && e.shiftKey && (d.type === 'rect' || d.type === 'ellipse')) {
        const a = this._sp(d)[0], dx = p.x - a.x, dy = p.y - a.y, m = Math.max(Math.abs(dx), Math.abs(dy));
        return this._ptAt(a.x + (dx < 0 ? -m : m), a.y + (dy < 0 ? -m : m));
      }
      return this._snap(p);
    }

    _finishTool() {
      this._commit();
      this.tool = 'cursor';
      if (this.cb.onToolChange) this.cb.onToolChange('cursor');
      this._cursor();
      this.requestRender();
    }

    _cancelDraft() {
      this.drawings = this.drawings.filter((d) => d !== this.draft);
      this.draft = null;
      this.drag = null;
      this.requestRender();
    }

    _commit() {
      if (this.cb.onDrawingsChange) this.cb.onDrawingsChange(this.drawings.filter((d) => d !== this.draft));
    }

    _move(e) {
      const p = this._pos(e);
      const inside = p.x >= 0 && p.y >= 0 && p.x < this.w && p.y < this.h;
      if (!inside && !this.drag && !this.mouse) return;
      const d = this.drag, main = this.panes[0];
      if (d) {
        switch (d.kind) {
          case 'pan': {
            this.right = d.right0 - (p.x - d.x0) / this.spacing;
            this._clampRight();
            if (d.r0 && d.pane === main) {
              const dy = (p.y - d.y0) * main.ppx;
              this.manual = { min: d.r0.min + dy, max: d.r0.max + dy };
            }
            this._needHistory();
            break;
          }
          case 'pscale': {
            const f = Math.exp((p.y - d.y0) * 0.006), mid = (d.r0.max + d.r0.min) / 2, half = ((d.r0.max - d.r0.min) / 2) * f;
            this.manual = { min: mid - half, max: mid + half };
            break;
          }
          case 'brush': // add a point every few pixels while dragging
            if (this.draft && Math.hypot(p.x - d.lx, p.y - d.ly) >= 3) {
              this.draft.points.push(this._ptAt(p.x, p.y));
              d.lx = p.x; d.ly = p.y;
            }
            break;
          case 'pfpan': // drag right to look back at older columns
            this.pfView.offset = Math.max(0, Math.round(d.off0 + (p.x - d.x0) / (this._pfBw || this._pfBs || 11)));
            this.pfView.vOff = d.v0 + (p.y - d.y0) / (this._pfBh || 12); // up/down when the price range is cut off
            break;
          case 'divider': {
            // Dragging the divider up makes the pane below it taller.
            // Panes are rebuilt on every redraw, so match by indicator id, not object identity.
            const uid = d.pane.ind.uid;
            const others = this.panes.slice(1).filter((q) => q.ind.uid !== uid).reduce((a, q) => a + q.h, 0);
            const h = clamp(d.h0 + (d.y0 - p.y), 40, this.bottom - 120 - others);
            this.paneFrac[uid] = h / this.bottom;
            break;
          }
          case 'tscale':
            this.spacing = clamp(d.sp0 * Math.exp((p.x - d.x0) * 0.01), MIN_SPACING, 80);
            this._clampRight();
            this._needHistory();
            break;
          case 'handle':
            // A fingertip wobbles: only start moving once it has really moved (keeps long-press for the menu).
            if (d.touch && !d.moved && Math.hypot(p.x - d.x0, p.y - d.y0) < 7) break;
            d.d.points[d.handle] = this._snap(p);
            d.moved = true;
            break;
          case 'move': {
            if (d.touch && !d.moved && Math.hypot(p.x - d.x0, p.y - d.y0) < 7) break;
            const cur = this._rawPt(p), di = Math.round(cur.i - d.start.i), dp = cur.p - d.start.p;
            d.d.points = d.orig.map((q) => ({ t: this.indexToTime(this.timeToIndex(q.t) + di), p: q.p + dp }));
            const g = this._pf(), ty = d.d.type; // P&F + magnet: a dragged price level stays on a box edge
            if (g && this.magnet && (ty === 'hline' || ty === 'hray' || ty === 'alert')) d.d.points = d.d.points.map((q) => ({ ...q, p: g.priceOf(Math.round(g.rowOf(q.p))) }));
            d.moved = true;
            break;
          }
        }
      }
      if (this.draft && !FREEHAND[this.draft.type]) this.draft.points[this.draft.points.length - 1] = this._draftPoint(p, e);
      if (this.quick && ((d && d.kind === 'quick') || this.quickPending)) this.quick.points[1] = this._snap(p);
      this.mouse = inside || d ? p : null;
      const hoverWas = this.hover;
      if (!d) {
        const h = this.tool === 'cursor' && inside && main && p.x >= this.plotL && p.x < this.plotW && p.y >= main.top && p.y < main.top + main.h
          && (this.mode !== 'pf' || this._inPfGrid(p)) ? this._hit(p) : null;
        this.hover = h ? h.d : null;
        this._cursor(p, h);
      }
      // Only the crosshair moved (no drag, no drawing following the pointer, same hover highlight): repaint
      // just the pointer layer. Everything else redraws the whole chart.
      if (!d && !this.draft && !(this.quick && this.quickPending) && this.hover === hoverWas) this.requestOverlay();
      else this.requestRender();
    }

    _up(e) {
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      if (d.kind === 'draft' && this.draft) {
        const p = this._pos(e);
        if (Math.hypot(p.x - d.x0, p.y - d.y0) > 6) { // press-drag-release drawing
          this.selected = this.draft;
          this.draft = null;
          this._finishTool();
        }
      } else if (d.kind === 'brush' && this.draft) {
        if (this.draft.points.length >= 2) { this.selected = this.draft; this.draft = null; this._finishTool(); }
        else this._cancelDraft(); // a click without dragging draws nothing
      } else if (d.kind === 'quick') {
        const p = this._pos(e);
        // A click without dragging starts click-move-click mode; the next click ends it.
        if (Math.hypot(p.x - d.x0, p.y - d.y0) <= 6) this.quickPending = true;
      } else if (d.kind === 'divider') {
        if (this.cb.onPaneHeights) this.cb.onPaneHeights({ ...this.paneFrac });
      } else if ((d.kind === 'handle' || d.kind === 'move') && d.moved) {
        if (d.d.type === 'alert') { d.d.triggered = false; d.d.arm = (d.d.arm || 0) + 1; } // moved: a new alert (phone alerts can send again)
        this._commit();
      }
      this._cursor();
      this.requestRender();
    }

    _wheel(e) {
      e.preventDefault();
      if (!this.candles.length) return;
      if (this.mode === 'pf') { // zoom the box size
        this.pfView.bs = clamp((this._pfBs || 11) * Math.exp(-e.deltaY * 0.0015), 5, 30);
        this.requestRender();
        return;
      }
      const p = this._pos(e);
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        this.right += e.deltaX / this.spacing;
        this._clampRight();
        this._needHistory();
      } else {
        // Anchor on the newest bar while it is on screen (keeps "now" pinned); otherwise zoom around the cursor.
        const lastX = this.x(this.candles.length - 1);
        const anchor = lastX >= 0 && lastX <= this.plotW ? this.plotW : Math.min(p.x, this.plotW);
        this._zoomAt(anchor, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
      }
      this.requestRender();
    }

    // Right-click: cancels an in-progress drawing, otherwise reports what is under the pointer so the app can show a menu.
    _context(e) {
      e.preventDefault();
      if (this._isMultiDraft()) { this._finishMulti(); return; } // right-click finishes a path / polyline
      if (this.draft) { this._cancelDraft(); return; }
      if (this.tool !== 'cursor') { this.setTool('cursor'); if (this.cb.onToolChange) this.cb.onToolChange('cursor'); return; }
      if (!this.candles.length || !this.cb.onContextMenu) return;
      if (this.mode === 'pf') { // P&F: the drawing menu, or add/paste a drawing on the grid (pf: true leaves out candle-only items)
        const p = this._pos(e);
        if (!this._inPfGrid(p)) return;
        const hit = this._hit(p, !!e.touch);
        this.selected = hit ? hit.d : null;
        this.hover = null;
        this.requestRender();
        this.cb.onContextMenu({ clientX: e.clientX, clientY: e.clientY, area: 'main', pf: true, drawing: hit ? hit.d : null, point: this._snap(p), indicator: null });
        return;
      }
      const p = this._pos(e), main = this.panes[0], pane = this._paneAt(p.y);
      const area = p.x >= this.plotW ? 'price' : p.y >= this.bottom ? 'time' : pane && pane.kind === 'ind' ? 'pane' : 'main';
      const hit = area === 'main' ? this._hit(p, !!e.touch) : null;
      this.selected = hit ? hit.d : null;
      this.hover = null;
      this.requestRender();
      this.cb.onContextMenu({
        clientX: e.clientX, clientY: e.clientY, area,
        drawing: hit ? hit.d : null,
        point: area === 'main' || (area === 'price' && pane === main) ? this._snap({ x: Math.min(p.x, this.plotW - 1), y: p.y }) : null,
        indicator: area === 'pane' ? pane.ind : null,
      });
    }

    _dbl(e) {
      if (this._isMultiDraft()) { this._finishMulti(); return; } // double-click finishes a path / polyline
      const p = this._pos(e);
      if (this.mode === 'pf') {
        const hit = this._inPfGrid(p) ? this._hit(p) : null;
        if (hit && hit.d.type === 'text' && this.cb.onEditText) { this.cb.onEditText(hit.d, false); return; }
        if (!hit) { this.pfView = { offset: 0, bs: null }; this.requestRender(); } // back to the latest, auto size
        return;
      }
      const divider = this._dividerAt(p);
      if (divider) { // double-click a divider: back to the standard height
        delete this.paneFrac[divider.ind.uid];
        if (this.cb.onPaneHeights) this.cb.onPaneHeights({ ...this.paneFrac });
        this.requestRender();
        return;
      }
      if (p.x < this.plotW && p.y < this.panes[0].h) { // double-click a text label to edit it
        const hit = this._hit(p);
        if (hit && hit.d.type === 'text' && this.cb.onEditText) { this.cb.onEditText(hit.d, false); return; }
      }
      if (p.x >= this.plotW) { this.setAutoScale(true); if (this.cb.onAutoScale) this.cb.onAutoScale(true); }
      else if (p.y >= this.bottom) this.resetView();
    }

    _cursor(p, hit) {
      const c = this.canvas.style;
      if (this.mode === 'pf') {
        const k = this.drag && this.drag.kind;
        c.cursor = k === 'pfpan' ? 'grabbing' : k ? 'move' : hit ? (hit.handle != null ? 'grab' : 'pointer')
          : this.tool !== 'cursor' && (!p || this._inPfGrid(p)) ? 'crosshair' : 'grab';
        return;
      }
      if (this.drag) { c.cursor = this.drag.kind === 'pan' ? 'grabbing' : this.drag.kind === 'pscale' ? 'ns-resize' : this.drag.kind === 'tscale' ? 'ew-resize' : this.drag.kind === 'divider' ? 'row-resize' : 'move'; return; }
      if (p && this._dividerAt(p)) { c.cursor = 'row-resize'; return; }
      if (p && p.x >= this.plotW) { c.cursor = 'ns-resize'; return; }
      if (p && p.y >= this.bottom) { c.cursor = 'ew-resize'; return; }
      if (hit) { c.cursor = hit.handle != null ? 'grab' : 'pointer'; return; }
      c.cursor = 'crosshair';
    }

    _checkAlerts(prev, cur) {
      let fired = false;
      for (const d of this.drawings) {
        if (d.type !== 'alert' || d.triggered) continue;
        const lvl = d.points[0].p;
        if ((prev < lvl && cur >= lvl) || (prev > lvl && cur <= lvl)) {
          d.triggered = true;
          fired = true;
          if (this.cb.onAlert) this.cb.onAlert(d, cur);
        }
      }
      if (fired) this._commit();
    }
  }

  ChartEngine.THEMES = THEMES;
  ChartEngine.CUSTOM_DEFAULT = CUSTOM_DEFAULT;
  ChartEngine.customTheme = customTheme;
  ChartEngine.color = { mix: mixHex, rgba: rgbaHex, isDark: isDarkHex };
  ChartEngine.fmtNum = fmtNum;
  ChartEngine.fmtVol = fmtVol;
  ChartEngine.precisionFor = precisionFor;
  global.ChartEngine = ChartEngine;
})(window);
