#!/bin/sh
# Run in a Linux shell with nfpm and appimagetool on PATH.
set -eu
binary=$(realpath "$1")
out=$(realpath -m "$2")
root=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$out/AppDir/usr/bin"
cd "$out"
install -m 755 "$binary" AppDir/usr/bin/render-probe
cp "$root/packaging/linux/render-probe.desktop" AppDir/
cp "$root/packaging/linux/render-probe.svg" AppDir/
ln -sf render-probe.svg AppDir/.DirIcon
ln -sf usr/bin/render-probe AppDir/AppRun
ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 appimagetool AppDir render-probe-x86_64.AppImage
for format in deb rpm; do nfpm package --config "$root/packaging/linux/nfpm.yaml" --packager "$format" --target "$out/"; done

