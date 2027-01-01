"""Checks the fallback that records plays Spotify's history leaves out, against a throwaway copy of server.py.
Usage: python3 -I tests/live_poll.py <empty work folder>"""
import os, shutil, sys, time
work = os.path.abspath(sys.argv[1])
shutil.copy(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server.py"), work)
sys.path.insert(0, work)
sys.argv = ["server.py"]
import server as s  # noqa: E402
assert s.DB_PATH.startswith(work), s.DB_PATH
s.init_db()

clock = [1_800_000_000.0]
time.time = lambda: clock[0]
now = {}
s.api_now = lambda q: dict(now, fetched_at=clock[0])
def play(tid, name, prog):
    now.clear(); now.update(playing=True, track_id=tid, track_name=name, artist_name="Lil Tecca", album_name="PLAN A", progress_ms=prog, duration_ms=140000)
def tick(sec=6):
    clock[0] += sec
    return s.live_poll()
rows = lambda: s.db().execute("SELECT ts,ms_played,reason_end,source FROM plays ORDER BY ts").fetchall()

# a song that plays 40s then the next one starts -> recorded once, at full length
play("a", "NUMBER 2", 0)
for p in range(0, 42000, 6000):
    play("a", "NUMBER 2", p); tick()
play("b", "NEVER LAST", 0); tick()
r = rows(); assert len(r) == 1 and r[0]["reason_end"] == "livepoll" and r[0]["ms_played"] == 140000, [dict(x) for x in r]
# Spotify's list later includes it: one play, no duplicate, Spotify's time and no marker
ts = r[0]["ts"] + 3
res = s.insert_play(s.db(), {"ts": ts, "track_id": "a", "track_name": "NUMBER 2", "artist_name": "Lil Tecca", "album_name": "PLAN A", "ms_played": 140000, "source": "api"})
s.db().commit()
r = rows(); assert res == "merged" and len(r) == 1 and r[0]["reason_end"] is None and r[0]["ts"] == ts, (res, [dict(x) for x in r])
# a skip before 30s is not a play
play("c", "HOMEBODY", 0); tick(); play("c", "HOMEBODY", 10000); tick(); play("d", "SELF2SELF", 0); tick()
assert len(rows()) == 1
# playback stops for good: finishes after the idle time
for p in range(0, 40000, 6000):
    play("d", "SELF2SELF", p); tick()
now.clear(); now.update(playing=False)
tick(10); assert len(rows()) == 1
added = tick(60); assert added and len(rows()) == 2, [dict(x) for x in rows()]
# Spotify already listed it: nothing added
play("e", "4U", 0)
for p in range(0, 40000, 6000):
    play("e", "4U", p); tick()
s.insert_play(s.db(), {"ts": int(clock[0]) + 2, "track_id": "e", "track_name": "4U", "artist_name": "Lil Tecca", "album_name": "PLAN A", "ms_played": 140000, "source": "api"}); s.db().commit()
now.clear(); now.update(playing=False); tick(60)
assert len(rows()) == 3, [dict(x) for x in rows()]
print("live_poll ok")
