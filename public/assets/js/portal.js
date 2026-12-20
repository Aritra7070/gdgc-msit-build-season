/* ============================================================
   GDGC MSIT — member portal
   ============================================================ */
(function () {
  "use strict";
  var root = document.documentElement;
  var $ = function (sel, ctx) { return (ctx || document).querySelector(sel); };
  var $$ = function (sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); };

  /* theme */
  var themeMeta = $('meta[name="theme-color"]');
  var themeButtons = $$("[data-theme-set]");
  function paintTheme(theme) {
    var dark = theme === "dark";
    if (dark) root.setAttribute("data-theme", "dark");
    else root.removeAttribute("data-theme");
    if (themeMeta) themeMeta.setAttribute("content", dark ? "#0F100C" : "#F3F0E7");
    var active = dark ? "dark" : "light";
    $$("[data-theme-switch]").forEach(function (sw) { sw.setAttribute("data-active", active); });
    themeButtons.forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-theme-set") === active ? "true" : "false");
    });
  }
  paintTheme(root.getAttribute("data-theme") === "dark" ? "dark" : "light");
  themeButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      var next = btn.getAttribute("data-theme-set") === "dark" ? "dark" : "light";
      if ((root.getAttribute("data-theme") === "dark" ? "dark" : "light") === next) return;
      try { window.localStorage.setItem("gdgc-theme", next); } catch (e) { /* ignore */ }
      paintTheme(next);
    });
  });

  function fmtDate(iso, long) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("en-IN", long ? { day: "numeric", month: "long", year: "numeric" } : { day: "2-digit", month: "short", year: "numeric" });
  }
  function initials(name) {
    return String(name || "")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(function (w) { return w.charAt(0).toUpperCase(); })
      .join("");
  }
  function setText(sel, value) {
    $$(sel).forEach(function (el) { el.textContent = value || "—"; });
  }

  function paint(user) {
    var first = String(user.name || "friend").trim().split(/\s+/)[0];
    $("[data-first-name]").textContent = first;
    setText("[data-name]", user.name);
    setText("[data-initials]", initials(user.name));
    setText("[data-track]", user.track);
    setText("[data-member-id]", user.memberId);
    setText("[data-branch]", user.branch);
    setText("[data-year]", user.year);
    setText("[data-joined]", fmtDate(user.createdAt, false));
    setText("[data-email]", user.email);
    setText("[data-track-detail]", user.track);
    setText("[data-branch-year]", [user.branch, user.year].filter(Boolean).join(" · "));

    var ghRow = $("[data-github-row]");
    var ghLink = $("[data-github]");
    if (user.github && ghLink) {
      ghLink.href = user.github;
      ghLink.textContent = user.github.replace(/^https?:\/\//, "").replace(/\/$/, "");
      ghRow.hidden = false;
    }
    var motRow = $("[data-motivation-row]");
    if (user.motivation) {
      $("[data-motivation]").textContent = user.motivation;
      motRow.hidden = false;
    }
    $("[data-portal-loading]").hidden = true;
    $("[data-portal]").hidden = false;
    document.title = user.name + "’s member card — GDGC MSIT";
  }

  function logout() {
    fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: "{}" })
      .catch(function () { /* ignore */ })
      .finally(function () { window.location.href = "/"; });
  }
  $$("[data-logout]").forEach(function (b) { b.addEventListener("click", logout); });

  fetch("/api/auth/me", { credentials: "same-origin", headers: { "Accept": "application/json" } })
    .then(function (res) {
      if (res.status === 401) {
        window.location.replace("/?auth=login&next=portal");
        return null;
      }
      return res.json();
    })
    .then(function (data) {
      if (!data || !data.ok) return;
      if (data.user.role === "admin") {
        window.location.replace("/admin.html");
        return;
      }
      paint(data.user);
    })
    .catch(function () {
      window.location.replace("/?auth=login&next=portal");
    });
})();
