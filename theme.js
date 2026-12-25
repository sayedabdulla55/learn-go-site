// Runs before the page paints, so the theme never flashes.
(() => {
  // Another website must not show this page inside a frame, where it could
  // trick people into clicking (clickjacking).
  if (window.top !== window.self && location.protocol === "https:") {
    document.documentElement.style.display = "none";
    try { window.top.location = location.href; } catch {}
    return;
  }
  let t = null;
  try { t = localStorage.getItem("theme"); } catch {}
  if (t !== "light" && t !== "dark") t = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.dataset.theme = t;
})();

// Ask for the list of lessons now. local.js picks it up.
window.earlyState = fetch("data/state.json", { cache: "no-cache" });
window.earlyState.catch(() => {});
