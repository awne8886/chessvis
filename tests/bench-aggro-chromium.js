// Benchmark (not a test, 2.0.7): the threaded AggroChess in headless Chromium (Playwright), on a page served with
// COOP/COEP (SharedArrayBuffer and shared WebAssembly.Memory work, as on Firefox Nightly with
// dom.postMessage.sharedArrayBuffer.bypassCOOP_COEP.insecure.enabled). The page does what background.js does: compiles
// engine/aggrochess-mt-simd.wasm, makes the shared memory (largest maximum first), starts engine/aggro-mt-worker.js as real
// Workers (main, 3 helpers, 1 ponder instance) and stops searches with Atomics.store on the stop word (it never waits).
//
//   node tests/bench-aggro-chromium.js [--only memory|stop|nps]
//
//   memory  the shared memory maxima Chromium grants (2048 / 1024 / 512 MiB) and what the engine starts with
//   stop    stop word -> answer, a ponder instance and the main search with 3 helpers, think 3000 (ordinary) and 5000
//           (deep mode), 15 stops each at a random point (median, p95)
//   nps     nodes per second and depth of think(1000) at 1 and 4 threads (9 middlegame positions, empty table each)
// The container has 4 cores. Nothing here runs in Firefox.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;

function serve() {
  const types = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html' };
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
    const f = u === '/' ? null : path.join(ROOT, path.normalize(u).replace(/^(\.\.[/\\])+/, ''));
    const head = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin' };
    if (!f) { res.writeHead(200, { ...head, 'Content-Type': 'text/html' }); res.end('<!doctype html><title>bench</title>'); return; }
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || u.includes('allowed-pages')) { res.writeHead(404, head); res.end(); return; }
    res.writeHead(200, { ...head, 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

// runs in the page
const PAGE = () => {
  const slot = (worker) => {
    const pending = new Map(); let seq = 0, readyRes;
    const h = { worker, ready: new Promise((r) => { readyRes = r; }) };
    worker.onmessage = (e) => { const m = e.data; if (m.type === 'ready') { h.info = m; readyRes(m); return; } const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m); } };
    h.request = (msg) => new Promise((r) => { const id = ++seq; pending.set(id, r); worker.postMessage({ ...msg, id }); });
    h.nextId = () => seq + 1;
    return h;
  };
  window.maxima = () => {
    const out = {};
    for (const mb of [2048, 1024, 512]) { try { const m = new WebAssembly.Memory({ initial: 128, maximum: mb * 16, shared: true }); out[mb] = !!m.buffer; } catch (e) { out[mb] = String(e.message || e); } }
    return out;
  };
  window.startEngine = async (threads, ponders) => {
    const bytes = new Uint8Array(await (await fetch('/engine/aggrochess-mt-simd.wasm')).arrayBuffer());
    const module = await WebAssembly.compile(bytes);
    let memory = null, maxMb = null;
    for (const mb of [2048, 1024, 512]) { try { memory = new WebAssembly.Memory({ initial: 128, maximum: mb * 16, shared: true }); maxMb = mb; break; } catch (e) { /* next */ } }
    const t0 = performance.now();
    const main = slot(new Worker('/engine/aggro-mt-worker.js'));
    main.worker.postMessage({ type: 'init', module, memory, slot: 0, role: 'main', ttMb: 32, threads });
    const info = await main.ready;
    const L = info.layout;
    const ctl = new Int32Array(memory.buffer, L.ctl, L.ctlRows * L.maxSlots);
    // control word (row, slot): Layout v2 (2.0.9) is slot-major, one 64-byte line per slot; v1 was row-major
    const word = (row, k) => (L.version >= 2 ? k * L.ctlRows + row : row * L.maxSlots + k);
    const others = [];
    for (let i = 0; i < threads - 1; i++) { const h = slot(new Worker('/engine/aggro-mt-worker.js')); h.worker.postMessage({ type: 'init', module, memory, slot: 1 + i, role: 'helper', layout: L, stackMb: 2 }); others.push(h); }
    const pond = [];
    for (let i = 0; i < ponders; i++) { const h = slot(new Worker('/engine/aggro-mt-worker.js')); h.worker.postMessage({ type: 'init', module, memory, slot: 7 + i, role: 'ponder', layout: L, stackMb: 2 }); pond.push(h); }
    await Promise.all([...others, ...pond].map((h) => h.ready));
    const parked = () => others.filter((h, i) => Atomics.load(ctl, word(2, 1 + i)) === 1).length;
    while (parked() < others.length) await new Promise((r) => setTimeout(r, 5));
    window.eng = { main, pond, ctl, word, L, memory, maxMb, startMs: Math.round(performance.now() - t0), all: [main, ...others, ...pond] };
    return { maxMb, startMs: window.eng.startMs, parked: parked(), memoryMb: memory.buffer.byteLength / 1048576 };
  };
  window.stopEngine = () => { for (const h of window.eng.all) h.worker.terminate(); window.eng = null; };
  window.stopRun = async (who, ms, fen, waitMs) => {
    const { main, pond, ctl, word } = window.eng;
    const h = who === 'main' ? main : pond[0], k = who === 'main' ? 0 : 7;
    const id = h.nextId();
    const p = h.request({ type: 'think', fen, moves: [], ms });
    await new Promise((r) => setTimeout(r, waitMs));
    const t0 = performance.now();
    Atomics.store(ctl, word(0, k), id);
    const r = await p;
    return { ms: performance.now() - t0, stopped: r.stopped, depth: r.depth };
  };
  window.npsRun = async (threads, fen) => {
    const { main } = window.eng;
    await main.request({ type: 'config', threads });
    await main.request({ type: 'clear' });
    const r = await main.request({ type: 'think', fen, moves: [], ms: 1000 });
    const st = await main.request({ type: 'stats' });
    const m = / nodes (\d+) nps (\d+)/.exec(st.lastInfo);
    return { depth: r.depth, nps: m ? +m[2] : null };
  };
};

const FENS = [
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7',
  'rnbqkb1r/pp3ppp/4pn2/2pp4/3P4/2P1PN2/PP3PPP/RNBQKB1R w KQkq - 0 5',
  'r2q1rk1/pp1nbppp/2p1pn2/3p4/2PP4/2N1PN2/PPQ1BPPP/R1B2RK1 w - - 0 9',
  'r1b2rk1/2q1bppp/p2p1n2/np2p3/3PP3/2P2N1P/PPB2PP1/RNBQR1K1 w - - 0 12',
  '2rq1rk1/pp1bppbp/3p1np1/4n3/3NP3/1BN1BP2/PPPQ2PP/2KR3R w - - 0 13',
  'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
  'r1bqr1k1/pp1n1ppp/2pb1n2/3p4/3P4/2NBPN2/PPQ2PPP/R1B2RK1 w - - 0 10',
  '3r1rk1/p1q2ppp/1pn1pn2/2p5/2P5/1PNBPN2/P4PPP/2RQ1RK1 w - - 0 15',
];
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

(async () => {
  const { chromium } = require('playwright');
  const srv = await serve();
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + srv.address().port + '/');
  await page.evaluate(PAGE);
  console.log('Chromium ' + browser.version() + ', crossOriginIsolated ' + (await page.evaluate(() => crossOriginIsolated)) + ', ' + require('os').cpus().length + ' cores');
  const out = {};
  if (!only || only === 'memory') {
    out.memory = { granted: await page.evaluate(() => window.maxima()), start: await page.evaluate(() => window.startEngine(4, 1)) };
    await page.evaluate(() => window.stopEngine());
    console.log(JSON.stringify(out.memory));
  }
  if (!only || only === 'stop') {
    await page.evaluate(() => window.startEngine(4, 1));
    await page.evaluate(() => window.eng.main.request({ type: 'think', fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', moves: [], ms: 50 }));
    const rows = [];
    for (const ms of [3000, 5000]) for (const who of ['ponder', 'main']) {
      const lat = []; let stopped = 0;
      for (let i = 0; i < 15; i++) {
        const r = await page.evaluate(([w, m, f, wait]) => window.stopRun(w, m, f, wait), [who, ms, FENS[i % FENS.length], 150 + Math.round(Math.random() * 450)]);
        lat.push(r.ms); if (r.stopped) stopped++;
      }
      rows.push({ search: ms + ' ms' + (ms >= 4000 ? ' (deep)' : ''), who: who === 'main' ? 'main + 3 helpers' : 'ponder instance', stops: lat.length, stopped, medianMs: +median(lat).toFixed(2), p95Ms: +pct(lat, 0.95).toFixed(2), maxMs: +Math.max(...lat).toFixed(2) });
    }
    await page.evaluate(() => window.stopEngine());
    out.stop = rows; console.table(rows);
  }
  if (!only || only === 'nps') {
    await page.evaluate(() => window.startEngine(4, 0));
    const rows = [];
    for (const t of [1, 4]) {
      const r = [];
      for (const f of FENS) r.push(await page.evaluate(([th, fen]) => window.npsRun(th, fen), [t, f]));
      rows.push({ threads: t, npsMedian: median(r.map((x) => x.nps)), depthMean: +(r.reduce((a, x) => a + x.depth, 0) / r.length).toFixed(2) });
    }
    await page.evaluate(() => window.stopEngine());
    out.nps = rows; console.table(rows);
  }
  if (args.includes('--json')) console.log(JSON.stringify(out));
  await browser.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); });
