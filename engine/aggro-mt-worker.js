// ChessVision 2.0.7: one instance of the threaded AggroChess build (engine/aggrochess-mt-simd.wasm) on the engine's shared
// WebAssembly.Memory. background.js creates every one of these workers (no nested workers) and they all share one memory:
//   role 'main'   - slot 0: the real searches (the same protocol as engine/aggro-worker.js); owns the shared hash table
//   role 'helper' - slot 1-6: a Lazy SMP helper. It parks inside wasm (helper_main) and never answers again; the main
//                   search hands it work through the shared memory (src/mt.rs)
//   role 'ponder' - slot 7-13: a ponder instance, message-driven like 'main', on the main search's table (it never resizes,
//                   clears or ages it)
// Stop: no JSPI needed. background.js writes the request id into this slot's stop word (Atomics.store); the engine reads
// it at every clock check and ends the search with the move of its last completed depth. This worker writes the id of
// each search into the run word before it starts. The worker is never terminated on its own (an instance killed while
// it holds a lock in the shared memory would block all the others): only the whole engine is shut down.
// The answers are those of engine/aggro-worker.js (kept separate so that the 2.0.6 worker is unchanged), plus `fatal`
// on errors after which the shared engine must not be trusted (a trap, a stack overflow).
'use strict';

const enc = new TextEncoder();
const dec = new TextDecoder();
let ex = null, memory = null, slot = 0, role = 'main', L = null, ctl = null, started = false, broken = null;
const WARM_FEN = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
const WARM_PRIVATE_MB = 1;          // a ponder instance warms up on a private 1 MB table: the shared one is not touched

// layout (src/mt.rs mt_layout): [version, MAX_SLOTS, CTL address, CTL rows, BOOT_STACKS, BOOT_STACK, TLS_AREA, TLS_MAX]
const CTL_STOP = 0, CTL_RUN = 1, CTL_PONDER = 6, CTL_SOFT_MS = 7, CTL_HARD_MS = 8;
// 2.0.11: rows 10-11 of slot 0's control line (Layout v2) hold the main instance's performance.timeOrigin (an f64)
const CTL_EPOCH = 10;
// 2.0.11: what this instance adds to performance.now() so that its clock reads the main instance's. Every worker's
// performance.now() counts from its own start, and background.js starts helpers on demand (aggroMtEnsureHelpers), so
// a helper's clock can be seconds or minutes behind slot 0's. The engine hands helpers points in time the main search
// took (its start, the hard limit, the swindle's deadline); the rescue look's time share (AggroChess 4.7.0) is computed
// on the helper from the main search's start, which needs one clock. Slot 0 adds 0 (its clock is exactly
// performance.now(), as before).
let clockShift = 0;
const readLayout = (ptr) => { const a = new Uint32Array(memory.buffer, ptr, 8); return { version: a[0], maxSlots: a[1], ctl: a[2], ctlRows: a[3], bootStacks: a[4], bootStack: a[5], tlsArea: a[6], tlsMax: a[7] }; };
const word = (row, k) => (L && L.version >= 2 ? k * L.ctlRows + row : row * L.maxSlots + k);

function write(s) {
  const b = enc.encode(s);
  new Uint8Array(memory.buffer, ex.io_ptr(), b.length).set(b);
  return b.length;
}
const read = (n) => dec.decode(new Uint8Array(memory.buffer, ex.io_ptr(), n).slice());

// 2.0.8: run-time engine options, as in engine/aggro-worker.js (reset_options first, then the five, then the developer
// knobs). In this build most values are shared by every instance: only the main instance (the owner) stores those; a
// ponder instance stores only its per-instance ones (the per-search context) and reads the shared ones back.
const OPTION_NAMES = ['deep_min_ms', 'tal_look_min_ms', 'pressure_start', 'after_sac_bonus', 'rescue_tt_mb'];
function applyOptions(values) {
  const set = (name, v) => ex.set_option(write(name + ' ' + v)) === 1;
  const get = (name) => ex.get_option(write(name));
  ex.reset_options();
  const v = values || {};
  const rejected = [];
  for (const n of OPTION_NAMES) if (v[n] !== undefined && v[n] !== null && !set(n, v[n])) rejected.push(n);
  const dev = {};
  if (Array.isArray(v.dev) && v.dev.length) {
    set('aggro_dev', 1);
    for (const [n, x] of v.dev) { if (set(n, x)) dev[n] = get(n); else rejected.push(n); }
  }
  const applied = {};
  for (const n of OPTION_NAMES) applied[n] = get(n);
  return { optionsSupported: true, applied, dev, rejected };
}
const posText = (m) => (m.fen ? m.fen + '|' : '') + (m.moves || []).join(' ');

// Incremental move update when m extends the last position by one move (avoids re-parsing full game history).
// Never skips set_position when moves.length < 2 so new-game state resets (LAST_SCORE / LAST_OBJ) always run.
let lastPos = null;
function applyPos(m) {
  const fen = m.fen || '';
  const moves = Array.isArray(m.moves) ? m.moves : [];
  if (ex.push_move && lastPos && lastPos.fen === fen && moves.length >= 2 && moves.length === lastPos.moves.length + 1) {
    let same = true;
    for (let i = 0; i < lastPos.moves.length; i++) if (lastPos.moves[i] !== moves[i]) { same = false; break; }
    if (same && ex.push_move(write(moves[moves.length - 1])) === 1) {
      lastPos.moves.push(moves[moves.length - 1]);
      return 1;
    }
  }
  const ok = ex.set_position(write(posText(m)));
  lastPos = ok === 1 ? { fen, moves: moves.slice() } : null;
  return ok;
}

function positionInfo() {
  const legalText = read(ex.legal_moves());
  const legal = legalText ? legalText.split(' ').map((p) => { const i = p.indexOf(':'); return { uci: p.slice(0, i), san: p.slice(i + 1) }; }) : [];
  return { legal, status: ex.game_status(), check: ex.in_check() === 1, stm: ex.side_to_move() === 0 ? 'w' : 'b', fen: read(ex.fen()) };
}

// A search request: its id goes into the run word first, so a stop written for it (even before it started) ends it.
function search(id, fn) {
  Atomics.store(ctl, word(CTL_RUN, slot), id > 0 ? id : 0x7fffffff);
  const out = fn();
  const stopped = id > 0 && Atomics.load(ctl, word(CTL_STOP, slot)) >= id;
  if (!ex.mt_stack_ok()) throw Object.assign(new Error('stack overflow on slot ' + slot), { fatal: true });
  return { out, stopped };
}

function readFirstDepth(keepLog, score) {
  if (role !== 'main' || keepLog || score === 'book') return undefined;
  if (ex.mt_first_depth) { const d = ex.mt_first_depth(); return d > 0 ? d : undefined; }
  const l = /info depth (\d+)/.exec(read(ex.mt_info_log()));
  return l ? +l[1] : undefined;
}

function init(m) {
  if (started) return;
  started = true;
  memory = m.memory; slot = m.slot | 0; role = m.role || 'main';
  const imports = { env: { memory, js_now: () => performance.now() + clockShift, js_random: () => Math.random(), js_poll: () => 0 } };
  ex = new WebAssembly.Instance(m.module, imports).exports;
  const t0 = performance.now();
  if (role === 'main') {
    // slot 0: the start function initialised the memory and gave this instance the static TLS block; it stays on the
    // linker's stack (2 MiB on atomics), whose free part mt_slot_init fills with the high-water pattern
    L = readLayout(ex.mt_layout());
    ctl = new Int32Array(memory.buffer, L.ctl, L.ctlRows * L.maxSlots);
    if (L.version >= 2) new Float64Array(memory.buffer, L.ctl + CTL_EPOCH * 4, 1)[0] = performance.timeOrigin;
    ex.mt_slot_init(0, 0);
    ex.mt_set_role(0);
    if (Number(m.ttMb) > 0) ex.set_tt_mb(Number(m.ttMb));
    ex.set_threads(Number(m.threads) || 1);
  } else {
    // slot k > 0, in this order before any other export: the bootstrap stack, the TLS block (zero memory), then the
    // slot's own stack (allocated and pattern-filled by mt_slot_init), then the role
    L = m.layout;
    ctl = new Int32Array(memory.buffer, L.ctl, L.ctlRows * L.maxSlots);
    if (!(slot > 0 && slot < L.maxSlots)) throw new Error('bad slot ' + slot);
    const epoch = L.version >= 2 ? new Float64Array(memory.buffer, L.ctl + CTL_EPOCH * 4, 1)[0] : 0;
    if (epoch > 0) clockShift = performance.timeOrigin - epoch;
    if (ex.__tls_size.value > L.tlsMax || ex.__tls_align.value > 64) throw new Error('TLS block too large (' + ex.__tls_size.value + ')');
    ex.__stack_pointer.value = L.bootStacks + (slot + 1) * L.bootStack;
    ex.__wasm_init_tls(L.tlsArea + slot * L.tlsMax);
    const top = ex.mt_slot_init(slot, Math.max(1, Number(m.stackMb) || 2) * 1048576);
    if (!top) throw new Error('no stack for slot ' + slot);
    ex.__stack_pointer.value = top;
    ex.mt_set_role(role === 'helper' ? 1 : 2);
  }
  // 2.0.8: options before the warm-up and the first search (a helper uses the context of the search it works for)
  const optionsResult = role !== 'helper' && m.options ? applyOptions(m.options) : null;
  if (role === 'helper') {
    postMessage({ type: 'ready', how: 'module', mt: true, role, slot, warmMs: 0, clockShiftMs: clockShift });
    ex.helper_main(slot);                        // parks; never returns (the engine is shut down as a whole)
    return;
  }
  // warm-up (the lazy set-up of net, book and table), then back to a fresh game. A ponder instance does it on a private
  // table, so the shared table is neither filled nor aged by it.
  if (role === 'ponder') ex.mt_private_tt(WARM_PRIVATE_MB);
  ex.set_position(write(WARM_FEN + '|'));
  read(ex.think_depth(1, 1000));
  if (role === 'ponder') ex.mt_private_tt(-1); else ex.clear_hash();
  ex.set_position(write(''));
  lastPos = null;
  postMessage({ type: 'ready', how: 'module', mt: true, role, slot, warmMs: Math.round(performance.now() - t0), steps: true, interruptible: true,
    layout: L, tlsSize: ex.__tls_size.value, optionsSupported: true, options: optionsResult, clockShiftMs: clockShift });
}

function handle(m) {
  if (m.type === 'position') {
    const ok = applyPos(m);
    postMessage({ type: 'position', id: m.id, ok: ok === 1, ...positionInfo() });
  } else if (m.type === 'analyze') {
    applyPos(m);
    const priv = Number(m.privateTt) > 0;              // 2.0.7: a ranking scan on a small private table (CV.AGGRO_MT_SCAN_PRIVATE_MB)
    if (priv) ex.mt_private_tt(Number(m.privateTt));
    let r;
    try { r = search(m.id, () => read(typeof m.floor === 'number' ? ex.analyze_floor(m.ms, m.floor) : ex.analyze(m.ms)).split(' ')); }
    finally { if (priv) ex.mt_private_tt(0); }
    const out = r.out;
    let see = 0, book = false;
    if (m.next) { see = ex.move_see(write(m.next)); book = ex.is_book_move(write(m.next)) === 1; }
    if (out[0] === 'none') postMessage({ type: 'analysis', id: m.id, none: true, see, book, stopped: r.stopped });
    else postMessage({ type: 'analysis', id: m.id, kind: out[0], value: parseInt(out[1], 10), bestUci: out[2], bestSan: out[3], depth: parseInt(out[4], 10) || 0, see, book, stopped: r.stopped });
  } else if (m.type === 'ponderMove') {
    applyPos(m);
    postMessage({ type: 'ponderMove', id: m.id, uci: read(ex.ponder_move()).trim() });
  } else if (m.type === 'clear') {
    // main: empties the shared table (it owns it). ponder: only its own per-game state (clear_hash does nothing there)
    ex.clear_hash();
    lastPos = null;
    if (role !== 'main') ex.set_position(write(''));
    postMessage({ type: 'cleared', id: m.id });
  } else if (m.type === 'options') {
    // 2.0.8: between searches (this worker runs one message at a time)
    postMessage({ type: 'options', id: m.id, ...applyOptions(m.values) });
  } else if (m.type === 'think') {
    applyPos(m);
    if (role === 'main') {
      if (ex.mt_set_keep_log) ex.mt_set_keep_log(m.keepLog ? 1 : 0);
      else if (!m.keepLog) ex.mt_info_log();
    }
    const r = search(m.id, () => read(m.depth ? ex.think_depth(m.depth, m.ms) : m.soft ? ex.think_clock(m.soft, m.hard) : ex.think(m.ms)).split(' '));
    const out = r.out;
    const firstDepth = readFirstDepth(m.keepLog, out[2]);
    const deep = out[2] === 'book' ? 0 : ex.get_option(write('deep'));     // 2.0.8: 1 when this search ran in deep mode
    if (out[0] === 'none') postMessage({ type: 'bestmove', id: m.id, uci: null, stopped: r.stopped, deep });
    else postMessage({ type: 'bestmove', id: m.id, uci: out[0], san: out[1], score: out[2], depth: parseInt(out[3], 10) || 0, sacrifice: out[4] === '1', swindle: out[5] === '1', stopped: r.stopped, firstDepth, deep });
  } else if (m.type === 'ponder') {
    // Zero-restart ponder on slot 0 (Layout v2): runs with full Lazy SMP helpers while CTL_PONDER = 1;
    // on ponderhit background.js writes CTL_SOFT_MS / CTL_HARD_MS and clears CTL_PONDER = 0 so this search
    // continues seamlessly without restarting.
    applyPos(m);
    if (role === 'main' && ex.mt_set_keep_log) ex.mt_set_keep_log(m.keepLog ? 1 : 0);
    Atomics.store(ctl, word(CTL_SOFT_MS, slot), 0);
    Atomics.store(ctl, word(CTL_HARD_MS, slot), 0);
    Atomics.store(ctl, word(CTL_PONDER, slot), 1);
    let r, promoted = false;
    try {
      r = search(m.id, () => read(ex.think(m.ms || 60000)).split(' '));
      promoted = !r.stopped && Atomics.load(ctl, word(CTL_PONDER, slot)) === 0;
    } finally {
      Atomics.store(ctl, word(CTL_PONDER, slot), 0);
    }
    const out = r.out;
    const firstDepth = readFirstDepth(m.keepLog, out[2]);
    const deep = out[2] === 'book' ? 0 : ex.get_option(write('deep'));
    if (out[0] === 'none') postMessage({ type: 'bestmove', id: m.id, uci: null, stopped: r.stopped, promoted, deep });
    else postMessage({ type: 'bestmove', id: m.id, uci: out[0], san: out[1], score: out[2], depth: parseInt(out[3], 10) || 0, sacrifice: out[4] === '1', swindle: out[5] === '1', stopped: r.stopped, promoted, firstDepth, deep });
  } else if (m.type === 'config') {
    // 2.0.7, main only, while nothing searches: Lazy SMP threads and the table size (a new size = an empty table)
    const threads = m.threads !== undefined ? ex.set_threads(Number(m.threads) || 1) : undefined;
    let hashMb;
    if (m.hashMb !== undefined) { hashMb = ex.set_tt_mb(Number(m.hashMb)); if (m.clear) ex.clear_hash(); }
    postMessage({ type: 'config', id: m.id, threads, hashMb, helpersParked: ex.mt_helpers_parked(), memoryBytes: ex.mt_memory_bytes() });
  } else if (m.type === 'stats') {
    // debug / benchmarks: memory size, parked helpers, the stack high-water marks of the slots asked for
    const stacks = {};
    for (const k of m.slots || []) stacks[k] = ex.mt_stack_scan(k);
    postMessage({ type: 'stats', id: m.id, memoryBytes: ex.mt_memory_bytes(), helpersParked: ex.mt_helpers_parked(), helpersUsed: ex.mt_helpers_used(), stacks,
      lastInfo: read(ex.last_info()), infoLog: m.infoLog ? read(ex.mt_info_log()) : undefined });
  } else if (m.type === 'privateTt') {
    // tests: this instance's searches on a private table (mb > 0), the shared one again (0), free the private one (-1)
    postMessage({ type: 'privateTt', id: m.id, mb: ex.mt_private_tt(Number(m.mb) | 0) });
  }
}

onmessage = (e) => {
  const m = e.data;
  if (!m) return;
  if (m.type === 'init') {
    try { init(m); } catch (err) { broken = String((err && err.message) || err); postMessage({ type: 'error', fatal: true, message: 'Failed to start engine: ' + broken }); }
    return;
  }
  if (m.type === 'stop') return;                     // background.js already wrote the stop word; nothing to do here
  if (broken) { postMessage({ type: 'error', id: m.id, fatal: true, message: 'engine unusable: ' + broken }); return; }
  try { handle(m); } catch (err) {
    broken = String((err && err.message) || err);    // a trap leaves the shared engine in an unknown state
    postMessage({ type: 'error', id: m.id, fatal: true, message: broken });
  }
};
