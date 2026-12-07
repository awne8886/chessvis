#!/bin/bash
# ladder.sh <name> <cmd> <sf_elo> <games> : our engine vs Stockfish (Threads 1, Hash 16, UCI_LimitStrength, UCI_Elo)
# same fastchess setup as the matches: 10+0.1, UHO_Lichess_4852 sequential from 1, concurrency 15
N=$1; C=$2; E=$3; G=$4
OUT=~/leela/ladder/${N}_sf${E}_${G}
SF=$(command -v stockfish || echo /usr/games/stockfish)
cd ~/AggroChess
~/fastchess/fastchess -engine cmd=$C name=$N option.Threads=1 \
  -engine cmd=$SF name=SF$E option.Threads=1 option.Hash=16 option.UCI_LimitStrength=true option.UCI_Elo=$E \
  -each tc=10+0.1 \
  -openings file=/home/ubuntu/books/UHO_Lichess_4852_v1.epd format=epd order=sequential start=1 \
  -games 2 -rounds $((G/2)) -concurrency 15 -ratinginterval 10 -report penta=true \
  -pgnout file=$OUT.pgn notation=san -config outname=$OUT.json > $OUT.log 2>&1
echo "LADDER EXIT $?" >> $OUT.log
