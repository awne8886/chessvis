#!/bin/bash
exec env AGGRO_NET=$HOME/leela/nets/B50.nnue $HOME/AggroChess/target/release/aggro_chess "$@"
