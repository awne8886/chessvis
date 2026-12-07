#!/bin/bash
~/leela/gates/match.sh B50 $HOME/leela/gates/B50.sh gen2 $HOME/AggroChess/g2.sh 1000
~/leela/gates/match.sh B50 $HOME/leela/gates/B50.sh aggro $HOME/AggroChess/old.sh 1000
echo DONE > ~/leela/matches/b50_long.done
