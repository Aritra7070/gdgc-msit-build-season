/* Theme toggle for the standalone 404 page. Mirrors the main site's stored preference. */
(function () {
  var root = document.documentElement;
  var key = "gdgc-theme";
  var meta = document.querySelector('meta[name="theme-color"]');
  var buttons = document.querySelectorAll("[data-theme-toggle]");

  function paint(theme) {
    var dark = theme === "dark";
    if (dark) root.setAttribute("data-theme", "dark");
    else root.removeAttribute("data-theme");
    if (meta) meta.setAttribute("content", dark ? "#0F100C" : "#F3F0E7");
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute("aria-pressed", dark ? "true" : "false");
      buttons[i].setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
    }
  }

  function current() {
    return root.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  paint(current());

  for (var i = 0; i < buttons.length; i++) {
    buttons[i].addEventListener("click", function () {
      var next = current() === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem(key, next);
      } catch (e) {
        /* storage unavailable */
      }
      paint(next);
    });
  }
})();
