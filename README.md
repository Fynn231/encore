# encore

Your listening history, all of it: stats, stories and games, in two versions that share the same code.

- **Mac version**: runs on your Mac (`server.py`), syncs from Spotify every 2 minutes, and keeps everything in a local database. Open http://127.0.0.1:8888.
- **Friends version**: https://encore.fynn231.workers.dev. Runs entirely in each person's browser, and their data never leaves their device. It's installable like an app. See [SHARING.md](SHARING.md) for how to give it to friends.

No dependencies: the Mac side is Python 3's standard library and the page is plain HTML/CSS/JS.

## Mac version

```bash
python3 server.py            # your real data → http://127.0.0.1:8888
python3 server.py --demo     # made-up demo data on a separate database
./autostart.sh on            # keep it running at login (./autostart.sh off to undo)
```

Spotify setup (first run walks you through it): create an app at <https://developer.spotify.com/dashboard>, add the Redirect URI `http://127.0.0.1:8888/callback`, paste the Client ID. Spotify requires the app owner to have Premium.

Spotify's live feed only covers your last 50 plays, so encore only sees what happens while it's running. Two ways to fill the gaps:
- **Your Spotify export** (everything since day one): request **Extended streaming history** at <https://www.spotify.com/account/privacy/>, then drag the zip onto the dashboard or run `python3 server.py import ~/Downloads/my_spotify_data.zip`.
- **ListenBrainz** (optional, ongoing): connect Spotify to a free ListenBrainz account, then *menu → Connect ListenBrainz*. It keeps collecting the plays Spotify reports while your Mac is off, and encore pulls them in every 10 minutes.

Spotify's live feed doesn't reliably include **offline listening**. The *Going offline* button logs the time (not the songs): it counts in minutes, charts and streaks, minus any plays encore does have for that window, until a Spotify export covers it. Play mode's Singles and EPs don't include it.

## What's in it

**About page** (`about.html`, in the menu): the name, the mission (a daily wrap for music lovers) and the trademark features.

**Dashboard**: a written read of the vibe for any range (what stood out, what's rising, comebacks, sessions), each month's mood and what's changing month to month; tap any square on the calendar to open that day (every play, hour by hour); now playing, any time range (including a *Wrapped* window, Jan 1 to Nov 15), top artists, tracks and albums, listening over time, a weekday × hour heatmap, a daily calendar, insights (discoveries, on repeat, forgotten favourites, ride-or-die artists, skip habits, devices), artist and track pages, ⌘K search, and *Fresh pressings* (today's Single, this week's EP, On this day).

**Play** (▶ at the top), with its own sound (♪ to mute):
- **The Box Set**: a whole year as a story (number one every month, song, artist and album of the year, biggest obsession, longest day, best finds, eras), ending in a poster to share.
- **Records to Go**: save an era, a month, a year's hits or your forgotten favourites as a private Spotify playlist.
- **Chart Race**: your top artists climbing week by week, saved as a video.
- **New Releases**: every day is a 7-inch **Single**, every week an **EP**, and every month an **LP**. There's also **On this day**.
- **Liner Notes**: any period pressed to vinyl, as a story, ending with front and back covers to save.
- **Discography**: your listening eras, shelved as albums.
- **Head to Head**: which of two songs or artists you played more, on a crossfader.
- **Time Machine**: drag the needle to when you first heard a song.
- **Listener Card**: a collectible card with your archetype, rarity and signature move.
- **Underground Index**: how mainstream or deep your favourites are (MusicBrainz + ListenBrainz listener counts).
- **Split Single**: send a friend a link and see how in sync your taste is.

## Data sources

| Source | Gives you | Notes |
|---|---|---|
| Spotify export (Extended streaming history) | Every play since your account began, with exact listening time, skips, shuffle and device | Takes up to 30 days to arrive |
| Spotify "Account data" export | About a year, minute precision | Merged with the extended history without duplicates |
| Apple Music (privacy.apple.com → Apple Media Services information) | Every play with skips, or daily totals in simpler exports | Drop the zip in as-is |
| Spotify live connect | Recent plays and Spotify's own top lists | Mac: you. Friends version: up to 5 invited people |
| ListenBrainz | Plays Spotify reports, collected even when encore is closed; free, no cap | Profiles are public on ListenBrainz |
| encore backup (*menu → Back up my data*) | Moves your plays between devices and versions | Keeps each play's source |

Overlaps are matched one play to one play, so looped songs are never collapsed: live and ListenBrainz plays by exact time, and Account data plays by the minute they ended in. A song is identified by title and artist (ignoring capitals, "(feat. …)" and which release it came from), because some sources have no Spotify IDs. A "stream" is 30+ seconds, the same rule Spotify and stats.fm use.

## Privacy and security

- The Mac version only listens on 127.0.0.1. It refuses requests addressed to other host names (blocking DNS rebinding) and cross-site POSTs, and sends standard security headers.
- The friends version has no server. Data lives in that browser (IndexedDB). A strict content security policy allows only encore's own scripts, and connections only to Spotify, ListenBrainz, MusicBrainz and Apple's catalogue search. Split Single codes travel in the link's `#` part (never sent to any server) and are strictly validated.
- IP addresses and private-session flags in Spotify exports are never stored.
- Lookups send only artist and song names (MusicBrainz, Apple's catalogue search) or Spotify track IDs (Spotify's public embed info, for covers).

## Device sync

Optional, encrypted sync between your own devices, through a small relay you host for free. See [sync/README.md](sync/README.md).

## Publishing the friends version

Commit, then `./publish.sh` (needs `npx wrangler login`). It deploys `static/` to Cloudflare at its own address, so no other site shares its browser storage, and installed copies refresh themselves on next open. The old GitHub Pages address forwards there.

## Files

```
server.py      Mac version: Spotify OAuth + sync loop, imports, ListenBrainz, analytics API
static/        the app (dashboard + Play); runs on the Mac server or by itself as the friends version
  local.js     on-device engine for the friends version (imports, storage, analytics, syncing)
  play.js      Play mode
data/          your database and tokens (never committed)
```
