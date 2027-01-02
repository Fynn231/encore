"""Checks artist renames and wrongly credited songs against a throwaway copy of server.py.
Usage: python3 -I tests/credits.py <empty work folder>"""
import os, shutil, sys
work = os.path.abspath(sys.argv[1])
shutil.copy(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server.py"), work)
sys.path.insert(0, work)
sys.argv = ["server.py"]
import server as s  # noqa: E402
assert s.DB_PATH.startswith(work), s.DB_PATH
s.init_db()
c = s.db()

def play(ts, track, artist, tid=None):
    r = s.insert_play(c, {"ts": ts, "track_id": tid, "track_name": track, "artist_name": artist, "album_name": "A", "ms_played": 200000, "source": "api"})
    c.commit()
    return r
names = lambda: dict(c.execute("SELECT artist_name, COUNT(*) FROM plays GROUP BY 1").fetchall())

for i in range(5): play(1000 + i * 400, "Passenger Princess", "THEME", "t1")
play(9000, "SHEA BUTTER", "THEME", "t2")
play(20000, "Passenger Princess", "Trent Mason", "t1")
play(21000, "Other song", "Somebody Else", "t9")
assert names() == {"THEME": 6, "Trent Mason": 1, "Somebody Else": 1}, names()

# the same track under two names is suggested, newest name wins, unrelated artists are left alone
sug = s.credit_suggestions()
assert len(sug) == 1 and sug[0]["from"] == "THEME" and sug[0]["to"] == "Trent Mason" and sug[0]["tracks"] == 1, sug

# merging moves every old play and keeps the old name so it can be undone
out = s.credit_change({"op": "alias", "from": "THEME", "to": "Trent Mason"})
assert names() == {"Trent Mason": 7, "Somebody Else": 1} and out["changed"] == 6, (names(), out["changed"])
assert c.execute("SELECT COUNT(*) FROM plays WHERE orig_artist='THEME'").fetchone()[0] == 6
assert c.execute("SELECT COUNT(*) FROM plays WHERE song LIKE '%|theme'").fetchone()[0] == 0
assert s.credit_suggestions() == []

# a new play under the old name arrives already merged, and is not counted twice
assert play(30000, "Passenger Princess", "THEME", "t1") == "added"
assert names()["Trent Mason"] == 8 and "THEME" not in names()
assert play(30002, "Passenger Princess", "THEME", "t1") == "dup"

# loops are refused
try:
    s.credit_change({"op": "alias", "from": "Trent Mason", "to": "THEME"}); raise SystemExit("loop accepted")
except ValueError:
    pass

# undo restores the names Spotify gave
s.credit_change({"op": "remove_alias", "from": "THEME"})
assert names() == {"THEME": 7, "Trent Mason": 1, "Somebody Else": 1}, names()

# one song credited to the right artist (by id, and by name when a play has no id)
play(40000, "Revival", "Wrong Artist", "r1"); play(41000, "Revival", "Wrong Artist")
s.credit_change({"op": "track", "track_id": "r1", "title": "Revival", "was": "Wrong Artist", "artist": "tn-shi"})
assert names().get("tn-shi") == 2 and "Wrong Artist" not in names(), names()
s.credit_change({"op": "remove_track", "track_id": "r1", "title": "Revival", "was": "Wrong Artist"})
assert names().get("Wrong Artist") == 2 and "tn-shi" not in names()
# another device's fixes arrive (device sync): the newer set wins, an older one is ignored
rules = {"aliases": {"THEME": "Trent Mason"}, "tracks": [], "at": 2_000_000_000}
s.credit_change({"op": "replace", "rules": rules})
assert names() == {"Trent Mason": 8, "Somebody Else": 1, "Wrong Artist": 2}, names()
s.credit_change({"op": "replace", "rules": {"aliases": {}, "tracks": [], "at": 1_999_999_999}})
assert names().get("Trent Mason") == 8, "an older set of fixes is ignored"
assert s.api_credits({})["rules"]["at"] == 2_000_000_000
print("credits ok")
