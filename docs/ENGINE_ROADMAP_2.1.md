# AggroChess / ChessVision engine roadmap (after 2.0.9)

Written 2026-12-04 from a read of the engine sources (`engine-src/aggrochess/src/*`, `engine/*.js`, `background.js`) and
measurements made for it (§2). Only §5 (splitting the code base) has a task prompt so far: `docs/OPUS_PROMPT_2.1.0.md`.
The rest of this file is a record for later; nothing in it is scheduled.

Elo figures marked *typical* are what such a change usually gives in other open engines (Stockfish, Ethereal, Berserk,
Stormphrax, Koivisto and similar). They were **not** measured on AggroChess. Figures marked *measured* were measured
here. Nothing here is a promise until it passes the gates in §6.

---

## 1. TL;DR

The engine is not slow because of WebAssembly or Rust. It is slow because of four things a modern engine does not do:

1. **It generates and scores every move at every node.** 86% of beta cutoffs come on the first move searched, yet each
   node that reaches move generation produces and scores 31.5 moves (SEE on every capture, three history lookups on every
   quiet) and then looks at 11.9 of them.
2. **It runs a full classical evaluation on top of the NNUE at every leaf.** The personality layer (`eval::compute`)
   costs 14.8% of all time. The whole NNUE costs about 10%.
3. **It throws away the last, partial iteration whenever a search is stopped.** ChessVision stops searches all the time:
   delay-mode stops, JSPI and stop-word stops, ponder stops, hard limits. On average about a quarter of each stopped
   search's time is lost.
4. **Its search lacks the ideas that gave other engines most of their Elo since 2020:** correction history, a staged
   move picker, a TT-PV flag, node-fraction time management, ProbCut, history pruning, double extensions, persistent
   history.

Strength has two bigger levers. One is a stronger net trained on enough data (the 2.0.3 retrain failed for lack of data,
not because of its idea). The other changes the product: let Stockfish search and let AggroChess choose the Tal move.

None of it can be shipped safely without a native SPRT pipeline. That comes first (§3, item 0).

---

## 2. What was measured (2026-12-04)

The engine was rebuilt from `engine-src/aggrochess` with stable Rust 1.97 (`wasm32-unknown-unknown`, `+simd128`, no
wasm-opt, so the function names survive). It reproduces the published signature exactly: depth 12 = **1 422 083 nodes**.
The search is therefore deterministic across toolchains.

Method: Node 22, x86 VM with 4 cores, the 10 bench FENs of `tests/_aggro-wasm.js`, `think_depth(13, 59000)`, deep mode
off (`deep_min_ms 60000`, as in the signature), 32 MB hash, cleared per FEN.

**Speed** (*measured*): SIMD 895-915 knps, plain 435 knps. This VM's run-to-run noise is about ±10%, so one run proves
nothing.

**CPU profile** (`node --cpu-prof`, self time), *measured*:

| Function | Share | Notes |
| --- | --- | --- |
| `Searcher::search` | 31.8% | includes the inlined move generation, `score_moves` and the pick loop |
| `eval::compute` (personality layer) | **14.8%** | the classical eval with `full = false`: attack maps of every piece, king danger |
| `TranspositionTable::probe` | 9.6% | memory latency, 2-way buckets |
| `qsearch` (+ its move-generation closure) | 7.7% + 1.8% | |
| `quiet_score` (history lookups) | 5.6% | called twice per quiet: in `score_moves` and again in the loop |
| `ensure_acc` + `evaluate_with` + `push_acc` | 5.1 + 3.3 + 1.4 = 9.8% | the whole NNUE |
| `play_unchecked` (cozy-chess) | 3.4% | 9.5% in deep mode |
| `piece_attacks` / `see_ge` / `attackers_to` | 3.1 / 2.7 / 1.2% | |

Deep mode (the path Bullet Tal enables from 1.3 s) has the same top four. The mate prover adds about 5% and
`play_unchecked` rises to 9.5%.

**Search counters** (an instrumented copy, depth 13, 10 FENs), *measured*:

| Counter | Value |
| --- | --- |
| main-search nodes / qsearch nodes | 1 259 079 / 1 164 748 |
| main nodes that reach move generation | 49.6% |
| moves generated and scored per such node | **31.5** |
| moves actually picked per such node | **11.85** |
| such nodes that have a TT move | 18.3% |
| beta cutoffs on the first move searched | **86.2%** (on the TT move: 22.2%) |
| average move index at the cutoff | 1.29 |
| static evaluations per node | 0.64 |
| TT hit rate (probes that found the key) | 29.7% (hash cleared per FEN; higher in games) |

**Personality magnitude** (|`eval::personality`| over 1.56 M evaluations), *measured*:

| Range | Share of evaluations |
| --- | --- |
| below 25 cp | 23.4% |
| 25-49 cp | 17.8% |
| 50-99 cp | 29.8% |
| 100-199 cp | 18.3% |
| 200 cp or more | 10.6% |
| maximum seen | **2 122 cp** |

The personality is a large part of the evaluation, not a small tweak.

**Two quick experiments**, *measured*:

* *Cache the history score from `score_moves` instead of recomputing it in the loop:* the node count changed from
  3 205 280 to 3 153 347. The second lookup is **not** redundant: deeper searches update the tables while the loop runs.
  That makes it a search change, not a free speed-up.
* *Emulated prefetch* (a volatile load of the child's TT bucket right after the child is made): identical node count.
  The speed result was inconclusive on this x86 VM (+2-3% in three pairs, −7% in two). It needs the phone (big caches
  hide what a phone's DRAM shows).

**Code facts:** `search.rs` is 4 491 lines. `search_position_inner` alone is about 1 160 lines and `Searcher::search`
about 690. There are about 100 `static` tuning atomics and 192 `Ordering::Relaxed` loads in `search.rs`. `noprune()` is a
`OnceLock` read, called in the move loop. A new `Searcher` (history zeroed, 1.2 MB `cont_hist`) is made for every move
in the single-thread builds and zeroed per search in the threaded one. The JavaScript side: `background.js` is 2 571
lines, `content.js` 1 121, `settings.js` 963.

---

## 3. The ranked list (most impactful first, down to "none")

**Item 0, before everything: a native SPRT pipeline (enabler).** The same crate gets a native UCI binary, played with
fastchess against itself under SPRT, plus a style check. It gives no Elo by itself. Without it no search or eval item
below can be accepted under the project's own rule ("anything else is a search change and needs a strength check"). The
2.0.3 net retrain was judged on 200 games, roughly ±50 Elo of error. Stockfish's Fishtest and the engines on OpenBench
owe most of their strength to this loop.

| # | Idea | Kind | Expected gain | Cost | Keeps the search identical? |
| --- | --- | --- | --- | --- | --- |
| 1 | **"Tal-Fish"**: Stockfish searches, AggroChess picks the Tal move within a tolerance | architecture | several hundred Elo for the Tal mode (unmeasured; measure the gap first) | low-medium | no: a new engine mode, owner decision |
| 2 | **NNUE v2** trained on 0.5-2 B self-play positions (bigger hidden layer, king buckets, Finny tables) | strength | +80-200 Elo, *typical* | high | no |
| 3 | **Correction history** (pawn, non-pawn per colour, continuation) | strength | +20-50 Elo, *typical* | low | no |
| 4 | **Keep partial iterations + node-fraction time management** | strength (time) | +15-40 Elo here (ChessVision stops searches mid-iteration constantly) | low | no |
| 5 | **Personality distilled into an NNUE "Tal head"** | speed (+ a runtime style knob) | removes about 13-15% of all time, so +15-18% nps (≈ +10-15 Elo) | medium | no (approximation) |
| 6 | **Staged move picker** (Stockfish-style `MovePicker`) | speed | +10-20% nps, *estimate from the counters* | medium | **yes**, if done carefully |
| 7 | **Search refinement bundle**: ttPv, history pruning, ProbCut, singular double extensions, qsearch TT move, threat and pawn history, LMR cutoff count, 50-move scaling | strength | +30-80 Elo cumulative, *typical* | medium (many SPRTs) | no |
| 8 | **TT redesign**: 3 × 10-byte entries per 32 B, 16-bit keys, ttPv bit, PV-aware replacement; WASM touch-prefetch | speed/strength | +5-15 Elo, more at long thinks and with the shared ponder TT | low-medium | layout: no; prefetch: yes |
| 9 | **`SearchConfig` snapshot + const-generic node types** (`search::<PV, DEEP>`) | speed | +3-8% nps, *estimate* | low-medium | **yes** |
| 10 | **Persistent history across moves** (decay instead of reset; stop zeroing 1.2 MB per helper per search) | strength | +3-10 Elo, *typical* | low | no |
| 11 | **Lazy SMP refinements** (ABDADA-lite deferral, per-slot persistent histories) | strength (threaded) | +5-20 Elo at 4-7 threads, uncertain | medium | no |
| 12 | **Own move-generation core** (fork of cozy-chess or a pseudo-legal generator, 16-bit moves) | speed | +5-15% nps | high | possible, hard |
| 13 | **Bot-aware contempt and aggression** (from the opponent bot's rating) | results vs bots | small to medium on the win/draw rate | low | no, owner decision |
| 14 | **Build-level**: relaxed-SIMD flag, `wasm-opt -O4 --converge`, panic location strings off, bounds checks in hot tables | speed/size | 0-5% | low | yes |
| 15 | **Personality soft clamp** (2 122 cp seen) | strength/style | unknown sign | low | no |
| 16 | **Tiny endgame knowledge** (KPK bitbase, 3-4-man WDL) | strength | 0-5 Elo vs bots | medium | no |
| 17 | **Stockfish big-net option** | Stockfish strength | irrelevant vs bots; +about 70 MB | low | n/a |
| — | **None:** a language rewrite; WebGPU NNUE; a JavaScript rewrite for speed; an eval cache; a bigger hash; WASM PGO; lazy personality with a margin; caching `quiet_score` as a "free" speed-up | — | 0 or negative (reasons in §4.18) | — | — |

The ranking is by impact. The **execution order is different** because of dependencies and cost: 0 → (split
`search.rs`, §5) → 6, 9, 14 (identical speed-ups) → 4, 3, 10, 8, 7 (cheap Elo, each under SPRT) → 5 → 2 → 1 if the owner
wants it. `docs/OPUS_PROMPT_2.1.0.md` covers only the split (§5); the other steps have no prompt yet.

---

## 4. The ideas explained

### 4.0 Native SPRT pipeline (the enabler)
* **What:** a cargo feature `native` with `src/bin/aggro_uci.rs`, and `web_clock.rs` shims for native (`std::time` for
  `js_now`, a fixed xorshift for `js_random`, a stdin stop flag for `js_poll`). Plus `tools/sprt.sh` (fastchess, a pinned
  opening book such as UHO_Lichess_4852_v1 or 8moves_v3, STC about 8+0.08, LTC about 40+0.4) and `tools/tal-stats.js`
  (sacrifices per game from the PGNs, with lib.rs's `is_sacrifice` rule).
* **Why:** the search is deterministic and platform-independent (the stable-1.97 rebuild reproduced the signature), so
  Elo per node measured natively transfers to WASM. WASM-only speed is measured separately in WASM. Converting:
  +X% nps is worth about +X·0.6-0.8 Elo at bullet budgets.
* **Gotchas:**
  * the LMR table is built with `f64::ln` (glibc natively, the Rust libm port in WASM). One ULP can move an `as i32` at a
    boundary, so check native == WASM signatures. If they differ, switch to a const table, an identity-gated change.
  * The UCI `go wtime/btime` must budget like ChessVision does (port clock.js's AggroChess rule).
  * It needs an option that stops at the soft time (delay-mode emulation), or item 4 cannot be measured.
* **Inspiration:** Stockfish Fishtest, OpenBench (Ethereal, Berserk, Stormphrax and others).

### 4.1 "Tal-Fish": Stockfish searches, AggroChess picks
* **What:** Stockfish lite (already shipped) runs MultiPV 3-4. AggroChess exports a cheap `tal_rank(len)` that scores
  each candidate with its own root sacrifice logic (the `sb` block of `Searcher::search`: check, king zone, `see_ge(-110)`,
  `attack_units`, exchange sacrifice, `hangs_material`). The move played is `argmax(sf_score + tal_bonus)` among moves
  whose Stockfish win probability (`UCI_ShowWDL`) is within a tolerance of the best, for example 3-5%.
  * Variant B: a GPL-3 fork of Stockfish with the bonus applied to root moves (like the old contempt), built with the
    existing `tools/build-stockfish.sh`.
* **Why:** AggroChess's search and net are far behind Stockfish's. Making AggroChess as strong as Stockfish takes years;
  making Stockfish play like Tal within a tolerance takes weeks. 2.0.9's "Sound Tal" is the inverse (Stockfish vetoes
  AggroChess's blunders), and the hybrid is its logical end.
* **Risk:** a different style. Fewer speculative sacrifices: only the ones Stockfish finds playable. Keep it a third
  engine mode, never a replacement. **Measure the gap first** (AggroChess vs Stockfish lite at a bullet budget in Node).
  If it is small, skip this.
* **Inspiration:** Lc0's WDL rescaling and contempt at the root, Stockfish's old contempt, "style selectors" built on
  MultiPV.

### 4.2 NNUE v2 with enough data
* **What:** the current net is `(768 → 256) × 2 → SCReLU → 1` with 8 output buckets. Candidates are 384 or 512 first
  (cheap on the phone), then 768 or 1024, with 4-16 horizontally mirrored king input buckets and Finny-table refreshes.
  Data: 0.5-2 B positions of native multi-threaded self-play (about 5 k soft nodes per move, random 8-ply openings,
  adjudication), trained with bullet (WDL/eval mix 0.3-0.5). Optionally, positions relabelled by Stockfish: stronger
  labels, but no longer "AggroChess's own judgement", so an owner decision.
* **Why:** the eval sets the ceiling. 2.0.3's attempt (768×3 king buckets → 512, 6× the weights, trained on **6.7 M**
  positions) lost 63-119 Elo because of data starvation; the idea itself was sound.
* **Cost on the phone:** accumulator work scales with the hidden size, and the NNUE is about 10% now. 512 adds about
  10% of time, 1024 about 30%. The gate is an SPRT at equal time with the nps loss included.
* **Inspiration:** every top engine since 2021, and the bullet trainer.

### 4.3 Correction history
* **What:** tables indexed by side to move and, separately:
  * a pawn-structure key;
  * a non-pawn key per colour;
  * the previous two moves (continuation correction).

  They learn `search_score − static_eval` (weighted by depth) at nodes where that is meaningful: not in check, the best
  move quiet or none, and the bound consistent. The corrected eval drives RFP, futility, NMP, razoring and `improving`.
  The TT keeps the raw eval.
* **Why here:** static eval = NNUE + a large personality term (§2), so its errors are systematic and position-type
  dependent, which is exactly what corrhist learns. It does not erase the style: the search scores it learns from include
  the personality.
* **Cost:** about 150 lines, a few table lookups per node. Pawn and non-pawn keys are cheap multiply-xor hashes of
  bitboards (like `pawn_structure`'s key in eval.rs), with no incremental update needed.
* **Inspiration:** Stockfish 2024 (pawn, non-pawn, minor-piece, continuation corrhist), Caissa, Stormphrax.

### 4.4 Keep partial iterations; node-fraction time management
* **What:** today `search_position_inner` does `if stop && depth > 1 { break; }` before reading the PV, so a stopped
  iteration is discarded entirely. Instead, keep a root-move list (score, previous score, PV, nodes). The moment a root
  move completes a full-window search with a score above alpha it becomes the best move, as in Stockfish. On a stop,
  play it. Keep `root_best_sb` (the sacrifice bonus bookkeeping) consistent. Then scale the soft limit by the share of
  root nodes spent on the best move: low share → think longer, high share → stop earlier. That goes on top of the
  existing stability and score-drop factors.
* **Why here:** ChessVision ends searches from outside all the time: delay-mode stops at soft, JSPI and stop-word stops,
  ponder stops, hard limits. The last iteration is 40-60% of a search, so on average about 25% of every stopped search's
  time is thrown away. No other engine is stopped this often.
* **Cost:** low. Measure with the stop-at-soft emulation of item 0.
* **Inspiration:** Stockfish (`rootMoves`, `bestMoveChanges`, the effort/nodes TM), Ethereal and Berserk node-fraction TM.

### 4.5 Personality → an NNUE "Tal head"
* **What:** keep the trained accumulator and add a second output layer (or one per bucket) that regresses
  `eval::personality`, with one head for "engine to move" and one for "engine not to move", because the personality is
  asymmetric. Training labels are **free**: run `eval::personality` on any set of positions, natively, at millions per
  minute. The runtime cost is one more 512-wide dot product (about 1-2% of time), replacing `eval::compute`'s 13-15%.
  Aggression becomes a multiplier on the head's output, so it can be tuned continuously at run time.
* **Why:** it is the single biggest leaf hotspot, and it cannot be skipped lazily: 29% of evaluations carry 100 cp or more
  of personality (§2), so any margin-based shortcut distorts the search.
* **Risk:** king danger is quadratic in the attackers and a linear head on SCReLU features may not fit it well. Measure
  the regression error first (RMSE, and the share of evaluations off by more than 30 cp), then SPRT plus the Tal gate.
  If one head is too weak, a tiny 32-unit hidden layer on the accumulator for the head only is still cheap.
* **Inspiration:** Stockfish's first NNUEs were trained on positions scored by its classical eval. Distilling a
  hand-written eval into a net is how NNUE began.

### 4.6 Staged move picker
* **What:** stages:
  1. TT move (legality by `is_legal`), before any generation;
  2. good captures and queen promotions, scored by MVV-LVA plus `capt_hist`, with SEE run lazily at pick time (losers
     deferred);
  3. killers, then the counter move;
  4. quiets: generated and scored only when reached;
  5. bad captures;
  6. underpromotions.

  Qsearch gets the same structure with fewer stages.
* **Why:** §2's counters: 31.5 moves generated and scored, 11.85 looked at, 86% of cutoffs on the first move. Selection
  sort over 31 moves 12 times is about 300 comparisons per node on top of that.
* **Identity:** keep it bit-identical: the same score function, the same tie order (generation order inside a
  category), the same SEE thresholds. Prove it with the signature and the 145-step `--diff` before any ordering tuning.
  Leave the in-loop `quiet_score` as is (see §2: it is not redundant).
* **Inspiration:** Stockfish `movepick.cpp`, Ethereal `movepicker.c`.

### 4.7 Search refinement bundle (one SPRT each)
* **ttPv flag:** bit 15 of the TT data word is free (the move uses 15 bits). Use it for less LMR and less pruning in
  ex-PV subtrees.
* **History pruning:** prune quiets with `hist < −K·depth` at shallow depth.
* **ProbCut:** at depth ≥ 5, captures that SEE above `beta + margin`, verified by qsearch then a shallow search.
* **Singular double and triple extensions:** when `s < s_beta − margin`, with a per-path extension budget.
* **Qsearch TT move first** (qsearch probes the TT but orders by MVV-LVA only today) plus capture history.
* **Threat-indexed butterfly history** (from and to squares attacked by lesser pieces) and **pawn-structure history**.
* **LMR cutoff count:** reduce more when the child had many fail-highs.
* **50-move eval scaling:** `eval × (200 − rule50) / 200`. It helps convert won positions against bots that shuffle.
* **Inspiration:** Stockfish, Berserk, Stormphrax, Koivisto.

### 4.8 TT redesign and the WASM prefetch
* **What:**
  * Entries of 10 bytes (16-bit key, 16-bit move with the ttPv bit, 16-bit score, 16-bit eval, 8-bit depth, 8-bit
    bound/age), 3 per 32-byte cluster: 1.5× the entries per MB and 3-way instead of 2-way.
  * Replacement value `depth − 8·age_diff + 2·pv`.
  * The threaded build keeps lock-free relaxed atomics; torn entries are caught by `is_legal` and the bounds, as in
    Stockfish.
  * **Prefetch:** WASM has no prefetch instruction, but a volatile load of the child's bucket issued as early as possible
    (right after the child board exists, before the extension and LMR logic) lets an out-of-order core overlap the miss.
    Big phone cores have deep reorder buffers, and a 32 MB TT is mostly beyond the phone's caches.
* **Why:** the TT probe is 9.6% of time, and the threaded build's single shared table (main + helpers + ponder) is under
  more pressure than any single-search table.
* **Gate:** the layout is a search change (SPRT). The prefetch is identical (node counts equal, measured) and needs a
  phone or Chromium timing.

### 4.9 `SearchConfig` snapshot and const-generic node types
* **What:**
  * Load the ~100 tuning atomics (and `noprune`'s `OnceLock`) once per iteration into a plain struct on the `Searcher`.
    `TAL_MODE` changes per depth, so the snapshot is taken at the start of each iteration.
  * Then `fn search<const PV: bool, const DEEP: bool>` and `qsearch<const DEEP: bool>`, so the non-deep hot path has none
    of the deep-mode checks (fortress, stalemate box, mate probe, OCB scale, draw escape).
* **Why:** 192 relaxed loads in `search.rs`, several in the move loop. LLVM cannot keep atomics in registers across calls.
* **Identity:** yes, if knobs never change during an iteration (they do not, except the per-depth `TAL_MODE`).
* **Inspiration:** Stockfish's `template <NodeType nodeType> search()`.

### 4.10 Persistent history
Keep `history`, `cont_hist`, `capt_hist`, `counter` (and the corrhist tables) across the moves of one game. Halve them at
each search start, and reset at a new game or `clear_hash`. The threaded build stops zeroing 1.2 MB per helper per
search (`mt_scratch::acquire`) and keeps a history per slot.

### 4.11 Lazy SMP refinements
* **ABDADA-lite:** a small shared table of (key, move) "being searched" at depth ≥ 6; the other threads search those
  moves last.
* More depth diversity, and the per-slot persistent histories of 4.10.
* Phones are big.LITTLE (Dimensity 9500: 1 + 3 + 4 cores of three sizes). Lazy SMP tolerates that, so keep threads at
  `cores − 1`.

### 4.12 Own move-generation core
cozy-chess keeps fully legal generation (pins and checkers updated on every `play_unchecked`: 3.4%, 9.5% in deep mode)
and is inlined into `search`. A pseudo-legal staged generator with lazy legality and a 16-bit move type fits the staged
picker better. It is high effort. It stays bit-identical only if the generation order is reproduced exactly, so do it
after item 6 has proven what order is needed.

### 4.13 Bot-aware contempt and aggression
ChessVision already reads the opponent's name. A table of bot rating → `CONTEMPT` / `SACRIFICE_BONUS` / aggression
(through `set_option`) avoids draws against weak bots and limits speculation against the strongest. Cheap. It changes
results, not engine strength.

### 4.14 Build-level
* Try `+relaxed-simd` for AggroChess. That alone is identical; it pays off with an i8-quantised layer in a v2 net.
* `wasm-opt -O4 --converge`.
* Remove the panic location strings. Do that with `-Zlocation-detail=none` where the toolchain allows it, or with
  `panic = "immediate-abort"`, both after checking that they are available. Then moving code no longer changes the
  binaries, which makes §5's split painless.
* Unchecked indexing where indices are proven (`cont_hist` is a `Vec<i16>`, so every access is bounds-checked).
* Keep each change only if measured.

### 4.15 Personality soft clamp
A 2 122 cp personality can override a decisive material verdict. A `tanh`-style clamp (for example ±400) is a style
and strength knob. Its sign is unknown: SPRT it plus the Tal gate.

### 4.16 Tiny endgame knowledge
A KPK bitbase (about 24 KB), maybe 3-4-man WDL. It matters little against bots; AggroChess already has fortress and OCB
logic.

### 4.17 Stockfish side
Stockfish 19 lite is far above every chess.com bot. The big net would add about 70 MB for a gain that does not show
against bots. Threads, hash and relaxed SIMD are already done. Leave it, unless item 1's variant B forks it.

### 4.18 No gain or not worth it (the "none" end)
* **Rewriting AggroChess in C++, Zig or AssemblyScript:** the same LLVM backend gives the same WASM. The cost is the
  algorithms, not the language.
* **NNUE on WebGPU:** alpha-beta needs one evaluation per node with microsecond latency; a GPU round trip is milliseconds.
  It only suits MCTS/Lc0-style engines.
* **Rewriting the JavaScript extension for speed:** the engines run in workers and JavaScript overhead per move is
  milliseconds. Split it for maintainability (§5), not for speed.
* **Eval cache:** measured in 2.0.2 (A3): the TT already serves the evaluations.
* **Bigger hash:** measured in 2.0.6: no depth gain at 128 vs 32 MB.
* **WASM PGO:** `wasm32-unknown-unknown` has no profiler runtime, and native profiles do not map onto WASM IR.
* **Lazy personality with a margin:** the personality is too large (§2).
* **Caching `quiet_score` as a free speed-up:** measured: it changes the search (§2). It is only acceptable as an
  SPRT'd change.

---

## 5. Rewrite or not, and splitting the code base

### Verdict
* **AggroChess engine: yes, a structured internal rewrite of the search core, never big-bang.** Declare a hard fork
  ("AggroChess-CV") at 4.6.1. Items 6, 8, 9 and 12 touch every hot function, so tracking upstream line by line
  (`upstream.diff`, the "line-neutral" rule) stops being worth its cost. Replace those with **search-identity gates**
  (signature + the 145-step `--diff`) and SPRT. Record the fork point (upstream commit 4d7692e + the last
  `upstream.diff`) once. Upstream fixes can still be ported by hand.
* **Language:** no (§4.18).
* **Stockfish:** do not touch, except item 1 variant B.
* **JavaScript extension:** no rewrite; split it.

### Why split at all
Large files with one shared global scope are the main cost for the AI models doing the work. A 2 571-line
`background.js` or a 1 160-line function has to be read whole to change ten lines, edits collide, and invariants hide.
Files of 200-600 lines with a header comment stating their invariants let a model read only what a task needs.

### Rust layout (target)
```
src/lib.rs               exports + I/O only (≤ 400 lines)
src/options.rs           set_option / get_option tables
src/web_clock.rs, src/mt.rs        (as now)
src/board_util.rs        is_capture, attackers_to, see_ge/see, piece_attacks, quiet_gives_check
src/search/mod.rs        Searcher, search(), qsearch()
src/search/tt.rs         TranspositionTable (+ global TT, mt override)
src/search/movepick.rs   the staged picker (item 6)
src/search/history.rs    butterfly / continuation / capture / correction history
src/search/knobs.rs      the ~100 tuning statics + SearchConfig snapshot (item 9)
src/search/sac.rs        SacParams, sacrifice bonus, tal_candidates, hangs_material, leaves_material
src/search/root.rs       iterative deepening, aspiration, time management, partial iterations (item 4)
src/search/looks.rs      Tal's look, rescue look, prime_forcing_lines, sub_search
src/search/swindle.rs    swindle_pick
src/search/smp.rs        helpers, voting (threaded build)
src/eval/{mod,hce,personality,endgame}.rs   assembly / classical / personality / fortress-OCB-stalemate-box
src/nnue/{mod,simd_wasm,simd_x86}.rs
src/bin/aggro_uci.rs     native UCI (item 0)
```
**How:**
1. Freeze the baselines (signature, `--diff` outputs of all three builds).
2. Move code verbatim, one module per commit, changing visibility only.
3. Gate every commit with identical signatures and an identical 145-step `--diff`.
4. Accept that the binaries' bytes change (the panic locations embed file:line) and record new sha256. The alternative
   is to turn location strings off first (§4.14).
5. Retire `upstream.diff` and the line-neutral rule in the same release, with a note.

Do this split **before** items 6, 8 and 9: their diffs then land in small files.

### JavaScript layout (target)
* `background.js` → `bg/sf.js`, `bg/sf-ponder.js`, `bg/hit-topup.js`, `bg/hybrid.js`, `bg/aggro.js`, `bg/aggro-mt.js`,
  `bg/lifetime.js`, `bg/ports.js`, `bg/ponder-pool.js`, `bg/ponder-job.js`, `bg/games.js`, `bg/messages.js`. Its
  existing `// =====` sections are the seams.
* `content.js` → `content/*.js`.
* `settings.js` → `settings-schema.js` (DEFAULTS / LIMITS / ENUMS / sanitize) plus `cv-engine.js` and `cv-ponder.js`
  (pure helpers).

**How, with no build step:** MV2 classic scripts listed in `manifest.json` (`background.scripts`, `content_scripts.js`)
share one global scope, so no imports or exports are needed.
* **Single source of load order:** `tests/_fakebg.js` and `tests/_load.js` read the lists from `manifest.json` instead
  of their own hard-coded arrays.
* **Proof of a pure move:** load the old monolith and the new files into two `vm` contexts, then compare the set of
  global names and every function's `toString()` (whitespace-normalised). Equal means nothing but location changed.
* **Constraint:** changing `background.scripts` is a manifest change, so it **needs the owner's approval** (project
  rule). New content scripts are already allowed.

---

## 6. Gates (how anything here gets accepted)

1. **Identical search** (pure speed-ups, refactors):
   * `tests/engine-signature.test.js`, plus `node tests/bench-engines.js --diff OLD NEW` identical: 145 steps × clock
     steps 0.1 / 0.037 / 0.013 ms; plain, SIMD, and threaded at 1 thread.
   * nps as the median of ≥ 5 interleaved runs, Node SIMD + Chromium.
2. **Search or eval change:**
   * SPRT natively: `elo0=0 elo1=3-5` at STC then LTC for gainers; `elo0=−4 elo1=0`-style non-regression for
     simplifications and speed trades.
   * The **Tal gate**: sacrifices per game no more than 10% (relative) below baseline, and the famous/puzzle solve count
     at the bullet budget not lower.
   * The time-safety gate: `tests/bench-presets.js`, no search over hard + 50 ms.
   * Behind a `set_option` knob, so the old behaviour is one value away.
3. **Device:** anything that needs real Firefox or the phone is marked unverified, with the Copy-debug-info fields the
   owner should read.
