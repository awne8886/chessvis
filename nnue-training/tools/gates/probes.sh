#!/bin/bash
for spec in "orig $HOME/AggroChess/old.sh" "gen2 $HOME/AggroChess/g2.sh" "L1 $HOME/leela/gates/L1.sh" "L3 $HOME/leela/gates/L3.sh"; do
  set -- $spec
  for e in 2600 3000; do ~/leela/gates/ladder.sh $1 $2 $e 100; done
done
echo PROBES DONE > ~/leela/ladder/probes.done
