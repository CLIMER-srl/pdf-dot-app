#!/usr/bin/env bash
# Run from the downloaded assets directory, both in rehearsal and on a tag.
set -euo pipefail
tag=${1:?missing release tag}
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid release tag" >&2; exit 1; }
prefix="PDF-Reader-${tag#v}"
files=("$prefix"-windows-{x64,x86,arm64}-{setup.exe,portable.zip}
       "$prefix"-linux-{x64,arm64}.{AppImage,deb,rpm}
       "$prefix"-macos-universal.dmg)
for file in "${files[@]}"; do
  [[ -f "$file" && -s "$file" && ! -L "$file" ]] || { echo "Invalid package $file" >&2; exit 1; }
done
sha256sum "${files[@]}" | cmp - SHA256SUMS
