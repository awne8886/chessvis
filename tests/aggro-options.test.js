// 2.0.8: the run-time engine options (engine-src/aggrochess/src/lib.rs: set_option, get_option, reset_options,
// list_options). The compiled-in defaults are unchanged, so with no option set (or the defaults set explicitly, or after
// reset_options) every build still gives the depth-8 bench signature; deep mode switches on exactly at deep_min_ms.
'use strict';
const assert = require('node:assert');
const { runner } = require('./_load');
const { aggro, signature, BENCH_FENS } = require('./_aggro-wasm');
const { test, run } = runner('aggro-options');

const BUILDS = ['engine/aggrochess.wasm', 'engine/aggrochess-simd.wasm', 'engine/aggrochess-mt-simd.wasm'];
const SIG8 = { nodes: 113247, moves: 'e2a6 f3g5(book) g2g3 c1g5 c3b5 e4e5 e8e6 f6g4 f4f5 d4d8' };
const FIVE = { deep_min_ms: 4000, tal_look_min_ms: 4000, pressure_start: 20, after_sac_bonus: 60, rescue_tt_mb: 64 };
const MIN = -2147483648;

// option helpers on an aggro() instance
const opts = (e) => {
  const enc = new TextEncoder();
  const buf = () => (e.memory || e.ex.memory).buffer;
  const write = (s) => { const b = enc.encode(s); new Uint8Array(buf(), e.ex.io_ptr(), b.length).set(b); return b.length; };
  return {
    set: (name, v) => e.ex.set_option(write(name + ' ' + v)),
    raw: (text) => e.ex.set_option(write(text)),
    get: (name) => e.ex.get_option(write(name)),
    reset: () => e.ex.reset_options(),
    list: () => { const n = e.ex.list_options(); return new TextDecoder().decode(new Uint8Array(buf(), e.ex.io_ptr(), n).slice()); },
  };
};
const five = (o) => Object.fromEntries(Object.keys(FIVE).map((k) => [k, o.get(k)]));

for (const file of BUILDS) {
  const mtOpts = file.includes('-mt-') ? { threads: 1 } : {};
  test(file + ': the defaults are the compiled-in ones; unknown names and bad values change nothing', () => {
    const e = aggro(file, { clock: 'real', ...mtOpts });
    const o = opts(e);
    assert.deepStrictEqual(five(o), FIVE);
    assert.strictEqual(o.get('nonsense'), MIN);
    assert.strictEqual(o.set('nonsense', 5), 0);
    assert.strictEqual(o.set('deep_min_ms', 'abc'), 0);
    assert.strictEqual(o.raw('deep_min_ms'), 0, 'no value');
    assert.strictEqual(o.raw('deep_min_ms 1 2'), 0, 'two values');
    assert.strictEqual(o.set('x_sacbonus', 500), 0, 'developer knobs are closed until aggro_dev 1');
    assert.strictEqual(o.set('swindle', 'false'), 0);
    assert.deepStrictEqual(five(o), FIVE);
    assert.strictEqual(o.get('x_sacbonus'), 300, 'reading a developer knob is allowed');
    assert.strictEqual(o.get('aggro_dev'), 0);
    assert.strictEqual(o.list(), 'deep_min_ms=4000 tal_look_min_ms=4000 pressure_start=20 after_sac_bonus=60 rescue_tt_mb=64');
  });

  test(file + ': set, clamp, read back, reset', () => {
    const e = aggro(file, { clock: 'real', ...mtOpts });
    const o = opts(e);
    assert.strictEqual(o.set('DEEP_MIN_MS', 1300), 1, 'names are case-insensitive');
    assert.strictEqual(o.set('tal_look_min_ms', 99999), 1);
    assert.strictEqual(o.set('pressure_start', 0), 1);
    assert.strictEqual(o.set('after_sac_bonus', -7), 1);
    assert.strictEqual(o.set('rescue_tt_mb', 1000), 1);
    assert.deepStrictEqual(five(o), { deep_min_ms: 1300, tal_look_min_ms: 60000, pressure_start: 1, after_sac_bonus: -1, rescue_tt_mb: 256 });
    o.reset();
    assert.deepStrictEqual(five(o), FIVE);
  });

  test(file + ': deep mode follows deep_min_ms (think_clock 500/1500, think_depth 8/3500)', () => {
    const e = aggro(file, { clock: 'real', ...mtOpts });
    const o = opts(e);
    e.pos(BENCH_FENS[0] + '|');
    e.thinkClock(100, 300);
    assert.strictEqual(o.get('deep'), 0);
    e.ex.clear_hash(); e.pos(BENCH_FENS[2] + '|');
    e.thinkDepth(8, 3500);
    assert.strictEqual(o.get('deep'), 0, 'the signature search is not deep at the defaults');
    e.ex.clear_hash(); e.pos(BENCH_FENS[2] + '|');
    e.thinkClock(500, 1500);
    assert.strictEqual(o.get('deep'), 0, 'hard 1500 < 4000');
    assert.strictEqual(o.set('deep_min_ms', 1300), 1);
    e.ex.clear_hash(); e.pos(BENCH_FENS[2] + '|');
    e.thinkClock(500, 1500);
    assert.strictEqual(o.get('deep'), 1, 'hard 1500 >= 1300');
    e.ex.clear_hash(); e.pos(BENCH_FENS[2] + '|');
    e.thinkClock(300, 1200);
    assert.strictEqual(o.get('deep'), 0, 'hard 1200 < 1300');
    o.reset();
    e.ex.clear_hash(); e.pos(BENCH_FENS[2] + '|');
    e.thinkClock(500, 1500);
    assert.strictEqual(o.get('deep'), 0, 'reset: 4000 again');
  });

  test(file + ': the depth-8 signature with the defaults set explicitly, and after changes + reset_options', () => {
    // defaults set explicitly
    const s1 = signature(file, 8, { ...mtOpts, before: (e) => { const o = opts(e); for (const [k, v] of Object.entries(FIVE)) assert.strictEqual(o.set(k, v), 1); } });
    assert.strictEqual(s1.moves.join(' '), SIG8.moves); assert.strictEqual(s1.nodes, SIG8.nodes);
    // a bullet-like set + developer knobs, then reset
    const s2 = signature(file, 8, { ...mtOpts, before: (e) => {
      const o = opts(e);
      o.set('deep_min_ms', 1300); o.set('tal_look_min_ms', 1300); o.set('pressure_start', 10); o.set('after_sac_bonus', 120); o.set('rescue_tt_mb', 16);
      assert.strictEqual(o.set('aggro_dev', 1), 1);
      assert.strictEqual(o.set('x_sacbonus', 450), 1); assert.strictEqual(o.set('x_prime', 0), 1); assert.strictEqual(o.set('x_fortress', 'false'), 1);
      assert.strictEqual(o.set('x_contempt', 90), 1); assert.strictEqual(o.set('swindle', 0), 1); assert.strictEqual(o.set('x_looktt', 5000), 1);
      assert.strictEqual(o.get('x_looktt'), 64, 'x_looktt is capped at 64 MB in the web build');
      assert.strictEqual(o.get('x_prime'), 0);
      o.reset();
      assert.deepStrictEqual(five(o), FIVE);
      assert.strictEqual(o.get('x_sacbonus'), 300); assert.strictEqual(o.get('x_prime'), 35); assert.strictEqual(o.get('x_fortress'), 1);
      assert.strictEqual(o.get('x_contempt'), 50); assert.strictEqual(o.get('swindle'), 1); assert.strictEqual(o.get('x_looktt'), 16);
      assert.strictEqual(o.get('aggro_dev'), 0, 'reset closes the developer knobs');
    } });
    assert.strictEqual(s2.moves.join(' '), SIG8.moves); assert.strictEqual(s2.nodes, SIG8.nodes);
  });

  test(file + ': developer knobs (aggro_dev): upstream names and meanings', () => {
    const e = aggro(file, { clock: 'real', ...mtOpts });
    const o = opts(e);
    assert.strictEqual(o.set('aggro_dev', 'maybe'), 0);
    assert.strictEqual(o.set('aggro_dev', 'on'), 1);
    assert.strictEqual(o.get('aggro_dev'), 1);
    assert.strictEqual(o.set('x_deepms', 1300), 1);
    assert.strictEqual(o.get('deep_min_ms'), 1300, 'x_deepms is upstream\'s name of deep_min_ms');
    assert.strictEqual(o.set('x_stalescale', 99), 1); assert.strictEqual(o.get('x_stalescale'), 64, 'upstream clamp 0..64');
    assert.strictEqual(o.set('x_tallook', -3), 1); assert.strictEqual(o.get('x_tallook'), 0, 'off');
    assert.strictEqual(o.set('x_tallook', 40), 1); assert.strictEqual(o.get('x_tallook'), 40);
    assert.strictEqual(o.set('x_nnue', 'yes'), 0, 'booleans: true/false/1/0/on/off');
    assert.strictEqual(o.set('x_winsacnow', 'false'), 1); assert.strictEqual(o.get('x_winsacnow'), 0);
    assert.ok(/x_tallook=40/.test(o.list()) && /x_winsacnow=0/.test(o.list()) && /deep_min_ms=1300/.test(o.list()), o.list());
    o.reset();
    assert.strictEqual(o.list(), 'deep_min_ms=4000 tal_look_min_ms=4000 pressure_start=20 after_sac_bonus=60 rescue_tt_mb=64');
  });
}

test('threaded build: a non-owner instance leaves shared values to the owner, sets its per-instance ones', () => {
  const e = aggro('engine/aggrochess-mt-simd.wasm', { clock: 'real', threads: 1 });
  const o = opts(e);
  e.ex.mt_set_role(2);                    // act as a ponder instance (not the table's owner)
  assert.strictEqual(o.set('deep_min_ms', 1300), 1, 'accepted');
  assert.strictEqual(o.get('deep_min_ms'), 4000, '... but not stored: shared, the main instance sets it');
  assert.strictEqual(o.set('aggro_dev', 1), 1);
  assert.strictEqual(o.set('x_sacbonus', 420), 1);
  assert.strictEqual(o.get('x_sacbonus'), 420, 'the per-search context is per instance');
  assert.strictEqual(o.set('x_fortress', 0), 1);
  assert.strictEqual(o.get('x_fortress'), 1, 'shared: not stored');
  o.reset();
  assert.strictEqual(o.get('x_sacbonus'), 300);
  e.ex.mt_set_role(0);
  assert.strictEqual(o.set('deep_min_ms', 1300), 1);
  assert.strictEqual(o.get('deep_min_ms'), 1300, 'the owner stores it');
  o.reset();
  assert.strictEqual(o.get('deep_min_ms'), 4000);
});

run();
