#!/bin/bash
exec env AGGRO_NET=$HOME/leela/nets/L1.nnue $HOME/leela/bin_scale/target/release/aggro_chess "$@"
