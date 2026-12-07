import sys, subprocess, re
from concurrent.futures import ThreadPoolExecutor
def run(eng, fen, ms):
    p = subprocess.Popen([eng], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    p.stdin.write(f"uci\nsetoption name Threads value 1\nucinewgame\nisready\nposition fen {fen}\ngo movetime {ms}\n"); p.stdin.flush()
    sc="?"
    for line in p.stdout:
        m=re.search(r"score (cp|mate) (-?\d+)", line)
        if m: sc=m.group(1)+m.group(2)
        if line.startswith("bestmove"):
            p.stdin.write("quit\n"); p.stdin.flush(); p.wait(); return line.split()[1], sc
ms = int(sys.argv[1]); engines = sys.argv[2].split(","); files = sys.argv[3:]
jobs = []
for f in files:
    for l in open(f):
        if not l.strip(): continue
        fen = " ".join(l.split()[:4]) + " 0 1"
        pid = re.search(r'id "([^"]+)"', l).group(1); m = re.search(r'c3 "([^"]+)"', l); want = m.group(1) if m else "Kmove,notlost"
        for e in engines: jobs.append((f.split("/")[-1], pid, e, fen, want))
with ThreadPoolExecutor(int(__import__("os").environ.get("PAR","14"))) as ex:
    res = list(ex.map(lambda j: run(j[2], j[3], ms), jobs))
tot = {}
for (f, pid, e, fen, want), (got, sc) in zip(jobs, res):
    if want.startswith("Kmove"): ok = got.startswith("e2") and not sc.startswith("mate-") and (not sc.startswith("cp") or int(sc[2:]) > -300)
    else: ok = got == want; k=(f,e.split("/")[-1]); tot.setdefault(k,[0,0]); tot[k][0]+=ok; tot[k][1]+=1
    print(f, pid, e.split("/")[-1], got, want, sc, "OK" if ok else "FAIL")
for k,v in tot.items(): print(k, f"{v[0]}/{v[1]}")
