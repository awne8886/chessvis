// 2.0.2: engine/aggro-worker.js with the real engine in a worker-like vm context (Node has no JSPI, so this is the
// non-interruptible path; the JSPI path is measured in Chromium by tests/bench-jspi.js). Requests are queued and
// answered in order; a 'stop' without JSPI changes nothing.
'use strict';
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { runner, ROOT } = require('./_load');
const { test, run } = runner('aggro-worker');

function worker(file, extra) {
  const msgs = [];
  let waiters = [];
  const ctx = {
    console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, performance, TextEncoder, TextDecoder, URL, WebAssembly: (extra && extra.WebAssembly) || WebAssembly, Math, MessageChannel,
    location: { href: 'file://' + path.join(ROOT, 'engine', 'aggro-worker.js') },
    fetch: async (u) => ({ arrayBuffer: async () => fs.readFileSync(new URL(String(u)).pathname) }),
    postMessage: (m) => { msgs.push(m); waiters = waiters.filter((w) => { if (w.test(m)) { clearTimeout(w.timer); w.resolve(m); return false; } return true; }); },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', 'aggro-worker.js'), 'utf8'), ctx, { filename: 'aggro-worker.js' });
  const send = (m) => ctx.onmessage({ data: m });
  const until = (test, ms = 15000) => new Promise((resolve, reject) => {
    const hit = msgs.find(test);
    if (hit) { resolve(hit); return; }
    const w = { test, resolve };
    w.timer = setTimeout(() => reject(new Error('timeout; last: ' + JSON.stringify(msgs.slice(-2)))), ms);
    waiters.push(w);
  });
  send({ type: 'init', module: new WebAssembly.Module(fs.readFileSync(path.join(ROOT, 'engine', file))), file, ttMb: 16, ...((extra && extra.init) || {}) });
  return { send, until, msgs, ctx };
}

test('starts (module, warm-up), not interruptible without JSPI', async () => {
  const w = worker('aggrochess-simd.wasm');
  const r = await w.until((m) => m.type === 'ready');
  assert.strictEqual(r.how, 'module');
  assert.strictEqual(r.interruptible, false);
  assert.ok(r.warmMs >= 0 && r.steps === true);
  w.ctx.setTimeout = null;     // nothing else to do
});

test('queued requests are answered in order; analyze honours a floor; think answers as before', async () => {
  const w = worker('aggrochess.wasm');
  await w.until((m) => m.type === 'ready');
  const t0 = performance.now();
  w.send({ type: 'position', id: 1, moves: ['e2e4', 'e7e5'] });
  w.send({ type: 'analyze', id: 2, moves: ['e2e4', 'e7e5', 'g1f3'], ms: 5, floor: 3, next: 'b8c6' });
  w.send({ type: 'think', id: 3, fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', moves: [], ms: 60 });
  w.send({ type: 'stop' });                                     // before the think started: not for it
  w.send({ type: 'ponderMove', id: 4, moves: ['e2e4', 'e7e5'] });
  const think = await w.until((m) => m.id === 3);
  const order = w.msgs.filter((m) => m.id).map((m) => m.id);
  await w.until((m) => m.id === 4);
  assert.deepStrictEqual(order.slice(0, 3), [1, 2, 3]);
  const pos = w.msgs.find((m) => m.id === 1), an = w.msgs.find((m) => m.id === 2);
  assert.ok(pos.ok && pos.legal.length === 29 && pos.stm === 'w');
  assert.ok(an.type === 'analysis' && an.bestUci && an.book === true && an.stopped === false, JSON.stringify(an));
  assert.ok(think.type === 'bestmove' && think.uci && think.depth > 0 && think.stopped === false, JSON.stringify(think));
  assert.ok(performance.now() - t0 >= 60, 'the think ran its time');
});

test('a stop for a request that is still queued ends that search at its first poll (also without JSPI)', async () => {
  const w = worker('aggrochess-simd.wasm');
  await w.until((m) => m.type === 'ready');
  const fen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
  w.send({ type: 'think', id: 1, fen, moves: [], ms: 100 });
  w.send({ type: 'think', id: 2, fen, moves: [], ms: 3000 });
  w.send({ type: 'stop', id: 2 });
  const t0 = performance.now();
  const a = await w.until((m) => m.id === 1), b = await w.until((m) => m.id === 2);
  assert.strictEqual(a.stopped, false);
  assert.ok(b.stopped === true && b.uci, JSON.stringify(b));
  assert.ok(performance.now() - t0 < 1500, 'not the 3 s think: ' + Math.round(performance.now() - t0));
});

// ---- 2.0.8: run-time engine options ----
const BULLET = { deep_min_ms: 1300, tal_look_min_ms: 1300, pressure_start: 10, after_sac_bonus: 120, rescue_tt_mb: 16 };
const DEFAULT5 = { deep_min_ms: 4000, tal_look_min_ms: 4000, pressure_start: 20, after_sac_bonus: 60, rescue_tt_mb: 64 };
const FEN3 = 'r2q1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R2QK2R w KQ - 0 9';
const plain = (x) => JSON.parse(JSON.stringify(x));        // objects made in the worker's vm realm

test('options in init: applied before the warm-up; think reports deep mode', async () => {
  const w = worker('aggrochess-simd.wasm', { init: { options: BULLET } });
  const r = await w.until((m) => m.type === 'ready');
  assert.strictEqual(r.optionsSupported, true);
  assert.deepStrictEqual(plain(r.options.applied), BULLET);
  assert.deepStrictEqual(plain(r.options.rejected), []);
  w.send({ type: 'think', id: 1, fen: FEN3, moves: [], soft: 500, hard: 1500, ms: 1500 });
  const a = await w.until((m) => m.id === 1);
  assert.strictEqual(a.deep, 1, 'hard 1500 >= 1300: deep mode');
  w.send({ type: 'think', id: 2, moves: [], ms: 1500 });
  const b = await w.until((m) => m.id === 2);
  assert.strictEqual(b.score, 'book'); assert.strictEqual(b.deep, 0, 'a book move did not search');
});

test('the options message: queued behind a search, reset first, developer knobs, read back', async () => {
  const w = worker('aggrochess.wasm', { init: { options: BULLET } });
  await w.until((m) => m.type === 'ready');
  w.send({ type: 'think', id: 1, fen: FEN3, moves: [], ms: 200 });
  w.send({ type: 'options', id: 2, values: { ...DEFAULT5, dev: [['x_sacbonus', 450], ['x_nope', 1], ['swindle', 'false']] } });
  w.send({ type: 'think', id: 3, fen: FEN3, moves: [], soft: 500, hard: 1500, ms: 1500 });
  const t = await w.until((m) => m.id === 1), o = await w.until((m) => m.id === 2), t3 = await w.until((m) => m.id === 3);
  assert.deepStrictEqual(w.msgs.filter((m) => m.id).map((m) => m.id).slice(0, 3), [1, 2, 3]);
  assert.strictEqual(t.deep, 0);
  assert.deepStrictEqual(plain(o.applied), DEFAULT5);
  assert.deepStrictEqual(plain(o.dev), { x_sacbonus: 450, swindle: 0 });
  assert.deepStrictEqual(plain(o.rejected), ['x_nope']);
  assert.strictEqual(t3.deep, 0, 'defaults again: 1500 < 4000');
  w.send({ type: 'options', id: 4, values: null });
  const o4 = await w.until((m) => m.id === 4);
  assert.deepStrictEqual(plain(o4.applied), DEFAULT5); assert.deepStrictEqual(plain(o4.dev), {});
});

test('a build without set_option: options are ignored (optionsSupported false), the worker works', async () => {
  // a WebAssembly whose instances hide the 2.0.8 exports (= an engine built before 2.0.8)
  const hide = new Set(['set_option', 'get_option', 'reset_options', 'list_options']);
  const strip = (inst) => { const exp = {}; for (const [k, v] of Object.entries(inst.exports)) if (!hide.has(k)) exp[k] = v; return { exports: exp, stripped: true }; };
  const WA = Object.assign(Object.create(WebAssembly), {
    instantiate: async (m, imp) => { const r = await WebAssembly.instantiate(m, imp); return r instanceof WebAssembly.Instance ? strip(r) : { module: r.module, instance: strip(r.instance) }; },
    Module: WebAssembly.Module, Instance: { [Symbol.hasInstance]: (x) => !!(x && x.stripped) },
  });
  const w = worker('aggrochess-simd.wasm', { WebAssembly: WA, init: { options: BULLET } });
  const r = await w.until((m) => m.type === 'ready');
  assert.strictEqual(r.optionsSupported, false);
  assert.deepStrictEqual(plain(r.options), { optionsSupported: false });
  w.send({ type: 'options', id: 1, values: BULLET });
  w.send({ type: 'think', id: 2, fen: FEN3, moves: [], ms: 60 });
  const o = await w.until((m) => m.id === 1), t = await w.until((m) => m.id === 2);
  assert.strictEqual(o.type, 'options'); assert.strictEqual(o.optionsSupported, false);
  assert.ok(t.uci && t.deep === undefined, JSON.stringify(t));
});

run();
