# Releasing encore

## Before publishing
1. `tests/run.sh` checks syntax, the vibe write-ups, and that the Mac engine (`server.py`) and the
   website engine (`static/local.js`) give the same answers on a made-up history. `publish.sh` runs it
   first and stops if anything fails.
2. Bump the cache name in `static/sw.js` (`encore-vNN`) whenever a file in `static/` changes, or phones
   keep the old version.
3. Restart the Mac app: `launchctl kickstart -k gui/$(id -u)/local.encore`

## Publish
`./publish.sh`: pushes to GitHub, updates the old GitHub Pages copy (which only forwards people), and
deploys https://encore.fynn231.workers.dev with Cloudflare.

## After publishing (smoke test)
- `curl -s https://encore.fynn231.workers.dev/sw.js | grep encore-v` shows the new cache name.
- Open the site: the dashboard loads with no console errors, Play opens, and the Chart Race runs.

## Rollback
The site is a static copy of `static/`, so rolling back means redeploying an older commit:
```
git revert <bad commit>      # or: git checkout <good commit> -- static server.py
./publish.sh
launchctl kickstart -k gui/$(id -u)/local.encore
```
Cloudflare also keeps earlier deploys: `cd web && npx wrangler@4 rollback` switches back to the previous one
in seconds without a new build (the GitHub copy then differs until you also revert).

## Recurring problems and fixes
- **Wrangler login times out** when run by an agent: sign in with limited scopes
  (`account:read user:read workers:write workers_scripts:write d1:write`).
- **A publish fails with a DNS error**: it's transient; run `./publish.sh` again.
- **Website crashes with "Cannot access 'R' before initialization"**: endpoints in `local.js` must be added
  after `const R = {}`. `tests/run.sh` catches this.
- **Numbers look stale for a minute**: both engines cache heavy answers until the data changes, or for one
  minute for ranges that end "now". New data clears the cache; check `data_version()` (Mac) or `touch()`
  (website) if a new kind of change doesn't.
