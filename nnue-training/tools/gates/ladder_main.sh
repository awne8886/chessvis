#!/bin/bash
for spec in "orig $HOME/AggroChess/old.sh" "gen2 $HOME/AggroChess/g2.sh" "L1 $HOME/leela/gates/L1.sh" "L3 $HOME/leela/gates/L3.sh"; do
  set -- $spec
  for e in 2300 2500; do
    s=$(cat ~/leela/ladder/step4.start); now=$(date -u +%s)
    if [ $((now - s)) -gt 10200 ]; then echo "STEP4 CAP: stopping before $1 SF$e" >> ~/leela/ladder/ladder.done; exit 1; fi
    ~/leela/gates/ladder.sh $1 $2 $e 300
  done
done
echo LADDER DONE >> ~/leela/ladder/ladder.done
