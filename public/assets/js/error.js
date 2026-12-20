/* Theme switch for the standalone 404 page. Mirrors the main site's stored preference. */
(function () {
  var root = document.documentElement;
  var key = "gdgc-theme";
  var meta = document.querySelector('meta[name="theme-color"]');
  var switches = document.querySelectorAll("[data-theme-switch]");
  var buttons = document.querySelectorAll("[data-theme-set]");

  function current() {
    return root.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  function paint(theme) {
    var dark = theme === "dark";
    if (dark) root.setAttribute("data-theme", "dark");
    else root.removeAttribute("data-theme");
    if (meta) meta.setAttribute("content", dark ? "#0F100C" : "#F3F0E7");
    for (var i = 0; i < switches.length; i++) {
      switches[i].setAttribute("data-active", current());
    }
    for (var j = 0; j < buttons.length; j++) {
      buttons[j].setAttribute("aria-pressed", buttons[j].getAttribute("data-theme-set") === current() ? "true" : "false");
    }
  }

  paint(current());

  for (var i = 0; i < buttons.length; i++) {
    buttons[i].addEventListener("click", function () {
      var next = this.getAttribute("data-theme-set") === "dark" ? "dark" : "light";
      if (next === current()) return;
      try {
        window.localStorage.setItem(key, next);
      } catch (e) {
        /* storage unavailable */
      }
      paint(next);
    });
  }
})();
