# AggroChess NNUE retraining and the Leela experiment: summary

Written 2026-12-07 ~18:30 UTC from the logs, files and measurements on this machine. Where something was not written down anywhere on the machine, it says "not recorded".

**Result:** **B50** (0.5·gen2 + 0.5·L1, where L1 is gen2 fine-tuned on Leela data) is the only Leela-derived net that passed the must-pass gates (famous with F2 ignored, puzzles) and beat gen2 by more than +10 Elo:
- vs gen2: +47.9 ± 19.9 Elo (1000 games)
- vs the original aggro.nnue: +129.8 ± 22.2 Elo (1000 games)
- sacrifice rate 99.4–99.7%

Sources: `~/AggroChess/*.log`, `~/AggroChess/match*.log`, `~/.bash_history`, the two earlier Claude session transcripts in `~/.claude/projects/` (datagen and training commands), `~/leela/**`.

---

## A. Timeline and what was done

### A.1 Budget, hours and cost
- **Leela experiment budget clock** (`~/leela_budget.txt`): start Sun 2026-12-06 16:55:33 UTC, hard stop Wed 2026-12-09 09:55:33 UTC (65 h).
- **Used at the time of writing** (`~/budget_check.sh`, when both reports were finished, 2026-12-07 ~18:30 UTC): **25.59 h → $21.75** at $0.85/h. This counts wall-clock time, including hours the machine sat idle waiting for replies.
- **Work before 16:55 UTC Dec 6** (gen1, gen2, gen2b, matches 1–5): instance hours and cost are not recorded. That work ran from about 2026-12-04 20:29 UTC (first command in the transcript) to 2026-12-06 ~16:43 UTC (end of that session's transcript).

### A.2 Own self-play data and nets (before the Leela clock)
All datagen runs: `aggro_chess datagen <prefix> <threads> <positions> [soft-nodes] [seed]`.
- Games start from 8 or 9 random plies; lopsided openings are thrown away.
- Every move is searched to a soft node budget, with a hard limit of 8× that.
- The personality is off. Quiet positions are written with the search score and the game result.
- `AGGRO_SACS=15`: in 15% of games (`rng.below(100) < 15`), up to 2 plausible sacrifices are played instead of the best move, from ply 12–41 onward and only while |score| < 400.

1. **gen1 datagen**, 2026-12-04 20:32 UTC (transcript).
   - Command: `AGGRO_SACS=15 aggro_chess datagen data/gen1 16 20000000 3000 11`. No `AGGRO_NET`, so the teacher was the original embedded aggro.nnue.
   - Last log line: 9,226,339 positions / 100,593 games. Files: 16 × `data/gen1_*.bin`, **9,244,384 positions**, last write 21:40 UTC.
   - Why it stopped at 9.2M of the 20M target: not recorded.
2. **gen1b datagen** (from `~/.bash_history`).
   - Command: `AGGRO_SACS=15 aggro_chess datagen data/gen1b 16 10800000 3000 12`. Teacher: the original net.
   - **10,801,458 positions**, 117,765 games; files finished 2026-12-05 00:41 UTC. Start time not recorded.
3. **gen1 training** (from `~/.bash_history`).
   - Command: `THREADS=16 aggro_trainer train gen1.nnue 25 0.001 0.3 aggro.nnue data/gen1*`. Starts from the original's quantised weights.
   - 20,045,842 positions; final epoch train 0.008089 / val 0.008287; 323 s. `gen1.nnue` written 2026-12-05 00:55 UTC.
4. **Side experiments, 2026-12-05 13:04–13:49 UTC.** All from aggro.nnue on gen1 data; none was carried forward.
   - blend50/blend75 (aggro + gen1)
   - v_a: 8 epochs, lr 0.0003 → val 0.009338
   - v_b: 5 epochs, lr 0.0001 → val 0.010187
   - v_c1/v_c2/v_c3: with `anchor=1@data/anchor_puzzles.bin` → val 0.009381 / 0.008658 / 0.009356
5. **match1 / match2** (new vs old, 1000 games each): +28.55 ± 20.92 and +32.41 ± 20.74. `new.sh` points to gen1.nnue today; which net it pointed to at match time is not recorded.
6. **gen2 datagen**, 2026-12-05 15:19 UTC.
   - Command: `AGGRO_NET=gen1.nnue AGGRO_SACS=15 aggro_chess datagen data/gen2 16 30000000 3000 21`. Teacher: gen1.
   - **30,001,426 positions**, 315,899 games.
7. **gen2ckpt**, 2026-12-05 19:00 UTC: from gen1.nnue on gen1 + gen1b + gen2 (50,047,268 positions), 25 epochs, lr 0.001, wdl 0.3; final train 0.008081 / val 0.008252, 779 s.
   - match3 gen2ckpt vs gen1, 500 games: +5.56 ± 29.34.
8. **gen2b datagen**, 2026-12-05 19:30 UTC.
   - Command: `AGGRO_NET=gen1.nnue AGGRO_SACS=15 aggro_chess datagen data/gen2b 16 60000000 3000 22`. Teacher: gen1.
   - **60,002,068 positions**, 632,225 games.
9. **gen2 training**, 2026-12-06 13:31 UTC.
   - Command: `THREADS=16 aggro_trainer train gen2.nnue 25 0.001 0.3 gen1.nnue data/gen1*.bin data/gen2*.bin`. Starts from gen1's quantised weights.
   - 110,049,336 positions; final train 0.008024 / val 0.008060; 1706 s. `gen2.nnue` written 14:00 UTC.
10. **match4** gen2 vs gen1 (1000 games): +27.85 ± 19.90. **match5** gen2 vs original (1000 games): +49.32 ± 20.60.

### A.3 Leela experiment (budget clock running)
11. **Disk** grown to 400 GB (root fs 387 G).
12. **Phase 0 recon**, 2026-12-06 ~16:56 UTC.
    - `storage.lczero.org/files/training_data/` is reachable without login. License: ODbL 1.0 / DbCL 1.0.
    - Run test91 (run2) is the only active run.
    - Download: 1.9 MB/s per connection, 7.9 MB/s with 4 connections at once.
    - One 62.6 MB tar held 2,556 games / 297,886 positions. Format: V6 records, input_format 1, 8,356 bytes each.
13. **Phase 1 converter** (`~/leela/conv`, Rust, `leela2agg`). Details in A.4.
14. **Phase 2 download/convert**, 2026-12-06 17:53–19:15 UTC (81 min).
    - Source: test91, every other hourly tar, Sep 1–Dec 6 2026: 1,148 tars (1,130 in Phase 2 + 18 in the Phase 1 test). 102.2 GB of tars by listing size; 100,550 MB downloaded in Phase 2.
    - 12 connections at once, ~21 MB/s. Raw tars were deleted after each batch of 48.
    - **330,474,198 positions** kept, 10.6 GB, in `~/leela/out/test5m.bin` and `l2_b000…023.bin`.
15. **Holdout**: 2 test91 tars that Phase 2 skipped (20261005-0017, 20261107-1017) → `~/leela/holdout/leela_holdout.bin`, 684,452 positions from 8,484 games.
16. **L1**, 2026-12-06 19:15–20:34 UTC. **L2**, 20:35–23:36 UTC.
17. **Gates** for gen2/L1/L2 and **matches** L1 and L2 vs gen2, 2026-12-07 ~04:00–04:41 UTC.
18. **F8 ×3** (L1, gen2), then **L3**, 05:00–06:45 UTC, then L3's gates and match (06:48–07:02).
19. **Stockfish ladder 1** (original, gen2, L1, L3), 07:03–08:53 UTC (110 min).
20. **OUT_SCALE 43 test** on L1, ~13:27–13:46 UTC. Separate binary in `~/leela/bin_scale`; the original binary was not changed.
21. **Blends B75 and B50**, 14:11 UTC; their gates; B50 matches 14:19–15:29 UTC.
22. **Stockfish ladder 2** (original, B50; 600 games per level), 15:45–17:25 UTC (1.66 h).
23. **chessvis commit**: branch `b50-nnue` from `origin/main` 7b2f60e, commit **b8bec02**, 2026-12-07 17:26:28 UTC.
    - `engine-src/aggrochess/aggro.nnue` replaced by B50 (sha256 `0c13e865d323ab2d92a5a63f5ce67b5d827f1cd62ed52438ec3c9aca357a00a2`, 401,960 bytes).
    - `NOTICE_LEELA_DATA.txt` added.
    - This session did not push. The reflog shows `refs/remotes/origin/b50-nnue … update by push` at **17:49:49 UTC**, a push made outside this session.

### A.4 The Leela converter (`~/leela/conv/src/main.rs`)
- **Input:** V6 training records (8,356 bytes):
  - 1858 policy floats
  - 104 bit planes
  - castling bytes, side to move, rule50, invariance byte
  - root_q, best_q, …, result_q, …, best_idx
- **Board:** taken from planes 0–11 (current position: our P N B R Q K, their P N B R Q K), side to move, castling and rule50. En passant is derived from the previous position's planes.
- **Orientation check:** all 4 bit-order/flip hypotheses were tested against the policy's legal-move mask (a policy entry ≥ 0 means the move is legal). On 100 games (12,588 positions), share of positions whose legal moves matched exactly:

  | Hypothesis | Exact match |
  |---|---|
  | bits reversed within each byte + vertical flip when Black is to move | **98.12%** |
  | bits reversed, no flip | 49.24% |
  | normal bit order, flip | 1.49% |
  | normal bit order, no flip | 0.75% |

  - The 1.88% that failed were all Chess960 games.
  - On the 2,444 standard games of one tar: **286,566 / 286,566** positions exact, 142,661 with Black to move, 14,342 with an en passant square. The best move was legal in 100%.
- **Transform bits:** the "random transform bits" reported in Phase 0 were a misread offset. The real invariance byte (8278) has transform bits = 0 in every record.
- **Eval check:** on 2,567 sampled positions, correlation with gen2.nnue's eval was 0.741 for the correct decode, 0.739 for a left-right mirror, and ~0.66 for a wrong vertical flip. So an eval comparison cannot detect a left-right mirror; the legal-move mask can.
- **Filters**, in order:
  - Chess960 games (start position ≠ standard): whole game dropped
  - the first 8 positions of each game
  - side to move in check
  - best move (`best_idx`) is a capture, including en passant
  - non-finite Q
  - a position the board library rejects
- **Score mapping:** cp = 800·atanh(best_q), with best_q clamped to ±0.995, so at most ±2396.
  - This makes sigmoid(cp/400) = (1+Q)/2, the trainer's scale.
  - Fitting P(result) = sigmoid(cp/k) to actual game results gave k = 400 for the converted Leela scores; gen2's own eval gave k = 340 with a worse fit (log-loss 0.638 vs 0.568).
- **Result:** game result from result_q. Castling (KQkq bits) is stored in byte 28 for information only; the trainer and engine ignore bytes 28–31.
- **Speed:** a 62 MB tar converts in ~1.4 s on one thread.

### A.5 Leela data counts (Phase 1 test + Phase 2, all 1,148 tars)

| Item | Count |
|---|---|
| Raw positions read | 487,504,420 |
| Games | 4,098,948 |
| Chess960 games dropped (whole) | 163,906 games = 18,083,615 positions |
| First 8 plies | 31,471,409 |
| In check | 29,119,190 |
| Best move a capture | 78,356,008 |
| Undecodable | 0 |
| NaN Q | 0 |
| Corrupt members | 0 |
| **Kept** | **330,474,198** (67.8% of raw) |

- Converted results (5.15M test file): 18.9% Black wins / 61.2% draws / 19.9% White wins.
- Scores: |score| < 100 for 54.1%; 2000–2396 for 9.0%.

---

## B. Data and training table

Trainer (all stages): 16 threads, batch 16384. Validation is a random 1% of the loaded positions, at most 50,000, so every stage below has 50,000 val positions. The loss is MSE between sigmoid(eval/400) and 0.7·sigmoid(score/400) + 0.3·result.

| Stage | Starting weights | Positions | Own self-play / Leela | rep | Epochs | Samples per epoch (train) | Positions × epochs | lr | wdl | Final train / val loss | Time (epoch loop) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| gen1 | original aggro.nnue (quantised) | 20,045,842 | 20,045,842 / 0 | 1 | 25 | 19,995,842 | 501,146,050 | 0.001 | 0.3 | 0.008089 / 0.008287 | 323 s |
| gen2 | gen1.nnue (quantised) | 110,049,336 | 110,049,336 / 0 | 1 | 25 | 109,999,336 | 2,751,233,400 | 0.001 | 0.3 | 0.008024 / 0.008060 | 1,706 s |
| L1 | gen2.nnue.f32 (float) | 330,474,198 | 0 / 330,474,198 | 1 | 25 | 330,424,198 | 8,261,854,950 | 0.001 | 0.3 | 0.017586 / 0.017469 | 4,728 s (wall 1:19:10, 14.5 GB) |
| L2 | gen2.nnue.f32 | 440,523,534 | 110,049,336 / 330,474,198 | 4 on own data | 25 | 770,471,542 – 770,621,542 (exact not recorded; 50k val positions remove 1 or 4 samples each) | 11,013,088,350 | 0.001 | 0.3 | 0.013031 / 0.016369 | 10,833 s (wall 3:01:13, 20.7 GB) |
| L3 | gen2.nnue.f32 | 440,523,534 | 110,049,336 / 330,474,198 | 1 | 25 | 440,473,534 | 11,013,088,350 | 0.001 | 0.3 | 0.016083 / 0.015981 | 6,279 s (wall 1:45:42, 19.4 GB) |

- Val losses are measured on different data mixes, so they are **not comparable across rows**.
- Wall time and peak RAM for gen1 and gen2: not recorded beyond the epoch timer.

**Own-data generation**

| Group | Teacher net | Soft nodes (hard = 8×) | AGGRO_SACS | Threads | Seed | Target | Positions | Games |
|---|---|---|---|---|---|---|---|---|
| gen1 | original aggro.nnue | 3000 | 15 | 16 | 11 | 20,000,000 | 9,244,384 | 100,593 (last log line) |
| gen1b | original aggro.nnue | 3000 | 15 | 16 | 12 | 10,800,000 | 10,801,458 | 117,765 |
| gen2 | gen1.nnue | 3000 | 15 | 16 | 21 | 30,000,000 | 30,001,426 | 315,899 |
| gen2b | gen1.nnue | 3000 | 15 | 16 | 22 | 60,000,000 | 60,002,068 | 632,225 |

**Leela data**

| Item | Value |
|---|---|
| Run | test91 (training-run2) |
| Dates | 2026-09-01 00:17 to 2026-12-06 15:17 UTC |
| Selection | every other non-empty hourly tar |
| Tars | 1,148 |
| Raw positions | 487,504,420 |
| Kept | 330,474,198 |

Filter counts are in A.5. test80 was not used (user decision).

---

## C. What B50 is made of

**Lineage**
```
original aggro.nnue (upstream, unchanged since v4.0.0, commit f8489c4, 2026-10-29)
  -> gen1: 25 epochs on gen1 + gen1b (20.0M positions of self-play by the original net, AGGRO_SACS=15)
  -> gen2: 25 epochs on gen1 + gen1b + gen2 + gen2b (110.0M positions; gen2/gen2b played by gen1)
  -> L1:   25 epochs on 330.5M Leela test91 positions only (from gen2's float weights)
  -> B50 = 0.5 * gen2 + 0.5 * L1 (float weights averaged, then quantised; trainer "blend")
```
- B50 therefore carries gen2 at 1.0 weight, of which half went on through L1's Leela fine-tuning.
- **Unknown:** how exactly the original net was trained. Upstream's v4.0.0 release notes say: "trained purely on AggroChess's own self-play … Three rounds, about 3.1 million positions". Its data, epochs and settings are not on this machine.
- Upstream's README says the network was trained "only on AggroChess's own self-play games: no Stockfish or Leela data". **That is no longer true for B50.**

**Weight comparison** (`~/leela/weights_report.md`, script `~/leela/tools/weights.py`)
- Nets compared as quantised .nnue converted to float units: feature weights /255, output weights /64, output bias /(255·64).
- Layout: H = 256, 768 inputs, 8 output buckets.
- Feature weights: 196,608. Feature bias: 256. Output weights: 8 buckets × 512. Output bias: 8.

| Layer | n | Original L2 norm | gen2 − orig: L2 (% of orig), mean abs | L1 − gen2 | B50 − orig | B50 − gen2 | cos(L1−gen2, gen2−orig) |
|---|---|---|---|---|---|---|---|
| feature weights | 196,608 | 88.49 | 123.9 (140.0%), 0.1914 | 142.1 (160.6%), 0.1963 | 142.1 (160.6%), 0.2164 | 71.06 (80.3%), 0.09817 | −0.012 |
| feature bias | 256 | 1.134 | 3.82 (337.0%), 0.1941 | 6.244 (550.7%), 0.2978 | 5.818 (513.2%), 0.3045 | 3.121 (275.3%), 0.1488 | 0.399 |
| output w b0 | 512 | 2.933 | 8.408 (286.7%), 0.1823 | 9.393 (320.3%), 0.2189 | 9.087 (309.8%), 0.2165 | 4.695 (160.1%), 0.1092 | −0.128 |
| output w b1 | 512 | 2.218 | 4.832 (217.9%), 0.1071 | 8.768 (395.4%), 0.2281 | 7.708 (347.5%), 0.1959 | 4.391 (198.0%), 0.1145 | 0.396 |
| output w b2 | 512 | 2.058 | 4.058 (197.2%), 0.09204 | 7.592 (368.9%), 0.2282 | 6.488 (315.3%), 0.1879 | 3.804 (184.9%), 0.1145 | 0.361 |
| output w b3 | 512 | 2.028 | 3.656 (180.3%), 0.08856 | 7.105 (350.4%), 0.2282 | 6.024 (297.1%), 0.1829 | 3.552 (175.2%), 0.1139 | 0.400 |
| output w b4 | 512 | 2.076 | 3.089 (148.8%), 0.07944 | 6.531 (314.6%), 0.2180 | 5.464 (263.2%), 0.1708 | 3.270 (157.6%), 0.1090 | 0.476 |
| output w b5 | 512 | 2.119 | 2.912 (137.4%), 0.07288 | 5.918 (279.2%), 0.1967 | 4.948 (233.5%), 0.1537 | 2.967 (140.0%), 0.09851 | 0.417 |
| output w b6 | 512 | 2.045 | 2.270 (111.0%), 0.06296 | 5.935 (290.3%), 0.1853 | 4.299 (210.2%), 0.1314 | 2.964 (145.0%), 0.09262 | 0.335 |
| output w b7 | 512 | 1.824 | 2.883 (158.0%), 0.0733 | 7.515 (411.9%), 0.2059 | 4.873 (267.1%), 0.1437 | 3.746 (205.3%), 0.1027 | 0.062 |
| output w (all) | 4,096 | 6.179 | 12.46 (201.7%), 0.09482 | 21.04 (340.5%), 0.2137 | 17.80 (288.1%), 0.1729 | 10.52 (170.3%), 0.1069 | 0.194 |
| output bias (all 8) | 8 | 0.03325 | 0.08933 (268.6%), 0.0308 | 0.04801 (144.4%), 0.01463 | 0.0997 (299.8%), 0.03455 | 0.02402 (72.2%), 0.007322 | 0.322 |
| **ALL** | 200,968 | 88.71 | 124.5 (140.4%), 0.1895 | 143.8 (162.1%), 0.1968 | 143.3 (161.5%), 0.2156 | 71.91 (81.1%), 0.09841 | **−0.008** |

- Per-bucket output biases: see `~/leela/weights_report.md`. Each is a single value, so its cosine is ±1 and not meaningful.
- **Share of weights whose change from the original exceeds 1% / 5% / 10%** of the layer's typical magnitude (typical = mean |w| of the original's layer):

  | Layer (typical) | gen2 | L1 | B50 |
  |---|---|---|---|
  | feature weights (0.1571) | 95.1 / 92.3 / 89.4% | 95.3 / 92.9 / 90.6% | 95.2 / 92.5 / 89.8% |
  | feature bias (0.05734) | 99.6 / 99.6 / 99.2% | 100 / 100 / 100% | 99.6 / 99.6 / 99.6% |
  | output weights b0–b7 (0.069–0.103) | 87.3–97.1% | 95.1–98.6% | 92.8–97.1% |

  For the output weights all three thresholds are the same, because one quantisation step (1/64 = 0.0156) is larger than 10% of their typical size.
- **Feature weights effectively unchanged from the original** (same int16 value):

  | Net | Identical | Within 1 step | Of |
  |---|---|---|---|
  | gen2 | 9,557 (4.9%) | 12,403 (6.3%) | 196,608 |
  | L1 | 9,294 (4.7%) | 11,585 (5.9%) | 196,608 |
  | B50 | 9,499 (4.8%) | 12,168 (6.2%) | 196,608 |

  In each net, the same 32 of 768 input rows are entirely unchanged: pawns on the 1st/8th rank (8 squares × 2 ranks × 2 colours), which never occur in a game.
- **Reading:**
  - The step from the original to gen2 is already larger than the original's own weight norm (140%).
  - L1's Leela step (L1 − gen2) is about as large again (162%) and almost orthogonal to it (cosine −0.008 overall, −0.012 on the feature weights).
  - B50 is 81% of the original's norm away from gen2, and 161.5% away from the original.

---

## D. Original vs B50 (and the other nets)

### D.1 Evaluation on fixed samples
- Samples: every 50th record of `data/gen2b_15.bin` (75,250 positions, AggroChess search scores) and every 10th record of the Leela holdout (68,446 positions, Leela scores).
- Evals are from `aggro_chess evalcmp` (OUT_SCALE 67), side to move's view, clamped to ±3000 for these statistics.
- Sign agreement counts only positions where the reference is ≥ 100 cp in absolute value.
- Ratio = mean|classical| / mean|net| over positions where both are under 1000 cp.

gen2b sample:

| Net | vs stored score: Pearson, mean abs diff, sign agreement | vs original net: Pearson, mean abs diff, sign agreement | classical/net ratio |
|---|---|---|---|
| original | 0.912, 135 cp, 96.7% | – | 1.075 |
| gen2 | 0.954, 97 cp, 98.9% | 0.952, 82 cp, 97.4% | 1.096 |
| L1 | 0.916, 193 cp, 98.2% | 0.932, 243 cp, 96.0% | 0.697 |
| B50 | 0.934, 115 cp, 98.2% | 0.943, 144 cp, 96.0% | 0.855 |

Leela holdout:

| Net | vs stored (Leela) score | vs original net | classical/net ratio |
|---|---|---|---|
| original | 0.774, 342 cp, 81.9% | – | 1.099 |
| gen2 | 0.786, 295 cp, 89.9% | 0.925, 98 cp, 92.3% | 1.332 |
| L1 | 0.841, 249 cp, 92.9% | 0.910, 153 cp, 87.9% | 0.925 |
| B50 | 0.809, 274 cp, 90.4% | 0.925, 129 cp, 89.7% | 1.036 |

Trainer-style loss (wdl 0.3) on the same samples. The gen2b sample was in the training data of gen2, L2, L3 and (through gen2) every later net.

| Net | Leela holdout | gen2b sample | gen2b vs search score only |
|---|---|---|---|
| original | 0.028914 | 0.014622 | 0.005552 |
| gen2 | 0.025097 | 0.010875 | 0.002783 |
| L1 | 0.019646 | 0.010248 | 0.007684 |
| L2 | 0.022428 | 0.010014 | 0.002852 |
| L3 | 0.021099 | 0.009515 | 0.003560 |
| B75 | 0.020926 | 0.009480 | 0.005429 |
| B50 | 0.022386 | 0.009477 | 0.004114 |

### D.2 Gates
- Settings: 30 s per position, Threads 1, 4 searches at a time, `epd.py` from the earlier session (copied to `~/leela/gates/epd.py`), one run per position.
- Puzzles counts include P5 (a "king move, not lost" check): 7 entries.
- Bench = `aggro_chess bench` (fixed depth, 1 thread).

| Net | Famous (12) | Famous misses | Puzzles (7) | Puzzle misses | Extra (5, report only) | Extra misses | F8 alone ×3 | Bench nodes |
|---|---|---|---|---|---|---|---|---|
| original | 12/12 | none | 7/7 | none | 4/5 | X4 (c6c7) | not run alone; passed in the full run (Bxh7+) | 170,599 |
| gen2 | 11/12 | F2 (b1c3) | 7/7 | none | 4/5 | X4 (c6c7) | Bxh7+ +3.25 ×3 | 184,718 |
| L1 | 11/12 | **F8 (d2b3)** | 7/7 | none | 2/5 | X1 (d3d4), X3 (h4b4), X4 (c6c7) | Nb3 +2.35 ×3 | 128,417 |
| L2 | 11/12 | F2 (b1c3) | 6/7 | **P2 (a4a3)** | 2/5 | X1 (c7d7), X3, X4 | not run | 192,021 |
| L3 | 11/12 | **F10 (d4c4)** | 6/7 | **P6 (d4c4)** | 2/5 | X1, X3, X4 | not run | 163,603 |
| L1 @ OUT_SCALE 43 | 10/12 | F2 (b1c3), **F10 (f5e7)** | 6/7 | **P2 (a4a3)** | 1/5 | P4 (e8d7), X1, X3, X4 | Bxh7+ +2.75 ×3 | 139,027 |
| B75 | 12/12 | none | 6/7 | **P2 (a4a3)** | 2/5 | X1, X3, X4 | Bxh7+ +2.14 ×3 | 150,965 |
| **B50** | 11/12 | F2 (b1c3), ignored by rule | **7/7** | none | 2/5 | X1 (c7d7), X3 (h4b4), X4 (c6c7) | Bxh7+ +2.56 ×3 | 127,544 |

- Must-pass gates = famous with F2 ignored, and puzzles. Passed by: original, gen2, **B50**.
- The original's row is from a run at 2026-12-07 18:21 UTC, made for this summary under the same settings. An earlier run (2026-12-05, 14 searches at a time) gave the same 12/12, 7/7, 4/5.

### D.3 Sacrifice rates (`~/leela/gates/sac`, the earlier session's counter)
A sacrifice = the mover is ≥ 150 cp down in material after the opponent's reply, not counting a straight recapture on the same square.

| Match | Net | Rate | Other side |
|---|---|---|---|
| match5 | original | 996/1000 = 99.6% | gen2 998/1000 = 99.8% |
| L1 vs gen2 | L1 | 99.0% | gen2 98.2% |
| L2 vs gen2 | L2 | 99.4% | gen2 99.2% |
| L3 vs gen2 | L3 | 98.4% | gen2 99.0% |
| L1@43 vs gen2 | L1@43 | 99.0% | gen2 99.2% |
| B50 vs gen2 (500) | B50 | 99.4% | gen2 99.0% |
| B50 vs gen2 (1000) | B50 | 99.4% | gen2 99.3% |
| B50 vs original (1000) | B50 | 99.7% | original 99.4% |

### D.4 All matches
All at 10s+0.1s, Threads 1, UHO_Lichess_4852_v1, 15 games at once. Elo is from the first-named engine's view.
- **match1–5:** `order=random -repeat`, SPRT [0, 5] enabled; fastchess's own LLR.
- **This session's matches:** `order=sequential start=1 -games 2`, SPRT off (so the full number of games was always played). LLR computed from the pentanomial counts with `~/leela/gates/llr.py` [0, 5], normalized; that script gives 1.15 where fastchess gave 1.14 on match4.

| Match | Games | W/L/D | Elo ± error (95%) | LLR |
|---|---|---|---|---|
| match1 new vs old | 1000 | 494/412/94 | +28.55 ± 20.92 | 1.11 |
| match2 new vs old | 1000 | 502/409/89 | +32.41 ± 20.74 | 1.29 |
| match3 gen2ckpt vs gen1 | 500 | 233/225/42 | +5.56 ± 29.34 | 0.07 |
| match4 gen2 vs gen1 | 1000 | 495/415/90 | +27.85 ± 19.90 | 1.14 |
| match5 gen2 vs original | 1000 | 531/390/79 | +49.32 ± 20.60 | 2.02 |
| L1 vs gen2 | 500 | 296/163/41 | +94.70 ± 29.03 | 2.11 |
| L2 vs gen2 | 500 | 232/229/39 | +2.08 ± 29.75 | −0.01 |
| L3 vs gen2 | 500 | 237/220/43 | +11.82 ± 25.84 | 0.24 |
| L1@43 vs gen2 | 500 | 186/282/32 | −67.55 ± 28.81 | −1.57 |
| B50 vs gen2 | 500 | 264/197/39 | +46.84 ± 27.77 | 1.03 |
| **B50 vs gen2** | 1000 | 537/400/63 | **+47.90 ± 19.94** | 2.07 |
| **B50 vs original** | 1000 | 647/290/63 | **+129.75 ± 22.20** | 5.62 |

B75 was not matched because it failed P2.

### D.5 Stockfish ladders
- Setup: Stockfish 16 (Ubuntu package 16-1build1, **compiled for SSE2 only**), Threads 1, Hash 16, UCI_LimitStrength true; 10s+0.1s; UHO_Lichess_4852 played in order from opening 1; 15 games at once.
- Performance = level + 400·log10(s/(1−s)). 95% error from the game-pair variance. Combined = mean of levels with 20–80% score, weighted by games.

| Net | Ladder | SF 2300 | SF 2500 | SF 2600 | SF 3000 | Combined |
|---|---|---|---|---|---|---|
| original | 1 (300/level) | 39.8% → 2228 ± 37 | 24.8% → 2308 ± 45 | 14.0% (100 games, excluded) | 1.0% (excluded) | 2268 ± 29 |
| original | 2 (600/level) | 43.3% → 2253 ± 28 | 25.2% → 2311 ± 31 | – | – | **2282 ± 21** |
| gen2 | 1 | 41.7% → 2242 ± 39 | 27.5% → 2332 ± 45 | 22.5% → 2385 ± 77 (100 games) | 1.0% (excluded) | **2301 ± 28** |
| L1 | 1 | 57.0% → 2349 ± 41 | 37.8% → 2414 ± 37 | 33.5% → 2481 ± 68 (100 games) | 2.5% (excluded) | **2396 ± 26** |
| L3 | 1 | 46.2% → 2273 ± 37 | 32.7% → 2374 ± 39 | 22.5% → 2385 ± 82 (100 games) | 1.0% (excluded) | **2333 ± 26** |
| **B50** | 2 (600/level) | 57.8% → 2354 ± 27 | 38.8% → 2420 ± 28 | 26.1% → 2419 ± 30 | – | **2398 ± 16** |

- **These numbers are on Stockfish 16's UCI_Elo scale, at 10s+0.1s, on this machine with the SSE2-only build. They are not CCRL, Lichess or FIDE ratings, and the scale is approximate.**
- Every net's performance rises with the level played, so the absolute values depend on which levels were used.
- Ladder differences vs direct matches:

  | Comparison | Ladder | Direct match |
  |---|---|---|
  | gen2 − original | +33 (ladder 1) | +49 |
  | L1 − gen2 | +95 | +95 |
  | L3 − gen2 | +32 | +12 |
  | B50 − original | +116 (ladder 2) | +130 |
  | B50 − gen2 | +97 (different ladders and level mixes) | +48 |

  The last pair does not agree within the stated errors.

---

## E. Limits and caveats
1. **Single runs per puzzle.** Each gate position was searched once for 30 s, 4 searches at a time, so results can vary between runs. Recorded example: gen2 missed X3 and X4 in the earlier session's run (2026-12-06, 4 at a time) but only X4 in this session's run.
2. **Many candidates against the same 18 gate positions.** L1, L2, L3, L1@43, B75 and B50 were all tried against them, and B50 was picked after seeing the results, so some selection effect is possible. The gates are few positions.
3. **Blends.** Only two blend ratios were tried (B75, B50), both chosen in advance by the user; no other ratio was tested. B75 failed P2.
4. **Engine version.** All datagen, gates and matches used the 4.7.0 binary (`~/AggroChess`, `v4.7.0-8-g8a62bc7`; source = tag v4.7.0 plus README-only commits). The browser extension's engine source is AggroChess **4.6.1** plus ChessVision patches. At Threads 1, 4.6.1 and 4.7.0 gave the same bench (170,599) and identical depth-14 results on all 24 gate positions. Time-based looks were not compared, and no match was played on 4.6.1 or on the extension's WebAssembly build.
5. **Stockfish build.** The SSE2-only Stockfish build is slower than a native one, so its UCI_Elo levels may play below their labels. The ladder scale also drifts with level (see D.5).
6. **Match setup changed.** This session's matches used sequential openings from opening 1 with no SPRT stop; match1–5 used random order with SPRT. The opening sets differ, so match1–5 and this session's matches are not strictly comparable. My LLR values come from my own script, not fastchess.
7. **Conditions.** Every match was at 10s+0.1s with Threads 1, on 16 cores with 15 games at once. No longer time controls, no multi-thread games, no other hardware.
8. **Scale.** B50 runs at OUT_SCALE 67. Its classical/net ratio is 0.855 on the gen2b sample, against gen2's 1.096, so B50's evals are larger than gen2's relative to the classical eval. Its scale was not adjusted. The one OUT_SCALE change tried (L1 at 43) cost about 160 Elo.
9. **Val losses and holdout.** Val losses are not comparable across runs (different data mixes). The holdout is only 2 tars (684k positions, 8,484 games) from the same run (test91).
10. **What the Leela data is.** It comes from one Leela run (test91, Sep–Dec 2026), uses best_q mapped as 800·atanh(Q) and clamped, and is 61% draws. Chess960 games (~4%) were dropped. Positions with a capture as best move were removed, so captures are under-represented.
11. **Bench differences.** Bench nodes differ a lot between nets (127,544–192,021) with the same search code; this comes only from the different evals. B50 searches ~31% fewer nodes than gen2 in bench.
12. **Licence.** The Leela data is ODbL 1.0 / DbCL 1.0, so B50 needs the credit in `NOTICE_LEELA_DATA.txt`. Upstream's "no Stockfish or Leela data" statement does not apply to B50.
13. **Not recorded:** gen1/gen1b start times and why gen1 stopped at 9.2M; which nets match1/match2 used; instance hours before the Leela clock; exact L2 samples per epoch.
14. **Push.** A push of `b50-nnue` to origin is recorded at 2026-12-07 17:49:49 UTC (git reflog). This session never ran `git push`.
15. **Out of date.** The chessvis wasm engine was not rebuilt; the committed `aggro.nnue` is B50, but the shipped wasm still contains whatever it was built with. The README in `engine-src/aggrochess` still describes 4.6.1 and its training claims.

## Files
- Nets:
  - `~/leela/nets/` (L1, L2, L3, B75, B50, each with `.f32`)
  - `~/AggroChess/` (gen1, gen2, gen2ckpt, v_*, blend50/75; original aggro.nnue and aggro-ocb.nnue unchanged)
- Logs:
  - `~/leela/logs`, `~/leela/gates`, `~/leela/matches`, `~/leela/ladder`, `~/leela/calib`, `~/leela/summary`
  - `~/AggroChess/*.log`
- Results: `~/leela/RESULTS_L3_ladder.txt`, `~/leela/gates/RESULTS_phase4.txt`, `~/leela/weights_report.md`
- Converter: `~/leela/conv`. Tools: `~/leela/tools`, `~/leela/gates`.
- Notice: `~/AggroChess/NOTICE_LEELA_DATA.txt`
