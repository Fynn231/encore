#!/bin/bash
# Keep encore running in the background on your Mac, starting at login.
#   ./autostart.sh on     install & start
#   ./autostart.sh off    stop & remove
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
LABEL="local.encore"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

case "$1" in
  on)
    mkdir -p "$HOME/Library/LaunchAgents" "$DIR/data"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/usr/bin/python3</string><string>$DIR/server.py</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$DIR/data/encore.log</string>
  <key>StandardErrorPath</key><string>$DIR/data/encore.log</string>
</dict></plist>
EOF
    launchctl unload "$PLIST" 2>/dev/null || true
    launchctl load "$PLIST"
    echo "encore will now run at login → http://127.0.0.1:8888"
    ;;
  off)
    launchctl unload "$PLIST" 2>/dev/null || true
    rm -f "$PLIST"
    echo "encore autostart removed"
    ;;
  *) echo "usage: $0 on|off"; exit 1 ;;
esac
