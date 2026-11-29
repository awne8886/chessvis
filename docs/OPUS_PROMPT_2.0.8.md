# Task: ChessVision 2.0.8: AggroChess engine presets ("Bullet Tal" and "Classic 4 s") through a runtime option export

You are working on **ChessVision**, the Firefox (Manifest V2) extension in this repository (version 2.0.7). It runs two local WebAssembly engines, Stockfish 19 lite and AggroChess 4.6.1, plus a pool of ponder workers. Since 2.0.7, AggroChess comes in three builds: plain, SIMD, and the threaded `aggrochess-mt-simd.wasm`. The threaded build runs the main search, its Lazy SMP helpers and (with `CV.AGGRO_SHARED_PONDER`) the ponder instances on **one** shared memory.

**Goal.** AggroChess's long-think features ("deep mode": Tal's look, forcing-line priming, the mate prover, the rescue look, the fortress / endgame knowledge) never run in ChessVision with the default settings. Make them usable in fast games, and give the owner two one-click presets:

- **Bullet Tal:** the long-think features from 1.3 s of hard limit and a stronger appetite for sacrifices, tuned for 1-minute games. The clock rules that keep us from losing on time stay exactly as they are.
- **Classic (4 s):** AggroChess's own defaults (the features from 4 s), with a think time that actually reaches 4 s in slower games.

The engine's built-in defaults do **not** change. The presets set five engine values at runtime through a new export, so 2.0.7 behaviour is the default and stays one click away.

Finish with version **2.0.8**.

How to work:
- Read every function before you change it.
- Measure where §4 F says so. A measured "no gain" is a valid result: report the numbers, keep the code behind its setting, and let the owner decide.

---

## 1. Background (verified in the code; re-check line numbers, they may have moved)

**How deep mode is switched on**
- `engine-src/aggrochess/src/search.rs`, `search_position_inner` (~line 2696): `deep_mode = limits.asked.or(limits.hard) >= DEEP_MIN_MS`.
- The web wrapper (`src/lib.rs`, `think_limits_floor` and `analyze_ms`) always passes `asked: None`, so in ChessVision the **hard limit** alone decides.
- Tal's look also needs `hard >= TAL_LOOK_MIN_MS` (~line 2715). It also needs `sac.bonus > 0`, skill 20, no node or depth limit, and at least one candidate.

**Why it never runs today**
- `clock.js` sizes the AggroChess budget as:
  - normal mode: `hard = max(soft, min(remaining / 8, 3 × thinkMs))`;
  - under 10 s left: `remaining / 15`;
  - always: `hard <= remaining / 4`.
- With the default `thinkMs` of 1000, hard is at most 3000 ms, below `DEEP_MIN_MS` = 4000. Without a readable clock, `think(ms)` uses `max(thinkMs, pause)` for both limits, also below 4000.
- Pondering never uses deep mode either:
  - reply searches are slices of 120-600 ms (`PONDER_SLICE_MIN_MS` / `PONDER_SLICE_MAX_MS`);
  - the hit top-up is `think(pause)`;
  - the ranking pass uses `analyze_floor` with 3-12 ms.

  This is fine and stays so.

**The engine values to expose** (all are `AtomicI32` statics in the engine crate):

| Value | Where | Default (upstream) | What it does |
|---|---|---|---|
| `DEEP_MIN_MS` | search.rs ~1006 | 4000 | Hard limit (ms) from which deep mode is on |
| `TAL_LOOK_MIN_MS` | search.rs ~938 | 4000 | Hard limit (ms) from which Tal's look runs |
| `PRESSURE_START` | search.rs ~698 | 20 | Full move from which the sacrifice appetite grows until AggroChess has sacrificed in the game |
| `AFTER_SAC_BONUS` | search.rs ~711 | 60 | Sacrifice bonus once it has already sacrificed (-1 = unchanged) |
| `RESCUE_TT_MB` | search.rs ~894 | 64 | Hash table (MB) the rescue look builds for **each** move it checks (up to 6 per move) |

Where these values live differs by build:
- **Plain and SIMD builds (separate workers, the 2.0.6 path):** each wasm instance (main worker, every ponder worker, every spare) has its own copy. A value set in one worker does not reach the others.
- **Threaded build (2.0.7):** the five statics are plain statics, not `#[thread_local]` and not in `SearchCtx` (`src/mt.rs`). So they are **one** value for every slot on the shared memory: main, helpers and shared ponder instances. Setting them through any slot sets them for all.
  - `DEEP` itself is per search there (`Ctx`, `c.deep`), so `get_option('deep')` must read the calling instance's context.
  - A store while another slot is searching is an atomic write. That search sees the new value at its next read (harmless), but apply options between turns where you can.
- **Memory plan:** `CV.aggroMtMemoryPlan` (`settings.js`) reserves `+ 80` MB for the main search and for each ponder instance. That looks like the rescue table (64) plus the Tal's-look table (16). Check this. Keep the plan sized for the largest allowed `rescue_tt_mb` (64), so switching preset can never need a larger shared memory than the one already granted (it never shrinks and cannot be re-planned while it runs).

**2.0.7 helpers and deep mode:** the Lazy SMP helpers start only after AggroChess's forcing-line phase (`prime_forcing_lines`, deep mode only). With deep mode from 1.3 s, that phase runs on many more moves. Measure its effect with `aggroThreads` > 1 (§4 F).

**Upstream evidence for 1.3 s**
- The AggroChess author ran test matches at 20 s + 0.2 s with the long-think features on from 1.3 s per move. Release notes v4.5.0 and v4.6.0 at https://github.com/PhelRin/AggroChess, tag v4.6.1.
- Results against the previous version:
  - 51/10/39 (v4.3.0);
  - 52/4/44 and 48/5/47 (v4.5.0);
  - 47/5/48 (an early v4.6.0 build).
- That is no measurable loss of strength, with a sacrifice in 97-100% of games.
- This was a desktop build. The wasm SIMD build is slower (about 873 k nodes/s in Node), so the features reach less depth per millisecond here. Measure (§4 F).

**Engine signature**
- `tests/engine-signature.test.js` searches with `thinkDepth(8, 3500)`, for the plain, SIMD **and** threaded builds.
- Its hard limit of 3500 is below 4000, so with the defaults the signature is a non-deep search. **It must stay bit-identical for all three builds when no option is set.**
- Do not lower the compiled-in defaults: that would turn deep mode on in the signature and change it.

**`AGGRO_DEV` cannot be used**
- The upstream hidden `x_*` options live in `uci.rs`, which the web crate does not compile.
- `std::env` is empty on `wasm32-unknown-unknown`.
- A runtime export is the only clean way.

## 2. Read first

- `README.md`, `chessvision-project-summary.md`, the 2.0.2-2.0.7 changelog in `docs/REFERENCE.md`, `docs/OPUS_PROMPT_2.0.7.md`, and `docs/OPUS_PROMPT_2.0.4.md` §2 (Rules). Those rules stay binding unless §3 overrides them.
- `engine-src/aggrochess/README.md`, `src/lib.rs` (all of it), `src/mt.rs` (slots, `SearchCtx` / `Ctx`, what is thread-local), and in `src/search.rs` the statics above, `search_position_inner`, `prime_forcing_lines`, `sub_search`, `rescue_one` and the Tal's-look block after the main iteration loop.
- `tools/build-aggrochess.sh` (including `--upstream-diff` and the threaded build), `engine-src/aggrochess/upstream.diff`, `engine/NOTICE.txt`.
- `engine/aggro-worker.js` (`startInit`, `applyTt`, the message loop: `init`, `position`, `think`, `analyze`, `stop`, `clear`) and `engine/aggro-mt-worker.js` (all of it).
- `background.js`:
  - the 2.0.6 path: `spawnAggroWorker`, `aggroGet`, `ponderClaim`, `ponderTopUp`, `aggroRelease`, `aggroStopRelease`, the spare pool, `analyzeAggroNow`, `aggroHitTopUp`, `runIdleJob`, the `aggroDebug` message;
  - the 2.0.7 threaded path: `aggroMtMain`, `aggroMtModule`, `aggroMtSlotRecord`, `aggroMtEnsureHelpers`, `aggroMtPonderSpawn`, `aggroMtRetire`, `aggroMtTeardown`, and how a fallback to the 2.0.6 path happens.
- `settings.js` 2.0.7 parts: `aggroThreads`, `aggroHashMb`, `CV.aggroMtMemoryPlan`, `CV.aggroHashCap`, the `CV.AGGRO_MT*` constants.
- `tests/_aggro-mt.js`, `tests/bench-aggro-mt.js`, `tests/bench-aggro-shared.js`.
- `settings.js`: DEFAULTS / LIMITS, `sanitize`, `fixRanges`, `exportSettings` / `importSettings`, `CV.aggroBudget`.
- `clock.js` (read only, see §3).
- `overlay.js`: `slider`, `section`, the "AggroChess options" `<details>` block, how a setting change is saved and sent.
- `tests/*`, especially `engine-signature.test.js`, `_aggro-wasm.js`, `aggro-worker.test.js`, `settings.test.js`, `notice.test.js`, `bench-engines.js`.

## 3. Rules for this version (overrides)

**Engine build**
- The engine binaries **may** change, but only through `tools/build-aggrochess.sh` with the pinned toolchain (Rust 1.100.0, binaryen 132).
- The build must stay byte-reproducible (two clean builds give the same files).
- Record the new sha256 values in `engine/NOTICE.txt` and regenerate `upstream.diff`.
- Do **not** change any compiled-in default value of the engine.

**Behaviour**
- **Defaults = 2.0.7 behaviour.** With the new settings at their defaults, every search must be identical to 2.0.7. Proof:
  - `tests/engine-signature.test.js` passes unchanged (all three builds);
  - `node tests/bench-engines.js --diff <2.0.7 build> <2.0.8 build>` is identical for the plain and the SIMD build;
  - the threaded build's checks in `tests/bench-aggro-mt.js` give the same answers as with the 2.0.7 binary.
- **Do not change** `clock.js`'s divisors and floors, the ponder pipeline, the threaded engine's slot / helper / stop logic, the Stockfish path, the human-like delays, or `allowed-pages.txt`. The time safety of the clock rules is the reason the presets are safe.
- Expose exactly the five values in §1, nothing else.

**Checks**
- No new runtime dependencies.
- Tests stay green: `for t in tests/*.test.js; do node "$t" || exit 1; done`.
- Run `node --check` on every root script and both engine wrappers.
- Add tests for every new pure function.
- Mark anything that needs real Firefox or the phone as **unverified**. Chromium/Playwright is available; Firefox is not.

## 4. Tasks

### A. Engine: `set_option`, `get_option`, `reset_options` (`engine-src/aggrochess/src/lib.rs`)

1. **`set_option(len: u32) -> i32`.**
   - Reads `"<name> <value>"` from the IO buffer, the way `set_position` reads its input.
   - Names, lowercase:

     | Name | Static | Clamp |
     |---|---|---|
     | `deep_min_ms` | `DEEP_MIN_MS` | 0..60000 |
     | `tal_look_min_ms` | `TAL_LOOK_MIN_MS` | 0..60000 |
     | `pressure_start` | `PRESSURE_START` | 1..200 |
     | `after_sac_bonus` | `AFTER_SAC_BONUS` | -1..1000 |
     | `rescue_tt_mb` | `RESCUE_TT_MB` | 1..256 |

   - Returns 1 when applied, 0 for an unknown name or a value that does not parse (then nothing changes).
2. **`get_option(len: u32) -> i32`.**
   - Same names: returns the current value, or `i32::MIN` for an unknown name.
   - Plus the read-only name `deep`: 1 when the last search of **this instance** ran in deep mode, else 0. In the threaded build that is the calling slot's `SearchCtx`, not another slot's.
   - Tests and the debug info use it.
3. **`reset_options()`.** Restores the five upstream defaults (4000, 4000, 20, 60, 64).
4. Keep the existing exports and their behaviour unchanged.
5. **Rebuild.**
   - Rebuild all three binaries with `tools/build-aggrochess.sh`: plain, SIMD and threaded.
   - Regenerate `upstream.diff` with `--upstream-diff`. `lib.rs` is ChessVision's own file, so only the wrapper changes.
   - Update the sha256 values in `NOTICE.txt` and the description in `engine-src/aggrochess/README.md`.
   - Add the three exports to the export list in `tests/engine-signature.test.js` (it already checks all three builds).

### B. Workers: an `options` message (`engine/aggro-worker.js` and `engine/aggro-mt-worker.js`)

1. A new message `{ type: 'options', values: { deep_min_ms, tal_look_min_ms, pressure_start, after_sac_bonus, rescue_tt_mb } }`:
   - applies each value with `set_option`;
   - answers `{ type: 'options', applied: {...} }`, with the values read back through `get_option`.
2. `init` accepts an optional `options` field, applied right after instantiation, before the warm-up and the first search, the same way as `ttMb`.
3. Options are only applied between searches. A message that arrives during a search is applied after it ends; do not interrupt a search for it.
4. **Builds without `set_option`** (the asm/old fallbacks):
   - ignore the options and answer `optionsSupported: false`;
   - never fail the worker for it.
5. **Threaded worker:** the values are shared by every slot (§1), so the background sends them to one slot only, preferably slot 0 while it is idle. They must be applied before the first search of the engine, including after the engine has been rebuilt from a fallback or a teardown.

### C. Background: every AggroChess worker gets the same options (`background.js`)

1. Keep the current option values, derived from the settings (§4 D) by a pure function `CV.aggroEngineOptions(cfg)` in `settings.js`.
2. **2.0.6 path (separate workers):** send them to
   - every AggroChess worker in its `init` (main, ponder, spares);
   - every live worker when they change. The pool keeps workers alive between jobs, so a recycled worker must not keep old values. Spares made with other values are refreshed or replaced.
3. **Threaded path (2.0.7):** send them once to the engine (slot 0, §4 B.5) at start and when they change.
   - Keep one `optionsKey` on the engine record, not per slot.
   - A change while shared ponder instances are searching may be applied at once (atomic stores, §1). Record in the debug info that it happened mid-search.
4. A search must never start on a worker or engine whose `optionsKey` differs from the current one. Check it where a worker or slot is claimed (main, `ponderClaim`, spares, `aggroMtPonderSpawn`).
5. The threaded memory plan stays sized for `rescue_tt_mb` 64 (§1), so a preset change never needs a new shared memory.
4. Add to `aggroDebug` and "Copy debug info":
   - the options in use;
   - `optionsSupported`;
   - `deep` of the last main search, from `get_option('deep')` after each main think.

### D. Settings and the presets (`settings.js`)

1. **New settings**, defaults = upstream values (= 2.0.7 behaviour):
   - `aggroDeepMinMs` 4000, LIMITS [500, 10000, 100];
   - `aggroLookMinMs` 4000, LIMITS [500, 10000, 100];
   - `aggroPressureStart` 20, LIMITS [1, 60, 1];
   - `aggroAfterSacBonus` 60, LIMITS [0, 300, 10];
   - `aggroRescueTtMb` 64, LIMITS [4, 64, 4].

   They go through `sanitize` / `fixRanges` and into export / import like every other setting.
2. **`CV.AGGRO_PRESETS`**, a frozen object:
   - `bullet` ("Bullet Tal"):
     - `aggroUseClock: true`, `thinkMs: 1000`;
     - `aggroDeepMinMs: 1300`, `aggroLookMinMs: 1300`;
     - `aggroPressureStart: 10`, `aggroAfterSacBonus: 120`, `aggroRescueTtMb: 16`.
   - `classic` ("Classic (4 s)"):
     - `aggroUseClock: true`, `thinkMs: 4000`;
     - `aggroDeepMinMs: 4000`, `aggroLookMinMs: 4000`;
     - `aggroPressureStart: 20`, `aggroAfterSacBonus: 60`, `aggroRescueTtMb: 64`.

   Why these values:
   - **Bullet:** with the clock, hard = min(remaining / 8, 3000), so deep mode runs from the first move until about 10.4 s are left. Below that, the low-time rule (remaining / 15) switches it off by itself.
   - Pressure from move 10: games against a strong engine are often over before move 20. Upstream's games without a sacrifice were quick ones, 21-27 moves.
   - After-sacrifice bonus 120: more than one sacrifice per game. Upstream measured +56 Elo at long time controls for 60, so this costs some strength on purpose.
   - Rescue hash 16 MB: smaller per-move tables on a phone.
   - **Classic:** with the clock, hard = min(remaining / 8, 12000), so deep mode runs while at least 32 s are left. Without a readable clock (untimed bot games), `think(4000)` is exactly a 4-second deep think.
3. **Pure helpers, each with tests:**
   - `CV.applyAggroPreset(cfg, name)` returns a new cfg with only those keys changed;
   - `CV.aggroPresetOf(cfg)` returns `'bullet'`, `'classic'` or `'custom'`. It is derived from the values, never stored, so moving any slider shows "Custom".
4. A preset changes **only** the keys listed above. Humanize, delays, ponder settings, `aggroThreads`, `aggroHashMb`, the engine choice and Stockfish settings stay as the user set them.

### E. Panel (`overlay.js`)

1. In the "AggroChess options" section, at the top:
   - a row with two buttons, **Bullet Tal** and **Classic (4 s)**;
   - a label "Preset: Bullet Tal / Classic (4 s) / Custom" (`CV.aggroPresetOf`), with the active button highlighted.
2. One short line under the buttons, for example: "Tal's look and the deep searches run when a move may take at least {aggroDeepMinMs}. Bullet: from 1.3 s. Classic: from 4 s."
3. A collapsed sub-group **Engine tuning** with the five sliders (`Deep mode from`, `Tal's look from`, `Sacrifice pressure from move`, `Bonus after a sacrifice`, `Rescue look hash`).
4. A button click saves through the same path as a slider change (one save, one message), and the new options reach the workers (§4 C) before the next search.
5. Keep the panel usable at phone width (the owner runs Firefox on Android).

### F. Measure and verify

1. **Identity at defaults.**
   - `tests/engine-signature.test.js` passes unchanged for all three builds.
   - `bench-engines.js --diff` against the 2.0.7 binaries is identical: every answer and every `js_now` / `js_random` count, plain and SIMD.
   - Add a test that calling `reset_options()` or setting the five defaults also keeps the depth-8 signature, including the threaded build.
   - **Threaded build:** a test that an option set through slot 0 is read back by `get_option` on another slot (`tests/_aggro-mt.js`). Also a test that `deep` is per slot: a deep search on slot 0 and a short search on a ponder slot give 1 and 0.
2. **Deep switch test (new, in `engine-signature.test.js` or a new `aggro-options.test.js`).**
   - Defaults: `think_clock(500, 1500)` gives `get_option('deep') === 0`.
   - After `set_option('deep_min_ms 1300')`: the same call gives 1.
   - `think_depth(8, 3500)` gives 0 at defaults.
   - Unknown names return 0 and leave all values unchanged.
3. **Time safety (`tests/bench-presets.js`, Node, real clock).**
   - For each preset and for the defaults, drive the plain and the SIMD build through simulated 1+0 games, using the budget functions of `clock.js` exactly as `content.js` calls them.
   - Positions: the bench FENs plus the positions below. Our time starts at 60 s; the opponent replies in 0.3 s (not counted).
   - Report per preset:
     - max and p95 overrun of `elapsed - hard`, as a gate: no search over hard + 50 ms;
     - the time left after 60 of our moves, as a gate: never below 0;
     - the share of moves in deep mode;
     - the peak `memory.buffer.byteLength`.
   - Also run the classic preset at 10+0 and without a clock (`think(4000)`).
   - **Threaded build, `aggroThreads` 1 and 4** (Node or Chromium, as `bench-aggro-mt.js` does), bullet preset against the defaults. Report:
     - the time until the helpers start (the forcing-line phase now runs on deep moves before them);
     - nodes per second and depth at 1 s / 3 s hard;
     - the same overrun gate.
4. **Does it find more?**
   - Copy `tests/famous.epd` and the puzzle positions from AggroChess tag v4.6.1 (`tests/` in https://github.com/PhelRin/AggroChess, GPL-3.0; record the source in `NOTICE.txt` or a fixture README).
   - Run `think_clock(1000, 3000)`, a typical bullet budget, at defaults and with the bullet preset. Report solved counts, the share of moves flagged `sacrifice`, and the depth reached.
   - Then run the classic preset at `think(4000)`.
   - Numbers only. A "no gain" is reported, not hidden.
5. **Browser.** Run the jsdom/Playwright harness where it covers the panel: the buttons switch the label, a slider change shows "Custom", and the options reach every worker (fake-worker harness `_fakebg.js`). Mark Firefox / phone behaviour **unverified**.

## 5. Finish

- Version 2.0.8 in `manifest.json` and wherever the version is shown.
- A changelog entry in `docs/REFERENCE.md` with the measured numbers from §4 F.
- The settings reference rows for the five new settings and the two buttons.
- A short README paragraph in the AggroChess section: what deep mode is, why it never ran before 2.0.8, what the two presets set.
- In your final report:
  - every gate in §4 F with its number;
  - anything reverted and why;
  - what stayed unverified.
