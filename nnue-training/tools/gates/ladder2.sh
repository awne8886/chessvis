#!/bin/bash
# 600-game ladder runs, cap 2.5 h: do not start a run that cannot finish by 150 min (assume 26 min per run)
date -u +%s > ~/leela/ladder/job1.start
for spec in "orig $HOME/AggroChess/old.sh 2300" "orig $HOME/AggroChess/old.sh 2500" "B50 $HOME/leela/gates/B50.sh 2300" "B50 $HOME/leela/gates/B50.sh 2500" "B50 $HOME/leela/gates/B50.sh 2600"; do
  set -- $spec
  el=$(( $(date -u +%s) - $(cat ~/leela/ladder/job1.start) ))
  if [ $((el + 1560)) -gt 9000 ]; then echo "CAP: skipped $1 SF$3 at ${el}s" >> ~/leela/ladder/job1.done; continue; fi
  ~/leela/gates/ladder.sh $1 $2 $3 600
done
echo "JOB1 DONE after $(( $(date -u +%s) - $(cat ~/leela/ladder/job1.start) ))s" >> ~/leela/ladder/job1.done
