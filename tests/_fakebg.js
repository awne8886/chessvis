// Test helper: runs the REAL background.js (with settings.js + chessmini.js) in a vm context with a fake browser API and
// fake engine workers, so the ponder / search logic can be simulated without a browser or an engine.
// Fake Stockfish: a UCI speaker whose search completes one depth every `stepMs` ms; its best move in any position is the
// first legal move in sorted order, its PV continues that way, MultiPV lines rank the sorted legal moves.
// Fake AggroChess: answers think after the requested ms with the same "best" move and depth = ms / 10; 'ready' comes
// opts.aggroStartMs after init (instantiate + warm-up of a real worker: ~30-60 ms in Node).
// Fake threaded AggroChess (2.0.7, opts.mt): engine/aggro-mt-worker.js's protocol on the real shared memory the background
// makes: the main slot reports a layout, helpers park by writing their state word (1), searches answer like the fake
// AggroChess and end early when their slot's stop word reaches their id (as the engine does at its clock checks).
// opts.mtFail: { start: role (that role's start fails), noPark: true (helpers never park), trap: role (its first think
// is a fatal error), ignoreStop: role (its searches ignore the stop word) }. opts.mtLayout = 2 (2.0.9): the main slot
// reports Layout v2 and answers the slot-0 'ponder' request (hit, stop, ceiling) through the control words.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { load, ROOT } = require('./_load');
const CV = load();

const best = (pos) => { const l = CV.chess.legalMoves(pos).map((m) => m.uci).sort(); return l[0] || null; };
const sortedLegal = (pos) => CV.chess.legalMoves(pos).map((m) => m.uci).sort();
function pvFrom(pos, n) {
  const pv = [];
  for (let i = 0; i < n; i++) { const b = best(pos); if (!b) break; pv.push(b); pos = CV.applyUci(pos, b).pos; }
  return pv;
}

// 2.0.4: an in-memory storage.local shared by the page and the background (get with defaults / a key / a list / null,
// set, remove, onChanged with { key: { oldValue, newValue } }). Values are deep-copied in and out, like the real API.
function makeStorage() {
  const data = {};
  const listeners = [];
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const counts = { get: 0, set: 0, remove: 0, setKeys: 0, setBytes: 0 };
  const fire = (ch) => { if (Object.keys(ch).length) for (const fn of listeners.slice()) { try { fn(clone(ch), 'local'); } catch (e) { /* ignore */ } } };
  const local = {
    async get(q) {
      counts.get++;
      if (q === null || q === undefined) return clone(data);
      if (typeof q === 'string') return q in data ? { [q]: clone(data[q]) } : {};
      if (Array.isArray(q)) { const o = {}; for (const k of q) if (k in data) o[k] = clone(data[k]); return o; }
      const o = {};
      for (const k of Object.keys(q)) o[k] = k in data ? clone(data[k]) : clone(q[k]);
      return o;
    },
    async set(obj) {
      counts.set++; counts.setKeys += Object.keys(obj).length; counts.setBytes += JSON.stringify(obj).length;
      const ch = {};
      for (const k of Object.keys(obj)) { ch[k] = { oldValue: clone(data[k]), newValue: clone(obj[k]) }; data[k] = clone(obj[k]); }
      fire(ch);
    },
    async remove(keys) {
      counts.remove++;
      const ch = {};
      for (const k of [].concat(keys)) if (k in data) { ch[k] = { oldValue: clone(data[k]) }; delete data[k]; }
      fire(ch);
    },
  };
  return { local, onChanged: { addListener: (fn) => listeners.push(fn), removeListener: (fn) => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); } }, data, counts };
}

function makeBackground(opts = {}) {
  const stepMs = opts.stepMs || 10;          // fake Stockfish: ms per depth
  const workers = [];
  const log = [];                            // every UCI command sent to a Stockfish worker: { w, cmd }
  class FakeWorker {
    constructor(url) {
      this.url = String(url); this.kind = /aggro-mt-worker/.test(this.url) ? 'aggromt' : /aggro/.test(this.url) ? 'aggro' : 'sf'; this.dead = false; this.id = workers.length;
      this.pos = null; this.search = null; this.multipv = 1; this.msgs = [];
      workers.push(this);
      // 2.0.4: opts.missing = engine files that are not in the package (tools/package.sh --lean): the worker fails to load
      const file = decodeURIComponent(this.url.split('#')[0]);
      if ((opts.missing || []).includes(file)) { this.missing = true; setTimeout(() => { if (this.onerror) this.onerror({ message: 'NetworkError: ' + file + ' not found' }); }, 1); }
    }
    emit(data) { if (!this.dead && this.onmessage) this.onmessage({ data }); }
    postMessage(m) { if (this.dead || this.missing) return; setTimeout(() => { if (!this.dead) this.handle(m); }, 0); }
    terminate() { this.dead = true; this.terminated = (this.terminated || 0) + 1; if (this.search) { clearTimeout(this.search.timer); clearTimeout(this.search.mt); } for (const t of (this.running || new Map()).values()) { clearTimeout(t.timer); clearInterval(t.poll); } }
    handle(m) { if (this.kind === 'sf') this.sf(m); else if (this.kind === 'aggromt') this.aggroMt(m); else this.aggro(m); }
    aggroMt(m) {
      const fail = opts.mtFail || {};
      if (m.type === 'init') {
        this.msgs.push('init');
        this.role = m.role; this.slot = m.slot;
        this.options = m.options || null; this.initOptions = m.options || null;   // 2.0.8
        const v2 = opts.mtLayout === 2;                       // 2.0.9: Layout v2 (slot-major control words, slot-0 ponder)
        const L = m.role === 'main' ? { version: v2 ? 2 : 1, maxSlots: 16, ctl: 1024, ctlRows: v2 ? 16 : 6, bootStacks: 65536, bootStack: 65536, tlsArea: 2097152, tlsMax: 131072 } : m.layout;
        this.ctl = new Int32Array(m.memory.buffer, L.ctl, L.ctlRows * L.maxSlots); this.L = L;
        this.word = (row, k) => (L.version >= 2 ? k * L.ctlRows + row : row * L.maxSlots + k);
        if (fail.start === m.role) { setTimeout(() => this.emit({ type: 'error', fatal: true, message: 'fake: start failed' }), 1); return; }
        setTimeout(() => {
          this.emit({ type: 'ready', how: 'module', mt: true, role: m.role, slot: m.slot, warmMs: 1, steps: true, interruptible: m.role !== 'helper', layout: L });
          if (m.role === 'helper' && !fail.noPark) Atomics.store(this.ctl, this.word(2, m.slot), 1);
        }, opts.aggroStartMs || 0);
        return;
      }
      if (m.type === 'stop') { this.msgs.push('stop'); return; }
      if (m.type === 'config') { this.msgs.push('config'); this.threads = m.threads; if (m.hashMb) this.hashMb = m.hashMb; this.emit({ type: 'config', id: m.id, threads: m.threads, hashMb: m.hashMb, helpersParked: 0, memoryBytes: 0 }); return; }
      if (m.type === 'stats') { this.emit({ type: 'stats', id: m.id, memoryBytes: 123, helpersParked: 0, helpersUsed: 0, stacks: { 0: 1000 }, lastInfo: '' }); return; }
      if (m.type === 'think') {
        this.msgs.push('think');
        (this.thinkOpts = this.thinkOpts || []).push(JSON.stringify(this.options || null));   // 2.0.8: the options this search ran with
        if (fail.trap === this.role && !this.trapped) { this.trapped = true; setTimeout(() => this.emit({ type: 'error', id: m.id, fatal: true, message: 'fake: unreachable' }), 2); return; }
        const posOf = (x) => CV.replayUci(x.fen || CV.STANDARD_START_FEN, x.moves || []).pos;
        const ms = m.soft || m.ms, b = best(posOf(m)), t0 = Date.now();
        this.thinks = (this.thinks || 0) + 1;
        const answer = (stopped) => this.emit({ type: 'bestmove', id: m.id, uci: b, san: b, score: '0', depth: Math.max(1, Math.floor((stopped ? Date.now() - t0 : ms) / 10)), sacrifice: false, stopped, firstDepth: 1 });
        this.running = this.running || new Map();
        const t = { timer: null, poll: null };
        const end = (stopped) => { clearTimeout(t.timer); clearInterval(t.poll); this.running.delete(m.id); if (!this.dead) answer(stopped); };
        t.timer = setTimeout(() => end(false), ms);
        if (fail.ignoreStop !== this.role) t.poll = setInterval(() => { if (Atomics.load(this.ctl, this.word(0, this.slot)) >= m.id) { this.stopsSeen = (this.stopsSeen || 0) + 1; end(true); } }, 1);
        this.running.set(m.id, t);
        return;
      }
      if (m.type === 'ponder') {
        // 2.0.9 (Layout v2, slot 0): CTL_PONDER = 1 while it ponders; it ends at its stop word (stopped), on a hit (the
        // flag cleared by background.js: it searches on for the hard limit written, 0 = at once; promoted), or by itself
        // at its own ceiling m.ms (not promoted)
        this.msgs.push('ponder');
        const P = this.word(6, 0), posOf = (x) => CV.replayUci(x.fen || CV.STANDARD_START_FEN, x.moves || []).pos;
        const b = best(posOf(m)), t0 = Date.now();
        this.ponders = (this.ponders || 0) + 1;
        Atomics.store(this.ctl, this.word(7, 0), 0); Atomics.store(this.ctl, this.word(8, 0), 0);
        Atomics.store(this.ctl, P, 1);
        this.running = this.running || new Map();
        const t = { timer: null, poll: null, hit: false };
        const end = (stopped) => {
          clearTimeout(t.timer); clearInterval(t.poll); this.running.delete(m.id);
          const promoted = !stopped && Atomics.load(this.ctl, P) === 0;
          Atomics.store(this.ctl, P, 0);
          if (stopped) this.stopsSeen = (this.stopsSeen || 0) + 1;
          if (promoted) this.promotions = (this.promotions || 0) + 1;
          if (!this.dead) this.emit({ type: 'bestmove', id: m.id, uci: b, san: b, score: '0', depth: Math.max(1, Math.floor((Date.now() - t0) / 10)), sacrifice: false, stopped, promoted, firstDepth: 1, deep: 0 });
        };
        t.timer = setTimeout(() => end(false), m.ms);
        t.poll = setInterval(() => {
          if (Atomics.load(this.ctl, this.word(0, 0)) >= m.id) { end(true); return; }
          if (!t.hit && Atomics.load(this.ctl, P) === 0) {
            t.hit = true;
            const hard = Atomics.load(this.ctl, this.word(8, 0));
            this.hitBudgets = [...(this.hitBudgets || []), hard];
            clearTimeout(t.timer);
            t.timer = setTimeout(() => end(false), hard);
          }
        }, 1);
        this.running.set(m.id, t);
        return;
      }
      this.aggro(m);                                         // position / analyze / ponderMove / clear: as the fake AggroChess
    }
    sf(m) {
      if (m && m.type === 'sfinit') {                       // 2.0.2: only with opts.wasm (a fake WebAssembly); which loader it was given
        this.init = m;
        if (opts.wasm && opts.wasm.failRsimd && /rsimd/.test(m.loader)) setTimeout(() => this.onerror && this.onerror({ message: 'fake: relaxed SIMD build failed' }), 1);
        return;
      }
      if (typeof m !== 'string') return;
      log.push({ w: this.id, cmd: m });
      if (m === 'uci') { ['option name Threads type spin default 1 min 1 max 1', 'option name Hash type spin default 16 min 1 max 1024', 'option name MultiPV type spin default 1 min 1 max 256', 'uciok'].forEach((l) => this.emit(l)); }
      else if (m === 'isready') this.emit('readyok');
      else if (m.startsWith('setoption name MultiPV value ')) this.multipv = +m.split(' ').pop();
      else if (m.startsWith('position fen ')) {
        const [fenPart, movesPart] = m.slice('position fen '.length).split(' moves ');
        this.pos = CV.replayUci(fenPart, movesPart ? movesPart.split(' ') : []).pos;
      } else if (m.startsWith('go')) this.go(m);
      else if (m === 'stop') {
        // 2.0.3: sfStopDelayMs = a slow stop; sfHangOnStop = the search never answers after a stop (a stuck worker)
        if (this.search && opts.sfHangOnStop) { const s = this.search; clearTimeout(s.timer); clearTimeout(s.mt); return; }
        if (this.search) setTimeout(() => this.finish(), opts.sfStopDelayMs || 1);
      }
    }
    go(cmd) {
      const dMax = +((/depth (\d+)/.exec(cmd) || [])[1] || 64);
      let mt = +((/movetime (\d+)/.exec(cmd) || [])[1] || 0);
      const wt = /wtime (\d+)/.exec(cmd);
      if (wt) mt = Math.round(+wt[1] / 30);
      const pos = this.pos, pv = pvFrom(pos, 4), legal = sortedLegal(pos);
      const s = { d: 0, pv, legal, timer: null, mt: null };
      this.search = s;
      const tick = () => {
        if (this.search !== s) return;
        s.d++;
        const lines = Math.min(this.multipv, Math.max(1, legal.length));
        for (let k = 1; k <= lines; k++) {
          const line = k === 1 ? pv : [legal[k - 1]];
          if (line.length) this.emit('info depth ' + s.d + ' seldepth ' + s.d + ' multipv ' + k + ' score cp ' + (50 - 10 * k) + ' nodes ' + (s.d * 1000) + ' pv ' + line.join(' '));
        }
        if (s.d >= dMax) { this.finish(); return; }
        s.timer = setTimeout(tick, stepMs);
      };
      s.timer = setTimeout(tick, stepMs);
      if (mt > 0) s.mt = setTimeout(() => this.finish(), mt);
    }
    finish() {
      const s = this.search; if (!s) return;
      this.search = null; clearTimeout(s.timer); clearTimeout(s.mt);
      this.emit('bestmove ' + (s.pv[0] || '(none)') + (s.pv[1] ? ' ponder ' + s.pv[1] : ''));
    }
    aggro(m) {
      const posOf = (x) => CV.replayUci(x.fen || CV.STANDARD_START_FEN, x.moves || []).pos;
      this.msgs.push(m.type);                                // 2.0.2: what this AggroChess worker was asked, in order
      if (m.type === 'init') { this.options = m.options || null; this.initOptions = m.options || null; setTimeout(() => this.emit({ type: 'ready', how: 'module', warmMs: 1, steps: true, interruptible: !!opts.aggroInterruptible, optionsSupported: true }), opts.aggroStartMs || 0); return; }
      // 2.0.8: engine options (between searches: this fake answers messages in order)
      if (m.type === 'options') { this.options = m.values || null; this.emit({ type: 'options', id: m.id, optionsSupported: true, applied: m.values ? { ...m.values, dev: undefined } : null, dev: {}, rejected: [] }); return; }
      if (m.type === 'stop') {                              // 2.0.2: an interruptible worker answers a running think at once
        const t = this.running && this.running.get(m.id);
        if (opts.aggroInterruptible && !opts.aggroIgnoreStop && t) { clearTimeout(t.timer); this.running.delete(m.id); setTimeout(() => t.answer(true), 3); }
        return;
      }
      if (m.type === 'ponderMove') { this.emit({ type: 'ponderMove', id: m.id, uci: best(posOf(m)) || 'none' }); return; }
      if (m.type === 'clear') { this.emit({ type: 'cleared', id: m.id }); return; }
      if (m.type === 'analyze') {
        const b = best(posOf(m));
        setTimeout(() => this.emit(b ? { type: 'analysis', id: m.id, kind: 'cp', value: 0, bestUci: b, bestSan: b, depth: 3 } : { type: 'analysis', id: m.id, none: true }), Math.min(m.ms, 20));
        return;
      }
      if (m.type === 'think') {
        (this.thinkOpts = this.thinkOpts || []).push(JSON.stringify(this.options || null));   // 2.0.8
        const ms = m.soft || m.ms;
        const b = opts.aggroAlt ? (sortedLegal(posOf(m))[1] || best(posOf(m))) : best(posOf(m));   // 2.0.9: aggroAlt = not Stockfish's move
        this.thinks = (this.thinks || 0) + 1;
        const t0 = Date.now();
        // opts.aggroInstant (2.0.3): every think ends after 1 ms with a forced mate at depth 8 (a position with nothing more to find)
        const answer = opts.aggroInstant
          ? (stopped) => this.emit({ type: 'bestmove', id: m.id, uci: b, san: b, score: 'mate1', depth: 8, sacrifice: false, stopped })
          : (stopped) => this.emit({ type: 'bestmove', id: m.id, uci: b, san: b, score: '0', depth: Math.max(1, Math.floor((stopped ? Date.now() - t0 : ms) / 10)), sacrifice: false, stopped });
        this.running = this.running || new Map();
        const t = { answer, timer: setTimeout(() => { this.running.delete(m.id); answer(false); }, opts.aggroInstant ? 1 : ms) };
        this.running.set(m.id, t);
      }
    }
  }
  let handler = null;
  // opts.wasm (2.0.2): a fake WebAssembly + fetch, so the Stockfish build choice (relaxed SIMD probe, shared module) runs;
  // { relaxed: validate() answer for the relaxed probe, failRsimd: the relaxed build's worker fails to start }
  // opts.mt (2.0.7): fetching the threaded AggroChess build gives its real bytes (its shared-memory import is read from them)
  const mtBytes = opts.mt ? fs.readFileSync(path.join(ROOT, 'engine', 'aggrochess-mt-simd.wasm')) : null;
  const fakeWasm = opts.wasm ? {
    WebAssembly: { validate: (b) => (b.length === 37 ? !!opts.wasm.relaxed : true), compileStreaming: async () => ({ fake: 'module' }), compile: async () => ({ fake: 'module' }), Module: function Module() {} },
    fetch: async (u) => ({ arrayBuffer: async () => (mtBytes && /aggrochess-mt/.test(String(u)) ? mtBytes.buffer.slice(mtBytes.byteOffset, mtBytes.byteOffset + mtBytes.byteLength) : new ArrayBuffer(8)) }),
  } : {};
  // opts.sab (2.0.4): SharedArrayBuffer, Atomics and a WebAssembly whose Memory can be shared, so CV.sabSupport passes
  const sab = opts.sab ? { SharedArrayBuffer, Atomics, WebAssembly: { Memory: WebAssembly.Memory } } : {};
  // opts.realMt (2.0.7): the REAL threaded AggroChess (engine/aggro-mt-worker.js in worker_threads on a real shared memory,
  // tests/_aggro-mt.js) with the real WebAssembly; every other worker stays fake
  const realMt = opts.realMt ? (() => {
    const { nodeWorker } = require('./_aggro-mt');
    const Real = function (url) {
      if (/aggro-mt-worker\.js/.test(String(url))) { const w = nodeWorker(path.join(ROOT, String(url))); workers.push(Object.assign(w, { url: String(url), kind: 'aggromt', real: true })); return w; }
      return new FakeWorker(url);
    };
    return { Worker: Real, WebAssembly, SharedArrayBuffer, Atomics,
      fetch: async (u) => ({ arrayBuffer: async () => { const b = fs.readFileSync(path.join(ROOT, String(u))); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } }) };
  })() : {};
  const ctx = vm.createContext({
    ...sab,
    ...fakeWasm,
    // 2.0.6: both fakes together (the relaxed probe and a shareable Memory): the threaded relaxed-SIMD build is tried
    ...(opts.sab && opts.wasm ? { WebAssembly: { ...fakeWasm.WebAssembly, Memory: WebAssembly.Memory } } : {}),
    console: opts.quiet === false ? console : { log() {}, warn() {}, error() {} },
    // 2.0.4: a long timer (the engines' idle shutdown, 10 min) must not keep a finished test process alive
    setTimeout: (fn, ms, ...rest) => { const t = setTimeout(fn, ms, ...rest); if (ms > 60000 && t.unref) t.unref(); return t; },
    clearTimeout, setInterval, clearInterval,
    navigator: { hardwareConcurrency: opts.cores || 4 },
    Worker: FakeWorker,
    ...realMt,
    browser: { runtime: { getURL: (p) => p, getManifest: () => ({ version: 'test' }), onMessage: { addListener(fn) { handler = fn; } }, onConnect: { addListener(fn) { connectHandlers.push(fn); } } },
      storage: opts.storage || makeStorage() },
  });
  // 2.0.4: runtime.connect ports (A4). connect(name) -> the page's end: { postMessage, onMessage, onDisconnect, disconnect }
  const connectHandlers = [];
  const ports = [];
  function connect(name, sender) {
    const mk = () => ({ ml: [], dl: [], open: true });
    const a = mk(), b = mk();
    const end = (me, other) => ({
      name, sender: sender || { tab: { id: 1 } },
      postMessage: (m) => { if (!me.open || !other.open) return; const c = JSON.parse(JSON.stringify(m)); setTimeout(() => { if (other.open) for (const fn of other.ml.slice()) fn(c); }, 0); },
      onMessage: { addListener: (fn) => me.ml.push(fn) },
      onDisconnect: { addListener: (fn) => me.dl.push(fn) },
      disconnect: () => { if (!me.open) return; me.open = false; if (other.open) { other.open = false; setTimeout(() => { for (const fn of other.dl.slice()) fn(); }, 0); } },
    });
    const page = end(a, b), back = end(b, a);
    ports.push(page);
    for (const fn of connectHandlers) fn(back);
    return page;
  }
  // 2.0.6: ponderstats.js (the temporary ponder-stats recorder) when the tree has it, as in manifest.json
  const files = ['settings.js', 'chessmini.js', 'pgn.js', 'ponderstats.js', 'background.js'].filter((f) => (f !== 'ponderstats.js' && f !== 'pgn.js') || fs.existsSync(path.join(opts.root || ROOT, f)));
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(opts.root || ROOT, f), 'utf8'), ctx, { filename: f });
    if (f === 'settings.js' && opts.setup) vm.runInContext(opts.setup, ctx);     // 2.0.4: constants read at load (CV.LAZY_ENGINES)
  }
  return {
    send: (msg, sender) => Promise.resolve(handler(msg, sender || { tab: { id: 1 } })),
    get: (expr) => vm.runInContext(expr, ctx),
    connect, ports, connectHandlers,
    workers, log, CV, best, pvFrom,
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = { makeBackground, makeStorage, sleep, CV, best, pvFrom };
