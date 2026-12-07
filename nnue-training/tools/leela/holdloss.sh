#!/bin/bash
# holdloss.sh <net.nnue> : trainer-style loss on the Leela holdout (every 10th) and a gen2b sample (every 50th)
NET=$1
for spec in "$HOME/leela/holdout/leela_holdout.bin 10" "$HOME/AggroChess/data/gen2b_15.bin 50"; do
  set -- $spec
  AGGRO_NET=$NET nice -n 5 ~/AggroChess/target/release/aggro_chess evalcmp $1 $2 > /tmp/hl_$$.txt
  echo "$(basename $NET) on $(basename $1): $(python3 -I ~/leela/tools/holdloss.py $1 $2 /tmp/hl_$$.txt)"
done
rm -f /tmp/hl_$$.txt
