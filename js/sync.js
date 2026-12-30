/* Candlewick: settings sync.
 * Everything the app remembers lives in localStorage under "cw." keys (drawings, watchlist, indicators, theme,
 * layout, drawing styles, IV history...). This script mirrors those keys to a settings file that serve.ps1 keeps
 * in the Candlewick folder (userdata/candlewick-settings.json), so every browser and computer running
 * Candlewick from that folder shares them.
 *
 * - Loads first, before the app reads anything, and brings in newer settings saved elsewhere.
 * - Saves automatically a moment after any change.
 * - If another computer saved in the meantime, merges key by key (this browser's changed keys win).
 * - Never silently overwrites: a browser that already has its own settings and has never synced is asked which
 *   to keep (the app shows that choice).
 */
(function (global) {
  'use strict';
  const PREFIX = 'cw.', META = 'cw.sync.';
  let ls;
  try { ls = global.localStorage; ls.getItem('x'); } catch (_) { global.CWSync = { available: false }; return; }
  // A chart inside the Grids view (index.html?cell=N, in a frame of the main page) shares the main page's
  // localStorage. It never talks to the server itself: the main page sees its changes (storage events) and saves them.
  // The scanner page (index.html?scanner=1) only writes local-only cw.sync.* keys, so it never talks to the server either.
  if ((/[?&]cell=\d+/.test(global.location.search) && global.parent !== global) || /[?&]scanner=1/.test(global.location.search)) {
    global.CWSync = { available: false, cell: true, onEvent() {}, saveNow: () => Promise.resolve(false) };
    return;
  }
  const isData = (k) => typeof k === 'string' && k.startsWith(PREFIX) && !k.startsWith(META);
  const origSet = Storage.prototype.setItem, origRemove = Storage.prototype.removeItem;
  const getRev = () => Number(ls.getItem(META + 'rev') || 0);
  const setRev = (t) => origSet.call(ls, META + 'rev', String(t));

  function snapshot() {
    const data = {};
    for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (isData(k)) data[k] = ls.getItem(k); }
    return data;
  }
  function apply(file) { // replace this browser's settings with the file's
    for (let i = ls.length - 1; i >= 0; i--) { const k = ls.key(i); if (isData(k)) origRemove.call(ls, k); }
    for (const [k, v] of Object.entries(file.data || {})) if (isData(k)) origSet.call(ls, k, v);
    setRev(file.savedAt || Date.now());
    origRemove.call(ls, META + 'dirty');
  }

  // ---- startup: read the saved file synchronously (local server, tiny file) before the app reads its settings ----
  let available = false, file = null;
  try {
    const x = new XMLHttpRequest();
    x.open('GET', '/userdata', false);
    x.setRequestHeader('X-Candlewick', '1');
    x.send();
    if (x.status === 200) { file = JSON.parse(x.responseText); available = true; }
    else if (x.status === 404 && /missing/.test(x.responseText)) available = true; // server OK, nothing saved yet
  } catch (_) { /* opened without serve.ps1: sync off, app works as before */ }

  const hasLocal = !!ls.getItem('cw.state');
  let pendingChoice = null;
  if (available && file && file.data) {
    if (!getRev() && hasLocal) pendingChoice = file;        // first sync in a browser that has its own settings: ask
    else if ((file.savedAt || 0) > getRev()) apply(file);    // newer settings from another browser/computer
  }

  // ---- track changes ----
  const dirty = new Set(JSON.parse(ls.getItem(META + 'dirty') || '[]'));
  let timer = null, lastSaved = file && getRev() === file.savedAt ? file.savedAt : getRev() || null, listeners = [];
  const notify = (ev) => listeners.forEach((f) => { try { f(ev); } catch (_) {} });
  function markDirty(k) {
    dirty.add(k);
    origSet.call(ls, META + 'dirty', JSON.stringify([...dirty]));
    schedule();
  }
  Storage.prototype.setItem = function (k, v) { origSet.call(this, k, v); if (this === ls && isData(k)) markDirty(k); };
  Storage.prototype.removeItem = function (k) { origRemove.call(this, k); if (this === ls && isData(k)) markDirty(k); };

  function schedule() {
    if (!available || pendingChoice) return;
    clearTimeout(timer);
    timer = setTimeout(push, 1500);
  }

  async function fetchFile() {
    const r = await fetch('/userdata', { headers: { 'X-Candlewick': '1' }, cache: 'no-store' });
    return r.ok ? r.json() : null;
  }
  // When the saved file was last written, without downloading it: GET /userdata?meta=1 -> {savedAt}.
  // A server that doesn't know "meta" sends the whole file, which also has savedAt.
  async function fetchSavedAt() {
    const r = await fetch('/userdata?meta=1', { headers: { 'X-Candlewick': '1' }, cache: 'no-store' });
    if (r.status === 404) return 0;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return Number(j && j.savedAt) || 0;
  }

  async function push(full) {
    if (!available || pendingChoice) return false;
    let latest = null;
    try {
      // Only download the saved file when someone else saved since our last sync (it then has to be merged).
      if ((await fetchSavedAt()) > getRev()) latest = await fetchFile();
    } catch (_) { notify({ type: 'error' }); return false; }
    let data;
    if (full || !latest || !latest.data || (latest.savedAt || 0) <= getRev()) {
      data = snapshot(); // nobody else saved since our last sync: this browser's settings are current
    } else {
      // Another browser/computer saved meanwhile: start from theirs, keep this browser's changed keys.
      data = { ...latest.data };
      for (const k of dirty) { const v = ls.getItem(k); if (v == null) delete data[k]; else data[k] = v; }
      for (const [k, v] of Object.entries(latest.data)) if (!dirty.has(k) && ls.getItem(k) !== v) origSet.call(ls, k, v);
      notify({ type: 'merged' });
    }
    const savedAt = Date.now();
    try {
      const r = await fetch('/userdata', {
        method: 'PUT', headers: { 'X-Candlewick': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ app: 'Candlewick', version: 1, savedAt, data }),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
    } catch (_) { notify({ type: 'error' }); return false; }
    setRev(savedAt);
    dirty.clear();
    origRemove.call(ls, META + 'dirty');
    lastSaved = savedAt;
    notify({ type: 'saved', savedAt });
    return true;
  }

  // Check now and then whether another computer saved newer settings while this one is open.
  async function poll() {
    if (!available || pendingChoice || (global.document && document.hidden)) return; // checked again once shown
    try {
      if ((await fetchSavedAt()) <= getRev()) return; // nothing new: no download
      const latest = await fetchFile();
      if (latest && (latest.savedAt || 0) > getRev()) {
        if (dirty.size) push(); // merge ours in
        else notify({ type: 'remote', savedAt: latest.savedAt, file: latest });
      }
    } catch (_) {}
  }
  // Grids view: changes made by the charts in the frames arrive as storage events; save those too.
  let followFrames = false;
  global.addEventListener('storage', (e) => {
    if (followFrames && e.storageArea === ls && isData(e.key) && e.oldValue !== e.newValue) markDirty(e.key);
  });
  if (available) {
    setInterval(poll, 60e3);
    if (global.document) document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
    if (!file && hasLocal) setTimeout(() => push(true), 500); // first ever save: this browser's settings
    else if (dirty.size) setTimeout(push, 800);               // changes left from last time
  }

  global.CWSync = {
    available,
    get pendingChoice() { return pendingChoice; },
    get lastSaved() { return lastSaved; },
    // Where settings are kept, for the settings screen. On the WordPress plugin: the user's account on the site.
    file: () => (!available ? null : global.CANDLEWICK_WP ? 'your account on ' + (global.CANDLEWICK_WP.siteName || 'this website') : 'userdata/candlewick-settings.json in the Candlewick folder'),
    place: global.CANDLEWICK_WP ? 'your website account' : 'the Candlewick folder',
    onEvent(fn) { listeners.push(fn); },
    // First-time choice: use the saved settings (then reload) or keep this browser's and save them.
    resolveChoice(useSaved) {
      const f = pendingChoice;
      pendingChoice = null;
      if (useSaved && f) { apply(f); return 'reload'; }
      if (f) setRev(f.savedAt || 0);
      return push(true);
    },
    useRemote(f) { if (f) apply(f); },
    saveNow: () => push(),
    followFrames(on) { followFrames = !!on; },
    exportData: () => ({ app: 'Candlewick', version: 1, savedAt: Date.now(), data: snapshot() }),
    importData(obj) {
      if (!obj || obj.app !== 'Candlewick' || typeof obj.data !== 'object') throw new Error('Not a Candlewick settings file');
      apply({ data: obj.data, savedAt: getRev() || 1 });
      for (const k of Object.keys(obj.data)) dirty.add(k);
      origSet.call(ls, META + 'dirty', JSON.stringify([...dirty]));
      return push(true);
    },
  };
})(window);
