# Task: ChessVision 2.1.0: split the code base into smaller files (no behaviour change)

You are working on **ChessVision**, the Firefox (Manifest V2) extension in this repository (version 2.0.9).

**Goal.** Split the largest files into smaller ones, so a person or a model can read only what a task needs. Nothing
the user or the engine does may change.

| File | Lines | Problem |
| --- | --- | --- |
| `engine-src/aggrochess/src/search.rs` | 4 491 | `search_position_inner` alone is ~1 160 lines; ~100 tuning statics |
| `background.js` | 2 571 | Stockfish, AggroChess, threaded AggroChess, ponder pool, engine lifetime, saved games and messages in one scope |
| `engine-src/aggrochess/src/eval.rs` | 1 398 | |
| `content.js` | 1 121 | |
| `settings.js` | 963 | |
| `engine-src/aggrochess/src/lib.rs` | 761 | |

Target: files of about 150-600 lines, each starting with a header comment that says what it owns and its invariants.
Finish with version **2.1.0**.

**This task is only the split. Out of scope:**
- engine speed or strength changes;
- new settings, UI, messages or tests of new behaviour;
- renames of anything public;
- formatting passes;
- dependency changes;
- anything from `docs/ENGINE_ROADMAP_2.1.md` other than the reason for the split (its §5).

If you find a bug, report it; do not fix it here.

How to work:
- Read every function before you move it.
- **Move code verbatim.** Only these edits are allowed:
  * `mod` / `use` lines and `pub use` re-exports, and visibility (`pub(crate)`, `pub(super)`);
  * new file header comments;
  * the script lists in `manifest.json` and in the test / tool harnesses (§3);
  * in F3 only, the extraction of functions out of `search_position_inner`.
- One commit per carved-out module or file, named `2.1.0 F<n>: <what moved>`. Every commit builds and passes its gate,
  so history stays bisectable. Use `git mv` for the biggest remaining piece of each file, so `git log --follow` keeps its
  history.

---

## 1. Read first
- `README.md`, `chessvision-project-summary.md`, `docs/REFERENCE.md` (2.0.7-2.0.9 changelogs), and
  `docs/OPUS_PROMPT_2.0.4.md` §2 (the rules: binding unless §2 here overrides).
- `engine-src/aggrochess/README.md`, especially "Line-neutral" and "Per-instance and per-search state". Then
  `tools/build-aggrochess.sh` and `engine/NOTICE.txt`.
- Every file you split, in full.
- The harnesses that name files:
  * `tests/_fakebg.js` (line ~289, the background list);
  * `tests/_load.js` (the pure-module list);
  * `tests/bench-content.js` and `tests/smoke-board.js` (`SCRIPTS`);
  * `tests/background-sim.test.js` (~533 reads `background.js`; ~750 loads the 2.0.4-era files from commit `2d6b74b`);
  * `tests/sf-wrapper.test.js` (~70 reads `background.js`);
  * `tests/bench-hittest.js`;
  * `tools/package.sh` (~84 reads `background.js` to find the engine files).

## 2. Rules (override the older ones where they differ)
- Don't read `allowed-pages.txt`.
- **Manifest:** only the `version` and the file lists `background.scripts` and `content_scripts[0].js` change. The owner
  asked for this split, which needs them. No permission, CSP, match pattern or other key changes.
- No new runtime dependencies and no build step for the extension. Dev-only tools may be installed on demand into
  `.build/`, pinned by version, as jsdom is for `bench-content.js`. They are never packaged.
- Do not rename anything public:
  * `CV.*` keys, settings and storage keys;
  * message `type`s, port names, worker message fields;
  * the WASM exports and imports;
  * `#[no_mangle]` names;
  * the paths other files `use` (re-export instead).
- **The engine becomes a hard fork here.**
  * Retire the "line-neutral" rule: the single-thread builds embed panic locations (file:line:col), so moving code
    changes their bytes. That is the **only** expected reason for new bytes.
  * Freeze `upstream.diff` as the record of the changes against upstream at 2.0.9.
  * Make `--upstream-diff` in `tools/build-aggrochess.sh` stop with a message that it was retired in 2.1.0.
  * Say all this in the engine README and in NOTICE.
- Engine binaries are rebuilt only with `tools/build-aggrochess.sh` (pinned toolchains). The build must be
  byte-reproducible: two clean builds give the same files. Record the new sha256 in `engine/NOTICE.txt`.

**Gate R** (every Rust commit):
- `tests/engine-signature.test.js` passes unchanged: depth 8 = 118 270 nodes and the same moves; depth 12 =
  1 422 083.
- `node tests/bench-engines.js --diff <2.0.9 build> <new build>` is identical: all 145 steps at clock steps
  0.1 / 0.037 / 0.013 ms, answers **and** `js_now` / `js_random` call counts. Run it for plain, SIMD, and threaded at
  1 thread.
- `tests/aggro-options.test.js` and `tests/aggro-mt-ponder.test.js` pass.
- `cargo build` gives no new warnings.
- Speed is not worse:
  * method: the median of 7 interleaved runs of old vs new, SIMD build, depth 13 on the 10 bench FENs, deep mode off
    (`deep_min_ms 60000`, as in the signature);
  * reason for so many runs: this kind of VM is noisy, ±10% run to run;
  * threshold: a median more than 3% slower must be explained or undone, usually a lost inlining across modules
    (`#[inline]` on the moved function fixes it);
  * keep the bench script under `.build/`; it is not committed.

**Gate J** (every JavaScript commit):
- `for t in tests/*.test.js; do node "$t" || exit 1; done` is green.
- `node --check` passes on every script in the manifest lists and both engine wrappers.
- `tools/split-check.js` (F4.1) passes against the 2.0.9 commit.
- `tools/package.sh` and `tools/package.sh --lean` still build and pass their own check.
- `tests/bench-content.js` / `tests/smoke-board.js` run with jsdom where it can be installed; report it if not.

## 3. Tasks

### F0. Baselines (no commit)
Record the following and paste them into the final report:
- the signature output;
- the `bench-engines.js` battery outputs of the three 2.0.9 binaries (keep copies of the binaries in `.build/baseline/`);
- the 7-run nps median of the SIMD build;
- the test list output.

### F1. `search.rs` → `src/search/`
1. `git mv src/search.rs src/search/mod.rs` (a commit with no other change; gate R must already pass).
2. Carve out one module per commit (names are a guide, the seams are yours):

   | Module | Contents |
   | --- | --- |
   | `tt.rs` | `TTEntry`, `TranspositionTable`, `GLOBAL_TT`, `get_global_tt`, `clear_global_tt`, `score_to_tt` / `score_from_tt`, `pack_move` / `unpack_move`, `zeroed_vec` |
   | `moves.rs` | `is_capture`, `captured_piece`, `is_castle`, `attackers_to`, `quiet_gives_check`, `king_flights`, `king_trapped`, `mate_threat`, `piece_attacks`, `attack_units`, `all_moves` |
   | `see.rs` | `see_ge`, `see` |
   | `sac.rs` | `SacParams`, `sac_params_for`, `chain_bonus`, `leaves_material*`, `hangs_material`, `tal_candidates*`, `rescue_candidates`, and the sacrifice statics |
   | `knobs.rs` | the remaining tuning statics, keeping every doc comment and `cfg` / `cfg_attr` attribute exactly; plus `noprune`, `deep`, `tal_mode`, `net_always`, `minor_ending`, `lone_piece` |
   | `movelist.rs` | `MoveList`, `StackEntry` |
   | `alphabeta.rs` | `impl Searcher { fn search }` |
   | `qsearch.rs` | `impl Searcher { fn qsearch }` |
   | `ordering.rs` | `score_moves`, `quiet_score`, `update_*_stats`, `update_pv` |
   | `looks.rs` | `sub_search`, `rescue_one`, `PARENT_STOP` / `parent_stop`, `prime_forcing_lines`, and the `PRIME*` statics |
   | `driver.rs` | `search_position`, `search_position_inner`, `iterative_deepening`, `aspiration`, `carry_beats`, `format_score`, `pv_string`, `INF_CARRY`, `LAST_PV`, `Limits` |
   | `swindle.rs` | `swindle_pick` and its statics |
   | `node_searcher.rs` | `NodeSearcher` |
   | `mt_scratch.rs` | `mt_scratch` (`cfg(target_feature = "atomics")`) |
   | `eval_dump.rs` | the `EVAL_DUMP*` dev diagnostics |

3. **Keep the `Searcher` struct (and `impl` blocks that need its private fields) defined in `search/mod.rs`.** Child
   modules see their ancestors' private items, so no field visibility has to change.
4. `mod.rs` re-exports (`pub use`) everything other files reach as `crate::search::X` (lib.rs, mt.rs, book.rs,
   matesearch.rs, eval.rs, nnue.rs), so none of those files needs a path change.
5. `macro_rules! out` is defined in lib.rs before the `mod` lines. Keep the `mod` order so it stays visible.
6. Do not split `Searcher::search` or `qsearch` themselves: they are the hot path.

### F2. `eval.rs` → `src/eval/`, and `lib.rs`
1. `src/eval/`:

   | Module | Contents |
   | --- | --- |
   | `mod.rs` | the statics, `evaluate`, `personality`, `personality_active`, `noise`, `compute`, `Ctx` |
   | `tables.rs` | material, PST, king-safety constants |
   | `bits.rs` | bitboard helpers |
   | `pawns.rs` | `PawnEntry`, `PAWN_CACHE`, `pawn_structure` |
   | `king.rs` | `king_danger`, `king_zone`, `scale_factor` |
   | `endgame.rs` | `ocb_scale`, `buried_bishop`, fortresses, `dead_bishop_adj`, stalemate box, `unit_moves` / `unit_blockers` |

   The `#[cfg(test)] mod tests` goes with what it tests.
2. `lib.rs`: move the 2.0.8 run-time option exports (`set_option`, `get_option`, `reset_options`, `list_options` and
   their tables) to `src/options.rs`, and the position / game bookkeeping to `src/game.rs` if that brings `lib.rs` under
   ~450 lines. The exports keep their names (`#[no_mangle]` is global).
3. Leave `nnue.rs`, `mt.rs`, `book.rs`, `matesearch.rs` and `web_clock.rs` as they are (all ≤ ~710 lines).
4. Rebuild all three binaries (gate R), reproduce them byte for byte with a second clean build, and update NOTICE,
   `tests/notice.test.js` expectations and the engine README.

### F3. `search_position_inner` (optional, gate R, one extraction per commit)
1. Extract its phases into private functions in `driver.rs` or `looks.rs`: set-up and limits; forcing-line priming and
   the rescue / Tal's-look candidate checks; helper start; the iteration loop; Tal's look; the rescue look; the
   swindle; the helper vote.
2. Pass state explicitly; a small `struct` is fine for the shared locals.
3. Skip a phase if its extraction needs anything other than moving code and passing state. Report which phases stayed
   and why.

### F4. The JavaScript split
1. **`tools/split-check.js <base-ref>`** (a dev tool, committed; uses `acorn` pinned and installed on demand into
   `.build/`). For each old file (from `git show <base-ref>:<file>`) and the new files that replace it:
   * every top-level statement of the old file appears **exactly once** in the new files, compared as source text with
     whitespace and comments normalised;
   * nothing else is added except comments;
   * non-hoisted top-level statements (`let` / `const` / `var` / `class` / expression statements) keep their relative
     order, except for statements named in an allowlist in the tool, each with its reason.

   For the background scripts, also load old and new into two `vm` contexts with `_fakebg.js`'s fake browser API, then
   compare:
   * the global names;
   * every function's whitespace-normalised `toString()`;
   * the sequence of `addListener` calls.
2. **One source for load order:** a small `tools/script-lists.js` reads `background.scripts` and
   `content_scripts[0].js` from `manifest.json`. These use it:
   * `tests/_fakebg.js` (with `opts.root`, it reads **that** root's manifest; `background-sim.test.js` ~750 writes
     `2d6b74b`'s manifest into its temp root);
   * `tests/bench-content.js`, `tests/smoke-board.js`, `tools/package.sh`;
   * the tests that read `background.js` as text: they read the concatenation of the background list instead.
   `tests/_load.js` gets the new pure-module files.
3. **`background.js` → `bg/*.js`**, split along its existing `// =====` and `// ----` sections (2.0.9 line numbers):

   | New file | Section |
   | --- | --- |
   | `bg/stockfish.js` | Stockfish (UCI, WebAssembly with asm.js fallback), 4-487 |
   | `bg/hit-topup.js` | Ponder-hit top-up and the 2.0.9 Hybrid "Sound Tal" check, 488-584 |
   | `bg/icons.js` | Icon download, 585-600 |
   | `bg/aggro.js` | AggroChess, 601-806 |
   | `bg/aggro-mt.js` | Threaded AggroChess, 807-1190 |
   | `bg/lifetime.js` | Engine lifetime, 1191-1283 |
   | `bg/ponder-status.js` | Ponder status pushed to the tab, 1284-1344 |
   | `bg/ponder-job.js` | pondering: the idle job, 1345-1438 |
   | `bg/ponder-pool.js` | the ponder worker pool, 1439-1907 (split again at a natural seam if it stays over ~600 lines) |
   | `bg/ponder-sf.js` | Stockfish pondering, 1908-2174 |
   | `bg/pages.js` | Allowed pages, 2175-2189 (move the code; don't open the text file it reads) |
   | `bg/games.js` | Saved games, 2190-2302 |
   | `bg/stats-recorder.js` | Ponder stats recorder, 2303-2511 |
   | `bg/messages.js` | Messaging, 2512-end |
   | `bg/main.js` | the load-time statements (see below) |

   All are classic scripts in one global scope (no `import` / `export`). **Load-time hazards:** a function declaration
   is hoisted only within its own file, and a top-level `let` / `const` is unusable before its file has run. So code
   that *runs at load* (listener registration, timers, `init*()` calls, probes such as `sfRelaxedOk`) may only use
   files listed before it. Put the listener registration and start-up calls in the last file (`bg/main.js`), and record
   every such move in split-check's allowlist.
4. **`content.js` → `content/*.js`** along its natural seams (board reading / tracker glue, move playing, the panel
   bridge, pondering requests, start-up last).
5. **`settings.js`:**
   * `settings.js` keeps the schema: `DEFAULTS`, `LIMITS`, `ENUMS`, `sanitize`, `fixRanges`, import / export and the
     constants;
   * the pure helpers move to `settings-engine.js` (the `sf*` / `aggro*` / clock-budget helpers) and
     `settings-ponder.js` (`createPonderState`, ponder plans, ranking helpers);
   * each new file attaches to `CV` and keeps the `module.exports` guard;
   * add the new files to every list (manifest, `_load.js`, harnesses), right after `settings.js`.
6. Leave `overlay.js` (557) and the other files under ~600 lines alone.

### F5. Finish
- Version 2.1.0 in `manifest.json` and wherever the version is shown.
- `docs/REFERENCE.md`, 2.1.0 changelog:
  * a module map (old place → new file);
  * every gate with its numbers (F0 vs final: signature, battery identity, nps medians);
  * the retired rules (line-neutral, `upstream.diff`) and why.
- `README.md` and `engine-src/aggrochess/README.md`: a "Where things are" map.
- `chessvision-project-summary.md`: what was done, and the new rule for the next model ("keep files under ~600 lines;
  a new concern gets a new file and a manifest / harness list entry").
- **Final report:**
  * each gate's result;
  * anything left in place, and why;
  * what needs real Firefox: the extension loading from the new file lists on Desktop and Android, and the first
    move after start.
