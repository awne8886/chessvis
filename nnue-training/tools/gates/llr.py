"""Pentanomial normalized-Elo SPRT LLR (GSPRT approximation, as fastchess/fishtest).

usage: python3 -I llr.py LL LD WL_DD WD WW [elo0=0] [elo1=5]
"""
import math
import sys

p = [float(x) for x in sys.argv[1:6]]
e0 = float(sys.argv[6]) if len(sys.argv) > 6 else 0.0
e1 = float(sys.argv[7]) if len(sys.argv) > 7 else 5.0
n = sum(p)
scores = [0, 0.25, 0.5, 0.75, 1]
mu = sum(s * c for s, c in zip(scores, p)) / n
var = sum(c * (s - mu) ** 2 for s, c in zip(scores, p)) / n
sigma = math.sqrt(var)
k = math.log(10) / 800
mu0 = 0.5 + e0 * k * math.sqrt(2) * sigma
mu1 = 0.5 + e1 * k * math.sqrt(2) * sigma
llr = n * (mu1 - mu0) * (2 * mu - mu0 - mu1) / (2 * var)
print(f"pairs={n:.0f} score={mu:.4f} LLR={llr:.2f} (bounds -2.94, 2.94) [{e0}, {e1}] normalized")
