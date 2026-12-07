# AggroChess 4.6.1 for the web (ChessVision build source)

The source of `engine/aggrochess.wasm`, `engine/aggrochess-simd.wasm` and (2.0.7) `engine/aggrochess-mt-simd.wasm` (2.0.8: plus the run-time options, below). It is **not** loaded at runtime; it is here so
the shipped binaries can be rebuilt and changed reproducibly (`tools/build-aggrochess.sh`).

AggroChess is by Rinarto Gibson, GPL-3.0 (`LICENSE`): <https://github.com/PhelRin/AggroChess>.

## Where the files come from

| File | Origin |
| --- | --- |
| `src/search.rs`, `src/eval.rs`, `src/nnue.rs`, `src/book.rs`, `src/matesearch.rs`, `aggro-ocb.nnue`, `LICENSE` | AggroChess **v4.6.1**, commit `4d7692e955b677e7b3f6ec7a457598c2311685fe` (tag `v4.6.1`), with the changes listed in `upstream.diff` |
| `aggro.nnue` | **B50** (ChessVision 2.0.10), a retrained version of v4.6.1's net in the same format (401,960 bytes). It is the weight-by-weight average 0.5 × gen2 + 0.5 × L1: gen2 is v4.6.1's net trained further on AggroChess self-play, L1 is gen2 trained further on Leela Chess Zero training data. Data behind it: 110,049,336 AggroChess self-play positions + 330,474,198 Leela positions. sha256 `0c13e865d323ab2d92a5a63f5ce67b5d827f1cd62ed52438ec3c9aca357a00a2`. Leela data licence and credit: [`NOTICE_LEELA_DATA.txt`](NOTICE_LEELA_DATA.txt); how it was trained and tested: [`nnue-training/`](../../nnue-training/) |
| `src/lib.rs`, `src/web_clock.rs`, `Cargo.toml`, `build.rs` | the web wrapper, **reconstructed** for ChessVision 2.0.2 (see below) |
| `src/mt.rs` | ChessVision 2.0.7: the threaded build's runtime (slots, Lazy SMP helpers, stop words, the shared table's owner) |
| `Cargo.lock` | AggroChess v4.6.1's lock file (cozy-chess 0.3.4, polyglot-book-rs 0.1.0), package renamed |

`upstream.diff` lists every change against the upstream files (regenerate it with
`tools/build-aggrochess.sh --upstream-diff`). In short:

* **web shims** (as in the original web package): the clock (`std::time::Instant`) and the random seeds of the opening
  book come from JavaScript (`env.js_now`, `env.js_random`, `src/web_clock.rs`);
* **ChessVision patch** (since 1.7.9, `engine/aggrochess-4.6.1-chessvision.patch` until 2.0.0): the clock and the stop
  flag are polled every 256 nodes instead of 1024; the exports `think_depth` and `set_tt_mb`;
* **2.0.2**: the bench export `last_info`; the speed changes described in `docs/REFERENCE.md` (2.0.2 changelog);
* **2.0.8**: the run-time option exports (`lib.rs` only, below);
* **2.0.9**: speed changes that keep every search the same in all builds (lazy NNUE accumulator updates, an
  uninitialised move list), the `push_move` export, and the threaded build's Layout v2 / slot-0 ponder / parallel
  sub-searches (below, "2.0.9").
* **2.0.10**: `aggro.nnue` is the B50 net (table above); no source change. Every search changes with the net (the
  depth-8 signature is 98 702 nodes, `tests/engine-signature.test.js`).

## Run-time options (2.0.8)

`src/lib.rs` (ChessVision's own file; appended at its end, so no other line and no panic location moved) exports:

| Export | Input (I/O buffer) | Answer |
| --- | --- | --- |
| `set_option(len)` | `"<name> <value>"` | 1 applied, 0 unknown name / closed developer knob / value that does not parse (nothing changes) |
| `get_option(len)` | `"<name>"` | the value, `i32::MIN` for an unknown name; also `deep` (1: this instance's last search ran in deep mode) and `aggro_dev` |
| `reset_options()` | - | every value back to the compiled-in default; the developer knobs closed |
| `list_options()` | - | `"name=value ..."`: the five options and every developer knob that differs from its default |

The five options (name, static in `search.rs`, clamp, compiled-in default): `deep_min_ms` (`DEEP_MIN_MS`, 0-60000,
4000), `tal_look_min_ms` (`TAL_LOOK_MIN_MS`, 0-60000, 4000), `pressure_start` (`PRESSURE_START`, 1-200, 20),
`after_sac_bonus` (`AFTER_SAC_BONUS`, -1-1000, 60), `rescue_tt_mb` (`RESCUE_TT_MB`, 1-256, 64). **No compiled-in
default changed**: with no option set every build answers exactly like 2.0.7 (`node tests/bench-engines.js --diff`, all
145 steps at clock steps 0.1 / 0.037 / 0.013 ms, plain, SIMD and threaded) and gives the depth-8 signature, also with the
defaults set explicitly and after `reset_options()` (`tests/aggro-options.test.js`).

**Developer knobs (upstream's `AGGRO_DEV`).** Upstream answers its hidden `setoption` names (`x_sacbonus`, `x_aftersac`,
`x_deepms`, `x_lookmin`, `x_pstart`, `x_tallook`, `x_prime`, `x_mateprobe`, `x_fortress`, ... all 71 of them, and `swindle`)
only when the environment variable `AGGRO_DEV` is set (`uci.rs`). The web crate compiles neither `uci.rs` nor has an
environment (`std::env` is empty on `wasm32-unknown-unknown`), so `set_option("aggro_dev 1")` takes the variable's place:
afterwards the same names, with upstream's meanings and clamps, go through `set_option`. One difference: `x_looktt` is
capped at 64 MB (upstream 1024), so a look table stays inside the threaded build's memory plan (80 MiB of look / rescue
tables per searching instance). Booleans take `true` / `false` / `1` / `0` / `on` / `off` (upstream: anything but
`true` is false). Experimental: off unless the owner types knobs into the panel.

**Threaded build.** Every instance shares one memory, so most values are shared: only the owner (the main instance) stores
a shared value; another instance answers 1 and leaves it (it reads the owner's value back). The four values in the
per-search context (`x_sacbonus`, `x_contempt`, `x_aggression`, `swindle`) are per instance; a Lazy SMP helper uses the
context of the search it works for. The start values are taken once, before the first change (a `OnceLock`).

## How the wrapper was reconstructed, and how it was checked

The AggroChess 4.6.1 *web package* that the 2.0.0 binaries were built from (`AggroChess-4.6.1-wasm.zip`: `lib.rs`,
`build.rs` and the shims) was not available for 2.0.2. Its search, evaluation, net, book and mate-search sources are
the upstream ones (the shipped binaries embed the upstream nets byte for byte, and the crate is named `aggrochess_web`
with the modules `search`, `eval`, `nnue`, `book`, `matesearch`, `web_clock` in their name section). `lib.rs` and
`web_clock.rs` were rebuilt from the shipped binaries: their exports and imports, the function names in the name
section, the format strings in the data section, the disassembled wrapper functions (`wasm-dis`), and black-box calls.
The `position` handling mirrors AggroChess's own `uci.rs` (sacrifice count, the remembered score).

The rebuilt crate is accepted because it is indistinguishable from the shipped 2.0.0 binaries:

* `node tests/bench-engines.js --diff <2.0.0 build> <rebuild>`: 145 scripted calls (positions and failures, `think`,
  `think_clock`, `think_depth`, `analyze` up to 300 ms, book moves, SEE, ponder move, game status) with a deterministic
  fake clock (each `js_now` call advances it by 0.1 ms, also run at 0.037 and 0.013 ms) and a fixed random sequence:
  every answer **and** the number of `js_now` / `js_random` calls after every call are identical, for the plain and the
  SIMD build. With a fake clock a timed search stops at an exact node, so a single different node anywhere in a search
  shows up here.
* The bench signature of `docs/OPUS_PROMPT_2.0.2.md` §3, measured on the original crate: depth 12 = 1 422 083 nodes and
  depth 8 = 118 270 nodes, moves `e5g6 f3g5(book) e1g1 c1g5 c3e2 e4e5 f5d3 f6g4 f4f5 d4d8`: reproduced exactly
  (`tests/engine-signature.test.js` checks depth 8 on every test run).

Two details found on the way: a bad FEN in `set_position` gives the start position and drops the moves after it, and
`analyze` also switches off `SWINDLE` and `BEAUTIFUL_MATES` (search.rs: "Analysis turns it off").

## Build

```
tools/build-aggrochess.sh          # rustc 1.100.0 (pinned), both builds, copied to engine/, sha256 printed
```

The build is byte-reproducible (two clean builds give the same files); the sha256 of the shipped files are in
`engine/NOTICE.txt`.

## The threaded build (2.0.7)

`engine/aggrochess-mt-simd.wasm` runs several instances of AggroChess on **one** shared `WebAssembly.Memory`: the main
search with Lazy SMP helpers, and the ponder instances on the main search's hash table. It needs `SharedArrayBuffer` in
the extension's background page (Firefox Nightly with `dom.postMessage.sharedArrayBuffer.bypassCOOP_COEP.insecure.enabled`).

### Toolchain decision (A.1)

The requirements: every worker that runs AggroChess code is a wasm instance on one shared memory with its own stack and
TLS (R1); a ponder instance returns to its worker's event loop between calls (R2); Lazy SMP helpers exist before the
search, parked inside wasm (R3); the allocator and std's locks are thread-safe (R4). The spike (`tools/mt-spike/`,
`tools/mt-spike/run.sh`: a minimal crate and a Node `worker_threads` harness, not shipped) decided it:

* **(a) `wasm32-unknown-unknown` + atomics: chosen.**
  * Stable Rust 1.100.0 *links* a shared-memory module without `-Z build-std`, but the prebuilt std was compiled without
    atomics: its `Mutex`, `Condvar` and `RwLock` are `std/src/sys/sync/*/no_threads.rs` (no locking at all;
    `Condvar::wait` panics) and the allocator takes no lock, so R4 fails; rustc also warns that `+atomics` there "is not
    stably supported" and "being phased out". So std is rebuilt: **pinned nightly-2026-11-20** (rustc 1.102.0-nightly
    6905905bb 2026-11-19) with `rust-src`, `-Z build-std=std,panic_abort`, `-C target-feature=+atomics,+bulk-memory,+mutable-globals,+simd128`,
    link args `--shared-memory --import-memory --max-memory=2147483648 --export=__wasm_init_tls --export=__tls_size
    --export=__tls_align --export=__stack_pointer --export=__tls_base` (rust-lld accepts all of them; the output exports
    those five, and std's locks become `sys/sync/*/futex.rs` on `memory.atomic.wait32/notify`).
  * Evidence (spike output, Node 22, 1 + 4 instances on one memory): every instance has its own stack and TLS (a
    `thread_local!` counter and a `#[thread_local]` static give 10, 20, 30, 40 per slot; the TLS initial value is copied
    for each); two helpers parked in `memory.atomic.wait32` both wake on one `memory.atomic.notify` (0.3 ms); 4 instances
    x 10^5 rounds of `Vec` alloc / fill / check / free plus a push under a shared `Mutex` every 64th round: 0 corrupted
    blocks, no deadlock, exactly 6252 entries in the shared vector.
  * What the disassembly showed and the runtime follows: the start function (`__wasm_init_memory`) initialises the data
    once (an atomic flag) and gives **only that first instance** a TLS block; every other instance starts with
    `__tls_base = 0` and with the same `__stack_pointer` as the first. `__wasm_init_tls` only copies `.tdata`: the
    `.tbss` part of a TLS block must already be zero.
* **(b) `wasm32-wasip1-threads`: rejected.** It builds on stable, but `__stack_pointer` / `__tls_base` are only set inside
  `wasi_thread_start` from the pthread block that `pthread_create` allocated in *another* instance (`thread-spawn`
  import), and the thread is torn down when that function returns. A ponder instance created by JavaScript and called
  through exports (R2) would have no stack and no TLS of its own; keeping it alive would mean a wasm-side message loop
  that never returns, the opposite of R2. It also needs a WASI shim for six imports. Not pursued further.

### Slots, stacks, TLS (A.3)

Slot 0 is the main search, slots 1-6 Lazy SMP helpers, slots 7-13 ponder instances (`MAX_SLOTS` = 16). Set-up order:

* slot 0 (the first instance): `mt_layout()` (addresses of the control words, the bootstrap stacks and the TLS area),
  then `mt_slot_init(0, 0)`; it keeps the static TLS block of the start function and the linker's stack (16 MiB; 2 MiB in
  the threaded build since 2.0.9, `build.rs`), whose
  free part is filled with the high-water pattern `0xA5`;
* slot k > 0, before any other export: `__stack_pointer = BOOT_STACKS + (k+1) * 64 KiB` (a bootstrap stack in the static
  data), `__wasm_init_tls(TLS_AREA + k * 128 KiB)` (zero memory; the crate's TLS block is 65 912 bytes), then
  `top = mt_slot_init(k, stack bytes)` (allocates the slot's stack, `CV.AGGRO_SLOT_STACK_MB`, filled with `0xA5`), then
  `__stack_pointer = top`, then `mt_set_role`. An instance never ends alone, so a slot's blocks are never reused.

The control words (`CTL`, a static array: in the initial memory, so a JavaScript view made at start stays valid when the
memory grows) hold per slot: the stop word, the run word, the helper state, the stack's base / size / high-water mark.

### Per-instance and per-search state (A.5)

Audit of every `static`, `static mut`, `OnceLock` and `thread_local!` of the crate and every store to one (2.0.7):

| State | Where | Threaded build |
| --- | --- | --- |
| `IO`, `LAST_INFO`, `GAME` | lib.rs | `#[thread_local]` (per instance) |
| `LAST_NOW`, `NEXT_POLL` | web_clock.rs | `#[thread_local]` |
| `GAME_SACS`, `LAST_SAC_AGO`, `LAST_SCORE`, `LAST_OBJ`, `LAST_SWINDLE`, `LAST_PV`, `INF_CARRY`, `NUM_THREADS` | search.rs | `#[thread_local]` (only the searching instance reads them; helpers never do) |
| `TAL_MODE`, `DEEP` (search.rs), `NOISE`, `NOISE_SEED`, `ENGINE_COLOR`, `AGGRESSION` (eval.rs), `CONTEMPT`, `SACRIFICE_BONUS`, `SWINDLE`, `BEAUTIFUL_MATES` (search.rs) | | per-search context (`mt::SearchCtx`): each instance has its own; a Lazy SMP helper uses the one of the search it works for, so it sees the per-depth `TAL_MODE` flips and `analyze()`'s switches exactly as a native helper thread sees the globals. `analyze()` switching personality / swindles / beautiful mates off affects only its own instance |
| `GLOBAL_TT`, `TT_SIZE_MB` | search.rs | shared on purpose; only the owner (the main instance) sets the size, clears the table, and ages it (see below) |
| `ROOT_FILTER`, `MATE_PROBES`, `EVAL_DUMP*`, `BOOK`, `KNOWN`, `NET`, `OCB`, `AVX2`, `NEVER`, `M` (noprune) | | shared: never written in the web build (or a counter / write-once `OnceLock`) |
| ~60 tuning atomics (`SAC_FLOOR`, `RESCUE_*`, `TAL_LOOK*` ...), `KING_CLAMP`, `OUT_SCALE`, `OCB_NET_ON` | | shared: the same value in every instance, never written at run time (book.rs writes three of them in a `#[cfg(test)]` test only) |
| `PARENT_STOP` (search.rs), `PAWN_CACHE` (eval.rs) | | already `thread_local!` |

**Line-neutral.** The single-threaded builds embed panic locations (file:line:column), so a line inserted anywhere in
search.rs changes their bytes (checked). Every change is therefore on its original line (a
`#[cfg_attr(target_feature = "atomics", thread_local)]` before a static; a pair of `#[cfg(not(..))]` / `#[cfg(..)]`
declarations on one line), new code is in `src/mt.rs` or at the end of a file, and `tools/build-aggrochess.sh` still
gives `engine/aggrochess.wasm` and `engine/aggrochess-simd.wasm` byte for byte.

### Lazy SMP without std::thread (A.2)

Upstream's helper loop body in `search_position_inner` is unchanged (start depth `1 + t % 2`, `aspiration`, the stop
check). Only its `std::thread::Builder` is replaced, on the same line, by `mt::HelperBuilder`: `spawn` hands the closure
to a parked helper instance (compare-and-swap of its state word, the job in a shared slot, `memory.atomic.notify`) or
drops it when no helper is parked (the search never waits for a helper to start; the helpers used are
`min(threads - 1, parked)`), and `join` waits until the helper reported done and parks it again. Nothing outlives the
search. The helper instances run `helper_main(slot)` once and never return; their JavaScript workers are started with the
main one (`engine/aggro-mt-worker.js`, role `helper`).

### Stack size (A.4)

Every slot stack is filled with `0xA5` when it is set up (slot 0: the free part of the linker's stack) and
`mt_stack_scan(k)` finds the deepest byte ever written. Measured (`node tests/bench-aggro-mt.js --only stack`: main
search with 3 helpers and a ponder instance searching at the same time; think 2500 ms on the 10 middlegame positions of
`tests/bench-delay-mode.js`, think 5000 ms = deep mode with forcing lines, Tal's look, rescue look and the mate prover on
Plaskett's puzzle, WAC.001/.002/.004-like attacks, a pawn and a rook ending, the ponder instance think 4000 ms on the same,
and `analyze` 3000 ms): **main 204 KB, helpers 206 / 223 / 229 KB, ponder instance 228 KB** of 16 MiB, i.e. at least 71x
headroom, so the stacks stay at 16 MiB (`CV.AGGRO_SLOT_STACK_MB`; the rule was "keep 16 MiB with at least 4x headroom").
A wasm stack overflow would overwrite the block below silently (no guard page): after every search the worker checks
that the lowest 256 bytes of its stack still hold the pattern (`mt_stack_ok`) and otherwise reports a fatal error, which
shuts the whole engine down. Upstream's native 64 MiB helper stacks are not a wasm requirement.

### The shared table (Part 2)

Only the owner (role main) may resize (`set_tt_mb`), clear (`clear_hash`) or age (`new_search` at the start of a search)
the table; a ponder instance stores with the current age and never bumps it. A private table (`mt_private_tt`) serves a
ponder instance's warm-up, the isolation test and, optionally, the ranking scans.

**The age, and `store()`'s rule, under this scheme (D.2).** `TranspositionTable::store` (search.rs) does two things:

1. *Same position already in the bucket:* the old entry is kept when the new one is not exact, is more than 3 plies
   shallower, **and the old one has the current age**; otherwise it is overwritten (keeping its move if the new one has
   none).
2. *Other positions:* an empty slot first, else the slot with the lowest `old_depth - 8 * age_diff` (6-bit age, wrapping
   at 64) is replaced, whatever the new entry's depth.

With the age bumped by the main search only (once per real search: our move, a hit's top-up, the game review):

* Pondering after our move M stores with M's age. In rule 1 a shallow ponder or ranking entry therefore never replaces a
  deeper entry of M's tree on the same position (same age), and a deeper ponder result does. In rule 2 M's entries and the
  ponder entries compete by depth alone (`age_diff` 0): a bucket keeps its deeper entry and the shallow slot churns, so the
  12 ms ranking scans mostly replace each other or M's shallow leaves.
* Our next search M+1 bumps the age: the ponder tree and M's tree are now one generation old (`value - 8`), the preferred
  victims for M+1's own stores, but every probe still finds them (`probe` ignores the age): this is how a `late` or a
  `miss` that transposes gets the ponder work back.
* Had every search bumped the age (2.0.6 behaviour, harmless with separate tables), the 20-60 ponder searches of one
  opponent turn would make M's tree 20-60 generations old within one move (`- 160` and more: always the victim in rule 2),
  rule 1's "same age" protection would never hold (any shallower ponder store would overwrite a deeper entry of M), and
  after 64 searches the 6-bit age would wrap, making old entries look new again. Bumping only on the main search avoids all
  three.
* `hashfull` counts entries of the current age only, so after pondering it shows the ponder work as part of the current
  generation until the next main search.

## 2.0.9

**All three builds.** `nnue.rs` / `search.rs`: the NNUE accumulator of a child position is computed only when it is
evaluated (the move's feature deltas are recorded on make and applied lazily, walking back to the last computed parent);
2.0.9 adds a check that the parent's key is still the one the delta was recorded against (`acc_parent`), so a slot reused
by a null move or a re-search never feeds a stale parent. The move list's arrays are left uninitialised
(`MaybeUninit`). `lib.rs`: `push_move(len)` plays one UCI move onto the current game with the same bookkeeping as
`set_position` (sacrifice count, history), so `engine/aggro-mt-worker.js` sends one move instead of the whole game when the
new position is the last one plus a move (never for fewer than 2 moves: a new game is always a full `set_position`).
**Identity**: `node tests/bench-engines.js --diff` against 2.0.8 is identical (all 145 steps, answers and `js_now` /
`js_random` calls) for the plain and the SIMD build; the depth-8 signature and `tests/aggro-options.test.js` are
unchanged. The deep-mode and Tal's-look thresholds are the options as set (`deep_min_ms`, `tal_look_min_ms`), whatever
the thread count.

**Threaded build only** (behind `cfg(target_feature = "atomics")`):

* **Layout v2** control words: slot-major, 16 words (one 64-byte cache line) per slot, `word = k * 16 + row`; rows 0 stop,
  1 run, 2 helper state, 3-5 stack base / size / high-water mark, 6 ponder flag, 7 / 8 ponderhit soft / hard (ms).
  `mt_layout()` reports `version: 2` and `ctlRows: 16`; JavaScript indexes by version (v1 kept in the tests).
* **Stacks**: 2 MiB for slot 0 (linker) and for every other slot (`CV.AGGRO_SLOT_STACK_MB` 2); a worker still checks
  its stack's lowest bytes after every search and reports a fatal error on an overflow.
* **Helper hand-off**: lock-free, one `JobSlot` per slot owned by whoever the slot's state word says. A helper running a
  job reads the stop word of the slot that gave it the job (`OWNER`), so a stop of the main search reaches it at once.
* **Zero-restart ponder on slot 0**: the worker's `ponder` request sets the ponder flag and searches with all helpers.
  JavaScript ends it by (a) a hit: soft / hard written, flag cleared; the running search goes on with those limits
  (0 / 0 = answer now) and reports `promoted`; (b) a stop: the stop word, as for any search; (c) nothing: the request's
  `ms` is the ponder's own ceiling, also when it reached its maximum depth or a mate and waits. A ponder never runs in
  deep mode, and one that is not promoted leaves `LAST_SCORE` / `LAST_OBJ` (the remembered score that steers the next
  move's sacrifice appetite) as the last real search left them.
* **Lazy SMP**: helpers vary their late-move reductions (by thread parity) and aspiration windows (by thread id), and
  at the end the main search weighs the helpers' moves that reached at least its depth - 2 (a helper's shorter forced
  mate wins outright). The rescue look, Tal's look's quick filter and the swindle tries are shared out over the
  helpers; each part is bounded by the search's hard limit and its stop word.

