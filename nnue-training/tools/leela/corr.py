"""Compare Leela's converted score with gen2.nnue's eval for decoded positions.

usage: python3 -I corr.py <sample.tsv> <evalfen output>
sample.tsv columns (leela2agg verify): name ply inv valid exact nlegal npol bestlegal cap best_q result_q cp chk castle fen
"""
import math
import sys

rows = {}
for line in open(sys.argv[1]):
    c = line.rstrip("\n").split("\t")
    rows.setdefault(c[14], c)
pairs = []
for line in open(sys.argv[2]):
    parts = line.split()
    if len(parts) < 3:
        continue
    net = int(parts[1])
    fen = " ".join(parts[2:])
    if fen in rows:
        c = rows[fen]
        pairs.append((float(c[9]), int(c[11]), net, fen, c[10]))


def pearson(x, y):
    n = len(x)
    mx, my = sum(x) / n, sum(y) / n
    sxy = sum((a - mx) * (b - my) for a, b in zip(x, y))
    sxx = sum((a - mx) ** 2 for a in x)
    syy = sum((b - my) ** 2 for b in y)
    return sxy / math.sqrt(sxx * syy)


def ranks(v):
    o = sorted(range(len(v)), key=lambda i: v[i])
    r = [0.0] * len(v)
    for k, i in enumerate(o):
        r[i] = k
    return r


q = [p[0] for p in pairs]
cp = [p[1] for p in pairs]
net = [max(-3000, min(3000, p[2])) for p in pairs]
# expected score from each side (trainer: sigmoid(cp/400))
es_l = [(1 + x) / 2 for x in q]
es_n = [1 / (1 + math.exp(-x / 400)) for x in net]
decisive = [(a, b) for a, b in zip(cp, net) if abs(a) >= 100]
sign_agree = sum(1 for a, b in decisive if (a > 0) == (b > 0)) / max(1, len(decisive))
# least-squares slope through origin, cp_leela ~ k * cp_net, on |cp|<1000
mid = [(a, b) for a, b in zip(cp, net) if abs(a) < 1000 and abs(b) < 1000]
k = sum(a * b for a, b in mid) / sum(b * b for a, b in mid)
mae_es = sum(abs(a - b) for a, b in zip(es_l, es_n)) / len(pairs)
print(f"n={len(pairs)} pearson(cp)={pearson(cp, net):.3f} spearman={pearson(ranks(cp), ranks(net)):.3f} "
      f"pearson(expected score)={pearson(es_l, es_n):.3f} sign agreement (|leela cp|>=100, n={len(decisive)})={100*sign_agree:.1f}% "
      f"slope leela_cp/net_cp={k:.2f} mean|dES|={mae_es:.3f}")
if len(sys.argv) > 3:
    for p in pairs[: int(sys.argv[3])]:
        print(f"{p[3]:<75} leelaQ={p[0]:+.3f} leela_cp={p[1]:+5d} gen2={p[2]:+5d} result={p[4]}")
