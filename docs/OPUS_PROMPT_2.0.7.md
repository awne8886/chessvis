# Task: ChessVision 2.0.7: a multi-threaded AggroChess on shared memory (main-search threads + shared-hash pondering)

You are working on **ChessVision**, the Firefox (Manifest V2) extension in this repository (version 2.0.6). It runs two local WebAssembly engines, Stockfish 19 lite and AggroChess 4.6.1, plus a pool of ponder workers that prepare replies while the opponent thinks.

Since 2.0.6, Stockfish uses several threads on Firefox Nightly with `dom.postMessage.sharedArrayBuffer.bypassCOOP_COEP.insecure.enabled = true`. That pref gives the extension's background page `SharedArrayBuffer` and shared `WebAssembly.Memory`; `CV.sabSupport` (`settings.js`) detects it, and `sfApplyThreads` (`background.js`) then switches to the Emscripten pthread build. AggroChess is still single-threaded on every browser.

**Goal:** use the same browser capability for AggroChess, in two parts:
1. **Part 1 (§4 A–C):** a threaded AggroChess build in which the main search on our move uses Lazy SMP helper threads, the way native AggroChess does.
2. **Part 2 (§4 D):** pondering on the same shared memory. The ponder instances and the main search share **one** transposition table, and ponder searches are stopped through a flag in shared memory instead of `Worker.terminate()`.

Finish with version **2.0.7**.

How to work:
- Read every function before you change it.
- Measure before and after where a task names something to measure. A measured "no gain" is a valid result: switch that part off by default (its `CV.*` constant), record the numbers and the reason, and keep the code.
- Commit in logical steps, one or more per task letter, as in 2.0.6.

---

## 1. Context

### 1.1 Target device and browser (owner)

- **Device:** phone, MediaTek Dimensity 9500, 8 cores (1 × 4.21 GHz, 3 × 3.5 GHz, 4 × 2.7 GHz, no efficiency cores), 12–16 GB RAM.
- **Browser:** Firefox Nightly 163 for Android, with the pref above.
- **Verified by the owner:** `sab.ok true` and `crossOriginIsolated false`; the threaded Stockfish runs with `threads 4`; `navigator.hardwareConcurrency` is 8.
- RAM is not the limit. The limit is wasm32's 4 GiB address space per memory, plus what Firefox agrees to reserve for a shared memory's declared maximum (§4 B.2).

### 1.2 What AggroChess already has

The engine source (AggroChess 4.6.1, upstream `https://github.com/PhelRin/AggroChess`, tag `v4.6.1`, commit `4d7692e9…`; upstream `main` is still 4.6.1 as of 21 Nov 2026) already has a native multi-threaded search:

- **Lazy SMP.** `engine-src/aggrochess/src/search.rs` ~2809–2840 starts `NUM_THREADS − 1` helper threads with `std::thread::Builder::new().stack_size(64 MiB).spawn(...)`. Each helper builds a `Searcher::new(tt, stop, nodes, false)` and runs `aspiration()` in its own iterative-deepening loop, starting at depth `1 + (t % 2)`. The main thread sets `stop` and joins them at ~2938–2940.
- **When the helpers start.** Only *after* the forcing lines are searched (`prime_forcing_lines`, comment at ~2809). The Tal look and the rescue look (`sub_search`, separate tables of `LOOK_TT_MB` 16 / `RESCUE_TT_MB` 64 MB) run on the main thread only.
- **A lock-free shared table.** `TranspositionTable` stores each entry as two `AtomicU64` (`key ^ data`), and `GLOBAL_TT: RwLock<Option<Arc<…>>>` holds it. The table age is 6 bits and is bumped by `tt.new_search()` on **every** `search_position` (~2662) and at ~3491. Replacement uses `old_depth − 8 × age_diff`.
- **Why it is single-threaded in the extension.** The web build targets `wasm32-unknown-unknown`, where `std::thread::spawn` is not supported, and the wrapper sets `NUM_THREADS` to 1.

### 1.3 How the extension runs AggroChess today (2.0.6)

**Builds and loading.**
- Two builds, `engine/aggrochess.wasm` and `engine/aggrochess-simd.wasm`, are produced by `tools/build-aggrochess.sh`: pinned Rust 1.100.0 and binaryen 132, byte-reproducible, with sha256 in `engine/NOTICE.txt`.
- The `.wasm` is compiled once in `background.js` (`aggroModuleFor`) and posted to every worker (`{type:'init', module}`).

**The worker (`engine/aggro-worker.js`).**
- It instantiates the module with the imports `env.js_now`, `env.js_random` and `env.js_poll`.
- With JSPI (`WebAssembly.Suspending` / `promising`), `js_poll` lets a `stop` message end a search. **Without JSPI (Firefox), a running search cannot be stopped.** A busy ponder worker is then terminated and replaced by a warm spare (`AGGRO_PONDER_RECYCLE`, `aggroStopRelease`, `ponderDrop`, `ponderFail`).

**Pondering** (`background.js` `runIdleJob`, `ponderClaim`, `ponderTopUp`, `ponderCancel`, `aggroHitTopUp`):
- 1–7 separate ponder workers (`aggroPonderWorkers`), each with its own hash (`aggroPonderHashMb`, 4–64 MB; the main worker uses 32 MB, set in `lib.rs` ~89).
- **Ranking:** a 12 ms `analyze_floor` after every legal opponent move.
- **Replies:** slices of 120–600 ms, then deepening passes.
- **Decisions:** `hit`, `late` and `miss`. For AggroChess, **`late` falls back to a normal main search from scratch**; "harvest" exists only for Stockfish.

**The temporary ponder-stats recorder** (`ponderstats.js`, `CV.PONDER_STATS`, 2.0.6 D) already records hit / late / miss, depths and timings per run key. Use it (§4 E).

### 1.4 Per-instance state in the crate

Once several instances share one linear memory, every Rust `static` is shared by all of them. Today these hold state that belongs to **one game or one search**:

| File | Static | Why it matters |
| --- | --- | --- |
| `lib.rs` | `IO` (`static mut` byte buffer), `LAST_INFO`, `GAME` (the position, history, book and sacrifice bookkeeping of the wrapper) | per game / per call |
| `lib.rs` 409–423 | `analyze` temporarily switches `search::SWINDLE` and `search::BEAUTIFUL_MATES` off and restores them | a 12 ms ranking scan on a ponder instance would switch them off for the main search |
| `web_clock.rs` | `LAST_NOW`, `NEXT_POLL` | per search |
| `eval.rs` | `ENGINE_COLOR`, `NOISE`, `NOISE_SEED`; check `AGGRESSION` and `KING_CLAMP` for per-search writes | per search |
| `search.rs` | `GAME_SACS`, `LAST_SCORE`, `LAST_OBJ`, `LAST_SAC_AGO`, `ROOT_FILTER`, `TAL_MODE` (flipped per depth: 2422, 2435, 2701, 2843–2847, 3042), `INF_CARRY`, `LAST_PV`, `LAST_SWINDLE` | per game or per search |
| `search.rs` | `GLOBAL_TT`, `TT_SIZE_MB`, `NUM_THREADS` | shared on purpose, but only the owner (§4 D) may resize or clear |
| `search.rs` | `PARENT_STOP`; `eval.rs` `PAWN_CACHE` | already `thread_local!` |

The roughly 60 other atomics in `search.rs` are tuning settings with the same value in every instance. They can stay shared. **Verify this list yourself** with a full audit of every `static`, `static mut`, `OnceLock` and `thread_local!` in all crate files, and every `.store(` to a static, before you change anything. The list above is a starting point, not proof.

---

## 2. Read first

- `README.md` (engines, pondering, the worker pool), `chessvision-project-summary.md`, and `docs/REFERENCE.md` (the 2.0.2–2.0.6 changelogs).
- `docs/OPUS_PROMPT_2.0.4.md` §2 (Rules), which stays binding unless §3 below overrides it, and `docs/OPUS_PROMPT_2.0.6.md` (the pattern this task follows for Stockfish).
- `engine-src/aggrochess/` all of it: `README.md`, `upstream.diff`, `build.rs`, `Cargo.toml`, every file in `src/`. Especially:
  - `search.rs`: `TranspositionTable`, `get_global_tt` / `clear_global_tt`, `Searcher`, `check_time`, `search_position` / `search_position_inner`, the Lazy SMP block, `sub_search`, `prime_forcing_lines`;
  - `lib.rs`: `with_game`, `think_limits_floor`, `analyze_floor`, `set_tt_mb`, `clear_hash`, `ponder_move`;
  - `web_clock.rs`.
- `tools/build-aggrochess.sh`, `tools/build-stockfish.sh` (how 2.0.6 added a threaded build), `tools/package.sh`.
- `engine/aggro-worker.js` all of it, and `engine/NOTICE.txt`.
- `background.js`, the whole AggroChess section and the ponder pool:
  - `spawnAggroWorker`, `aggroModuleFor`, `aggroGet`, `ensureAggro`, `engineIdleCheck`;
  - `runIdleJob`, `ponderClaim`, `ponderTopUp`, `aggroRelease`, `aggroStopRelease`, `ponderDrop`, `ponderFail`, `ponderStop`, `ponderCancel`;
  - `aggroIdle`, `aggroHitTopUp`, `analyzeAggroNow`, `aggroClear`;
  - the Stockfish counterparts `sfApplyThreads` and `sfSpawn` (the pattern to mirror);
  - the `aggroDebug` message and the `ps*` recorder functions.
- `settings.js`: DEFAULTS / LIMITS, `sanitize`, `fixRanges`, export / import, `CV.sabSupport`, `CV.sfThreadCount`, `CV.ponderWorkerCount`, `CV.createPonderState`, and every `CV.AGGRO_*` / `CV.PONDER_*` constant.
- `overlay.js`, the AggroChess options section and its note.
- `tests/*`, especially:
  - `_aggro-wasm.js`, `aggro-worker.test.js`, `engine-signature.test.js`, `bench-engines.js` (the `--diff` battery with the fake clock);
  - `bench-jspi.js`, `bench-threads.js` (the COOP/COEP Chromium harness);
  - `ponder-pool.test.js`, `background-sim.test.js`, `ponder-stats.test.js`, `notice.test.js`.

## 3. Rules for this version (overrides)

**Engine binaries.**
- They may change only through `tools/build-aggrochess.sh`.
- Every new shipped file is rebuilt reproducibly (two clean builds, identical bytes) and recorded with its sha256 and flags in `engine/NOTICE.txt`.
- **The two existing builds stay byte-identical** to the shipped `aggrochess.wasm` and `aggrochess-simd.wasm`. Put every crate change for the threaded build behind `cfg` (e.g. `#[cfg(target_feature = "atomics")]` or a cargo feature) so the non-threaded builds compile to the same bytes. Check this with the script's sha256 output.

**2.0.6 behaviour stays reachable.**
- `CV.AGGRO_MT = false` restores 2.0.6 exactly: no threaded build is loaded, and separate ponder workers are used as now.
- The new settings default to 2.0.6 behaviour: `aggroThreads` 1, and `aggroHashMb` 32 (= today's main table).
- `CV.AGGRO_SHARED_PONDER` (Part 2) gets the default your measurements support (§4 E).

**Fallbacks.** Any failure falls back silently to the 2.0.6 path and is remembered, like `sfDbg.threadedFailed`. Failures include: no SharedArrayBuffer, the shared memory cannot be created at any size, instantiation fails, a slot or helper does not start in time, or a stuck search. Copy debug info shows the reason. Release Firefox has no SharedArrayBuffer in extension pages and must keep working exactly as in 2.0.6.

**Never `terminate()` one instance of a shared memory.** A worker killed while it holds a lock in that memory (the allocator, `GAME`, `GLOBAL_TT`'s RwLock, any `Mutex`) deadlocks every other instance. In the threaded build:
- ponder cancellation uses only the stop flag (§4 B.4);
- recovery from a stuck or failed instance tears down the **whole** shared engine (every instance and the memory) and starts it again, or falls back to 2.0.6.

**Upstream logic stays unchanged.**
- The Lazy SMP helper loop body is upstream's: depth start `1 + t % 2`, `aspiration`, and the stop check.
- You may change only how helpers are started and joined, and their stack size (§4 A.4).

**No new runtime dependencies.** The build may add a pinned toolchain (§4 A.1).

**Checks.**
- Tests stay green: `for t in tests/*.test.js; do node "$t" || exit 1; done`.
- `node --check` passes on every root script and every engine wrapper.
- Every new pure JS function has tests.
- Mark anything that needs real Firefox or the phone as **unverified**. Node (which has `worker_threads`, `SharedArrayBuffer` and wasm threads) and Chromium/Playwright are available here; Firefox is not.

## 4. Tasks

### A. Part 1: a threaded AggroChess build

**A.1 Toolchain spike: decide with evidence, then build.**

**Requirements** the build must meet:
- **R1:** every JS worker that runs AggroChess code (the main search, each Lazy SMP helper, each ponder instance in Part 2) is a wasm instance on **one** shared `WebAssembly.Memory`, with its **own** stack and its own thread-local storage.
- **R2:** a ponder instance stays message-driven. It returns to its worker's event loop between calls (`position`, `think`, `analyze`, `clear`), exactly as `aggro-worker.js` does today.
- **R3:** Lazy SMP helpers start without the main search's worker returning to its event loop. So they must exist **before** the search: pre-started JS workers, parked inside wasm until there is work.
- **R4:** the allocator and the `std` synchronisation primitives are thread-safe in this build.

**Approaches to try, in this order:**

- **(a) `wasm32-unknown-unknown` with atomics** (the model of wasm-bindgen's threads and wasm-bindgen-rayon, without wasm-bindgen).
  - Toolchain: a **pinned nightly** (record the date) with `-Z build-std=std,panic_abort` and `-C target-feature=+atomics,+bulk-memory,+mutable-globals` (`+simd128` for the SIMD variant).
  - Link args: `--shared-memory --import-memory --max-memory=<bytes>`, plus exports of `__wasm_init_tls`, `__tls_size`, `__tls_align` and `__stack_pointer` (check which of these `rust-lld` accepts and what the output actually exports).
  - First check whether the pinned **stable** 1.100.0 can build this without `-Z build-std`; if it can, prefer it.
  - Each extra instance gets its stack and TLS by hand (A.3).
  - `std::thread::spawn` stays unsupported here, so the Lazy SMP helpers are started as in A.2.
- **(b) `wasm32-wasip1-threads`** (stable). `std::thread` works through a `wasi.thread-spawn` import and the `wasi_thread_start` export.
  - But a wasi thread lives only for the duration of `wasi_thread_start`, and wasi-libc's allocator and pthread code assume every thread came through `pthread_create`.
  - Use it only if the spike shows that R2 (message-driven ponder instances) works safely with it. Otherwise reject it and record why.

**The spike** is a minimal crate under `.build/`, not shipped. In Node with `worker_threads` it must show:
- 3 instances on one shared memory;
- each instance has its own stack and TLS (a `thread_local!` counter differs per instance);
- a parked helper wakes on `memory.atomic.notify`;
- a `Mutex` and `Vec` allocations work concurrently: 4 instances × 10⁵ alloc/free, no corruption, no deadlock.

Write the decision and its evidence into `engine-src/aggrochess/README.md`.

**A.2 Lazy SMP helpers without `std::thread`** (only under the threaded `cfg`; the native code path stays as upstream).
- Add an export `helper_main(slot) -> !` (never returns). The pre-started helper instance calls it once and then waits on a shared "search generation" (Condvar or futex).
- `search_position_inner` publishes a job where it now spawns helpers: board, hashes, sac params, `max_depth`, and the search's `stop` and `nodes`. It wakes `NUM_THREADS − 1` parked helpers.
- Where it now joins, it sets `stop` and waits until every helper has reported done (a counter plus a wait). Nothing may outlive the search.
- Helpers must see the same per-search state they see natively today (e.g. `TAL_MODE`, which the main thread flips per depth). See A.5.
- The number of helpers actually used is `min(aggroThreads − 1, parked helpers)`. A helper that is not parked is simply not used; the search never waits for one to start.

**A.3 Instance slots, stacks and TLS.**
- At init, the main instance allocates `N` slots, each holding a stack of `CV.AGGRO_SLOT_STACK_MB` (default **16 MiB**, the main thread's stack size from `build.rs`) and a TLS block of `__tls_size` / `__tls_align`. `N` = 1 + max helpers (6) + max ponder instances (7).
- It returns a slot table: addresses and sizes. It also places one 32-bit **stop flag per slot** in a `static` array, so the flags lie in the initial memory (§4 B.4).
- Another instance, started on slot `k`, sets `__stack_pointer` to the top of slot `k`'s stack and calls `__wasm_init_tls(slot_k_tls)` **before** any other export. Document the exact order.

**A.4 Stack size: measure it.**
- Fill every slot stack with a pattern (e.g. `0xA5`) at allocation. Run the deepest searches available: the bench positions of `tests/bench-engines.js` and `tests/bench-delay-mode.js`, plus long `think(5000)` calls on sharp positions and mate studies.
- Report the high-water mark for the main instance, a helper and a ponder instance.
- Keep 16 MiB if the deepest mark leaves at least **4× headroom**; otherwise raise to the next power of two and record why.
- Background: in wasm an overflow of this stack overwrites neighbouring memory silently (there is no guard page), so the size must cover the worst case. Stack size never changes search results while it is large enough. Upstream's native 64 MiB is not a wasm requirement.

**A.5 Per-instance state** (the audit from §1.4).
- Make game state and per-call state per instance: `thread_local!` or an explicit context.
- **Per-search state that Lazy SMP helpers read** (`TAL_MODE`, `NOISE`, `ENGINE_COLOR`, `SWINDLE` / `BEAUTIFUL_MATES` as the current search sees them, …) goes into a per-search context. That context is shared by `Arc` between a search's main thread and its helpers, so helpers see exactly what they see natively.
- `analyze`'s `SWINDLE` / `BEAUTIFUL_MATES` switch must affect only its own search.
- Keep every change under the threaded `cfg`, or show with the sha256 check that the non-threaded builds stay byte-identical.

**A.6 Build script.**
- `tools/build-aggrochess.sh --threaded` (and in the default run) also produces `engine/aggrochess-mt-simd.wasm` (threaded + SIMD), plus `engine/aggrochess-mt.wasm` only if a target browser without SIMD but with SharedArrayBuffer is plausible. Decide this and record why.
- The output goes through `wasm-opt` with `--enable-threads` and the existing feature set.
- The `--max-memory` value is chosen in B.2.
- Regenerate `upstream.diff` (`--upstream-diff`) and update `engine-src/aggrochess/README.md`: the target, the pinned toolchain, and the slot / helper design.

**A.7 Correctness at `Threads 1`.**
- The threaded build with `aggroThreads 1`, no helpers and no ponder instances must reproduce the bench signature: depth 8 = **118 270** nodes, depth 12 = **1 422 083** nodes, the same moves. Add this to `tests/engine-signature.test.js` (Node).
- Run `node tests/bench-engines.js --diff engine/aggrochess-simd.wasm engine/aggrochess-mt-simd.wasm`. The answers and the `js_now` / `js_random` call counts must be identical; `js_poll` counts may differ (B.4).
- If anything differs, find the cause before going on. Likely candidates: `HashMap` / `HashSet` iteration order under a different `RandomState` (book, `mate_probed`), or per-instance state that is not reset.

### B. Part 1: the JS runtime and `background.js`

**B.1 `engine/aggro-mt-worker.js`** (new). One script serves three roles, chosen by the init message: `main`, `helper` or `ponder`.

The init message is `{ type: 'init', module, memory, slot, role, ttMb }`. The worker then:
- instantiates the module with the shared `memory` and the imports (`env.js_now`, `env.js_random`, `env.js_poll` returning the slot's stop flag, plus whatever the chosen target needs);
- runs the slot set-up (A.3);
- answers `ready` with `interruptible: true` (stop through memory, B.4) and `mt: true`.

Per role:
- `main` runs the existing protocol (`position`, `think*`, `analyze*`, `ponderMove`, `clear`, `stop`).
- `helper` calls `helper_main(slot)` and never answers again.
- `ponder` runs the same protocol as `main` (Part 2).

Share the protocol code with `aggro-worker.js` where that is cheap, without changing `aggro-worker.js`'s behaviour. The 2.0.6 tests must still pass unchanged.

**B.2 Shared memory.**
- `background.js` creates `new WebAssembly.Memory({ initial, maximum, shared: true })`.
- Try `maximum` from a list (e.g. 2 GiB, 1 GiB, 512 MiB), largest first, down to the smallest that fits the configuration: hash + N × slot stack + the per-search tables in use (`LOOK_TT_MB` 16 + `RESCUE_TT_MB` 64 per searching instance at peak) + nets and heap.
- An imported memory's maximum must not exceed the module's declared maximum. Measure actual peak usage (B.6) and say which maximum the phone would get.
- The memory never shrinks, so cap `aggroHashMb` to what fits the chosen maximum.
- Background: the per-search look / rescue tables are allocated per search today. If many concurrent ponder searches make the peak large, reuse one per instance (cleared before each use, so results stay the same) and show that results are unchanged.

**B.3 Starting the engine.**
- Mirror `sfApplyThreads` and add `aggroApplyThreads`. The new setting `aggroThreads` has LIMITS `[1, 7, 1]`, default 1, and is capped like `CV.sfThreadCount` (at most `hardwareConcurrency − 1`; 1 without SharedArrayBuffer).
- The threaded build is used when `CV.AGGRO_MT` is true, `sfSab.ok` is true, and either `aggroThreads > 1` or `CV.AGGRO_SHARED_PONDER` is true.
- Candidate order: `aggrochess-mt-simd.wasm` (when `aggroSimdOk()` passes), then (if built) `aggrochess-mt.wasm`, then the 2.0.6 builds.
- `background.js` itself creates every worker: main, helpers, ponder instances. There are no nested workers, so R3 holds.
- The helpers are started together with the main instance and re-started when `aggroThreads` changes, while the engine is idle. Count them under `aggroDbg` (`mt: { file, maxMemory, slots, helpersParked, stackHighWater, failures }`).
- The lazy start-up and idle release of 2.0.4 apply to the whole shared engine (`CV.LAZY_ENGINES`, `CV.ENGINE_IDLE_MS`).
- New setting `aggroHashMb`: LIMITS `[16, 256, 16]` (or the cap from B.2), default 32. It is the main table, and in Part 2 the one shared table. Wire it through `sanitize`, export / import, the panel and the REFERENCE settings table.
- A change of `aggroHashMb` is applied only while no search runs, and clears the table.

**B.4 Stop through shared memory.**
- Under the threaded `cfg`, `web_clock::poll_stop` (or `check_time`) reads the instance's own stop flag with an atomic load, at the existing polling interval. There is no import call and no JSPI.
- `background.js` holds an `Int32Array` over the memory's buffer covering the flag array. That array lies in the initial memory, so a view made at start stays valid after the memory grows. `background.js` sets a flag with `Atomics.store` (no message round trip) and also sends the usual `{type:'stop'}` for bookkeeping.
- The background page must **never** call `Atomics.wait`; it runs on a window's main thread.
- The worker resets its flag before each search.
- **Measure** the stop latency (store → `bestmove` message) in Node and Chromium: the median and p95 for a ponder instance and for the main search with 4 helpers. Expected: a few ms, versus a full slice (or `terminate()`) without JSPI today.
- With the stop available, `aggroStopRelease` keeps stopped AggroChess instances warm in the threaded build, exactly as JSPI workers are kept warm now.

**B.5 Overlap with pondering.** As for Stockfish in 2.0.6 (`CV.SF_MAIN_WAIT_STOP_MS`): on a `late` / `miss`, check whether the main search should wait for the ponder instances to report stopped before it starts its helpers. With a stop that takes microseconds this is probably moot. Measure it, add `CV.AGGRO_MAIN_WAIT_STOP_MS` only if it helps, and record the numbers.

**B.6 Measure Part 1** in Node, and in Chromium if the numbers differ.
- **Nodes per second** and **time to depth 14 / 16 / 18** at `aggroThreads` 1 / 2 / 4 / 7, threaded SIMD vs the 2.0.6 SIMD build. Use the 10 middlegame positions of `tests/bench-delay-mode.js`, an empty hash before each, and medians.
- **Depth reached** at `think` 300 / 1000 / 2500 ms with 1 vs 4 threads. The serial forcing-lines phase runs before the helpers, so short searches gain little; report where the gain starts.
- **Memory:** the shared memory's size after a 2.5 s search with 4 threads at `aggroHashMb` 32 / 64 / 128 / 256, and the stack high-water marks from A.4.
- The container has 4 cores and the phone has 8: say which numbers are oversubscribed.

### C. Part 1: panel, docs, packaging

- **Panel** (AggroChess options):
  - a "Search threads" slider (`aggroThreads`) and a "Search hash" slider (`aggroHashMb`);
  - a note in the style of the Stockfish one: needs SharedArrayBuffer (release Firefox has none in extension pages; Firefox Nightly with `dom.postMessage.sharedArrayBuffer.bypassCOOP_COEP.insecure.enabled` does), otherwise it stays at 1; the threads search on our turn, when the ponder workers are idle;
  - Copy debug info shows the `mt` block.
- **Packaging:** `tools/package.sh` includes the new `.wasm` file(s) and `aggro-mt-worker.js`. `--lean` keeps them, as it keeps the threaded Stockfish builds. Update the zip checks and the lean test in `background-sim.test.js`.
- **`engine/NOTICE.txt`:** sha256, source, toolchain and flags of each new file. `tests/notice.test.js` must pass.

### D. Part 2: shared-hash pondering on the same memory

The aim: the work done while pondering is no longer lost on a `late` (and partly on a `miss`). A late reply becomes almost as good as a hit, ponder instances never need to be terminated, and one table replaces 1 + N tables.

**D.1 Ponder instances on the shared memory.** When `CV.AGGRO_SHARED_PONDER` is true and the threaded engine is active:
- AggroChess ponder workers are `aggro-mt-worker.js` instances with `role: 'ponder'` on their own slots, on the same memory as the main instance.
- The ponder pool's logic stays as it is: queues, tokens, `ponderClaim`, deepening plans, warm spares, recycling (now always possible, B.4), and `ponderGen` / `clear` on a new game.
- Spares are slots already started and warmed. Warming a slot must not touch the shared table: use a private warm-up or `think_depth(1)` on a dedicated scratch table, then reset per-instance state only.
- `aggroPonderHashMb` is not used in this mode; say so in the panel note.

**D.2 One table, one owner.**
- Every instance probes and stores in the same `GLOBAL_TT`. The **main** instance owns it: only the main instance may create, resize (`set_tt_mb`) or clear it (`clear_hash` on a new game). A ponder instance's `clear` resets only its own per-game state.
- **Table age:** today every `search_position` bumps the 6-bit age. With dozens of ponder slices per opponent move the age would wrap within one move, and the replacement rule (`old_depth − 8 × age_diff`) would evict the main tree. So in shared mode, only the main search's start bumps the age (once per our move); ponder searches store with the current age and never bump it. Analyse `store()`'s "keep the deeper entry unless … same age" rule under this scheme and write the result down.
- **Ranking scans** (`analyze_floor`, 12 ms each, every legal opponent move) store mostly shallow entries. Measure whether they should use the shared table or a small private one (lookups only, or no stores). Decide by the late / miss numbers in D.4.

**D.3 Using the shared table on the decision.**
- **`hit`:** as now, the prepared reply is played. `aggroHitTopUp` now continues on a table that already holds the ponder tree. Record whether the top-up gets deeper than in 2.0.6.
- **`late`:** stop all ponder instances (flags) and start the main search on that position as now. It finds the ponder entries in the table.
  - Record the main search's depth at its first `info` and at the end, against 2.0.6 (late = from scratch).
  - Optional, only if measured better: an AggroChess "harvest". If the ponder instance searching exactly that move has completed depth ≥ `CV.AGGRO_PARTIAL_MIN_DEPTH`, use its last completed result, as Stockfish does with `SF_HARVEST_MS`. A search stopped through the flag already returns its last completed depth.
- **`miss`:** as now. Any gain comes from transpositions; measure it, do not assume it.

**D.4 Measure Part 2.** Write a deterministic bench, `tests/bench-aggro-shared.js`:
- **Late:** for 20 middlegame positions after our move, ponder the opponent's best move's reply position on a ponder instance for P ms (P = 300 / 1000 / 2000), stop it, then run the main search for T ms (T = 300 / 1000). Compare depth reached and time to the depth the ponder instance had reached: shared table vs 2.0.6 (separate tables, main from scratch).
- **Miss:** the same, but the main search runs on a different opponent move that was ponder-scanned only.
- **Isolation:** a fixed-depth `think_depth` on the main instance, with a private table (test-only switch), while a ponder instance runs `analyze` loops on another position with its own private table. The result must equal the solo result node for node. This proves the per-instance state of A.5.
- **Stop:** with 7 ponder instances busy, a `late` → main `go`: the time from the opponent's move to the main search start, against 2.0.6 (where Firefox without JSPI terminates and replaces workers). Count the kills: there must be none in shared mode.
- **Memory:** one table of `aggroHashMb` (32 / 64 / 128 / 256) against 2.0.6's 32 + N × `aggroPonderHashMb`, at N = 4 and 7.

Set `CV.AGGRO_SHARED_PONDER`'s default from these numbers: true if late depth or stop latency improves measurably with no worse miss result; otherwise false, with the numbers recorded.

### E. The ponder-stats recorder

- Add to the run key: `mt` (threaded AggroChess active), `aggroThreads` effective, shared ponder on / off, and `aggroHashMb`.
- Add to the per-move record, if not already there for AggroChess: the main-search depth on a `late` / `miss`, and the first-`info` depth.
- Update `ponderstats.js`'s summary so shared vs separate pondering appear as separate rows.
- Extend `tests/ponder-stats.test.js` (round-trip and grouping). The recorder must still never change behaviour (the existing on/off test).

## 5. Done when

- [ ] The toolchain decision is recorded with the spike's evidence. The threaded build(s) are built reproducibly by `tools/build-aggrochess.sh`; the two 2.0.6 builds are byte-identical; NOTICE is updated.
- [ ] At `aggroThreads 1` the threaded build reproduces the depth 8 / 12 signature and the `--diff` battery (answers + `js_now` / `js_random` counts).
- [ ] Lazy SMP helpers run as pre-started parked instances; the stack high-water marks are measured and the stack size is decided; nps, time to depth and depth at 300 / 1000 / 2500 ms are recorded for 1 / 2 / 4 / 7 threads.
- [ ] The stop through shared memory is measured (median / p95). No instance of a shared engine is ever terminated alone; a stuck engine is torn down as a whole or falls back to 2.0.6.
- [ ] Shared-hash pondering: one table owned by the main instance, the age bumped only by the main search, per-instance state proven isolated. Late / miss / stop / memory numbers are recorded, and `CV.AGGRO_SHARED_PONDER`'s default is chosen from them.
- [ ] `aggroThreads` and `aggroHashMb` are in settings, export / import, the panel and REFERENCE. `CV.AGGRO_MT = false` gives 2.0.6 exactly (tested in `background-sim.test.js`: the same moves and timings).
- [ ] Version 2.0.7 in `manifest.json`, the README and REFERENCE, with a changelog entry listing every measured number and everything **unverified**:
  - the threaded AggroChess on Firefox Nightly for Android;
  - the shared memory maximum Firefox grants there;
  - real stop latency and pondering on the phone.
- [ ] All tests green; `node --check` clean; `tools/package.sh` and `tools/package.sh --lean` pass their zip checks.

## 6. Report back

- The toolchain decision and why; anything from §4 not done, and why.
- The measured numbers: threads, stack, memory, stop latency, late / miss / hit top-up.
- **Exact owner steps on the phone:**
  1. Check that Copy debug info shows `aggro.mt.file = engine/aggrochess-mt-simd.wasm`, `helpersParked = aggroThreads − 1`, `maxMemory`, and no `failures`.
  2. **Run 1:** `CV.AGGRO_SHARED_PONDER` as shipped, `aggroThreads` 4, `aggroPonderWorkers` 4, `aggroHashMb` 128, ponder stats reset, about 50 games of one time control.
  3. **Run 2:** the same with `aggroThreads` 1, to separate the threads' effect from the shared table's.
  4. Export the ponder stats once at the end.
