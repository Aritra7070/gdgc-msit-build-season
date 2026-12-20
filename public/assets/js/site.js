/* ============================================================
   GDGC MSIT — landing page behaviour
   Theme, navigation, reveals, counters, FAQ, auth drawer.
   ============================================================ */
(function () {
  "use strict";

  var root = document.documentElement;
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (sel, ctx) { return (ctx || document).querySelector(sel); };
  var $$ = function (sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); };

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
      root.classList.add("theme-switching");
      try { window.localStorage.setItem("gdgc-theme", next); } catch (e) { /* private mode */ }
      paintTheme(next);
      updateHeadTone();
      window.setTimeout(function () { root.classList.remove("theme-switching"); }, 260);
    });
  });

  /* ---------------------------------------------------------- toast */
  var toastEl = $("[data-toast]");
  var toastTimer = null;
  function toast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.hidden = false;
    window.requestAnimationFrame(function () { toastEl.classList.add("is-visible"); });
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toastEl.classList.remove("is-visible");
      window.setTimeout(function () { toastEl.hidden = true; }, 260);
    }, 3000);
  }

  /* ---------------------------------------------------------- ticker */
  var ticker = $(".ticker");
  var tickerBtn = $("[data-ticker-pause]");
  if (ticker && tickerBtn) {
    tickerBtn.addEventListener("click", function () {
      var paused = ticker.classList.toggle("is-paused");
      tickerBtn.setAttribute("aria-pressed", paused ? "true" : "false");
      tickerBtn.setAttribute("aria-label", paused ? "Play the moving strip" : "Pause the moving strip");
    });
  }

  /* ---------------------------------------------------------- reveal on scroll */
  var revealEls = $$(".reveal");
  if ("IntersectionObserver" in window && !reduceMotion) {
    var revealObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("in");
            revealObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -7% 0px" }
    );
    revealEls.forEach(function (el) { revealObserver.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add("in"); });
  }

  /* ---------------------------------------------------------- stat counters */
  function formatCount(value, pad) {
    var s = String(Math.round(value));
    if (pad) return s.padStart(Number(pad), "0");
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  var counters = $$("[data-count]");
  function runCounter(el) {
    var target = Number(el.getAttribute("data-count"));
    var suffix = el.getAttribute("data-suffix") || "";
    var pad = el.getAttribute("data-pad") || "";
    if (!target || reduceMotion) return;
    var duration = 1300;
    var start = null;
    function step(ts) {
      if (start === null) start = ts;
      var p = Math.min(1, (ts - start) / duration);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = formatCount(target * eased, pad) + suffix;
      if (p < 1) window.requestAnimationFrame(step);
      else el.textContent = formatCount(target, pad) + suffix;
    }
    window.requestAnimationFrame(step);
  }
  if (counters.length && "IntersectionObserver" in window && !reduceMotion) {
    var counterObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            runCounter(entry.target);
            counterObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.5 }
    );
    counters.forEach(function (el) { counterObserver.observe(el); });
  }

  /* ---------------------------------------------------------- scroll choreography */
  var scrollBar = $("[data-scroll-progress]");
  var hero = $("[data-hero]");
  var quote = $("[data-quote]");
  var quotePin = quote ? $(".quote-pin", quote) : null;
  var quoteLines = quote ? $$(".quote-line", quote) : [];
  var quoteMeter = quote ? $$(".quote-meter i", quote) : [];
  var tracksScroll = $("[data-tracks-scroll]");
  var tracksSticky = $("[data-tracks-sticky]");
  var tracksViewport = $("[data-tracks-viewport]");
  var tracksRail = $("[data-tracks-rail]");
  var tracksBar = $("[data-tracks-bar]");
  var tracksCurrent = $("[data-tracks-current]");
  var trackCards = tracksRail ? $$(".track-card", tracksRail) : [];
  var trackQuery = window.matchMedia("(min-width: 981px)");
  var motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  var trackState = { on: false, stages: [], last: 0, travel: 0, start: 0, index: -1 };
  var cache = { heroH: 1, quoteTop: 0, quoteTravel: 1, head: 0 };
  var ticking = false;
  var siteHead = $(".site-head");
  var darkZones = $$(".scroll-quote, .join-band, .site-foot");

  if (scrollBar || hero || quote || tracksScroll) root.classList.add("has-scroll-choreo");

  function clamp01(n) { return n < 0 ? 0 : n > 1 ? 1 : n; }
  function headHeight() {
    var value = getComputedStyle(root).getPropertyValue("--head-h");
    return parseFloat(value) || 0;
  }
  function markLit(el, on) {
    if (el && el.classList.contains("is-lit") !== on) el.classList.toggle("is-lit", on);
  }

  function resetTracks() {
    trackState.on = false;
    trackState.index = -1;
    trackState.stages = [];
    trackState.last = 0;
    root.classList.remove("has-track-scroll");
    if (tracksScroll) tracksScroll.style.height = "";
    if (tracksRail) tracksRail.style.transform = "";
    trackCards.forEach(function (card) { card.classList.remove("is-current"); });
    if (tracksCurrent) tracksCurrent.textContent = "01";
    if (tracksBar) tracksBar.style.transform = "scaleX(0)";
  }

  function layoutTracks() {
    if (
      !tracksScroll ||
      !tracksSticky ||
      !tracksViewport ||
      !tracksRail ||
      trackCards.length < 2 ||
      !trackQuery.matches ||
      reduceMotion
    ) {
      resetTracks();
      return;
    }
    root.classList.add("has-track-scroll");
    tracksRail.style.transform = "translate3d(0, 0, 0)";
    var viewportStyle = window.getComputedStyle(tracksViewport);
    var viewportPad =
      (parseFloat(viewportStyle.paddingLeft) || 0) +
      (parseFloat(viewportStyle.paddingRight) || 0);
    var innerWidth = tracksViewport.clientWidth - viewportPad;
    var cardWidth = trackCards[0].offsetWidth;
    var step = trackCards[1].offsetLeft - trackCards[0].offsetLeft;
    var maxShift = Math.max(0, tracksRail.scrollWidth - innerWidth);
    var centerOffset = Math.max(0, (innerWidth - cardWidth) / 2);
    var last = trackCards.length - 1;
    var stages = [];
    for (var i = 0; i <= last; i++) {
      stages.push(Math.max(0, Math.min(maxShift, i * step - centerOffset)));
    }
    /* Land on the full rail so the closing tile is never clipped on the right. */
    stages[last] = maxShift;
    if (step < 40 || stages[last] < 24) {
      resetTracks();
      return;
    }
    trackState.on = true;
    trackState.stages = stages;
    trackState.last = last;
    trackState.travel = stages[last] - stages[0] + Math.round(window.innerHeight * 0.16);
    trackState.start =
      tracksScroll.getBoundingClientRect().top + window.pageYOffset - (headHeight() + 18);
    tracksScroll.style.height = tracksSticky.offsetHeight + trackState.travel + "px";
    trackState.index = -1;
  }

  function measure() {
    cache.head = headHeight();
    cache.heroH = hero ? hero.offsetHeight : 1;
    if (quote) {
      cache.quoteTop = quote.getBoundingClientRect().top + window.pageYOffset;
      var pinH = quotePin ? quotePin.offsetHeight : window.innerHeight - cache.head;
      cache.quoteTravel = Math.max(1, quote.offsetHeight - pinH);
    }
  }

  function updateHeadTone() {
    if (!siteHead || !darkZones.length) return;
    /* The inversion only exists in the light theme; in dark mode the header
       already sits on ink and the CSS overrides are scoped to light. */
    var lightTheme = root.getAttribute("data-theme") !== "dark";
    var probe = siteHead.offsetHeight * 0.55;
    var dark = false;
    if (lightTheme) {
      for (var i = 0; i < darkZones.length; i++) {
        var rect = darkZones[i].getBoundingClientRect();
        if (rect.top <= probe && rect.bottom > probe) {
          dark = true;
          break;
        }
      }
    }
    if (siteHead.classList.contains("is-inverted") !== dark) {
      siteHead.classList.toggle("is-inverted", dark);
      root.classList.toggle("has-inverted-head", dark);
    }
  }

  function updateScroll() {
    ticking = false;
    var y = window.pageYOffset;
    var maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    updateHeadTone();

    if (scrollBar) scrollBar.style.transform = "scaleX(" + clamp01(y / maxScroll).toFixed(4) + ")";

    if (hero && !reduceMotion) {
      hero.style.setProperty("--hero-p", clamp01(y / Math.max(1, cache.heroH)).toFixed(4));
    }

    if (quote && quoteLines.length && !reduceMotion) {
      var qp = clamp01((y - (cache.quoteTop - cache.head)) / cache.quoteTravel);
      quote.style.setProperty("--quote-p", qp.toFixed(4));
      quoteLines.forEach(function (line, i) { markLit(line, qp >= 0.08 + i * 0.18); });
      quoteMeter.forEach(function (bar, i) { markLit(bar, qp >= 0.08 + i * 0.18); });
    }

    if (trackState.on && tracksRail) {
      var route = clamp01((y - trackState.start) / Math.max(1, trackState.travel));
      var raw = route * trackState.last;
      var lo = Math.min(trackState.last, Math.floor(raw));
      var hi = Math.min(trackState.last, lo + 1);
      var local = hi === lo ? 0 : raw - lo;
      var dx = trackState.stages[lo] + (trackState.stages[hi] - trackState.stages[lo]) * local;
      tracksRail.style.transform = "translate3d(" + -dx.toFixed(1) + "px, 0, 0)";

      var index = Math.min(trackState.last, Math.max(0, Math.round(raw)));
      if (index !== trackState.index) {
        trackState.index = index;
        trackCards.forEach(function (card, i) {
          card.classList.toggle("is-current", i === index);
        });
        if (tracksCurrent) tracksCurrent.textContent = String(index + 1).padStart(2, "0");
      }
      if (tracksBar) {
        var endShift = trackState.stages[trackState.last] || 1;
        tracksBar.style.transform = "scaleX(" + clamp01(dx / endShift).toFixed(4) + ")";
      }
    }
  }

  function refreshLayout() {
    layoutTracks();
    measure();
    updateScroll();
    updateHeadTone();
  }

  function requestScroll() {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(updateScroll);
  }

  if (scrollBar || hero || quote || tracksScroll) {
    refreshLayout();
    window.addEventListener("scroll", requestScroll, { passive: true });
    var resizeTimer = 0;
    function scheduleLayout() {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(refreshLayout, 120);
    }
    window.addEventListener("resize", scheduleLayout);
    window.addEventListener("load", refreshLayout);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refreshLayout);
    if ("ResizeObserver" in window) {
      new ResizeObserver(scheduleLayout).observe(document.body);
    }
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) requestScroll();
    });
    if (trackQuery.addEventListener) trackQuery.addEventListener("change", refreshLayout);
    else if (trackQuery.addListener) trackQuery.addListener(refreshLayout);
    if (motionQuery.addEventListener) {
      motionQuery.addEventListener("change", function (e) {
        reduceMotion = e.matches;
        if (reduceMotion) {
          if (hero) hero.style.removeProperty("--hero-p");
          if (quote) quote.style.removeProperty("--quote-p");
          quoteLines.concat(quoteMeter).forEach(function (el) { markLit(el, false); });
        }
        refreshLayout();
      });
    }
  }

  /* ---------------------------------------------------------- active nav link */
  var navLinks = $$(".main-nav a");
  var sections = navLinks
    .map(function (a) { return document.getElementById(a.getAttribute("href").slice(1)); })
    .filter(Boolean);
  if (sections.length && "IntersectionObserver" in window) {
    var navObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          navLinks.forEach(function (a) {
            a.classList.toggle("is-active", a.getAttribute("href") === "#" + entry.target.id);
          });
        });
      },
      { rootMargin: "-45% 0px -50% 0px", threshold: 0 }
    );
    sections.forEach(function (s) { navObserver.observe(s); });
  }

  /* ---------------------------------------------------------- FAQ accordion */
  var faqButtons = $$(".faq-q");
  faqButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      var expanded = btn.getAttribute("aria-expanded") === "true";
      faqButtons.forEach(function (other) {
        other.setAttribute("aria-expanded", "false");
        var panel = document.getElementById(other.getAttribute("aria-controls"));
        if (panel) panel.hidden = true;
      });
      if (!expanded) {
        btn.setAttribute("aria-expanded", "true");
        var target = document.getElementById(btn.getAttribute("aria-controls"));
        if (target) target.hidden = false;
      }
    });
  });

  /* ---------------------------------------------------------- mobile menu */
  var menuDialog = $("#menu-dialog");
  function openMenu() {
    if (!menuDialog) return;
    if (typeof menuDialog.showModal === "function") menuDialog.showModal();
    else menuDialog.setAttribute("open", "");
    document.body.style.overflow = "hidden";
  }
  function closeMenu() {
    if (!menuDialog) return;
    if (menuDialog.open) menuDialog.close();
    document.body.style.overflow = "";
  }
  $$("[data-open-menu]").forEach(function (b) { b.addEventListener("click", openMenu); });
  if (menuDialog) {
    $$("[data-close-menu]", menuDialog).forEach(function (el) {
      el.addEventListener("click", function (e) {
        if (el.tagName === "A") {
          closeMenu();
          return;
        }
        closeMenu();
      });
    });
    menuDialog.addEventListener("cancel", function () { document.body.style.overflow = ""; });
  }

  /* ---------------------------------------------------------- auth drawer */
  var authDialog = $("#auth-dialog");
  var joinForm = $("#join-form");
  var loginForm = $("#login-form");
  var joinSuccess = $("[data-join-success]");
  var authState = { user: null };
  var lastTrigger = null;

  function setAuthTab(tab, focusFirst) {
    if (!authDialog) return;
    $$("[data-auth-tab]", authDialog).forEach(function (btn) {
      var active = btn.getAttribute("data-auth-tab") === tab;
      if (btn.getAttribute("role") === "tab") {
        btn.setAttribute("aria-selected", active ? "true" : "false");
        btn.setAttribute("tabindex", active ? "0" : "-1");
      }
    });
    $$(".auth-panel", authDialog).forEach(function (panel) {
      panel.hidden = panel.id !== "panel-" + tab;
    });
    clearFormState(joinForm);
    clearFormState(loginForm);
    if (focusFirst) {
      var panel = $("#panel-" + tab);
      var field = panel ? panel.querySelector("input:not([type=hidden]), button[type=submit]") : null;
      if (field) window.setTimeout(function () { field.focus(); }, 60);
    }
  }

  function openAuth(tab, trigger) {
    if (!authDialog) return;
    if (authState.user) {
      window.location.href = "/portal.html";
      return;
    }
    lastTrigger = trigger || document.activeElement;
    if (menuDialog && menuDialog.open) closeMenu();
    /* if a previous registration succeeded, start fresh on the join tab */
    setAuthTab(tab || "join", false);
    resetJoinSuccess();
    if (typeof authDialog.showModal === "function") {
      if (!authDialog.open) authDialog.showModal();
    } else {
      authDialog.setAttribute("open", "");
    }
    document.body.style.overflow = "hidden";
    window.setTimeout(function () {
      var active = $('.auth-tabs [aria-selected="true"]', authDialog);
      if (active && tab !== "join") active.focus();
    }, 80);
  }
  function closeAuth() {
    if (!authDialog) return;
    if (authDialog.open) authDialog.close();
    document.body.style.overflow = "";
  }
  function resetJoinSuccess() {
    if (!joinForm || !joinSuccess) return;
    if (!joinSuccess.hidden) {
      joinSuccess.hidden = true;
      joinForm.hidden = false;
      joinForm.reset();
      clearFormState(joinForm);
      var meter = $("#password-strength");
      if (meter) meter.removeAttribute("data-strength");
    }
  }

  if (authDialog) {
    authDialog.addEventListener("click", function (e) {
      if (e.target === authDialog) closeAuth();
    });
    authDialog.addEventListener("close", function () {
      document.body.style.overflow = "";
      if (lastTrigger && typeof lastTrigger.focus === "function") {
        try { lastTrigger.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
      }
    });
    $$("[data-close-auth]", authDialog).forEach(function (b) {
      b.addEventListener("click", closeAuth);
    });
    $$("[data-auth-tab]", authDialog).forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (btn.getAttribute("role") === "tab") {
          setAuthTab(btn.getAttribute("data-auth-tab"), false);
        } else {
          resetJoinSuccess();
          setAuthTab(btn.getAttribute("data-auth-tab"), true);
        }
      });
      btn.addEventListener("keydown", function (e) {
        if (btn.getAttribute("role") !== "tab") return;
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        var nextTab = btn.getAttribute("data-auth-tab") === "join" ? "login" : "join";
        setAuthTab(nextTab, false);
        $('[data-auth-tab="' + nextTab + '"]', authDialog).focus();
      });
    });
  }

  document.addEventListener("click", function (e) {
    var trigger = e.target.closest ? e.target.closest("[data-open-auth]") : null;
    if (!trigger) return;
    e.preventDefault();
    openAuth(trigger.getAttribute("data-open-auth") || "join", trigger);
  });

  /* password visibility + strength */
  $$("[data-toggle-password]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var input = document.getElementById(btn.getAttribute("data-toggle-password"));
      if (!input) return;
      var show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.setAttribute("aria-pressed", show ? "true" : "false");
      btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
      input.focus();
    });
  });
  var joinPassword = $("#join-password");
  var strength = $("#password-strength");
  if (joinPassword && strength) {
    joinPassword.addEventListener("input", function () {
      var v = joinPassword.value;
      var score = 0;
      if (v.length >= 8) score += 1;
      if (/[A-Za-z]/.test(v) && /\d/.test(v)) score += 1;
      if (v.length >= 12 && /[^A-Za-z0-9]/.test(v)) score += 1;
      if (!v) strength.removeAttribute("data-strength");
      else strength.setAttribute("data-strength", String(Math.max(1, score)));
    });
  }

  /* ---------------------------------------------------------- form helpers */
  function setFieldError(form, name, message) {
    var input = form.elements[name];
    var errorEl = form.querySelector('[data-error-for="' + name + '"]');
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    }
    if (input && input.closest) {
      var wrap = input.closest(".field");
      if (wrap) wrap.classList.add("has-error");
      input.setAttribute("aria-invalid", "true");
    }
  }
  function clearFieldError(form, name) {
    var input = form.elements[name];
    var errorEl = form.querySelector('[data-error-for="' + name + '"]');
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = "";
    }
    if (input && input.closest) {
      var wrap = input.closest(".field");
      if (wrap) wrap.classList.remove("has-error");
      input.removeAttribute("aria-invalid");
    }
  }
  function clearFormState(form) {
    if (!form) return;
    $$(".field-error", form).forEach(function (el) { el.hidden = true; el.textContent = ""; });
    $$(".field.has-error", form).forEach(function (el) { el.classList.remove("has-error"); });
    $$("[aria-invalid]", form).forEach(function (el) { el.removeAttribute("aria-invalid"); });
    var general = $("[data-form-error]", form);
    if (general) { general.hidden = true; general.textContent = ""; }
  }
  function showFormError(form, message) {
    var el = $("[data-form-error]", form);
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
  }
  function setLoading(form, loading) {
    var btn = $("[data-submit]", form);
    if (!btn) return;
    btn.disabled = loading;
    var label = $(".btn-label", btn);
    var wait = $(".btn-loading", btn);
    if (label) label.hidden = loading;
    if (wait) wait.hidden = !loading;
  }
  $$(".field input, .field select, .field textarea").forEach(function (input) {
    input.addEventListener("input", function () {
      var form = input.closest("form");
      if (form && input.name) clearFieldError(form, input.name);
    });
    input.addEventListener("change", function () {
      var form = input.closest("form");
      if (form && input.name) clearFieldError(form, input.name);
    });
  });

  function postJson(url, payload) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    }).then(function (res) {
      return res.json().catch(function () { return { ok: false, error: { message: "Unexpected server response." } }; }).then(function (data) {
        return { status: res.status, data: data };
      });
    });
  }

  /* ---------------------------------------------------------- auth state in UI */
  document.addEventListener("click", function (e) {
    var el = e.target && e.target.closest ? e.target.closest("[data-member-href]") : null;
    if (!el) return;
    e.preventDefault();
    window.location.href = el.getAttribute("data-member-href");
  });

  function paintAuthUi(user) {
    authState.user = user && user.role === "member" ? user : null;
    var admin = user && user.role === "admin";
    var label = $("[data-auth-label]");
    if (label) {
      if (authState.user) {
        label.textContent = "My member card";
        label.setAttribute("href", "/portal.html");
        label.classList.add("is-member");
        label.removeAttribute("data-open-auth");
      } else if (admin) {
        label.textContent = "Organizer console";
        label.setAttribute("href", "/admin.html");
        label.classList.add("is-member");
        label.removeAttribute("data-open-auth");
      } else {
        label.textContent = "Log in";
        label.setAttribute("href", "#");
        label.classList.remove("is-member");
        label.setAttribute("data-open-auth", "login");
      }
    }
    var signedIn = Boolean(authState.user || admin);
    $$(".head-join").forEach(function (btn) { btn.hidden = signedIn; });
    if (signedIn) {
      var target = authState.user ? "/portal.html" : "/admin.html";
      var ctaLabel = authState.user ? "My member card" : "Organizer console";
      $$('[data-open-auth="login"]').forEach(function (el) { el.hidden = true; });
      $$('[data-open-auth="join"]').forEach(function (el) {
        el.removeAttribute("data-open-auth");
        el.setAttribute("data-member-href", target);
        el.textContent = ctaLabel;
        if (el.tagName === "A") el.setAttribute("href", target);
      });
    }
  }
  fetch("/api/auth/me", { credentials: "same-origin", headers: { "Accept": "application/json" } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) { if (data && data.user) paintAuthUi(data.user); })
    .catch(function () { /* offline: stay in guest mode */ });

  /* ---------------------------------------------------------- join form */
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  function validateJoin(values) {
    var errors = {};
    if (!values.name || values.name.trim().length < 2) errors.name = "Enter your full name.";
    if (!EMAIL_RE.test(values.email || "")) errors.email = "Enter a valid email address.";
    if (!values.password || values.password.length < 8) errors.password = "Use at least 8 characters.";
    else if (!/[A-Za-z]/.test(values.password) || !/\d/.test(values.password)) errors.password = "Include at least one letter and one number.";
    if (!values.branch) errors.branch = "Choose your branch.";
    if (!values.year) errors.year = "Choose your year of study.";
    if (!values.track) errors.track = "Choose a track that interests you.";
    if (values.github) {
      try {
        var u = new URL(values.github);
        if (!/^https?:$/.test(u.protocol)) throw new Error("bad");
      } catch (e) {
        errors.github = "Enter a full link starting with https://";
      }
    }
    return errors;
  }

  if (joinForm) {
    joinForm.addEventListener("submit", function (e) {
      e.preventDefault();
      clearFormState(joinForm);
      var fd = new FormData(joinForm);
      var values = {
        name: String(fd.get("name") || "").trim(),
        email: String(fd.get("email") || "").trim(),
        password: String(fd.get("password") || ""),
        branch: String(fd.get("branch") || ""),
        year: String(fd.get("year") || ""),
        track: String(fd.get("track") || ""),
        github: String(fd.get("github") || "").trim(),
        motivation: String(fd.get("motivation") || "").trim(),
        website: String(fd.get("website") || ""),
      };
      var errors = validateJoin(values);
      var keys = Object.keys(errors);
      if (keys.length) {
        keys.forEach(function (k) { setFieldError(joinForm, k, errors[k]); });
        var first = joinForm.elements[keys[0]];
        if (first && first.focus) first.focus();
        return;
      }
      setLoading(joinForm, true);
      postJson("/api/auth/register", values)
        .then(function (result) {
          var data = result.data;
          if (data && data.ok) {
            if (data.user) {
              paintAuthUi(data.user);
              $("[data-success-name]", joinSuccess).textContent = data.user.name.split(" ")[0];
              $("[data-success-id]", joinSuccess).textContent = data.user.memberId;
              joinForm.hidden = true;
              joinSuccess.hidden = false;
              var heading = $("h3", joinSuccess);
              if (heading) { heading.setAttribute("tabindex", "-1"); heading.focus(); }
            } else {
              showFormError(joinForm, "Something blocked that submission. Please try again.");
            }
            return;
          }
          var error = (data && data.error) || {};
          if (error.fields) {
            var bad = Object.keys(error.fields);
            bad.forEach(function (k) { setFieldError(joinForm, k, error.fields[k]); });
            if (bad.length && joinForm.elements[bad[0]]) joinForm.elements[bad[0]].focus();
          }
          showFormError(joinForm, error.message || "We could not create your card. Please try again.");
        })
        .catch(function () {
          showFormError(joinForm, "Could not reach the server. Check your connection and try again.");
        })
        .finally(function () { setLoading(joinForm, false); });
    });
  }

  if (loginForm) {
    loginForm.addEventListener("submit", function (e) {
      e.preventDefault();
      clearFormState(loginForm);
      var fd = new FormData(loginForm);
      var values = { email: String(fd.get("email") || "").trim(), password: String(fd.get("password") || "") };
      var errors = {};
      if (!EMAIL_RE.test(values.email)) errors.email = "Enter the email you registered with.";
      if (!values.password) errors.password = "Enter your password.";
      if (Object.keys(errors).length) {
        Object.keys(errors).forEach(function (k) { setFieldError(loginForm, k, errors[k]); });
        return;
      }
      setLoading(loginForm, true);
      postJson("/api/auth/login", values)
        .then(function (result) {
          var data = result.data;
          if (data && data.ok) {
            window.location.href = "/portal.html";
            return;
          }
          var error = (data && data.error) || {};
          if (error.fields) {
            Object.keys(error.fields).forEach(function (k) { setFieldError(loginForm, k, error.fields[k]); });
          }
          showFormError(loginForm, error.message || "Could not log you in. Please try again.");
        })
        .catch(function () {
          showFormError(loginForm, "Could not reach the server. Check your connection and try again.");
        })
        .finally(function () { setLoading(loginForm, false); });
    });
  }

  /* ---------------------------------------------------------- deep links */
  var params = new URLSearchParams(window.location.search);
  var requested = params.get("auth");
  if (requested === "login" || requested === "join") {
    window.setTimeout(function () {
      openAuth(requested, null);
      params.delete("auth");
      var qs = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (qs ? "?" + qs : "") + "#" + (requested === "login" ? "join" : "top"));
    }, 140);
  } else if (params.get("verified") === "1") {
    window.setTimeout(function () { toast("You’re signed in."); }, 500);
  }
})();
