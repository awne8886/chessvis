// Benchmark (2.0.8, not a test): time safety of the AggroChess presets in simulated games, real clock, Node.
//
//   node tests/bench-presets.js [--wasm engine/aggrochess-simd.wasm] [--only bullet,classic,default,classic10,classicNoClock]
//                               [--games 2] [--moves 60] [--json out.json]
//
// Each run plays our engine (the preset's five engine options set with set_option) against an opponent instance of the
// same build. Our clock starts at 60 s (1+0; classic10: 600 s) and only our time is counted; the opponent's reply
// (think 30 ms) is not. Per move the budget is computed exactly as the extension does it:
//   content.js fullPlan:  clock = CV.clock.clockBudget({ remainingMs, incrementMs: 0, thinkMs })
//                         pause = CV.human.delayFor(defaults) capped by CV.clock.delayCap(pause, remaining)
//                         softMs = pause - CV.SF_DELAY_MARGIN_MS (delay-matched, CV.AGGRO_DELAY_MATCH)
//   background.js:        b = CV.aggroBudget({ thinkMs, softMs, clock }) -> think_clock(b.soft, b.hard)
// The move costs max(pause, engine time) of our clock. Quick replies (which are shorter) are left out. A position that
// ends (mate, stalemate, draw) is followed by the next start position with the clock running on, until `--moves` of our
// moves. Reported per run: overrun of the search over its hard limit (max / p95; gate: never above hard + 50 ms), the
// time left after the last move (gate: never below 0), the share of moves in deep mode (get_option('deep')), and the
// peak wasm memory. classicNoClock: no readable clock, think(4000) as background.js sends it (CV.aggroBudget without a
// clock: max(thinkMs, softMs)).
'use strict';
const fs = require('fs');
const { aggro, BENCH_FENS } = require('./_aggro-wasm');
const CV = require('./_load').load('clock.js', 'humanize.js');

const args = process.argv.slice(2);
const opt = (name, def) => (args.includes(name) ? args[args.indexOf(name) + 1] : def);
const WASM = opt('--wasm', 'engine/aggrochess-simd.wasm');
const GAMES = +opt('--games', 2), MOVES = +opt('--moves', 60);
const ONLY = opt('--only', 'default,bullet,classic,classic10,classicNoClock').split(',');

// start positions: the bench FENs that are not book moves, then the famous / puzzle positions of AggroChess 4.6.1
const EPD = [];
for (const f of ['famous.epd', 'puzzles.epd', 'puzzles_extra.epd']) {
  const p = require('path').join(__dirname, 'fixtures', 'aggrochess-4.6.1', f);
  if (fs.existsSync(p)) for (const l of fs.readFileSync(p, 'utf8').split('\n')) if (l.trim()) EPD.push(l.split(/ (?:bm|am|c\d|id) /)[0].trim().split(' ').slice(0, 4).join(' ') + ' 0 1');
}
const STARTS = [...BENCH_FENS.filter((_, i) => i !== 1), ...EPD];

// a fixed random sequence for the pauses (Math.random drives CV.human.delayFor)
let seed = 7;
Math.random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 2 ** 31; };

const PRESET_CFG = {
  default: { ...CV.DEFAULTS },
  bullet: CV.applyAggroPreset(CV.DEFAULTS, 'bullet'),
  classic: CV.applyAggroPreset(CV.DEFAULTS, 'classic'),
  classic10: CV.applyAggroPreset(CV.DEFAULTS, 'classic'),
  classicNoClock: CV.applyAggroPreset(CV.DEFAULTS, 'classic'),
};
const CLOCK_MS = { default: 60000, bullet: 60000, classic: 60000, classic10: 600000, classicNoClock: null };

function optionsOf(e) {
  const enc = new TextEncoder();
  const buf = () => (e.memory || e.ex.memory).buffer;
  const write = (s) => { const b = enc.encode(s); new Uint8Array(buf(), e.ex.io_ptr(), b.length).set(b); return b.length; };
  return { set: (n, v) => e.ex.set_option(write(n + ' ' + v)), get: (n) => e.ex.get_option(write(n)) };
}
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))] : null; };

function play(kind, game, limit) {
  const cfg = PRESET_CFG[kind];
  const eng = CV.aggroEngineOptions(cfg);
  const me = aggro(WASM, { clock: 'real' }), opp = aggro(WASM, { clock: 'real' });
  const o = optionsOf(me);
  if (eng.values) for (const [k, v] of Object.entries(eng.values)) if (k !== 'dev') o.set(k, v);
  let rem = CLOCK_MS[kind];
  const rows = [];
  let startIdx = game * 7, fen = null, moves = [];
  const newStart = () => { fen = STARTS[startIdx++ % STARTS.length]; moves = []; me.ex.clear_hash(); opp.ex.clear_hash(); };
  newStart();
  let flagged = false;
  while (rows.length < limit) {
    const text = fen + '|' + moves.join(' ');
    me.pos(text);
    if (me.ex.game_status() !== 0) { newStart(); continue; }
    // our side to move must be the side to move: when the start position has the other side to move, the opponent first
    const legalCount = me.legal().split(' ').filter(Boolean).length;
    let pause = CV.human.delayFor(cfg, { legalCount, category: null });
    let b, out, t0, elapsed;
    if (rem !== null) {
      const clock = CV.clock.clockBudget({ remainingMs: rem, incrementMs: 0, thinkMs: cfg.thinkMs });
      pause = CV.clock.delayCap(pause, rem);
      const softMs = Math.max(0, Math.round(pause - CV.SF_DELAY_MARGIN_MS));
      b = CV.aggroBudget({ thinkMs: cfg.thinkMs, softMs, clock: { soft: clock.soft, hard: clock.hard } });
      t0 = performance.now(); out = me.thinkClock(b.soft, b.hard); elapsed = performance.now() - t0;
    } else {
      const softMs = Math.max(0, Math.round(pause - CV.SF_DELAY_MARGIN_MS));
      b = CV.aggroBudget({ thinkMs: cfg.thinkMs, softMs, clock: null });
      b = { soft: b.ms, hard: b.ms };
      t0 = performance.now(); out = me.think(b.hard); elapsed = performance.now() - t0;
    }
    const p = out.split(' ');
    const book = p[2] === 'book';
    const deep = book ? 0 : o.get('deep');
    const spent = Math.max(pause, elapsed);
    if (rem !== null) { rem -= spent; if (rem < 0) flagged = true; }
    rows.push({ hard: b.hard, soft: b.soft, elapsed: Math.round(elapsed), over: Math.round(elapsed - b.hard), deep, book, sac: p[4] === '1', depth: +p[3] || 0,
      mem: (me.memory || me.ex.memory).buffer.byteLength, rem: rem === null ? null : Math.round(rem) });
    if (p[0] === 'none') { newStart(); continue; }
    moves.push(p[0]);
    // the opponent's reply (not counted)
    opp.pos(fen + '|' + moves.join(' '));
    if (opp.ex.game_status() !== 0) { newStart(); continue; }
    const r = opp.think(30).split(' ')[0];
    if (!r || r === 'none') { newStart(); continue; }
    moves.push(r);
  }
  return { rows, flagged, remLeft: rem === null ? null : Math.round(rem) };
}

const results = {};
for (const kind of ONLY) {
  const all = [];
  const left = [];
  let flagged = 0;
  const games = kind === 'classic10' || kind === 'classicNoClock' ? 1 : GAMES;
  const moves = kind === 'classicNoClock' ? Math.min(MOVES, 20) : MOVES;
  for (let g = 0; g < games; g++) {
    const t0 = Date.now();
    const r = play(kind, g, moves);
    all.push(...r.rows.slice(0, moves)); left.push(r.remLeft); if (r.flagged) flagged++;
    process.stderr.write(kind + ' game ' + (g + 1) + ': ' + Math.round((Date.now() - t0) / 1000) + ' s wall, left ' + r.remLeft + ' ms\n');
  }
  const searched = all.filter((x) => !x.book);
  const overs = searched.map((x) => x.over);
  const res = {
    wasm: WASM, moves: all.length, searched: searched.length,
    overrunMax: Math.max(...overs), overrunP95: pct(overs, 0.95), overGate: overs.filter((x) => x > 50).length,
    timeLeftMs: left, flagged,
    deepShare: +(searched.filter((x) => x.deep).length / Math.max(1, searched.length)).toFixed(3),
    sacShare: +(searched.filter((x) => x.sac).length / Math.max(1, searched.length)).toFixed(3),
    depthMean: +(searched.reduce((a, x) => a + x.depth, 0) / Math.max(1, searched.length)).toFixed(2),
    hardMedian: pct(searched.map((x) => x.hard), 0.5), elapsedMedian: pct(searched.map((x) => x.elapsed), 0.5),
    peakMemMiB: +(Math.max(...all.map((x) => x.mem)) / 1048576).toFixed(1),
    lastDeepAtRemMs: (() => { const d = all.filter((x) => x.deep && x.rem !== null); return d.length ? Math.min(...d.map((x) => x.rem + x.elapsed)) : null; })(),
  };
  results[kind] = res;
  console.log(kind.padEnd(15), JSON.stringify(res));
}
if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(results, null, 2));
