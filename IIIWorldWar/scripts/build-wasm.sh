#!/usr/bin/env bash
# ww3-core'u tarayıcı önizlemesi için WebAssembly'ye derler.
# Gereksinimler: rustup target add wasm32-unknown-unknown
#                cargo install wasm-bindgen-cli --version 0.2.100 --locked
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build -p ww3-wasm --target wasm32-unknown-unknown --release
wasm-bindgen target/wasm32-unknown-unknown/release/ww3_wasm.wasm \
  --out-dir src/sim/wasm --target web --omit-default-module-path
ls -lh src/sim/wasm/*.wasm
