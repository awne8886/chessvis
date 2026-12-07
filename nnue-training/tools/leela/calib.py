"""Best k for P(result) = sigmoid(cp/k), for Leela cp and gen2 cp on the same positions. usage: calib.py sample.tsv evalfen.txt"""
import math, sys
rows = {}
for line in open(sys.argv[1]):
    c = line.rstrip("\n").split("\t"); rows.setdefault(c[14], c)
L, N, R = [], [], []
for line in open(sys.argv[2]):
    p = line.split(); fen = " ".join(p[2:])
    if fen in rows:
        c = rows[fen]; L.append(int(c[11])); N.append(max(-3000, min(3000, int(p[1])))); R.append((float(c[10]) + 1) / 2)
def loss(cps, k):
    s = 0
    for x, r in zip(cps, R):
        p = min(max(1 / (1 + math.exp(-x / k)), 1e-6), 1 - 1e-6); s -= r * math.log(p) + (1 - r) * math.log(1 - p)
    return s / len(R)
for name, v in (("leela", L), ("gen2", N)):
    best = min(range(100, 3001, 20), key=lambda k: loss(v, k))
    print(f"{name}: best k={best} logloss={loss(v,best):.4f} logloss@k=400: {loss(v,400):.4f}")
print(f"results: W {sum(r==1 for r in R)} D {sum(r==0.5 for r in R)} L {sum(r==0 for r in R)}")
