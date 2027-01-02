"""Featured artists get credit (Mac engine). Same cases as feats.mjs.  Usage: python3 -I tests/feats.py <empty work folder>"""
import json, os, shutil, sys
work = os.path.abspath(sys.argv[1])
shutil.copy(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server.py"), work)
sys.path.insert(0, work)
sys.argv = ["server.py"]
import server as s  # noqa: E402
s.init_db()
c = s.db()
T = int(s.time.time()) - 3 * 86400
def add(ts, title, artist, tid):
    s.insert_play(c, {"ts": ts, "track_id": tid, "track_name": title, "artist_name": artist, "album_name": "A", "ms_played": 200000, "source": "api"})
for i in range(4): add(T + i * 400, "Song A", "Lead", "t1")
for i in range(2): add(T + 5000 + i * 400, "Song B", "Lead", "t2")
add(T + 9000, "Solo", "Guest", "t3")
for i in range(10): add(T + 10000 + i * 400, "Big hit", "Big", "t9")
for tid, names in {"t1": ["Lead", "Guest"], "t2": ["Lead", "Guest", "Third"], "t3": ["Guest"]}.items():
    c.execute("INSERT INTO tracks(id, artists, fetched) VALUES(?,?,0)", (tid, json.dumps(names)))
c.commit()
top = lambda qs={}: [(a["artist_name"], a["plays"], a.get("feat"), a.get("score")) for a in s.api_top({"kind": "artists", "limit": "20", "range": "all", **qs})["items"]]
assert [x[0] for x in top()] == ["Big", "Lead", "Guest"], top()
assert top({"feats": "1"}) == [("Big", 10, 0, 10), ("Lead", 6, 0, 6), ("Guest", 1, 6, 4), ("Third", 0, 2, 1)], top({"feats": "1"})
g = s.api_artist({"name": "Guest", "range": "all"})["featured"]
assert (g["plays"], g["tracks"], g["items"][0]["track_name"], g["items"][0]["artist_name"]) == (6, 2, "Song A", "Lead"), g
s.credit_change({"op": "alias", "from": "Third", "to": "Lead"})
assert [x[0] for x in top({"feats": "1"})] == ["Big", "Lead", "Guest"], top({"feats": "1"})
print("feats ok")
