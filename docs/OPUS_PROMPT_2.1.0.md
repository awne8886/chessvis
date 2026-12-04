# Task: ChessVision 2.1.x: the AggroChess "CV core" (measurement pipeline, faster search core, stronger search)

You are working on **ChessVision**, the Firefox (Manifest V2) extension in this repository (version 2.0.9). It runs
Stockfish 19 lite (WASM) and AggroChess 4.6.1 (Rust → WASM: plain, SIMD, and threaded on shared memory).

**Goal.** Make AggroChess faster per node and stronger per second on the owner's phone (Firefox Nightly for Android,
Dimensity 9500, WASM SIMD, optionally 4-7 threads) **without losing its Tal style**. Make every future engine change
measurable.

**Read first:** `docs/ENGINE_ROADMAP_2.1.md`. It has the measured profile, the ranked ideas and the reasons. This file
is the executable part.

**Releases** (stop after each one and report):

| Release | Phases | What |
| --- | --- | --- |
| 2.1.0 | P0-P2 | tooling, the module split, identical speed-ups |
| 2.1.1 | P3 | search Elo |
| 2.1.2 | P4 | the personality head |

P5-P7 need the owner's explicit "go".

**How to work:**
- Read every function before you change it.
- Measure before you claim anything. A measured "no gain" is a valid result: report it, keep the code behind its switch
  or drop it, and say which.
- One commit per task, named by its id (e.g. `2.1.0 P2.1: staged move picker`).
- Never trade the gates for speed.

---

## 1. Background (verified 2026-12-04; line numbers move, re-check them)

- **Signature:** depth 12 = **1 422 083 nodes**; depth 8 = 118 270, moves `e5g6 f3g5(book) e1g1 c1g5 c3e2 e4e5 f5d3 f6g4
  f4f5 d4d8`. A stable Rust 1.97 rebuild reproduces it, so the search is toolchain-independent. The shipped builds still
  use the pinned toolchains.
- **Profile** (SIMD, depth 13, deep mode off): `Searcher::search` 31.8%, `eval::compute` (the personality layer) 14.8%,
  `TranspositionTable::probe` 9.6%, `qsearch` 9.5%, `quiet_score` 5.6%, NNUE 9.8% in total, `play_unchecked` 3.4%.
- **Counters** (depth 13): each node that reaches move generation produces and scores 31.5 moves and looks at 11.85.
  86.2% of cutoffs come on the first move. 18.3% of those nodes have a TT move. TT hit rate 29.7%. 0.64 static evals
  per node.
- **Personality:** 29% of evaluations carry ≥ 100 cp of it, and the maximum seen is 2 122 cp, so no lazy-eval margin is
  safe.
- **Quiet scoring:** the in-loop `quiet_score` recomputation is **not** redundant. Caching it changed the nodes from
  3 205 280 to 3 153 347, because history updates during the loop.
- **Emulated TT prefetch** (a volatile load of the child bucket): identical nodes; timing inconclusive on x86.
- **Discarded partial iterations:** `search_position_inner` breaks on `stop && depth > 1` before reading the PV, so every
  stopped search discards its partial iteration. ChessVision stops searches constantly (delay mode, JSPI and stop-word
  stops, ponder stops, hard limits).
- **Knob loads:** about 100 tuning statics; 192 relaxed loads in `search.rs`; `noprune()` is a `OnceLock` read in the
  move loop.
- **History reset:** a fresh `Searcher` is made per move in the single-thread builds (history reset). The threaded
  build's `mt_scratch::acquire` zeroes 1.2 MB of `cont_hist` per helper per search.
- **Timing noise:** about ±10% run to run on a shared VM. Use the median of ≥ 5 interleaved runs, never one run.

## 2. Read first

- `README.md`, `chessvision-project-summary.md`, `docs/REFERENCE.md` (the 2.0.2-2.0.9 changelogs), and
  `docs/OPUS_PROMPT_2.0.4.md` §2 (the rules: binding unless §3 here overrides).
- `engine-src/aggrochess/README.md`, all of `src/lib.rs`, `src/mt.rs` and `src/nnue.rs`, and in `src/search.rs`:
  `TranspositionTable`, `Searcher` (`static_eval`, `check_time`, `score_moves`, `search`, `qsearch`), `aspiration` and
  `search_position_inner`. In `src/eval.rs`: `compute` and `personality`.
- `tools/build-aggrochess.sh`, `engine/NOTICE.txt`, `engine/aggro-worker.js`, `engine/aggro-mt-worker.js`, and the
  `tests/*` used by the gates: `engine-signature`, `aggro-options`, `aggro-mt-ponder`, `bench-engines.js`,
  `bench-presets.js`, `bench-solve.js`, `_aggro-wasm.js`.

## 3. Rules (override the older ones where they differ)

- Don't read `allowed-pages.txt`. Don't change `clock.js` divisors and floors, the human-like delays, the page
  interaction, or the Stockfish path (except P7).
- No new runtime dependencies and no build step for the extension. Manifest: the version only (P6 needs the owner's
  approval).
- Engine binaries only through `tools/build-aggrochess.sh` (pinned toolchains), byte-reproducible, with the sha256 in
  `engine/NOTICE.txt`.
- **Hard fork from P1 on.** The "line-neutral" rule and `upstream.diff` are retired. Record the fork point once in the
  engine README (upstream `4d7692e`, plus the last `upstream.diff` kept as `upstream-at-fork.diff`). Search identity is
  now proven by the gates, not by identical bytes.
- **Gate A: identical search** (refactors and pure speed-ups):
  * `tests/engine-signature.test.js` passes unchanged;
  * `node tests/bench-engines.js --diff OLD NEW` is identical (all 145 steps at clock steps 0.1 / 0.037 / 0.013 ms) for
    plain, SIMD, and threaded at 1 thread;
  * `tests/aggro-options.test.js` and `tests/aggro-mt-ponder.test.js` pass;
  * report nps as the median and spread of ≥ 5 interleaved runs (Node SIMD and Chromium `bench-aggro-chromium.js`).
- **Gate B: search or eval change.** Every one of these:
  * behind a `set_option` knob, the old behaviour one value away;
  * a native SPRT (P0.4): gainers `elo0=0 elo1=5` at STC, then LTC if the machine allows; simplifications and speed
    trades `elo0=-5 elo1=0`;
  * the **Tal gate**: sacrifices per game ≥ 90% of baseline's (`tools/tal-stats.js` on the SPRT PGNs), and the
    `bench-solve.js` count at the bullet budget not lower;
  * the time-safety gate: `bench-presets.js`, no search over hard + 50 ms.

  The new default is set only after all of these pass. A candidate that fails SPRT twice (after one fix) is dropped and
  reported with its numbers.
- **Tests:** `for t in tests/*.test.js; do node "$t" || exit 1; done` stays green. `node --check` every root script and
  engine wrapper. Add a test for every new pure function.
- Mark everything that needs real Firefox or the phone **unverified**. Add the Copy-debug-info fields the owner should
  read.

## 4. Tasks

### P0: Measurement pipeline (nothing else lands without it)
1. **P0.1 Native build** of the same crate:
   * cargo feature `native` and `src/bin/aggro_uci.rs`;
   * `web_clock.rs` gains `cfg(not(target_arch = "wasm32"))` shims: `std::time` for `js_now`, the bench LCG for
     `js_random`, a stdin-driven stop flag for `js_poll`;
   * the three WASM builds must stay **byte-identical** in this task (new files plus cfg-gated additions only; re-check
     sha256).
2. **P0.2 Determinism.** The native depth-8 and depth-12 signatures must equal the WASM ones. Suspect the LMR table's
   `f64::ln` (glibc vs the WASM libm) first: dump both tables. If they differ, a const table is allowed under gate A,
   with new binaries.
3. **P0.3 UCI:**
   * commands: `uci`, `isready`, `ucinewgame`, `position`, `go` (`wtime btime winc binc movetime depth nodes`),
     `stop`, `quit`;
   * `setoption Hash/Threads` plus every `set_option` name;
   * `go wtime ...` budgets **exactly** like ChessVision: port clock.js's AggroChess soft/hard rule and test the port
     against clock.js on 200 random clocks;
   * an option `CVStopAtSoft` emulates delay mode (an external stop at soft).
4. **P0.4 Tooling:**
   * `tools/sprt.sh`: fastchess and an opening book (UHO_Lichess_4852_v1 or 8moves_v3), both pinned by tag and sha256,
     downloaded into `.build/`. TC: STC 4+0.04 / LTC 16+0.16 on a 4-core machine (STC 8+0.08 / LTC 40+0.4 with ≥ 16
     cores). Hash 16, Threads 1, concurrency = cores, PGN out.
   * `tools/tal-stats.js`: sacrifices per game (lib.rs's `is_sacrifice` rule), average game length, decisive share.
   * `tools/profile-aggro.sh`: a named SIMD build (no wasm-opt, or wasm-opt `-g`), then `node --cpu-prof`, then a table
     of self time per function.
   * `tests/bench-nps.js`: N interleaved runs of two builds, median/IQR, and node-identity asserted.
   * A cargo feature `stats` with the counters of the roadmap §2.
5. **Gate:** an SPRT of baseline vs itself ends within ±5 Elo. Report the native/WASM nps ratio. Reproduce the roadmap's
   profile and counters (within noise) and record them in `docs/REFERENCE.md`.

### P1: Split the engine into modules (gate A, one module per commit)
1. **P1.0 (optional):** remove the panic location strings first (`-Zlocation-detail=none` or
   `panic = "immediate-abort"`, whichever the pinned toolchains support). Then code moves stop changing bytes. Gate A.
2. **P1.1:** move code **verbatim** into the layout of roadmap §5 (`board_util`, `search/{tt, history, knobs, sac, root,
   looks, swindle, smp}`, `eval/{hce, personality, endgame}`, `nnue/{simd_wasm, simd_x86}`, `options`). Change
   visibility only. Each file starts with a header comment: what it owns and its invariants. Gate A per commit; new
   sha256 in NOTICE.

### P2: Identical speed-ups (gate A each)
1. **P2.1 Staged move picker** (`search/movepick.rs`):
   * stages: TT move (`is_legal`) before any generation; good captures and queen promotions (MVV-LVA + `capt_hist`,
     with SEE at pick time, losers deferred); killers; counter; quiets generated and scored only when reached; bad
     captures; underpromotions;
   * qsearch gets the same structure with fewer stages;
   * reproduce today's order **exactly**: the same score function and the same tie order (generation order within a
     category);
   * keep the in-loop `quiet_score` as it is;
   * if some part cannot be made identical, keep that part as it is and report.
2. **P2.2 `SearchConfig`:**
   * snapshot the tuning atomics and `noprune` once per iteration into a plain struct on the `Searcher` (`TAL_MODE` per
     depth);
   * then const generics `search::<PV, DEEP>` / `qsearch::<DEEP>`, so the non-deep path has no deep-mode branches.
3. **P2.3 TT touch-prefetch:**
   * `tt.touch(child.hash())` right after a child board exists (main search and qsearch);
   * keep it only if Chromium shows a gain beyond the noise; otherwise leave it behind a `const` off and ask the owner
     to time it on the phone (a debug-info field).
4. **P2.4 Hot-path hygiene:**
   * no bounds checks where the indices are proven (`cont_hist`);
   * `ocb_scale` / `is_insufficient_material` / `is_ocb` work done once per `static_eval`;
   * no duplicated attack generation in `eval::compute(false)`.
5. **P2.5 Build:**
   * `+relaxed-simd` for the SIMD and threaded builds, with probe-selected fallback as for Stockfish;
   * `wasm-opt -O4 --converge`;
   * keep only measured gains.
6. **Gate:** the P2 nps gain for plain, SIMD and threaded (1 and 4 threads), with Node and Chromium numbers. **Release
   2.1.0** (version, changelog, NOTICE, READMEs, summary).

### P3: Search Elo (gate B each, in this order, each behind its own knob)
1. **P3.1 Partial iterations:**
   * a root-move list (score, previous score, PV, nodes per move);
   * a root move that completes a full-window search above alpha becomes the best move at once; a stop plays it;
   * keep `root_best_sb`, `LAST_SCORE`/`LAST_OBJ` and the Tal's-look / rescue / swindle passes consistent;
   * SPRT with `CVStopAtSoft` on and off.
2. **P3.2 Node-fraction time management:** scale soft by the best move's share of root nodes, on top of the stability
   and score-drop factors. Only where the engine owns its soft limit (`think_clock`, `think`); check which ChessVision
   paths use it.
3. **P3.3 Correction history:**
   * tables: pawn key; non-pawn key per colour; continuation (the previous 1-2 moves);
   * keys are multiply-xor hashes of bitboards;
   * update from `search_score − static_eval` where meaningful;
   * the corrected eval drives RFP, futility, NMP, razoring and `improving`; the TT keeps the raw eval;
   * persists through the game.
4. **P3.4 Persistent history:** keep the history, continuation, capture, counter (and corrhist) tables across the moves
   of a game, halved at each search start and reset at a new game or `clear_hash`. In the threaded build, per-slot
   tables and no zeroing per search.
5. **P3.5 TT layout:**
   * 3 × 10-byte entries per 32-byte cluster (16-bit key, ttPv bit) with replacement `depth − 8·age + 2·pv`;
   * the threaded build keeps relaxed atomics (torn entries are caught by `is_legal` and the bounds);
   * keep `store()`'s ponder rules (README "The shared table") intact.
6. **P3.6 Refinements, one SPRT each:** ttPv in LMR and pruning; qsearch TT move first + capture history; history
   pruning; singular double extension; ProbCut; threat-indexed history; pawn history; LMR cutoff count; 50-move eval
   scaling.
7. **Gate:** a summary table (Elo ± error, games, LLR, Tal stats per candidate). **Release 2.1.1.**

### P4: The personality "Tal head" (gate B + Tal gate)
1. **Dataset:** ≥ 50 M positions from native self-play (or the SPRT PGNs). Labels are
   `eval::personality(board)` with the engine colour = side to move and = the other side (two targets). They are free:
   no search needed.
2. **Train** (a script in `tools/`, trainer pinned): a second output layer per bucket on the frozen accumulator, two heads
   (engine to move / not to move), the same quantisation style as `out_w`. Report RMSE and the share of evaluations off
   by > 30 cp on held-out positions. If the share is > 10%, try one 32-unit hidden layer for the head and report both.
3. **Engine:**
   * `static_eval` uses the head when `set_option('tal_head 1')`;
   * `AGGRESSION` becomes a multiplier on the head's output;
   * the classical path stays for `tal_head 0` and for the cases that use `eval::evaluate` today.
4. **Gate:**
   * nps gain (expected about +15%);
   * SPRT at equal time against `tal_head 0`;
   * the Tal gate;
   * the solve bench at the bullet and the classic presets.

   **Release 2.1.2.**

### P5 (owner "go"): NNUE v2
* **Data:** native datagen at about 5 k soft nodes, random 8-ply openings, adjudication. Start at 300 M positions; scale
  to 1-2 B if the curves still improve.
* **Nets:** try 384, then 512, then 1024 hidden units, with 4-16 mirrored king buckets and Finny tables.
* **Gate:** each candidate must pass gate B **at equal WASM time** (include the nps loss).
* Remember 2.0.3: 6× the weights on 6.7 M positions lost 63-119 Elo. That was data starvation; don't repeat it.

### P6 (owner "go"; needs approval for `background.scripts`): split the JavaScript
* `background.js` → `bg/*.js` along its `// =====` sections; `content.js` → `content/*.js`; `settings.js` →
  `settings-schema.js` + `cv-engine.js` + `cv-ponder.js`. Classic scripts in one global scope, no build step.
* `tests/_fakebg.js` and `tests/_load.js` read the load order from `manifest.json`.
* **Proof of a pure move:** old and new loaded into two `vm` contexts give the same global names and the same
  whitespace-normalised function sources.

### P7 (owner "go"): "Tal-Fish" experiment
1. **Measure the gap first:** AggroChess vs Stockfish lite at a bullet budget in Node (a JavaScript match runner over
   both WASM engines, 200+ games).
2. **If the gap is large:**
   * a new export `tal_rank(len)`: per candidate move, AggroChess's root sacrifice bonus (the `sb` logic);
   * an engine mode "Tal-Fish": Stockfish MultiPV 4 with `UCI_ShowWDL`; play `argmax(sf + tal_bonus)` among the moves
     within a win-probability tolerance (setting, default 4%) of the best.
3. **Report:** Elo vs both engines, Tal stats, and the time per move. A new mode only; AggroChess and Stockfish stay as
   they are.

## 5. Finish (every release)
- The version in `manifest.json` and wherever it is shown.
- A `docs/REFERENCE.md` changelog with every gate's numbers.
- `engine/NOTICE.txt` sha256, the engine README (fork point, new modules, options), `README.md`, and
  `chessvision-project-summary.md`.
- **Final report:**
  * every gate with its numbers;
  * what was dropped or reverted and why;
  * what stays unverified on the phone and which debug-info fields show it.
