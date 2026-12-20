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
    /* organizer tabs + events */
    tab: "roster",
    events: [],
    eventsLoaded: false,
    eventsLoading: false,
    eventsError: null,
    google: { sheetsConfigured: false, serviceAccountEmail: null },
    eventSeq: 0,
    currentEventId: null,
    eventDetailOpen: false,
    eventFormMode: "create",
    editingEventId: null,
    sheetInputFor: null,
    csvFile: null,
    csvText: "",
    csvName: "",
    currentReg: null,
    regs: {
      seq: 0,
      page: 1,
      limit: 25,
      total: 0,
      pages: 1,
      q: "",
      items: [],
      loadedOnce: false,
    },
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
    resetEventsUI();
    finishBoot();
    loadDashboard();
    setTab(window.location.hash === "#events" ? "events" : "roster", false);
  }

  function handleAuthFailure(err) {
    if (!err || err.status !== 401 || state.view !== "app") return false;
    resetLoginForm();
    resetRosterUI();
    resetEventsUI();
    setTab("roster", false);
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
          resetEventsUI();
          setTab("roster", false, true);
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
    var memberCountEl = $("[data-tab-count-members]");
    if (memberCountEl) memberCountEl.textContent = fmtNumber(total);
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
    var memberCountEl = $("[data-tab-count-members]");
    if (memberCountEl) memberCountEl.textContent = "—";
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

  /* ========================================================== console tabs */
  var tabButtons = $$("[data-admin-tab]");
  var tabPanels = $$("[data-tab-panel]");

  function setTab(tab, updateHash, clearHash) {
    tab = tab === "events" ? "events" : "roster";
    state.tab = tab;
    tabButtons.forEach(function (btn) {
      var active = btn.getAttribute("data-admin-tab") === tab;
      btn.setAttribute("aria-selected", active ? "true" : "false");
      btn.setAttribute("tabindex", active ? "0" : "-1");
    });
    tabPanels.forEach(function (panel) {
      panel.hidden = panel.getAttribute("data-tab-panel") !== tab;
    });
    if (clearHash) {
      try {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      } catch (e) {
        /* ignore */
      }
    } else if (updateHash) {
      var nextUrl = window.location.pathname + window.location.search + (tab === "events" ? "#events" : "");
      try {
        window.history.replaceState(null, "", nextUrl);
      } catch (e) {
        /* ignore */
      }
    }
    if (tab === "events" && !state.eventsLoaded && !state.eventsLoading) loadEvents();
  }

  tabButtons.forEach(function (btn, idx) {
    btn.addEventListener("click", function () {
      setTab(btn.getAttribute("data-admin-tab"), true);
      window.scrollTo(0, 0);
    });
    btn.addEventListener("keydown", function (event) {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      var next = tabButtons[(idx + (event.key === "ArrowRight" ? 1 : tabButtons.length - 1)) % tabButtons.length];
      setTab(next.getAttribute("data-admin-tab"), true);
      next.focus();
    });
  });

  /* ========================================================== events */
  var eventsIndex = $("[data-events-index]");
  var eventsList = $("[data-events-list]");
  var eventsEmpty = $("[data-events-empty]");
  var eventsEmptyNewBtn = $("[data-event-empty-new]");
  var eventsError = $("[data-events-error]");
  var eventsCountLabel = $("[data-events-count-label]");
  var eventsRefreshBtn = $("[data-events-refresh]");
  var eventsRetryBtn = $("[data-events-retry]");
  var eventNewBtn = $("[data-event-new]");
  var eventDetail = $("[data-event-detail]");
  var eventBackBtn = $("[data-event-back]");
  var eventEditBtn = $("[data-event-edit]");
  var eventDeleteBtn = $("[data-event-delete]");
  var eventDetailMeta = $("[data-event-meta]");
  var eventDetailDesc = $("[data-event-desc]");
  var eventFormLink = $("[data-event-form-link]");

  var sheetTool = $("[data-sheet-tool]");
  var sheetStatus = $("[data-sheet-status]");
  var sheetConnected = $("[data-sheet-connected]");
  var sheetLink = $("[data-sheet-link]");
  var sheetSyncBtn = $("[data-sheet-sync]");
  var sheetForm = $("[data-sheet-form]");
  var sheetUrlInput = $("[data-sheet-url]");
  var sheetSaveBtn = $("[data-sheet-save]");
  var sheetError = $("[data-sheet-error]");
  var sheetHint = $("[data-sheet-hint]");

  var csvFileInput = $("[data-csv-file]");
  var csvChooseBtn = $("[data-csv-choose]");
  var csvFileName = $("[data-csv-filename]");
  var csvImportBtn = $("[data-csv-import]");
  var csvError = $("[data-csv-error]");

  var regPanel = $("[data-reg-panel]");
  var regSearchInput = $("[data-reg-search]");
  var regResetBtn = $("[data-reg-reset]");
  var regExportLink = $("[data-reg-export]");
  var regCount = $("[data-reg-count]");
  var regSync = $("[data-reg-sync]");
  var regBody = $("[data-reg-body]");
  var regEmpty = $("[data-reg-empty]");
  var regEmptyTitle = $("[data-reg-empty-title]");
  var regEmptyText = $("[data-reg-empty-text]");
  var regEmptyReset = $("[data-reg-empty-reset]");
  var regError = $("[data-reg-error]");
  var regErrorText = $("[data-reg-error-text]");
  var regRetryBtn = $("[data-reg-retry]");
  var regLimitSelect = $("[data-reg-limit]");
  var regRange = $("[data-reg-range]");
  var regPager = $("[data-reg-pager]");

  var eventDialog = $("[data-event-dialog]");
  var eventForm = $("[data-event-form]");
  var eventDialogKicker = $("[data-event-dialog-kicker]");
  var eventDialogTitle = $("[data-event-dialog-title]");
  var eventSaveLabel = $("[data-event-save-label]");
  var eventFormError = $("[data-event-form-error]");
  var eventSaveBtn = $("[data-event-save]");
  var deleteDialog = $("[data-event-delete-dialog]");
  var deleteConfirmBtn = $("[data-event-delete-confirm]");
  var regDialog = $("[data-reg-dialog]");
  var regCopyBtn = $("[data-reg-copy-email]");

  var EVENT_FIELD_NAMES = ["title", "date", "time", "venue", "status", "formUrl", "sheetUrl", "description"];
  var EVENT_STATUS_LABELS = { open: "Registration open", closed: "Registration closed", draft: "Draft" };
  var regSearchTimer = null;

  function statusLabel(status) {
    return EVENT_STATUS_LABELS[status] || "Draft";
  }
  function statusClass(status) {
    return EVENT_STATUS_LABELS[status] ? status : "draft";
  }
  function fmtEventDate(date) {
    if (!date) return "";
    var d = new Date(date + "T00:00:00");
    if (isNaN(d.getTime())) return String(date);
    return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  }
  function fmtEventTime(time) {
    var m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(time || ""));
    if (!m) return "";
    var h = Number(m[1]);
    var suffix = h >= 12 ? "pm" : "am";
    var h12 = h % 12 || 12;
    return h12 + ":" + m[2] + " " + suffix;
  }
  function eventWhenText(ev) {
    return [fmtEventDate(ev.date), fmtEventTime(ev.time)].filter(Boolean).join(" · ");
  }
  function sourceLabel(source) {
    if (source === "sheet") return "Google Sheet";
    if (source === "csv") return "CSV";
    return source ? String(source) : "Import";
  }
  function fmtRegWhen(reg) {
    var raw = String((reg && reg.registeredAt) || "");
    if (!raw) return "Time not captured";
    if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) return fmtDate(raw, true);
    return raw;
  }
  function regWhenIsRaw(reg) {
    return Boolean(reg && reg.registeredAt) && !/^\d{4}-\d{2}-\d{2}T/.test(String(reg.registeredAt));
  }
  function isHttpUrl(value) {
    try {
      var u = new URL(value);
      return /^https?:$/.test(u.protocol);
    } catch (e) {
      return false;
    }
  }
  function eventById(id) {
    for (var i = 0; i < state.events.length; i += 1) {
      if (state.events[i].id === id) return state.events[i];
    }
    return null;
  }
  function updateEventLocal(ev) {
    if (!ev || !ev.id) return;
    var found = false;
    for (var i = 0; i < state.events.length; i += 1) {
      if (state.events[i].id === ev.id) {
        state.events[i] = ev;
        found = true;
        break;
      }
    }
    if (!found) state.events.unshift(ev);
    paintEvents();
    if (state.eventDetailOpen) paintEventDetail();
  }
  function copyText(text, done, failed) {
    function fallback() {
      try {
        var helper = document.createElement("textarea");
        helper.value = text;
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
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  /* ---------------------------------------------------------- events list */
  function buildEventCard(ev, idx) {
    var card = make("article", "event-card accent-" + (idx % 4));
    card.setAttribute("data-event-id", ev.id);

    var top = make("div", "event-card-top");
    top.appendChild(make("span", "status-pill status-pill--" + statusClass(ev.status), statusLabel(ev.status)));
    top.appendChild(make("span", "event-card-when mono", ev.date ? fmtEventDate(ev.date) : "Date TBD"));
    card.appendChild(top);

    card.appendChild(make("h3", "", ev.title || "Untitled event"));

    var meta = make("div", "event-card-meta");
    var metaBits = [];
    if (ev.time) metaBits.push(fmtEventTime(ev.time));
    if (ev.venue) metaBits.push(ev.venue);
    if (!metaBits.length) metaBits.push(ev.formUrl ? "Google Form linked" : "Google Form not linked yet");
    metaBits.forEach(function (bit) { meta.appendChild(make("span", "", bit)); });
    card.appendChild(meta);

    card.appendChild(make("p", "event-card-desc" + (ev.description ? "" : " is-empty"), ev.description || "No description added yet."));

    var foot = make("div", "event-card-foot");
    var count = make("div", "event-card-count");
    count.appendChild(make("strong", "", fmtNumber(ev.registrationCount || 0)));
    count.appendChild(make("span", "", ev.registrationCount === 1 ? "registration" : "registrations"));
    foot.appendChild(count);

    var links = make("div", "event-card-links");
    if (ev.formUrl && isHttpUrl(ev.formUrl)) {
      var formLink = make("a", "btn btn-ghost btn-sm", "Form ↗");
      formLink.href = ev.formUrl;
      formLink.target = "_blank";
      formLink.rel = "noopener";
      formLink.addEventListener("click", function (event) { event.stopPropagation(); });
      links.appendChild(formLink);
    }
    var openBtn = make("button", "btn btn-primary btn-sm event-open", "Registrations →");
    openBtn.type = "button";
    openBtn.setAttribute("aria-label", "Open registrations for " + (ev.title || "event"));
    openBtn.addEventListener("click", function (event) {
      event.stopPropagation();
      openEvent(ev.id);
    });
    links.appendChild(openBtn);
    foot.appendChild(links);
    card.appendChild(foot);

    card.addEventListener("click", function (event) {
      if (event.target.closest("a, button")) return;
      var selection = window.getSelection ? String(window.getSelection()) : "";
      if (selection) return;
      openEvent(ev.id);
    });
    return card;
  }

  function paintEvents() {
    if (!eventsList) return;
    var evCountEl = $("[data-tab-count-events]");
    if (evCountEl) evCountEl.textContent = fmtNumber(state.events.length);
    if (eventsCountLabel) {
      eventsCountLabel.textContent = state.events.length === 1 ? "1 event" : fmtNumber(state.events.length) + " events";
    }
    eventsError.hidden = true;
    eventsList.textContent = "";
    if (!state.events.length) {
      eventsEmpty.hidden = false;
      eventsList.hidden = true;
      return;
    }
    eventsEmpty.hidden = true;
    eventsList.hidden = false;
    var fragment = document.createDocumentFragment();
    state.events.forEach(function (ev, idx) { fragment.appendChild(buildEventCard(ev, idx)); });
    eventsList.appendChild(fragment);
  }

  function paintEventsError(message) {
    if (eventsList) {
      eventsList.textContent = "";
      eventsList.hidden = true;
    }
    if (eventsEmpty) eventsEmpty.hidden = true;
    if (eventsError) eventsError.hidden = false;
    setText("[data-events-error-text]", message || "Something went wrong while reading the events list.");
    if (eventsCountLabel) eventsCountLabel.textContent = "Events unavailable";
  }

  function loadEvents() {
    var seq = ++state.eventSeq;
    state.eventsLoading = true;
    state.eventsError = null;
    if (eventsIndex) eventsIndex.setAttribute("aria-busy", "true");
    if (!state.eventsLoaded && eventsCountLabel) eventsCountLabel.textContent = "Reading events…";
    return api("/api/admin/events")
      .then(function (data) {
        if (seq !== state.eventSeq) return false;
        state.events = Array.isArray(data.events) ? data.events : [];
        state.google = data.google && typeof data.google === "object" ? data.google : { sheetsConfigured: false, serviceAccountEmail: null };
        state.eventsLoaded = true;
        state.eventsLoading = false;
        if (eventsIndex) eventsIndex.setAttribute("aria-busy", "false");
        if (state.eventDetailOpen) {
          var current = eventById(state.currentEventId);
          if (current) {
            paintEventDetail();
            paintSheetTool();
          } else {
            closeEventDetail();
          }
        }
        paintEvents();
        return true;
      })
      .catch(function (err) {
        if (seq !== state.eventSeq) return false;
        state.eventsLoading = false;
        if (eventsIndex) eventsIndex.setAttribute("aria-busy", "false");
        if (handleAuthFailure(err)) return false;
        state.eventsError = err.message || "Something went wrong while reading the events list.";
        paintEventsError(state.eventsError);
        return false;
      });
  }

  /* ---------------------------------------------------------- event detail */
  function openEvent(id) {
    var ev = eventById(id);
    if (!ev || !eventDetail || !eventsIndex) return;
    state.currentEventId = id;
    state.eventDetailOpen = true;
    state.sheetInputFor = null;
    eventsIndex.hidden = true;
    eventDetail.hidden = false;
    resetRegsState();
    resetCsvPicker();
    paintEventDetail();
    paintSheetTool();
    var bar = $(".admin-tabs-bar");
    if (bar) bar.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
    loadRegs();
  }

  function closeEventDetail() {
    if (!eventDetail || !eventsIndex) return;
    state.eventDetailOpen = false;
    state.currentEventId = null;
    state.regs.seq += 1;
    resetCsvPicker();
    eventDetail.hidden = true;
    eventsIndex.hidden = false;
    paintEvents();
  }

  function paintEventDetail() {
    var ev = eventById(state.currentEventId);
    if (!ev) return;
    var statusEl = $("[data-event-status]");
    statusEl.className = "status-pill status-pill--" + statusClass(ev.status);
    statusEl.textContent = statusLabel(ev.status);
    $("[data-event-when]").textContent = eventWhenText(ev) || "Date to be announced";
    $("[data-event-title]").textContent = ev.title || "Untitled event";

    if (eventDetailMeta) {
      eventDetailMeta.textContent = "";
      var bits = [];
      if (ev.venue) bits.push(ev.venue);
      bits.push(ev.formUrl ? "Google Form linked" : "No Google Form link yet");
      if (ev.lastSyncedAt) {
        bits.push("Last sync " + fmtDate(ev.lastSyncedAt, true) + (ev.lastSyncNote ? " · " + ev.lastSyncNote : ""));
      } else {
        bits.push("No responses imported yet");
      }
      bits.forEach(function (bit) { eventDetailMeta.appendChild(make("span", "", bit)); });
    }

    if (eventDetailDesc) {
      if (ev.description) {
        eventDetailDesc.textContent = ev.description;
        eventDetailDesc.hidden = false;
      } else {
        eventDetailDesc.textContent = "";
        eventDetailDesc.hidden = true;
      }
    }

    if (eventFormLink) {
      if (ev.formUrl && isHttpUrl(ev.formUrl)) {
        eventFormLink.href = ev.formUrl;
        eventFormLink.hidden = false;
      } else {
        eventFormLink.hidden = true;
        eventFormLink.removeAttribute("href");
      }
    }

    if (regExportLink) {
      regExportLink.href = "/api/admin/events/" + encodeURIComponent(ev.id) + "/export.csv";
    }
  }

  /* ---------------------------------------------------------- Sheet sync tool */
  function showSheetError(message) {
    if (!sheetError) return;
    sheetError.textContent = message || "";
    sheetError.hidden = !message;
  }
  function hideSheetError() {
    showSheetError("");
  }
  function setSheetSyncBusy(on) {
    if (!sheetSyncBtn) return;
    sheetSyncBtn.disabled = on;
    sheetSyncBtn.textContent = on ? "Syncing…" : "Sync now";
  }
  function setSheetSaveBusy(on) {
    if (!sheetSaveBtn) return;
    var configured = Boolean(state.google && state.google.sheetsConfigured);
    if (on) {
      sheetSaveBtn.disabled = true;
      sheetSaveBtn.textContent = configured ? "Syncing…" : "Saving…";
    } else {
      sheetSaveBtn.disabled = false;
      var ev = eventById(state.currentEventId);
      var hasSheet = Boolean(ev && ev.sheetUrl);
      sheetSaveBtn.textContent = configured
        ? (hasSheet ? "Update & sync" : "Save & sync")
        : (hasSheet ? "Update sheet link" : "Save sheet link");
    }
  }

  function paintSheetTool() {
    var ev = eventById(state.currentEventId);
    if (!ev || !sheetTool) return;
    var configured = Boolean(state.google && state.google.sheetsConfigured);
    var email = state.google && state.google.serviceAccountEmail;
    var hasSheet = Boolean(ev.sheetUrl);

    sheetStatus.textContent = configured ? "Live sync ready" : "CSV only";
    sheetStatus.className = "status-chip mono " + (configured ? "status-chip--on" : "status-chip--off");

    sheetConnected.hidden = !hasSheet;
    if (hasSheet) {
      sheetLink.href = ev.sheetUrl;
      sheetLink.textContent = "Open response Sheet ↗";
    } else {
      sheetLink.removeAttribute("href");
    }
    sheetSyncBtn.hidden = !(hasSheet && configured);

    if (state.sheetInputFor !== ev.id || document.activeElement !== sheetUrlInput) {
      sheetUrlInput.value = ev.sheetUrl || "";
      state.sheetInputFor = ev.id;
    }

    if (!configured) sheetSaveBtn.textContent = hasSheet ? "Update sheet link" : "Save sheet link";
    else sheetSaveBtn.textContent = hasSheet ? "Update & sync" : "Save & sync";

    sheetHint.hidden = false;
    if (configured) {
      sheetHint.textContent =
        "Share the response Sheet with " +
        (email || "the service account") +
        " as Viewer, and enable the Google Sheets API in the Google Cloud project. New responses arrive when you press Sync now.";
    } else {
      sheetHint.textContent =
        "Live Sheet sync is not configured on this server. CSV import works with no setup." +
        (email ? " Service account: " + email + "." : " Add a Google service account on the server to enable Sheet sync.");
    }
    hideSheetError();
  }

  function syncCurrentEvent() {
    var id = state.currentEventId;
    if (!id) return Promise.resolve();
    hideSheetError();
    setSheetSyncBusy(true);
    return api("/api/admin/events/" + encodeURIComponent(id) + "/sync-sheet", { method: "POST", body: {} })
      .then(function (data) {
        var message;
        if (!data.total) message = "The Sheet has no response rows yet.";
        else if (!data.added) message = "Already up to date — no new registrations.";
        else message = "Synced " + fmtNumber(data.added) + " new " + (data.added === 1 ? "registration" : "registrations") + (data.skipped ? " · " + fmtNumber(data.skipped) + " already existed" : "") + ".";
        toast(message);
        return loadEvents().then(function () { return loadRegs(); });
      })
      .catch(function (err) {
        if (handleAuthFailure(err)) return;
        var message = err.message || "Could not read the Google Sheet.";
        showSheetError(message);
        toast(message, "error");
      })
      .finally(function () {
        setSheetSyncBusy(false);
      });
  }

  if (sheetUrlInput) {
    sheetUrlInput.addEventListener("input", hideSheetError);
  }
  if (sheetForm) {
    sheetForm.addEventListener("submit", function (event) {
      event.preventDefault();
      hideSheetError();
      var id = state.currentEventId;
      if (!id) return;
      var value = sheetUrlInput.value.trim();
      if (!value) {
        showSheetError("Paste the Google Sheet link first.");
        sheetUrlInput.focus();
        return;
      }
      if (!/\/spreadsheets\/d\/[a-zA-Z0-9-_]+/.test(value) && !/^[a-zA-Z0-9-_]{20,}$/.test(value)) {
        showSheetError("Paste the full Google Sheets link (docs.google.com/spreadsheets/d/…).");
        sheetUrlInput.focus();
        return;
      }
      setSheetSaveBusy(true);
      api("/api/admin/events/" + encodeURIComponent(id), { method: "PATCH", body: { sheetUrl: value } })
        .then(function (data) {
          state.sheetInputFor = null;
          updateEventLocal(data.event);
          paintSheetTool();
          if (!state.google || !state.google.sheetsConfigured) {
            toast("Sheet link saved. Live sync is not configured here — use CSV import.");
            return null;
          }
          return syncCurrentEvent();
        })
        .catch(function (err) {
          if (handleAuthFailure(err)) return;
          var message = (err.fields && err.fields.sheetUrl) || err.message || "Could not save the Sheet link.";
          showSheetError(message);
          toast(message, "error");
        })
        .finally(function () {
          setSheetSaveBusy(false);
        });
    });
  }
  if (sheetSyncBtn) {
    sheetSyncBtn.addEventListener("click", function () {
      syncCurrentEvent();
    });
  }

  /* ---------------------------------------------------------- CSV import tool */
  function showCsvError(message) {
    if (!csvError) return;
    csvError.textContent = message || "";
    csvError.hidden = !message;
  }
  function hideCsvError() {
    showCsvError("");
  }
  function resetCsvPicker() {
    state.csvFile = null;
    state.csvText = "";
    state.csvName = "";
    if (csvFileInput) csvFileInput.value = "";
    if (csvFileName) csvFileName.textContent = "No file chosen";
    if (csvImportBtn) {
      csvImportBtn.disabled = true;
      csvImportBtn.textContent = "Import CSV";
    }
    hideCsvError();
  }
  if (csvChooseBtn && csvFileInput) {
    csvChooseBtn.addEventListener("click", function () {
      csvFileInput.click();
    });
  }
  if (csvFileInput) {
    csvFileInput.addEventListener("change", function () {
      hideCsvError();
      state.csvFile = null;
      state.csvText = "";
      state.csvName = "";
      csvImportBtn.disabled = true;
      var file = csvFileInput.files && csvFileInput.files[0];
      if (!file) {
        csvFileName.textContent = "No file chosen";
        return;
      }
      state.csvName = file.name || "responses.csv";
      csvFileName.textContent = state.csvName;
      if (file.size > 1500 * 1000) {
        showCsvError("That CSV is larger than 1.5 MB. Split it or remove extra columns.");
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        var text = String(reader.result || "");
        if (!text.trim()) {
          showCsvError("That CSV file is empty.");
          return;
        }
        state.csvFile = file;
        state.csvText = text;
        csvImportBtn.disabled = false;
      };
      reader.onerror = function () {
        showCsvError("Could not read that file. Try choosing it again.");
      };
      reader.readAsText(file);
    });
  }
  if (csvImportBtn) {
    csvImportBtn.addEventListener("click", function () {
      var id = state.currentEventId;
      if (!id || !state.csvText) return;
      hideCsvError();
      csvImportBtn.disabled = true;
      csvImportBtn.textContent = "Importing…";
      api("/api/admin/events/" + encodeURIComponent(id) + "/import-csv", { method: "POST", body: { csv: state.csvText } })
        .then(function (data) {
          var message;
          if (!data.added) message = "Already up to date — no new registrations.";
          else message = "Imported " + fmtNumber(data.added) + " new " + (data.added === 1 ? "registration" : "registrations") + (data.skipped ? " · " + fmtNumber(data.skipped) + " already existed" : "") + ".";
          toast(message);
          resetCsvPicker();
          return loadEvents().then(function () { return loadRegs(); });
        })
        .catch(function (err) {
          if (handleAuthFailure(err)) return;
          var message = (err.fields && err.fields.csv) || err.message || "Could not import that CSV.";
          showCsvError(message);
          toast(message, "error");
          csvImportBtn.disabled = false;
          csvImportBtn.textContent = "Import CSV";
        });
    });
  }

  /* ---------------------------------------------------------- registrations list */
  function setRegLoading(on) {
    if (!regPanel) return;
    regPanel.classList.toggle("is-loading", on);
    regPanel.setAttribute("aria-busy", on ? "true" : "false");
    if (regSync) regSync.hidden = !on;
  }
  function resetRegsState() {
    state.regs.seq += 1;
    state.regs.page = 1;
    state.regs.limit = 25;
    state.regs.total = 0;
    state.regs.pages = 1;
    state.regs.q = "";
    state.regs.items = [];
    state.regs.loadedOnce = false;
    window.clearTimeout(regSearchTimer);
    if (regSearchInput) regSearchInput.value = "";
    if (regLimitSelect) regLimitSelect.value = "25";
    if (regBody) regBody.textContent = "";
    if (regEmpty) regEmpty.hidden = true;
    if (regError) regError.hidden = true;
    if (regCount) regCount.textContent = "Reading registrations…";
    if (regRange) regRange.textContent = "—";
    if (regPager) regPager.textContent = "";
    setRegLoading(false);
  }

  function loadRegs() {
    var id = state.currentEventId;
    if (!id) return Promise.resolve(false);
    var seq = ++state.regs.seq;
    setRegLoading(true);
    var params = new URLSearchParams();
    params.set("page", String(state.regs.page));
    params.set("limit", String(state.regs.limit));
    if (state.regs.q) params.set("q", state.regs.q);
    return api("/api/admin/events/" + encodeURIComponent(id) + "/registrations?" + params.toString())
      .then(function (data) {
        if (seq !== state.regs.seq) return false;
        state.regs.items = Array.isArray(data.registrations) ? data.registrations : [];
        state.regs.total = Number(data.total) || 0;
        state.regs.page = Number(data.page) || 1;
        state.regs.pages = Math.max(1, Number(data.pages) || 1);
        state.regs.limit = Number(data.limit) || state.regs.limit;
        state.regs.loadedOnce = true;
        if (regError) regError.hidden = true;
        if (data.event) updateEventLocal(data.event);
        renderRegs();
        return true;
      })
      .catch(function (err) {
        if (seq !== state.regs.seq) return false;
        if (handleAuthFailure(err)) return false;
        renderRegsError(err.message || "Something went wrong while reading the registration list.");
        return false;
      })
      .finally(function () {
        if (seq === state.regs.seq) setRegLoading(false);
      });
  }

  function renderRegs() {
    if (!regBody) return;
    regBody.textContent = "";
    var hasSearch = Boolean(state.regs.q);
    if (!state.regs.items.length) {
      regEmpty.hidden = false;
      regError.hidden = true;
      regEmptyTitle.textContent = hasSearch ? "No one matches that search." : "No registrations yet.";
      regEmptyText.textContent = hasSearch
        ? "Try a different name, email or answer — or clear the search to see everyone."
        : "Sync the Google Sheet or import a CSV above and everyone who registered will land here.";
      regEmptyReset.hidden = !hasSearch;
      regCount.textContent = hasSearch ? "No matches" : "No registrations yet";
      regRange.textContent = "0 registrations";
      regPager.textContent = "";
      return;
    }
    regEmpty.hidden = true;
    regError.hidden = true;
    var fragment = document.createDocumentFragment();
    state.regs.items.forEach(function (reg) { fragment.appendChild(buildRegRow(reg)); });
    regBody.appendChild(fragment);
    var from = (state.regs.page - 1) * state.regs.limit + 1;
    var to = Math.min(state.regs.total, from + state.regs.items.length - 1);
    var noun = state.regs.total === 1 ? "registration" : "registrations";
    regCount.textContent = fmtNumber(state.regs.total) + " " + noun + (hasSearch ? " · filtered" : "");
    regRange.textContent = "Showing " + fmtNumber(from) + "–" + fmtNumber(to) + " of " + fmtNumber(state.regs.total);
    renderRegPagination();
  }

  function buildRegRow(reg) {
    var tr = make("tr", "reg-row");

    var tdWho = make("td", "cell-member cell-registrant");
    tdWho.setAttribute("data-label", "Registrant");
    var line = make("div", "member-line");
    var avatar = make("span", "roster-avatar", initials(reg.name || reg.email));
    avatar.setAttribute("aria-hidden", "true");
    var main = make("div", "member-main");
    main.appendChild(make("strong", "", reg.name || "Registrant"));
    main.appendChild(make("span", "", reg.email || "No email in response"));
    line.appendChild(avatar);
    line.appendChild(main);
    tdWho.appendChild(line);

    var tdWhen = make("td", "cell-registered");
    tdWhen.setAttribute("data-label", "Registered");
    tdWhen.appendChild(make("span", "reg-when" + (regWhenIsRaw(reg) ? " reg-when--raw" : ""), fmtRegWhen(reg)));

    var tdSource = make("td", "cell-source");
    tdSource.setAttribute("data-label", "Source");
    tdSource.appendChild(make("span", "reg-source-pill", sourceLabel(reg.source)));

    var tdAction = make("td", "cell-actions");
    var openBtn = make("button", "row-open");
    openBtn.type = "button";
    openBtn.setAttribute("aria-label", "Open registration for " + (reg.name || "registrant"));
    openBtn.appendChild(svgIcon(["M7 4h9v9", "M16 4 5 15"], 15));
    openBtn.addEventListener("click", function (event) {
      event.stopPropagation();
      openReg(reg);
    });
    tdAction.appendChild(openBtn);

    [tdWho, tdWhen, tdSource, tdAction].forEach(function (td) { tr.appendChild(td); });
    tr.addEventListener("click", function (event) {
      if (event.target.closest("a, button")) return;
      var selection = window.getSelection ? String(window.getSelection()) : "";
      if (selection) return;
      openReg(reg);
    });
    return tr;
  }

  function renderRegsError(message) {
    regEmpty.hidden = true;
    regError.hidden = false;
    regBody.textContent = "";
    regErrorText.textContent = message || "Something went wrong while reading the registration list.";
    regCount.textContent = "Registrations unavailable";
    regRange.textContent = "—";
    regPager.textContent = "";
  }

  function renderRegPagination() {
    regPager.textContent = "";
    if (state.regs.pages <= 1) return;

    var prev = make("button", "pager-step", "← Prev");
    prev.type = "button";
    prev.setAttribute("aria-label", "Previous page");
    prev.disabled = state.regs.page <= 1;
    prev.addEventListener("click", function () { goToRegPage(state.regs.page - 1); });
    regPager.appendChild(prev);

    pageTokens(state.regs.page, state.regs.pages).forEach(function (token) {
      if (token === "…") {
        var dots = make("span", "pager-ellipsis", "…");
        dots.setAttribute("aria-hidden", "true");
        regPager.appendChild(dots);
        return;
      }
      var btn = make("button", "", String(token));
      btn.type = "button";
      btn.setAttribute("aria-label", "Page " + token + " of " + state.regs.pages);
      if (token === state.regs.page) {
        btn.setAttribute("aria-current", "page");
      } else {
        btn.addEventListener("click", function () { goToRegPage(token); });
      }
      regPager.appendChild(btn);
    });

    var next = make("button", "pager-step", "Next →");
    next.type = "button";
    next.setAttribute("aria-label", "Next page");
    next.disabled = state.regs.page >= state.regs.pages;
    next.addEventListener("click", function () { goToRegPage(state.regs.page + 1); });
    regPager.appendChild(next);
  }

  function goToRegPage(page) {
    if (page < 1 || page > state.regs.pages || page === state.regs.page) return;
    state.regs.page = page;
    loadRegs();
    if (regPanel) regPanel.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  }

  function clearRegSearch(shouldLoad) {
    window.clearTimeout(regSearchTimer);
    state.regs.q = "";
    state.regs.page = 1;
    if (regSearchInput) regSearchInput.value = "";
    if (shouldLoad) loadRegs();
  }

  function applyRegSearch() {
    var value = regSearchInput.value.trim();
    if (value === state.regs.q) return;
    state.regs.q = value;
    state.regs.page = 1;
    loadRegs();
  }

  if (regSearchInput) {
    regSearchInput.addEventListener("input", function () {
      window.clearTimeout(regSearchTimer);
      regSearchTimer = window.setTimeout(applyRegSearch, 280);
    });
    regSearchInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        window.clearTimeout(regSearchTimer);
        applyRegSearch();
      }
    });
  }
  if (regResetBtn) {
    regResetBtn.addEventListener("click", function () { clearRegSearch(true); });
  }
  if (regEmptyReset) {
    regEmptyReset.addEventListener("click", function () { clearRegSearch(true); });
  }
  if (regLimitSelect) {
    regLimitSelect.addEventListener("change", function () {
      var next = Number(regLimitSelect.value);
      state.regs.limit = next === 50 || next === 100 ? next : 25;
      state.regs.page = 1;
      loadRegs();
    });
  }
  if (regRetryBtn) {
    regRetryBtn.addEventListener("click", function () { loadRegs(); });
  }

  /* ---------------------------------------------------------- registration profile */
  function openReg(reg) {
    if (!reg || !regDialog) return;
    state.currentReg = reg;
    var ev = eventById(state.currentEventId);
    setText("[data-reg-initials]", initials(reg.name || reg.email));
    $("[data-reg-kicker]").textContent = "Event registration" + (ev && ev.title ? " / " + ev.title : "");
    $("[data-reg-name]").textContent = reg.name || "Registrant";

    var emailLink = $("[data-reg-email]", regDialog);
    if (reg.email) {
      emailLink.textContent = reg.email;
      emailLink.href = "mailto:" + reg.email;
    } else {
      emailLink.textContent = "No email in response";
      emailLink.removeAttribute("href");
    }
    $("[data-reg-when]").textContent = fmtRegWhen(reg);
    $("[data-reg-source]").textContent = sourceLabel(reg.source);
    $("[data-reg-event]").textContent = ev && ev.title ? ev.title : "—";

    var host = $("[data-reg-answers]", regDialog);
    host.textContent = "";
    var answers = Array.isArray(reg.answers) ? reg.answers : [];
    if (!answers.length) {
      host.appendChild(make("p", "panel-empty", "No form answers were captured for this registration."));
    } else {
      answers.forEach(function (answer) {
        var row = make("div", "reg-answer");
        row.appendChild(make("dt", "", answer.label || "Question"));
        var value = answer.value == null ? "" : String(answer.value);
        row.appendChild(make("dd", value ? "" : "is-empty", value || "—"));
        host.appendChild(row);
      });
    }
    if (regCopyBtn) regCopyBtn.disabled = !reg.email;

    if (typeof regDialog.showModal === "function") {
      if (!regDialog.open) regDialog.showModal();
    } else {
      regDialog.setAttribute("open", "");
    }
    var closeBtn = $(".member-close", regDialog);
    if (closeBtn) closeBtn.focus();
  }
  function closeReg() {
    if (!regDialog || !regDialog.open) return;
    if (typeof regDialog.close === "function") regDialog.close();
    else regDialog.removeAttribute("open");
  }
  if (regDialog) {
    $$("[data-reg-close]", regDialog).forEach(function (btn) {
      btn.addEventListener("click", closeReg);
    });
    regDialog.addEventListener("click", function (event) {
      if (event.target === regDialog) closeReg();
    });
    regDialog.addEventListener("close", function () { state.currentReg = null; });
  }
  if (regCopyBtn) {
    regCopyBtn.addEventListener("click", function () {
      if (!state.currentReg || !state.currentReg.email) return;
      var email = state.currentReg.email;
      copyText(
        email,
        function () { toast("Copied " + email + " to the clipboard."); },
        function () { toast("Couldn’t copy automatically — select the email address instead.", "error"); },
      );
    });
  }

  /* ---------------------------------------------------------- event editor dialog */
  function clearEventFormState() {
    if (!eventForm) return;
    EVENT_FIELD_NAMES.forEach(function (name) { setEventFieldError(name, ""); });
    if (eventFormError) {
      eventFormError.textContent = "";
      eventFormError.hidden = true;
    }
  }
  function setEventFieldError(name, message) {
    if (!eventForm) return;
    var input = eventForm.elements[name];
    var errorEl = eventForm.querySelector('[data-error-for="' + name + '"]');
    if (errorEl) {
      errorEl.textContent = message || "";
      errorEl.hidden = !message;
    }
    if (input && input.closest) {
      var wrap = input.closest(".field");
      if (wrap) wrap.classList.toggle("has-error", Boolean(message));
      if (message) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
  }
  function showEventFormError(message) {
    if (!eventFormError) return;
    eventFormError.textContent = message || "";
    eventFormError.hidden = !message;
  }
  function setEventSaving(on) {
    if (!eventSaveBtn) return;
    eventSaveBtn.disabled = on;
    if (eventSaveLabel) {
      if (on) eventSaveLabel.textContent = "Saving…";
      else eventSaveLabel.textContent = state.eventFormMode === "edit" ? "Save changes" : "Create event";
    }
  }
  function openEventDialog(mode, ev) {
    if (!eventDialog || !eventForm) return;
    state.eventFormMode = mode === "edit" && ev ? "edit" : "create";
    state.editingEventId = state.eventFormMode === "edit" ? ev.id : null;
    clearEventFormState();
    eventForm.reset();
    var data = ev || { title: "", date: "", time: "", venue: "", status: "open", formUrl: "", sheetUrl: "", description: "" };
    EVENT_FIELD_NAMES.forEach(function (name) {
      if (eventForm.elements[name]) eventForm.elements[name].value = data[name] || (name === "status" ? "open" : "");
    });
    eventDialogKicker.textContent = state.eventFormMode === "edit" ? "Event editor / Edit" : "Event editor / New";
    eventDialogTitle.textContent = state.eventFormMode === "edit" ? "Edit event" : "Create an event";
    if (eventSaveLabel) eventSaveLabel.textContent = state.eventFormMode === "edit" ? "Save changes" : "Create event";
    setEventSaving(false);
    if (typeof eventDialog.showModal === "function") {
      if (!eventDialog.open) eventDialog.showModal();
    } else {
      eventDialog.setAttribute("open", "");
    }
    window.setTimeout(function () {
      if (eventForm.elements.title) eventForm.elements.title.focus();
    }, 50);
  }
  function closeEventDialog() {
    if (!eventDialog || !eventDialog.open) return;
    if (typeof eventDialog.close === "function") eventDialog.close();
    else eventDialog.removeAttribute("open");
  }
  if (eventForm) {
    EVENT_FIELD_NAMES.forEach(function (name) {
      var el = eventForm.elements[name];
      if (!el) return;
      var handler = function () {
        setEventFieldError(name, "");
        showEventFormError("");
      };
      el.addEventListener("input", handler);
      el.addEventListener("change", handler);
    });
    eventForm.addEventListener("submit", function (event) {
      event.preventDefault();
      clearEventFormState();
      var values = {
        title: String(eventForm.elements.title.value || "").trim(),
        date: String(eventForm.elements.date.value || "").trim(),
        time: String(eventForm.elements.time.value || "").trim(),
        venue: String(eventForm.elements.venue.value || "").trim(),
        status: String(eventForm.elements.status.value || "open"),
        formUrl: String(eventForm.elements.formUrl.value || "").trim(),
        sheetUrl: String(eventForm.elements.sheetUrl.value || "").trim(),
        description: String(eventForm.elements.description.value || "").trim(),
      };
      var localErrors = {};
      if (values.title.length < 2 || values.title.length > 100) localErrors.title = "Give the event a title (2–100 characters).";
      if (values.formUrl && !isHttpUrl(values.formUrl)) localErrors.formUrl = "Enter a full Google Form link starting with https://";
      if (values.sheetUrl && !/\/spreadsheets\/d\/[a-zA-Z0-9-_]+/.test(values.sheetUrl) && !/^[a-zA-Z0-9-_]{20,}$/.test(values.sheetUrl)) {
        localErrors.sheetUrl = "Paste the full Google Sheets link (docs.google.com/spreadsheets/d/…).";
      }
      var errorKeys = Object.keys(localErrors);
      if (errorKeys.length) {
        errorKeys.forEach(function (key) { setEventFieldError(key, localErrors[key]); });
        var first = eventForm.elements[errorKeys[0]];
        if (first) first.focus();
        return;
      }
      setEventSaving(true);
      var editing = state.eventFormMode === "edit" && state.editingEventId;
      var request = editing
        ? api("/api/admin/events/" + encodeURIComponent(state.editingEventId), { method: "PATCH", body: values })
        : api("/api/admin/events", { method: "POST", body: values });
      request
        .then(function (data) {
          var createdId = editing ? null : data.event && data.event.id;
          closeEventDialog();
          toast(editing ? "Event updated." : "Event created. Add its Sheet or CSV to pull registrations.");
          return loadEvents().then(function () {
            if (createdId) openEvent(createdId);
          });
        })
        .catch(function (err) {
          if (handleAuthFailure(err)) return;
          if (err.fields) {
            Object.keys(err.fields).forEach(function (key) {
              if (EVENT_FIELD_NAMES.indexOf(key) >= 0) setEventFieldError(key, err.fields[key]);
            });
            var firstKey = Object.keys(err.fields)[0];
            if (firstKey && eventForm.elements[firstKey]) eventForm.elements[firstKey].focus();
          }
          showEventFormError(err.message || "Could not save the event. Please try again.");
        })
        .finally(function () {
          setEventSaving(false);
        });
    });
  }
  if (eventDialog) {
    $$("[data-event-close], [data-event-cancel]", eventDialog).forEach(function (btn) {
      btn.addEventListener("click", closeEventDialog);
    });
    eventDialog.addEventListener("click", function (event) {
      if (event.target === eventDialog) closeEventDialog();
    });
  }

  /* ---------------------------------------------------------- delete event dialog */
  function openDeleteDialog() {
    var ev = eventById(state.currentEventId);
    if (!ev || !deleteDialog) return;
    $("[data-delete-event-name]").textContent = ev.title || "this event";
    $("[data-delete-event-count]").textContent = fmtNumber(ev.registrationCount || 0);
    if (deleteConfirmBtn) {
      deleteConfirmBtn.disabled = false;
      deleteConfirmBtn.textContent = "Delete event";
    }
    if (typeof deleteDialog.showModal === "function") {
      if (!deleteDialog.open) deleteDialog.showModal();
    } else {
      deleteDialog.setAttribute("open", "");
    }
    var keep = $("[data-event-delete-cancel]", deleteDialog);
    if (keep) keep.focus();
  }
  function closeDeleteDialog() {
    if (!deleteDialog || !deleteDialog.open) return;
    if (typeof deleteDialog.close === "function") deleteDialog.close();
    else deleteDialog.removeAttribute("open");
  }
  if (deleteDialog) {
    $$("[data-event-delete-cancel]", deleteDialog).forEach(function (btn) {
      btn.addEventListener("click", closeDeleteDialog);
    });
    deleteDialog.addEventListener("click", function (event) {
      if (event.target === deleteDialog) closeDeleteDialog();
    });
    if (deleteConfirmBtn) {
      deleteConfirmBtn.addEventListener("click", function () {
        var id = state.currentEventId;
        if (!id || deleteConfirmBtn.disabled) return;
        deleteConfirmBtn.disabled = true;
        deleteConfirmBtn.textContent = "Deleting…";
        api("/api/admin/events/" + encodeURIComponent(id), { method: "DELETE" })
          .then(function () {
            closeDeleteDialog();
            closeEventDetail();
            toast("Event deleted.");
            return loadEvents();
          })
          .catch(function (err) {
            if (handleAuthFailure(err)) return;
            toast(err.message || "Could not delete that event.", "error");
            deleteConfirmBtn.disabled = false;
            deleteConfirmBtn.textContent = "Delete event";
          });
      });
    }
  }

  /* ---------------------------------------------------------- events controls */
  [eventNewBtn, eventsEmptyNewBtn].forEach(function (btn) {
    if (btn) btn.addEventListener("click", function () { openEventDialog("create", null); });
  });
  if (eventsRefreshBtn) {
    eventsRefreshBtn.addEventListener("click", function () {
      if (eventsRefreshBtn.disabled) return;
      eventsRefreshBtn.disabled = true;
      eventsRefreshBtn.classList.add("btn-loading");
      loadEvents().then(function (ok) {
        if (ok) toast("Events are up to date.");
      }).finally(function () {
        eventsRefreshBtn.disabled = false;
        eventsRefreshBtn.classList.remove("btn-loading");
      });
    });
  }
  if (eventsRetryBtn) {
    eventsRetryBtn.addEventListener("click", function () { loadEvents(); });
  }
  if (eventBackBtn) {
    eventBackBtn.addEventListener("click", closeEventDetail);
  }
  if (eventEditBtn) {
    eventEditBtn.addEventListener("click", function () {
      var ev = eventById(state.currentEventId);
      if (ev) openEventDialog("edit", ev);
    });
  }
  if (eventDeleteBtn) {
    eventDeleteBtn.addEventListener("click", openDeleteDialog);
  }
  if (eventFormLink) {
    eventFormLink.addEventListener("click", function (event) {
      if (!eventFormLink.getAttribute("href")) event.preventDefault();
    });
  }
  if (regExportLink) {
    regExportLink.addEventListener("click", function () {
      toast("Preparing your CSV download…");
    });
  }

  function resetEventsUI() {
    state.eventSeq += 1;
    state.regs.seq += 1;
    state.events = [];
    state.eventsLoaded = false;
    state.eventsLoading = false;
    state.eventsError = null;
    state.google = { sheetsConfigured: false, serviceAccountEmail: null };
    state.currentEventId = null;
    state.eventDetailOpen = false;
    state.eventFormMode = "create";
    state.editingEventId = null;
    state.sheetInputFor = null;
    state.currentReg = null;
    [eventDialog, deleteDialog, regDialog].forEach(function (dialog) {
      if (dialog && dialog.open) {
        try { dialog.close(); } catch (e) { /* ignore */ }
      }
    });
    if (eventsList) eventsList.textContent = "";
    if (eventsEmpty) eventsEmpty.hidden = true;
    if (eventsError) eventsError.hidden = true;
    if (eventsIndex) eventsIndex.hidden = false;
    if (eventDetail) eventDetail.hidden = true;
    if (eventsCountLabel) eventsCountLabel.textContent = "—";
    var evCountEl = $("[data-tab-count-events]");
    if (evCountEl) evCountEl.textContent = "—";
    resetRegsState();
    resetCsvPicker();
    hideSheetError();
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
