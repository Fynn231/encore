# encore

A personal stats.fm that runs on your Mac. It keeps every play in a local SQLite database, pulls new plays from Spotify every 2 minutes, and shows it all in a dashboard.

No dependencies. It only needs the Python 3 that ships with macOS.

## Run it

```bash
python3 server.py            # your real data → http://127.0.0.1:8888
python3 server.py --demo     # made-up demo data, no Spotify needed
```

The first run walks you through setup in the browser:

1. **Create a Spotify app** at <https://developer.spotify.com/dashboard>. Tick *Web API* and add the redirect URI `http://127.0.0.1:8888/callback`. Spotify no longer accepts `localhost`, so use the IP exactly as written.
2. **Paste the Client ID.** No secret is needed, because encore uses PKCE.
3. **Connect.** encore then syncs in the background for as long as it's running.

Spotify requires the owner of a development-mode app to have Premium.

## Your whole history

The live API only shows your last 50 plays. To get everything since you made your account:

1. Go to <https://www.spotify.com/account/privacy/> and request **Extended streaming history**. It arrives by email, usually in 2–4 weeks.
2. Drag the `.zip` onto the dashboard, or run:
   ```bash
   python3 server.py import ~/Downloads/my_spotify_data.zip
   ```

Imports are de-duplicated, so importing the same file twice is safe. When an export play overlaps a play that live sync already saved, the export version replaces it, because exports include exact listening time, skips, shuffle and device. The older "Account data" `StreamingHistory_music_*.json` files work too.

IP addresses and private-session flags in the export are **never stored**.

## Apple Music history

encore also imports Apple Music listening. At https://privacy.apple.com, request **Apple Media Services information**, then drop the downloaded zip in as-is (it's a zip inside a zip, which encore opens itself). It reads `Apple Music Play Activity.csv` (every play, with skips) and falls back to `Play History Daily Tracks.csv` (daily totals) in simpler exports. Missing artist names are filled in from the library file in the same download. Plays without a Spotify ID get covers from Apple's public catalogue search, used only when both artist and title match.

## Keep it always on

```bash
./autostart.sh on    # start now and at every login (launchd)
./autostart.sh off   # undo
```

If your Mac is asleep or off for more than about 2 hours of nonstop listening (about 50 songs), the plays from that gap are lost from live sync. Your next export fills them back in.

## What's in the dashboard

- **Now playing**: a live progress bar, and the page takes its color from the album art
- **Time ranges**: 24h, 7 days, 4 weeks, 6 months, year, lifetime, or any single year, with change vs the previous period
- **Top artists, tracks and albums**: sort by streams or minutes, with ▲▼ rank changes
- **Listening over time**, a **weekday × hour heatmap**, and a **daily calendar** for any year
- **Insights**: discoveries, songs on repeat, forgotten favorites, ride-or-die artists, skip habits, devices
- **Artist and track pages**: the date you first heard them, lifetime totals, history chart
- **⌘K search** across everything you've ever played

## Play mode

Click **▶ Play** at the top of the dashboard. Play mode has its own sound (needle drops, vinyl crackle, reveal chords), all synthesized in the browser; use the ♪ button to mute.

- **New Releases**: every day you listen becomes a 7-inch **Single** (A-side, B-side, the day in grooves, the song you signed off with). Every week becomes an **EP**, and every month an **LP** (Liner Notes for that month). **On this day** shows what you played on today's date in earlier years. The newest ones also appear on the dashboard under *Fresh pressings*.

- **Liner Notes**: any period as a vinyl record. It plays as a story: runtime counted in LPs, Side A Track 1, a liner-notes credits list, a "recorded at" listening clock, new signings, and a hidden track. It ends with a front and back cover you can save as PNGs.
- **Discography**: your history split into eras automatically, shelved as albums. Any era can be played as Liner Notes.
- **Head to Head**: which of two songs or artists got more of your plays. Pick with the crossfader, 3 lives, and pairs get closer as your streak grows.
- **Time Machine**: drag a needle across your listening history to the day you first heard a song, then see exactly when and what you played right before it.
- **Split Single**: send a friend your listening code (a link). When they open it with their own listening loaded, you both get a two-sided record of how in sync your taste is, the artists you share, and who could put whom onto what. The code holds only your name, top artists, top songs and listener traits. It rides in the link's `#` part, which is never sent to the website.
- **Listener Card**: a collectible card with your archetype, rarity, a shape built from six listening traits, and your signature move. Saves as a PNG.

A "stream" means 30+ seconds of play, the same rule Spotify and stats.fm use.

## Friends version (runs entirely in the browser)

The `static/` folder also works by itself on any static web host. When it can't find an encore server, it switches to **on-device mode**:

- Friends drop in their own `my_spotify_data.zip`. It's unzipped and analysed in their browser and stored in that browser (IndexedDB). **Nothing is uploaded anywhere.**
- The dashboard and Play mode all work. Album art comes from Spotify's public embed lookup, using only track IDs.
- There's a demo mode for friends still waiting on their export, a "name on your covers" setting, and "Delete my data from this device" in the menu.
- They can add it to their home screen like an app, and it works offline.
- **ListenBrainz sync (free, no user limit)**: a friend makes a free ListenBrainz account and connects Spotify there (*Connect services → Spotify*). ListenBrainz records their plays around the clock, and encore downloads their full ListenBrainz history once, then new plays each time it's opened. It reads ListenBrainz's public API in the browser, so there's no server. Downloads resume if interrupted, and ListenBrainz plays line up exactly with Spotify-synced plays and exports, so nothing is double counted.
- **Invite-only Spotify connect**: friends you add in your Spotify developer dashboard can log in from the site. They see Spotify's top artists and tracks for them straight away, and their recent plays are saved each time they open encore. Their export adds the full history later and replaces the overlapping live plays. To enable it, in your Spotify app's settings add the Redirect URI `https://fynn231.github.io/encore/`, and under **User Management** add each friend's name and Spotify email (Spotify caps unapproved apps at a handful of users).

To try it locally: `python3 -m http.server 8000 --directory static`, then open http://127.0.0.1:8000.

## Publishing updates

Commit, then run `./publish.sh`. It pushes `static/` to the `gh-pages` branch, and the site updates in about a minute.

## Files

```
server.py      backend: OAuth, sync loop, import, analytics API
static/        dashboard + Play mode (plain HTML/CSS/JS); local.js = on-device engine for the friends version
data/          your database & tokens. Keep this private.
```
