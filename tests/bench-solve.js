// Benchmark (2.0.8, not a test): does the Bullet Tal preset find more? AggroChess 4.6.1's own test positions
// (tests/fixtures/aggrochess-4.6.1: famous.epd, puzzles.epd, puzzles_extra.epd; the expected move is the `c3` field),
// searched once each from an empty table, real clock.
//
//   node tests/bench-solve.js [--only st,mt] [--threads 4] [--rounds 1] [--json out.json]
//
// st: engine/aggrochess-simd.wasm in this thread; mt: engine/aggrochess-mt-simd.wasm through engine/aggro-mt-worker.js
// (worker_threads, one shared memory) with --threads Lazy SMP threads, the options sent as the worker's `options`
// message (2.0.8). Budgets: think_clock(1000, 3000) (a typical bullet budget: hard = min(remaining / 8, 3 x 1000)) at
// the defaults and with the bullet preset; think(4000) at the defaults (= the classic preset without a readable clock).
// Reported: solved (best move = the expected one), the share of moves flagged `sacrifice`, mean depth, and how many
// searches ran in deep mode. Penrose's fortress (P5) has no expected move and only counts for depth / deep.
'use strict';
const fs = require('fs');
const path = require('path');
const { aggro } = require('./_aggro-wasm');
const CV = require('./_load').load();

const args = process.argv.slice(2);
const opt = (name, def) => (args.includes(name) ? args[args.indexOf(name) + 1] : def);
const ONLY = opt('--only', 'st,mt').split(',');
const THREADS = +opt('--threads', 4);
const ROUNDS = +opt('--rounds', 1);

const POS = [];
for (const f of ['famous.epd', 'puzzles.epd', 'puzzles_extra.epd']) {
  for (const l of fs.readFileSync(path.join(__dirname, 'fixtures', 'aggrochess-4.6.1', f), 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const fen = l.split(' ').slice(0, 4).join(' ') + ' 0 1';
    const id = (/ id "([^"]+)"/.exec(l) || [])[1];
    const want = (/ c3 "([^"]+)"/.exec(l) || [])[1] || null;
    POS.push({ id, fen, want });
  }
}
const BULLET = CV.aggroEngineOptions(CV.applyAggroPreset(CV.DEFAULTS, 'bullet')).values;
const RUNS = [
  { name: 'defaults, think_clock(1000, 3000)', options: null, soft: 1000, hard: 3000 },
  { name: 'bullet,   think_clock(1000, 3000)', options: BULLET, soft: 1000, hard: 3000 },
  { name: 'classic,  think(4000)', options: null, ms: 4000 },
];

function summary(rows) {
  const scored = rows.filter((r) => r.want);
  return {
    solved: scored.filter((r) => r.uci === r.want).length + '/' + scored.length,
    solvedIds: scored.filter((r) => r.uci === r.want).map((r) => r.id).join(' '),
    sacShare: +(rows.filter((r) => r.sac).length / rows.length).toFixed(2),
    depthMean: +(rows.reduce((a, r) => a + r.depth, 0) / rows.length).toFixed(2),
    deep: rows.filter((r) => r.deep).length + '/' + rows.length,
    msMedian: [...rows.map((r) => r.ms)].sort((a, b) => a - b)[rows.length >> 1],
  };
}

function runSt(run) {
  const e = aggro('engine/aggrochess-simd.wasm', { clock: 'real' });
  const enc = new TextEncoder();
  const write = (s) => { const b = enc.encode(s); new Uint8Array(e.ex.memory.buffer, e.ex.io_ptr(), b.length).set(b); return b.length; };
  if (run.options) for (const [k, v] of Object.entries(run.options)) e.ex.set_option(write(k + ' ' + v));
  const rows = [];
  for (const p of POS) {
    e.ex.clear_hash(); e.pos(''); e.pos(p.fen + '|');
    const t0 = performance.now();
    const out = (run.ms ? e.think(run.ms) : e.thinkClock(run.soft, run.hard)).split(' ');
    rows.push({ id: p.id, want: p.want, uci: out[0], sac: out[4] === '1', depth: +out[3] || 0, deep: e.ex.get_option(write('deep')), ms: Math.round(performance.now() - t0) });
  }
  return rows;
}

async function runMt(run) {
  const { mtEngine } = require('./_aggro-mt');
  const eng = await mtEngine({ threads: THREADS, maxMb: 2048 });
  const o = await eng.main.request({ type: 'options', values: run.options });
  if (!o.optionsSupported) throw new Error('options not supported');
  const rows = [];
  for (const p of POS) {
    await eng.main.request({ type: 'clear' });
    const t0 = performance.now();
    const r = await eng.main.request(run.ms ? { type: 'think', fen: p.fen, moves: [], ms: run.ms } : { type: 'think', fen: p.fen, moves: [], soft: run.soft, hard: run.hard, ms: run.hard });
    rows.push({ id: p.id, want: p.want, uci: r.uci, sac: !!r.sacrifice, depth: r.depth || 0, deep: r.deep, ms: Math.round(performance.now() - t0) });
  }
  await eng.close();
  return rows;
}

(async () => {
  const out = {};
  for (let round = 0; round < ROUNDS; round++) {
    for (const kind of ONLY) {
      for (const run of RUNS) {
        const rows = kind === 'mt' ? await runMt(run) : runSt(run);
        const key = (kind === 'mt' ? 'mt ' + THREADS + 't' : 'st 1t') + ' | ' + run.name;
        (out[key] = out[key] || []).push({ ...summary(rows), rows });
        console.log(key.padEnd(48), JSON.stringify(summary(rows)));
      }
    }
  }
  if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(out, null, 2));
})().catch((e) => { console.error(e); process.exit(1); });
