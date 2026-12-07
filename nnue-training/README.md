# AggroChess NNUE retraining: gen1, gen2, L1 and B50

**B50** is the network now in `engine-src/aggrochess/aggro.nnue` (branch `b50-nnue`). This folder keeps everything else from the retraining project that produced it:

- the networks (gen1, gen2, L1, B50)
- the reports
- the training, game-generation, gate, match and Stockfish ladder results
- the converter that turned Leela Chess Zero training data into AggroChess training data
- the scripts used for the tests

The training ran from 2026-12-04 to 2026-12-07 on a 16-core AWS machine (AMD EPYC 9R14), with the native AggroChess 4.7.0 engine (`v4.7.0-8-g8a62bc7`).

**Not used by the extension.** Nothing here is loaded or packaged at runtime. `tools/package.sh` only packages the manifest's files, the popup, `engine/`, `LICENSE` and `allowed-pages.txt`.

Full details: [`reports/SUMMARY.md`](reports/SUMMARY.md). What 4.7.0 changed compared with 4.6.1: [`reports/UPGRADE_NOTES_4.7.0.md`](reports/UPGRADE_NOTES_4.7.0.md).

---

## The networks (`nets/`)

| File | sha256 (`.nnue`) | What it is |
|---|---|---|
| `gen1.nnue` | `39833e94…a6f4ea3` | Original AggroChess net, trained further on self-play games played by the original net. |
| `gen2.nnue` | `e71b449a…a194e10` | gen1 trained further on 110 M self-play positions. On `main` before B50 (PR #19/#20). |
| `L1.nnue` | `60259de5…3723ced` | gen2 trained further on 330 M positions from Leela Chess Zero's training games only. |
| `B50.nnue` | `0c13e865…a357a00a2` | **The winner.** Average of gen2 and L1, weight by weight: 0.5·gen2 + 0.5·L1. |

- **`.nnue`** is the quantised file the engine loads: 401,960 bytes, header `AGNN`, 768 inputs → 256 per side → 8 output buckets.
  - Native engine: run it with `AGGRO_NET=nets/B50.nnue aggro_chess`.
  - Extension: it is built into the wasm from `engine-src/aggrochess/aggro.nnue`.
- **`.nnue.f32`** holds the same net's float weights (803,872 bytes). The trainer (`aggro_trainer`) can continue training from it without rounding loss. The engine does not use it.

### How much data each net was trained on

"Positions" counts unique training positions. "Samples" counts positions × epochs, the total number of times the trainer saw a position.

| Net | Starts from | Trained on in this step | Epochs | Samples this step | Unique positions behind the net, whole history |
|---|---|---|---|---|---|
| original `aggro.nnue` | – | upstream: "about 3.1 million positions" of self-play (AggroChess 4.0.0 release notes; not part of this project) | not recorded | not recorded | ~3.1 M |
| **gen1** | original | **20,045,842** own self-play (gen1 9,244,384 + gen1b 10,801,458; games played by the original net) | 25 | 501,146,050 | 20.0 M + ~3.1 M |
| **gen2** | gen1 | **110,049,336** own self-play (gen1 + gen1b + gen2 30,001,426 + gen2b 60,002,068; gen2/gen2b played by gen1) | 25 | 2,751,233,400 | **110.0 M** own (includes gen1's 20.0 M) + ~3.1 M |
| **L1** | gen2 | **330,474,198** Leela positions only | 25 | 8,261,854,950 | **440.5 M** = 110.0 M own + 330.5 M Leela, + ~3.1 M |
| **B50** | – (no training: 0.5·gen2 + 0.5·L1) | nothing new | – | – | **440,523,534** = 110,049,336 own (25.0%) + 330,474,198 Leela (75.0%), + ~3.1 M from the original |

- **All training steps:** learning rate 0.001, wdl 0.3 (target = 0.7 · search-score win chance + 0.3 · game result), 16 threads, 50,000 positions held back for validation.
- **Total samples behind B50:** gen1 0.50 B + gen2 2.75 B + L1 8.26 B = **11.51 B**. B50 takes half its weights from gen2, which never saw Leela data.
- **Own self-play positions** were made with `aggro_chess datagen`:
  - 16 threads, 3000 nodes per move (hard limit 8×)
  - random 8–9-ply openings, AggroChess personality off
  - `AGGRO_SACS=15`: in 15% of the games up to 2 sacrifices are played on purpose
  - Seeds: gen1 11, gen1b 12, gen2 21, gen2b 22
- **Leela positions** were converted from Leela Chess Zero's public training data (`storage.lczero.org`):
  - Run test91, 2026-09-01 to 2026-12-06, every other hourly file: 1,148 files, 487,504,420 raw positions.
  - Removed: Chess960 games, the first 8 plies, positions in check, positions whose best move is a capture.
  - Scores: Leela's best_q turned into centipawns as 800·atanh(Q).
  - Details: `reports/SUMMARY.md` A.4–A.5.
- **Not in this folder:** the 3.4 GB of self-play data and the 10.6 GB of converted Leela data are too large for git. They can be regenerated with the commands above and with `converter/` plus `leela-tar-lists/`.

### Results in one table
10s+0.1s, one thread. Gates: 30 s per position, one run each.

| Net | vs gen2 | vs original | Famous (F2 ignored) | Puzzles | Extra (report only) | Sacrifice rate | Stockfish ladder* | Bench nodes |
|---|---|---|---|---|---|---|---|---|
| original | −49.3 ± 20.6 (match5) | – | 12/12 | 7/7 | 4/5 | 99.4–99.6% | 2282 ± 21 | 170,599 |
| gen1 | −27.9 ± 19.9 (match4) | not measured directly | not measured | not measured | not measured | – | – | not measured |
| gen2 | – | +49.3 ± 20.6 | 11/12 (F2 only) | 7/7 | 4/5 | 98.2–99.8% | 2301 ± 28 | 184,718 |
| L1 | +94.7 ± 29.0 (500 g) | – | **fails F8** | 7/7 | 2/5 | 99.0% | 2396 ± 26 | 128,417 |
| **B50** | **+47.9 ± 19.9** (1000 g) | **+129.8 ± 22.2** (1000 g) | 11/12 (F2 only) ✔ | 7/7 ✔ | 2/5 | 99.4–99.7% | **2398 ± 16** | 127,544 |

\* Stockfish 16's own rating scale (UCI_Elo), Ubuntu SSE2-only build, 10s+0.1s. Approximate; not CCRL, Lichess or FIDE.

L2, L3, B75 and L1 with OUT_SCALE 43 were also tested and rejected. Their nets are not in this folder; the results are in `reports/` and `gates/`.

---

## Every file

### Top level
- `README.md`: this file.
- `NOTICE_LEELA_DATA.txt`: credit and licence for the Leela Chess Zero training data (ODbL 1.0 / DbCL 1.0). L1 and B50 were trained partly on it; gen1 and gen2 were not.

### `nets/`
- `gen1.nnue`, `gen1.nnue.f32`, `gen2.nnue`, `gen2.nnue.f32`, `L1.nnue`, `L1.nnue.f32`, `B50.nnue`, `B50.nnue.f32`: see the tables above.

### `reports/`
- `SUMMARY.md`: the full report.
  - A: timeline
  - B: data and training table
  - C: what B50 is made of, with the weight comparison
  - D: every evaluation, gate, match and ladder result
  - E: limits and caveats
- `UPGRADE_NOTES_4.7.0.md`: what AggroChess 4.7.0 changed compared with 4.6.1 (threads in the sacrifice searches), with notes for porting it to the extension's WebAssembly build.
- `weights_report.md`: per-layer weight differences between the original, gen2, L1 and B50 (made with `tools/leela/weights.py`).
- `RESULTS_L3_ladder.txt`: the running results table kept during the project (L1, L2, L3, the scale test, blends, ladders).

### `training-logs/`
- `gen1_train.log`, `gen2_train.log`, `L1_train.log`: trainer output: the data files with their position counts, then train/val loss and time per epoch.
- `hold_<net>.txt`: loss of each net (orig, gen2, L1, L2, L3, B75, B50) on two fixed samples. One is 68,446 positions from 2 Leela files kept out of training; the other is 75,250 own self-play positions from `gen2b_15.bin`.

### `datagen-logs/`
- `gen1_datagen.log`, `gen1b_datagen.log`, `gen2_datagen.log`, `gen2b_datagen.log`: progress of each self-play run (positions, games, positions per second). The last line is the final count.

### `gates/` (the tactical test positions and their results)
- `famous.epd`, `puzzles.epd`, `puzzles_extra.epd`: the gate positions, from AggroChess `tests/`.
  - Must-pass: famous (F2 ignored) and puzzles.
  - The extra positions are reported only.
- `f8.epd`: position F8 alone (run 3× per net).
- `RESULTS_phase4.txt`: the first gate table (gen2, L1, L2).
- `epd.log` (gen2/L1/L2), `epd_L3.log`, `epd_L1s43.log`, `epd_blends.log` (B75/B50), `epd_orig.log`: move found per position, expected move, score, OK/FAIL.
- `f8_runs.log`, `f8_L1s43.log`, `f8_blends.log`: the 3× F8 runs.
- `bench.log`, `bench_L3.log`, `bench_L1s43.log`, `bench_blends.log`, `bench_orig.log`: `aggro_chess bench` node counts.

### `matches/` (AggroChess vs AggroChess, fastchess, 10s+0.1s, one thread)
- For each match `<A>_vs_<B>_<games>`:
  - `.json`: fastchess's result file
  - `.pgn.xz`: all games (unpack with `xz -d`)
  - `.log.xz`: fastchess's output
- The matches:
  - `L1_vs_gen2_500`, `L2_vs_gen2_500`, `L3_vs_gen2_500`, `L1s43_vs_gen2_500`
  - `B50_vs_gen2_500`, `B50_vs_gen2_1000`, `B50_vs_aggro_1000` (aggro = the original net)
- `pre-leela/match1…match5`: matches from before the Leela work.
  - match1/2: "new vs old"
  - match3: gen2ckpt vs gen1
  - match4: gen2 vs gen1
  - match5: gen2 vs the original
  - They used random opening order with SPRT, so they are not set up exactly like the later matches.

### `ladder/` (Stockfish 16 ladder)
- `fit.txt`: ladder 1 (original, gen2, L1, L3), 100–300 games per level.
- `fit_600.txt`: ladder 2 (original, B50), 600 games per level.
- `<net>_sf<level>_<games>.json` / `.pgn.xz`: each level's fastchess result and games. The raw logs (~160 MB of Stockfish output) were not kept here.

### `converter/` (Rust crate `leela2agg`)
- `Cargo.toml`, `Cargo.lock`, `src/main.rs`. It reads Leela V6 training files (`.tar` of gzipped records) and writes AggroChess's 32-byte training records.
  - `verify <tar> …`: checks the board orientation against Leela's legal-move mask.
  - `convert <out> <skip> <tars…>`: filters and writes.
  - `scorestats`: prints score and result statistics.
- Build: `cargo build --release`.

### `leela-tar-lists/`
- `selected.txt`: the 1,148 Leela files used (name and size).
- `test5m.txt`: the first 18, converted in the test step.
- `phase2_done.txt`: the 1,130 converted in the main step.
- `holdout.txt`: the 2 files kept out of training.

### `tools/`
These scripts point at paths on the AWS machine (`$HOME/AggroChess`, `$HOME/leela`), so adjust paths before reusing them.

- `tools/gates/`:
  - `epd.py`: runs the gate positions through a UCI engine.
  - `match.sh`: the fastchess match command.
  - `llr.py`: pentanomial LLR.
  - `ladder*.sh`, `probes.sh`, `ladderfit.py`: Stockfish ladder runs and fit.
  - `b50_long.sh`: the two 1000-game B50 matches.
  - `L1.sh`, `L2.sh`, `L3.sh`, `B50.sh`, `B75.sh`, `L1s43.sh`: wrappers that start the engine with a given net.
  - `sac/`: Rust sacrifice counter for PGNs.
- `tools/leela/`:
  - `phase2.sh`: download and convert in batches.
  - `L1.sh`, `L2.sh`, `L3.sh`: trainer commands.
  - `holdloss.py/.sh`: holdout loss.
  - `evalcomp.py`, `corr.py`: eval comparison and correlation.
  - `calib.py`: score-to-result calibration.
  - `weights.py`: weight comparison.
  - `uci_cmp.py`: compares UCI results between engine versions.

## Licence
- The networks are trained weights of AggroChess (GPL-3.0, © Rinarto Gibson, <https://github.com/PhelRin/AggroChess>).
- L1 and B50 were also trained on Leela Chess Zero training data, licensed under the Open Database License (ODbL) 1.0 and its contents under the Database Contents License (DbCL) 1.0. See `NOTICE_LEELA_DATA.txt`. Keep that notice with any copy of L1 or B50, including the extension's engine.
