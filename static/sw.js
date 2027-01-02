// encore offline cache: always revalidate with the server when online (GitHub Pages lets browsers cache files
// for 10 minutes, which would mix old and new files right after an update); cached copy when offline.
const CACHE = "encore-v66";
const FILES = ["./", "about", "app.css", "play.css", "theme.css", "theme.js", "config.js", "local.js", "vibes.js", "app.js", "play.js", "battle.js", "covers.js", "trivia.js", "sync.js", "season.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-180.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;  // album art & Spotify lookups go straight to the network
  const saved = () => caches.match(e.request).then((m) => m || caches.match("./"));
  const net = fetch(e.request, { cache: "no-cache" }).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; });
  // no signal: saved copy straight away; weak signal: saved copy after 5 seconds instead of hanging
  e.respondWith(Promise.race([net, new Promise((ok, no) => setTimeout(() => no(new Error("slow")), 5000))]).catch(saved));
});
