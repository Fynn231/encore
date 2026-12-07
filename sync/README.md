# encore sync

Keeps your devices showing the same history. Devices encrypt everything with a key derived from your sync code before
uploading; the relay stores only ciphertext (one blob per month of listening) and never sees the key. Anyone with your
sync code can read your history, so treat it like a password. Losing it loses nothing: your devices keep their data.

## Put the relay online (once, free Cloudflare account)

Run these inside this folder (`sync/`):

```bash
npx wrangler login                 # opens Cloudflare in your browser; you click Allow
npx wrangler d1 create encore-sync # copy the database_id it prints into wrangler.toml
npx wrangler deploy                # prints the relay's address
cd .. && python3 sync/setup.py https://encore-sync.<you>.workers.dev
git commit -am "Turn on device sync" && ./publish.sh
```

`npx` downloads Cloudflare's tool the first time. The relay accepts up to 25 sync spaces (`MAX_SPACES`), each up to 60 MB.

## Test locally

`node sync/local-relay.mjs 8790 http://localhost:8897` runs the same worker against an in-memory database.

## Limits

- A phone or laptop syncs when encore is open (on open, then every 10 minutes). The Mac version also syncs every 10
  minutes with the dashboard closed, if Node 20+ is installed (`mac-sync.js`; the code is kept in `data/config.json`).
- Spotify logins aren't synced.
- Deleting data on one device doesn't delete it elsewhere (removed offline sessions are the exception).
