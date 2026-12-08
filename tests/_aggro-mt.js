// Test / benchmark helper (2.0.7): the threaded AggroChess build as background.js runs it, in Node. engine/aggro-mt-worker.js
// runs unchanged inside worker_threads (a small shim gives it self / postMessage / onmessage), one worker per slot, all
// on one shared WebAssembly.Memory:
//   const eng = await mtEngine({ file, threads, ponders, hashMb, stackMb, maxMb })
//   eng.main.request({ type: 'think', moves: [...], ms: 300 })    -> the worker's answer
//   eng.ponders[i].request(...), eng.stop(slot, id), eng.ctl (Int32Array over the control words), await eng.close()
'use strict';
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const ROOT = path.join(__dirname, '..');
const CV = require('./_load').load();

const SHIM = `
const { parentPort, workerData } = require('worker_threads');
const vm = require('vm');
globalThis.self = globalThis;
globalThis.onmessage = null;
globalThis.location = { href: require('url').pathToFileURL(workerData.script).href };
globalThis.fetch = async (u) => { const b = require('fs').readFileSync(new URL(String(u))); return { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; };
globalThis.postMessage = (m) => parentPort.postMessage(m);
parentPort.on('message', (m) => { if (typeof globalThis.onmessage === 'function') globalThis.onmessage({ data: m }); });
vm.runInThisContext(require('fs').readFileSync(workerData.script, 'utf8'), { filename: workerData.script });
`;

// A browser-like Worker over worker_threads: postMessage, onmessage, terminate.
function nodeWorker(script) {
  const w = new Worker(SHIM, { eval: true, workerData: { script } });
  const o = { onmessage: null, onerror: null, postMessage: (m) => w.postMessage(m), terminate: () => w.terminate(), raw: w };
  w.on('message', (m) => { if (o.onmessage) o.onmessage({ data: m }); });
  w.on('error', (e) => { if (o.onerror) o.onerror(e); });
  return o;
}

// One slot: a worker plus request/answer bookkeeping by id (like spawnAggroWorker's handle).
function slotHandle(worker, slot, role) {
  const pending = new Map();
  let seq = 0, readyRes, readyRej;
  const h = { slot, role, worker, ready: new Promise((r, j) => { readyRes = r; readyRej = j; }), info: null, errors: [], lastId: 0 };
  worker.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === 'ready') { h.info = m; readyRes(m); return; }
    if (m.type === 'error' && m.id === undefined) { h.errors.push(m.message); readyRej(new Error(m.message)); return; }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.type === 'error') p.reject(new Error(m.message)); else p.resolve(m);
  };
  worker.onerror = (e) => { h.errors.push(String(e)); readyRej(e); for (const p of pending.values()) p.reject(e); };
  h.request = (msg) => new Promise((resolve, reject) => { const id = ++seq; h.lastId = id; pending.set(id, { resolve, reject }); worker.postMessage({ ...msg, id }); });
  h.nextId = () => seq + 1;
  return h;
}

async function mtEngine(opts = {}) {
  const file = opts.file || 'engine/aggrochess-mt-simd.wasm';
  const bytes = fs.readFileSync(path.isAbsolute(file) ? file : path.join(ROOT, file));
  const lim = CV.wasmMemoryImport(bytes);
  const module = new WebAssembly.Module(bytes);
  const maxPages = Math.min(lim.maximum, Math.round((opts.maxMb || 1024) * 16));
  const stackMb = opts.stackMb || CV.AGGRO_SLOT_STACK_MB;
  const nh = Math.max(0, (opts.helpers !== undefined ? opts.helpers : (opts.threads || 1) - 1));
  const np = opts.ponders || 0;
  const initMb = Math.ceil(26 + (opts.hashMb || 32) + (nh + np) * (stackMb + 3) + 16);
  const initPages = Math.max(lim.initial, Math.min(maxPages, initMb * 16));
  const memory = new WebAssembly.Memory({ initial: initPages, maximum: maxPages, shared: true });
  const script = path.join(ROOT, 'engine', 'aggro-mt-worker.js');
  const t0 = performance.now();
  const main = slotHandle(nodeWorker(script), 0, 'main');
  main.worker.postMessage({ type: 'init', module, memory, slot: 0, role: 'main', ttMb: opts.hashMb || 32, threads: opts.threads || 1 });
  const info = await main.ready;
  const layout = info.layout;
  const ctl = new Int32Array(memory.buffer, layout.ctl, layout.ctlRows * layout.maxSlots);
  const word = (row, k) => (layout.version >= 2 ? k * layout.ctlRows + row : row * layout.maxSlots + k);
  const helpers = [], ponders = [];
  // 2.0.11: helpers started later than the main worker (background.js starts them on demand)
  if (opts.helperDelayMs) await new Promise((r) => setTimeout(r, opts.helperDelayMs));
  for (let i = 0; i < nh; i++) {
    const k = CV.AGGRO_MT_HELPER_SLOT0 + i, h = slotHandle(nodeWorker(script), k, 'helper');
    h.worker.postMessage({ type: 'init', module, memory, slot: k, role: 'helper', layout, stackMb });
    helpers.push(h);
  }
  for (let i = 0; i < np; i++) {
    const k = CV.AGGRO_MT_PONDER_SLOT0 + i, h = slotHandle(nodeWorker(script), k, 'ponder');
    h.worker.postMessage({ type: 'init', module, memory, slot: k, role: 'ponder', layout, stackMb });
    ponders.push(h);
  }
  await Promise.all([...helpers, ...ponders].map((h) => h.ready));
  // the helpers park inside wasm right after 'ready': wait until all of them are (state word = 1)
  const parked = () => { let n = 0; for (const h of helpers) if (Atomics.load(ctl, word(2, h.slot)) === 1) n++; return n; };
  for (let i = 0; i < 400 && parked() < helpers.length; i++) await new Promise((r) => setTimeout(r, 5));
  const startMs = Math.round(performance.now() - t0);
  const stop = (k, id) => {
    const i = word(0, k);
    if (Atomics.load(ctl, i) < id) Atomics.store(ctl, i, id);
    if (layout.version >= 2 && k === 0) {
      Atomics.store(ctl, word(6, 0), 0);
      Atomics.notify(ctl, word(6, 0), 1);
    }
  };
  const ponderHit = (softMs, hardMs) => {
    if (layout.version < 2) return false;
    Atomics.store(ctl, word(7, 0), Math.max(0, Math.round(Number(softMs) || 0)));
    Atomics.store(ctl, word(8, 0), Math.max(0, Math.round(Number(hardMs) || 0)));
    Atomics.store(ctl, word(6, 0), 0);
    Atomics.notify(ctl, word(6, 0), 1);
    return true;
  };
  const close = async () => { for (const h of [main, ...helpers, ...ponders]) await h.worker.terminate(); };
  return { main, helpers, ponders, memory, ctl, layout, word, stop, ponderHit, close, parked, startMs, maxPages };
}

module.exports = { mtEngine, nodeWorker, slotHandle, ROOT };
