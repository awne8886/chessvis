"""Run each EPD position through a UCI engine and print the last info line's depth/score/nodes plus bestmove.

usage: python3 -I uci_cmp.py <engine> <threads> <go-args> <epd>...
"""
import re
import subprocess
import sys

eng, threads, go = sys.argv[1], sys.argv[2], sys.argv[3]
for f in sys.argv[4:]:
    for line in open(f):
        if not line.strip():
            continue
        fen = " ".join(line.split()[:4]) + " 0 1"
        pid = re.search(r'id "([^"]+)"', line).group(1)
        p = subprocess.Popen([eng], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        p.stdin.write(f"uci\nsetoption name Threads value {threads}\nucinewgame\nisready\nposition fen {fen}\ngo {go}\n")
        p.stdin.flush()
        last = ""
        for out in p.stdout:
            if out.startswith("info") and " nodes " in out and " score " in out:
                last = out
            if out.startswith("bestmove"):
                p.stdin.write("quit\n")
                p.stdin.flush()
                p.wait()
                d = re.search(r" depth (\d+)", last)
                s = re.search(r" score (cp|mate) (-?\d+)", last)
                n = re.search(r" nodes (\d+)", last)
                nps = re.search(r" nps (\d+)", last)
                print(pid, out.split()[1], (s.group(1) + s.group(2)) if s else "?", "d" + (d.group(1) if d else "?"),
                      "nodes", n.group(1) if n else "?", "nps", nps.group(1) if nps else "?")
                break
