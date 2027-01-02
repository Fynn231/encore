"""Live plays can't be longer than the time since the previous play ended. Usage: python3 -I tests/cap_live.py <empty work folder>"""
import os, shutil, sys
work = os.path.abspath(sys.argv[1])
shutil.copy(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server.py"), work)
sys.path.insert(0, work)
sys.argv = ["server.py"]
import server as s  # noqa: E402
s.init_db()
c = s.db()
T = 1_800_000_000
def add(ts, name, ms, src):
    s.insert_play(c, {"ts": ts, "track_id": name, "track_name": name, "artist_name": "A", "album_name": None, "ms_played": ms, "source": src})
add(T, "first", 150000, "api")                 # nothing before it: keeps its length
add(T + 180, "full", 180000, "api")            # played all the way: 180s gap
add(T + 278, "skipped", 184000, "api")         # ended 98s after the last: capped
add(T + 400, "export", 30000, "export")        # real listening time: untouched
add(T + 405, "after export", 200000, "api")    # 5s after the export play: capped to 5s
add(T + 405, "tie", 200000, "api")             # same end time: keeps at least 1s
c.commit()
assert s.cap_live(c) == 3
got = {r["track_name"]: r["ms_played"] for r in c.execute("SELECT track_name, ms_played FROM plays")}
assert got == {"first": 150000, "full": 180000, "skipped": 98000, "export": 30000, "after export": 5000, "tie": 1000}, got
assert s.cap_live(c) == 0, "running it twice changes nothing"
print("cap_live ok")
