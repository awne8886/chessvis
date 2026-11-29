// Benchmark (not a test, 2.0.7 D.4): shared-hash pondering. The threaded engine in Node (tests/_aggro-mt.js), one ponder
// instance next to the main one on the same memory.
//
//   node tests/bench-aggro-shared.js [--only late|miss|hit|isolation|stop|memory] [--positions 20] [--threads 1]
//                                    [--p 300,1000,2000] [--t 300,1000] [--scans shared|private|none]
//
// Positions: 20 middlegame positions "after our move" (the opponent to move): the 10 of tests/bench-delay-mode.js and the
// same 10 two plies on (the moves of a fixed-depth search, so the set is the same every run). Per position: the
// opponent's best move m1 (think_depth 9 of the 2.0.6 SIMD build) and a scanned-only move m3 (the third of a fixed-depth
// ranking), all deterministic.
//
//   late  the ranking scans (analyze_floor 12 ms after every legal opponent move, as runIdleJob does), then the ponder
//         instance searches the reply to m1 and is stopped after P ms (its stop word); then the main search thinks T ms on
//         that position. shared = the ponder instance and its scans used the shared table; separate (= 2.0.6) = they
//         used a private table, so the main search starts without them (from its own, here empty, table).
//         Reported: the main search's depth at its first info line and at the end, the time and nodes it needed to reach
//         the depth the ponder search had reached (= how much of the ponder work it got back).
//   miss  the same, but the main search runs on the position after m3 (scanned only, never pondered)
//   hit   the ponder search on m1 runs its full P ms (a hit), then the main search's top-up thinks T ms there
//   isolation  (deterministic) a fixed-depth think_depth on the main instance on a private table, alone and then while
//         the ponder instance runs analyze loops on other positions on its own private table: identical node counts
//   stop  7 ponder instances busy (think 5000), then a `late`: every stop word set and the main search started at once:
//         the time until the main search answered (think 300) and until all 7 ponder searches answered; against 2.0.6
//         (Firefox without JSPI): 7 separate engine/aggro-worker.js workers terminated, the main search started, 7 warm
//         replacements started (the time until they are ready); kills counted
//   memory the shared memory with 4 / 7 ponder instances at aggroHashMb 32 / 64 / 128 / 256, after a search on each
//         instance, against 2.0.6's separate memories (main 32 MB + N x aggroPonderHashMb 32), measured the same way
// --threads: Lazy SMP threads of the main search (1 = deterministic node counts; the container has 4 cores).
'use strict';
const { mtEngine, nodeWorker, slotHandle, ROOT } = require('./_aggro-mt');
const { aggro } = require('./_aggro-wasm');
const path = require('path');
const fs = require('fs');
const CV = require('./_load').load();

const args = process.argv.slice(2);
const opt = (name, def) => (args.includes(name) ? args[args.indexOf(name) + 1] : def);
const only = opt('--only', null);
const NPOS = Number(opt('--positions', 20));
const THREADS = Number(opt('--threads', 1));
const PS = opt('--p', '300,1000,2000').split(',').map(Number);
const TS = opt('--t', '300,1000').split(',').map(Number);
const SCANS = opt('--scans', 'shared');
const median = (a) => { const s = a.filter((x) => x !== null && !Number.isNaN(x)).sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const mean = (a) => { const v = a.filter((x) => x !== null && Number.isFinite(x)); return v.length ? +(v.reduce((x, y) => x + y, 0) / v.length).toFixed(2) : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};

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
  'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
];

// the position set and the moves, from fixed-depth searches of the 2.0.6 SIMD build (deterministic)
function positions() {
  const e = aggro('engine/aggrochess-simd.wasm', { clock: 'real' });
  const best = (fen, moves, d) => { e.ex.clear_hash(); e.pos(''); e.pos(fen + '|' + moves.join(' ')); return e.thinkDepth(d, 60000).split(' ')[0]; };
  const set = [];
  for (const f of FENS) set.push({ fen: f, moves: [] });
  for (const f of FENS) { const a = best(f, [], 8), b = best(f, [a], 8); set.push({ fen: f, moves: [a, b] }); }
  const list = [];
  for (const p of set.slice(0, NPOS)) {
    e.pos(''); e.pos(p.fen + '|' + p.moves.join(' '));
    const legal = e.legal().split(' ').filter(Boolean).map((x) => x.split(':')[0]);
    const m1 = best(p.fen, p.moves, 9);
    // a fixed-depth ranking of the opponent's moves (our score after each; lowest first = best for the opponent)
    const ranked = legal.map((u) => { e.ex.clear_hash(); e.pos(''); e.pos(p.fen + '|' + [...p.moves, u].join(' ')); const r = e.thinkDepth(4, 60000).split(' '); const sc = /^mate-/.test(r[2]) ? -99999 : /^mate/.test(r[2]) ? 99999 : +r[2]; return { u, sc: r[0] === 'none' ? 99999 : sc }; })
      .sort((a, b) => a.sc - b.sc).map((x) => x.u);
    const m3 = ranked.filter((u) => u !== m1)[1] || ranked.find((u) => u !== m1);
    list.push({ ...p, legal, m1, m3 });
  }
  return list;
}

const infoLines = (log) => String(log || '').split('\n').filter((l) => l.startsWith('info depth')).map((l) => ({
  depth: +/info depth (\d+)/.exec(l)[1], time: +((/ time (\d+)/.exec(l) || [0, NaN])[1]), nodes: +((/ nodes (\d+)/.exec(l) || [0, NaN])[1]) })).filter((x) => Number.isFinite(x.time));

// One trial. kind: late | miss | hit; mode: shared | separate
async function trial(eng, pos, kind, mode, P, T) {
  const main = eng.main, pd = eng.ponders[0];
  const priv = mode === 'separate' ? 32 : 0;
  await main.request({ type: 'clear' });
  await pd.request({ type: 'privateTt', mb: priv });
  await pd.request({ type: 'clear' });
  if (SCANS !== 'none') {
    for (const u of pos.legal) {
      await pd.request({ type: 'analyze', fen: pos.fen, moves: [...pos.moves, u], ms: 12, floor: 3, privateTt: SCANS === 'private' && !priv ? 4 : undefined });
    }
  }
  const reply = [...pos.moves, pos.m1];
  let pr;
  if (kind === 'hit') pr = await pd.request({ type: 'think', fen: pos.fen, moves: reply, ms: P });
  else {
    const id = pd.nextId();
    const p = pd.request({ type: 'think', fen: pos.fen, moves: reply, ms: P * 5 });
    await sleep(P);
    eng.stop(pd.slot, id);
    pr = await p;
  }
  await main.request({ type: 'stats', infoLog: true });
  const target = kind === 'miss' ? [...pos.moves, pos.m3] : reply;
  const r = await main.request({ type: 'think', fen: pos.fen, moves: target, ms: T, keepLog: true });
  const st = await main.request({ type: 'stats', infoLog: true });
  const lines = infoLines(st.infoLog);
  const reach = lines.find((l) => l.depth >= pr.depth);
  return { ponderDepth: pr.depth, first: lines.length ? lines[0].depth : r.depth, depth: r.depth, toPonderDepthMs: reach ? reach.time : null, toPonderDepthNodes: reach ? reach.nodes : null, same: r.uci === pr.uci };
}

async function scenario(kind) {
  const list = positions();
  const eng = await mtEngine({ threads: THREADS, ponders: 1, hashMb: 64 });
  await eng.main.request({ type: 'think', fen: FENS[0], moves: [], ms: 50 });
  const rows = [];
  for (const P of PS) for (const T of TS) {
    const res = { shared: [], separate: [] };
    for (const pos of list) for (const mode of ['shared', 'separate']) res[mode].push(await trial(eng, pos, kind, mode, P, T));
    for (const mode of ['shared', 'separate']) {
      const r = res[mode];
      rows.push({ kind, P, T, mode: mode === 'separate' ? 'separate (2.0.6)' : 'shared', ponderDepth: mean(r.map((x) => x.ponderDepth)), firstInfoDepth: mean(r.map((x) => x.first)),
        depth: mean(r.map((x) => x.depth)), msToPonderDepth: median(r.map((x) => (x.toPonderDepthMs === null ? Infinity : x.toPonderDepthMs))),
        nodesToPonderDepth: median(r.map((x) => (x.toPonderDepthNodes === null ? Infinity : x.toPonderDepthNodes))), sameMoveAsPonder: r.filter((x) => x.same).length + '/' + r.length });
    }
    console.table(rows.slice(-2));
  }
  out[kind] = rows;
  await eng.close();
}

async function isolation() {
  const eng = await mtEngine({ threads: 1, ponders: 1 });
  const D = 11, fens = FENS.slice(0, 6);
  const run = async () => {
    const nodes = [];
    for (const f of fens) {
      await eng.main.request({ type: 'clear' });            // clears the private table (it is on)
      await eng.main.request({ type: 'think', fen: f, moves: [], depth: D, ms: 60000 });
      const st = await eng.main.request({ type: 'stats' });
      nodes.push(+(/ nodes (\d+)/.exec(st.lastInfo) || [0, 0])[1]);
    }
    return nodes;
  };
  await eng.main.request({ type: 'privateTt', mb: 32 });
  const solo = await run();
  // the ponder instance busy on its own private table: analyze loops on other positions (with personality off, the
  // swindle / beautiful-mates switches of analyze() are per instance)
  await eng.ponders[0].request({ type: 'privateTt', mb: 16 });
  let busy = true, loops = 0;
  const loop = (async () => { while (busy) { for (const f of FENS.slice(6)) { if (!busy) break; await eng.ponders[0].request({ type: 'analyze', fen: f, moves: [], ms: 40 }); loops++; } } })();
  const together = await run();
  busy = false; await loop;
  out.isolation = { depth: D, solo, together, ponderAnalyzeCalls: loops, identical: JSON.stringify(solo) === JSON.stringify(together) };
  console.log(out.isolation);
  await eng.close();
}

async function stopBench() {
  const fens = FENS.slice(0, 7);
  const rows = [];
  // shared: 7 ponder instances (+ the main search, 1 thread); ponder searches of 3000 ms (an ordinary slice) and 5000 ms
  // (deep mode, like a 4000 ms deepening slice: its stop also finishes the look tables it still allocates)
  for (const pms of [3000, 5000]) for (let rep = 0; rep < 5; rep++) {
    const eng = await mtEngine({ threads: 1, ponders: 7 });
    await eng.main.request({ type: 'think', fen: FENS[0], moves: [], ms: 50 });
    const ids = eng.ponders.map((p) => p.nextId());
    const runs = eng.ponders.map((p, i) => p.request({ type: 'think', fen: fens[i], moves: [], ms: pms }));
    await sleep(500);
    const t0 = performance.now();
    eng.ponders.forEach((p, i) => eng.stop(p.slot, ids[i]));
    const mainP = eng.main.request({ type: 'think', fen: FENS[8], moves: [], ms: 300 }).then(() => performance.now() - t0);
    const allStopped = Promise.all(runs).then(() => performance.now() - t0);
    rows.push({ mode: 'shared, ponder slices ' + pms + ' ms', mainAnsweredMs: Math.round(await mainP), poolStoppedMs: +(await allStopped).toFixed(1), kills: 0, replacementsReadyMs: 0 });
    await eng.close();
  }
  // 2.0.6 in Firefox without JSPI: separate workers, busy ones are terminated and replaced by warm spares
  const script = path.join(ROOT, 'engine', 'aggro-worker.js');
  const module = new WebAssembly.Module(fs.readFileSync(path.join(ROOT, 'engine', 'aggrochess-simd.wasm')));
  const start = async () => { const h = slotHandle(nodeWorker(script), 0, 'ponder'); h.worker.postMessage({ type: 'init', module, file: 'aggrochess-simd.wasm', ttMb: 32, jspi: false }); await h.ready; return h; };
  for (let rep = 0; rep < 5; rep++) {
    const main = await start();
    const pool = await Promise.all(fens.map(() => start()));
    await main.request({ type: 'think', fen: FENS[0], moves: [], ms: 50 });
    pool.forEach((p, i) => p.request({ type: 'think', fen: fens[i], moves: [], ms: 5000 }).catch(() => {}));
    await sleep(500);
    const t0 = performance.now();
    await Promise.all(pool.map((p) => p.worker.terminate()));
    const mainP = main.request({ type: 'think', fen: FENS[8], moves: [], ms: 300 }).then(() => performance.now() - t0);
    const repl = Promise.all(fens.map(() => start())).then((hs) => ({ hs, ms: performance.now() - t0 }));
    const m = await mainP, r = await repl;
    rows.push({ mode: 'separate (2.0.6, no JSPI)', mainAnsweredMs: Math.round(m), poolStoppedMs: null, kills: 7, replacementsReadyMs: Math.round(r.ms) });
    for (const h of [main, ...r.hs]) await h.worker.terminate();
  }
  const sum = (mode) => { const r = rows.filter((x) => x.mode === mode); return { mode, runs: r.length, mainAnsweredMs: median(r.map((x) => x.mainAnsweredMs)), poolStoppedMs: median(r.map((x) => x.poolStoppedMs)), killsPerLate: r[0].kills, replacementsReadyMs: median(r.map((x) => x.replacementsReadyMs)) }; };
  out.stop = [sum('shared, ponder slices 3000 ms'), sum('shared, ponder slices 5000 ms'), sum('separate (2.0.6, no JSPI)')];
  console.table(out.stop);
}

async function memoryBench() {
  const rows = [];
  // 2.0.6: one separate instance's memory after a 1 s search, with its table of 32 MB
  const sep = (mb) => { const e = aggro('engine/aggrochess-simd.wasm', { clock: 'real' }); e.ex.set_tt_mb(mb); e.pos(FENS[4] + '|'); e.think(1000); return e.ex.memory.buffer.byteLength / 1048576; };
  const m32 = sep(32);
  for (const n of [4, 7]) {
    for (const hashMb of [32, 64, 128, 256]) {
      const eng = await mtEngine({ threads: 1, ponders: n, hashMb, maxMb: 2048 });
      await Promise.all([eng.main, ...eng.ponders].map((h, i) => h.request({ type: 'think', fen: FENS[i % FENS.length], moves: [], ms: 1000 })));
      const st = await eng.main.request({ type: 'stats' });
      rows.push({ ponders: n, aggroHashMb: hashMb, sharedMemoryMb: +(st.memoryBytes / 1048576).toFixed(1), tables: '1 x ' + hashMb, separate206Mb: +(m32 * (1 + n)).toFixed(1), separate206Tables: '32 + ' + n + ' x 32' });
      await eng.close();
    }
  }
  out.memory = rows;
  console.table(rows);
}

(async () => {
  console.log('Node ' + process.version + ', ' + require('os').cpus().length + ' cores; main threads ' + THREADS + ', scans ' + SCANS);
  if (!only || only === 'isolation') await isolation();
  if (!only || only === 'stop') await stopBench();
  if (!only || only === 'memory') await memoryBench();
  if (!only || only === 'late') await scenario('late');
  if (!only || only === 'miss') await scenario('miss');
  if (!only || only === 'hit') await scenario('hit');
  if (args.includes('--json')) console.log(JSON.stringify(out));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
