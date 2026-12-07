#!/usr/bin/env python3
"""Point encore at your sync relay:  python3 sync/setup.py https://encore-sync.<you>.workers.dev
Writes the address into static/config.js and allows it in the page's content security policy. Run with "off" to remove."""
import os, re, sys

if len(sys.argv) < 2:
    sys.exit(__doc__)
url = sys.argv[1].strip().rstrip("/")
static = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "static")
if url != "off" and not re.match(r"^(https://[a-z0-9.-]+|http://127\.0\.0\.1:\d+)$", url):
    sys.exit("That doesn't look like a relay address (https://something.workers.dev).")


def edit(name, fn):
    path = os.path.join(static, name)
    with open(path) as f:
        s = f.read()
    out = fn(s)
    with open(path, "w") as f:
        f.write(out)


old = None


def config(s):
    global old
    m = re.search(r', syncUrl: "([^"]*)"', s)
    old = m.group(1) if m else None
    s = re.sub(r', syncUrl: "[^"]*"', "", s)
    return s if url == "off" else s.replace(" };", ', syncUrl: "%s" };' % url)


def page(s):
    if old:
        s = s.replace(" " + old + ";", ";", 1)
    return s if url == "off" else re.sub(r"(connect-src [^;]*);", lambda m: m.group(1) + " " + url + ";", s, count=1)


edit("config.js", config)
edit("index.html", page)
print("sync turned off" if url == "off" else "encore now syncs through " + url + "\nCommit, then ./publish.sh")
