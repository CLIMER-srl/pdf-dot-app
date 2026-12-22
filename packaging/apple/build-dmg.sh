#!/bin/sh
# macOS with Xcode CLI tools and both Rust macOS std targets.
set -eu
export MACOSX_DEPLOYMENT_TARGET=12.0
for cpu in x86_64 aarch64; do
  cargo build --locked --release -p render-probe --target "$cpu-apple-darwin"
done
out=lab/dmg
mkdir -p "$out/volume"
lipo -create target/x86_64-apple-darwin/release/render-probe target/aarch64-apple-darwin/release/render-probe -output "$out/volume/render-probe"
lipo -verify_arch x86_64 arm64 "$out/volume/render-probe"
cp fixtures/control.pdf "$out/volume/"
hdiutil create -srcfolder "$out/volume" -format UDZO "$out/render-probe.dmg"
hdiutil verify "$out/render-probe.dmg"

