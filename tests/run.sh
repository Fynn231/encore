#!/bin/sh
# Runs every encore check. Usage: tests/run.sh   (exits non-zero if anything fails)
set -e
cd "$(dirname "$0")/.."
python3 -m py_compile server.py
for f in static/*.js sync/*.js sync/*.mjs; do node --check "$f"; done
node tests/test_vibes.mjs
node tests/sync_prefs.mjs
node tests/duel_relay.mjs
python3 -I tests/live_poll.py "$(mktemp -d)"
python3 -I tests/cap_live.py "$(mktemp -d)"
python3 -I tests/feats.py "$(mktemp -d)"
python3 -I tests/genres.py "$(mktemp -d)"
python3 -I tests/credits.py "$(mktemp -d)"
node tests/credits.mjs
node tests/feats.mjs
node tests/genres.mjs
WORK=$(mktemp -d)
python3 -I tests/engines_py.py "$WORK"
node tests/engines_js.mjs "$WORK"
echo "all checks passed"
