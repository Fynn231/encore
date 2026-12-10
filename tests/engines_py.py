"""Builds a made-up listening history, loads it into a throwaway copy of the Mac engine (server.py) and writes the
answers it gives to expected.json. engines_js.mjs then checks the website engine (static/local.js) gives the same.
Usage: python3 -I tests/engines_py.py <empty work folder>"""
import json, os, random, shutil, sys, time

work = os.path.abspath(sys.argv[1])
here = os.path.dirname(os.path.abspath(__file__))
shutil.copy(os.path.join(here, "..", "server.py"), work)
sys.path.insert(0, work)
sys.argv = ["server.py"]
import server as s  # noqa: E402  (runs against work/data, never the real database)

assert s.DB_PATH.startswith(work), s.DB_PATH
s.init_db()

rnd = random.Random(7)
ARTISTS = ["Artist %02d" % i for i in range(24)] + ["Café Tacvba", "Ünder"]
SONGS = {a: ["%s song %d%s" % (a.split()[-1], j, " (feat. X)" if j == 3 else "") for j in range(8)] for a in ARTISTS}
TID = {}
day0 = int(time.time()) // 86400 * 86400 - 420 * 86400
plays = []
for d in range(420):
    if rnd.random() < 0.08:
        continue                               # some days off
    era = ARTISTS[(d // 50) % len(ARTISTS):][:5] or ARTISTS[:5]
    for _ in range(rnd.choice([1, 1, 2, 3])):  # sessions per day
        hour = rnd.choice([1, 2, 9, 13, 17, 20, 23])
        t = day0 + d * 86400 + hour * 3600 + rnd.randrange(3000)
        loop = rnd.random() < 0.15
        a0 = rnd.choice(era)
        for k in range(rnd.randrange(3, 40)):
            a = a0 if loop or rnd.random() < 0.6 else rnd.choice(ARTISTS)
            title = SONGS[a][0] if loop else rnd.choice(SONGS[a])
            ms = rnd.choice([4000, 20000]) if rnd.random() < 0.12 else rnd.randrange(90000, 240000)
            t += ms // 1000 + rnd.randrange(0, 4)
            tid = TID.setdefault((title, a), "".join(rnd.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") for _ in range(22)))
            plays.append([t, tid if rnd.random() > 0.1 else None, title, a, "Album of " + a, ms, int(ms < 30000), 0, "ios", "ext"])
        if rnd.random() < 0.05:
            t += 3 * 3600                      # a long gap inside the day
backup = {"encore_backup": 1, "exported_at": int(time.time()), "offline": [], "offline_deleted": [], "plays": plays}
s.import_backup(backup)
json.dump(backup, open(os.path.join(work, "backup.json"), "w"))

last = max(p[0] for p in plays)
mid = sorted(p[0] for p in plays)[len(plays) // 2]
year = time.localtime(last).tm_year
day = time.strftime("%Y-%m-%d", time.localtime(mid))
Q = [
    ("/api/play/months", {"n": "14"}),
    ("/api/play/period", {"range": "custom", "from": str(mid - 30 * 86400), "to": str(mid)}),
    ("/api/play/period", {"range": "custom", "from": str(mid - 7 * 86400), "to": str(mid)}),
    ("/api/play/period", {"range": "custom", "from": str(mid - 86400), "to": str(mid)}),
    ("/api/play/race", {"year": str(year)}),
    ("/api/play/race", {"year": str(year - 1)}),
    ("/api/day", {"date": day}),
    ("/api/overview", {"range": "custom", "from": str(mid - 30 * 86400), "to": str(mid)}),
]
out = [{"path": p, "q": q, "r": s.ROUTES[p](dict(q))} for p, q in Q]
json.dump(out, open(os.path.join(work, "expected.json"), "w"))
print("python engine: %d plays, %d answers" % (len(plays), len(out)))

# the Mac engine's cache must be refreshed as soon as a new play arrives
m1 = s.ROUTES["/api/play/months"]({"n": "14"})["months"][-1]
with s.write_lock:
    c = s.db()
    s.insert_play(c, {"ts": m1["to"] - 3600, "track_id": None, "track_name": "Brand New Song", "artist_name": "Brand New Artist", "album_name": None,
                      "ms_played": 200000, "skipped": 0, "shuffle": 0, "platform": "ios", "source": "export"})
    c.commit()
m2 = s.ROUTES["/api/play/months"]({"n": "14"})["months"][-1]
assert m2["streams"] == m1["streams"] + 1, ("cache not refreshed", m1["streams"], m2["streams"])
print("python engine: cache refreshes after new plays arrive")
