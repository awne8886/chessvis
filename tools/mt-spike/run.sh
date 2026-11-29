#!/usr/bin/env bash
# ChessVision 2.0.7 toolchain spike (A.1, not shipped): builds tools/mt-spike in .build/mt-spike with the pinned nightly
# (wasm32-unknown-unknown + atomics, -Z build-std) and runs harness.js (Node worker_threads, 1 + 4 instances on one
# shared memory). See engine-src/aggrochess/README.md for the decision and the recorded output.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
NIGHTLY=nightly-2026-11-20
W=$ROOT/.build/mt-spike; mkdir -p "$W"; cp -r "$ROOT/tools/mt-spike/." "$W/"
rustup toolchain install "$NIGHTLY" --profile minimal --component rust-src --target wasm32-unknown-unknown >/dev/null
(cd "$W" && RUSTFLAGS="--cfg feature_tl -C target-feature=+atomics,+bulk-memory,+mutable-globals -C link-arg=--shared-memory -C link-arg=--import-memory -C link-arg=--max-memory=67108864 -C link-arg=--export=__wasm_init_tls -C link-arg=--export=__tls_size -C link-arg=--export=__tls_align -C link-arg=--export=__stack_pointer -C link-arg=--export=__tls_base -C link-arg=-zstack-size=1048576" \
  cargo "+$NIGHTLY" build --release --target wasm32-unknown-unknown -Z build-std=std,panic_abort)
node "$W/harness.js" "$W/target/wasm32-unknown-unknown/release/spike.wasm"
