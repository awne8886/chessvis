// 2.0.9: engine/sf-worker.js thins out Stockfish's info lines before they cross to background.js: a new depth, a new
// first pv move or a mate score goes through at once; a same-depth update of a line is held (at most one per multipv,
// the newest) for 120 ms; bound and currmove / nodes-only lines are rate-limited; 'info string', bestmove and readyok
// always pass, and a held line is sent before the bestmove / readyok. A fake engine (loaded by importScripts like the
// real loaders) posts scripted lines; the clock is a fake one.
'use strict';
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { runner, ROOT } = require('./_load');
const { test, run } = runner('sf-info-filter');

const FAKE_ENGINE = `self.onmessage = function (e) { for (const l of JSON.parse(e.data)) postMessage(l); };`;

function worker() {
  const out = [];
  const clock = { now: 1000 };
  const ctx = {
    console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, URL, WebAssembly,
    performance: { now: () => clock.now },
    location: { href: 'file://' + path.join(ROOT, 'engine', 'sf-worker.js') + '#x,worker', hash: '#x,worker' },
    postMessage: (m) => out.push(m),
    importScripts: (f) => { assert.strictEqual(f, 'fake-engine.js'); vm.runInContext(FAKE_ENGINE, ctx, { filename: f }); },
  };
  ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', 'sf-worker.js'), 'utf8'), ctx, { filename: 'sf-worker.js' });
  ctx.onmessage({ data: { type: 'sfinit', module: null, loader: 'fake-engine.js' } });
  const emit = (lines) => ctx.onmessage({ data: JSON.stringify(lines) });
  return { out, clock, emit, engineLines: () => out.filter((l) => !/^info string sf-worker:/.test(l)) };
}

const line = (d, pv, cp, mpv) => 'info depth ' + d + ' seldepth ' + (d + 2) + (mpv ? ' multipv ' + mpv : '') + ' score cp ' + cp + ' nodes ' + (d * 1000) + ' pv ' + pv + ' e7e5';

test('a new depth, a new first move and a mate score go through at once', () => {
  const w = worker();
  w.emit([line(1, 'e2e4', 20), line(2, 'e2e4', 25), line(2, 'd2d4', 30), 'info depth 3 seldepth 5 score mate 4 nodes 9 pv d2d4 e7e5', 'info depth 3 seldepth 5 score mate 3 nodes 9 pv d2d4 e7e5']);
  assert.deepStrictEqual(w.engineLines(), [line(1, 'e2e4', 20), line(2, 'e2e4', 25), line(2, 'd2d4', 30), 'info depth 3 seldepth 5 score mate 4 nodes 9 pv d2d4 e7e5', 'info depth 3 seldepth 5 score mate 3 nodes 9 pv d2d4 e7e5']);
});

test('same depth and first move: held for 120 ms, only the newest, then sent before the bestmove', () => {
  const w = worker();
  w.emit([line(10, 'e2e4', 20), line(10, 'e2e4', 22), line(10, 'e2e4', 24)]);
  assert.deepStrictEqual(w.engineLines(), [line(10, 'e2e4', 20)]);
  w.clock.now += 50;
  w.emit([line(10, 'e2e4', 26)]);
  assert.strictEqual(w.engineLines().length, 1, 'still held');
  w.clock.now += 80;                                         // 130 ms after the last line sent
  w.emit([line(10, 'e2e4', 28)]);
  assert.deepStrictEqual(w.engineLines(), [line(10, 'e2e4', 20), line(10, 'e2e4', 28)], 'the throttle let one through; the held 26 is dropped');
  w.emit([line(10, 'e2e4', 30), 'bestmove e2e4 ponder e7e5']);
  assert.deepStrictEqual(w.engineLines().slice(-2), [line(10, 'e2e4', 30), 'bestmove e2e4 ponder e7e5'], 'the held line before the bestmove');
});

test('multipv lines are held per line; readyok flushes them', () => {
  const w = worker();
  w.emit([line(8, 'e2e4', 20, 1), line(8, 'd2d4', 10, 2), line(8, 'e2e4', 21, 1), line(8, 'd2d4', 11, 2), line(8, 'd2d4', 12, 2)]);
  assert.deepStrictEqual(w.engineLines(), [line(8, 'e2e4', 20, 1), line(8, 'd2d4', 10, 2)]);
  w.emit(['readyok']);
  assert.deepStrictEqual(w.engineLines().slice(2), [line(8, 'e2e4', 21, 1), line(8, 'd2d4', 12, 2), 'readyok']);
});

test('bound lines and currmove / nodes-only lines are rate-limited; info string always passes', () => {
  const w = worker();
  const lb = 'info depth 12 seldepth 14 score cp 40 lowerbound nodes 5 pv e2e4';
  const cur = 'info depth 12 currmove g1f3 currmovenumber 3';
  w.emit([lb, cur, lb, 'info string NNUE evaluation enabled', cur]);
  assert.deepStrictEqual(w.engineLines(), [lb, 'info string NNUE evaluation enabled']);
  w.clock.now += 121;
  w.emit([cur, lb]);
  assert.deepStrictEqual(w.engineLines().slice(2), [cur]);
});

test('after a bestmove a new search starts fresh (its first line goes through)', () => {
  const w = worker();
  w.emit([line(6, 'e2e4', 20), 'bestmove e2e4', line(6, 'e2e4', 20)]);
  assert.deepStrictEqual(w.engineLines(), [line(6, 'e2e4', 20), 'bestmove e2e4', line(6, 'e2e4', 20)]);
});

run();
