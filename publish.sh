#!/bin/bash
# Publish the latest static/ folder to GitHub Pages (the friends version).
# Commit your changes first, then run: ./publish.sh
set -e
cd "$(dirname "$0")"
git push origin main
git push origin "$(git subtree split --prefix static main)":refs/heads/gh-pages --force
echo "Published → https://fynn231.github.io/encore/ (live in about a minute)"
