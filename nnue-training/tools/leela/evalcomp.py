"""usage: evalcomp.py <data.bin> <step> <label>   (reads ~/leela/summary/ec_<net>_<label>.txt for orig gen2 L1 B50)"""
import math, struct, sys, os
data = open(sys.argv[1], "rb").read(); step = int(sys.argv[2]); label = sys.argv[3]
stored = []
for i in range(0, len(data) // 32, step):
    r = data[32*i:32*i+32]; s = struct.unpack("<h", r[24:26])[0]
    stored.append(s if r[27] == 0 else -s)
ev = {}; cl = None
for n in ["orig", "gen2", "L1", "B50"]:
    rows = [tuple(map(int, l.split()[:2])) for l in open(os.path.expanduser(f"~/leela/summary/ec_{n}_{label}.txt"))]
    assert len(rows) == len(stored)
    ev[n] = [r[1] for r in rows]; cl = [r[0] for r in rows]
C = lambda x: max(-3000, min(3000, x))
def stats(a, b, signref):
    a = [C(x) for x in a]; b = [C(x) for x in b]; n = len(a)
    ma, mb = sum(a)/n, sum(b)/n
    r = sum((x-ma)*(y-mb) for x, y in zip(a, b)) / math.sqrt(sum((x-ma)**2 for x in a) * sum((y-mb)**2 for y in b))
    mad = sum(abs(x-y) for x, y in zip(a, b)) / n
    idx = [i for i in range(n) if abs(signref[i]) >= 100]
    sa = sum(1 for i in idx if (a[i] > 0) == (b[i] > 0)) / len(idx)
    return r, mad, sa, len(idx)
print(f"### {label}: {len(stored)} positions (scores clamped to +/-3000 for these statistics; sign agreement over positions where the reference is >= 100 cp in absolute value)")
print("| net | vs stored score: Pearson, mean abs diff (cp), sign agreement | vs original net: Pearson, mean abs diff (cp), sign agreement | classical/net ratio |")
print("|---|---|---|---|")
for n in ["orig", "gen2", "L1", "B50"]:
    r1, m1, s1, k1 = stats(ev[n], stored, stored)
    if n == "orig": c2 = "-"
    else:
        r2, m2, s2, k2 = stats(ev[n], ev["orig"], ev["orig"]); c2 = f"{r2:.3f}, {m2:.0f}, {100*s2:.1f}% (n={k2})"
    use = [(c, e) for c, e in zip(cl, ev[n]) if abs(c) < 1000 and abs(e) < 1000]
    ratio = (sum(abs(c) for c, _ in use) / len(use)) / (sum(abs(e) for _, e in use) / len(use))
    print(f"| {n} | {r1:.3f}, {m1:.0f}, {100*s1:.1f}% (n={k1}) | {c2} | {ratio:.3f} (n={len(use)}) |")
