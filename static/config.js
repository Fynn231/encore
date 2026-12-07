// Public settings for the friends version. A Spotify Client ID is not a secret (it appears in every login link).
// Refuse to run inside another site's frame (clickjacking protection; GitHub Pages can't send a header for this).
if (window.top !== window.self) { document.documentElement.innerHTML = ""; throw new Error("encore can't run inside a frame"); }
window.ENCORE_CONFIG = { spotifyClientId: "576cdef070034e91a62e9193bd284a63", publicUrl: "https://encore.fynn231.workers.dev/", syncUrl: "https://encore-sync.fynn231.workers.dev" };
