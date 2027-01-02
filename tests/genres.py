"""Genres: MusicBrainz-sourced, inferred from shared songs and listening sessions, and set by hand (Mac engine).
Usage: python3 -I tests/genres.py <empty work folder>"""
import json, os, shutil, sys
work = os.path.abspath(sys.argv[1])
shutil.copy(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server.py"), work)
sys.path.insert(0, work)
sys.argv = ["server.py"]
import server as s  # noqa: E402
s.init_db()
c = s.db()
T = int(s.time.time()) - 5 * 86400
def add(ts, title, artist, tid, ms=200000):
    s.insert_play(c, {"ts": ts, "track_id": tid, "track_name": title, "artist_name": artist, "album_name": "A", "ms_played": ms, "source": "api"})
assert s.family_of("chicago drill") == "Hip-hop / Rap" and s.family_of("contemporary r&b") == "R&B / Soul" and s.family_of("k-pop") == "K-pop / J-pop / World" and s.family_of("dance-pop") == "Pop"
# A is hip hop, B is rock (both known); Small X shares a song with A; Small Y is always played right after B; Lone has no links
for i in range(5): add(T + i * 1000, "Collab", "A", "c1")
for i in range(7): add(T + 10000 + i * 2000, "Rock song", "B", "b%d" % i); add(T + 10000 + i * 2000 + 300, "Y song", "Small Y", "y%d" % i)
for i in range(3): add(T + 40000 + i * 3000, "Lone song", "Lone", "l%d" % i)
c.execute("INSERT INTO tracks(id, artists, fetched) VALUES('c1', ?, 0)", (json.dumps(["A", "Small X"]),))
add(T + 90000, "X solo", "Small X", "x1")
c.commit()
s.genre_save("A", [["hip hop", 4], ["r&b", 1]], "mb")
s.genre_save("B", [["indie rock", 3]], "mb")
assert s.artist_genres("A")[1] == "mb"
x = s.artist_genres("Small X"); assert x and x[1] == "inferred" and max(x[0], key=x[0].get) == "hip hop", x          # shared a song with A
y = s.artist_genres("Small Y"); assert y and y[1] == "inferred" and list(y[0]) == ["indie rock"], y                    # played next to B
assert s.artist_genres("Lone") is None, "no links, no guess"
g = s.api_genres({"range": "all"})
fams = {f["name"]: f for f in g["families"]}
assert "Hip-hop / Rap" in fams and "Rock / Alternative" in fams, list(fams)
cov = g["coverage"]; assert cov["unknown"] > 0 and cov["inferred"] > 0 and cov["mb"] > 0 and abs(sum(cov.values()) - 1) < 0.01, cov
# by hand wins over everything, and can be removed again
s.genre_change({"artist": "Small X", "genres": ["Country", "folk", "country"]})
assert s.artist_genres("Small X")[1] == "manual" and sorted(s.artist_genres("Small X")[0]) == ["country", "folk"]
assert s.api_artist({"name": "Small X", "range": "all"})["genre"] == {"genres": ["country", "folk"], "src": "manual"}
s.genre_change({"artist": "Small X", "genres": []})
assert s.artist_genres("Small X")[1] == "inferred"
print("genres ok")
