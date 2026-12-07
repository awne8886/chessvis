#!/bin/bash
# Phase 2: download test91 tars in batches (12 connections), convert, delete raw tars.
# Resumable: finished tars are appended to ~/leela/lists/phase2_done.txt.
set -u
BASE=https://storage.lczero.org/files/training_data/test91
TODO=~/leela/lists/phase2_todo.txt
DONE=~/leela/lists/phase2_done.txt
RAW=~/leela/raw_p2
OUT=~/leela/out
CONV=~/leela/conv/target/release/leela2agg
BATCH=48
mkdir -p "$RAW" "$OUT"
touch "$DONE"
b=0
while true; do
  ~/budget_check.sh || { echo "BUDGET DEADLINE REACHED, stopping"; exit 2; }
  grep -vxFf "$DONE" "$TODO" | head -n $BATCH > "$RAW/batch.txt"
  n=$(wc -l < "$RAW/batch.txt")
  [ "$n" -eq 0 ] && break
  while [ -e "$OUT/l2_b$(printf %03d $b).bin" ]; do b=$((b+1)); done
  bin="$OUT/l2_b$(printf %03d $b).bin"
  t0=$(date +%s)
  # download, up to 3 rounds for tars that fail or are truncated
  for round in 1 2 3; do
    : > "$RAW/need.txt"
    while read -r t; do
      if [ ! -s "$RAW/$t" ] || ! tar tf "$RAW/$t" > /dev/null 2>&1; then echo "$t" >> "$RAW/need.txt"; fi
    done < "$RAW/batch.txt"
    [ -s "$RAW/need.txt" ] || break
    xargs -P 12 -I{} curl -sS --retry 4 --retry-delay 10 -m 3600 -o "$RAW/{}" "$BASE/{}" < "$RAW/need.txt"
  done
  ok=()
  while read -r t; do
    if [ -s "$RAW/$t" ] && tar tf "$RAW/$t" > /dev/null 2>&1; then ok+=("$RAW/$t"); else echo "FAILED $t"; echo "$t" >> ~/leela/lists/phase2_failed.txt; echo "$t" >> "$DONE"; rm -f -- "$RAW/$t"; fi
  done < "$RAW/batch.txt"
  bytes=$(du -cb "${ok[@]}" | tail -1 | cut -f1)
  t1=$(date +%s)
  stats=$("$CONV" convert "$bin" 8 "${ok[@]}")
  t2=$(date +%s)
  for f in "${ok[@]}"; do basename "$f" >> "$DONE"; rm -f -- "$f"; done
  echo "$(date -u +%FT%TZ) batch $b: ${#ok[@]}/$n tars $((bytes/1000000))MB dl=$((t1-t0))s conv=$((t2-t1))s $stats"
  b=$((b+1))
done
echo "PHASE2 DONE"
