"""Per-layer weight comparison of AGNN nets (quantised .nnue, converted to float units).

usage: python3 -I weights.py orig.nnue gen2.nnue L1.nnue B50.nnue
Layout: "AGNN", H u32, ft_w[768*H] i16 /255, ft_b[H] i16 /255, out_w[8*2H] i16 /64, out_b[8] i32 /(255*64).
"""
import math
import struct
import sys

QA, QB, INPUTS, BUCKETS = 255, 64, 768, 8


def load(p):
    v = open(p, "rb").read()
    assert v[:4] == b"AGNN"
    H = struct.unpack("<I", v[4:8])[0]
    off = 8
    def rd(n, fmt, size, scale):
        nonlocal off
        x = struct.unpack(f"<{n}{fmt}", v[off:off + n * size])
        off += n * size
        return [a / scale for a in x], list(x)
    ftw, ftw_q = rd(INPUTS * H, "h", 2, QA)
    ftb, ftb_q = rd(H, "h", 2, QA)
    ow, ow_q = rd(BUCKETS * 2 * H, "h", 2, QB)
    ob, ob_q = rd(BUCKETS, "i", 4, QA * QB)
    assert off == len(v)
    layers = {"feature weights": (ftw, ftw_q), "feature bias": (ftb, ftb_q)}
    for b in range(BUCKETS):
        layers[f"output weights b{b}"] = (ow[b * 2 * H:(b + 1) * 2 * H], ow_q[b * 2 * H:(b + 1) * 2 * H])
    layers["output weights (all)"] = (ow, ow_q)
    for b in range(BUCKETS):
        layers[f"output bias b{b}"] = ([ob[b]], [ob_q[b]])
    layers["output bias (all)"] = (ob, ob_q)
    layers["ALL"] = (ftw + ftb + ow + ob, None)
    return H, layers


names = ["orig", "gen2", "L1", "B50"]
nets = {}
for n, p in zip(names, sys.argv[1:5]):
    H, nets[n] = load(p)
print(f"H={H}, inputs={INPUTS}, buckets={BUCKETS}")


def norm(x):
    return math.sqrt(sum(a * a for a in x))


def diff(a, b):
    return [x - y for x, y in zip(a, b)]


pairs = [("gen2", "orig"), ("L1", "gen2"), ("B50", "orig"), ("B50", "gen2")]
print("\n## Differences (float units). %orig = L2 norm of the difference / L2 norm of the original layer")
print("| layer | n | orig L2 | " + " | ".join(f"{a}-{b} L2 (%orig), mean abs" for a, b in pairs) + " | cos(L1-gen2, gen2-orig) |")
print("|---|---|---|" + "---|" * len(pairs) + "---|")
for layer in nets["orig"]:
    o = nets["orig"][layer][0]
    on = norm(o)
    cells = []
    for a, b in pairs:
        d = diff(nets[a][layer][0], nets[b][layer][0])
        dn = norm(d)
        pct = f"{100*dn/on:.1f}%" if on > 0 else "n/a"
        cells.append(f"{dn:.4g} ({pct}), {sum(abs(x) for x in d)/len(d):.4g}")
    d1 = diff(nets["L1"][layer][0], nets["gen2"][layer][0])
    d0 = diff(nets["gen2"][layer][0], nets["orig"][layer][0])
    den = norm(d1) * norm(d0)
    cos = sum(x * y for x, y in zip(d1, d0)) / den if den > 0 else float("nan")
    print(f"| {layer} | {len(o)} | {on:.4g} | " + " | ".join(cells) + f" | {cos:.3f} |")

print("\n## Share of weights whose change from the original exceeds 1% / 5% / 10% of the layer's typical magnitude")
print("(typical magnitude = mean |w| of the original's layer; per bucket for the output weights)")
print("| layer | typical |w| | gen2 >1% / >5% / >10% | L1 >1% / >5% / >10% | B50 >1% / >5% / >10% |")
print("|---|---|---|---|---|")
for layer in ["feature weights", "feature bias"] + [f"output weights b{b}" for b in range(BUCKETS)]:
    o = nets["orig"][layer][0]
    typ = sum(abs(x) for x in o) / len(o)
    cells = []
    for n in ["gen2", "L1", "B50"]:
        d = [abs(x) for x in diff(nets[n][layer][0], o)]
        cells.append(" / ".join(f"{100*sum(1 for x in d if x > f*typ)/len(d):.1f}%" for f in (0.01, 0.05, 0.10)))
    print(f"| {layer} | {typ:.4g} | " + " | ".join(cells) + " |")
print("(output biases: one value per bucket; their changes are in the first table)")

print("\n## Feature weights effectively unchanged from the original (quantised int16 values)")
oq = nets["orig"]["feature weights"][1]
print("| net | identical (diff 0) | within 1 step (|diff| <= 1 of 1/255) | total |")
print("|---|---|---|---|")
for n in ["gen2", "L1", "B50"]:
    q = nets[n]["feature weights"][1]
    same = sum(1 for a, b in zip(q, oq) if a == b)
    near = sum(1 for a, b in zip(q, oq) if abs(a - b) <= 1)
    print(f"| {n} | {same} ({100*same/len(oq):.1f}%) | {near} ({100*near/len(oq):.1f}%) | {len(oq)} |")
# inputs (piece-square features) whose whole row is identical
rows_same = {}
for n in ["gen2", "L1", "B50"]:
    q = nets[n]["feature weights"][1]
    rows_same[n] = sum(1 for i in range(INPUTS) if q[i * H:(i + 1) * H] == oq[i * H:(i + 1) * H])
print("\nInput features (of 768) whose entire 256-weight row is identical to the original: " + ", ".join(f"{n} {v}" for n, v in rows_same.items()))
