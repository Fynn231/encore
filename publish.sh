#!/bin/bash
# Publish the app. Commit your changes first, then run: ./publish.sh
# Needs a Cloudflare sign-in (npx wrangler login). GitHub Pages only forwards people to the new address.
set -e
cd "$(dirname "$0")"
tests/run.sh   # nothing is published unless every check passes
git push origin main
git push origin "$(git subtree split --prefix static main)":refs/heads/gh-pages --force
(cd web && npx --yes wrangler@4 deploy)
echo "Published → https://encore.fynn231.workers.dev"
