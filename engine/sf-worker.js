// Wrapper worker for the UNMODIFIED Stockfish.js loader (stockfish-19-lite-single.js, byte-identical to the npm package).
// background.js compiles the .wasm once and posts the WebAssembly.Module here as the first message; this file then loads the
// loader with importScripts and makes the loader's own wasm step use that Module instead of fetching and compiling again.
//
// How, without touching the loader: it fetches "<wasm url>" (the URL comes from this worker's "#<url>,worker" hash, read by
// the loader itself) and passes the Response to WebAssembly.instantiateStreaming(response, imports). For the duration of that
// one call this file (1) answers fetch(<wasm url>) with an empty Response and (2) answers instantiateStreaming with
// WebAssembly.instantiate(module, imports). Both patches are removed again right away. If the Module cannot be used, the
// real wasm is fetched and the original instantiateStreaming runs, so the worst case is the old behaviour.
//
// First message: { type: 'sfinit', module: WebAssembly.Module | null, loader: 'stockfish-19-lite-single.js' }.
// Everything after it goes to the loader's own onmessage handler (plain UCI strings).
// License: GPL-3.0, as the rest of ChessVision.
'use strict';
(function () {
  let started = false;
  const early = [];
  self.onmessage = function (e) {
    const m = e.data;
    if (!started && m && typeof m === 'object' && m.type === 'sfinit') { started = true; start(m); return; }
    early.push(m);              // UCI before sfinit does not happen (background.js sends sfinit first); kept only so nothing is lost
  };
  function installInfoFilter() {
    const rawPost = self.postMessage;
    if (typeof rawPost !== 'function') return;
    const INFO_THROTTLE_MS = 120;
    const lastState = new Map();     // mpv -> { depth, pv0, at }
    const pendingInfo = new Map();   // mpv -> buffered exact info line
    let lastMiscAt = 0;
    const flushPending = () => {
      if (!pendingInfo.size) return;
      for (const line of pendingInfo.values()) rawPost.call(self, line);
      pendingInfo.clear();
    };
    self.postMessage = function (msg) {
      if (typeof msg !== 'string') return rawPost.apply(self, arguments);
      if (!msg.startsWith('info ')) {
        if (msg.startsWith('bestmove') || msg === 'readyok') { flushPending(); lastState.clear(); }
        return rawPost.call(self, msg);
      }
      if (msg.startsWith('info string ')) return rawPost.call(self, msg);
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const pvM = / pv (\S+)/.exec(msg);
      const scM = /\bscore (cp|mate) (-?\d+)/.exec(msg);
      const dM = /\bdepth (\d+)/.exec(msg);
      if (!pvM || !scM || !dM) {
        if (now - lastMiscAt >= INFO_THROTTLE_MS) { lastMiscAt = now; return rawPost.call(self, msg); }
        return;
      }
      if (msg.includes(' lowerbound') || msg.includes(' upperbound')) {
        if (now - lastMiscAt >= INFO_THROTTLE_MS) { lastMiscAt = now; return rawPost.call(self, msg); }
        return;
      }
      const mpvM = /\bmultipv (\d+)/.exec(msg);
      const mpv = mpvM ? +mpvM[1] : 1;
      const depth = +dM[1];
      const pv0 = pvM[1];
      const prev = lastState.get(mpv);
      const immediate = !prev || depth !== prev.depth || pv0 !== prev.pv0 || scM[1] === 'mate' || (now - prev.at >= INFO_THROTTLE_MS);
      if (immediate) {
        pendingInfo.delete(mpv);
        lastState.set(mpv, { depth, pv0, at: now });
        return rawPost.call(self, msg);
      }
      pendingInfo.set(mpv, msg);
    };
  }
  function start(init) {
    self.onmessage = null;      // the loader installs its own handler only if there is none
    installInfoFilter();
    const wasmUrl = decodeURIComponent((self.location.hash || '#').slice(1).split(',')[0] || '');
    const module = init.module && typeof WebAssembly !== 'undefined' && init.module instanceof WebAssembly.Module ? init.module : null;
    const say = (t) => { try { self.postMessage('info string sf-worker: ' + t); } catch (e) { /* ignore */ } };
    if (module) {
      const origFetch = self.fetch, origInst = WebAssembly.instantiateStreaming;
      const restore = () => { self.fetch = origFetch; WebAssembly.instantiateStreaming = origInst; };
      self.fetch = function (u) {
        if (String(u) === wasmUrl && typeof Response === 'function') return Promise.resolve(new Response(new Uint8Array(0), { status: 200, headers: { 'content-type': 'application/wasm' } }));
        return origFetch.apply(self, arguments);
      };
      WebAssembly.instantiateStreaming = function (response, imports) {
        restore();              // only this one call is intercepted
        return WebAssembly.instantiate(module, imports).then(
          (instance) => { say('wasm via shared module'); return { instance, module }; },
          (err) => {            // the Module could not be instantiated here: the normal way, with the real file
            say('wasm via fetch (module failed: ' + ((err && err.message) || err) + ')');
            return origFetch(wasmUrl).then((r) => origInst.call(WebAssembly, r, imports));
          });
      };
    }
    try { importScripts(init.loader || 'stockfish-19-lite-single.js'); }
    catch (err) { say('could not load the engine: ' + ((err && err.message) || err)); throw err; }
    if (!module) say('wasm via fetch (no module offered)');
    for (const m of early.splice(0)) { try { if (typeof self.onmessage === 'function') self.onmessage({ data: m }); } catch (e) { /* ignore */ } }
  }
})();
