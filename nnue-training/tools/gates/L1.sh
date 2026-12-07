#!/bin/bash
exec env AGGRO_NET=$HOME/leela/nets/L1.nnue $HOME/AggroChess/target/release/aggro_chess "$@"
