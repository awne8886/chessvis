#!/usr/bin/env bash
# Rebuilds engine/aggrochess.wasm (plain), engine/aggrochess-simd.wasm (simd128) and, since 2.0.7,
# engine/aggrochess-mt-simd.wasm (threaded: atomics + shared memory + simd128) from engine-src/aggrochess.
#
#   tools/build-aggrochess.sh                  build all three, copy them to engine/, print their sha256
#   tools/build-aggrochess.sh --threaded       only the threaded build
#   tools/build-aggrochess.sh --no-threaded    only the two single-threaded builds (the 2.0.6 files)
#   tools/build-aggrochess.sh --out DIR        build into DIR instead of engine/
#   tools/build-aggrochess.sh --upstream-diff  also write engine-src/aggrochess/upstream.diff (needs git + network):
#                                              every change against the AggroChess sources it is based on (v4.7.0
#                                              since 2.0.11; v4.6.1 until 2.0.10)
#
# Pinned tools (a different version gives a different binary, maybe a different speed, but must not change a search;
# check with: node tests/bench-engines.js --diff OLD.wasm NEW.wasm and node tests/engine-signature.test.js):
#   Rust     1.100.0 (rustc 0ef1bc386 2026-11-09, the newest stable in Nov 2026), target wasm32-unknown-unknown, rustup
#   Rust     nightly-2026-11-20 (rustc 1.102.0-nightly 6905905bb 2026-11-19) + rust-src, for the threaded build only:
#            std must be rebuilt with atomics (-Z build-std): the prebuilt wasm32-unknown-unknown std has no-op locks
#            (std/src/sys/sync/*/no_threads.rs) and an unlocked allocator, so stable cannot build it (2.0.7 A.1,
#            engine-src/aggrochess/README.md). Every crate change for it is behind cfg(target_feature = "atomics").
#   wasm-opt binaryen version_132 (downloaded into .build/ and checked by sha256 when BINARYEN is not given)
# Crate dependencies are pinned by engine-src/aggrochess/Cargo.lock (cargo --locked).
#
# wasm-opt -O3 runs on cargo's output with the feature set rustc emits (bulk-memory, nontrapping-fptoint, sign-ext,
# mutable-globals, multivalue, reference-types, bulk-memory-opt, call-indirect-overlong; + simd128 for the SIMD build;
# check with: wasm-opt --detect-features --print-features FILE). Since 2.0.2: 11% smaller (2.06 -> 1.84 MB), the same
# search, speed within noise. It drops the name section: WASM_OPT=0 gives cargo's output with function names (profiling).
# BINARYEN=/path/to/binaryen/bin uses an installed binaryen (it should be version_132).
set -euo pipefail

RUST_TOOLCHAIN=1.100.0
UPSTREAM_REPO=https://github.com/PhelRin/AggroChess
UPSTREAM_COMMIT=84d376adce5b1fc0a3fb3459772b7278a808262d   # tag v4.7.0 (2.0.11; until 2.0.10 4d7692e955b677e7b3f6ec7a457598c2311685fe, tag v4.6.1)

ROOT=$(cd "$(dirname "$0")/.." && pwd)
CRATE=$ROOT/engine-src/aggrochess
OUT=$ROOT/engine
UPSTREAM_DIFF=0
SINGLE=1
THREADED=1
while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT=$(mkdir -p "$2" && cd "$2" && pwd); shift 2 ;;
    --upstream-diff) UPSTREAM_DIFF=1; shift ;;
    --threaded) SINGLE=0; THREADED=1; shift ;;
    --no-threaded) SINGLE=1; THREADED=0; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done

if [ "$SINGLE" = "1" ]; then
  if ! rustup run "$RUST_TOOLCHAIN" rustc -V >/dev/null 2>&1; then
    rustup toolchain install "$RUST_TOOLCHAIN" --profile minimal --target wasm32-unknown-unknown
  fi
  rustup target add --toolchain "$RUST_TOOLCHAIN" wasm32-unknown-unknown >/dev/null
  echo "using $(rustup run "$RUST_TOOLCHAIN" rustc -V)"
fi
NIGHTLY=nightly-2026-11-20
if [ "$THREADED" = "1" ]; then
  if ! rustup run "$NIGHTLY" rustc -V >/dev/null 2>&1; then
    rustup toolchain install "$NIGHTLY" --profile minimal --component rust-src --target wasm32-unknown-unknown
  fi
  rustup component add --toolchain "$NIGHTLY" rust-src >/dev/null
  rustup target add --toolchain "$NIGHTLY" wasm32-unknown-unknown >/dev/null
  echo "using $(rustup run "$NIGHTLY" rustc -V) (threaded build)"
fi

# The registry path ends up in panic-location strings; map it to a fixed prefix so the result does not depend on where
# cargo lives on this machine.
CARGO_HOME_DIR=${CARGO_HOME:-$HOME/.cargo}
REMAP="--remap-path-prefix=$CARGO_HOME_DIR=/cargo"

BINARYEN_VERSION=132
BINARYEN_SHA256=195ddc94f9bc89f45abdabb0b9eea86023d727ba90eac8b35b80f2544fc30572   # binaryen-version_132-x86_64-linux.tar.gz
if [ "${WASM_OPT:-1}" = "1" ] && [ -z "${BINARYEN:-}" ]; then
  BINARYEN=$ROOT/.build/binaryen-$BINARYEN_VERSION/bin
  if [ ! -x "$BINARYEN/wasm-opt" ]; then
    mkdir -p "$ROOT/.build/dl"
    tgz=$ROOT/.build/dl/binaryen-$BINARYEN_VERSION.tar.gz
    curl -sSL -o "$tgz" "https://github.com/WebAssembly/binaryen/releases/download/version_$BINARYEN_VERSION/binaryen-version_$BINARYEN_VERSION-x86_64-linux.tar.gz"
    echo "$BINARYEN_SHA256  $tgz" | sha256sum -c - >/dev/null
    mkdir -p "$ROOT/.build/binaryen-$BINARYEN_VERSION" && tar -xzf "$tgz" -C "$ROOT/.build/binaryen-$BINARYEN_VERSION" --strip-components=1
  fi
fi
[ "${WASM_OPT:-1}" = "1" ] && echo "using $("$BINARYEN/wasm-opt" --version)"

build() {   # $1 = output name, $2 = extra RUSTFLAGS, $3 = target dir
  (cd "$CRATE" && RUSTFLAGS="$2 $REMAP" CARGO_TARGET_DIR="$CRATE/$3" \
    cargo "+$RUST_TOOLCHAIN" build --release --locked --target wasm32-unknown-unknown)
  local wasm="$CRATE/$3/wasm32-unknown-unknown/release/aggrochess_web.wasm"
  if [ "${WASM_OPT:-1}" = "1" ]; then
    local opt="$BINARYEN/wasm-opt"
    "$opt" -O3 --enable-bulk-memory --enable-bulk-memory-opt --enable-nontrapping-float-to-int --enable-sign-ext \
      --enable-mutable-globals --enable-multivalue --enable-reference-types --enable-call-indirect-overlong \
      $( [ -n "$2" ] && echo --enable-simd ) "$wasm" -o "$OUT/$1"
  else
    cp "$wasm" "$OUT/$1"
  fi
}

if [ "$SINGLE" = "1" ]; then
  build aggrochess.wasm "" target
  build aggrochess-simd.wasm "-C target-feature=+simd128" target-simd
fi

# 2.0.7: the threaded build. One shared, imported memory (--shared-memory --import-memory); its declared maximum
# (MT_MAX_MEMORY) is the largest one background.js asks for (CV.AGGRO_MT_MAX_MEMORY_MB); the page creates the memory
# with the maximum it can get. Exported for the slot set-up (src/mt.rs): __wasm_init_tls, __tls_size, __tls_align,
# __stack_pointer, __tls_base. std is rebuilt with the same flags; its source path (in panic locations) is mapped to a
# fixed prefix like the registry's. Only the SIMD variant is built: every browser with SharedArrayBuffer and wasm
# threads that ChessVision runs in (Firefox 79+; SIMD since Firefox 89) has SIMD too (2.0.7 A.6).
MT_MAX_MEMORY=2147483648
build_mt() {   # $1 = output name, $2 = extra target features, $3 = target dir
  local sysroot; sysroot=$(rustup run "$NIGHTLY" rustc --print sysroot)
  (cd "$CRATE" && RUSTFLAGS="-C target-feature=+atomics,+bulk-memory,+mutable-globals$2 \
      -C link-arg=--shared-memory -C link-arg=--import-memory -C link-arg=--max-memory=$MT_MAX_MEMORY \
      -C link-arg=--export=__wasm_init_tls -C link-arg=--export=__tls_size -C link-arg=--export=__tls_align \
      -C link-arg=--export=__stack_pointer -C link-arg=--export=__tls_base \
      $REMAP --remap-path-prefix=$sysroot/lib/rustlib/src/rust=/rust-src/$NIGHTLY" CARGO_TARGET_DIR="$CRATE/$3" \
    cargo "+$NIGHTLY" build --release --locked --target wasm32-unknown-unknown -Z build-std=std,panic_abort)
  local wasm="$CRATE/$3/wasm32-unknown-unknown/release/aggrochess_web.wasm"
  if [ "${WASM_OPT:-1}" = "1" ]; then
    "$BINARYEN/wasm-opt" -O3 --enable-threads --enable-bulk-memory --enable-bulk-memory-opt --enable-nontrapping-float-to-int \
      --enable-sign-ext --enable-mutable-globals --enable-multivalue --enable-reference-types --enable-call-indirect-overlong \
      --enable-simd "$wasm" -o "$OUT/$1"
  else
    cp "$wasm" "$OUT/$1"
  fi
}
if [ "$THREADED" = "1" ]; then
  build_mt aggrochess-mt-simd.wasm ",+simd128" target-mt-simd
fi

if [ "$UPSTREAM_DIFF" = "1" ]; then
  TMP=$(mktemp -d)
  git -C "$TMP" init -q && git -C "$TMP" fetch -q --depth 1 "$UPSTREAM_REPO" "$UPSTREAM_COMMIT" && git -C "$TMP" checkout -q FETCH_HEAD
  {
    echo "# Changes in engine-src/aggrochess against AggroChess $UPSTREAM_COMMIT (tag v4.7.0, $UPSTREAM_REPO)."
    echo "# src/lib.rs and src/web_clock.rs are new (the web wrapper). aggro-ocb.nnue is upstream's; aggro.nnue is the B50 net (2.0.10, README.md)."
    echo "# src/mt.rs (2.0.7) is new too: the threaded build only (cfg(target_feature = \"atomics\"))."
    for f in search eval nnue book matesearch; do diff -u "$TMP/src/$f.rs" "$CRATE/src/$f.rs" --label "a/src/$f.rs" --label "b/src/$f.rs" || true; done
    for f in aggro.nnue aggro-ocb.nnue; do cmp -s "$TMP/$f" "$CRATE/$f" || echo "# $f DIFFERS from upstream"; done
  } > "$CRATE/upstream.diff"
  rm -rf "$TMP"
  echo "wrote $CRATE/upstream.diff"
fi

FILES=""
[ "$SINGLE" = "1" ] && FILES="aggrochess.wasm aggrochess-simd.wasm"
[ "$THREADED" = "1" ] && FILES="$FILES aggrochess-mt-simd.wasm"
(cd "$OUT" && sha256sum $FILES && ls -l $FILES)
