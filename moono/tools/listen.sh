#!/usr/bin/env bash
# Render the listening set into renders/: every scenario through each ladder model.
# Play with:  afplay renders/bass-Stages.wav   (or open the folder in Finder / QuickTime)
set -euo pipefail
cd "$(dirname "$0")/.."
make -s build/render
mkdir -p renders
for sc in bass lead sweep reso drive selfosc; do
    for f in Pair Stages; do
        build/render "$sc" filter=$f "$@" -o "renders/$sc-$f.wav"
    done
done
build/render sweep filter=Linear "$@" -o renders/sweep-Linear.wav
