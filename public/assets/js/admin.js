/* ============================================================
   GDGC MSIT — organizer console
   Sign-in, roster summary, filterable member list, profile sheet.
   ============================================================ */
(function () {
  "use strict";

  var root = document.documentElement;
  var $ = function (sel, ctx) { return (ctx || document).querySelector(sel); };
  var $$ = function (sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); };

  var TRACKS = [
    "Web Development",
    "AI & Machine Learning",
    "Android Development",
    "Cloud & DevOps",
    "UI/UX Design",
    "Open Source",
  ];
  var YEARS = ["1st Year", "2nd Year", "3rd Year", "4th Year"];
  var reduceMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  /* ---------------------------------------------------------- theme */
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

  /* ---------------------------------------------------------- helpers */
  function fmtNumber(n) {
    return (Number(n) || 0).toLocaleString("en-IN");
  }
  function fmtDate(iso, withTime) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "—";
    var date = d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
    if (!withTime) return date;
    return date + ", " + d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  }
  function initials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    return parts.slice(0, 2).map(function (w) { return w.charAt(0).toUpperCase(); }).join("");
  }
  function setText(sel, value) {
    $$(sel).forEach(function (el) { el.textContent = value; });
  }
  function make(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }
  function svgIcon(paths, size) {
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("width", String(size || 15));
    svg.setAttribute("height", String(size || 15));
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    paths.forEach(function (d) {
      var p = document.createElementNS(NS, "path");
      p.setAttribute("d", d);
      svg.appendChild(p);
    });
    return svg;
  }

  function api(path, options) {
    options = options || {};
    var init = {
      method: options.method || "GET",
      credentials: "same-origin",
      headers: { "Accept": "application/json" },
    };
    if (options.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    return fetch(path, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        if (!res.ok || !data || !data.ok) {
          var err = new Error((data && data.error && data.error.message) || "Something went wrong. Please try again.");
          err.status = res.status;
          err.code = data && data.error && data.error.code;
          err.fields = data && data.error && data.error.fields;
          throw err;
        }
        return data;
      });
    });
  }

  /* ---------------------------------------------------------- toast */
  var toastEl = $("[data-toast]");
  var toastTimer = null;
  function toast(message, tone) {
    if (!toastEl) return;
    toastEl.textContent = message;
    if (tone) toastEl.setAttribute("data-tone", tone);
    else toastEl.removeAttribute("data-tone");
    toastEl.classList.add("is-visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { toastEl.classList.remove("is-visible"); }, 3200);
  }

  /* ---------------------------------------------------------- element refs */
  var viewLogin = $("[data-view-login]");
  var viewApp = $("[data-view-app]");
  var boot = $("[data-boot]");
  var appOnly = $$("[data-app-only]");
  var loginForm = $("[data-login-form]");
  var loginEmail = $("#admin-email");
  var loginPassword = $("#admin-password");
  var loginSubmit = $("[data-login-submit]");
  var submitLabel = $("[data-submit-label]");
  var loginErrorBox = $("[data-login-error]");
  var passwordToggle = $("[data-password-toggle]");

  var searchInput = $("[data-search]");
  var trackSelect = $("[data-filter-track]");
  var yearSelect = $("[data-filter-year]");
  var limitSelect = $("[data-limit]");
  var resetBtn = $("[data-reset]");
  var refreshBtn = $("[data-refresh]");
  var exportLink = $("[data-export]");
  var rosterPanel = $("[data-roster]");
  var rosterBody = $("[data-roster-body]");
  var emptyBox = $("[data-empty]");
  var errorBox = $("[data-roster-error]");
  var pager = $("[data-pager]");

  var memberDialog = $("[data-member-dialog]");
  var currentMember = null;

  var state = {
    view: "boot",
    user: null,
    page: 1,
    limit: 25,
    pages: 1,
    total: 0,
    q: "",
    track: "",
    year: "",
    members: [],
    loadedOnce: false,
    memberSeq: 0,
    overviewSeq: 0,
  };

  /* ---------------------------------------------------------- view switching */
  function finishBoot() {
    if (!boot || boot.hidden) return;
    boot.classList.add("is-out");
    window.setTimeout(function () { boot.hidden = true; }, 320);
  }

  function showLogin(message) {
    state.view = "login";
    state.user = null;
    viewLogin.hidden = false;
    viewApp.hidden = true;
    appOnly.forEach(function (el) { el.hidden = true; });
    document.title = "Organizer sign-in — GDGC MSIT";
    if (message) showLoginError(message);
    else hideLoginError();
    finishBoot();
  }

  function showApp(user) {
    state.view = "app";
    state.user = user;
    viewLogin.hidden = true;
    viewApp.hidden = false;
    appOnly.forEach(function (el) { el.hidden = false; });
    setText("[data-admin-email]", user.email || "—");
    setText("[data-admin-initials]", initials(user.name || "Organizer Console"));
    document.title = "Organizer console — GDGC MSIT";
    resetRosterUI();
    finishBoot();
    loadDashboard();
  }

  function handleAuthFailure(err) {
    if (!err || err.status !== 401 || state.view !== "app") return false;
    resetLoginForm();
    resetRosterUI();
    showLogin("Your session has ended. Sign in again to continue.");
    toast("Session ended. Sign in again.", "error");
    return true;
  }

  /* ---------------------------------------------------------- sign-in form */
  function setFieldError(name, message) {
    var field = $('.login-form [data-field="' + name + '"]');
    if (!field) return;
    var input = $("input", field);
    var error = $('[data-error-for="' + name + '"]', field);
    if (message) {
      field.classList.add("has-error");
      if (input) input.setAttribute("aria-invalid", "true");
      if (error) { error.textContent = message; error.hidden = false; }
    } else {
      field.classList.remove("has-error");
      if (input) input.removeAttribute("aria-invalid");
      if (error) { error.textContent = ""; error.hidden = true; }
    }
  }
  function showLoginError(message) {
    if (!loginErrorBox) return;
    loginErrorBox.textContent = message;
    loginErrorBox.hidden = false;
  }
  function hideLoginError() {
    if (!loginErrorBox) return;
    loginErrorBox.textContent = "";
    loginErrorBox.hidden = true;
  }
  function setLoginLoading(on) {
    if (!loginSubmit) return;
    loginSubmit.disabled = on;
    loginSubmit.classList.toggle("btn-loading", on);
    if (submitLabel) submitLabel.textContent = on ? "Signing in…" : "Enter the console";
  }
  function setPasswordVisible(show) {
    if (!loginPassword || !passwordToggle) return;
    loginPassword.type = show ? "text" : "password";
    passwordToggle.setAttribute("aria-pressed", show ? "true" : "false");
    passwordToggle.setAttribute("aria-label", show ? "Hide password" : "Show password");
    passwordToggle.classList.toggle("is-on", show);
  }
  function resetLoginForm() {
    if (!loginForm) return;
    loginForm.reset();
    setFieldError("email", "");
    setFieldError("password", "");
    hideLoginError();
    setPasswordVisible(false);
    setLoginLoading(false);
  }

  if (loginForm) {
    $$("input", loginForm).forEach(function (input) {
      input.addEventListener("input", function () {
        var field = input.closest("[data-field]");
        if (field) setFieldError(field.getAttribute("data-field"), "");
      });
    });

    loginForm.addEventListener("submit", function (event) {
      event.preventDefault();
      hideLoginError();
      setFieldError("email", "");
      setFieldError("password", "");

      var email = loginEmail.value.trim();
      var password = loginPassword.value;
      var valid = true;
      if (!email) {
        setFieldError("email", "Enter your organizer email.");
        valid = false;
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        setFieldError("email", "That email address doesn’t look right.");
        valid = false;
      }
      if (!password) {
        setFieldError("password", "Enter your password.");
        valid = false;
      }
      if (!valid) {
        var firstInvalid = $(".login-form .has-error input");
        if (firstInvalid) firstInvalid.focus();
        return;
      }

      setLoginLoading(true);
      api("/api/admin/login", { method: "POST", body: { email: email, password: password } })
        .then(function (data) {
          loginForm.reset();
          setFieldError("email", "");
          setFieldError("password", "");
          setPasswordVisible(false);
          showApp(data.user);
          toast("Welcome back, organizer.");
        })
        .catch(function (err) {
          if (err.fields) {
            ["email", "password"].forEach(function (key) {
              if (err.fields[key]) setFieldError(key, err.fields[key]);
            });
          }
          showLoginError(err.message || "Sign-in failed. Please try again.");
          loginPassword.focus();
          loginPassword.select();
        })
        .finally(function () {
          setLoginLoading(false);
        });
    });
  }

  if (passwordToggle) {
    passwordToggle.addEventListener("click", function () {
      var show = loginPassword.type === "password";
      setPasswordVisible(show);
      loginPassword.focus();
    });
  }

  $$("[data-logout]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      if (btn.disabled) return;
      btn.disabled = true;
      api("/api/admin/logout", { method: "POST", body: {} })
        .catch(function () { /* the local session is cleared regardless */ })
        .then(function () {
          btn.disabled = false;
          resetLoginForm();
          resetRosterUI();
          showLogin();
          toast("Signed out.");
        });
    });
  });

  /* ---------------------------------------------------------- overview */
  function loadOverview() {
    var seq = ++state.overviewSeq;
    return api("/api/admin/overview")
      .then(function (data) {
        if (seq !== state.overviewSeq) return false;
        paintOverview(data.stats || {});
        return true;
      })
      .catch(function (err) {
        if (seq !== state.overviewSeq) return false;
        if (handleAuthFailure(err)) return false;
        toast(err.message || "Could not update the summary.", "error");
        return false;
      });
  }

  function animateNumber(el, target) {
    if (!el) return;
    target = Number(target) || 0;
    var from = Number(el.getAttribute("data-value"));
    if (isNaN(from)) from = 0;
    el.setAttribute("data-value", String(target));
    if (el._raf) { window.cancelAnimationFrame(el._raf); el._raf = null; }
    if (reduceMotion || from === target) {
      el.textContent = fmtNumber(target);
      return;
    }
    var duration = 520;
    var start = null;
    function step(ts) {
      if (start === null) start = ts;
      var t = Math.min(1, (ts - start) / duration);
      var eased = 1 - Math.pow(1 - t, 3);
      el.textContent = fmtNumber(Math.round(from + (target - from) * eased));
      if (t < 1) el._raf = window.requestAnimationFrame(step);
      else { el.textContent = fmtNumber(target); el._raf = null; }
    }
    el._raf = window.requestAnimationFrame(step);
  }

  function paintOverview(stats) {
    var total = Number(stats.total) || 0;
    var week = Number(stats.week) || 0;
    var trackRows = stats.tracks || [];
    var yearRows = stats.years || [];
    var branchRows = stats.branches || [];
    var tracksIn = trackRows.filter(function (r) { return r.label !== "Not set" && Number(r.count) > 0; }).length;
    var branchesIn = branchRows.filter(function (r) { return r.label !== "Not set" && Number(r.count) > 0; }).length;

    animateNumber($('[data-stat="total"]'), total);
    animateNumber($('[data-stat="week"]'), week);
    animateNumber($('[data-stat="tracks"]'), tracksIn);
    animateNumber($('[data-stat="branches"]'), branchesIn);

    paintTrackBars(trackRows, total);
    paintYears(yearRows);
    paintBranches(branchRows);
  }

  function paintTrackBars(rows, total) {
    var host = $("[data-track-bars]");
    if (!host) return;
    host.textContent = "";
    var counts = {};
    rows.forEach(function (r) { counts[r.label] = Number(r.count) || 0; });
    var max = 0;
    TRACKS.forEach(function (name) { if ((counts[name] || 0) > max) max = counts[name]; });

    TRACKS.forEach(function (name, index) {
      var count = counts[name] || 0;
      var pct = total > 0 ? Math.round((count / total) * 100) : 0;
      var width = max > 0 && count > 0 ? Math.max(4, Math.round((count / max) * 100)) : 0;

      var btn = make("button", "dist-row dist-accent-" + index + (count === 0 ? " is-zero" : "") + (state.track === name ? " is-active" : ""));
      btn.type = "button";
      btn.setAttribute("data-track", name);
      btn.setAttribute("aria-pressed", state.track === name ? "true" : "false");
      btn.setAttribute("aria-label", "Filter roster by " + name + " — " + count + (count === 1 ? " member" : " members"));

      var nameEl = make("span", "dist-name");
      nameEl.appendChild(make("span", "dist-name-text", name));

      var trackEl = make("span", "dist-track");
      var fill = make("span", "dist-fill");
      trackEl.appendChild(fill);

      var meta = make("span", "dist-meta");
      meta.appendChild(make("span", "dist-count", fmtNumber(count)));
      meta.appendChild(make("span", "dist-pct", pct + "%"));

      btn.appendChild(nameEl);
      btn.appendChild(trackEl);
      btn.appendChild(meta);
      btn.addEventListener("click", function () {
        setTrackFilter(state.track === name ? "" : name);
      });
      host.appendChild(btn);

      window.requestAnimationFrame(function () {
        window.requestAnimationFrame(function () { fill.style.width = width + "%"; });
      });
    });
  }

  function paintYears(rows) {
    var host = $("[data-year-list]");
    if (!host) return;
    host.textContent = "";
    var counts = {};
    rows.forEach(function (r) { counts[r.label] = Number(r.count) || 0; });
    YEARS.forEach(function (year) {
      var count = counts[year] || 0;
      var btn = make("button", "year-row" + (count === 0 ? " is-zero" : "") + (state.year === year ? " is-active" : ""));
      btn.type = "button";
      btn.setAttribute("data-year", year);
      btn.setAttribute("aria-pressed", state.year === year ? "true" : "false");
      btn.setAttribute("aria-label", "Filter roster by " + year + " — " + count + (count === 1 ? " member" : " members"));
      btn.appendChild(make("span", "year-name", year));
      var leader = make("span", "year-leader");
      leader.setAttribute("aria-hidden", "true");
      btn.appendChild(leader);
      btn.appendChild(make("span", "year-count", fmtNumber(count)));
      btn.addEventListener("click", function () {
        setYearFilter(state.year === year ? "" : year);
      });
      host.appendChild(btn);
    });
  }

  function paintBranches(rows) {
    var host = $("[data-branch-chips]");
    if (!host) return;
    host.textContent = "";
    if (!rows.length) {
      host.appendChild(make("span", "panel-empty", "No branches represented yet."));
      return;
    }
    rows.forEach(function (row) {
      var chip = make("span", "branch-chip");
      chip.appendChild(document.createTextNode(row.label));
      chip.appendChild(make("b", "", fmtNumber(row.count)));
      host.appendChild(chip);
    });
  }

  function syncFilterControls() {
    $$(".dist-row").forEach(function (btn) {
      var active = btn.getAttribute("data-track") === state.track;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
    $$(".year-row").forEach(function (btn) {
      var active = btn.getAttribute("data-year") === state.year;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  /* ---------------------------------------------------------- roster */
  function loadMembers() {
    var seq = ++state.memberSeq;
    setRosterLoading(true);

    var params = new URLSearchParams();
    params.set("page", String(state.page));
    params.set("limit", String(state.limit));
    if (state.q) params.set("q", state.q);
    if (state.track) params.set("track", state.track);
    if (state.year) params.set("year", state.year);

    return api("/api/admin/members?" + params.toString())
      .then(function (data) {
        if (seq !== state.memberSeq) return false;
        state.members = Array.isArray(data.members) ? data.members : [];
        state.total = Number(data.total) || 0;
        state.page = Number(data.page) || 1;
        state.pages = Math.max(1, Number(data.pages) || 1);
        state.limit = Number(data.limit) || state.limit;
        state.loadedOnce = true;
        errorBox.hidden = true;
        renderMembers();
        return true;
      })
      .catch(function (err) {
        if (seq !== state.memberSeq) return false;
        if (handleAuthFailure(err)) return false;
        renderRosterError(err.message || "Something went wrong while reading the member list.");
        return false;
      })
      .finally(function () {
        if (seq === state.memberSeq) setRosterLoading(false);
      });
  }

  function setRosterLoading(on) {
    if (!rosterPanel) return;
    rosterPanel.classList.toggle("is-loading", on);
    rosterPanel.setAttribute("aria-busy", on ? "true" : "false");
    var sync = $("[data-sync]");
    if (sync) sync.hidden = !on;
  }

  function renderMembers() {
    rosterBody.textContent = "";
    var hasFilters = !!(state.q || state.track || state.year);
    var countEl = $("[data-results-count]");
    var rangeEl = $("[data-results-range]");

    if (!state.members.length) {
      emptyBox.hidden = false;
      setText("[data-empty-title]", hasFilters ? "No one matches those filters." : "No members to show yet.");
      setText(
        "[data-empty-text]",
        hasFilters
          ? "Try a different name, email, track or year — or clear the filters to see everyone."
          : "As soon as someone registers through the site, they will appear here.",
      );
      $("[data-empty-reset]").hidden = !hasFilters;
      countEl.textContent = hasFilters ? "No matches" : "Roster is empty";
      rangeEl.textContent = "0 members";
      pager.textContent = "";
      return;
    }

    emptyBox.hidden = true;
    var fragment = document.createDocumentFragment();
    state.members.forEach(function (member) { fragment.appendChild(buildRow(member)); });
    rosterBody.appendChild(fragment);

    var from = (state.page - 1) * state.limit + 1;
    var to = Math.min(state.total, from + state.members.length - 1);
    var noun = state.total === 1 ? "member" : "members";
    countEl.textContent = fmtNumber(state.total) + " " + noun + (hasFilters ? " · filtered" : "");
    rangeEl.textContent = "Showing " + fmtNumber(from) + "–" + fmtNumber(to) + " of " + fmtNumber(state.total);
    renderPagination();
  }

  function buildRow(member) {
    var tr = make("tr", "roster-row");

    /* member */
    var tdMember = make("td", "cell-member");
    tdMember.setAttribute("data-label", "Member");
    var line = make("div", "member-line");
    var avatar = make("span", "roster-avatar", initials(member.name));
    avatar.setAttribute("aria-hidden", "true");
    var main = make("div", "member-main");
    main.appendChild(make("strong", "", member.name || "—"));
    main.appendChild(make("span", "", member.email || "—"));
    line.appendChild(avatar);
    line.appendChild(main);
    tdMember.appendChild(line);

    /* id */
    var tdId = make("td", "cell-id");
    tdId.setAttribute("data-label", "Member ID");
    tdId.appendChild(make("span", "id-text", member.memberId || "—"));

    /* branch */
    var tdBranch = make("td", "cell-branch");
    tdBranch.setAttribute("data-label", "Branch");
    tdBranch.appendChild(make("span", "cell-text", member.branch || "—"));

    /* year */
    var tdYear = make("td", "cell-year");
    tdYear.setAttribute("data-label", "Year");
    tdYear.appendChild(make("span", "cell-text", member.year || "—"));

    /* track */
    var tdTrack = make("td", "cell-track");
    tdTrack.setAttribute("data-label", "Track");
    tdTrack.appendChild(make("span", "track-pill", member.track || "—"));

    /* joined */
    var tdJoined = make("td", "cell-joined");
    tdJoined.setAttribute("data-label", "Joined");
    tdJoined.appendChild(make("span", "joined-text", fmtDate(member.createdAt, false)));

    /* action */
    var tdAction = make("td", "cell-actions");
    var openBtn = make("button", "row-open");
    openBtn.type = "button";
    openBtn.setAttribute("aria-label", "Open profile for " + (member.name || "member"));
    openBtn.appendChild(svgIcon(["M7 4h9v9", "M16 4 5 15"], 15));
    openBtn.addEventListener("click", function (event) {
      event.stopPropagation();
      openMember(member);
    });
    tdAction.appendChild(openBtn);

    [tdMember, tdId, tdBranch, tdYear, tdTrack, tdJoined, tdAction].forEach(function (td) { tr.appendChild(td); });

    tr.addEventListener("click", function (event) {
      if (event.target.closest("a, button")) return;
      var selection = window.getSelection ? String(window.getSelection()) : "";
      if (selection) return;
      openMember(member);
    });

    return tr;
  }

  function renderRosterError(message) {
    emptyBox.hidden = true;
    errorBox.hidden = false;
    rosterBody.textContent = "";
    setText("[data-roster-error-text]", message || "Something went wrong while reading the member list.");
    $("[data-results-count]").textContent = "Roster unavailable";
    $("[data-results-range]").textContent = "—";
    pager.textContent = "";
  }

  function pageTokens(current, pages) {
    if (pages <= 7) {
      var all = [];
      for (var i = 1; i <= pages; i += 1) all.push(i);
      return all;
    }
    var set = [1, pages, current - 1, current, current + 1];
    if (current <= 3) set.push(2, 3, 4);
    if (current >= pages - 2) set.push(pages - 1, pages - 2, pages - 3);
    var unique = set
      .filter(function (n, idx, arr) { return n >= 1 && n <= pages && arr.indexOf(n) === idx; })
      .sort(function (a, b) { return a - b; });
    var out = [];
    unique.forEach(function (n, idx) {
      if (idx > 0 && n - unique[idx - 1] > 1) out.push("…");
      out.push(n);
    });
    return out;
  }

  function renderPagination() {
    pager.textContent = "";
    if (state.pages <= 1) return;

    var prev = make("button", "pager-step", "← Prev");
    prev.type = "button";
    prev.setAttribute("aria-label", "Previous page");
    prev.disabled = state.page <= 1;
    prev.addEventListener("click", function () { goToPage(state.page - 1); });
    pager.appendChild(prev);

    pageTokens(state.page, state.pages).forEach(function (token) {
      if (token === "…") {
        var dots = make("span", "pager-ellipsis", "…");
        dots.setAttribute("aria-hidden", "true");
        pager.appendChild(dots);
        return;
      }
      var btn = make("button", "", String(token));
      btn.type = "button";
      btn.setAttribute("aria-label", "Page " + token + " of " + state.pages);
      if (token === state.page) {
        btn.setAttribute("aria-current", "page");
      } else {
        btn.addEventListener("click", function () { goToPage(token); });
      }
      pager.appendChild(btn);
    });

    var next = make("button", "pager-step", "Next →");
    next.type = "button";
    next.setAttribute("aria-label", "Next page");
    next.disabled = state.page >= state.pages;
    next.addEventListener("click", function () { goToPage(state.page + 1); });
    pager.appendChild(next);
  }

  function scrollToRoster() {
    if (!rosterPanel) return;
    rosterPanel.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  }

  function goToPage(page) {
    if (page < 1 || page > state.pages || page === state.page) return;
    state.page = page;
    loadMembers();
    scrollToRoster();
  }

  function setTrackFilter(value) {
    window.clearTimeout(searchTimer);
    state.track = TRACKS.indexOf(value) >= 0 ? value : "";
    trackSelect.value = state.track;
    state.page = 1;
    syncFilterControls();
    loadMembers();
    scrollToRoster();
  }

  function setYearFilter(value) {
    window.clearTimeout(searchTimer);
    state.year = YEARS.indexOf(value) >= 0 ? value : "";
    yearSelect.value = state.year;
    state.page = 1;
    syncFilterControls();
    loadMembers();
    scrollToRoster();
  }

  function clearFilters(shouldLoad) {
    window.clearTimeout(searchTimer);
    state.q = "";
    state.track = "";
    state.year = "";
    state.page = 1;
    searchInput.value = "";
    trackSelect.value = "";
    yearSelect.value = "";
    syncFilterControls();
    if (shouldLoad) loadMembers();
  }

  var searchTimer = null;
  function applySearch() {
    var value = searchInput.value.trim();
    if (value === state.q) return;
    state.q = value;
    state.page = 1;
    loadMembers();
  }

  if (searchInput) {
    searchInput.addEventListener("input", function () {
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(applySearch, 280);
    });
    searchInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        window.clearTimeout(searchTimer);
        applySearch();
      }
    });
  }
  if (trackSelect) {
    trackSelect.addEventListener("change", function () {
      state.track = TRACKS.indexOf(trackSelect.value) >= 0 ? trackSelect.value : "";
      state.page = 1;
      syncFilterControls();
      loadMembers();
    });
  }
  if (yearSelect) {
    yearSelect.addEventListener("change", function () {
      state.year = YEARS.indexOf(yearSelect.value) >= 0 ? yearSelect.value : "";
      state.page = 1;
      syncFilterControls();
      loadMembers();
    });
  }
  if (limitSelect) {
    limitSelect.addEventListener("change", function () {
      var next = Number(limitSelect.value);
      state.limit = next === 50 || next === 100 ? next : 25;
      state.page = 1;
      loadMembers();
    });
  }
  if (resetBtn) {
    resetBtn.addEventListener("click", function () {
      clearFilters(true);
    });
  }
  var emptyResetBtn = $("[data-empty-reset]");
  if (emptyResetBtn) {
    emptyResetBtn.addEventListener("click", function () {
      clearFilters(true);
    });
  }
  var retryBtn = $("[data-retry]");
  if (retryBtn) {
    retryBtn.addEventListener("click", function () { loadMembers(); });
  }

  function loadDashboard() {
    return Promise.all([loadOverview(), loadMembers()]);
  }

  if (refreshBtn) {
    refreshBtn.addEventListener("click", function () {
      if (refreshBtn.disabled) return;
      refreshBtn.disabled = true;
      refreshBtn.classList.add("btn-loading");
      window.clearTimeout(searchTimer);
      Promise.all([loadOverview(), loadMembers()]).then(function (results) {
        if (results[0] && results[1]) toast("Roster is up to date.");
      }).finally(function () {
        refreshBtn.disabled = false;
        refreshBtn.classList.remove("btn-loading");
      });
    });
  }
  if (exportLink) {
    exportLink.addEventListener("click", function () {
      toast("Preparing your CSV download…");
    });
  }

  function resetRosterUI() {
    state.memberSeq += 1;
    state.overviewSeq += 1;
    state.members = [];
    state.total = 0;
    state.page = 1;
    state.pages = 1;
    state.limit = 25;
    state.q = "";
    state.track = "";
    state.year = "";
    state.loadedOnce = false;

    window.clearTimeout(searchTimer);
    searchInput.value = "";
    trackSelect.value = "";
    yearSelect.value = "";
    limitSelect.value = "25";
    rosterBody.textContent = "";
    emptyBox.hidden = true;
    errorBox.hidden = true;
    $("[data-results-count]").textContent = "Reading the roster…";
    $("[data-results-range]").textContent = "—";
    pager.textContent = "";

    ["total", "week", "tracks", "branches"].forEach(function (key) {
      var el = $('[data-stat="' + key + '"]');
      if (!el) return;
      if (el._raf) { window.cancelAnimationFrame(el._raf); el._raf = null; }
      el.textContent = "—";
      el.removeAttribute("data-value");
    });

    var trackHost = $("[data-track-bars]");
    trackHost.textContent = "";
    trackHost.appendChild(make("p", "panel-empty", "Reading the distribution…"));
    var yearHost = $("[data-year-list]");
    yearHost.textContent = "";
    yearHost.appendChild(make("p", "panel-empty", "Reading the cohort…"));
    var branchHost = $("[data-branch-chips]");
    branchHost.textContent = "";
    branchHost.appendChild(make("span", "panel-empty", "Reading the cohort…"));

    syncFilterControls();
    setRosterLoading(false);
  }

  /* ---------------------------------------------------------- member dialog */
  function openMember(member) {
    if (!member || !memberDialog) return;
    currentMember = member;
    setText("[data-member-name]", member.name || "Member");
    setText("[data-member-initials]", initials(member.name));
    setText("[data-member-track]", member.track || "—");
    setText("[data-member-id]", member.memberId || "—");
    setText("[data-member-branch]", member.branch || "—");
    setText("[data-member-year]", member.year || "—");
    setText("[data-member-joined]", fmtDate(member.createdAt, true));

    var emailLink = $("[data-member-email]");
    emailLink.textContent = member.email || "—";
    emailLink.href = "mailto:" + (member.email || "");

    var githubRow = $("[data-github-row]");
    var githubLink = $("[data-member-github]");
    if (member.github) {
      githubLink.href = member.github;
      githubLink.textContent = String(member.github).replace(/^https?:\/\//i, "").replace(/\/$/, "");
      githubRow.hidden = false;
    } else {
      githubRow.hidden = true;
      githubLink.removeAttribute("href");
      githubLink.textContent = "—";
    }

    var motivation = $("[data-member-motivation]");
    if (member.motivation) {
      motivation.textContent = member.motivation;
      motivation.classList.remove("is-empty");
    } else {
      motivation.textContent = "No note was left with this registration.";
      motivation.classList.add("is-empty");
    }
    $("[data-copy-email]").disabled = !member.email;

    if (typeof memberDialog.showModal === "function") {
      if (!memberDialog.open) memberDialog.showModal();
    } else {
      memberDialog.setAttribute("open", "");
    }
    var closeBtn = $(".member-close", memberDialog);
    if (closeBtn) closeBtn.focus();
  }

  function closeMember() {
    if (!memberDialog || !memberDialog.open) return;
    if (typeof memberDialog.close === "function") memberDialog.close();
    else memberDialog.removeAttribute("open");
  }

  if (memberDialog) {
    $$("[data-close-dialog]", memberDialog).forEach(function (btn) {
      btn.addEventListener("click", closeMember);
    });
    memberDialog.addEventListener("click", function (event) {
      if (event.target === memberDialog) closeMember();
    });
    memberDialog.addEventListener("close", function () { currentMember = null; });
  }

  var copyBtn = $("[data-copy-email]");
  if (copyBtn) {
    copyBtn.addEventListener("click", function () {
      if (!currentMember || !currentMember.email) return;
      var email = currentMember.email;
      function done() { toast("Copied " + email + " to the clipboard."); }
      function failed() { toast("Couldn’t copy automatically — select the email address instead.", "error"); }
      function fallbackCopy() {
        try {
          var helper = document.createElement("textarea");
          helper.value = email;
          helper.setAttribute("readonly", "");
          helper.className = "sr-only";
          document.body.appendChild(helper);
          helper.select();
          var ok = document.execCommand("copy");
          document.body.removeChild(helper);
          if (ok) done();
          else failed();
        } catch (e) {
          failed();
        }
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(email).then(done).catch(fallbackCopy);
      } else {
        fallbackCopy();
      }
    });
  }

  /* ---------------------------------------------------------- boot */
  setText(
    "[data-today]",
    new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
  );

  api("/api/admin/me")
    .then(function (data) {
      if (data.user && data.user.role === "admin") showApp(data.user);
      else showLogin();
    })
    .catch(function (err) {
      if (err && err.status === 401) {
        showLogin();
      } else {
        showLogin("We couldn’t check your session. Make sure the server is running, then sign in.");
      }
    });
})();
