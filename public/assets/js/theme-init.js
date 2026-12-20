/* Runs before first paint: restores the saved theme and flags JS as available.
   Light (the paper edition) is the default. The Light / Dark switch stores
   an explicit choice in localStorage and every page reads it back here. */
(function () {
  var root = document.documentElement;
  root.classList.add("js");
  var saved = null;
  try {
    saved = window.localStorage.getItem("gdgc-theme");
  } catch (e) {
    saved = null;
  }
  if (saved === "dark") root.setAttribute("data-theme", "dark");
  else root.removeAttribute("data-theme");
})();
