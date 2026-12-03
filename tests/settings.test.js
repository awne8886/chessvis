// Settings (settings.js): the 2.0.0 keys are sanitized, exported and imported like every other key.
'use strict';
const assert = require('node:assert');
const { load, runner } = require('./_load');
const CV = load('humanize.js');
const { test, run } = runner('settings');

const NEW = { earlyPonder: true, boardDebounceMs: 40, sfSearchMode: 'delay', ponderHitFast: true, ponderUntilMove: true, ponderMaxMs: 8000,
  ponderHitTopUp: true, aggroPonder: true, sfPonder: true };      // 2.0.2: debounce 40 (was 80), top-up, pondering on

test('2.0.2: ponderHitTopUp is a boolean setting that survives export / import; the 2.0.0 values stay reachable', () => {
  assert.deepStrictEqual(CV.sanitize({ ponderHitTopUp: 0, aggroPonder: '', sfPonder: 1, boardDebounceMs: 80 }), { ponderHitTopUp: false, aggroPonder: false, sfPonder: true, boardDebounceMs: 80 });
  const r = CV.importSettings(CV.exportSettings({ ...CV.DEFAULTS, ponderHitTopUp: false, aggroPonder: false, sfPonder: false, boardDebounceMs: 80 }));
  assert.ok(r.ok && r.values.ponderHitTopUp === false && r.values.aggroPonder === false && r.values.sfPonder === false && r.values.boardDebounceMs === 80);
  for (const k of ['AGGRO_PONDER_RECYCLE', 'WATCHDOG_STABLE_READ']) assert.strictEqual(CV[k], true, k);
  assert.strictEqual(CV.AGGRO_SCAN_FLOOR_MS, 3);
});

test('new keys and their defaults', () => {
  for (const [k, v] of Object.entries(NEW)) assert.strictEqual(CV.DEFAULTS[k], v, k);
  assert.deepStrictEqual(CV.LIMITS.boardDebounceMs, [0, 300, 10]);
  assert.deepStrictEqual(CV.LIMITS.ponderMaxMs, [1000, 30000, 500]);
  assert.deepStrictEqual(CV.ENUMS.sfSearchMode, ['depth', 'delay', 'clock']);
});

test('sanitize clamps, rounds and checks the new keys', () => {
  assert.deepStrictEqual(CV.sanitize({ boardDebounceMs: 999 }), { boardDebounceMs: 300 });
  assert.deepStrictEqual(CV.sanitize({ boardDebounceMs: -5 }), { boardDebounceMs: 0 });
  assert.deepStrictEqual(CV.sanitize({ boardDebounceMs: 84 }), { boardDebounceMs: 80 });
  assert.deepStrictEqual(CV.sanitize({ ponderMaxMs: 100 }), { ponderMaxMs: 1000 });
  assert.deepStrictEqual(CV.sanitize({ ponderMaxMs: 99999 }), { ponderMaxMs: 30000 });
  assert.deepStrictEqual(CV.sanitize({ ponderMaxMs: 'x' }), {});
  assert.deepStrictEqual(CV.sanitize({ sfSearchMode: 'clock' }), { sfSearchMode: 'clock' });
  assert.deepStrictEqual(CV.sanitize({ sfSearchMode: 'turbo' }), {});
  assert.deepStrictEqual(CV.sanitize({ earlyPonder: 0, ponderHitFast: 'yes', ponderUntilMove: null }), { earlyPonder: false, ponderHitFast: true, ponderUntilMove: false });
});

test('export / import round trip keeps the new keys (non-default values)', () => {
  const cfg = { ...CV.DEFAULTS, earlyPonder: false, boardDebounceMs: 250, sfSearchMode: 'depth', ponderHitFast: false, ponderUntilMove: false, ponderMaxMs: 12500, enabled: true };
  const text = CV.exportSettings(cfg);
  const exported = JSON.parse(text).settings;
  for (const k of Object.keys(NEW)) assert.ok(k in exported, 'exported: ' + k);
  assert.ok(!('enabled' in exported), 'Auto-play never exported');
  const r = CV.importSettings(text);
  assert.strictEqual(r.ok, true);
  for (const k of Object.keys(NEW)) assert.strictEqual(r.values[k], cfg[k], k);
  assert.deepStrictEqual({ ...CV.DEFAULTS, ...r.values, enabled: true }, cfg);
});

test('the 1.8.0 behaviour is reachable through settings', () => {
  const old = CV.sanitize({ earlyPonder: false, boardDebounceMs: 250, sfSearchMode: 'depth', ponderHitFast: false, ponderUntilMove: false });
  assert.deepStrictEqual(old, { earlyPonder: false, boardDebounceMs: 250, sfSearchMode: 'depth', ponderHitFast: false, ponderUntilMove: false });
  assert.strictEqual(typeof CV.AGGRO_DELAY_MATCH, 'boolean', 'AggroChess pause budget is a constant');
});

test('2.0.5: up to 7 ponder workers, still capped at cores - 1; delays may be 0', () => {
  assert.deepStrictEqual(CV.LIMITS.aggroPonderWorkers, [1, 7, 1]);
  assert.deepStrictEqual(CV.LIMITS.sfPonderWorkers, [1, 7, 1]);
  assert.strictEqual(CV.ponderWorkerCount(7, 8), 7);       // 8 cores (e.g. Dimensity 9500)
  assert.strictEqual(CV.ponderWorkerCount(7, 4), 3);       // 4 cores: unchanged from 2.0.4
  assert.strictEqual(CV.ponderWorkerCount(9, 16), 7);
  assert.strictEqual(CV.ponderWorkerCount(7, undefined), 1);
  assert.deepStrictEqual(CV.sanitize({ minDelay: 0, maxDelay: 0, quickMinDelay: 0, quickMaxDelay: 0 }), { minDelay: 0, maxDelay: 0, quickMinDelay: 0, quickMaxDelay: 0 });
  const cfg = { ...CV.DEFAULTS, minDelay: 0, maxDelay: 0, quickMinDelay: 0, quickMaxDelay: 0 };
  for (let i = 0; i < 200; i++) {
    assert.strictEqual(CV.human.delayFor(cfg, {}), 0);
    assert.strictEqual(CV.human.delayFor(cfg, { fastReply: true }), 0);
  }
});

test('2.0.5: the Stockfish ranking covers the moves the deepening passes use', () => {
  assert.strictEqual(CV.sfRankLines(8, 1), 8);             // 1-4 workers: 8 lines, as before
  assert.strictEqual(CV.sfRankLines(8, 4), 8);
  assert.strictEqual(CV.sfRankLines(8, 6), 12);
  assert.strictEqual(CV.sfRankLines(8, 7), 14);
  assert.strictEqual(CV.sfRankLines(8, 20), 14);
  for (let w = 1; w <= 7; w++) assert.ok(CV.sfRankLines(8, w) >= Math.min(CV.SF_RANK_LINES_MAX, Math.max(2, 2 * w)));
});

test('2.0.6: sfThreads 1-7 (capped at cores - 1, 1 without SharedArrayBuffer), sfHashMb 16-256 default 32, export / import', () => {
  assert.deepStrictEqual(CV.LIMITS.sfThreads, [1, 7, 1]);
  assert.deepStrictEqual(CV.LIMITS.sfHashMb, [16, 256, 16]);
  assert.strictEqual(CV.DEFAULTS.sfThreads, 1, '2.0.5 default');
  assert.strictEqual(CV.DEFAULTS.sfHashMb, 32, '2.0.5 hash');
  assert.strictEqual(CV.sfThreadCount(7, 8, true), 7);
  assert.strictEqual(CV.sfThreadCount(7, 4, true), 3, 'a 4-core device: 3 at most');
  assert.strictEqual(CV.sfThreadCount(9, 16, true), 7);
  assert.strictEqual(CV.sfThreadCount(7, 8, false), 1, 'no SharedArrayBuffer');
  assert.strictEqual(CV.sfThreadCount(4, undefined, true), 1, 'unknown CPU count');
  assert.deepStrictEqual(CV.sanitize({ sfHashMb: 999, sfThreads: 9 }), { sfHashMb: 256, sfThreads: 7 });
  assert.deepStrictEqual(CV.sanitize({ sfHashMb: 1 }), { sfHashMb: 16 });
  assert.deepStrictEqual(CV.sanitize({ sfHashMb: 100 }), { sfHashMb: 96 });
  const r = CV.importSettings(CV.exportSettings({ ...CV.DEFAULTS, sfHashMb: 128, sfThreads: 6 }));
  assert.ok(r.ok && r.values.sfHashMb === 128 && r.values.sfThreads === 6);
});

test('2.0.6: the threaded builds to try: relaxed SIMD first, then npm; failures and CV.SF_THREADED_RSIMD = false', () => {
  assert.strictEqual(CV.SF_THREADED_RSIMD, true);
  assert.deepStrictEqual(CV.sfThreadedCandidates({ relaxedOk: true }), ['rsimd', 'npm']);
  assert.deepStrictEqual(CV.sfThreadedCandidates({ relaxedOk: false }), ['npm']);
  assert.deepStrictEqual(CV.sfThreadedCandidates({ relaxedOk: true, failed: { rsimd: true } }), ['npm']);
  assert.deepStrictEqual(CV.sfThreadedCandidates({ relaxedOk: true, failed: { npm: true } }), []);
  assert.deepStrictEqual(CV.sfThreadedCandidates(), ['npm']);
  CV.SF_THREADED_RSIMD = false;
  try { assert.deepStrictEqual(CV.sfThreadedCandidates({ relaxedOk: true }), ['npm'], '2.0.5'); } finally { CV.SF_THREADED_RSIMD = true; }
  assert.strictEqual(CV.SF_MAIN_WAIT_STOP_MS, 0);
});

// PONDER_STATS (temporary) begin
test('2.0.6: the ponder-stats keys (temporary) are not settings', () => {
  assert.strictEqual(CV.PONDER_STATS, true);
  assert.ok(CV.isPonderStatsKey('ponderStats') && CV.isPonderStatsKey('ponderStats:g12') && !CV.isPonderStatsKey('ponderStatsX') && !CV.isPonderStatsKey('sfHashMb'));
  assert.deepStrictEqual(CV.sanitize({ ponderStats: { v: 1 } }), {});
});
// PONDER_STATS (temporary) end


test('2.0.7: aggroThreads 1-7 (capped at cores - 1, 1 without SharedArrayBuffer), aggroHashMb 16-256 default 32, export / import', () => {
  assert.deepStrictEqual([CV.DEFAULTS.aggroThreads, CV.DEFAULTS.aggroHashMb], [1, 32], '2.0.6 behaviour by default');
  assert.deepStrictEqual(CV.LIMITS.aggroThreads, [1, 7, 1]);
  assert.deepStrictEqual(CV.LIMITS.aggroHashMb, [16, 256, 16]);
  assert.deepStrictEqual(CV.sanitize({ aggroThreads: 9, aggroHashMb: 70 }), { aggroThreads: 7, aggroHashMb: 64 });
  assert.deepStrictEqual(CV.sanitize({ aggroThreads: 0, aggroHashMb: 1000 }), { aggroThreads: 1, aggroHashMb: 256 });
  const r = CV.importSettings(CV.exportSettings({ ...CV.DEFAULTS, aggroThreads: 4, aggroHashMb: 128 }));
  assert.ok(r.ok && r.values.aggroThreads === 4 && r.values.aggroHashMb === 128);
  assert.strictEqual(CV.aggroThreadCount(4, 8, true), 4);
  assert.strictEqual(CV.aggroThreadCount(7, 8, true), 7);
  assert.strictEqual(CV.aggroThreadCount(7, 4, true), 3, 'cores - 1');
  assert.strictEqual(CV.aggroThreadCount(4, 8, false), 1, 'no SharedArrayBuffer');
  assert.strictEqual(CV.aggroThreadCount(4, undefined, true), 1, 'unknown CPU count');
  assert.strictEqual(CV.aggroThreadCount('x', 8, true), 1);
});

test('2.0.7: when the threaded AggroChess is wanted; CV.AGGRO_MT = false never', () => {
  const base = { mtOn: true, sabOk: true, failed: false, threads: 1, sharedPonder: true, ponder: true };
  assert.strictEqual(CV.aggroMtWanted(base), true, 'shared-hash pondering alone');
  assert.strictEqual(CV.aggroMtWanted({ ...base, ponder: false }), false, 'threads 1 and no pondering');
  assert.strictEqual(CV.aggroMtWanted({ ...base, ponder: false, threads: 2 }), true, 'threads');
  assert.strictEqual(CV.aggroMtWanted({ ...base, sharedPonder: false }), false);
  assert.strictEqual(CV.aggroMtWanted({ ...base, threads: 4, sabOk: false }), false, 'no SharedArrayBuffer');
  assert.strictEqual(CV.aggroMtWanted({ ...base, threads: 4, failed: true }), false, 'failed once: never again');
  assert.strictEqual(CV.aggroMtWanted({ ...base, threads: 4, mtOn: false }), false, 'CV.AGGRO_MT = false');
  assert.deepStrictEqual([CV.AGGRO_MT, CV.AGGRO_SLOT_STACK_MB, CV.AGGRO_MT_HELPER_SLOT0, CV.AGGRO_MT_PONDER_SLOT0], [true, 2, 1, 7]);
});

test('2.0.7: the memory import of a wasm binary (shared, initial, maximum) is read from its import section', () => {
  const fs = require('fs'), path = require('path');
  const mt = CV.wasmMemoryImport(fs.readFileSync(path.join(__dirname, '..', 'engine', 'aggrochess-mt-simd.wasm')));
  assert.deepStrictEqual(mt, { initial: 106, maximum: 32768, shared: true });
  assert.strictEqual(CV.wasmMemoryImport(fs.readFileSync(path.join(__dirname, '..', 'engine', 'aggrochess-simd.wasm'))), null, 'the 2.0.6 build exports its memory');
  // a hand-made module: imports a function first, then (memory 2 10 shared)
  const mod = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 2, 0x11, 2, 1, 0x65, 1, 0x66, 0, 0, 1, 0x65, 3, 0x6d, 0x65, 0x6d, 2, 3, 2, 10]);
  assert.deepStrictEqual(CV.wasmMemoryImport(mod), { initial: 2, maximum: 10, shared: true });
  assert.ok(new WebAssembly.Module(mod), 'a valid module');
  assert.strictEqual(CV.wasmMemoryImport(new Uint8Array([1, 2, 3])), null);
  assert.strictEqual(CV.wasmMemoryImport(new ArrayBuffer(8)), null);
});

test('2.0.7: the shared-memory plan picks the largest maximum that fits; the hash is capped by it', () => {
  const small = CV.aggroMtMemoryPlan({ hashMb: 32, helpers: 3, ponders: 0 });
  assert.strictEqual(small.needMb, 26 + 32 + 80 + 3 * 5);
  assert.deepStrictEqual(small.candidatesMb, [2048, 1024, 512]);
  assert.strictEqual(small.maxMb, 2048);
  const big = CV.aggroMtMemoryPlan({ hashMb: 256, helpers: 6, ponders: 7 });
  assert.strictEqual(big.needMb, 26 + 256 + 80 + 6 * 5 + 7 * 85);
  assert.deepStrictEqual(big.candidatesMb, [2048, 1024], '2 GiB and 1 GiB both fit 6 helpers and 7 ponder instances with 256 MB');
  assert.strictEqual(CV.aggroMtMemoryPlan({ hashMb: 256, helpers: 6, ponders: 7, moduleMaxMb: 512 }).maxMb, null, 'capped by the module');
  assert.deepStrictEqual(CV.aggroMtMemoryPlan({ hashMb: 32, helpers: 0, ponders: 0, candidatesMb: [100, 300] }).candidatesMb, [300]);
  assert.strictEqual(CV.aggroHashCap(2048, { helpers: 6, ponders: 7 }), 256);
  // everything else of 6 helpers + 7 ponder instances takes 731 MiB: 1 GiB leaves 293 (capped at 256), 800 leaves 69 -> 64
  assert.strictEqual(CV.aggroHashCap(1024, { helpers: 6, ponders: 7 }), 256);
  assert.strictEqual(CV.aggroHashCap(800, { helpers: 6, ponders: 7 }), 64);
  assert.strictEqual(CV.aggroHashCap(512, { helpers: 3, ponders: 0 }), 256, 'at most the limit');
  assert.strictEqual(CV.aggroHashCap(300, { helpers: 3, ponders: 0 }), 176, '300 - 121 = 179: the multiple of 16 below');
  assert.strictEqual(CV.aggroHashCap(100, { helpers: 3, ponders: 0 }), 16, 'nothing left: the smallest');
});

// ---- 2.0.8: engine options and presets ----
test('2.0.8: the five engine settings default to AggroChess\'s own values and are sanitized, exported and imported', () => {
  const d = CV.DEFAULTS;
  assert.deepStrictEqual([d.aggroDeepMinMs, d.aggroLookMinMs, d.aggroPressureStart, d.aggroAfterSacBonus, d.aggroRescueTtMb, d.aggroDevOptions], [4000, 4000, 20, 60, 64, '']);
  assert.deepStrictEqual(CV.LIMITS.aggroDeepMinMs, [500, 10000, 100]);
  assert.deepStrictEqual(CV.LIMITS.aggroLookMinMs, [500, 10000, 100]);
  assert.deepStrictEqual(CV.LIMITS.aggroPressureStart, [1, 60, 1]);
  assert.deepStrictEqual(CV.LIMITS.aggroAfterSacBonus, [0, 300, 10]);
  assert.deepStrictEqual(CV.LIMITS.aggroRescueTtMb, [4, 64, 4]);
  assert.deepStrictEqual(CV.sanitize({ aggroDeepMinMs: 1234, aggroLookMinMs: 99999, aggroPressureStart: 0, aggroAfterSacBonus: 125, aggroRescueTtMb: 3, aggroDevOptions: 'x_sacbonus 400\nnope' }),
    { aggroDeepMinMs: 1200, aggroLookMinMs: 10000, aggroPressureStart: 1, aggroAfterSacBonus: 130, aggroRescueTtMb: 4, aggroDevOptions: 'x_sacbonus 400' });
  assert.deepStrictEqual(CV.sanitize({ aggroDevOptions: 42 }), { aggroDevOptions: '' }, 'not text: off');
  const cfg = CV.applyAggroPreset({ ...CV.DEFAULTS }, 'bullet');
  cfg.aggroDevOptions = 'x_contempt 80';
  const r = CV.importSettings(CV.exportSettings(cfg));
  assert.ok(r.ok);
  for (const k of CV.AGGRO_OPTION_KEYS) assert.strictEqual(r.values[k], cfg[k], k);
});

test('2.0.8: the presets are frozen and change only their keys', () => {
  assert.ok(Object.isFrozen(CV.AGGRO_PRESETS) && Object.isFrozen(CV.AGGRO_PRESETS.bullet) && Object.isFrozen(CV.AGGRO_PRESETS.classic));
  assert.deepStrictEqual({ ...CV.AGGRO_PRESETS.bullet }, { aggroUseClock: true, thinkMs: 1000, aggroDeepMinMs: 1300, aggroLookMinMs: 1300, aggroPressureStart: 10, aggroAfterSacBonus: 120, aggroRescueTtMb: 16 });
  assert.deepStrictEqual({ ...CV.AGGRO_PRESETS.classic }, { aggroUseClock: true, thinkMs: 4000, aggroDeepMinMs: 4000, aggroLookMinMs: 4000, aggroPressureStart: 20, aggroAfterSacBonus: 60, aggroRescueTtMb: 64 });
  for (const p of Object.values(CV.AGGRO_PRESETS)) assert.deepStrictEqual(CV.sanitize(p), { ...p }, 'every preset value is within its limits');
  const user = { ...CV.DEFAULTS, humanize: false, minDelay: 0, maxDelay: 150, aggroPonderWorkers: 4, engine: 'aggro', sfThreads: 3, depth: 14, aggroUseClock: false, thinkMs: 2500, aggroDevOptions: 'x_sacbonus 400' };
  for (const name of ['bullet', 'classic']) {
    const out = CV.applyAggroPreset(user, name);
    assert.notStrictEqual(out, user, 'a new object');
    for (const k of Object.keys(user)) {
      if (k in CV.AGGRO_PRESETS[name]) assert.strictEqual(out[k], CV.AGGRO_PRESETS[name][k], name + ' ' + k);
      else assert.strictEqual(out[k], user[k], name + ' keeps ' + k);
    }
  }
  assert.strictEqual(user.thinkMs, 2500, 'the input is not changed');
  assert.deepStrictEqual(CV.applyAggroPreset(user, 'nope'), user);
  assert.deepStrictEqual(CV.applyAggroPreset(user, '__proto__'), user);
});

test('2.0.8: aggroPresetOf is derived from the values', () => {
  assert.strictEqual(CV.aggroPresetOf(CV.DEFAULTS), 'custom', 'the defaults (2.0.7) are neither preset');
  const b = CV.applyAggroPreset(CV.DEFAULTS, 'bullet'), c = CV.applyAggroPreset(CV.DEFAULTS, 'classic');
  assert.strictEqual(CV.aggroPresetOf(b), 'bullet');
  assert.strictEqual(CV.aggroPresetOf(c), 'classic');
  assert.strictEqual(CV.aggroPresetOf({ ...b, humanize: false, aggroPonderWorkers: 5 }), 'bullet', 'other keys do not matter');
  for (const k of Object.keys(CV.AGGRO_PRESETS.bullet)) {
    const moved = { ...b, [k]: typeof b[k] === 'boolean' ? !b[k] : b[k] + CV.LIMITS[k][2] };
    assert.strictEqual(CV.aggroPresetOf(moved), 'custom', 'moving ' + k);
  }
  assert.strictEqual(CV.aggroPresetOf({ thinkMs: 4000 }), 'classic', 'missing keys = defaults');
  assert.strictEqual(CV.AGGRO_PRESET_LABELS[CV.aggroPresetOf(b)], 'Bullet Tal');
});

test('2.0.8: developer knobs text: parse, normalise, limits', () => {
  const r = CV.parseAggroDevOptions('x_sacbonus 400\n  X_Contempt=80 ; swindle off, # comment\nx_bad value\nfoo 1\nx_sacbonus -500 # again');
  assert.deepStrictEqual(r.list, [['x_sacbonus', '-500'], ['x_contempt', '80'], ['swindle', 'off']]);
  assert.strictEqual(r.text, 'x_sacbonus -500\nx_contempt 80\nswindle off');
  assert.deepStrictEqual(r.errors, ['x_bad value', 'foo 1']);
  assert.deepStrictEqual(CV.parseAggroDevOptions(r.text).list, r.list, 'the normalised text parses to the same list');
  assert.deepStrictEqual(CV.parseAggroDevOptions(undefined), { list: [], text: '', errors: [] });
  assert.deepStrictEqual(CV.parseAggroDevOptions('x_a 1234567890').errors, ['x_a 1234567890'], 'at most 9 digits');
  const many = Array.from({ length: 50 }, (_, i) => 'x_k' + i + ' ' + i).join('\n');
  const m = CV.parseAggroDevOptions(many);
  assert.strictEqual(m.list.length, CV.AGGRO_DEV_MAX); assert.strictEqual(m.errors.length, 50 - CV.AGGRO_DEV_MAX);
});

test('2.0.8: aggroEngineOptions: nothing at the defaults, the engine names otherwise, a stable key', () => {
  assert.deepStrictEqual(CV.aggroEngineOptions(CV.DEFAULTS), { values: null, key: 'default' });
  assert.deepStrictEqual(CV.aggroEngineOptions({}), { values: null, key: 'default' });
  assert.deepStrictEqual(CV.aggroEngineOptions({ ...CV.DEFAULTS, thinkMs: 4000, humanize: false }), { values: null, key: 'default' }, 'only the five + the knobs count');
  assert.deepStrictEqual(CV.aggroEngineOptions(CV.applyAggroPreset(CV.DEFAULTS, 'classic')), { values: null, key: 'default' }, 'classic = the engine defaults');
  const b = CV.aggroEngineOptions(CV.applyAggroPreset(CV.DEFAULTS, 'bullet'));
  assert.deepStrictEqual(b.values, { deep_min_ms: 1300, tal_look_min_ms: 1300, pressure_start: 10, after_sac_bonus: 120, rescue_tt_mb: 16 });
  assert.strictEqual(b.key, JSON.stringify(b.values));
  assert.strictEqual(CV.aggroEngineOptions({ ...CV.applyAggroPreset(CV.DEFAULTS, 'bullet'), minDelay: 0 }).key, b.key);
  const d = CV.aggroEngineOptions({ aggroDevOptions: 'x_contempt 80' });
  assert.deepStrictEqual(d.values, { deep_min_ms: 4000, tal_look_min_ms: 4000, pressure_start: 20, after_sac_bonus: 60, rescue_tt_mb: 64, dev: [['x_contempt', '80']] });
  assert.notStrictEqual(d.key, 'default');
  assert.deepStrictEqual(CV.aggroEngineOptions({ aggroDeepMinMs: 'junk' }), { values: null, key: 'default' }, 'unusable values are ignored');
  assert.strictEqual(CV.aggroEngineOptions({ aggroDeepMinMs: 99999 }).values.deep_min_ms, 10000, 'clamped');
});

const UA_ANDROID = 'Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0';
const UA_DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';

test('2.0.9: Sound Tal (Stockfish check) settings: off by default, sanitized, exported and imported', () => {
  assert.deepStrictEqual([CV.DEFAULTS.aggroHybridCheck, CV.DEFAULTS.aggroHybridToleranceCp, CV.DEFAULTS.aggroHybridMs], [false, 180, 100]);
  assert.deepStrictEqual(CV.LIMITS.aggroHybridToleranceCp, [50, 500, 10]);
  assert.deepStrictEqual(CV.LIMITS.aggroHybridMs, [30, 300, 10]);
  assert.deepStrictEqual(CV.sanitize({ aggroHybridCheck: 1, aggroHybridToleranceCp: 999, aggroHybridMs: 5 }), { aggroHybridCheck: true, aggroHybridToleranceCp: 500, aggroHybridMs: 30 });
  assert.deepStrictEqual(CV.sanitize({ aggroHybridToleranceCp: 184, aggroHybridMs: 'x' }), { aggroHybridToleranceCp: 180 });
  const r = CV.importSettings(CV.exportSettings({ ...CV.DEFAULTS, aggroHybridCheck: true, aggroHybridToleranceCp: 250, aggroHybridMs: 200 }));
  assert.ok(r.ok && r.values.aggroHybridCheck === true && r.values.aggroHybridToleranceCp === 250 && r.values.aggroHybridMs === 200);
});

test('2.0.9: device recommendations (Android, threads, hash, backup ponder cap); the defaults do not change', () => {
  assert.strictEqual(CV.isAndroid(UA_ANDROID), true);
  assert.strictEqual(CV.isAndroid(UA_DESKTOP), false);
  assert.strictEqual(CV.isAndroid(''), false);
  assert.strictEqual(CV.recommendedThreads(8, UA_DESKTOP), 7);
  assert.strictEqual(CV.recommendedThreads(16, UA_DESKTOP), 7, 'LIMITS.aggroThreads');
  assert.strictEqual(CV.recommendedThreads(8, UA_ANDROID), 4);
  assert.strictEqual(CV.recommendedThreads(4, UA_ANDROID), 3, 'cores - 1');
  assert.strictEqual(CV.recommendedThreads(1, UA_DESKTOP), 1);
  assert.strictEqual(CV.recommendedThreads(undefined, UA_DESKTOP), 1, 'unknown CPU count');
  assert.strictEqual(CV.recommendedHashMb(UA_DESKTOP), 128);
  assert.strictEqual(CV.recommendedHashMb(UA_ANDROID), 64);
  assert.strictEqual(CV.recommendedHashMb(UA_DESKTOP, 100), 96, 'capped by the shared memory, a multiple of 16');
  assert.strictEqual(CV.recommendedHashMb(UA_DESKTOP, 4), 16, 'never below LIMITS.aggroHashMb');
  for (const ua of [UA_DESKTOP, UA_ANDROID]) for (const max of [undefined, 40, 100, 1000]) {
    const mb = CV.recommendedHashMb(ua, max);
    assert.deepStrictEqual(CV.sanitize({ aggroHashMb: mb }), { aggroHashMb: mb }, 'a valid setting: ' + mb);
  }
  assert.deepStrictEqual([2, 4, 6, 8, 16].map((c) => CV.aggroBackupPonderCap(c, 7)), [2, 2, 3, 3, 3]);
  assert.strictEqual(CV.aggroBackupPonderCap(8, 1), 1, 'never more than asked');
  assert.strictEqual(CV.aggroBackupPonderCap(8, 0), 1, 'at least 1');
  assert.deepStrictEqual([CV.DEFAULTS.aggroThreads, CV.DEFAULTS.aggroHashMb], [1, 32], 'the button recommends; the defaults stay');
});

run();
