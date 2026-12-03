// 2.0.9: the zero-restart slot-0 ponder of the threaded build (Layout v2), run as background.js runs it: the real
// engine/aggro-mt-worker.js in worker_threads on one shared memory (tests/_aggro-mt.js). A ponder ends on a hit (it
// then searches on for the hit budget), on a stop (fast), or by itself at its own ceiling (the `ms` of the request);
// and the incremental position path (push_move) lands on the same position as a full set_position.
'use strict';
const assert = require('node:assert');
const { runner } = require('./_load');
const { mtEngine } = require('./_aggro-mt');
const { test, run } = runner('aggro-mt-ponder');

const MOVES = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3', 'g8f6', 'd2d4', 'e5d4', 'c3d4', 'c5b4', 'b1c3'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (p, ms) => Promise.race([p.then((v) => ({ v })), sleep(ms).then(() => null)]);

let eng;
const P = () => eng.word(6, 0);                     // CTL_PONDER of slot 0

test('layout v2 with the ponder control words', async () => {
  eng = await mtEngine({ file: 'engine/aggrochess-mt-simd.wasm', threads: 3, hashMb: 16 });
  assert.strictEqual(eng.layout.version, 2);
  assert.ok(eng.layout.ctlRows >= 9, 'rows STOP..HARD_MS');
  assert.strictEqual(Atomics.load(eng.ctl, P()), 0);
});

test('a ponder with neither a hit nor a stop ends by itself at its ceiling, not promoted', async () => {
  const t0 = Date.now();
  const r = await within(eng.main.request({ type: 'ponder', moves: MOVES, ms: 400 }), 8000);
  assert.ok(r, 'the ponder did not end by itself within 8 s');
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, 'ended after ' + ms + ' ms (ceiling 400)');
  assert.strictEqual(r.v.promoted, false);
  assert.strictEqual(r.v.stopped, false);
  assert.ok(r.v.uci, 'a move');
  assert.strictEqual(Atomics.load(eng.ctl, P()), 0, 'the worker clears CTL_PONDER');
});

test('a hit promotes the running search: it searches on for the hit budget and reports promoted', async () => {
  const p = eng.main.request({ type: 'ponder', moves: MOVES, ms: 20000 });
  await sleep(300);
  assert.strictEqual(Atomics.load(eng.ctl, P()), 1, 'pondering');
  const th = Date.now();
  eng.ponderHit(250, 500);
  const r = await within(p, 5000);
  assert.ok(r, 'no answer within 5 s of the hit');
  const after = Date.now() - th;
  assert.ok(after < 1500, after + ' ms after the hit (hard 500)');
  assert.strictEqual(r.v.promoted, true);
  assert.strictEqual(r.v.stopped, false);
  assert.ok(r.v.uci && r.v.depth > 0);
});

test('a hit with 0/0 ends the ponder at once (the stored-result path)', async () => {
  const p = eng.main.request({ type: 'ponder', moves: MOVES, ms: 20000 });
  await sleep(200);
  const th = Date.now();
  eng.ponderHit(0, 0);
  const r = await within(p, 3000);
  assert.ok(r, 'no answer within 3 s');
  assert.ok(Date.now() - th < 500, (Date.now() - th) + ' ms');
  assert.ok(r.v.uci);
});

test('a stop (a miss) ends the ponder fast and reports stopped', async () => {
  const id = eng.main.nextId();
  const p = eng.main.request({ type: 'ponder', moves: MOVES, ms: 20000 });
  await sleep(300);
  const ts = Date.now();
  eng.stop(0, id);
  const r = await within(p, 3000);
  assert.ok(r, 'no answer within 3 s of the stop');
  assert.ok(Date.now() - ts < 300, 'stop latency ' + (Date.now() - ts) + ' ms');
  assert.strictEqual(r.v.stopped, true);
  assert.strictEqual(r.v.promoted, false);
  assert.strictEqual(Atomics.load(eng.ctl, P()), 0);
});

test('a normal think after a ponder still works (helpers back in their park)', async () => {
  const r = await eng.main.request({ type: 'think', moves: MOVES, ms: 200 });
  assert.ok(r.uci && r.depth > 0);
  for (let i = 0; i < 100 && eng.parked() < eng.helpers.length; i++) await sleep(5);
  assert.strictEqual(eng.parked(), eng.helpers.length);
});

test('push_move: one move more lands on the same position as set_position; fewer than 2 moves resets', async () => {
  const fens = [];
  for (let n = 0; n <= MOVES.length; n++) {
    const r = await eng.main.request({ type: 'position', moves: MOVES.slice(0, n) });
    assert.ok(r.ok, 'position ' + n);
    fens.push(r.fen);
  }
  // the same positions again, each by a full set_position (a different start breaks the incremental chain)
  for (let n = MOVES.length; n >= 0; n--) {
    await eng.main.request({ type: 'position', fen: '8/8/8/8/8/8/k7/K7 w - - 0 1', moves: [] });
    const r = await eng.main.request({ type: 'position', moves: MOVES.slice(0, n) });
    assert.strictEqual(r.fen, fens[n], 'after ' + n + ' moves');
  }
  // a new game (fewer than 2 moves) after a long one: the start position, not the old game plus a move
  await eng.main.request({ type: 'position', moves: MOVES });
  const r1 = await eng.main.request({ type: 'position', moves: ['e2e4'] });
  assert.strictEqual(r1.fen, fens[1]);
  // a think on the pushed position plays a legal move of that position
  await eng.main.request({ type: 'position', moves: MOVES.slice(0, 12) });
  const t = await eng.main.request({ type: 'think', moves: MOVES, ms: 100 });
  const legal = await eng.main.request({ type: 'position', moves: MOVES });
  assert.ok(legal.legal.some((m) => m.uci === t.uci), t.uci + ' legal');
});

test('close', async () => { await eng.close(); });

run().then(() => process.exit(0));
