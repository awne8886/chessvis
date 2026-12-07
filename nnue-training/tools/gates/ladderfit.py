"""Fit performance Elo on Stockfish's UCI_Elo scale from ladder logs.

usage: python3 -I ladderfit.py <name> <log>...   (logs from ladder.sh; level read from file name _sfNNNN_)
perf = level + 400*log10(s/(1-s)); 95% error from the pentanomial pair variance (delta method);
combined = games-weighted mean of the per-level perfs, error combined with the same weights.
Levels with s > 0.8 at 3190 give a lower bound only.
"""
import math
import re
import sys

name = sys.argv[1]
rows = []
for f in sys.argv[2:]:
    txt = open(f).read()
    level = int(re.search(r"_sf(\d+)_", f).group(1))
    g = re.findall(r"Games: (\d+), Wins: (\d+), Losses: (\d+), Draws: (\d+)", txt)[-1]
    p = [int(x) for x in re.findall(r"Ptnml\(0-2\): \[([^\]]*)\]", txt)[-1].split(",")]
    n, w, l, d = map(int, g)
    s = (w + d / 2) / n
    pairs = sum(p)
    sc = [0, 0.25, 0.5, 0.75, 1]
    mu = sum(a * b for a, b in zip(sc, p)) / pairs
    var = sum(c * (a - mu) ** 2 for a, c in zip(sc, p)) / pairs
    se = math.sqrt(var / pairs)
    sc_ = min(max(s, 0.5 / n), 1 - 0.5 / n)  # keep finite at 0% / 100%
    perf = level + 400 * math.log10(sc_ / (1 - sc_))
    err = 1.96 * 400 / math.log(10) / (sc_ * (1 - sc_)) * se
    rows.append((level, n, w, l, d, s, perf, err))
for level, n, w, l, d, s, perf, err in rows:
    flag = " (outside 20-80%)" if not 0.2 <= s <= 0.8 else ""
    print(f"{name:5} SF{level}: {n} games {w}/{l}/{d} score {100*s:.1f}% perf {perf:.0f} +/- {err:.0f}{flag}")
use = [r for r in rows if 0.2 <= r[5] <= 0.8]
if use:
    G = sum(r[1] for r in use)
    comb = sum(r[1] * r[6] for r in use) / G
    cerr = math.sqrt(sum((r[1] * r[7]) ** 2 for r in use)) / G
    print(f"{name:5} COMBINED (levels in 20-80%, {G} games): {comb:.0f} +/- {cerr:.0f}")
