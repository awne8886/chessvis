#!/bin/bash
# L1: Leela data only, from gen2's weights (float copy of gen2.nnue), 25 epochs, lr 0.001, wdl 0.3
cd ~/AggroChess
date -u +%s > ~/leela/logs/L1.start
THREADS=16 /usr/bin/time -v ./trainer/target/release/aggro_trainer train ~/leela/nets/L1.nnue 25 0.001 0.3 gen2.nnue.f32 ~/leela/out/test5m.bin ~/leela/out/l2_b*.bin > ~/leela/logs/L1.log 2>&1
date -u +%s > ~/leela/logs/L1.end
echo "L1 EXIT $?" >> ~/leela/logs/L1.log
