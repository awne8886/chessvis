#!/bin/bash
# L2: Leela data + gen1/gen2 sacrifice data (each gen file rep=4), from gen2's weights, wdl 0.3
cd ~/AggroChess
G=$(for f in data/gen1_*.bin data/gen1b_*.bin data/gen2_*.bin data/gen2b_*.bin; do echo "rep=4@$f"; done)
date -u +%s > ~/leela/logs/L2.start
THREADS=16 /usr/bin/time -v ./trainer/target/release/aggro_trainer train ~/leela/nets/L2.nnue 25 0.001 0.3 gen2.nnue.f32 ~/leela/out/test5m.bin ~/leela/out/l2_b*.bin $G > ~/leela/logs/L2.log 2>&1
date -u +%s > ~/leela/logs/L2.end
echo "L2 EXIT $?" >> ~/leela/logs/L2.log
