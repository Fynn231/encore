/* Applies the saved colour theme before the page paints (loaded in <head>). */
(function () {
  const THEMES = [["lime", "Lime", "#c6f432"], ["violet", "Violet", "#9d8cff"], ["rose", "Rose", "#ff5d8f"], ["ice", "Ice", "#4cc9ff"], ["ember", "Ember", "#ff7a45"]];
  const bg = { lime: "#07090d", violet: "#090812", rose: "#0c0709", ice: "#060a0f", ember: "#0a0a0d" };
  const get = () => { let t = null; try { t = localStorage.getItem("encoreTheme"); } catch {} return THEMES.some((x) => x[0] === t) ? t : "lime"; };
  const apply = (t) => {
    document.documentElement.dataset.theme = t;
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.content = bg[t];
    document.dispatchEvent(new CustomEvent("encore:theme", { detail: t }));
  };
  window.EncoreTheme = { list: THEMES, get, set(t) { try { localStorage.setItem("encoreTheme", t); } catch {} apply(t); } };
  document.documentElement.dataset.theme = get();
  document.addEventListener("DOMContentLoaded", () => apply(get()));
})();
