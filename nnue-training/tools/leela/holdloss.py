"""Trainer-equivalent loss of a quantised net on a 32-byte data file.

usage: python3 -I holdloss.py <data.bin> <step> <evalcmp output> [wdl=0.3]
loss = mean (sigmoid(net/400) - ((1-w)*sigmoid(score/400) + w*result))^2, side to move's view,
the same target and loss as aggro_trainer's validation.
"""
import math
import struct
import sys

data = open(sys.argv[1], "rb").read()
step = int(sys.argv[2])
evals = [int(l.split()[1]) for l in open(sys.argv[3])]
w = float(sys.argv[4]) if len(sys.argv) > 4 else 0.3
sig = lambda x: 1 / (1 + math.exp(-max(-50, min(50, x / 400))))
n = len(data) // 32
idx = range(0, n, step)
assert len(idx) == len(evals), (len(idx), len(evals))
tot = tot_s = tot_r = 0.0
for i, e in zip(idx, evals):
    r = data[32 * i : 32 * i + 32]
    s = struct.unpack("<h", r[24:26])[0]
    res = r[26] / 2
    if r[27] == 1:
        s, res = -s, 1 - res
    p = sig(e)
    t = (1 - w) * sig(s) + w * res
    tot += (p - t) ** 2
    tot_s += (p - sig(s)) ** 2
    tot_r += (p - res) ** 2
k = len(evals)
print(f"n={k} loss(wdl={w})={tot/k:.6f} loss_vs_score={tot_s/k:.6f} loss_vs_result={tot_r/k:.6f}")
