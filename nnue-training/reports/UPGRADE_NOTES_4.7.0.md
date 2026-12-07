# AggroChess 4.7.0 vs 4.6.1: notes for porting into the browser extension

Written 2026-12-07 from the git history in `~/AggroChess`, a 4.6.1 build made from `git archive v4.6.1` in `~/leela/v461`, and measurements on this machine (AMD EPYC 9R14, 16 cores). I only read `~/chessvis`; nothing was changed or built there.

**Bottom line:**
- 4.7.0 changes only **how extra threads are used** inside the sacrifice logic (Tal's look, rescue look, quick filter, quiet-try scan). The evaluation, the nets, the UCI options and the one-thread search are unchanged; at Threads 1 the measured results were identical.
- The extension's 4.6.1-based threaded build (ChessVision 2.0.9) already hands helpers the rescue look, Tal's look and swindle checks through its own `HelperBuilder`. Upstream's commit says 4.7.0 took the idea from there ("Idea and first version by awne8886 in ChessVision 2.0.9").

## 1. Version used for datagen, gates and matches
- **Checkout:** `~/AggroChess` at `git describe` = **v4.7.0-8-g8a62bc7**, commit `8a62bc7d7ef947211c99e5c2fb0da9cf827c1775` ("Merge pull request #15 from PhelRin/readme-chessreps", 2026-12-04).
- **Binary:** `target/release/aggro_chess`, built 2026-12-04 20:17 UTC from this checkout.
- **Tag v4.7.0** = `84d376adce5b1fc0a3fb3459772b7278a808262d`.
- **Not the tag commit itself, but the same code:** `git diff --stat v4.7.0 HEAD` shows only `README.md | 16 +` (README project-list commits). Source, Cargo files and nets equal v4.7.0.
- **v4.6.1** = `4d7692e955b677e7b3f6ec7a457598c2311685fe`. This is the base of `~/chessvis/engine-src/aggrochess` (per its README, plus `upstream.diff`).

## 2. Files changed, v4.6.1..v4.7.0
`git diff --stat v4.6.1 v4.7.0`:
```
 .gitignore              |   2 +
 Cargo.lock              |   2 +-
 Cargo.toml              |   2 +-
 README.md               | 166 +++++++++++-----------------------
 RELEASE_NOTES_v4.6.1.md |   2 +-
 RELEASE_NOTES_v4.7.0.md |  47 ++++++++++
 src/search.rs           | 234 ++++++++++++++++++++++++++++++++++++++++++++----
 src/uci.rs              |   2 +-
 8 files changed, 324 insertions(+), 133 deletions(-)
```

| File | What changed |
|---|---|
| `src/search.rs` | All engine changes (section 3). |
| `src/uci.rs` | `id name` string → 4.7.0. |
| `Cargo.toml` / `Cargo.lock` | Version 4.6.1 → 4.7.0. No dependency changes. |
| `.gitignore` | Adds `/target-android`, `/target-arm`. |
| `README.md` | Rewrite (f302ed7, "README rewritten around the current engine"). |
| `RELEASE_NOTES_v4.6.1.md` | Checksum of the Windows build (73bd883). |
| `RELEASE_NOTES_v4.7.0.md` | New. |

**Unchanged:** `eval.rs`, `nnue.rs`, `matesearch.rs`, `book.rs`, `datagen.rs`, `main.rs`, `aggro.nnue`, `aggro-ocb.nnue`.

**Engine commits** (messages quoted):
- **9fd798a** "Helper threads for Tal's look and the rescue look": "With Threads above 1, Tal's look searches each sacrifice with Lazy SMP helpers sharing its table, and the rescue look, the look's quick filter and the quiet-try scan run their single-move searches side by side, each keeping its own Tal mode. One thread runs exactly as before (bench 170599). Idea and first version by awne8886 in ChessVision 2.0.9."
- **0ab3d04** "Version 4.7.0"
- **f37402b** "Rescue look on several threads: each look takes its share of the time left": "A look that started with a fixed share left time over when the others finished early (a mate found fast), and that time went to the swindle step, which then overruled the rescue look's verdict (study X3)."
- **7af9cb4** "No swindle after a rescue look run on several threads": "Side by side, the looks can all finish well before the hard limit when some of them find a mate fast; the time left must not go to the swindle, which would overrule them. One thread is unchanged."
- **d2cc784** "Side-by-side looks keep full-size tables": "The rescue look's searches each keep the usual 64 MB (up to 256 MB in all) and Tal's look's table grows with its helpers (up to four times), so the extra threads don't fill them up. One thread is unchanged."
- **72a81b6** "Release notes for v4.7.0"
- **84d376a** merge, "AggroChess 4.7.0: every thread on the sacrifice"

## 3. How threads work: 4.6.1 vs 4.7.0

### 3.1 Same in both versions
- **Main search:** Lazy SMP. `search_position_inner` reads `NUM_THREADS` and spawns `num_threads − 1` helper threads with `std::thread::Builder` (64 MB stacks), sharing the transposition table. This block is unchanged; it is at `src/search.rs:2839` in 4.7.0.
- **UCI options are identical in both:**
  - `Threads` spin, min 1, max 128. Default = `min(available_parallelism, 8)`, set in `main.rs`; 8 on this machine.
  - `BookPath` string, default `ph-gambitbook.bin`.
  - Hidden developer knobs are reachable only with `AGGRO_DEV`.
  - **No new UCI option and no changed default in 4.7.0.**
- `bench` forces `NUM_THREADS = 1` (`main.rs:147`) in both.

### 3.2 New in 4.7.0 (`src/search.rs`), all used only when `num_threads > 1`
- **Per-search Tal mode:** `Searcher.own_tal: Option<bool>` and `fn tal_mode()`. `sub_search_ex(…, own_tal)` lets a single-move search keep its Tal mode to itself instead of the global one, so searches running side by side don't overwrite each other's mode.
- **`run_parallel<T>(n, threads, job)`**: a small worker pool.
  - Uses `std::thread::Builder` (64 MB stack each), `Arc<Mutex<Vec<Option<T>>>>` for results, and an `AtomicUsize` cursor for handing out jobs.
  - Copies the thread-local `PARENT_STOP` into each worker so a stop reaches it.
  - Joins all workers before returning.
- **Rescue look** (`rescue_par`): the candidate moves' searches run side by side, `workers = min(num_threads, candidates)`.
  - Each worker gets its own TT of `min(mb, 256/workers)` MB, at least `min(mb, 16)`; mb defaults to 64.
  - The quick pre-pass gets a time budget scaled by how many rounds the candidates need.
  - Each look takes its share of the time left (f37402b).
  - `rescue_ran_par` is set; the **swindle step is skipped** when the rescue look ran in parallel (7af9cb4).
- **Look quick filter:** the candidate sacrifices are pre-checked side by side (8 MB TT each).
- **Quiet-try scan:** the scan moves are searched side by side, `per = min(scan × workers, 80 ms)`, 4 MB TT each.
- **Tal's look:**
  - For each candidate sacrifice, `num_threads − 1` Lazy SMP helper threads search the same root move into the look's table.
  - Helper start depth is `1 + (ht % 2)`; they stop through `look_stop` and are joined.
  - The look table size becomes `LOOK_TT_MB × min(num_threads, 4)`.
- **The sacrifice logic per thread:** every side-by-side sub-search carries the same `SacParams` and its own Tal mode. The Tal's look helpers search exactly the sacrifice the look is checking. The main-search helpers behave as in 4.6.1.

### 3.3 What changes a result at Threads 1
- **Nothing, by the code and by measurement.** Every new path is behind `num_threads > 1`, and the one-thread branches call the same functions as before; `own_tal` is `None` there, which behaves as before.
- **Bench:** 170,599 nodes in both versions (two runs each; 745–755k nps).
- **Depth-14 UCI searches** of all 24 gate positions (12 famous, 7 puzzles, 5 extra) at Threads 1: **bestmove, score, depth and node count identical** between 4.6.1 and 4.7.0 (`~/leela/summary/depth14_461.txt` / `_470.txt`).
- **10 s searches at Threads 1:** same node counts in both (5,986,659 and 5,520,712).
- **Not covered:** time-limited games at Threads 1 were not played on 4.6.1, so a timing-dependent difference there was not measured.
- **Changes that only matter for Threads > 1:** everything in 3.2. That includes the X3 time-share fix and skipping the swindle after a parallel rescue look, which also change *which move* is played. Look/rescue memory goes from 1 table to up to 4× look table and 256 MB of rescue tables.

## 4. Speed
- `go movetime 10000`, fresh engine per position. B3 and B4 are middlegames from `~/leela/summary/threads.epd`; B2 is a mate in 1, ended at once and left out. Nps is from the last info line.
- These are node rates, not playing-strength gains. Lazy SMP helpers search overlapping trees.

| Version | Threads | B3 nps | B4 nps | Speed-up vs T1 |
|---|---|---|---|---|
| 4.6.1 | 1 | 1,041,520 | 1,022,164 | 1.00 |
| 4.6.1 | 2 | 2,034,492 | 2,031,648 | ~1.97 |
| 4.6.1 | 4 | 4,201,906 | 4,192,271 | ~4.07 |
| 4.7.0 | 1 | 1,051,582 | 1,032,294 | 1.00 |
| 4.7.0 | 2 | 2,077,464 | 2,044,948 | ~1.98 |
| 4.7.0 | 4 | 4,226,744 | 4,196,702 | ~4.05 |

- In these two quiet positions no Tal's look or rescue look fired, so the table measures the main-search Lazy SMP that both versions share. The 4.7.0-only parallel looks were not timed separately.
- Bench (always 1 thread): 170,599 nodes both; 4.6.1 744,973 / 751,537 nps, 4.7.0 754,862 / 754,862 nps.

## 5. Native-only parts and WebAssembly
What 4.7.0 adds that a plain `wasm32-unknown-unknown` build cannot do as-is:
- **`std::thread::Builder::spawn`** in `run_parallel` and in the Tal's look helpers: there are no OS threads on that target. The extension's threaded build already replaces upstream's main-search `std::thread::Builder` with `crate::mt::HelperBuilder`, which hands a closure to a helper wasm instance that JavaScript parked earlier.
  - Its `search.rs` already has `HelperBuilder` hand-offs named `r_handles`, `q_handles`, `t_handles`, `look_handles` and `sw_handles` (lines 3313, 3473, 3609, 3774, 4059).
  - Its README: "2.0.9 also hands helpers the rescue look, Tal's look and the swindle reply checks".
  - So the port means reconciling upstream's `run_parallel`/look-helper code with that existing hand-off, not adding threads from scratch. I did not compare the two implementations line by line.
- **Joins.** `HelperBuilder` drops a job when no helper is parked; the search never waits for a helper to start. Upstream's `run_parallel` assumes every spawned worker runs and takes jobs from the cursor until done. With fewer parked helpers than `workers`, jobs must still all run, for example by the calling slot running them itself, or results come back `None`.
- **64 MB thread stacks** (`stack_size(64 * 1024 * 1024)`) per spawned thread: the extension uses 2 MiB slot stacks (measured peak use ~229 KB) and says "Upstream's native 64 MiB helper stacks are not a wasm requirement".
- **Atomics and locks:** `Arc<Mutex<…>>`, `AtomicUsize`, `AtomicBool` (`look_stop`), `AtomicU64`.
  - These need the atomics target feature, a shared `WebAssembly.Memory`, `SharedArrayBuffer` and cross-origin isolation, all already used by `aggrochess-mt-simd.wasm`.
  - A `Mutex` lock and `join` can block (wait). On the browser's main thread that is not allowed, so they must run in workers.
- **`thread_local!` `PARENT_STOP`**, copied into each new thread: the extension uses per-slot TLS and an `OWNER` stop word instead.
- **Memory:**
  - Native 4.7.0 allocates up to 256 MB of rescue tables plus a look table up to 4× `LOOK_TT_MB`.
  - Plus 8 MB per quick-filter worker and 4 MB per scan worker.
  - The extension caps `x_looktt` at 64 MB and plans 80 MiB for look/rescue tables per instance. The 4.7.0 sizes (d2cc784) would have to be capped to that plan.
- **Not native-only:** `own_tal` / `tal_mode()` / `sub_search_ex` are plain Rust and port directly. The extension already keeps per-search Tal mode in its `SearchCtx`.

## 6. Not done
- Nothing was built for the extension.
- `~/chessvis` was not modified in this step.
- No version was played in a browser.
