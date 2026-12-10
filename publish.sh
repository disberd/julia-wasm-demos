#!/usr/bin/env bash
# Copies a built static site into one folder of the gh-pages branch and pushes it.
# GitHub Pages then serves it at https://disberd.github.io/julia-wasm-demos/<folder>/.
#
# Usage: ./publish.sh <site-dir> <folder> [commit message]
#
# Precompressed copies (.br, .gz) and source maps are not copied: GitHub Pages compresses the
# files itself, and source maps can hold paths of the machine that built the site.
set -euo pipefail

site=$(realpath "$1")
folder=$2
message=${3:-"Publish $folder"}
root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
pages="$root/.pages"

[ -d "$pages" ] || git clone -q --branch gh-pages --single-branch "$(git -C "$root" remote get-url origin)" "$pages"

rsync -a --delete --exclude '*.br' --exclude '*.gz' --exclude '*.map' "$site/" "$pages/$folder/"

git -C "$pages" add -A
if git -C "$pages" diff --cached --quiet; then
  echo "No change in $folder"
  exit 0
fi
git -C "$pages" commit -q -m "$message"
git -C "$pages" push -q origin gh-pages
echo "https://disberd.github.io/julia-wasm-demos/$folder/ (live after the Pages deploy, about 1 min)"
