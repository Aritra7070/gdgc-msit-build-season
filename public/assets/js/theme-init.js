/* Runs before first paint: restores the saved theme and flags JS as available. */
(function () {
  var root = document.documentElement;
  root.classList.add("js");
  var saved = null;
  try {
    saved = window.localStorage.getItem("gdgc-theme");
  } catch (e) {
    saved = null;
  }
  var prefersDark =
    window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  var theme = saved === "dark" || saved === "light" ? saved : prefersDark ? "dark" : "light";
  if (theme === "dark") root.setAttribute("data-theme", "dark");
  else root.removeAttribute("data-theme");
})();
