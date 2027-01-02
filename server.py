#!/usr/bin/env python3
"""
encore — a personal, always-on Spotify listening dashboard.

Zero dependencies: Python 3.9+ standard library only.

  python3 server.py                 # run the dashboard + live Spotify sync
  python3 server.py --demo          # run with generated demo data (no Spotify)
  python3 server.py import <path>   # import a Spotify export (.zip or .json files / folder)

Open http://127.0.0.1:8888
"""
import base64
import csv
import unicodedata
import bisect
import math
import re
import hashlib
import io
import json
import os
import random
import secrets
import shutil
import subprocess
import sqlite3
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"
PORT = int(os.environ.get("ENCORE_PORT", "8888"))
ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
STATIC = os.path.join(ROOT, "static")
REDIRECT_URI = "http://%s:%d/callback" % (HOST, PORT)
SCOPES = "user-read-recently-played user-top-read user-read-currently-playing user-read-playback-state"
PLAYLIST_SCOPE = "playlist-modify-private"
POLL_SECONDS = 120          # how often recent plays are pulled from Spotify
STREAM_MS = 30000           # a play counts as a "stream" at 30s, like Spotify/stats.fm
DEMO = "--demo" in sys.argv

os.makedirs(DATA, exist_ok=True)
DB_PATH = os.path.join(DATA, "demo.db" if DEMO else "encore.db")
CONFIG_PATH = os.path.join(DATA, "config.json")
TOKEN_PATH = os.path.join(DATA, "tokens.json")


# ───────────────────────────── storage ─────────────────────────────

SCHEMA = """
CREATE TABLE IF NOT EXISTS plays(
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,              -- unix seconds, when the play ended
  track_id TEXT,
  track_name TEXT NOT NULL,
  artist_name TEXT NOT NULL,
  album_name TEXT,
  ms_played INTEGER NOT NULL,
  skipped INTEGER, shuffle INTEGER, reason_start TEXT, reason_end TEXT,
  platform TEXT, country TEXT, offline INTEGER,
  source TEXT NOT NULL              -- 'export' | 'api' | 'demo'
);
CREATE INDEX IF NOT EXISTS plays_ts ON plays(ts);
CREATE INDEX IF NOT EXISTS plays_track ON plays(track_id, ts);
CREATE INDEX IF NOT EXISTS plays_artist ON plays(artist_name, ts);
CREATE TABLE IF NOT EXISTS tracks(
  id TEXT PRIMARY KEY, name TEXT, artist_id TEXT, artist_name TEXT, artists TEXT,
  album_id TEXT, album_name TEXT, image TEXT, image_lg TEXT, duration_ms INTEGER, fetched INTEGER
);
CREATE INDEX IF NOT EXISTS tracks_artist ON tracks(artist_name);
CREATE TABLE IF NOT EXISTS artists(
  id TEXT PRIMARY KEY, name TEXT, image TEXT, genres TEXT, fetched INTEGER
);
CREATE INDEX IF NOT EXISTS artists_name ON artists(name);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS genres(artist TEXT PRIMARY KEY, data TEXT, src TEXT, fetched INTEGER);   -- src: mb | none | manual
CREATE TABLE IF NOT EXISTS seeks(id INTEGER PRIMARY KEY, ts INTEGER, track_id TEXT, song TEXT, from_ms INTEGER, to_ms INTEGER);
CREATE INDEX IF NOT EXISTS seeks_track ON seeks(track_id, ts);
"""

_local = threading.local()
write_lock = threading.Lock()


def db():
    c = getattr(_local, "conn", None)
    if c is None:
        c = sqlite3.connect(DB_PATH, timeout=30)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA journal_mode=WAL")
        _local.conn = c
    return c


def init_db():
    db().executescript(SCHEMA)
    db().commit()
    fill_songs()


def meta_get(key, default=None):
    r = db().execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return json.loads(r[0]) if r else default


def meta_set(key, value):
    with write_lock:
        db().execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (key, json.dumps(value)))
        db().commit()


def read_json(path, default=None):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return default


def write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f, indent=2)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


# ───────────────────────────── spotify client ─────────────────────────────

class SpotifyError(Exception):
    def __init__(self, status, msg):
        super().__init__("%s %s" % (status, msg))
        self.status = status


class Spotify:
    def __init__(self):
        self.lock = threading.Lock()
        self.pkce = {}  # state -> verifier
        self.batch_ok = True

    @property
    def client_id(self):
        return (read_json(CONFIG_PATH, {}) or {}).get("client_id")

    @property
    def tokens(self):
        return read_json(TOKEN_PATH)

    def connected(self):
        t = self.tokens
        return bool(t and t.get("refresh_token"))

    def auth_url(self, playlists=False):
        verifier = secrets.token_urlsafe(64)[:96]
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        state = secrets.token_urlsafe(16)
        self.pkce[state] = verifier
        # the playlist permission is only asked for when you first make a playlist (and kept on later logins)
        scopes = SCOPES + (" " + PLAYLIST_SCOPE if playlists or self.can_playlist() else "")
        q = urllib.parse.urlencode({
            "client_id": self.client_id, "response_type": "code", "redirect_uri": REDIRECT_URI,
            "code_challenge_method": "S256", "code_challenge": challenge, "state": state, "scope": scopes,
        })
        return "https://accounts.spotify.com/authorize?" + q

    def _token_request(self, form):
        req = urllib.request.Request(
            "https://accounts.spotify.com/api/token",
            data=urllib.parse.urlencode(form).encode(),
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            raise SpotifyError(e.code, e.read().decode(errors="replace"))

    def exchange(self, code, state):
        verifier = self.pkce.pop(state, None)
        if not verifier:
            raise SpotifyError(400, "Unknown login state — start the login again.")
        tok = self._token_request({
            "grant_type": "authorization_code", "code": code, "redirect_uri": REDIRECT_URI,
            "client_id": self.client_id, "code_verifier": verifier,
        })
        tok["expires_at"] = time.time() + tok.get("expires_in", 3600) - 60
        write_json(TOKEN_PATH, tok)

    def access_token(self):
        with self.lock:
            t = self.tokens
            if not t:
                raise SpotifyError(401, "not connected")
            if time.time() < t.get("expires_at", 0):
                return t["access_token"]
            new = self._token_request({
                "grant_type": "refresh_token", "refresh_token": t["refresh_token"], "client_id": self.client_id,
            })
            t["access_token"] = new["access_token"]
            t["refresh_token"] = new.get("refresh_token", t["refresh_token"])
            t["expires_at"] = time.time() + new.get("expires_in", 3600) - 60
            write_json(TOKEN_PATH, t)
            return t["access_token"]

    def can_playlist(self):
        return PLAYLIST_SCOPE in ((self.tokens or {}).get("scope") or "")

    def post(self, path, body):
        req = urllib.request.Request("https://api.spotify.com/v1" + path, data=json.dumps(body).encode(),
                                     headers={"Authorization": "Bearer " + self.access_token(), "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                data = r.read()
                return json.loads(data) if data else None
        except urllib.error.HTTPError as e:
            raise SpotifyError(e.code, e.read().decode(errors="replace")[:300])

    def get(self, path, params=None, retry=True):
        url = "https://api.spotify.com/v1" + path
        if params:
            url += "?" + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={"Authorization": "Bearer " + self.access_token()})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                body = r.read()
                return json.loads(body) if body else None
        except urllib.error.HTTPError as e:
            if e.code == 429 and retry:
                time.sleep(min(int(e.headers.get("Retry-After", "5")), 30))
                return self.get(path, params, retry=False)
            if e.code == 401 and retry:
                t = self.tokens or {}
                t["expires_at"] = 0
                write_json(TOKEN_PATH, t)
                return self.get(path, params, retry=False)
            raise SpotifyError(e.code, e.read().decode(errors="replace")[:300])


sp = Spotify()


def pick_images(images):
    if not images:
        return None, None
    images = sorted(images, key=lambda i: -(i.get("width") or 0))
    lg = images[0]["url"]
    sm = next((i["url"] for i in images if (i.get("width") or 0) <= 320), lg)
    return sm, lg


def upsert_track(t):
    if not t or not t.get("id"):
        return
    artists = t.get("artists") or [{}]
    sm, lg = pick_images((t.get("album") or {}).get("images"))
    db().execute(
        """INSERT INTO tracks VALUES(?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET name=excluded.name, artist_id=excluded.artist_id,
           artist_name=excluded.artist_name, artists=excluded.artists, album_id=excluded.album_id,
           album_name=excluded.album_name, image=COALESCE(excluded.image, image),
           image_lg=COALESCE(excluded.image_lg, image_lg), duration_ms=excluded.duration_ms, fetched=excluded.fetched""",
        (t["id"], t.get("name"), artists[0].get("id"), artists[0].get("name"),
         json.dumps([a.get("name") for a in artists]), (t.get("album") or {}).get("id"),
         (t.get("album") or {}).get("name"), sm, lg, t.get("duration_ms"), int(time.time())),
    )


def upsert_artist(a):
    if not a or not a.get("id"):
        return
    sm, _ = pick_images(a.get("images"))
    db().execute(
        """INSERT INTO artists VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, image=COALESCE(excluded.image, image), genres=excluded.genres, fetched=excluded.fetched""",
        (a["id"], a.get("name"), sm, json.dumps(a.get("genres") or []), int(time.time())),
    )


# ───────────────────────────── ingest ─────────────────────────────

def iso_to_ts(s):
    s = s.replace("Z", "+00:00")
    return int(datetime.fromisoformat(s[:19] + s[-6:] if "." in s else s).timestamp())


FEAT = re.compile(r"\s*[(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s[^)\]]*[)\]]|\s+(?:feat\.|ft\.|featuring)\s.*$")


def song_key(title, artist):
    """One key per song. The same song turns up with and without a Spotify id, under several ids (single and album
    releases), in different capitals, and with or without "(feat. …)", depending on where the play came from."""
    norm = lambda x: re.sub(r"\s+", " ", re.sub("[‘’′`]", "'", unicodedata.normalize("NFKC", str(x or "")))).strip().lower()
    t = norm(title)
    return (FEAT.sub("", t).strip() or t) + "|" + norm(artist)


def fill_songs():
    c = db()
    if "song" not in [r[1] for r in c.execute("PRAGMA table_info(plays)")]:
        c.execute("ALTER TABLE plays ADD COLUMN song TEXT")
    for t, a in c.execute("SELECT DISTINCT track_name, artist_name FROM plays WHERE song IS NULL").fetchall():
        c.execute("UPDATE plays SET song=? WHERE song IS NULL AND track_name=? AND artist_name=?", (song_key(t, a), t, a))
    if "orig_artist" not in [r[1] for r in c.execute("PRAGMA table_info(plays)")]:
        c.execute("ALTER TABLE plays ADD COLUMN orig_artist TEXT")   # the artist name before a credit fix (see credit_rules)
    c.execute("CREATE INDEX IF NOT EXISTS plays_song ON plays(song, ts)")
    c.commit()


# Where a play came from decides how exact its time is:
#   api, lb   Spotify's live feed: exact end time, but listening time is assumed to be the whole song
#   export    Extended streaming history: exact and complete
#   basic     "Account data" history: end time cut down to the minute, real listening time, no ids
#   apple     Apple Music history
LIVE = "('api','lb')"


# ───────────────────────────── credit fixes ─────────────────────────────
# Spotify credits some music to the wrong artist, or to an old name. Two kinds of fix, kept in meta 'credit_fixes':
#   aliases  {"THEME": "Trent Mason"}   every play by the old name counts for the new one
#   tracks   [{track_id, title, was, artist}]   one song credited to the right artist
# Fixes apply to new plays as they arrive (fix_artist) and to old ones when a rule changes (rebuild_credits);
# plays.orig_artist remembers the name Spotify gave, so any fix can be undone.
_CR = {"v": None}


def credit_rules():
    if _CR["v"] is None:
        v = meta_get("credit_fixes", None) or {}
        _CR["v"] = {"aliases": dict(v.get("aliases") or {}), "tracks": list(v.get("tracks") or []), "at": int(v.get("at") or 0)}
    return _CR["v"]


def fix_artist(track_id, title, artist):
    r = credit_rules()
    if not r["aliases"] and not r["tracks"]:
        return artist
    for t in r["tracks"]:
        if (t.get("track_id") and track_id == t["track_id"]) or song_key(title, artist) == song_key(t["title"], t["was"]):
            artist = t["artist"]
            break
    seen = set()
    while artist in r["aliases"] and artist not in seen:
        seen.add(artist)
        artist = r["aliases"][artist]
    return artist


def rebuild_credits():
    """Put every play back to the artist Spotify gave, then apply the current rules. Returns how many plays changed."""
    with write_lock:
        c = db()
        for tid, t, a, o in c.execute("SELECT DISTINCT track_id, track_name, artist_name, orig_artist FROM plays WHERE orig_artist IS NOT NULL").fetchall():
            c.execute("UPDATE plays SET artist_name=?, orig_artist=NULL, song=? WHERE track_id IS ? AND track_name=? AND artist_name=? AND orig_artist=?",
                      (o, song_key(t, o), tid, t, a, o))
        changed, targets = 0, set()
        for tid, t, a in c.execute("SELECT DISTINCT track_id, track_name, artist_name FROM plays").fetchall():
            n = fix_artist(tid, t, a)
            if n != a:
                changed += c.execute("UPDATE plays SET orig_artist=?, artist_name=?, song=? WHERE track_id IS ? AND track_name=? AND artist_name=?",
                                     (a, n, song_key(t, n), tid, t, a)).rowcount
                targets.add(n)
        c.commit()
    _cache.clear()
    queue_enrich(artist_names=targets)
    return changed


def save_credit_rules(rules):
    meta_set("credit_fixes", rules)
    _CR["v"] = None
    return rebuild_credits()


def credit_suggestions():
    """Names that look like one artist: the same Spotify track turns up under two of them (a rename)."""
    by = {}
    for r in db().execute("SELECT track_id, artist_name, COUNT(*) n, MAX(ts) last FROM plays WHERE track_id IS NOT NULL AND ms_played>=? GROUP BY track_id, artist_name", (STREAM_MS,)):
        by.setdefault(r["track_id"], []).append((r["artist_name"], r["n"], r["last"]))
    pairs = {}
    for tid, names in by.items():
        if len(names) < 2:
            continue
        names.sort(key=lambda x: x[2])
        new = names[-1]
        for old in names[:-1]:
            if old[0].strip().lower() == new[0].strip().lower():
                continue
            p = pairs.setdefault((old[0], new[0]), {"from": old[0], "to": new[0], "tracks": 0, "example": [], "plays_from": 0, "plays_to": 0})
            p["tracks"] += 1
            p["plays_from"] += old[1]
            p["plays_to"] += new[1]
            if len(p["example"]) < 3:
                p["example"].append(tid)
    out = []
    for p in sorted(pairs.values(), key=lambda p: -(p["plays_from"] + p["plays_to"]))[:8]:
        p["example"] = [r[0] for r in db().execute("SELECT track_name FROM plays WHERE track_id IN (%s) GROUP BY track_id" % ",".join("?" * len(p["example"])), p["example"])]
        out.append(p)
    return out


def api_credits(q):
    r = credit_rules()
    c = db()
    al = [{"from": f, "to": t, "plays": c.execute("SELECT COUNT(*) FROM plays WHERE orig_artist=?", (f,)).fetchone()[0]} for f, t in sorted(r["aliases"].items())]
    return {"aliases": al, "tracks": r["tracks"], "suggestions": credit_suggestions(), "rules": credit_rules()}


def credit_change(o):
    """Apply one POSTed change: {"op": "alias"|"track"|"remove_alias"|"remove_track", ...}."""
    op, r = o.get("op"), credit_rules()
    new = {"aliases": dict(r["aliases"]), "tracks": list(r["tracks"]), "at": int(time.time())}   # `at` lets devices sync the newest set of fixes
    clean = lambda x: re.sub(r"\s+", " ", str(x or "")).strip()[:200]
    if op == "replace":   # another device's fixes (device sync): newer wins
        inc = o.get("rules") or {}
        at = int(inc.get("at") or 0)
        if at <= r["at"]:
            return dict(api_credits({}), changed=0)
        new = {"aliases": {clean(k): clean(v) for k, v in (inc.get("aliases") or {}).items() if clean(k) and clean(v) and clean(k) != clean(v)},
               "tracks": [{"track_id": clean(t.get("track_id")) or None, "title": clean(t.get("title")), "was": clean(t.get("was")), "artist": clean(t.get("artist"))}
                          for t in (inc.get("tracks") or []) if clean(t.get("title")) and clean(t.get("artist"))], "at": at}
    elif op == "alias":
        f, t = clean(o.get("from")), clean(o.get("to"))
        if not f or not t or f == t:
            raise ValueError("Pick two different names.")
        x, seen = t, set()
        while x in new["aliases"] and x not in seen:   # the new name must not lead back to the old one
            seen.add(x)
            x = new["aliases"][x]
        if x == f:
            raise ValueError("That would make a loop: %s already points back to %s." % (t, f))
        new["aliases"][f] = t
    elif op == "track":
        t = {"track_id": clean(o.get("track_id")) or None, "title": clean(o.get("title")), "was": clean(o.get("was")), "artist": clean(o.get("artist"))}
        if not t["title"] or not t["artist"]:
            raise ValueError("Need the song and the artist it belongs to.")
        new["tracks"] = [x for x in new["tracks"] if not (x.get("track_id") == t["track_id"] and x["title"] == t["title"] and x["was"] == t["was"])] + [t]
    elif op == "remove_alias":
        new["aliases"].pop(clean(o.get("from")), None)
    elif op == "remove_track":
        new["tracks"] = [x for x in new["tracks"] if not ((x.get("track_id") or "") == clean(o.get("track_id")) and x["title"] == clean(o.get("title")) and x["was"] == clean(o.get("was")))]
    else:
        raise ValueError("Unknown change.")
    if len(new["aliases"]) + len(new["tracks"]) > 500:
        raise ValueError("That's a lot of fixes. Remove some first.")
    changed = save_credit_rules(new)
    return dict(api_credits({}), changed=changed)


def insert_play(c, p, used=None):
    """Insert a play unless encore already has it. Returns 'added' | 'merged' | 'dup'. Every match is one play to
    one play, so a song on loop keeps all its plays. `used` holds rows already matched during one 'basic' import."""
    was = p["artist_name"]
    fixed = fix_artist(p.get("track_id"), p["track_name"], was)
    if fixed != was:
        p = dict(p, artist_name=fixed)
    song, ts, ms, src = song_key(p["track_name"], p["artist_name"]), p["ts"], p["ms_played"], p["source"]
    claim = (lambda r: used.add(r["id"])) if used is not None else (lambda r: None)
    free = lambda rows: next((r for r in rows if used is None or r["id"] not in used), None)
    if src in ("api", "lb"):
        # a play encore saw happening (live_poll) before Spotify's history listed it: the history's version wins
        row = c.execute("SELECT id FROM plays WHERE song=? AND source='api' AND reason_end='livepoll' AND ts BETWEEN ? AND ? ORDER BY ABS(ts-?) LIMIT 1",
                        (song, ts - 120, ts + 120, ts)).fetchone()
        if row:
            claim(row)
            c.execute("UPDATE plays SET ts=?, track_id=?, album_name=?, ms_played=?, reason_end=NULL WHERE id=?",
                      (ts, p.get("track_id"), p.get("album_name"), ms, row["id"]))
            return "merged"
        # Spotify reports the same exact time for a play on every fetch
        row = c.execute("SELECT id FROM plays WHERE song=? AND ts BETWEEN ? AND ? AND source!='basic' LIMIT 1", (song, ts - 5, ts + 5)).fetchone()
        if row:
            claim(row)
            return "dup"
        row = free(c.execute("SELECT id FROM plays WHERE song=? AND ts=? AND source='basic' ORDER BY ms_played DESC", (song, ts - ts % 60)).fetchall())
        if row:
            claim(row)  # same play from an Account data file: keep its real listening time, gain the exact time and id
            c.execute("UPDATE plays SET ts=?, track_id=?, album_name=?, source=? WHERE id=?", (ts, p.get("track_id"), p.get("album_name"), src, row["id"]))
            return "merged"
    elif src == "basic":
        rows = [r for r in c.execute("SELECT id, ms_played, source FROM plays WHERE song=? AND ts BETWEEN ? AND ? ORDER BY ts", (song, ts, ts + 59))
                if used is None or r["id"] not in used]
        row = next((r for r in rows if r["ms_played"] == ms), None) or next((r for r in rows if r["source"] in ("api", "lb")), None)
        if row:
            if used is not None:
                used.add(row["id"])
            if row["ms_played"] == ms:
                return "dup"
            c.execute("UPDATE plays SET ms_played=? WHERE id=?", (ms, row["id"]))
            return "merged"
    else:
        row = c.execute("SELECT id FROM plays WHERE song=? AND ts=? AND ms_played=? AND source NOT IN ('api','lb','basic') LIMIT 1", (song, ts, ms)).fetchone()
        if row:
            claim(row)
            return "dup"
        row = src == "export" and c.execute(f"""SELECT id FROM plays WHERE song=? AND ts BETWEEN ? AND ? AND source IN {LIVE}
            ORDER BY ABS(ts - ?) LIMIT 1""", (song, ts - 180, ts + 180, ts)).fetchone()
        if row:  # the export's version has the real listening time, skips and device
            claim(row)
            c.execute("""UPDATE plays SET ts=?, ms_played=?, skipped=?, shuffle=?, reason_start=?, reason_end=?,
                   platform=?, country=?, offline=?, source='export' WHERE id=?""",
                      (ts, ms, p.get("skipped"), p.get("shuffle"), p.get("reason_start"), p.get("reason_end"),
                       p.get("platform"), p.get("country"), p.get("offline"), row["id"]))
            return "merged"
    cur = c.execute(
        """INSERT INTO plays(ts,track_id,track_name,artist_name,album_name,ms_played,skipped,shuffle,
           reason_start,reason_end,platform,country,offline,source,song,orig_artist) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (ts, p.get("track_id"), p["track_name"], p["artist_name"], p.get("album_name"), ms,
         p.get("skipped"), p.get("shuffle"), p.get("reason_start"), p.get("reason_end"), p.get("platform"),
         p.get("country"), p.get("offline"), src, song, was if fixed != was else None))
    if used is not None:
        used.add(cur.lastrowid)
    return "added"


def insert_all(c, plays, totals):
    """Insert a whole import: exact sources first, then Account data plays, longest first so the real listen (not a
    two-second skip in the same minute) pairs up with the live play. Days the extended history covers don't need them."""
    used, twins = set(), set()
    for i, p in enumerate(plays):   # identical Account data plays pair up first (see merge() in local.js)
        if p["source"] == "basic":
            for r in c.execute("SELECT id FROM plays WHERE song=? AND source='basic' AND ts BETWEEN ? AND ? AND ms_played=?",
                               (song_key(p["track_name"], p["artist_name"]), p["ts"], p["ts"] + 59, p["ms_played"])).fetchall():
                if r["id"] not in used:
                    used.add(r["id"])
                    twins.add(i)
                    totals["dup"] += 1
                    break
    for p in plays:
        if p["source"] != "basic":
            totals[insert_play(c, p, used)] += 1
    days = {r[0] for r in c.execute("SELECT DISTINCT ts/86400 FROM plays WHERE source='export' AND track_id IS NOT NULL")}
    lo, hi = c.execute("SELECT MIN(ts), MAX(ts) FROM plays WHERE source='export' AND track_id IS NOT NULL").fetchone()
    covered = lambda ts: bool(days) and ts // 86400 in days and lo - 60 <= ts <= hi
    if days:
        c.executemany("DELETE FROM plays WHERE id=?", [(r[0],) for r in c.execute("SELECT id, ts FROM plays WHERE source='basic'").fetchall() if covered(r[1])])
    for p in sorted((p for i, p in enumerate(plays) if p["source"] == "basic" and i not in twins), key=lambda p: -p["ms_played"]):
        totals["dup" if covered(p["ts"]) else insert_play(c, p, used)] += 1


def parse_export_records(records):
    """Accepts Extended Streaming History rows or the older basic StreamingHistory rows.
    IP addresses and incognito flags are intentionally never stored."""
    out = []
    for r in records:
        if not isinstance(r, dict):
            continue
        if "ts" in r:  # extended history
            name = r.get("master_metadata_track_name")
            if not name:
                continue  # podcasts / audiobooks / unknown
            uri = r.get("spotify_track_uri") or ""
            sk = r.get("skipped")
            out.append({
                "ts": iso_to_ts(r["ts"]), "track_id": uri.split(":")[-1] if uri.startswith("spotify:track:") else None,
                "track_name": name, "artist_name": r.get("master_metadata_album_artist_name") or "Unknown",
                "album_name": r.get("master_metadata_album_album_name"), "ms_played": int(r.get("ms_played") or 0),
                "skipped": None if sk is None else int(bool(sk)), "shuffle": None if r.get("shuffle") is None else int(bool(r["shuffle"])),
                "reason_start": r.get("reason_start"), "reason_end": r.get("reason_end"),
                "platform": r.get("platform"), "country": r.get("conn_country"),
                "offline": None if r.get("offline") is None else int(bool(r["offline"])), "source": "export",
            })
        elif "endTime" in r and "trackName" in r:  # basic account-data history
            if r.get("artistName") in (None, "Unknown Artist") and r.get("trackName") in (None, "Unknown Track"):
                continue
            ts = int(datetime.strptime(r["endTime"], "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc).timestamp())
            out.append({"ts": ts, "track_id": None, "track_name": r["trackName"], "artist_name": r.get("artistName") or "Unknown",
                        "album_name": None, "ms_played": int(r.get("msPlayed") or 0), "source": "basic"})
    return out


APPLE_CSV = re.compile(r"(Play Activity|Play History Daily Tracks).*\.csv$", re.I)


def _collect(blob, name, depth=0):
    """Spotify JSON and Apple Music files from a .zip (Apple's download is a zip of zips) or a single file."""
    if blob[:2] != b"PK":
        return [(name, blob)]
    out = []
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        for n in z.namelist():
            base = os.path.basename(n)
            spotify = base.endswith(".json") and ("Streaming_History" in base or "StreamingHistory" in base) and "Video" not in base
            apple = bool(APPLE_CSV.search(base)) or base.endswith("Library Tracks.json")
            if base.lower().endswith(".zip") and depth < 2:
                out += _collect(z.read(n), base, depth + 1)
            elif spotify or apple or CATALOG.match(base):
                out.append((base, z.read(n)))
    return out


def _pick(row, names):
    for n in names:
        v = row.get(n)
        if v is not None and str(v).strip():
            return str(v).strip()
    return ""


def _iso(s):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def parse_apple(files):
    """Apple Music history. Apple's layouts vary by year, so columns are found by name with known variants."""
    lib = {}
    for fname, data in files:
        if fname.endswith("Library Tracks.json"):
            try:
                for t in json.loads(data.decode("utf-8-sig")):
                    tid = str(t.get("Track Identifier") or t.get("Apple Music Track Identifier") or "")
                    if tid:
                        lib[tid] = (t.get("Title") or t.get("Name"), t.get("Artist") or t.get("Album Artist"), t.get("Album"))
            except Exception:
                pass
    out = []
    activity = [(f, d) for f, d in files if re.search(r"Play Activity.*\.csv$", f, re.I)]
    for fname, data in activity:
        for r in csv.DictReader(io.StringIO(data.decode("utf-8-sig", errors="replace"))):
            etype = _pick(r, ["Event Type"])
            if (etype and etype != "PLAY_END") or re.search("video", _pick(r, ["Media Type"]), re.I):
                continue
            try:
                ms = int(float(_pick(r, ["Play Duration Milliseconds"]) or 0))
            except ValueError:
                ms = 0
            if ms <= 0:
                continue
            L = lib.get(_pick(r, ["Track Identifier", "Song Identifier", "Apple Id Number"]), (None, None, None))
            title = _pick(r, ["Song Name", "Title", "Content Name"]) or L[0]
            if not title:
                continue
            end, start = _iso(_pick(r, ["Event End Timestamp"])), _iso(_pick(r, ["Event Start Timestamp", "Event Received Timestamp"]))
            ts = end if end else (start + ms / 1000 if start else None)
            if not ts:
                continue
            reason, shuf = _pick(r, ["End Reason Type"]), _pick(r, ["Shuffle Play"])
            out.append({"ts": int(ts), "track_id": None, "track_name": title,
                        "artist_name": _pick(r, ["Artist Name", "Container Artist Name", "Album Artist Name"]) or L[1] or "Unknown artist",
                        "album_name": _pick(r, ["Album Name", "Container Album Name"]) or L[2],
                        "ms_played": ms, "skipped": (1 if "SKIP" in reason.upper() else 0) if reason else None,
                        "shuffle": (1 if shuf.lower() in ("true", "1", "yes") else 0) if shuf else None,
                        "platform": ("Apple Music " + _pick(r, ["Device OS Name", "Client Platform", "Device Type"])).strip(), "source": "apple"})
    if activity:
        return out
    # older/simpler exports only have daily totals: spread each day's plays across the hours Apple lists
    for fname, data in files:
        if not re.search(r"Play History Daily Tracks.*\.csv$", fname, re.I):
            continue
        for r in csv.DictReader(io.StringIO(data.decode("utf-8-sig", errors="replace"))):
            if re.search("video", _pick(r, ["Media type", "Media Type"]), re.I):
                continue
            desc, d = _pick(r, ["Track Description"]), _pick(r, ["Date Played"])
            try:
                n, total = int(float(_pick(r, ["Play Count"]) or 0)), int(float(_pick(r, ["Play Duration Milliseconds"]) or 0))
            except ValueError:
                continue
            if not desc or not re.match(r"^\d{8}$", d) or n <= 0:
                continue
            artist, _, title = desc.partition(" - ") if " - " in desc else ("Unknown artist", "", desc)
            hours = [int(h) for h in re.split(r"[,\s]+", _pick(r, ["Hours"]) or "12") if h.isdigit() and int(h) < 24] or [12]
            for i in range(n):
                t = datetime(int(d[:4]), int(d[4:6]), int(d[6:8]), hours[i % len(hours)], min(59, 5 + (i // len(hours)) * 4))
                out.append({"ts": int(t.timestamp()), "track_id": None, "track_name": title, "artist_name": artist, "album_name": None,
                            "ms_played": round(total / n) if total else 180000, "platform": "Apple Music", "source": "apple"})
    return out


BACKUP_SRC = {"export": "ext", "api": "api", "lb": "lb", "basic": "basic", "apple": "apple"}


def api_backup(q):
    """Every stored play in encore's portable backup format (also read by the friends version)."""
    rows = db().execute("""SELECT ts, track_id, track_name, artist_name, album_name, ms_played, skipped, shuffle, platform, source
        FROM plays WHERE source != 'demo' ORDER BY ts""").fetchall()
    return {"encore_backup": 1, "exported_at": int(time.time()), "offline": meta_get("offline_sessions") or [],
            "offline_deleted": meta_get("offline_deleted") or [],
            "plays": [[r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], BACKUP_SRC.get(r[9], "ext")] for r in rows]}


def import_backup(obj):
    back = {v: k for k, v in BACKUP_SRC.items()}
    totals = {"added": 0, "merged": 0, "dup": 0, "files": 1}
    with write_lock:
        c = db()
        plays = []
        for p in obj.get("plays") or []:
            if not isinstance(p, list) or len(p) < 10 or not isinstance(p[0], (int, float)) or not p[2] or not p[3]:
                continue
            plays.append({"ts": int(p[0]), "track_id": p[1] or None, "track_name": str(p[2])[:300], "artist_name": str(p[3])[:300],
                                   "album_name": p[4], "ms_played": int(p[5] or 0), "skipped": p[6], "shuffle": p[7], "platform": p[8],
                                   "source": back.get(p[9], "export")})
        insert_all(c, plays, totals)
        # plays already here may be missing details the other copy knows (cover id, album, skip)
        c.executemany("""UPDATE plays SET track_id=COALESCE(track_id,?), album_name=COALESCE(album_name,?), skipped=COALESCE(skipped,?)
            WHERE song=? AND ts=? AND (track_id IS NULL OR album_name IS NULL OR skipped IS NULL)""",
                      [(p["track_id"], p["album_name"], p["skipped"], song_key(p["track_name"], p["artist_name"]), p["ts"])
                       for p in plays if p["track_id"] or p["album_name"] or p["skipped"] is not None])
        c.commit()
    gone = set(meta_get("offline_deleted") or []) | {i for i in obj.get("offline_deleted") or [] if isinstance(i, int)}
    if gone:
        meta_set("offline_deleted", sorted(gone))
        meta_set("offline_sessions", [s for s in meta_get("offline_sessions") or [] if s["id"] not in gone])
    for s in obj.get("offline") or []:
        if isinstance(s, dict) and s.get("start") in gone:
            continue
        try:
            offline_add(s)
        except ValueError:
            pass  # already here, or malformed
    return totals


CATALOG = re.compile(r"^(YourLibrary|Playlist\d*)\.json$")


def fill_from_catalog(files):
    """Account data plays have no Spotify id or album, but the library and playlists in the same download do (and so do
    plays encore already has). Fill them in, so covers and albums work. Returns how many plays gained an id."""
    cat = {}
    def add(t, a, al, uri):
        if t and a and str(uri).startswith("spotify:track:"):
            cat.setdefault(song_key(t, a), (uri[14:], al))
    for data in files:
        try:
            o = json.loads(data.decode("utf-8-sig"))
            for t in o.get("tracks") or []:
                add(t.get("track"), t.get("artist"), t.get("album"), t.get("uri"))
            for pl in o.get("playlists") or []:
                for t in (x.get("track") or {} for x in pl.get("items") or []):
                    add(t.get("trackName"), t.get("artistName"), t.get("albumName"), t.get("trackUri"))
        except (ValueError, AttributeError, TypeError):
            continue
    with write_lock:
        c = db()
        for r in c.execute("SELECT song, track_id, album_name FROM plays WHERE track_id IS NOT NULL AND album_name IS NOT NULL GROUP BY song"):
            cat.setdefault(r["song"], (r["track_id"], r["album_name"]))
        n = 0
        for (song,) in c.execute("SELECT DISTINCT song FROM plays WHERE source='basic' AND track_id IS NULL").fetchall():
            if song in cat:
                n += c.execute("UPDATE plays SET track_id=?, album_name=? WHERE source='basic' AND track_id IS NULL AND song=?", (*cat[song], song)).rowcount
        c.commit()
    return n


def import_bytes(name, blob):
    """Import a Spotify or Apple Music export (.zip, .json or .csv), or an encore backup. Returns counts."""
    if blob[:1] == b"{":
        try:
            obj = json.loads(blob.decode("utf-8-sig"))
            if isinstance(obj, dict) and obj.get("encore_backup"):
                return import_backup(obj)
        except ValueError:
            pass
    files = _collect(blob, name)
    totals = {"added": 0, "merged": 0, "dup": 0, "files": 0}
    catalog = [x for x in files if CATALOG.match(os.path.basename(x[0]))]
    files = [x for x in files if x not in catalog]
    apple = [(f, d) for f, d in files if APPLE_CSV.search(f) or f.endswith("Library Tracks.json")]
    if any(APPLE_CSV.search(f) for f, _ in apple):
        plays = parse_apple(apple)
        totals["files"] += sum(1 for f, _ in apple if APPLE_CSV.search(f))
        with write_lock:
            c = db()
            insert_all(c, plays, totals)
            c.commit()
    files = [x for x in files if x not in apple]
    for fname, data in files:
        try:
            records = json.loads(data.decode("utf-8-sig"))
        except Exception:
            continue
        if not isinstance(records, list):
            continue
        plays = parse_export_records(records)
        totals["files"] += 1
        with write_lock:
            c = db()
            insert_all(c, plays, totals)
            c.commit()
    totals["filled"] = fill_from_catalog([d for _, d in catalog])
    totals["files"] += len(catalog)
    meta_set("last_import", {"at": int(time.time()), **totals})
    return totals


def cap_live(c, since=0):
    """Spotify's history gives the time a play ENDED, not how long it ran, so live plays carry the full song length even
    when it was skipped. A play can't have lasted longer than the time since the one before it ended: cap to that.
    (Export plays have real listening time and are never touched.) Returns how many plays got shorter."""
    rows = c.execute("SELECT id, ts, ms_played, source FROM plays WHERE ts>=? ORDER BY ts, id",
                     (c.execute("SELECT COALESCE(MAX(ts),0) FROM plays WHERE ts<?", (since,)).fetchone()[0],)).fetchall()
    fixes, prev = [], None
    for r in rows:
        if prev is not None and r["source"] in ("api", "lb") and r["ts"] >= since:
            gap = max(1000, (r["ts"] - prev) * 1000)
            if r["ms_played"] > gap:
                fixes.append((gap, r["id"]))
        prev = r["ts"]
    if fixes:
        c.executemany("UPDATE plays SET ms_played=? WHERE id=?", fixes)
        _cache.clear()
    return len(fixes)


def sync_recent():
    """Pull the last 50 plays from Spotify and store new ones."""
    data = sp.get("/me/player/recently-played", {"limit": 50})
    added = 0
    with write_lock:
        c = db()
        for item in (data or {}).get("items", []):
            t = item.get("track") or {}
            if not t.get("id"):
                continue
            upsert_track(t)
            res = insert_play(c, {
                "ts": iso_to_ts(item["played_at"]), "track_id": t["id"], "track_name": t.get("name") or "?",
                "artist_name": (t.get("artists") or [{}])[0].get("name") or "Unknown",
                "album_name": (t.get("album") or {}).get("name"), "ms_played": t.get("duration_ms") or 0,
                "source": "api",
            })
            added += res == "added"
        cap_live(c, int(time.time()) - 3 * 86400)
        c.commit()
    meta_set("last_sync", {"at": int(time.time()), "added": added, "error": None})
    return added


# Spotify's "recently played" list sometimes leaves plays out (private sessions, plays on other devices, quick
# repeats). So encore also watches what is playing and, when a song has run 30s+, records it itself. When Spotify's
# list does include it later, insert_play() swaps in Spotify's version of the same play (tagged reason_end='livepoll').
LP = {}
LP_IDLE = 45     # seconds without playing before a song counts as finished


def live_finish(now):
    st = LP.pop("cur", None)
    if not st or st["max"] < STREAM_MS:
        return False
    c = db()
    ts = int(st["seen"])
    was, st["artist"] = st["artist"], fix_artist(st["id"], st["name"], st["artist"])
    song = song_key(st["name"], st["artist"])
    if c.execute("SELECT 1 FROM plays WHERE song=? AND ts BETWEEN ? AND ? AND source!='basic' LIMIT 1", (song, ts - 90, ts + 90)).fetchone():
        return False    # already in (Spotify's list or an earlier pass)
    with write_lock:
        c.execute("""INSERT INTO plays(ts,track_id,track_name,artist_name,album_name,ms_played,reason_end,source,song,orig_artist)
                     VALUES(?,?,?,?,?,?,?,?,?,?)""", (ts, st["id"], st["name"], st["artist"], st["album"], st["dur"], "livepoll", "api", song,
                                                      was if was != st["artist"] else None))
        cap_live(c, ts - 60)
        c.commit()
    return True


def live_poll():
    """Call every few seconds. Returns True when it added a play."""
    now = time.time()
    d = api_now({})
    st = LP.get("cur")
    if d.get("track_id") and d.get("playing"):
        prog = (d.get("progress_ms") or 0) + int((now - d.get("fetched_at", now)) * 1000)
        if st and (st["id"] != d["track_id"] or (prog < 8000 and st["max"] > 20000)):
            added = live_finish(now)     # another song, or this one started over
            st = None
        else:
            added = False
        if not st:
            st = LP["cur"] = {"id": d["track_id"], "name": d["track_name"], "artist": (d["artist_name"] or "").split(", ")[0],
                              "album": d.get("album_name"), "dur": d.get("duration_ms") or 0, "max": 0, "seen": now}
        st["max"] = max(st["max"], prog)
        st["seen"] = now
        return added
    if st and now - st["seen"] > LP_IDLE:
        return live_finish(now)
    return False


# Background enrichment: fills in album art & artist photos for things shown on screen.
enrich_q = {"tracks": set(), "artists": set()}
enrich_lock = threading.Lock()


def queue_enrich(track_ids=(), artist_names=()):
    if DEMO or not sp.connected():
        return
    with enrich_lock:
        enrich_q["tracks"].update(t for t in track_ids if t)
        enrich_q["artists"].update(a for a in artist_names if a)


def run_enrichment():
    with enrich_lock:
        tids = list(enrich_q["tracks"])[:50]
        names = list(enrich_q["artists"])[:20]
        enrich_q["tracks"].difference_update(tids)
        enrich_q["artists"].difference_update(names)
    c = db()
    tids = [t for t in tids if not c.execute("SELECT 1 FROM tracks WHERE id=? AND image IS NOT NULL", (t,)).fetchone()]
    if tids:
        fetched = []
        if sp.batch_ok:
            try:
                fetched = (sp.get("/tracks", {"ids": ",".join(tids)}) or {}).get("tracks") or []
            except SpotifyError as e:
                if e.status in (403, 404):
                    sp.batch_ok = False  # batch endpoints unavailable to this app; fall back to singles
                else:
                    raise
        if not sp.batch_ok:
            for t in tids:
                try:
                    fetched.append(sp.get("/tracks/" + t))
                except SpotifyError:
                    pass
                time.sleep(0.15)
        with write_lock:
            for t in fetched:
                upsert_track(t)
            c.commit()
    for name in names:
        if c.execute("SELECT 1 FROM artists WHERE name=? AND image IS NOT NULL", (name,)).fetchone():
            continue
        row = c.execute("SELECT artist_id FROM tracks WHERE artist_name=? AND artist_id IS NOT NULL LIMIT 1", (name,)).fetchone()
        if not row:
            # learn the artist id from one of their tracks first; retry next round
            tr = c.execute("SELECT track_id FROM plays WHERE artist_name=? AND track_id IS NOT NULL LIMIT 1", (name,)).fetchone()
            if tr:
                queue_enrich([tr[0]], [name])
            continue
        try:
            a = sp.get("/artists/" + row[0])
            with write_lock:
                upsert_artist(a)
                c.commit()
        except SpotifyError:
            pass
        time.sleep(0.15)


# ── background device sync: the encryption lives in static/sync.js, so Node runs it (see sync/mac-sync.js) ──
NODE = shutil.which("node") or next((p for p in ("/opt/homebrew/bin/node", "/usr/local/bin/node") if os.path.exists(p)), None)
sync_due = threading.Event()


PREF_THEMES = {"lime", "violet", "rose", "ice", "ember"}
PREF_ICONS = {"vinyl", "ring", "bars", "mono", "solid"}


def set_mac_app_icon(data_url):
    """Sets a custom icon on the encore Mac app with NSWorkspace (what Finder's Get Info > paste icon does), so the app
    bundle and its signature are left alone. Only touches an app named encore.app in an Applications folder."""
    import base64
    if sys.platform != "darwin":
        raise ValueError("The app icon can only be changed on a Mac.")
    m = re.match(r"^data:image/png;base64,([A-Za-z0-9+/=]+)$", data_url or "")
    raw = base64.b64decode(m.group(1)) if m else b""
    if not raw.startswith(b"\x89PNG") or len(raw) > 4_000_000:
        raise ValueError("That wasn't a usable icon image.")
    app = next((p for p in (os.path.expanduser("~/Applications/encore.app"), "/Applications/encore.app") if os.path.isdir(p)), None)
    if not app:
        raise ValueError("Couldn't find encore.app in your Applications folder. Install it first (menu > Install as an app).")
    png = os.path.join(DATA, "app-icon.png")
    with open(png, "wb") as f:
        f.write(raw)
    js = ('ObjC.import("AppKit"); var img = $.NSImage.alloc.initWithContentsOfFile(%s);'
          ' if (!$.NSWorkspace.sharedWorkspace.setIconForFileOptions(img, %s, 0)) { throw new Error("macOS refused"); }') % (json.dumps(png), json.dumps(app))
    r = subprocess.run(["osascript", "-l", "JavaScript", "-e", js], capture_output=True, text=True, timeout=30)
    if r.returncode:
        raise ValueError("macOS blocked this. Either allow Python under System Settings > Privacy & Security > App Management and try again, "
                         "or use the saved PNG: Get Info on encore.app, then paste it over the small icon at the top.")
    subprocess.run(["touch", app], timeout=10)
    return {"ok": True, "app": app}


def run_device_sync():
    try:
        r = subprocess.run([NODE, os.path.join(ROOT, "sync", "mac-sync.js")], capture_output=True, text=True, timeout=240,
                           env={**os.environ, "ENCORE_PORT": str(PORT)})
        out = json.loads(r.stdout.strip().splitlines()[-1])
    except (subprocess.TimeoutExpired, OSError, ValueError, IndexError):
        out = {"error": "Background sync didn't finish. It needs Node 20 or newer."}
    if not out.get("skipped"):
        meta_set("devsync", {"at": int(time.time()), **out})


def worker():
    last_poll = last_lb = last_dev = last_live = last_feat = last_gen = 0
    while True:
        try:
            if not DEMO and (read_json(CONFIG_PATH, {}) or {}).get("listenbrainz_user") and (
                    time.time() - last_lb >= 600 or meta_get("lb_backfill")) and time.time() - last_lb >= 30:
                last_lb = time.time()
                sync_lb()
            if not DEMO and NODE and (read_json(CONFIG_PATH, {}) or {}).get("sync_code") and (time.time() - last_dev >= 600 or sync_due.is_set()):
                sync_due.clear()
                last_dev = time.time()
                run_device_sync()
            if not DEMO and time.time() - last_gen >= 5:   # genres come from MusicBrainz, not Spotify, so they don't touch Spotify's quota
                last_gen = time.time()
                try:
                    genre_fill()
                except MBBusy:
                    last_gen = time.time() + 300   # asked to slow down: leave it alone for 5 minutes
                except Exception:
                    last_gen = time.time() + 60
                    traceback.print_exc()
            if not DEMO and sp.connected() and sp.client_id:
                if time.time() - last_poll >= POLL_SECONDS or sync_now.is_set():
                    sync_now.clear()
                    last_poll = time.time()
                    try:
                        sync_recent()
                    except Exception as e:
                        try:
                            meta_set("last_sync", {"at": int(time.time()), "added": 0, "error": str(e)[:200]})
                        except Exception:
                            traceback.print_exc()   # e.g. the disk is full, so even the error can't be saved
                run_enrichment()
                if time.time() - last_feat >= 12 and not meta_get("feat_fill_off"):   # gently: Spotify rate-limits small apps
                    last_feat = time.time()
                    try:
                        feat_fill()
                    except SpotifyError as e:
                        if e.status == 429:
                            last_feat = time.time() + 900   # told to slow down: leave it alone for 15 minutes
                        else:
                            traceback.print_exc()
                    except Exception:
                        traceback.print_exc()
                if time.time() - last_live >= 6:
                    last_live = time.time()
                    try:
                        live_poll()
                    except Exception:
                        traceback.print_exc()
        except Exception:
            traceback.print_exc()
        sync_now.wait(3)


sync_now = threading.Event()


# ───────────────────────────── analytics ─────────────────────────────

def resolve_range(q):
    now = int(time.time())
    r = q.get("range", "4w")
    if r == "custom":
        return int(q["from"]), int(q["to"])
    if r.startswith("wrapped:"):
        y = int(r[8:])
        return int(datetime(y, 1, 1).timestamp()), min(int(datetime(y + 1, 1, 1).timestamp()), now + 1)
    if r.startswith("year:"):
        y = int(r[5:])
        return int(datetime(y, 1, 1).timestamp()), min(int(datetime(y + 1, 1, 1).timestamp()), now + 1)
    if r == "all":
        mn = db().execute("SELECT MIN(ts) FROM plays").fetchone()[0] or now - 86400
        return mn, now + 1
    days = {"24h": 1, "7d": 7, "4w": 28, "6m": 182, "1y": 365}.get(r, 28)
    return now - days * 86400, now + 1


def period_stats(f, t):
    r = db().execute(
        f"""SELECT COALESCE(SUM(ms_played),0) ms, COALESCE(SUM(ms_played>={STREAM_MS}),0) streams,
            COUNT(DISTINCT song) tracks,
            COUNT(DISTINCT artist_name) artists, COUNT(DISTINCT album_name) albums,
            COUNT(DISTINCT date(ts,'unixepoch','localtime')) days,
            SUM(CASE WHEN skipped IS NOT NULL THEN skipped END) skips, SUM(skipped IS NOT NULL) skip_base
            FROM plays WHERE ts>=? AND ts<?""", (f, t)).fetchone()
    return dict(r)


# ── offline sessions ──
# Spotify's live feed doesn't report offline listening, so people can log the time themselves. Only time is stored,
# never songs, so top lists and play counts are unaffected. Any plays encore does have inside a session are
# subtracted, and a session stops counting once a Spotify export covers it.

def offline_sessions():
    saved = meta_get("offline_sessions") or []
    if not saved:
        return []
    c = db()
    covered = c.execute("SELECT MAX(ts) FROM plays WHERE (source='export' AND track_id IS NOT NULL) OR source='basic'").fetchone()[0] or 0
    out = []
    for s in sorted(saved, key=lambda x: x["start"]):
        known = c.execute("SELECT COALESCE(SUM(ms_played),0) FROM plays WHERE ts>? AND ts<=?", (s["start"], s["end"])).fetchone()[0]
        replaced = covered >= s["end"]
        out.append({**s, "replaced": replaced, "counted_ms": 0 if replaced else max(0, s["ms"] - known)})
    return out


def offline_chunks(f, t):
    """Counted offline time inside [f, t), as (unix time, ms) in slices of up to 10 minutes."""
    out = []
    for s in offline_sessions():
        n = max(1, math.ceil((s["end"] - s["start"]) / 600))
        step = (s["end"] - s["start"]) / n
        out += [(s["start"] + step * (i + 0.5), s["counted_ms"] / n) for i in range(n) if s["counted_ms"]]
    return [x for x in out if f <= x[0] < t]


def offline_add(o):
    try:
        start, end, ms = int(o["start"]), int(o["end"]), int(o["ms"])
    except (KeyError, TypeError, ValueError):
        raise ValueError("Fill in when you started, when you stopped, and for how long.")
    if end <= start:
        raise ValueError("The end needs to be after the start.")
    if end - start > 86400:
        raise ValueError("Sessions can be up to 24 hours. Split longer ones up.")
    if end > time.time() + 60:
        raise ValueError("That ends in the future.")
    if ms <= 0 or ms > (end - start) * 1000 + 60000:
        raise ValueError("Listening time can't be longer than the session.")
    saved = meta_get("offline_sessions") or []
    if any(start < s["end"] and end > s["start"] for s in saved):
        raise ValueError("That overlaps a session you've already added.")
    meta_set("offline_deleted", [i for i in meta_get("offline_deleted") or [] if i != start])
    saved.append({"id": start, "start": start, "end": end, "ms": ms})
    meta_set("offline_sessions", saved)
    return {"sessions": offline_sessions()}


def known_from():
    """When encore can start calling something a first listen. A year-long file or live sync starts mid-story, so the
    first 30 days are mostly old favourites; the extended history goes back to the beginning."""
    r = db().execute("SELECT ts, source, track_id FROM plays ORDER BY ts LIMIT 1").fetchone()
    return 0 if not r or r["source"] == "demo" or (r["source"] == "export" and r["track_id"]) else r["ts"] + 30 * 86400


def api_day(q):
    """Every play on one day, oldest first."""
    d = date.fromisoformat(q["date"])
    f = datetime(d.year, d.month, d.day)
    rows = [dict(r) for r in db().execute("""SELECT ts, track_id, track_name, artist_name, album_name, ms_played, skipped FROM plays
        WHERE ts>=? AND ts<? ORDER BY ts""", (int(f.timestamp()), int((f + timedelta(days=1)).timestamp())))]
    return {"date": d.isoformat(), "plays": attach_track_art(rows)}


def api_play_race(q):
    """Running totals for the Chart Race: the top ten artists of the year as they stood at the end of each week."""
    year = int(q.get("year") or date.today().year)
    f, t = int(datetime(year, 1, 1).timestamp()), int(datetime(year + 1, 1, 1).timestamp())
    weeks = {}
    for r in db().execute(f"""SELECT (ts-?)/604800 w, artist_name, COUNT(*) n FROM plays
            WHERE ts>=? AND ts<? AND ms_played>={STREAM_MS} GROUP BY w, artist_name""", (f, f, t)):
        weeks.setdefault(r["w"], {})[r["artist_name"]] = r["n"]
    totals, frames = {}, []
    for w in range(min(weeks), max(weeks) + 1) if weeks else []:
        for a, n in weeks.get(w, {}).items():
            totals[a] = totals.get(a, 0) + n
        top = sorted(totals.items(), key=lambda x: (-x[1], x[0]))[:10]
        frames.append({"ts": min(f + (w + 1) * 604800, t - 1, int(time.time())), "top": [{"artist_name": a, "plays": n} for a, n in top]})
    names = sorted({x["artist_name"] for fr in frames for x in fr["top"]})
    series, run = {n: [] for n in names}, {n: 0 for n in names}
    for w in range(min(weeks), max(weeks) + 1) if weeks else []:
        for n in names:
            run[n] += weeks.get(w, {}).get(n, 0)
            series[n].append(run[n])
    art = {r["artist_name"]: r["image"] for r in attach_artist_art([{"artist_name": n} for n in names])}
    return {"year": year, "frames": frames, "series": series, "images": art}


def make_playlist(o):
    """Create a private playlist from encore's list of songs. Songs without a Spotify id are searched for."""
    if DEMO:
        raise ValueError("Demo songs aren't real, so there's nothing to put in a playlist.")
    if not sp.connected() or not sp.can_playlist():
        return {"need_login": "/login?playlists=1"}
    name, tracks = str(o.get("name") or "encore")[:100], (o.get("tracks") or [])[:100]
    uris, missing = [], 0
    try:
        for t in tracks:
            tid = str(t.get("track_id") or "")
            if not re.match(r"^[0-9A-Za-z]{22}$", tid):
                title, artist = str(t.get("track_name") or ""), str(t.get("artist_name") or "")
                found = (sp.get("/search", {"q": 'track:"%s" artist:"%s"' % (title.replace('"', ""), artist.replace('"', "")), "type": "track", "limit": 5}) or {})
                tid = next((x["id"] for x in (found.get("tracks") or {}).get("items") or []
                            if song_key(x["name"], x["artists"][0]["name"]) == song_key(title, artist)), "")
            if tid:
                uris.append("spotify:track:" + tid)
            else:
                missing += 1
        if not uris:
            raise ValueError("Couldn't find any of these songs on Spotify.")
        pl = sp.post("/me/playlists", {"name": name, "public": False, "description": "Pressed by encore from your listening history."})
        sp.post("/playlists/%s/items" % pl["id"], {"uris": uris})
    except SpotifyError as e:
        raise ValueError("Spotify refused (%s). Try reconnecting Spotify." % e.status)
    return {"url": (pl.get("external_urls") or {}).get("spotify"), "added": len(uris), "missing": missing}


# ── vibes: what a stretch of listening was like, as numbers the app turns into words (static/app.js: vibeOf) ──
# Keep in step with periodFeatures() in static/local.js; tests/test_engines.mjs checks they agree.
r3 = lambda x: math.floor(x * 1000 + 0.5) / 1000
NIGHT_HOURS = {22, 23, 0, 1, 2, 3, 4}


_hour_info = {}


def local_hour(ts):
    """(hour, date, weekday) for a timestamp, worked out once per clock hour (time zones shift on whole hours)."""
    k = ts // 3600
    v = _hour_info.get(k)
    if v is None:
        if len(_hour_info) > 200000:
            _hour_info.clear()
        d = datetime.fromtimestamp(k * 3600 + 1800)
        v = _hour_info[k] = (d.hour, d.date(), d.weekday())
    return v


def _basic(rows):
    """rows: (ts, ms, song, artist) tuples."""
    hours, songs, artists, days, ms, streams, wknd = [0] * 24, {}, {}, set(), 0, 0, 0
    for ts, m, song, artist in rows:
        h, day, wd = local_hour(ts)
        hours[h] += m
        ms += m
        days.add(day)
        wknd += m if wd >= 5 else 0
        if m >= STREAM_MS:
            streams += 1
            songs[song] = songs.get(song, 0) + 1
            artists[artist] = artists.get(artist, 0) + 1
    share = lambda hs: r3(sum(hours[h] for h in hs) / ms) if ms else 0
    top = sorted(artists.values(), reverse=True)
    return {"ms": ms, "streams": streams, "days": len(days), "songs": len(songs), "artists": len(artists), "hours": hours,
            "night": share(NIGHT_HOURS), "morning": share(range(5, 12)), "afternoon": share(range(12, 18)), "evening": share(range(18, 22)),
            "weekend": r3(wknd / ms) if ms else 0, "repeat": r3(streams / len(songs)) if songs else 0,
            "top1": r3(top[0] / streams) if streams else 0, "top5": r3(sum(top[:5]) / streams) if streams else 0,
            "per_day": math.floor(ms / len(days) + 0.5) if days else 0, "_artists": artists, "_songs": songs}


def _lifetime():
    c = db()
    rows = c.execute(f"SELECT ts, ms_played, song, artist_name FROM plays").fetchall()
    b = _basic([tuple(r) for r in rows])
    first_song, first_artist, artist_ts = {}, {}, {}
    for ts, ms, song, artist in rows:
        if ms >= STREAM_MS:
            artist_ts.setdefault(artist, []).append(ts)
            if song not in first_song or ts < first_song[song]:
                first_song[song] = ts
            if artist not in first_artist or ts < first_artist[artist]:
                first_artist[artist] = ts
    for v in artist_ts.values():
        v.sort()
    return {"base": {k: b[k] for k in ("night", "repeat", "top5", "per_day")}, "first_song": first_song, "first_artist": first_artist, "artist_ts": artist_ts}


def period_features(f, t, life=None):
    life = life or cached_value(("lifetime",), _lifetime, False)
    c = db()
    rows = [tuple(r) for r in c.execute("SELECT ts, ms_played, song, artist_name, track_name, track_id, skipped FROM plays WHERE ts>=? AND ts<? ORDER BY ts, id", (f, t))]
    if not rows:
        return {"empty": True, "from": f, "to": t}
    span = t - f
    cur = _basic([r[:4] for r in rows])
    prev = _basic([tuple(r) for r in c.execute("SELECT ts, ms_played, song, artist_name FROM plays WHERE ts>=? AND ts<?", (f - span, f))])
    kf = max(f, known_from())
    streams = [r for r in rows if r[1] >= STREAM_MS]
    name = {}
    for r in streams:
        name.setdefault(r[2], (r[4], r[3], r[5]))
        if r[5] and not name[r[2]][2]:
            name[r[2]] = (name[r[2]][0], name[r[2]][1], r[5])
    rank = lambda d: sorted(d.items(), key=lambda x: (-x[1], x[0]))
    new_songs = {s for s in cur["_songs"] if kf <= life["first_song"].get(s, 0) < t}
    new_artists = [a for a, n in rank(cur["_artists"]) if kf <= life["first_artist"].get(a, 0) < t]
    # comebacks: back to an artist after 60+ days away (with 10+ plays before)
    before = {}
    for a in cur["_artists"]:
        lst = life["artist_ts"].get(a, [])
        i = bisect.bisect_left(lst, f)   # this artist's streams before the period
        if i:
            before[a] = (lst[i - 1], i)
    first_in = {}
    for r in streams:
        first_in.setdefault(r[3], r[0])
    comebacks = sorted(({"artist_name": a, "plays": n, "gap_days": (first_in[a] - before[a][0]) // 86400}
                        for a, n in cur["_artists"].items() if a in before and before[a][1] >= 10 and first_in[a] - before[a][0] >= 60 * 86400),
                       key=lambda x: (-x["plays"], x["artist_name"]))[:3]
    pa = prev["_artists"]
    rising = sorted(({"artist_name": a, "plays": n, "prev": pa.get(a, 0)} for a, n in cur["_artists"].items() if n >= 8 and n >= 2 * pa.get(a, 0)),
                    key=lambda x: (-(x["plays"] - x["prev"]), x["artist_name"]))[:3]
    fading = sorted(({"artist_name": a, "plays": cur["_artists"].get(a, 0), "prev": n} for a, n in pa.items() if n >= 10 and cur["_artists"].get(a, 0) * 3 <= n),
                    key=lambda x: (-(x["prev"] - x["plays"]), x["artist_name"]))[:3]
    weeks = {}
    for r in streams:
        k = (r[2], r[0] // 604800)
        weeks[k] = weeks.get(k, 0) + 1
    ob = min(weeks.items(), key=lambda x: (-x[1], x[0])) if weeks else None
    sess, start, end = [], None, None
    for r in rows:
        s0 = r[0] - r[1] / 1000
        if end is None or s0 - end > 1200:
            if end is not None:
                sess.append(end - start)
            start = s0
        end = r[0]
    sess.append(end - start)
    days = {}
    for r in rows:
        k = local_hour(r[0])[1].isoformat()
        days[k] = days.get(k, 0) + r[1]
    peak_day = min(days.items(), key=lambda x: (-x[1], x[0]))
    skips = [r[6] for r in rows if r[6] is not None]
    rw = rewind_songs(rewind_runs([(r[0], r[1], r[2], r[4], r[3], r[5]) for r in rows]))
    out = {k: v for k, v in cur.items() if not k.startswith("_")}
    out.update({
        "from": f, "to": t, "span_days": max(1, math.floor(span / 86400 + 0.5)),
        "top_artists": [{"artist_name": a, "plays": n} for a, n in rank(cur["_artists"])[:5]],
        "top_songs": [{"track_id": name[s][2], "track_name": name[s][0], "artist_name": name[s][1], "plays": n} for s, n in rank(cur["_songs"])[:5]],
        "new_songs": len(new_songs), "new_song_share": r3(sum(cur["_songs"][s] for s in new_songs) / cur["streams"]) if cur["streams"] else 0,
        "new_artists": len(new_artists), "new_artist_names": new_artists[:3], "comebacks": comebacks, "rising": rising, "fading": fading,
        "obsession": {"track_name": name[ob[0][0]][0], "artist_name": name[ob[0][0]][1], "plays": ob[1]} if ob else None,
        "sessions": len(sess), "longest_session": math.floor(max(sess) + 0.5), "avg_session": math.floor(sum(sess) / len(sess) + 0.5),
        "peak_hour": cur["hours"].index(max(cur["hours"])), "peak_day": {"date": peak_day[0], "ms": peak_day[1]},
        "skip_rate": r3(sum(skips) / len(skips)) if skips else None,
        "rewind": {"restarts": sum(s["restarts"] for s in rw), "songs": len(rw),
                   "top": {"track_name": rw[0]["track_name"], "artist_name": rw[0]["artist_name"], "restarts": rw[0]["restarts"], "longest_run": rw[0]["longest_run"]} if rw else None},
        "prev": {k: prev[k] for k in ("ms", "streams", "artists", "night", "repeat", "per_day")},
        "base": life["base"], "known_from": known_from(),
    })
    return out


def api_play_period(q):
    f, t = resolve_range(q)
    return period_features(f, t)


_month_memo = {}


def month_features(f, t, life):
    """A month's features only change when plays before its end change, so finished months are kept between requests."""
    stamp = tuple(db().execute("SELECT COUNT(*), SUM(ms_played), SUM(ts % 1000003), COUNT(track_id) FROM plays WHERE ts < ?", (t,)).fetchone()) + (known_from(),)
    hit = _month_memo.get((f, t))
    if not hit or hit[0] != stamp:
        hit = _month_memo[(f, t)] = (stamp, period_features(f, t, life))
    return dict(hit[1], base=life["base"], known_from=known_from())


def api_play_months(q):
    """Features for each calendar month with listening, newest last (up to n)."""
    n = min(int(q.get("n", 12)), 36)
    r = db().execute("SELECT MIN(ts), MAX(ts) FROM plays").fetchone()
    if not r[0]:
        return {"months": []}
    life, out = cached_value(("lifetime",), _lifetime, False), []
    d = datetime.fromtimestamp(r[1]).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    first = datetime.fromtimestamp(r[0]).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    while d >= first and len(out) < n:
        nxt = (d.replace(day=28) + timedelta(days=4)).replace(day=1)
        m = month_features(int(d.timestamp()), int(nxt.timestamp()), life)
        if not m.get("empty"):
            m["label"] = d.strftime("%Y-%m")
            out.append(m)
        d = (d - timedelta(days=1)).replace(day=1)
    return {"months": out[::-1]}


# ── result cache: heavy pages are only recalculated when the data changes (or once a minute, for "the last 4 weeks") ──
_cache = {}


def data_version(minute=True):
    c = db()
    p = tuple(c.execute("SELECT COUNT(*), MAX(id), SUM(ts % 1000003), SUM(ms_played), COUNT(track_id), COUNT(album_name), COUNT(skipped) FROM plays").fetchone())
    art = tuple(c.execute("SELECT (SELECT COUNT(image) FROM tracks), (SELECT COUNT(image) FROM artists)").fetchone())   # only art actually found, not failed lookups
    off = c.execute("SELECT value FROM meta WHERE key='offline_sessions'").fetchone()
    return p + art + (off[0] if off else None, int(time.time() // 60) if minute else 0)


def cached_value(key, make, minute=True):
    k = key + (data_version(minute),)
    v = _cache.get(k)
    if v is None:
        v = make()
        if len(_cache) > 300:
            _cache.clear()
        _cache[k] = v   # return our own reference: another thread may clear the cache at any moment
    return v


TIMELESS = {'api_play_months', 'api_day'}   # answers that don't depend on today's date: kept until the data changes


def cached(fn):
    return lambda q: cached_value((fn.__name__, tuple(sorted(q.items()))), lambda: fn(q), fn.__name__ not in TIMELESS)


# ── rewind: restarting a song again and again (works on any history), and replayed moments (Mac app only, recorded live) ──
REWIND_CUT_MS = 60000   # a play shorter than this, followed by the same song again, is a restart


def rewind_runs(rows):
    """rows: (ts, ms, song, track_name, artist, track_id) in time order. A run is one song played 4+ times in a row where
    at least 3 of the plays were cut short: you kept going back to hear the start again. Keep in step with rewindRuns() in static/local.js."""
    runs, i, n = [], 0, len(rows)
    while i < n:
        j = i
        while j + 1 < n and rows[j + 1][2] == rows[i][2]:
            j += 1
        group = rows[i:j + 1]
        restarts = sum(1 for r in group[:-1] if r[1] < REWIND_CUT_MS)
        if len(group) >= 4 and restarts >= 3:
            runs.append({"song": rows[i][2], "track_name": rows[i][3], "artist_name": rows[i][4],
                         "track_id": next((r[5] for r in group if r[5]), None), "restarts": restarts, "plays": len(group), "ts": group[-1][0]})
        i = j + 1
    return runs


def rewind_songs(runs):
    by = {}
    for r in runs:
        s = by.setdefault(r["song"], {"song": r["song"], "track_name": r["track_name"], "artist_name": r["artist_name"], "track_id": r["track_id"],
                                      "restarts": 0, "runs": 0, "longest_run": 0, "last_ts": 0})
        s["restarts"] += r["restarts"]
        s["runs"] += 1
        s["longest_run"] = max(s["longest_run"], r["restarts"])
        s["last_ts"] = max(s["last_ts"], r["ts"])
        s["track_id"] = s["track_id"] or r["track_id"]
    return sorted(by.values(), key=lambda s: (-s["restarts"], s["song"]))


def api_play_rewind(q):
    f, t = resolve_range(q)
    rows = [tuple(r) for r in db().execute(
        "SELECT ts, ms_played, song, track_name, artist_name, track_id FROM plays WHERE ts>=? AND ts<? ORDER BY ts, id", (f, t))]
    songs = rewind_songs(rewind_runs(rows))
    top = [{k: v for k, v in s.items() if k != "song"} for s in songs[:10]]
    return {"songs": attach_track_art(top), "total_songs": len(songs), "restarts": sum(s["restarts"] for s in songs)}


# replayed moments: while playback is on, a background loop notes every time you jump back inside a song
SEEK_TOLERANCE_MS = 3000


def seek_between(last, cur):
    """last/cur: playback samples {track_id, playing, progress_ms, duration_ms, fetched_at}. Returns (from_ms, to_ms) when you jumped
    back inside the same song between the two samples, else None. A song starting over by itself (repeat one) isn't a jump."""
    if not last or not cur or last.get("track_id") != cur.get("track_id") or not last.get("playing"):
        return None
    dt = cur["fetched_at"] - last["fetched_at"]
    if dt <= 0 or dt > 20:
        return None
    expected = last["progress_ms"] + dt * 1000
    if cur["progress_ms"] >= last["progress_ms"] - 1500 or cur["progress_ms"] >= expected - SEEK_TOLERANCE_MS:
        return None
    dur = last.get("duration_ms") or 0
    if dur and last["progress_ms"] >= dur - 10000 and cur["progress_ms"] < 10000:
        return None   # the song ended and started again
    return int(min(expected, dur or expected) - dt * 500), int(cur["progress_ms"])   # it happened somewhere between the samples


def best_moment(seeks, window_ms=6000):
    """seeks: (from_ms, to_ms) pairs for one song. The place you jumped back to most, as (start_ms, end_ms, count), or None."""
    pts = sorted(seeks, key=lambda s: s[1])
    best, i = None, 0
    while i < len(pts):
        j = i
        while j + 1 < len(pts) and pts[j + 1][1] - pts[i][1] <= window_ms:
            j += 1
        grp = pts[i:j + 1]
        if best is None or len(grp) > best[2]:
            to = sorted(s[1] for s in grp)[len(grp) // 2]
            frm = sorted(s[0] for s in grp)[len(grp) // 2]
            best = (to, max(frm, to + 5000), len(grp))
        i = j + 1
    return best


def api_play_moments(q):
    f, t = resolve_range(q) if q.get("range") else (0, int(time.time()) + 1)
    rows = db().execute("SELECT track_id, song, from_ms, to_ms, ts FROM seeks WHERE ts>=? AND ts<?" + (" AND track_id=?" if q.get("track") else ""),
                        (f, t) + ((q["track"],) if q.get("track") else ())).fetchall()
    by = {}
    for r in rows:
        by.setdefault(r["track_id"], []).append((r["from_ms"], r["to_ms"]))
    out = []
    for tid, seeks in by.items():
        m = best_moment(seeks)
        if m and (m[2] >= 2 or q.get("track")):
            info = db().execute("SELECT name, artist_name FROM tracks WHERE id=?", (tid,)).fetchone()
            if info:
                out.append({"track_id": tid, "track_name": info["name"], "artist_name": info["artist_name"], "start_ms": m[0], "end_ms": m[1], "count": m[2], "seeks": len(seeks)})
    out.sort(key=lambda x: (-x["count"], x["track_name"]))
    first = db().execute("SELECT MIN(ts) FROM seeks").fetchone()[0]
    return {"supported": True, "since": first, "moments": attach_track_art(out[:10])}


def watch_playback():
    """Background: while something plays, look every ~4 seconds so jumps back inside a song can be recorded."""
    last = None
    while True:
        wait = 30
        try:
            if sp.connected() and not DEMO:
                cur = api_now({})
                if cur.get("track_id") and cur.get("fetched_at"):
                    if not last or cur["fetched_at"] != last["fetched_at"]:
                        hit = seek_between(last, cur)
                        if hit:
                            with write_lock:
                                c = db()
                                c.execute("INSERT INTO seeks(ts, track_id, song, from_ms, to_ms) VALUES (?,?,?,?,?)",
                                          (int(cur["fetched_at"]), cur["track_id"], song_key(cur["track_name"], cur["artist_name"].split(", ")[0]), hit[0], hit[1]))
                                c.commit()
                        last = cur
                    wait = 4.3 if cur.get("playing") else 20
                else:
                    last = None
        except Exception as e:
            print("playback watcher:", e)
            wait = 30
        time.sleep(wait)


def api_overview(q):
    f, t = resolve_range(q)
    cur = period_stats(f, t)
    span = t - f
    prev = period_stats(f - span, f)
    cur["span_days"] = max(1, round(span / 86400))
    cur["from"], cur["to"] = f, t
    day_of = lambda ts: datetime.fromtimestamp(ts).date().isoformat()
    for stats, a, b in ((cur, f, t), (prev, f - span, f)):
        stats["offline_ms"] = round(sum(ms for _, ms in offline_chunks(a, b)))
        stats["ms"] += stats["offline_ms"]
    days = [r[0] for r in db().execute(
        "SELECT DISTINCT date(ts,'unixepoch','localtime') d FROM plays WHERE ts>=? AND ts<? ORDER BY d", (f, t))]
    days = sorted(set(days) | {day_of(ts) for ts, _ in offline_chunks(f, t)})
    cur["days"] = len(days)
    cur["longest_streak"] = longest_streak(days)
    all_days = [r[0] for r in db().execute("SELECT DISTINCT date(ts,'unixepoch','localtime') d FROM plays ORDER BY d DESC LIMIT 4000")]
    all_days = sorted(set(all_days) | {day_of(ts) for ts, _ in offline_chunks(0, time.time() + 1)}, reverse=True)
    cur["current_streak"] = current_streak(all_days)
    cur["best_streak"] = longest_streak(all_days[::-1])   # all time, to compare with the current streak
    return {"current": cur, "previous": prev}


def longest_streak(days):
    best = run = 0
    prev = None
    for d in days:
        dd = date.fromisoformat(d)
        run = run + 1 if prev and (dd - prev).days == 1 else 1
        best = max(best, run)
        prev = dd
    return best


def current_streak(days_desc):
    if not days_desc:
        return 0
    expect = date.today()
    if date.fromisoformat(days_desc[0]) < expect - timedelta(days=1):
        return 0
    if date.fromisoformat(days_desc[0]) != expect:
        expect -= timedelta(days=1)
    n = 0
    for d in days_desc:
        if date.fromisoformat(d) == expect:
            n += 1
            expect -= timedelta(days=1)
        else:
            break
    return n


def attach_track_art(rows):
    ids = [r["track_id"] for r in rows if r.get("track_id")]
    art = {}
    if ids:
        qs = ",".join("?" * len(ids))
        for r in db().execute(f"SELECT id, image, image_lg, artist_id FROM tracks WHERE id IN ({qs})", ids):
            art[r["id"]] = dict(r)
    missing = []
    for r in rows:
        a = art.get(r.get("track_id")) or {}
        r["image"] = a.get("image")
        r["image_lg"] = a.get("image_lg")
        if r.get("track_id") and not a.get("image"):
            missing.append(r["track_id"])
    queue_enrich(missing)
    return rows


def attach_artist_art(rows):
    names = [r["artist_name"] for r in rows]
    art = {}
    if names:
        qs = ",".join("?" * len(names))
        for r in db().execute(f"SELECT name, image, genres FROM artists WHERE name IN ({qs}) AND image IS NOT NULL", names):
            art[r["name"]] = dict(r)
        # fall back to an album cover when we don't have an artist photo yet
        for r in db().execute(f"""SELECT artist_name, image FROM tracks WHERE artist_name IN ({qs}) AND image IS NOT NULL
                                  GROUP BY artist_name""", names):
            art.setdefault(r["artist_name"], {"image": r["image"], "fallback": True})
    missing = []
    for r in rows:
        a = art.get(r["artist_name"]) or {}
        r["image"] = a.get("image")
        r["genres"] = json.loads(a["genres"]) if a.get("genres") else []
        if not a or a.get("fallback"):
            missing.append(r["artist_name"])
    queue_enrich((), missing)
    return rows


# ───────────────────────────── genres ─────────────────────────────
# Spotify no longer gives genres to apps like this one, and nobody tags individual songs: genres belong to artists.
# So encore works them out in layers, best first:
#   manual     you typed them (artist page > Fix genres)
#   mb         MusicBrainz's community genre votes, looked up slowly in the background
#   inferred   for artists MusicBrainz knows nothing about: borrowed from the artists they share songs with (the same track
#              credits them both) and the ones you play right next to them in a listening session
# Specific genres ("chicago drill") are grouped into broad families for the overview. Keep GENRE_FAMILIES in sync with local.js.
GENRE_FAMILIES = [
    ("Hip-hop / Rap", ["hip hop", "hip-hop", "hiphop", "rap", "trap", "drill", "grime", "boom bap", "cloud rap", "phonk", "crunk", "plugg", "pluggnb", "rage"]),
    ("R&B / Soul", ["r&b", "rnb", "soul", "funk", "quiet storm", "motown"]),
    ("Gospel / Christian", ["gospel", "christian", "worship"]),
    ("K-pop / J-pop / World", ["k-pop", "kpop", "j-pop", "jpop", "c-pop", "korean", "japanese", "mandopop", "cantopop", "bollywood", "world", "anime"]),
    ("Latin", ["latin", "reggaeton", "salsa", "bachata", "cumbia", "corrido", "regional mexican", "urbano", "latino"]),
    ("Reggae / Afro", ["reggae", "dancehall", "afrobeat", "afrobeats", "afro", "amapiano", "ska", "dub"]),
    ("Country / Folk", ["country", "folk", "bluegrass", "americana", "singer-songwriter"]),
    ("Jazz / Blues", ["jazz", "blues", "swing", "bebop"]),
    ("Classical / Score", ["classical", "orchestra", "orchestral", "opera", "soundtrack", "score", "baroque", "piano", "video game", "easy listening"]),
    ("Punk / Metal", ["punk", "metal", "hardcore", "screamo", "grindcore"]),
    ("Electronic", ["electronic", "house", "techno", "edm", "dubstep", "trance", "drum and bass", "electro", "ambient", "hyperpop", "garage", "synthwave", "idm", "lo-fi", "lofi"]),
    ("Rock / Alternative", ["rock", "indie", "alternative", "grunge", "shoegaze", "emo", "post-punk", "new wave", "britpop"]),
    ("Pop", ["pop", "synth-pop", "synthpop", "dance-pop", "teen pop", "bubblegum", "disco"]),
]
_FAM_RE = [(n, re.compile(r"(?<![a-z0-9])(?:" + "|".join(re.escape(k) for k in kws) + r")(?![a-z0-9])")) for n, kws in GENRE_FAMILIES]
_GN = {"v": None, "inf": None, "q": [], "qat": 0}
GENRE_MIN_LINK = 6   # how much shared listening/credits an artist needs before encore will guess their genre


def family_of(g):
    g = g.lower()
    for n, rx in _FAM_RE:
        if rx.search(g):
            return n
    return "Other"


def genre_known():
    """{artist: (vector, src)} from the genres table; a vector is {genre: share} with the shares adding up to 1."""
    if _GN["v"] is None:
        out = {}
        for r in db().execute("SELECT artist, data, src FROM genres"):
            rows = json.loads(r["data"] or "[]")
            tot = sum(w for _, w in rows) or 0
            if rows and tot:
                out[r["artist"]] = ({g: w / tot for g, w in rows}, r["src"])
        _GN["v"] = out
    return _GN["v"]


def genre_inferred():
    """Guess genres for artists without any, from who they're credited with and who they're played next to. Cached until
    the listening data or the known genres change."""
    known = genre_known()
    key = (data_version(False), len(known), _GN.get("rv"))
    if _GN["inf"] and _GN["inf"][0] == key:
        return _GN["inf"][1]
    links = {}

    def link(a, b, w):
        if a != b:
            links.setdefault(a, {})[b] = links.setdefault(a, {}).get(b, 0) + w
            links.setdefault(b, {})[a] = links.setdefault(b, {}).get(a, 0) + w
    for r in db().execute("""SELECT t.artists, p.artist_name a, SUM(p.ms_played>=?) n FROM plays p JOIN tracks t ON t.id=p.track_id
            WHERE json_array_length(t.artists)>1 GROUP BY p.track_id""", (STREAM_MS,)):   # credited on the same song
        names = [alias_name(x) for x in json.loads(r["artists"]) if x]
        for i, a in enumerate(names):
            for b in names[i + 1:]:
                link(a, b, 2 * min(r["n"] or 0, 15))
    prev = None
    for ts, a in db().execute("SELECT ts, artist_name FROM plays WHERE ms_played>=? ORDER BY ts", (STREAM_MS,)):   # played one after another
        if prev and ts - prev[0] <= 900:
            link(prev[1], a, 1)
        prev = (ts, a)
    out = {}
    for a, nb in links.items():
        if a in known:
            continue
        vec, tot = {}, 0
        for b, w in nb.items():
            if b in known:
                tot += w
                for g, share in known[b][0].items():
                    vec[g] = vec.get(g, 0) + w * share
        if tot >= GENRE_MIN_LINK and vec:
            z = sum(vec.values())
            top = sorted(vec.items(), key=lambda x: -x[1])[:4]
            out[a] = ({g: w / z for g, w in top}, min(1.0, tot / 40))
    _GN["inf"] = (key, out)
    return out


def artist_genres(name, known=None, inf=None):
    """(vector, src) for one artist, or None. src: manual | mb | inferred."""
    known = known if known is not None else genre_known()
    k = known.get(name)
    if k:
        return k
    i = (inf if inf is not None else genre_inferred()).get(name)
    return (i[0], "inferred") if i else None


class MBBusy(Exception):
    pass


def mb_get(path):
    req = urllib.request.Request("https://musicbrainz.org/ws/2/" + path + ("&" if "?" in path else "?") + "fmt=json",
                                 headers={"User-Agent": "encore-genres/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        if e.code in (429, 503):
            raise MBBusy()
        raise


def genre_save(artist, rows, src):
    with write_lock:
        db().execute("INSERT OR REPLACE INTO genres VALUES(?,?,?,?)", (artist, json.dumps(rows), src, int(time.time())))
        db().commit()
    _GN["v"] = None
    _GN["rv"] = (_GN.get("rv") or 0) + 1
    _cache.clear()


def genre_fill():
    """Look up one artist on MusicBrainz (most listened first). Called every few seconds from the worker."""
    if time.time() - _GN["qat"] > 3600 or not _GN["q"]:
        have = {r[0] for r in db().execute("SELECT artist FROM genres")}
        _GN["q"] = [r[0] for r in db().execute("SELECT artist_name FROM plays GROUP BY artist_name ORDER BY SUM(ms_played) DESC LIMIT 1500") if r[0] not in have and r[0] != "Unknown"]
        _GN["qat"] = time.time()
    while _GN["q"]:
        name = _GN["q"].pop(0)
        if db().execute("SELECT 1 FROM genres WHERE artist=?", (name,)).fetchone():
            continue
        norm = lambda x: re.sub(r"[^a-z0-9]", "", x.lower())
        try:
            d = mb_get("artist/?query=" + urllib.parse.quote('artist:"%s"' % name.replace('"', " ")) + "&limit=5")
            hit = next((a for a in d.get("artists", []) if a.get("score", 0) >= 95 and norm(a.get("name", "")) == norm(name)), None)
            rows = []
            if hit:
                time.sleep(1.5)
                full = mb_get("artist/" + hit["id"] + "?inc=genres+tags")
                rows = [[g["name"], g["count"]] for g in sorted(full.get("genres") or [], key=lambda g: -g["count"])[:6]]
                if not rows:
                    rows = [[t["name"], t["count"]] for t in sorted(full.get("tags") or [], key=lambda t: -t["count"])[:5] if t["count"] > 0]
        except MBBusy:
            _GN["q"].insert(0, name)
            raise
        genre_save(name, rows, "mb" if rows else "none")
        return len(_GN["q"])
    return 0


@cached
def api_genres(q):
    """Your listening by genre family and by specific genre, and how much of it is sourced vs guessed."""
    f, t = resolve_range(q)
    fam, gen, cover = {}, {}, {"mb": 0, "manual": 0, "inferred": 0, "unknown": 0}
    known = genre_known()
    inf = genre_inferred()
    for r in db().execute("SELECT artist_name a, SUM(ms_played) ms, SUM(ms_played>=?) plays FROM plays WHERE ts>=? AND ts<? GROUP BY artist_name", (STREAM_MS, f, t)):
        ms, a = r["ms"] or 0, r["a"]
        g = artist_genres(a, known, inf)
        if not g:
            cover["unknown"] += ms
            continue
        vec, src = g
        cover[src] += ms
        for name, share in vec.items():
            gen[name] = gen.get(name, 0) + ms * share
            fm = family_of(name)
            e = fam.setdefault(fm, {"ms": 0, "by": {}, "artists": {}})
            e["ms"] += ms * share
            e["by"][src] = e["by"].get(src, 0) + ms * share
            e["artists"][a] = e["artists"].get(a, 0) + ms * share
    known_ms = sum(v["ms"] for v in fam.values()) or 1
    families = [{"name": n, "ms": round(v["ms"]), "share": v["ms"] / known_ms,
                 "inferred": (v["by"].get("inferred", 0)) / (v["ms"] or 1),
                 "artists": [a for a, _ in sorted(v["artists"].items(), key=lambda x: -x[1])[:3]]}
                for n, v in sorted(fam.items(), key=lambda x: -x[1]["ms"])]
    total = sum(cover.values()) or 1
    queued = len(_GN["q"])
    return {"families": families, "genres": [{"name": n, "ms": round(v), "family": family_of(n)} for n, v in sorted(gen.items(), key=lambda x: -x[1])[:30]],
            "coverage": {k: round(v / total, 4) for k, v in cover.items()}, "looked_up": db().execute("SELECT COUNT(*) FROM genres WHERE src!='none'").fetchone()[0],
            "waiting": queued}


def genre_change(o):
    """POST /api/genres {artist, genres: ["a", "b"]} sets them by hand; an empty list removes the hand-set genres."""
    a = re.sub(r"\s+", " ", str(o.get("artist") or "")).strip()[:200]
    if not a:
        raise ValueError("Which artist?")
    gs = []
    for g in o.get("genres") or []:
        g = re.sub(r"\s+", " ", str(g)).strip().lower()[:40]
        if g and g not in gs:
            gs.append(g)
    gs = gs[:6]
    if gs:
        genre_save(a, [[g, 1] for g in gs], "manual")
    else:
        with write_lock:
            db().execute("DELETE FROM genres WHERE artist=? AND src='manual'", (a,))
            db().commit()
        _GN["v"] = None
        _GN["rv"] = (_GN.get("rv") or 0) + 1
        _cache.clear()
    return artist_genres_view(a)


def artist_genres_view(name):
    g = artist_genres(name)
    if not g:
        return {"genres": [], "src": None}
    return {"genres": [k for k, _ in sorted(g[0].items(), key=lambda x: -x[1])], "src": g[1]}


FEAT_W = 0.5   # a featured artist counts as half a stream in rankings; Spotify says primary artists get "more weight" but doesn't publish the ratio


def alias_name(n):
    al, seen = credit_rules()["aliases"], set()
    while n in al and n not in seen:
        seen.add(n)
        n = al[n]
    return n


def feat_credits(f, t):
    """Artists credited as a featured / secondary artist on tracks played in [f, t): {name: {plays, ms, tracks}}.
    Needs the track's full artist list (tracks.artists), which feat_fill() collects from Spotify in the background."""
    out = {}
    for r in db().execute("""SELECT j.value n, p.artist_name a, SUM(p.ms_played>=?) plays, SUM(p.ms_played) ms, COUNT(DISTINCT p.song) tracks
            FROM plays p JOIN tracks t ON t.id=p.track_id, json_each(t.artists) j
            WHERE p.ts>=? AND p.ts<? AND j.value IS NOT NULL AND j.value != p.artist_name COLLATE NOCASE
            GROUP BY j.value, p.artist_name""", (STREAM_MS, f, t)):
        n = alias_name(r["n"])
        if n.lower() == r["a"].lower():
            continue
        o = out.setdefault(n, {"plays": 0, "ms": 0, "tracks": 0})
        o["plays"] += r["plays"] or 0
        o["ms"] += r["ms"] or 0
        o["tracks"] += r["tracks"]
    return out


def feat_fill():
    """Fetch the full artist list for played tracks encore doesn't have it for yet (most played first). Returns how many
    tracks are still to do."""
    c = db()
    todo = [r[0] for r in c.execute("""SELECT track_id FROM plays WHERE track_id IS NOT NULL AND track_id NOT LIKE 'demo%'
        AND track_id NOT IN (SELECT id FROM tracks WHERE artists IS NOT NULL) GROUP BY track_id ORDER BY COUNT(*) DESC LIMIT 51""")]
    if not todo:
        return 0
    ids = todo[:50]
    try:
        got = (sp.get("/tracks", {"ids": ",".join(ids)}) or {}).get("tracks") or []
    except SpotifyError as e:
        if e.status in (403, 404):
            meta_set("feat_fill_off", True)
            return 0
        if e.status != 400:
            raise
        got = []   # a bad id in the batch: mark them all done rather than asking forever
    with write_lock:
        for t in got:
            upsert_track(t)
        now = int(time.time())
        for i in ids:   # ids Spotify no longer knows (or relinked to another id): mark done so we don't ask again
            c.execute("INSERT OR IGNORE INTO tracks(id, artists, fetched) VALUES(?, '[]', ?)", (i, now))
            c.execute("UPDATE tracks SET artists='[]' WHERE id=? AND artists IS NULL", (i,))
        c.commit()
    _cache.clear()
    return len(todo) - len(ids)


def api_top(q):
    f, t = resolve_range(q)
    kind = q.get("kind", "tracks")
    limit = min(int(q.get("limit", 50)), 200)
    order = "ms DESC, plays DESC" if q.get("sort") == "ms" else "plays DESC, ms DESC"
    base = f"SUM(ms_played>={STREAM_MS}) plays, SUM(ms_played) ms"
    if kind == "artists":
        feats = q.get("feats") == "1"
        rows = db().execute(f"""SELECT artist_name, {base}, COUNT(DISTINCT song) tracks
            FROM plays WHERE ts>=? AND ts<? GROUP BY artist_name ORDER BY {order} LIMIT ?""", (f, t, 100000 if feats else limit))
        rows = [dict(r) for r in rows]
        if feats:   # rank by streams + half a stream for every featured play
            by = {r["artist_name"]: r for r in rows}
            for n, v in feat_credits(f, t).items():
                r = by.get(n)
                if not r:
                    r = by[n] = {"artist_name": n, "plays": 0, "ms": 0, "tracks": 0}
                    rows.append(r)
                r["feat"], r["feat_ms"] = v["plays"], v["ms"]
            byms = q.get("sort") == "ms"
            for r in rows:
                r["feat"], r["feat_ms"] = r.get("feat", 0), r.get("feat_ms", 0)
                r["score"] = (r["ms"] + FEAT_W * r["feat_ms"]) if byms else (r["plays"] + FEAT_W * r["feat"])
            rows.sort(key=lambda r: (r["score"], r["ms"] if not byms else r["plays"]), reverse=True)
            rows = rows[:limit]
        rows = attach_artist_art(rows)
    elif kind == "albums":
        rows = db().execute(f"""SELECT album_name, artist_name, MAX(track_id) track_id, COUNT(DISTINCT CASE WHEN ms_played>={STREAM_MS} THEN song END) songs, {base}
            FROM plays WHERE ts>=? AND ts<? AND album_name IS NOT NULL GROUP BY album_name, artist_name
            HAVING COUNT(DISTINCT song)>1  -- singles would just repeat the top songs
            ORDER BY {order} LIMIT ?""", (f, t, limit))
        rows = attach_track_art([dict(r) for r in rows])
    else:
        rows = db().execute(f"""SELECT song, MAX(track_id) track_id, track_name, artist_name, MAX(album_name) album_name, {base}
            FROM plays WHERE ts>=? AND ts<? GROUP BY song
            ORDER BY {order} LIMIT ?""", (f, t, limit))
        rows = attach_track_art([dict(r) for r in rows])
    # previous-period rank for movement arrows
    span = t - f
    key = {"artists": "artist_name", "albums": "album_name||'|'||artist_name"}.get(kind, "song")
    prev = db().execute(f"""SELECT {key} k FROM plays WHERE ts>=? AND ts<? GROUP BY k
        ORDER BY SUM(ms_played>={STREAM_MS}) DESC LIMIT 300""", (f - span, f)).fetchall()
    prank = {r[0]: i + 1 for i, r in enumerate(prev)}
    for r in rows:
        k = r["artist_name"] if kind == "artists" else (
            "%s|%s" % (r["album_name"], r["artist_name"]) if kind == "albums" else r["song"])
        r["prev_rank"] = prank.get(k)
    return {"items": rows, "range_all": q.get("range") == "all"}


def bucket_expr(bucket):
    return {
        "day": "date(ts,'unixepoch','localtime')",
        "week": "date(ts,'unixepoch','localtime','-6 days','weekday 1')",
        "month": "strftime('%Y-%m-01',ts,'unixepoch','localtime')",
    }[bucket]


def bucket_keys(f, t, bucket):
    d = datetime.fromtimestamp(f).date()
    end = datetime.fromtimestamp(t - 1).date()
    if bucket == "week":
        d -= timedelta(days=d.weekday())
    if bucket == "month":
        d = d.replace(day=1)
    keys = []
    while d <= end:
        keys.append(d.isoformat())
        if bucket == "day":
            d += timedelta(days=1)
        elif bucket == "week":
            d += timedelta(days=7)
        else:
            d = (d.replace(day=28) + timedelta(days=4)).replace(day=1)
    return keys


def auto_bucket(f, t):
    days = (t - f) / 86400
    return "day" if days <= 62 else ("week" if days <= 400 else "month")


def series(f, t, where="", params=(), bucket=None):
    bucket = bucket or auto_bucket(f, t)
    ex = bucket_expr(bucket)
    rows = db().execute(f"""SELECT {ex} b, SUM(ms_played) ms, SUM(ms_played>={STREAM_MS}) plays
        FROM plays WHERE ts>=? AND ts<? {where} GROUP BY b""", (f, t) + tuple(params))
    got = {r["b"]: (r["ms"], r["plays"]) for r in rows}
    if not where:
        for ts, ms in offline_chunks(f, t):
            d = datetime.fromtimestamp(ts).date()
            k = (d if bucket == "day" else d - timedelta(days=d.weekday()) if bucket == "week" else d.replace(day=1)).isoformat()
            a, b = got.get(k, (0, 0))
            got[k] = (a + ms, b)
    return {"bucket": bucket, "points": [{"k": k, "ms": got.get(k, (0, 0))[0], "plays": got.get(k, (0, 0))[1]} for k in bucket_keys(f, t, bucket)]}


def api_timeline(q):
    f, t = resolve_range(q)
    return series(f, t, bucket=q.get("bucket"))


def api_clock(q):
    f, t = resolve_range(q)
    rows = db().execute("""SELECT CAST(strftime('%w',ts,'unixepoch','localtime') AS INT) dow,
        CAST(strftime('%H',ts,'unixepoch','localtime') AS INT) hr, SUM(ms_played) ms
        FROM plays WHERE ts>=? AND ts<? GROUP BY dow, hr""", (f, t))
    grid = [[0] * 24 for _ in range(7)]
    for r in rows:
        grid[(r["dow"] + 6) % 7][r["hr"]] = r["ms"]  # Monday-first
    for ts, ms in offline_chunks(f, t):
        d = datetime.fromtimestamp(ts)
        grid[d.weekday()][d.hour] += ms
    return {"grid": grid}


def api_calendar(q):
    y = q.get("year")
    if y and y != "rolling":
        f = int(datetime(int(y), 1, 1).timestamp())
        t = int(datetime(int(y) + 1, 1, 1).timestamp())
    else:
        today = date.today()
        start = today - timedelta(days=364)
        f = int(datetime(start.year, start.month, start.day).timestamp())
        t = int(time.time()) + 1
    return series(f, t, bucket="day")


def api_recent(q):
    limit = min(int(q.get("limit", 40)), 200)
    rows = [dict(r) for r in db().execute(
        "SELECT ts, track_id, track_name, artist_name, album_name, ms_played, skipped, source FROM plays ORDER BY ts DESC LIMIT ?", (limit,))]
    return {"items": attach_track_art(rows)}


def api_years(q):
    rows = db().execute("""SELECT strftime('%Y',ts,'unixepoch','localtime') y, SUM(ms_played) ms
        FROM plays GROUP BY y ORDER BY y""").fetchall()
    return {"years": [{"year": int(r["y"]), "ms": r["ms"]} for r in rows]}


def api_insights(q):
    f, t = resolve_range(q)
    c = db()
    now = int(time.time())
    discoveries = [dict(r) for r in c.execute(f"""
        WITH first AS (SELECT artist_name, MIN(ts) first_ts FROM plays WHERE ms_played>={STREAM_MS} GROUP BY artist_name)
        SELECT first.artist_name, first.first_ts, COUNT(*) plays FROM first
        JOIN plays p ON p.artist_name=first.artist_name AND p.ts>=? AND p.ts<? AND p.ms_played>={STREAM_MS}
        WHERE first.first_ts>=? AND first.first_ts<? GROUP BY first.artist_name ORDER BY plays DESC LIMIT 8""", (f, t, max(f, known_from()), t))]
    attach_artist_art(discoveries)

    obsessions = [dict(r) for r in c.execute(f"""
        WITH w AS (SELECT song k, MAX(track_id) track_id, track_name, artist_name,
                     ts/604800 wk, COUNT(*) n, MIN(ts) start_ts
                   FROM plays WHERE ts>=? AND ts<? AND ms_played>={STREAM_MS} GROUP BY k, wk)
        SELECT k, track_id, track_name, artist_name, MAX(n) peak, start_ts FROM w GROUP BY k ORDER BY peak DESC LIMIT 6""", (f, t))]
    attach_track_art(obsessions)

    forgotten = [dict(r) for r in c.execute(f"""
        SELECT MAX(track_id) track_id, track_name, artist_name, SUM(ms_played>={STREAM_MS}) plays, MAX(ts) last_ts
        FROM plays GROUP BY song
        HAVING plays>=12 AND last_ts < ? ORDER BY plays DESC LIMIT 40""", (now - 180 * 86400,))]
    attach_track_art(forgotten)

    loyal = [dict(r) for r in c.execute(f"""
        SELECT artist_name, COUNT(DISTINCT strftime('%Y-%m',ts,'unixepoch','localtime')) months,
               MIN(ts) first_ts, MAX(ts) last_ts, SUM(ms_played>={STREAM_MS}) plays
        FROM plays WHERE ms_played>={STREAM_MS} GROUP BY artist_name ORDER BY months DESC, plays DESC LIMIT 6""")]
    attach_artist_art(loyal)

    skips = [dict(r) for r in c.execute("""
        SELECT artist_name, COUNT(*) n, AVG(skipped) rate FROM plays
        WHERE ts>=? AND ts<? AND skipped IS NOT NULL GROUP BY artist_name HAVING n>=15 ORDER BY rate ASC, n DESC LIMIT 5""", (f, t))]
    most_skipped = [dict(r) for r in c.execute("""
        SELECT artist_name, COUNT(*) n, AVG(skipped) rate FROM plays
        WHERE ts>=? AND ts<? AND skipped IS NOT NULL GROUP BY artist_name HAVING n>=15 ORDER BY rate DESC, n DESC LIMIT 5""", (f, t))]
    platforms = [dict(r) for r in c.execute("""
        SELECT platform, SUM(ms_played) ms FROM plays WHERE ts>=? AND ts<? AND platform IS NOT NULL
        GROUP BY platform ORDER BY ms DESC""", (f, t))]
    return {"discoveries": discoveries, "obsessions": obsessions, "forgotten": forgotten, "loyal": loyal,
            "never_skip": skips, "most_skipped": most_skipped, "platforms": normalize_platforms(platforms)}


def normalize_platforms(rows):
    out = {}
    for r in rows:
        p = (r["platform"] or "").lower()
        name = ("Apple Music" if p == "apple music" else "iPhone / iOS" if "ios" in p or "iphone" in p else "Android" if "android" in p else
                "Mac" if "os x" in p or "macos" in p or "mac" in p else "Windows" if "windows" in p else
                "Web" if "web" in p else "Speaker / TV" if any(k in p for k in ("cast", "sonos", "tv", "speaker", "partner")) else "Other")
        out[name] = out.get(name, 0) + r["ms"]
    return sorted(({"name": k, "ms": v} for k, v in out.items()), key=lambda x: -x["ms"])


def api_artist(q):
    name = q["name"]
    f, t = resolve_range(q)
    c = db()
    tot = dict(c.execute(f"""SELECT SUM(ms_played) ms, SUM(ms_played>={STREAM_MS}) plays, MIN(ts) first_ts, MAX(ts) last_ts,
        COUNT(DISTINCT song) tracks FROM plays WHERE artist_name=?""", (name,)).fetchone())
    inr = dict(c.execute(f"SELECT SUM(ms_played) ms, SUM(ms_played>={STREAM_MS}) plays FROM plays WHERE artist_name=? AND ts>=? AND ts<?",
                         (name, f, t)).fetchone())
    first = c.execute(f"SELECT track_name, ts FROM plays WHERE artist_name=? AND ms_played>={STREAM_MS} ORDER BY ts LIMIT 1", (name,)).fetchone()
    rank = c.execute(f"""SELECT COUNT(*)+1 FROM (SELECT artist_name, SUM(ms_played>={STREAM_MS}) p FROM plays GROUP BY artist_name)
        WHERE p > ?""", (tot["plays"] or 0,)).fetchone()[0]
    tracks = attach_track_art([dict(r) for r in c.execute(f"""SELECT MAX(track_id) track_id, track_name, artist_name,
        SUM(ms_played>={STREAM_MS}) plays, SUM(ms_played) ms, MIN(ts) first_ts FROM plays WHERE artist_name=?
        GROUP BY song ORDER BY plays DESC LIMIT 12""", (name,))])
    names = [name] + [k for k in credit_rules()["aliases"] if alias_name(k) == name]
    mark = ",".join("?" * len(names))
    fjoin = f"""FROM plays p JOIN tracks t ON t.id=p.track_id, json_each(t.artists) j
        WHERE j.value IN ({mark}) AND p.artist_name != ? COLLATE NOCASE"""
    ft = c.execute(f"SELECT COALESCE(SUM(p.ms_played>={STREAM_MS}),0) plays, COALESCE(SUM(p.ms_played),0) ms, COUNT(DISTINCT p.song) tracks {fjoin}", (*names, name)).fetchone()
    fitems = attach_track_art([dict(r) for r in c.execute(f"""SELECT MAX(p.track_id) track_id, p.track_name, p.artist_name,
        SUM(p.ms_played>={STREAM_MS}) plays, SUM(p.ms_played) ms, MIN(p.ts) first_ts {fjoin} GROUP BY p.song ORDER BY plays DESC LIMIT 8""", (*names, name))])
    featured = {"plays": ft["plays"], "ms": ft["ms"], "tracks": ft["tracks"], "items": fitems, "weight": FEAT_W}
    mn = tot["first_ts"] or int(time.time())
    hist = series(mn, int(time.time()) + 1, "AND artist_name=?", (name,))
    head = attach_artist_art([{"artist_name": name}])[0]
    return {"name": name, "image": head.get("image"), "genres": head.get("genres"), "total": tot, "in_range": inr,
            "first": {**dict(first), "sure": first["ts"] >= known_from()} if first else None, "rank": rank, "tracks": tracks, "featured": featured, "history": hist,
            "genre": artist_genres_view(name)}


def api_track(q):
    c = db()
    if q.get("id"):
        where, params = "song=(SELECT song FROM plays WHERE track_id=? LIMIT 1)", (q["id"],)
    else:
        where, params = "song=?", (song_key(q["name"], q["artist"]),)
    tot = c.execute(f"""SELECT MAX(track_id) track_id, track_name, artist_name, MAX(album_name) album_name, SUM(ms_played) ms,
        SUM(ms_played>={STREAM_MS}) plays, MIN(ts) first_ts, MAX(ts) last_ts, AVG(skipped) skip_rate
        FROM plays WHERE {where}""", params).fetchone()
    if not tot or not tot["track_name"]:
        return {"error": "not found"}
    tot = attach_track_art([dict(tot)])[0]
    rank = c.execute(f"""SELECT COUNT(*)+1 FROM (SELECT SUM(ms_played>={STREAM_MS}) p FROM plays
        GROUP BY song) WHERE p > ?""", (tot["plays"] or 0,)).fetchone()[0]
    hist = series(tot["first_ts"], int(time.time()) + 1, "AND " + where, params)
    return {**tot, "rank": rank, "history": hist, "first_sure": tot["first_ts"] >= known_from()}


def api_search(q):
    s = "%" + q.get("q", "").strip() + "%"
    if len(s) < 3:
        return {"artists": [], "tracks": []}
    artists = [dict(r) for r in db().execute(f"""SELECT artist_name, SUM(ms_played>={STREAM_MS}) plays FROM plays
        WHERE artist_name LIKE ? GROUP BY artist_name ORDER BY plays DESC LIMIT 6""", (s,))]
    tracks = [dict(r) for r in db().execute(f"""SELECT MAX(track_id) track_id, track_name, artist_name, SUM(ms_played>={STREAM_MS}) plays
        FROM plays WHERE track_name LIKE ? GROUP BY song ORDER BY plays DESC LIMIT 8""", (s,))]
    return {"artists": attach_artist_art(artists), "tracks": attach_track_art(tracks)}


now_cache = {"at": 0, "data": None}


def api_now(q):
    if DEMO:
        return demo_now()
    if not sp.connected():
        return {"playing": False}
    if time.time() - now_cache["at"] < 4:
        d = now_cache["data"]
        # the reading gets older while cached: tell the page how old it is so the bar can catch up
        return dict(d, age_ms=int((time.time() - d["fetched_at"]) * 1000)) if d.get("fetched_at") else d
    try:
        d = sp.get("/me/player", {"additional_types": "track"})
    except SpotifyError as e:
        return {"playing": False, "error": str(e)[:200]}
    out = {"playing": False}
    if d and d.get("item") and d["item"].get("type") == "track":
        it = d["item"]
        sm, lg = pick_images((it.get("album") or {}).get("images"))
        with write_lock:
            upsert_track(it)
            db().commit()
        out = {"playing": bool(d.get("is_playing")), "track_id": it["id"], "track_name": it["name"],
               "artist_name": ", ".join(a["name"] for a in it.get("artists", [])), "artists": [a["name"] for a in it.get("artists", [])], "album_name": it["album"]["name"],
               "image": sm, "image_lg": lg, "progress_ms": d.get("progress_ms") or 0, "duration_ms": it.get("duration_ms"),
               "device": (d.get("device") or {}).get("name"), "shuffle": d.get("shuffle_state"), "fetched_at": time.time()}
        tp = db().execute(f"SELECT SUM(ms_played>={STREAM_MS}) FROM plays WHERE song=?", (song_key(it["name"], (it.get("artists") or [{}])[0].get("name")),)).fetchone()[0]
        out["your_plays"] = tp or 0
    now_cache.update(at=time.time(), data=out)
    return out


def api_status(q):
    c = db()
    counts = dict(c.execute("SELECT COUNT(*) plays, SUM(source IN ('export','basic','apple')) export_plays, SUM(source='api') api_plays, MIN(ts) first_ts, MAX(ts) last_ts FROM plays").fetchone())
    user = None
    if not DEMO and sp.connected():
        user = meta_get("user")
        if not user:
            try:
                me = sp.get("/me")
                sm, _ = pick_images(me.get("images"))
                user = {"name": me.get("display_name") or me.get("id"), "image": sm}
                meta_set("user", user)
            except Exception:
                pass
    lb_plays = c.execute("SELECT COUNT(*) FROM plays WHERE source='lb'").fetchone()[0]
    return {"lb_user": (read_json(CONFIG_PATH, {}) or {}).get("listenbrainz_user"), "lb_sync": meta_get("lb_sync"), "lb_plays": lb_plays,
            "lb_backfilling": bool(meta_get("lb_backfill")), "demo": DEMO, "configured": bool(sp.client_id) or DEMO, "connected": sp.connected() or DEMO, "user": user or ({"name": "Demo listener"} if DEMO else None),
            "redirect_uri": REDIRECT_URI, "counts": counts, "last_sync": meta_get("last_sync"), "last_import": meta_get("last_import"),
            "poll_seconds": POLL_SECONDS, "disk_free_mb": shutil.disk_usage(DATA).free // 1048576}



# ───────────────────────────── play mode ─────────────────────────────

SEASONS = {12: "Winter", 1: "Winter", 2: "Winter", 3: "Spring", 4: "Spring", 5: "Spring",
           6: "Summer", 7: "Summer", 8: "Summer", 9: "Autumn", 10: "Autumn", 11: "Autumn"}


def _seed(s):
    return sum(ord(c) * (i + 1) for i, c in enumerate(str(s)))


def api_play_eras(q):
    """Split lifetime history into 'eras': runs of months (quarters once there are two years of history) defined by
    the artist who was most over-represented then compared with your all-time baseline."""
    c = db()
    rows = c.execute(f"""SELECT CAST(strftime('%Y',ts,'unixepoch','localtime') AS INT)*12
        + CAST(strftime('%m',ts,'unixepoch','localtime') AS INT)-1 m, artist_name, COUNT(*) n
        FROM plays WHERE ms_played>={STREAM_MS} GROUP BY m, artist_name""").fetchall()
    if not rows:
        return {"eras": []}
    months = [r["m"] for r in rows]
    step = 1 if max(months) - min(months) < 24 else 3
    blocks, overall = {}, {}
    for r in rows:
        b = blocks.setdefault(r["m"] // step, {})
        b[r["artist_name"]] = b.get(r["artist_name"], 0) + r["n"]
        overall[r["artist_name"]] = overall.get(r["artist_name"], 0) + r["n"]
    grand = sum(overall.values())
    merged = []
    for key in sorted(blocks):
        total = sum(blocks[key].values())
        big = {a: n / total * (n / total / (overall[a] / grand)) ** 0.5 for a, n in blocks[key].items() if n >= 8}
        if total < 25 or not big:
            continue
        a = max(big, key=big.get)
        if merged and merged[-1]["artist"] == a:
            merged[-1]["end"] = key
        else:
            merged.append({"artist": a, "start": key, "end": key})
    first, now = c.execute("SELECT MIN(ts) FROM plays").fetchone()[0], int(time.time())
    month = lambda m: int(datetime(m // 12, m % 12 + 1, 1).timestamp())
    eras = []
    for m in merged[-14:]:
        f, t = max(month(m["start"] * step), first), min(month((m["end"] + 1) * step), now + 1)
        tot = dict(c.execute(f"SELECT SUM(ms_played) ms, SUM(ms_played>={STREAM_MS}) plays FROM plays WHERE ts>=? AND ts<?", (f, t)).fetchone())
        arts = [dict(r) for r in c.execute(f"""SELECT artist_name, SUM(ms_played>={STREAM_MS}) plays FROM plays
            WHERE ts>=? AND ts<? GROUP BY artist_name ORDER BY plays DESC LIMIT 4""", (f, t))]
        top = f"""SELECT MAX(track_id) track_id, track_name, artist_name, SUM(ms_played>={STREAM_MS}) plays FROM plays
            WHERE ts>=? AND ts<? %s GROUP BY song ORDER BY plays DESC LIMIT %d"""
        tracks = attach_track_art([dict(r) for r in c.execute(top % ("", 5), (f, t))])
        a = m["artist"]
        anthem = attach_track_art([dict(r) for r in c.execute(top % ("AND artist_name=?", 1), (f, t, a))])[0]
        lead = c.execute(f"SELECT SUM(ms_played>={STREAM_MS}) FROM plays WHERE artist_name=? AND ts>=? AND ts<?", (a, f, t)).fetchone()[0]
        share, season, an = lead / max(1, tot["plays"]), SEASONS[datetime.fromtimestamp((f + t) / 2).month], anthem["track_name"]
        titles = [f"The {a} Era", f"{season} of “{an}”", f"Life According to {a}", f"{a} on Repeat",
                  f"“{an}” & Other Obsessions", f"Songs for {season} Nights"]
        eras.append({"artist": a, "from": f, "to": t, "title": titles[_seed(a + str(f)) % len(titles)], "season": season, "ms": tot["ms"],
                     "plays": tot["plays"], "share": share, "lift": share / (overall[a] / grand), "lead_plays": lead, "artists": arts, "tracks": tracks, "anthem": anthem})
    return {"eras": eras}


def api_play_firsts(q):
    """Rounds for the Time Machine game: songs you know well, and when you first heard them."""
    n = min(int(q.get("n", 5)), 10)
    c = db()
    pool = [dict(r) for r in c.execute(f"""SELECT MAX(track_id) track_id, track_name, artist_name, MAX(album_name) album_name,
        SUM(ms_played>={STREAM_MS}) plays, MIN(CASE WHEN ms_played>={STREAM_MS} THEN ts END) first_ts
        FROM plays GROUP BY song HAVING plays>=8 ORDER BY plays DESC LIMIT 250""")]
    mn, mx = c.execute("SELECT MIN(ts), MAX(ts) FROM plays").fetchone()
    # prefer songs whose first listen isn't right at the start of your history (those are too easy)
    late = [p for p in pool if p["first_ts"] and p["first_ts"] > max(mn + 14 * 86400, known_from())]
    src = late if len(late) >= n else pool
    picks = random.sample(src, min(n, len(src)))
    for p in picks:
        prev = c.execute("SELECT track_name, artist_name FROM plays WHERE ts<? AND ts>? ORDER BY ts DESC LIMIT 1",
                         (p["first_ts"], p["first_ts"] - 3 * 3600)).fetchone()
        p["before"] = dict(prev) if prev else None
    attach_track_art(picks)
    return {"rounds": picks, "min_ts": mn, "max_ts": mx}


ARCHETYPES = {
    "night": ("Nocturnal", "Night Owl", "Your best listening happens after dark."),
    "loyal": ("Faithful", "Devotee", "You find your artists and you stay."),
    "explore": ("Restless", "Wanderer", "Always one new artist away from a new favorite."),
    "repeat": ("Obsessive", "Looper", "When a song hits, you wear the grooves out."),
    "patient": ("Patient", "Completionist", "You let songs finish. Rare these days."),
    "weekend": ("Saturday", "Weekender", "Music is how you mark time off."),
}


def api_play_profile(q):
    f, t = resolve_range(q)
    c = db()
    tot = dict(c.execute(f"""SELECT SUM(ms_played) ms, SUM(ms_played>={STREAM_MS}) plays,
        COUNT(DISTINCT artist_name) artists, COUNT(DISTINCT song) tracks,
        SUM(CASE WHEN CAST(strftime('%H',ts,'unixepoch','localtime') AS INT) >= 22
                   OR CAST(strftime('%H',ts,'unixepoch','localtime') AS INT) < 4 THEN ms_played ELSE 0 END) night_ms,
        SUM(CASE WHEN strftime('%w',ts,'unixepoch','localtime') IN ('0','6') THEN ms_played ELSE 0 END) wknd_ms,
        AVG(skipped) skip_rate FROM plays WHERE ts>=? AND ts<?""", (f, t)).fetchone())
    if not tot["plays"]:
        return {"empty": True}
    top5 = sum(r[0] for r in c.execute(f"""SELECT SUM(ms_played>={STREAM_MS}) p FROM plays WHERE ts>=? AND ts<?
        GROUP BY artist_name ORDER BY p DESC LIMIT 5""", (f, t)))
    clamp = lambda v: max(0.0, min(1.0, v))
    ms = tot["ms"] or 1
    axes = {
        "night": clamp((tot["night_ms"] / ms) / 0.35),
        "loyal": clamp((top5 / tot["plays"] - 0.2) / 0.6),
        "explore": clamp((tot["artists"] / tot["plays"] * 100) / 20),
        "repeat": clamp((tot["plays"] / max(1, tot["tracks"]) - 1) / 14),
        "patient": None if tot["skip_rate"] is None else clamp((1 - tot["skip_rate"] - 0.5) / 0.5),
        "weekend": clamp((tot["wknd_ms"] / ms - 0.2) / 0.25),
    }
    ranked = sorted((k for k in axes if axes[k] is not None), key=lambda k: -axes[k])
    first, second = ranked[0], ranked[1]
    hours = ms / 3.6e6
    rarity = ("Common" if hours < 50 else "Uncommon" if hours < 200 else "Rare" if hours < 600
              else "Epic" if hours < 1500 else "Legendary")
    top_artist = c.execute(f"""SELECT artist_name FROM plays WHERE ts>=? AND ts<? GROUP BY artist_name
        ORDER BY SUM(ms_played>={STREAM_MS}) DESC LIMIT 1""", (f, t)).fetchone()
    obs = c.execute(f"""SELECT track_name, artist_name, COUNT(*) n FROM plays WHERE ts>=? AND ts<? AND ms_played>={STREAM_MS}
        GROUP BY song, ts/604800 ORDER BY n DESC LIMIT 1""", (f, t)).fetchone()
    peak = c.execute("""SELECT CAST(strftime('%H',ts,'unixepoch','localtime') AS INT) h, SUM(ms_played) m FROM plays
        WHERE ts>=? AND ts<? GROUP BY h ORDER BY m DESC LIMIT 1""", (f, t)).fetchone()
    return {"axes": axes, "name": ARCHETYPES[second][0] + " " + ARCHETYPES[first][1], "blurb": ARCHETYPES[first][2],
            "primary": first, "secondary": second, "rarity": rarity, "hours": hours, "plays": tot["plays"],
            "artists": tot["artists"], "tracks": tot["tracks"], "skip_rate": tot["skip_rate"],
            "top_artist": top_artist[0] if top_artist else None, "obsession": dict(obs) if obs else None,
            "peak_hour": peak["h"] if peak else None}



# ── wraps: daily Singles, weekly EPs, monthly LPs, On this day ──

def _period(kind, d):
    if kind == "week":
        d = d - timedelta(days=d.weekday())
        f = datetime(d.year, d.month, d.day)
        return f, f + timedelta(days=7), f - timedelta(days=7)
    if kind == "month":
        f = datetime(d.year, d.month, 1)
        t = (f.replace(day=28) + timedelta(days=4)).replace(day=1)
        p = (f - timedelta(days=1)).replace(day=1)
        return f, t, p
    f = datetime(d.year, d.month, d.day)
    return f, f + timedelta(days=1), f - timedelta(days=1)


def _period_label(kind, f):
    if kind == "week":
        return "Week of " + f.strftime("%b %-d, %Y")
    if kind == "month":
        return f.strftime("%B %Y")
    return f.strftime("%A, %B %-d")


def centerpiece(tracks, min_songs):
    """The album (or EP) a week or month really leaned on: at least min_songs different songs from it were streamed, so one
    song carrying a whole record doesn't count. Returns its name plus its most-played song (for the cover), or None."""
    groups = {}
    for x in tracks:
        if x["plays"] > 0 and x.get("album_name"):
            g = groups.setdefault((x["album_name"], x["artist_name"]), {"album_name": x["album_name"], "artist_name": x["artist_name"], "songs": 0, "plays": 0, "lead": None})
            g["songs"] += 1; g["plays"] += x["plays"]
            if g["lead"] is None or (x["plays"], g["lead"]["track_name"]) > (g["lead"]["plays"], x["track_name"]):
                g["lead"] = x
    best = max((g for g in groups.values() if g["songs"] >= min_songs), key=lambda g: (g["songs"], g["plays"], g["album_name"], g["artist_name"]), default=None)
    if not best:
        return None
    lead = best.pop("lead")
    return {**best, "track_id": lead["track_id"], "track_name": lead["track_name"]}


CENTER_MIN = {"week": 3, "month": 4}


def api_play_wrap(q):
    kind = q.get("kind", "day")
    d = date.fromisoformat(q["date"]) if q.get("date") else date.today()
    F, T, PF = _period(kind, d)
    f, t, pf = int(F.timestamp()), int(T.timestamp()), int(PF.timestamp())
    c = db()
    rows = [dict(r) for r in c.execute("""SELECT ts, track_id, track_name, artist_name, album_name, ms_played, song FROM plays
        WHERE ts>=? AND ts<? ORDER BY ts""", (f, t))]
    prev = dict(c.execute(f"SELECT COALESCE(SUM(ms_played),0) ms, COALESCE(SUM(ms_played>={STREAM_MS}),0) plays FROM plays WHERE ts>=? AND ts<?", (pf, f)).fetchone())
    out = {"kind": kind, "date": F.date().isoformat(), "from": f, "to": t, "label": _period_label(kind, F), "prev": prev, "empty": not rows}
    if not rows:
        return out
    key = lambda r: r["song"]
    tracks, artists, hours, days = {}, {}, [0] * 24, {}
    for r in rows:
        st = r["ms_played"] >= STREAM_MS
        g = tracks.setdefault(key(r), {"track_id": r["track_id"], "track_name": r["track_name"], "artist_name": r["artist_name"], "album_name": r["album_name"], "plays": 0, "ms": 0})
        g["plays"] += st; g["ms"] += r["ms_played"]; g["track_id"] = g["track_id"] or r["track_id"]
        a = artists.setdefault(r["artist_name"], {"artist_name": r["artist_name"], "plays": 0, "ms": 0})
        a["plays"] += st; a["ms"] += r["ms_played"]
        lt = datetime.fromtimestamp(r["ts"])
        hours[lt.hour] += r["ms_played"]
        dk = lt.date().isoformat()
        days[dk] = days.get(dk, 0) + r["ms_played"]
    top = sorted(tracks.values(), key=lambda x: (-x["plays"], -x["ms"]))
    tart = sorted(artists.values(), key=lambda x: (-x["plays"], -x["ms"]))
    # brand-new this period: first-ever stream falls inside it
    new_keys = {r[0] for r in c.execute(f"""SELECT song k FROM plays WHERE ms_played>={STREAM_MS}
        GROUP BY k HAVING MIN(ts)>=? AND MIN(ts)<?""", (max(f, known_from()), t))}
    new_artists = [r[0] for r in c.execute(f"""SELECT artist_name FROM plays WHERE ms_played>={STREAM_MS}
        GROUP BY artist_name HAVING MIN(ts)>=? AND MIN(ts)<? ORDER BY COUNT(*) DESC""", (max(f, known_from()), t))]
    fresh = [x for k, x in tracks.items() if k in new_keys and x["plays"] > 0]
    fresh.sort(key=lambda x: -x["plays"])
    b_side = fresh[0] if fresh and fresh[0] is not top[0] else (top[1] if len(top) > 1 else None)
    # listening sessions: a gap of 20+ minutes between songs starts a new one
    best, s_start, prev_end = (0, None), None, None
    for r in rows:
        start = r["ts"] - r["ms_played"] / 1000
        if prev_end is None or start - prev_end > 1200:
            s_start = start
        prev_end = r["ts"]
        if prev_end - s_start > best[0]:
            best = (prev_end - s_start, s_start)
    attach_track_art(top[:6])
    if b_side:
        attach_track_art([b_side])
    attach_artist_art(tart[:5])
    center = centerpiece(top, CENTER_MIN[kind]) if kind in CENTER_MIN else None
    if center:
        attach_track_art([center])
    first, last = rows[0], rows[-1]
    out.update({
        "ms": sum(r["ms_played"] for r in rows), "plays": sum(r["ms_played"] >= STREAM_MS for r in rows),
        "tracks": len(tracks), "artists": len(artists), "top_tracks": top[:6], "top_artists": tart[:5],
        "a_side": top[0], "b_side": b_side, "b_side_new": bool(fresh) and b_side is fresh[0], "centerpiece": center,
        "new_tracks": len(new_keys), "new_artists": new_artists[:6], "new_artist_count": len(new_artists),
        "peak_hour": hours.index(max(hours)), "hours": hours,
        "days": [{"d": k, "ms": v} for k, v in sorted(days.items())],
        "session": {"secs": round(best[0]), "start": round(best[1]) if best[1] else None},
        "first": {"track_name": first["track_name"], "artist_name": first["artist_name"], "ts": first["ts"]},
        "last": {"track_name": last["track_name"], "artist_name": last["artist_name"], "ts": last["ts"]},
    })
    return out


def api_play_releases(q):
    c = db()
    now = int(time.time())

    def top_of(f, t):
        r = c.execute(f"""SELECT MAX(track_id) track_id, track_name, artist_name FROM plays WHERE ts>=? AND ts<?
            GROUP BY song ORDER BY SUM(ms_played>={STREAM_MS}) DESC, SUM(ms_played) DESC LIMIT 1""", (f, t)).fetchone()
        return dict(r) if r else None

    def center_of(kind, f, t):
        rows = [dict(r) for r in c.execute(f"""SELECT MAX(track_id) track_id, track_name, artist_name, MAX(album_name) album_name,
            SUM(ms_played>={STREAM_MS}) plays FROM plays WHERE ts>=? AND ts<? GROUP BY song""", (f, t))]
        return centerpiece(rows, CENTER_MIN[kind]) if kind in CENTER_MIN else None

    def collect(kind, expr, since, limit):
        out = []
        for r in c.execute(f"""SELECT {expr} k, SUM(ms_played) ms, SUM(ms_played>={STREAM_MS}) plays FROM plays
            WHERE ts>=? GROUP BY k ORDER BY k DESC LIMIT ?""", (since, limit)):
            F, T, _ = _period(kind, date.fromisoformat(r["k"]))
            f, t = int(F.timestamp()), int(T.timestamp())
            center = center_of(kind, f, t)
            out.append({"date": r["k"], "label": _period_label(kind, F), "ms": r["ms"], "plays": r["plays"],
                        "from": f, "to": t, "top": ({k: center[k] for k in ("track_id", "track_name", "artist_name")} if center else top_of(f, t)), "album": center["album_name"] if center else None})
        return out

    days = collect("day", bucket_expr("day"), now - 40 * 86400, 21)
    weeks = collect("week", bucket_expr("week"), now - 120 * 86400, 12)
    months = collect("month", bucket_expr("month"), 0, 36)
    for group in (days, weeks, months):
        attach_track_art([g["top"] for g in group if g["top"]])
    today = date.today()
    otd = [r[0] for r in c.execute("""SELECT DISTINCT strftime('%Y',ts,'unixepoch','localtime') y FROM plays
        WHERE strftime('%m-%d',ts,'unixepoch','localtime')=? AND strftime('%Y',ts,'unixepoch','localtime')<? ORDER BY y DESC""",
        (today.strftime("%m-%d"), str(today.year)))]
    return {"today": today.isoformat(), "days": days, "weeks": weeks, "months": months, "on_this_day_years": [int(y) for y in otd]}


def api_play_onthisday(q):
    d = date.fromisoformat(q["date"]) if q.get("date") else date.today()
    c = db()
    out = []
    for y in range(d.year - 1, d.year - 16, -1):
        try:
            F = datetime(y, d.month, d.day)
        except ValueError:
            continue  # Feb 29
        f, t = int(F.timestamp()), int((F + timedelta(days=1)).timestamp())
        tot = c.execute(f"SELECT SUM(ms_played) ms, SUM(ms_played>={STREAM_MS}) plays FROM plays WHERE ts>=? AND ts<?", (f, t)).fetchone()
        if not tot["ms"]:
            continue
        tr = attach_track_art([dict(r) for r in c.execute(f"""SELECT MAX(track_id) track_id, track_name, artist_name, SUM(ms_played>={STREAM_MS}) plays
            FROM plays WHERE ts>=? AND ts<? GROUP BY song ORDER BY plays DESC, SUM(ms_played) DESC LIMIT 3""", (f, t))])
        wk = c.execute(f"""SELECT track_name, artist_name, COUNT(*) n FROM plays WHERE ts>=? AND ts<? AND ms_played>={STREAM_MS}
            GROUP BY song ORDER BY n DESC LIMIT 1""", (f - 3 * 86400, t + 3 * 86400)).fetchone()
        still = c.execute(f"SELECT COUNT(*) FROM plays WHERE track_name=? AND artist_name=? AND ts>=? AND ms_played>={STREAM_MS}",
                          (tr[0]["track_name"], tr[0]["artist_name"], int(time.time()) - 30 * 86400)).fetchone()[0] if tr else 0
        out.append({"year": y, "years_ago": d.year - y, "ms": tot["ms"], "plays": tot["plays"], "tracks": tr,
                    "week_obsession": dict(wk) if wk else None, "still_playing": still})
    return {"date": d.isoformat(), "years": out}


# ── ListenBrainz: fills gaps from times this Mac was off (ListenBrainz records plays around the clock) ──
# ListenBrainz copies Spotify's exact "played at" time, so its listens line up to the second with Spotify-synced
# plays and exports, and the same-play check keeps everything counted once.
LB_API = "https://api.listenbrainz.org/1/"


class LBError(Exception):
    pass


def lb_get(path):
    for attempt in range(6):
        try:
            req = urllib.request.Request(LB_API + path, headers={"User-Agent": "encore (personal listening dashboard)"})
            with urllib.request.urlopen(req, timeout=30) as r:
                body = r.read()
                if int(r.headers.get("X-RateLimit-Remaining", 99)) <= 1:
                    time.sleep(int(r.headers.get("X-RateLimit-Reset-In", 10)) + 1)
                try:
                    return json.loads(body)
                except ValueError:
                    pass   # e.g. an anti-bot check page: back off and retry
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise LBError("not found")
            if e.code not in (429,) and e.code < 500:
                raise LBError("ListenBrainz error %d" % e.code)
        except (urllib.error.URLError, OSError):
            pass
        time.sleep(min(60, 1.5 * 2 ** attempt))
    raise LBError("Couldn't reach ListenBrainz; will try again later.")


def lb_to_play(l):
    m = l.get("track_metadata") or {}
    ai = m.get("additional_info") or {}
    sid = re.search(r"open\.spotify\.com/track/([0-9A-Za-z]{22})", str(ai.get("spotify_id") or ai.get("origin_url") or ""))
    ms = int(ai.get("duration_ms") or 0) or int(float(ai.get("duration") or 0) * 1000) or 180000
    names = ai.get("artist_names") or []
    return {"ts": int(l["listened_at"]), "track_id": sid.group(1) if sid else None, "track_name": m.get("track_name") or "Unknown",
            "artist_name": (names[0] if names else None) or m.get("artist_name") or "Unknown", "album_name": m.get("release_name"),
            "ms_played": ms, "source": "lb"}


def lb_pages(user, stop_at, max_ts, on_saved=None):
    """Walk listens newest-first (max_ts only: the API refuses max_ts and min_ts together), keep those newer than
    stop_at, saving every 10,000. Stops at an empty page, known plays, or the account's oldest listen."""
    newest, buf, added = 0, [], 0

    def flush():
        nonlocal buf, added
        if buf:
            with write_lock:
                c = db()
                for p in buf:
                    added += insert_play(c, p) == "added"
                c.commit()
        buf = []

    for _ in range(2000):
        qs = "count=1000" + ("&max_ts=%d" % max_ts if max_ts else "")
        payload = (lb_get("user/%s/listens?%s" % (urllib.parse.quote(user), qs)) or {}).get("payload") or {}
        listens = payload.get("listens") or []
        fresh = [l for l in listens if l["listened_at"] > stop_at]
        if fresh and not newest:
            newest = fresh[0]["listened_at"]
        buf += [lb_to_play(l) for l in fresh]
        if listens:
            max_ts = listens[-1]["listened_at"]
        oldest = payload.get("oldest_listen_ts")
        done = not listens or max_ts <= stop_at or (oldest is not None and max_ts <= oldest)
        if done or len(buf) >= 10000:
            flush()
            if on_saved:
                on_saved(max_ts, newest, done)
        if done:
            return newest, added
    flush()
    return newest, added


def sync_lb(full=False):
    user = (read_json(CONFIG_PATH, {}) or {}).get("listenbrainz_user")
    if not user:
        return 0
    added = 0
    try:
        if full:
            meta_set("lb_last", 0)
            meta_set("lb_backfill", int(time.time()) + 60)
        last = meta_get("lb_last", 0) or 0
        if last:
            newest, n = lb_pages(user, last, None)
            added += n
            if newest:
                meta_set("lb_last", newest)
        cursor = meta_get("lb_backfill")
        if cursor:
            def saved(oldest, newest, done):
                if newest and not meta_get("lb_last"):
                    meta_set("lb_last", newest)
                meta_set("lb_backfill", None if done else oldest)
            _, n = lb_pages(user, 0, cursor, saved)
            added += n
        meta_set("lb_sync", {"at": int(time.time()), "added": added, "error": None})
    except LBError as e:
        meta_set("lb_sync", {"at": int(time.time()), "added": added, "error": str(e)})
    return added


def lb_connect(user):
    user = re.sub(r"/.*$", "", re.sub(r"^.*listenbrainz\.org/user/", "", str(user or "").strip()))
    if not re.match(r"^[\w.\-]{1,64}$", user):
        raise ValueError("That doesn't look like a ListenBrainz username.")
    try:
        count = ((lb_get("user/%s/listen-count" % urllib.parse.quote(user)) or {}).get("payload") or {}).get("count", 0)
    except LBError as e:
        raise ValueError("There's no ListenBrainz user called “%s”." % user if str(e) == "not found" else str(e))
    cfg = read_json(CONFIG_PATH, {}) or {}
    cfg["listenbrainz_user"] = user
    write_json(CONFIG_PATH, cfg)
    meta_set("lb_last", 0)
    meta_set("lb_backfill", int(time.time()) + 60)   # the worker downloads the full history in the background
    sync_now.set()
    return {"ok": True, "user": user, "count": count, "added": 0, "background": True}


# ───────────────────────────── demo data ─────────────────────────────

DEMO_ARTISTS = [
    ("Velvet Lanterns", ["Glasshouse", "Low Tide Choir", "Copper Moon", "Hallway Light", "Paper Planets", "Wavelength"]),
    ("Mira Okafor", ["Saltwater", "Northbound", "Fever Dream", "Quiet Riot Girl", "Satellites"]),
    ("Kitsune Drive", ["Neon Rain", "Night Bus", "Afterhours", "Pixel Heart", "Overpass", "Crosswalk"]),
    ("The Hollow Pines", ["Cedar", "Smoke Signals", "Old Roads", "Kindling"]),
    ("Sable & Rook", ["Ink", "Two Moons", "Cathedral", "Brass Lungs", "Undertow"]),
    ("Juniper Vale", ["Orchard", "Golden Hour", "Linen", "Featherweight"]),
    ("DJ Lumen", ["Strobe", "Bassline Prayer", "4AM", "Polaroid"]),
    ("Ana Castell", ["Mar Abierto", "Lenta", "Ciudad Dormida", "Faro"]),
    ("Static Bloom", ["Radio Silence", "Overgrown", "Fuzz Pedal Love"]),
    ("Theo Marlowe", ["Ballad of the Ferry", "Cold Coffee", "Late Bloomer", "Elm Street"]),
    ("Tidepool Club", ["Tropic", "Heatwave Sunday"]),
    ("Noor", ["Desert Bloom", "Halcyon", "Mirage", "Starlit"]),
    ("Black Coral", ["Depths", "Pressure", "Bioluminescent"]),
    ("Ellis Park", ["Summer Job", "Bike Lights", "Graduation"]),
    ("Yume Tanaka", ["Hanabi", "Last Train", "Kissaten"]),
]


def build_demo():
    c = db()
    if c.execute("SELECT COUNT(*) FROM plays").fetchone()[0]:
        return
    print("Generating demo data…")
    rng = random.Random(7)
    now = int(time.time())
    start = now - 3 * 365 * 86400
    rows = []
    weights = [rng.random() ** 2 for _ in DEMO_ARTISTS]
    eras = [(0 if i < 4 else rng.randint(0, 1080), rng.randint(120, 700)) for i in range(len(DEMO_ARTISTS))]
    for d in range(3 * 365):
        day0 = start + d * 86400
        n = max(0, int(rng.gauss(32, 14)))
        for _ in range(n):
            hr = rng.choices(range(24), weights=[1, .5, .3, .2, .1, .1, .4, 1, 2, 2.5, 2.5, 2.4, 2.2, 2.3, 2.5, 2.8, 3, 3.2, 3.4, 3.6, 3.8, 3.4, 2.6, 1.6])[0]
            ts = day0 + hr * 3600 + rng.randint(0, 3599)
            if ts > now:
                continue
            w = [weights[i] * (0 if d < eras[i][0] else 2.5 if d <= eras[i][0] + eras[i][1] else 0.2) for i in range(len(DEMO_ARTISTS))]
            ai = rng.choices(range(len(DEMO_ARTISTS)), weights=w)[0]
            artist, songs = DEMO_ARTISTS[ai]
            si = min(int(rng.expovariate(0.7)), len(songs) - 1)
            dur = 150000 + (sum(map(ord, songs[si])) * 997 % 120000)
            skipped = rng.random() < 0.12 + 0.03 * si
            ms = rng.randint(3000, 40000) if skipped else dur
            rows.append((ts, "demo%02d%02d" % (ai, si), songs[si], artist, artist + " — LP", ms, int(skipped), int(rng.random() < .6),
                         "trackdone", "fwdbtn" if skipped else "trackdone", rng.choice(["iOS 18.1 (iPhone15,2)", "OS X 15.0 [arm 2]", "web_player", "Partner sonos"]),
                         "US", 0, "demo"))
    c.executemany("""INSERT INTO plays(ts,track_id,track_name,artist_name,album_name,ms_played,skipped,shuffle,
        reason_start,reason_end,platform,country,offline,source) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", rows)
    c.commit()
    fill_songs()
    print("  %d demo plays" % len(rows))


def demo_now():
    r = db().execute("SELECT track_id, track_name, artist_name, album_name FROM plays ORDER BY ts DESC LIMIT 1").fetchone()
    dur = 214000
    return {"playing": True, "track_id": r["track_id"], "track_name": r["track_name"], "artist_name": r["artist_name"],
            "album_name": r["album_name"], "image": None, "progress_ms": int((time.time() * 1000) % dur), "duration_ms": dur,
            "device": "MacBook Pro", "fetched_at": time.time(), "your_plays": 42}


# ───────────────────────────── http ─────────────────────────────

CACHE_ROUTES = ('/api/overview', '/api/top', '/api/timeline', '/api/clock', '/api/calendar', '/api/insights', '/api/years',
                '/api/artist', '/api/track', '/api/day', '/api/play/eras', '/api/play/profile', '/api/play/wrap', '/api/play/releases',
                '/api/play/onthisday', '/api/play/race', '/api/play/period', '/api/play/months', '/api/play/rewind', '/api/play/moments')
ROUTES = {
    "/api/status": api_status, "/api/overview": api_overview, "/api/top": api_top, "/api/timeline": api_timeline,
    "/api/clock": api_clock, "/api/calendar": api_calendar, "/api/recent": api_recent, "/api/years": api_years,
    "/api/insights": api_insights, "/api/artist": api_artist, "/api/track": api_track, "/api/search": api_search,
    "/api/offline": lambda q: {"sessions": offline_sessions()},
    "/api/credits": api_credits,
    "/api/credits/rules": lambda q: {"rules": credit_rules()},
    "/api/genres": api_genres,
    "/api/prefs": lambda q: {"prefs": meta_get("prefs")},
    "/api/devsync": lambda q: {"background": bool(NODE), "on": bool((read_json(CONFIG_PATH, {}) or {}).get("sync_code")), "last": meta_get("devsync")},
    "/api/day": api_day, "/api/play/race": api_play_race, "/api/play/period": api_play_period, "/api/play/months": api_play_months, "/api/play/rewind": api_play_rewind, "/api/play/moments": api_play_moments,
    "/api/now": api_now, "/api/play/eras": api_play_eras, "/api/play/firsts": api_play_firsts,
    "/api/play/profile": api_play_profile, "/api/play/wrap": api_play_wrap, "/api/play/releases": api_play_releases,
    "/api/play/onthisday": api_play_onthisday,
}
for _r in CACHE_ROUTES:
    ROUTES[_r] = cached(ROUTES[_r])
MIME = {".webmanifest": "application/manifest+json", ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png"}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json"):
        if not isinstance(body, (bytes, bytearray)):
            body = json.dumps(body, default=str).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)

    def redirect(self, url):
        self.send_response(302)
        self.send_header("Location", url)
        self.end_headers()

    def host_ok(self):
        # A malicious site could point its own domain at 127.0.0.1 ("DNS rebinding") to read this API.
        # Only answer requests addressed to encore's own host names.
        return (self.headers.get("Host") or "") in ("%s:%d" % (HOST, PORT), "localhost:%d" % PORT)

    def same_origin(self):
        origin = self.headers.get("Origin")
        return origin in (None, "http://%s:%d" % (HOST, PORT), "http://localhost:%d" % PORT)

    def do_GET(self):
        if not self.host_ok():
            return self.send(403, {"error": "unexpected host"})
        u = urllib.parse.urlparse(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        try:
            if u.path == "/api/backup":
                body = json.dumps(api_backup(q)).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Disposition", 'attachment; filename="encore-backup-%s.json"' % date.today().isoformat())
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                return self.wfile.write(body)
            if u.path in ROUTES:
                return self.send(200, ROUTES[u.path](q))
            if u.path == "/login":
                if not sp.client_id:
                    return self.redirect("/")
                return self.redirect(sp.auth_url(q.get("playlists") == "1"))
            if u.path == "/callback":
                if "error" in q:
                    return self.redirect("/?auth_error=" + urllib.parse.quote(q["error"]))
                sp.exchange(q["code"], q.get("state"))
                meta_set("user", None)
                sync_now.set()
                return self.redirect("/?connected=1")
            path = "index.html" if u.path in ("/", "") else u.path.lstrip("/")
            full = os.path.normpath(os.path.join(STATIC, path))
            if full.startswith(STATIC) and not os.path.isfile(full) and os.path.isfile(full + ".html"):
                full += ".html"   # /about → about.html, the same addresses the website uses
            if not full.startswith(STATIC) or not os.path.isfile(full):
                full = os.path.join(STATIC, "index.html")
            with open(full, "rb") as fh:
                self.send(200, fh.read(), MIME.get(os.path.splitext(full)[1], "application/octet-stream"))
        except (BrokenPipeError, ConnectionResetError):
            return  # the browser went away mid-reply; nothing to do
        except SpotifyError as e:
            self.send(502, {"error": str(e)})
        except Exception as e:
            traceback.print_exc()
            self.send(500, {"error": str(e)})

    def do_POST(self):
        if not self.host_ok() or not self.same_origin():
            return self.send(403, {"error": "cross-origin request refused"})
        u = urllib.parse.urlparse(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n) if n else b""
        try:
            if u.path == "/api/config":
                cid = (json.loads(body or b"{}").get("client_id") or "").strip()
                if not cid.isalnum() or len(cid) < 20:
                    return self.send(400, {"error": "That doesn't look like a Spotify Client ID (32 letters/numbers)."})
                write_json(CONFIG_PATH, {**(read_json(CONFIG_PATH, {}) or {}), "client_id": cid})
                return self.send(200, {"ok": True})
            if u.path == "/api/import":
                name = urllib.parse.parse_qs(u.query).get("name", ["upload.json"])[0]
                res = import_bytes(name, body)
                sync_now.set()
                return self.send(200, res)
            if u.path == "/api/genres":
                try:
                    return self.send(200, genre_change(json.loads(body or b"{}")))
                except ValueError as e:
                    return self.send(400, {"error": str(e)})
            if u.path == "/api/credits":
                try:
                    return self.send(200, credit_change(json.loads(body or b"{}")))
                except ValueError as e:
                    return self.send(400, {"error": str(e)})
            if u.path == "/api/lb/connect":
                try:
                    return self.send(200, lb_connect(json.loads(body or b"{}").get("user")))
                except ValueError as e:
                    return self.send(400, {"error": str(e)})
            if u.path == "/api/lb/disconnect":
                cfg = read_json(CONFIG_PATH, {}) or {}
                cfg.pop("listenbrainz_user", None)
                write_json(CONFIG_PATH, cfg)
                for k in ("lb_last", "lb_backfill", "lb_sync"):
                    meta_set(k, None)
                return self.send(200, {"ok": True})
            if u.path in ("/api/offline", "/api/offline/delete"):
                o = json.loads(body or b"{}")
                if u.path.endswith("delete"):
                    meta_set("offline_sessions", [s for s in meta_get("offline_sessions") or [] if s["id"] != o.get("id")])
                    if isinstance(o.get("id"), int):
                        meta_set("offline_deleted", sorted(set(meta_get("offline_deleted") or []) | {o["id"]}))
                    return self.send(200, {"sessions": offline_sessions()})
                try:
                    return self.send(200, offline_add(o))
                except ValueError as e:
                    return self.send(400, {"error": str(e)})
            if u.path == "/api/prefs":   # theme + app icon, kept here so the background device sync can carry them
                o = json.loads(body or b"{}")
                if o.get("theme") not in PREF_THEMES or o.get("icon") not in PREF_ICONS or not isinstance(o.get("at"), int):
                    return self.send(400, {"error": "bad prefs"})
                cur = meta_get("prefs") or {}
                if o["at"] > cur.get("at", 0):
                    meta_set("prefs", {"theme": o["theme"], "icon": o["icon"], "at": o["at"]})
                return self.send(200, {"prefs": meta_get("prefs")})
            if u.path == "/api/icon/mac":   # give the installed Mac app a custom icon (Finder-style: the app itself isn't modified)
                try:
                    return self.send(200, set_mac_app_icon(json.loads(body or b"{}").get("png", "")))
                except ValueError as e:
                    return self.send(400, {"error": str(e)})
            if u.path == "/api/devsync":
                code = json.loads(body or b"{}").get("code")
                cfg = read_json(CONFIG_PATH, {}) or {}
                if code is not None and not re.match(r"^[A-Z2-9-]{26,40}$", str(code)):
                    return self.send(400, {"error": "bad sync code"})
                if code != cfg.get("sync_code"):
                    cfg.pop("sync_code", None)
                    if code:
                        cfg["sync_code"] = code
                        sync_due.set()
                    write_json(CONFIG_PATH, cfg)
                    meta_set("devsync", None)
                return self.send(200, {"ok": True})
            if u.path == "/api/playlist":
                try:
                    return self.send(200, make_playlist(json.loads(body or b"{}")))
                except ValueError as e:
                    return self.send(400, {"error": str(e)})
            if u.path == "/api/sync":
                sync_now.set()
                return self.send(200, {"ok": True})
            if u.path == "/api/logout":
                if os.path.exists(TOKEN_PATH):
                    os.remove(TOKEN_PATH)
                meta_set("user", None)
                return self.send(200, {"ok": True})
            self.send(404, {"error": "not found"})
        except Exception as e:
            traceback.print_exc()
            self.send(500, {"error": str(e)})


def main():
    init_db()
    if len(sys.argv) >= 3 and sys.argv[1] == "import":
        for p in sys.argv[2:]:
            paths = [os.path.join(p, f) for f in sorted(os.listdir(p))] if os.path.isdir(p) else [p]
            for fp in paths:
                if fp.endswith((".json", ".zip", ".csv")):
                    with open(fp, "rb") as fh:
                        print(os.path.basename(fp), import_bytes(os.path.basename(fp), fh.read()))
        return
    if DEMO:
        build_demo()
    else:
        v = meta_get("credit_fixes", None) or {}
        if (v.get("aliases") or v.get("tracks")) and not v.get("at"):   # fixes made before devices could sync them: stamp them now
            meta_set("credit_fixes", dict(v, at=int(time.time())))
            _CR["v"] = None
    if not DEMO and not meta_get("live_capped"):   # one-time: shorten old live plays that were logged at full song length
        with write_lock:
            n = cap_live(db())
            db().commit()
        meta_set("live_capped", {"at": int(time.time()), "plays": n})
    threading.Thread(target=worker, daemon=True).start()
    threading.Thread(target=watch_playback, daemon=True).start()
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    print("encore %s→ http://%s:%d" % ("(demo) " if DEMO else "", HOST, PORT))

    def warm():   # work out the slow month-by-month numbers now, so the dashboard never waits for them
        try:
            ROUTES["/api/play/months"]({"n": "12"})
        except Exception as e:
            print("warm-up skipped:", e)
    threading.Thread(target=warm, daemon=True).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
