#!/bin/bash
# match.sh <name> <cmd> <opponent-name> <opponent-cmd> <games> : fastchess, same setup as match1-5 (10+0.1, Threads 1, UHO_Lichess_4852 sequential, concurrency 15)
N=$1; C=$2; ON=$3; OC=$4; G=$5
OUT=~/leela/matches/${N}_vs_${ON}_${G}
cd ~/AggroChess
~/fastchess/fastchess -engine cmd=$C name=$N -engine cmd=$OC name=$ON \
  -each tc=10+0.1 option.Threads=1 \
  -openings file=/home/ubuntu/books/UHO_Lichess_4852_v1.epd format=epd order=sequential start=1 \
  -games 2 -rounds $((G/2)) -concurrency 15 -ratinginterval 10 -report penta=true \
  -pgnout file=$OUT.pgn notation=san -config outname=$OUT.json > $OUT.log 2>&1
echo "MATCH EXIT $?" >> $OUT.log
