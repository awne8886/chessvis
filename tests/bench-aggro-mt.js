// Benchmark (not a test, 2.0.7): the threaded AggroChess build (engine/aggrochess-mt-simd.wasm) in Node, with
// engine/aggro-mt-worker.js in worker_threads on one shared memory (tests/_aggro-mt.js), against the 2.0.6 SIMD build.
//
//   node tests/bench-aggro-mt.js [--only stack|threads|depth|memory|stop] [--threads 1,2,4,7] [--json]
//
//   threads  nodes per second and time to depth 14 / 16 / 18 at 1 / 2 / 4 / 7 threads (think 3900 ms per position, below
//            the 4 s deep-mode threshold; times from the search's own info lines), and the 2.0.6 SIMD build's time to
//            the same depths (think_depth(D, 3900), one search per depth). The 10 middlegame positions of
//            tests/bench-delay-mode.js, an empty table before each search, medians.
//   depth    depth reached by think 300 / 1000 / 2500 / 5000 ms at 1 and 4 threads (5000 = deep mode: Tal's forcing
//            lines run on the main instance alone before the helpers start)
//   memory   the shared memory's size after a 2.5 s search with 4 threads at hash 32 / 64 / 128 / 256 MB
//   stack    the stack high-water marks (A.4) of the main instance, three helpers and a ponder instance after long
//            searches: think 2500 on the 10 positions and think 5000 (deep mode) on sharp positions and mate studies,
//            with the ponder instance searching think 4000 on the same positions at the same time
//   stop     the latency from the page's Atomics.store of the stop word to the answer (B.4): a ponder instance, and the
//            main search with 3 helpers; 20 stops each at a random point of a 5 s search
// The container has 4 cores: 7 threads (and 4 threads + a ponder instance) are oversubscribed there; the phone has 8.
'use strict';
const { mtEngine } = require('./_aggro-mt');
const { aggro } = require('./_aggro-wasm');

const args = process.argv.slice(2);
const opt = (name, def) => (args.includes(name) ? args[args.indexOf(name) + 1] : def);
const only = opt('--only', null);
const THREADS = opt('--threads', '1,2,4,7').split(',').map(Number);
const median = (a) => { const s = a.filter((x) => x !== null && !Number.isNaN(x)).sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
// time to a depth: not reached within the search = Infinity (so a median over the positions stays honest)
const tmed = (a) => { const m = median(a.map((x) => (x === null ? Infinity : x))); return m === Infinity ? '>3900' : Math.round(m); };
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const mean = (a) => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};

const FENS = [
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
  'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7',
  'rnbqkb1r/pp3ppp/4pn2/2pp4/3P4/2P1PN2/PP3PPP/RNBQKB1R w KQkq - 0 5',
  'r2q1rk1/pp1nbppp/2p1pn2/3p4/2PP4/2N1PN2/PPQ1BPPP/R1B2RK1 w - - 0 9',
  'r1b2rk1/2q1bppp/p2p1n2/np2p3/3PP3/2P2N1P/PPB2PP1/RNBQR1K1 w - - 0 12',
  '2rq1rk1/pp1bppbp/3p1np1/4n3/3NP3/1BN1BP2/PPPQ2PP/2KR3R w - - 0 13',
  'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
  'r1bqr1k1/pp1n1ppp/2pb1n2/3p4/3P4/2NBPN2/PPQ2PPP/R1B2RK1 w - - 0 10',
  '3r1rk1/p1q2ppp/1pn1pn2/2p5/2P5/1PNBPN2/P4PPP/2RQ1RK1 w - - 0 15',
];
// FENS[1] is an opening-book position (answered without a search): left out where depths and times are measured
const SEARCH_FENS = FENS.filter((_, i) => i !== 1);
// sharp positions and studies (deep mode: Tal's look, forcing lines, rescue look, the mate prover)
const SHARP = [
  '8/3P3k/n2K3p/2p3n1/1b4N1/2p1p1P1/8/3B4 w - - 0 1',                         // Plaskett's puzzle
  '2rr3k/pp3pp1/1nnqbN1p/3pN3/2pP4/2P3Q1/PPB4P/R4RK1 w - - 0 1',               // WAC.001 (mate)
  'r1bq2rk/pp3pbp/2p1p1pQ/7P/3P4/2PB1N2/PP3PP1/R3K2R w KQ - 0 1',              // WAC.004 (mate)
  '5rk1/1ppb3p/p1pb4/6q1/3P1p1r/2P1R2P/PP1BQ1P1/5RKN w - - 0 1',              // WAC.002-like sacrificial attack
  '8/8/3k4/3p4/2pP1K2/2P5/8/8 w - - 0 1',                                       // pawn ending (deep lines)
  '6k1/5pp1/7p/8/3R4/6P1/r4P1P/6K1 w - - 0 40',                                  // rook ending
];
const fenMsg = (f) => ({ fen: f, moves: [] });
const infoLines = (log) => String(log || '').split('\n').filter((l) => l.startsWith('info depth')).map((l) => ({
  depth: +/info depth (\d+)/.exec(l)[1], time: +((/ time (\d+)/.exec(l) || [0, NaN])[1]), nodes: +((/ nodes (\d+)/.exec(l) || [0, NaN])[1]) })).filter((x) => Number.isFinite(x.time));

async function threadsBench() {
  const rows = [];
  // 2.0.6 SIMD: time to depth D = one think_depth(D, 3900) from an empty table
  {
    const e = aggro('engine/aggrochess-simd.wasm', { clock: 'real' });
    e.pos(FENS[0] + '|'); e.think(30);
    const t = { 14: [], 16: [], 18: [] }, nps = [];
    for (const f of SEARCH_FENS) {
      for (const d of [14, 16, 18]) {
        e.ex.clear_hash(); e.pos(''); e.pos(f + '|');
        const t0 = performance.now();
        const r = e.thinkDepth(d, 3900).split(' ');
        const ms = performance.now() - t0;
        t[d].push(+r[3] >= d ? ms : null);
        if (d === 18) { const m = / nodes (\d+) nps (\d+)/.exec(e.lastInfo()); if (m) nps.push(+m[2]); }
      }
    }
    rows.push({ build: '2.0.6 simd', threads: 1, nps: median(nps), t14: tmed(t[14]), t16: tmed(t[16]), t18: tmed(t[18]), reached18: t[18].filter((x) => x !== null).length + '/' + SEARCH_FENS.length });
  }
  for (const n of THREADS) {
    const eng = await mtEngine({ threads: n });
    await eng.main.request({ type: 'think', ...fenMsg(FENS[0]), ms: 50 });
    await eng.main.request({ type: 'stats', infoLog: true });
    const t = { 14: [], 16: [], 18: [] }, nps = [], used = [];
    for (const f of SEARCH_FENS) {
      await eng.main.request({ type: 'clear' });
      await eng.main.request({ type: 'think', ...fenMsg(f), ms: 3900, keepLog: true });
      const st = await eng.main.request({ type: 'stats', infoLog: true });
      const lines = infoLines(st.infoLog);
      for (const d of [14, 16, 18]) { const l = lines.find((x) => x.depth >= d); t[d].push(l ? l.time : null); }
      const last = lines[lines.length - 1];
      if (last) nps.push(Math.round(last.nodes * 1000 / Math.max(1, last.time)));
      used.push(st.helpersUsed);
    }
    rows.push({ build: 'mt simd', threads: n, helpersParked: eng.parked(), helpersUsedPerSearch: median(used), nps: median(nps), t14: tmed(t[14]), t16: tmed(t[16]), t18: tmed(t[18]),
      reached18: t[18].filter((x) => x !== null).length + '/' + SEARCH_FENS.length });
    await eng.close();
  }
  out.threads = rows;
  console.table(rows);
}

async function depthBench() {
  const rows = [];
  for (const n of [1, 4]) {
    const eng = await mtEngine({ threads: n });
    await eng.main.request({ type: 'think', ...fenMsg(FENS[0]), ms: 50 });
    for (const ms of [300, 1000, 2500, 5000]) {
      const d = [];
      for (const f of SEARCH_FENS) {
        await eng.main.request({ type: 'clear' });
        const r = await eng.main.request({ type: 'think', ...fenMsg(f), ms });
        d.push(r.depth);
      }
      rows.push({ threads: n, ms, depthMean: mean(d), depthMedian: median(d), depthMin: Math.min(...d) });
    }
    await eng.close();
  }
  out.depth = rows;
  console.table(rows);
}

async function memoryBench() {
  const rows = [];
  for (const hashMb of [32, 64, 128, 256]) {
    const eng = await mtEngine({ threads: 4, hashMb, maxMb: 2048 });
    const atStart = eng.memory.buffer.byteLength / 1048576;
    await eng.main.request({ type: 'think', ...fenMsg(FENS[5]), ms: 2500 });
    const st = await eng.main.request({ type: 'stats' });
    rows.push({ hashMb, threads: 4, memoryAtStartMb: atStart, memoryAfterMb: st.memoryBytes / 1048576 });
    await eng.close();
  }
  out.memory = rows;
  console.table(rows);
}

async function stackBench() {
  const eng = await mtEngine({ threads: 4, ponders: 1 });
  const p = eng.ponders[0];
  const t0 = Date.now();
  const runs = [];
  for (const f of FENS) runs.push([eng.main.request({ type: 'think', ...fenMsg(f), ms: 2500 }), p.request({ type: 'think', ...fenMsg(f), ms: 2500 })]);
  for (const r of runs) await Promise.all(r);
  for (const f of SHARP) await Promise.all([eng.main.request({ type: 'think', ...fenMsg(f), ms: 5000 }), p.request({ type: 'think', ...fenMsg(f), ms: 4000 })]);
  // analyze (the game review's search) and a long fixed-depth search too
  for (const f of SHARP.slice(0, 2)) await eng.main.request({ type: 'analyze', ...fenMsg(f), ms: 3000 });
  const st = await eng.main.request({ type: 'stats', slots: [0, 1, 2, 3, p.slot] });
  const kb = (b) => Math.round(b / 1024);
  const stackMb = require('./_load').load().AGGRO_SLOT_STACK_MB;
  const rows = Object.entries(st.stacks).map(([k, b]) => { const mb = +k === 0 ? 2 : stackMb; return { slot: +k, role: +k === 0 ? 'main' : +k === p.slot ? 'ponder' : 'helper', highWaterKb: kb(b), stackKb: mb * 1024, headroom: +(mb * 1048576 / Math.max(1, b)).toFixed(1) }; });
  out.stack = { rows, seconds: Math.round((Date.now() - t0) / 1000) };
  console.table(rows);
  await eng.close();
}

async function stopBench() {
  // non-book positions only (FENS[1] is an opening-book move: answered at once, nothing to stop)
  const fens = FENS.filter((_, i) => i !== 1);
  const eng = await mtEngine({ threads: 4, ponders: 1 });
  await eng.main.request({ type: 'think', ...fenMsg(FENS[0]), ms: 50 });
  const rows = [];
  // 3000 ms: an ordinary search (a ponder slice, a main search below 4 s); 5000 ms: deep mode (forcing lines, Tal's
  // look, rescue look), whose stop also waits for the look tables those phases still allocate after the stop
  for (const ms of [3000, 5000]) {
    for (const who of ['ponder', 'main']) {
      const h = who === 'ponder' ? eng.ponders[0] : eng.main;
      const lat = [];
      let stopped = 0;
      for (let i = 0; i < 20; i++) {
        const id = h.nextId();
        const pr = h.request({ type: 'think', ...fenMsg(fens[i % fens.length]), ms });
        await sleep(150 + Math.round(Math.random() * 450));
        const t0 = performance.now();
        eng.stop(h.slot, id);
        const r = await pr;
        lat.push(performance.now() - t0);
        if (r.stopped) stopped++;
      }
      rows.push({ search: ms + ' ms' + (ms >= 4000 ? ' (deep)' : ''), who: who === 'main' ? 'main + 3 helpers' : 'ponder instance', stops: lat.length, answeredStopped: stopped,
        medianMs: +median(lat).toFixed(2), p95Ms: +pct(lat, 0.95).toFixed(2), maxMs: +Math.max(...lat).toFixed(2) });
    }
  }
  out.stop = rows;
  console.table(rows);
  await eng.close();
}

(async () => {
  console.log('Node ' + process.version + ', ' + require('os').cpus().length + ' cores');
  if (!only || only === 'stop') await stopBench();
  if (!only || only === 'stack') await stackBench();
  if (!only || only === 'memory') await memoryBench();
  if (!only || only === 'depth') await depthBench();
  if (!only || only === 'threads') await threadsBench();
  if (args.includes('--json')) console.log(JSON.stringify(out));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
