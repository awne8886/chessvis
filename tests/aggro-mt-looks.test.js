// 2.0.11: the threaded build's side-by-side looks (AggroChess 4.7.0's rescue look / Tal's look on helpers), run as
// background.js runs them: the real engine/aggro-mt-worker.js in worker_threads on one shared memory (tests/_aggro-mt.js).
//   - one clock: slot 0 writes its performance.timeOrigin into its control line and helpers started later read it, so
//     the rescue look's helpers and the swindle's helpers keep the search's hard limit. Node's workers all count from
//     the process's origin (their shift is 0 here); the shift itself is measured in Chromium, whose workers each count
//     from their own start (tests/bench-aggro-chromium.js --only solve --late-helpers MS);
//   - no job is lost: with Threads 4 but only one helper parked, every move of the rescue look is still searched and
//     the search keeps its time;
//   - Threads 1 searches exactly like the single-thread builds (the depth-8 signature, here at one instance with
//     helpers parked next to it).
// LOST: a queenless lost endgame (a rook and a knight down for a bishop) with five pieces to give back, so the rescue
// look runs on every search (best move + 5 giveaways); study X3 is not used, because with helpers the main search
// often finds 1. Rxh1 and then no rescue look runs.
'use strict';
const assert = require('node:assert');
const { runner } = require('./_load');
const { mtEngine } = require('./_aggro-mt');
const { test, run } = runner('aggro-mt-looks');

const LOST = '6k1/5ppp/8/8/3n4/8/r4PPP/2B1N1K1 w - - 0 1';
const MT = 'engine/aggrochess-mt-simd.wasm';
const SLACK_MS = 400;          // worker messages, the last iteration's stop check, a loaded 4-core container

async function think(eng, ms) {
  await eng.main.request({ type: 'clear' });
  const t0 = Date.now();
  const r = await eng.main.request({ type: 'think', fen: LOST, moves: [], ms, keepLog: true });
  const took = Date.now() - t0;
  const st = await eng.main.request({ type: 'stats', infoLog: true });
  const log = String(st.infoLog || '');
  return { r, took, rescueLines: log.split('\n').filter((l) => l.startsWith('info string rescue look:')).length };
}

test('helpers started 3 s after the main worker read its clock origin; the rescue look runs side by side within the hard limit', async () => {
  const eng = await mtEngine({ file: MT, threads: 4, hashMb: 16, helperDelayMs: 3000 });
  try {
    const epoch = new Float64Array(eng.memory.buffer, eng.layout.ctl + 10 * 4, 1)[0];
    assert.strictEqual(epoch, performance.timeOrigin, 'slot 0 wrote its clock origin (CTL_EPOCH)');
    assert.strictEqual(eng.main.info.clockShiftMs, 0, 'slot 0 keeps performance.now()');
    for (const h of eng.helpers) assert.strictEqual(h.info.clockShiftMs, 0, 'helper slot ' + h.slot + ': origin read (one origin in Node)');
    const { r, took, rescueLines } = await think(eng, 4000);
    assert.ok(r.uci, 'a move');
    assert.strictEqual(rescueLines, 6, 'the main move and all five giveaways were looked at (' + rescueLines + ' looks)');
    assert.ok(took < 4000 + SLACK_MS, 'think(4000) took ' + took + ' ms');
  } finally { await eng.close(); }
});

for (const parked of [1, 0]) test('Threads 4 with ' + parked + ' helper(s) parked: no look is lost, the search keeps its time', async () => {
  const eng = await mtEngine({ file: MT, threads: 4, helpers: parked, hashMb: 16 });
  try {
    assert.strictEqual(eng.parked(), parked);
    const { r, took, rescueLines } = await think(eng, 4000);
    assert.ok(r.uci, 'a move');
    assert.strictEqual(rescueLines, 6, 'the main move and all five giveaways were looked at (' + rescueLines + ' looks)');
    assert.ok(took < 4000 + SLACK_MS, 'think(4000) took ' + took + ' ms');
    const st = await eng.main.request({ type: 'stats' });
    assert.strictEqual(st.helpersParked, parked, 'the helpers parked again');
  } finally { await eng.close(); }
});

test('Threads 1 next to parked helpers: the depth-8 signature of the single-thread builds, no work handed out', async () => {
  const { BENCH_FENS, nodesOf } = require('./_aggro-wasm');
  const eng = await mtEngine({ file: MT, threads: 1, helpers: 2, hashMb: 32 });
  try {
    // as tests/_aggro-wasm.js signature(): a 30 ms warm-up, then depth 8 from an empty table per position
    await eng.main.request({ type: 'think', fen: BENCH_FENS[0], moves: [], ms: 30 });
    let nodes = 0;
    const moves = [];
    for (const f of BENCH_FENS) {
      await eng.main.request({ type: 'clear' });
      const r = await eng.main.request({ type: 'think', fen: f, moves: [], depth: 8, ms: 3500 });
      const st = await eng.main.request({ type: 'stats' });
      nodes += nodesOf(st.lastInfo);
      moves.push(r.uci + (r.score === 'book' ? '(book)' : ''));
      assert.strictEqual(st.helpersUsed, 0, 'Threads 1 hands no work to the parked helpers');
    }
    assert.strictEqual(moves.join(' '), 'e2a6 f3g5(book) e1g1 c1g5 c3b5 e4e5 d6c7 f6g4 f4f5 d4d8');
    assert.strictEqual(nodes, 98702);
  } finally { await eng.close(); }
});

run();
