/* Candlewick: Android app glue. Does nothing in a normal browser.
 * In the Android app (android/ folder) the page runs inside a WebView whose Java side answers the requests
 * serve.ps1 answers on the PC (/yf/, /ust/, /userdata). This script covers what a WebView can't do that way:
 * - saving settings (a PUT body isn't visible to the Java side): sent through CandlewickNative.saveSettings
 * - implied volatility (/iv/<symbol>): worked out here from the options chain the Java side fetches (/yfo/)
 * - file downloads (chart image, settings export): handed to Android's "save as" screen
 * - the phone's Back button and status-bar color
 */
(function (global) {
  'use strict';
  const N = global.CandlewickNative;
  if (!N) return;
  document.documentElement.classList.add('android');
  const origFetch = global.fetch.bind(global);

  async function atmIv(sym) {
    const chain = async (date) => {
      const r = await origFetch('/yfo/' + encodeURIComponent(sym) + (date ? '?date=' + date : ''));
      if (!r.ok) throw new Error('Yahoo returned ' + r.status);
      const j = await r.json();
      return j && j.optionChain && j.optionChain.result ? j.optionChain.result[0] : null;
    };
    const res = await chain();
    if (!res || !res.expirationDates || !res.expirationDates.length) return { error: 'No listed options for this symbol' };
    const now = Date.now() / 1000;
    const exps = res.expirationDates.filter((e) => e - now >= 7 * 86400)
      .sort((a, b) => Math.abs(a - now - 30 * 86400) - Math.abs(b - now - 30 * 86400));
    if (!exps.length) return { error: 'No expiry far enough out' };
    const exp = exps[0], r2 = await chain(exp);
    const px = r2 && r2.quote ? r2.quote.regularMarketPrice : null, ch = r2 && r2.options ? r2.options[0] : null;
    if (px == null || !ch) return { error: 'No usable at-the-money quotes right now' };
    const all = [...(ch.calls || []), ...(ch.puts || [])];
    const atm = [...new Set(all.map((o) => o.strike))].sort((a, b) => Math.abs(a - px) - Math.abs(b - px))[0];
    const ivs = all.filter((o) => o.strike === atm && o.impliedVolatility > 0.001).map((o) => o.impliedVolatility);
    if (!ivs.length) return { error: 'No usable at-the-money quotes right now' };
    const iv = (ivs.reduce((a, b) => a + b, 0) / ivs.length) * 100;
    return { iv: Math.round(iv * 100) / 100, strike: atm, price: px, expiry: exp, days: Math.round((exp - now) / 86400) };
  }

  const jsonResponse = (obj, status) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

  global.fetch = async function (input, init) {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    const method = ((init && init.method) || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
    if (url.origin === location.origin) {
      if (url.pathname === '/userdata' && method === 'PUT') {
        const ok = N.saveSettings(String(init && init.body));
        return jsonResponse({ ok }, ok ? 200 : 500);
      }
      if (url.pathname.startsWith('/iv/')) {
        try {
          const out = await atmIv(decodeURIComponent(url.pathname.slice(4)));
          return jsonResponse(out, out.error ? 404 : 200);
        } catch (e) { return jsonResponse({ error: String(e.message || e) }, 502); }
      }
    }
    return origFetch(input, init);
  };

  // Downloads (<a download> clicks): hand the file to Android's "save as" screen.
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.hasAttribute('download') || !this.href) return origClick.call(this);
    const name = this.getAttribute('download') || 'download';
    origFetch(this.href).then((r) => r.blob()).then((blob) => new Promise((ok) => {
      const fr = new FileReader();
      fr.onload = () => ok({ type: blob.type, b64: String(fr.result).split(',')[1] || '' });
      fr.readAsDataURL(blob);
    })).then(({ type, b64 }) => {
      // Chart images go straight to the phone's gallery (Pictures › Candlewick); other files get "save as".
      if (/\.png$/i.test(name) && N.saveImage) N.saveImage(name, b64);
      else N.saveFile(name, type || 'application/json', b64);
    });
  };

  // Back button: close whatever is open on top, one thing per press. Returns true if something closed.
  const esc = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  global.CandlewickBack = function () {
    if (document.querySelector('.ctx-menu') || document.querySelector('.modal-back') || document.querySelector('.theme-pop')) {
      esc(); // the app closes its menus, dialogs and the theme picker on Escape
      return true;
    }
    const hm = window.CandlewickHeatmap && window.CandlewickHeatmap.active;
    if (hm && hm.open && hm.zoom) { hm.setZoom(null); return true; } // enlarged sector -> every sector
    if (document.getElementById('app').classList.contains('heat-mode')) { document.getElementById('heatBtn').click(); return true; } // heatmap -> chart
    const sb = document.getElementById('sidebar');
    if (sb && innerWidth <= 1000 && !document.getElementById('app').classList.contains('no-sidebar') && getComputedStyle(sb).display !== 'none') {
      document.getElementById('sidebarBtn').click();
      return true;
    }
    // The drawing toolbar is a lasting bar along the bottom (the pencil hides it), so Back leaves it alone.
    return false;
  };

  // Status bar and navigation bar follow the chart theme.
  const syncBars = () => {
    const c = getComputedStyle(document.querySelector('.topbar') || document.body).backgroundColor;
    const m = c.match(/\d+/g);
    if (m) N.setBarColor('#' + m.slice(0, 3).map((v) => Number(v).toString(16).padStart(2, '0')).join(''));
  };
  new MutationObserver(syncBars).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  addEventListener('load', syncBars);
})(window);
