/* TheraChart EMR — application shell.
   Routing, role/license gating, patient management, clinical documents with
   voice dictation + body mapping (the core feature), calendar, privacy panel.
   All data stays on this device (see store.js). */

(() => {
  "use strict";

  const S = window.TheraStore;
  const PR = window.TheraParser;
  const CL = window.TheraClinical; // billing rules, outcome measures, goals
  const VD = window.TheraValidate; // intake guardrails: phone shapes, date bounds, duplicates
  S.load();

  const app = document.getElementById("app");
  const modalRoot = document.getElementById("modalRoot");

  /* TheraChart logo — clipboard + rising bar chart + breakout arrow, with the
     spine motif. Recreated as clean SVG so it scales crisply and is truly
     transparent (no baked-in checkerboard). */
  // "Vertebrae" mark (brand handoff 1b): spine segments as a stacked data
  // column — tapering, darkening teal bars on a deep-teal tile. The tile is
  // part of the mark, so it needs no wrapper background.
  const LOGO_MARK = `<svg viewBox="0 0 56 56" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect width="56" height="56" rx="14" fill="#0B4F4A"/>
  <rect x="20" y="10" width="16" height="7" rx="3.5" fill="#5EEAD4"/>
  <rect x="17" y="20" width="22" height="7" rx="3.5" fill="#2DD4BF"/>
  <rect x="20" y="30" width="16" height="7" rx="3.5" fill="#14B8A6"/>
  <rect x="23" y="40" width="10" height="7" rx="3.5" fill="#0D9488"/>
</svg>`;
  const printArea = document.getElementById("printArea");

  /* ---------------- helpers ---------------- */

  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));

  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

  /* Dictation is paused unless the server turns it on (THERACHART_DICTATION=1,
     see DICTATION_ENABLED in server.js). Every microphone control, recorder,
     language picker and dictation-only setting asks this before it draws, so
     with it off the app is a typed-findings EMR with no trace of the mic. */
  const dictationOn = () => !!(window.TheraSync && window.TheraSync.dictation);
  /* A bare "YYYY-MM-DD" is a calendar day, not an instant: new Date() reads it
     as midnight UTC, which west of Greenwich shows as the day before. Read it
     as local midnight instead. Timestamps are unchanged. */
  const asLocalDay = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(String(iso)) ? `${iso}T00:00:00` : iso);
  const fmtDate = (iso) =>
    iso ? new Date(asLocalDay(iso)).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" }) : "—";
  const fmtTime = (iso) =>
    iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "—";
  const fmtDT = (iso) => (iso ? `${fmtDate(iso)} · ${fmtTime(iso)}` : "—");
  // "Oct 29", with the year only when it isn't this one
  const fmtShortDate = (iso) => {
    const d = new Date(asLocalDay(iso));
    return d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
  };
  // "Oct 29 · 7:00 AM" — the year only when it isn't this one, for tight tables
  const fmtShortDT = (iso) => {
    if (!iso) return "—";
    const d = new Date(iso);
    const opts = { month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) };
    return `${d.toLocaleDateString([], opts)} · ${fmtTime(iso)}`;
  };
  // reminder channels are stored as "email+sms" / "sms"; shown as words
  const channelLabel = (m) => String(m || "").split("+").map((x) => (x.trim().toLowerCase() === "sms" ? "SMS" : x.trim().charAt(0).toUpperCase() + x.trim().slice(1))).join(" + ");
  const fmtBytes = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : n >= 1024 ? Math.round(n / 1024) + " KB" : n + " B");
  /* Money, always with its sign. Whole pesos read as whole pesos; a price
     with centavos keeps both digits rather than being rounded into a figure
     that won't reconcile with the receipt. */
  const peso = (n) => {
    const v = Number(n) || 0;
    return `₱${v.toLocaleString("en-PH", {
      minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
      maximumFractionDigits: 2,
    })}`;
  };
  /* Billing is shown with made-up amounts for now: real prices are not decided.
     Every screen or file that shows a billing amount says so — the notice at
     the top, and a tag beside the figure, because a notice scrolls away and a
     downloaded sheet never had one. */
  const hypoNotice = `<div class="banner warn hypo-notice" role="note"><b>Hypothetical amounts.</b> The peso figures on this page are made-up examples that show how billing works. They are not real prices.</div>`;
  const hypoPeso = (n) => `${peso(n)}<small class="hypo-tag">example</small>`;
  // local calendar date (UTC slices shift the date near midnight in +/- zones)
  const localIso = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const todayIso = () => localIso(new Date());
  /* The day a timestamp falls on HERE. Its first ten characters are the day in
     London: in Manila a note written before 8 AM would count as yesterday's. */
  const dayOf = (iso) => localIso(new Date(asLocalDay(iso)));
  const nowTime = () =>
    new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const initials = (name) =>
    name.split(/[\s,]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const age = (dob) => {
    if (!dob) return "—";
    // compare calendar parts directly — new Date("YYYY-MM-DD") is UTC midnight,
    // which shifts the birthday a day in local time and miscounts near it
    const [y, mo, day] = String(dob).split("-").map(Number);
    if (!y) return "—";
    const n = new Date();
    let a = n.getFullYear() - y;
    if (n.getMonth() + 1 < mo || (n.getMonth() + 1 === mo && n.getDate() < day)) a--;
    return a;
  };

  const ICON = {
    // Nav icon set from the brand handoff (24×24, currentColor stroke).
    clock: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    dash: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18"/><path d="M7 14l2.5 2.5L12 13l2 2 3-4"/></svg>',
    people: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    // a page inside scanner corners
    scan: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
    cal: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
    shield: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1Z"/><path d="m9 12 2 2 4-4"/></svg>',
    gear: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="13" rx="2"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/><circle cx="12" cy="14" r="1.6"/><path d="M12 15.6V18"/></svg>',
    user: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M5 21c0-3.9 3.1-7 7-7s7 3.1 7 7"/></svg>',
    back: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 3.5L5 8l4.5 4.5"/></svg>',
    signout: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2.5H3.5A1.5 1.5 0 002 4v8a1.5 1.5 0 001.5 1.5H6M10.5 11l3-3-3-3M13 8H6"/></svg>',
    logo: LOGO_MARK,
    spark: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M8 1.5l1.6 4.9 4.9 1.6-4.9 1.6L8 14.5l-1.6-4.9L1.5 8l4.9-1.6z"/></svg>',
    wrench: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z"/></svg>',
    flask: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"/><path d="M10 3v6.5L4.8 18a2 2 0 0 0 1.7 3h11a2 2 0 0 0 1.7-3L14 9.5V3"/><path d="M7.2 14h9.6"/></svg>',
    building: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16"/><path d="M15 21V10h2a2 2 0 0 1 2 2v9"/><path d="M9 7h2M9 11h2M9 15h2"/></svg>',
  };

  /* How much of the top of the window the app's own bar covers. On a phone the
     sidebar becomes a FIXED top bar, so anything scrolled to "the top" lands
     underneath it; on a wide screen it is a side rail and covers nothing. */
  function topBarCover() {
    const bar = document.querySelector(".sidebar");
    if (!bar || getComputedStyle(bar).position !== "fixed") return 0;
    const r = bar.getBoundingClientRect();
    return r.top <= 0 && r.width > window.innerWidth / 2 ? Math.max(0, r.bottom) : 0;
  }

  /* scroll memory: return to where you were when navigating back */
  const scrollMem = {};
  function restoreScroll(hash) {
    // same key the scroll listener writes: the bare home URL is "#/dashboard"
    requestAnimationFrame(() => window.scrollTo(0, scrollMem[hash || "#/dashboard"] || 0));
  }

  /* ================= THE PHONE'S OWN BACK =================
     Android's Back button and the iPhone's edge swipe walk the browser's
     history, so that history has to match what is on screen. Two rules:

     1. The app's Back GOES back. It used to set the previous screen's address,
        which adds a new entry: the phone's Back then reopened the chart you had
        just left.
     2. An open pop-up is an entry of its own, so the phone's Back closes it and
        nothing else, instead of changing the page behind it.

     Each entry is stamped with how deep it is (n), the addresses under it
     (trail, nearest last) and whether it is a pop-up's entry (sheet). Closing a
     pop-up any other way leaves its entry behind, unused: it shows the same
     page, the next pop-up reuses it, and Back steps over it. Removing it there
     and then would mean an asynchronous history.back() racing whatever screen
     the same tap opens next, and losing that race loses the tap. */
  const TRAIL_MAX = 60;
  const homeHash = (h) => (h === "" || h === "#" || h === "#/" ? "#/dashboard" : h);
  const stampOf = () => { const s = history.state; return s && Array.isArray(s.trail) ? s : null; };
  const writeStamp = (how, stamp, hash) => {
    try { history[how](stamp, "", hash); return true; } catch (_) { return false; } // Safari rate-limits these
  };
  let entry = stampOf();
  if (!entry) { entry = { n: 0, trail: [], sheet: false }; writeStamp("replaceState", entry); }
  let entryHash = location.hash;
  let newestEntry = entry.n;
  let goingBack = null; // the pending fallback of a Back that is still on its way
  const entryAbove = (sheet) => ({
    n: entry.n + 1, sheet, trail: [...entry.trail, entry.sheet ? null : entryHash].slice(-TRAIL_MAX),
  });

  /* What is open over the page, topmost first, and how each one closes. Read
     from the page itself, so a layer a redraw took away can't swallow a Back. */
  const clickOn = (id) => () => { const b = document.getElementById(id); if (b) b.click(); };
  const LAYERS = [
    ["#modalRoot .modal", () => dismissModal()],
    ["#focusEdBackdrop", () => closeFocusOverlay && closeFocusOverlay()],
    ["#bugBackdrop:not([hidden])", clickOn("bugCancel")],
    ["#wtBackdrop:not([hidden])", clickOn("wtClose")],
    ["#assistantDrawer.open", clickOn("asstClose")],
  ];
  const topLayer = () => LAYERS.find(([sel]) => document.querySelector(sel));

  // call when something opens over the page
  function layerOpened() {
    syncEntry();
    if (entry.sheet) return; // stacked on, or reusing, an entry that is already there
    const above = entryAbove(true);
    if (!writeStamp("pushState", above)) return;
    entry = above;
    newestEntry = entry.n;
  }

  /* Catch up with wherever the browser now is. Runs on popstate and again on
     hashchange (not every browser fires the first for a link), and does nothing
     the second time. */
  function syncEntry() {
    const now = stampOf();
    if (!now) {
      // no stamp: a link just made this entry — or re-made the current one,
      // which is what a link to the address you are already at does
      if (location.hash !== entryHash) { entry = entryAbove(false); newestEntry = entry.n; }
      entryHash = location.hash;
      writeStamp("replaceState", entry);
      return;
    }
    if (now.n === entry.n) return;
    clearTimeout(goingBack); goingBack = null;
    const was = entry;
    entry = now;
    entryHash = location.hash;
    if (now.n > was.n) { if (now.sheet && now.n < newestEntry) history.go(1); return; } // Forward, over a closed pop-up
    if (now.sheet) {                                                                   // Back, over a closed pop-up
      entry = { ...now, sheet: false }; // so arriving on the page under it isn't read as leaving a pop-up
      history.go(-1);
      return;
    }
    if (!was.sheet || now.n !== was.n - 1) return;                                     // Back, to another screen
    const layer = topLayer();
    if (!layer) { history.go(-1); return; } // it was closed already: carry on to the screen before
    if (!idleLocked) layer[1]();
    if (topLayer()) history.go(1);          // locked, unsaved changes, or another layer under it
  }
  window.addEventListener("popstate", syncEntry);
  window.addEventListener("hashchange", syncEntry);

  // change the address of the entry we are on, without adding one; false if the
  // browser refused, and the caller should go there the ordinary way
  function swapAddress(hash) {
    const swapped = { ...entry, sheet: false };
    if (!writeStamp("replaceState", swapped, hash)) return false;
    entry = swapped;
    entryHash = location.hash;
    return true;
  }
  // the app's own Back: really go back when that screen is behind us
  function goBackTo(hash) {
    if (goingBack) return; // a second tap while the first is on its way
    syncEntry();
    const at = entry.trail.map((h) => (h === null ? null : homeHash(h))).lastIndexOf(homeHash(hash));
    if (at >= 0) {
      goingBack = setTimeout(() => { goingBack = null; location.hash = hash; }, 800); // never a dead button
      history.go(at - entry.trail.length);
      return;
    }
    // opened from a link or a reload: that screen takes this one's place
    const oldURL = location.href;
    if (!swapAddress(hash)) { location.hash = hash; return; }
    window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: location.href }));
  }

  /* Every app modal is a real dialog: announced as one and named by its
     heading, focus moves in on open (first field, else the dialog itself),
     Tab cycles inside it, Escape dismisses it the same as a backdrop click,
     and focus goes back to whatever opened it. Callers that want a different
     starting point (a Confirm button) still just .focus() it after this. */
  let modalOpener = null;
  let modalSettle = null; // tells whoever is waiting on this modal that it went away unanswered
  let modalCancel = null; // a form's own way out, when it has unsaved changes to ask about
  // put away without an answer: the backdrop, Escape, or the phone's Back
  function dismissModal() { if (modalCancel) modalCancel(); else closeModal(); }
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  function showModal(html) {
    if (modalSettle) closeModal(); // a question this one replaces is answered "no"
    modalCancel = null;
    if (!modalRoot.querySelector(".modal")) modalOpener = document.activeElement;
    modalRoot.innerHTML = `<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true" tabindex="-1">${html}</div></div>`;
    modalRoot.querySelector(".modal-backdrop").addEventListener("click", (e) => {
      if (e.target.classList.contains("modal-backdrop")) dismissModal();
    });
    layerOpened();
    const m = modalRoot.querySelector(".modal");
    const head = m.querySelector("h1, h2, h3");
    if (head) { head.id = head.id || "modalTitle"; m.setAttribute("aria-labelledby", head.id); }
    (m.querySelector("input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled])") || m).focus();
    return m;
  }
  function closeModal() {
    modalRoot.innerHTML = "";
    modalCancel = null;
    if (modalOpener && modalOpener.isConnected) modalOpener.focus();
    modalOpener = null;
    const settle = modalSettle; modalSettle = null;
    if (settle) settle();
  }

  /* Accessible replacement for browser confirm(): clear verbs, styled buttons,
     keyboard trap + Escape, never breaks PWA fullscreen immersion. */
  function confirmModal({ title, body, confirmLabel = "Confirm", cancelLabel = "Cancel", danger = false }) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (settled) return; settled = true; closeModal(); resolve(v); };
      const m = showModal(`
        <h2>${esc(title || "Please confirm")}</h2>
        <p style="font-size:14px; line-height:1.5; white-space:pre-line">${esc(body || "")}</p>
        <div class="modal-actions">
          <button class="btn" id="cmCancel" type="button">${esc(cancelLabel)}</button>
          <button class="btn ${danger ? "danger" : "primary"}" id="cmOk" type="button">${esc(confirmLabel)}</button>
        </div>`);
      m.querySelector("#cmCancel").addEventListener("click", () => done(false));
      m.querySelector("#cmOk").addEventListener("click", () => done(true));
      m.querySelector(danger ? "#cmCancel" : "#cmOk").focus();
      // however it goes away — backdrop, Escape, Back, a redraw — that is a "no"
      modalSettle = () => done(false);
    });
  }

  /* Lightweight non-blocking toast stack (bottom-center). Optional Undo/action
     button keeps routine confirmations out of modal alerts. */
  let toastRoot = null;
  function showToast(msg, opts = {}) {
    if (!toastRoot || !toastRoot.isConnected) {
      toastRoot = document.createElement("div");
      toastRoot.className = "toast-stack";
      toastRoot.setAttribute("role", "status");
      toastRoot.setAttribute("aria-live", "polite");
      document.body.appendChild(toastRoot);
    }
    const el = document.createElement("div");
    el.className = "toast" + (opts.tone ? " " + opts.tone : "");
    el.innerHTML = `<span class="toast-msg">${esc(msg)}</span>${opts.actionLabel ? `<button class="toast-act" type="button">${esc(opts.actionLabel)}</button>` : ""}`;
    toastRoot.appendChild(el);
    let gone = false;
    const dismiss = () => {
      if (gone) return; gone = true;
      el.classList.add("out");
      setTimeout(() => el.remove(), 220);
    };
    if (opts.actionLabel && opts.onAction) {
      el.querySelector(".toast-act").addEventListener("click", () => { dismiss(); opts.onAction(); });
    }
    setTimeout(dismiss, opts.duration || (opts.actionLabel ? 5500 : 3200));
    return dismiss;
  }

  /* ---- Focused full-screen text editor overlay (mobile auto-open on tap + desktop expand button) ---- */
  function autoSizeNoteTa(t) {
    if (!t || t.tagName !== "TEXTAREA") return;
    t.style.height = "auto";
    const h = Math.max(84, Math.min(t.scrollHeight + 2, 260));
    t.style.height = h + "px";
  }

  /* Shared viewport framing + mobile keyboard-dismiss auto-close for focus overlays.
     On phones, when the user dismisses the on-screen keyboard (iOS Done/swipe or
     Android Back), the overlay closes cleanly instead of stretching to full height. */
  function bindFocusOverlayChrome(backdrop, card, close, { readOnly = false } = {}) {
    let lastCardTouch = 0;
    let kbWasOpen = false;
    let blurTimer = null;
    const markTouch = () => { lastCardTouch = Date.now(); };
    card.addEventListener("pointerdown", markTouch, true);
    card.addEventListener("touchstart", markTouch, { capture: true, passive: true });

    const syncViewport = () => {
      const vv = window.visualViewport;
      if (vv && window.innerWidth <= 720) {
        const shrink = window.innerHeight - vv.height;
        if (shrink > 120) kbWasOpen = true;
        if (!readOnly && kbWasOpen && shrink < 80 && (Date.now() - lastCardTouch > 350)) {
          close();
          return;
        }
        backdrop.style.top = vv.offsetTop + "px";
        backdrop.style.left = vv.offsetLeft + "px";
        backdrop.style.width = vv.width + "px";
        backdrop.style.height = vv.height + "px";
      } else {
        backdrop.style.top = "";
        backdrop.style.left = "";
        backdrop.style.width = "";
        backdrop.style.height = "";
      }
    };
    syncViewport();

    const onFocusOut = () => {
      if (readOnly || window.innerWidth > 720) return;
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (Date.now() - lastCardTouch < 380) return;
        const active = document.activeElement;
        if (!active || !card.contains(active)) close();
      }, 100);
    };
    card.addEventListener("focusout", onFocusOut);

    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", syncViewport);
      window.visualViewport.addEventListener("scroll", syncViewport);
    }

    let downOnBackdrop = false;
    backdrop.addEventListener("pointerdown", (e) => { downOnBackdrop = (e.target === backdrop); });
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop && downOnBackdrop) close(); });

    return () => {
      clearTimeout(blurTimer);
      card.removeEventListener("pointerdown", markTouch, true);
      card.removeEventListener("touchstart", markTouch, true);
      card.removeEventListener("focusout", onFocusOut);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener("resize", syncViewport);
        window.visualViewport.removeEventListener("scroll", syncViewport);
      }
    };
  }

  /* The open editor's close(), if one is up. It hangs off <body>, so nothing
     about drawing the next screen removes it: leaving the note has to. */
  let closeFocusOverlay = null;

  function openFocusEditor(sourceTa, opts = {}) {
    if (!sourceTa || document.getElementById("focusEdBackdrop")) return;
    const readOnly = !!(opts.readOnly || sourceTa.disabled || sourceTa.readOnly);
    const title = opts.title || sourceTa.getAttribute("aria-label") || "Edit note";
    const actionLabel = readOnly ? "" : (opts.actionLabel || "");
    const hint = opts.hint || (readOnly ? "Read-only — tap outside or Close to return" : "Saved automatically · Tap outside to return");

    const backdrop = document.createElement("div");
    backdrop.id = "focusEdBackdrop";
    backdrop.className = "focus-ed-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", title);
    backdrop.innerHTML = `
      <div class="focus-ed-card">
        <div class="focus-ed-head">
          <div class="focus-ed-title">
            <b>${esc(title)}</b>
            <span class="focus-ed-sub">${readOnly ? "Tap outside to return" : "Tap outside or Done to return"}</span>
          </div>
          <button class="btn small" id="focusEdDone" type="button">${readOnly ? "Close" : "Done"}</button>
        </div>
        <textarea class="focus-ed-ta" id="focusEdTa" placeholder="${esc(sourceTa.placeholder || "")}"${readOnly ? " readonly" : ""}></textarea>
        <div class="focus-ed-status" id="focusEdStatus" aria-live="polite" hidden></div>
        <div class="focus-ed-foot">
          <span class="focus-ed-meta" id="focusEdMeta"></span>
          ${actionLabel ? `<button class="btn small primary" id="focusEdAct" type="button">${esc(actionLabel)}</button>` : ""}
        </div>
      </div>`;

    document.body.appendChild(backdrop);
    document.body.classList.add("focus-ed-open");

    const card = backdrop.querySelector(".focus-ed-card");
    const edTa = backdrop.querySelector("#focusEdTa");
    const metaEl = backdrop.querySelector("#focusEdMeta");
    const statusEl = backdrop.querySelector("#focusEdStatus");
    const doneBtn = backdrop.querySelector("#focusEdDone");
    const actBtn = backdrop.querySelector("#focusEdAct");
    edTa.value = sourceTa.value || "";

    const updateMeta = () => {
      const txt = edTa.value.trim();
      const words = txt ? txt.split(/\s+/).length : 0;
      metaEl.textContent = readOnly
        ? `${words} word${words === 1 ? "" : "s"} · Read-only`
        : (words ? `${words} word${words === 1 ? "" : "s"} · ${hint}` : hint);
    };
    updateMeta();

    const setStatus = (msg) => {
      if (!msg) { statusEl.hidden = true; statusEl.textContent = ""; return; }
      statusEl.textContent = msg;
      statusEl.hidden = false;
    };

    const syncToSource = () => {
      if (readOnly) return;
      sourceTa.value = edTa.value;
      sourceTa.dispatchEvent(new Event("input", { bubbles: true }));
      updateMeta();
    };
    edTa.addEventListener("input", syncToSource);

    let closed = false;
    let cleanupChrome = () => {};
    const close = () => {
      if (closed) return;
      closed = true;
      closeFocusOverlay = null;
      if (!readOnly && sourceTa.value !== edTa.value) syncToSource();
      edTa.blur();
      cleanupChrome();
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      document.body.classList.remove("focus-ed-open");
      if (sourceTa.matches && sourceTa.matches("textarea[data-field]")) autoSizeNoteTa(sourceTa);
    };
    closeFocusOverlay = close;
    layerOpened();
    cleanupChrome = bindFocusOverlayChrome(backdrop, card, close, { readOnly });

    const triggerAction = () => {
      if (!opts.onAction) return;
      if (!readOnly) syncToSource();
      opts.onAction(edTa.value, {
        setStatus,
        clear: () => {
          edTa.value = "";
          sourceTa.value = "";
          sourceTa.dispatchEvent(new Event("input", { bubbles: true }));
          updateMeta();
          edTa.focus();
        },
        close,
      });
    };

    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (opts.onAction && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        triggerAction();
      }
    };
    document.addEventListener("keydown", onKey, true);

    doneBtn.addEventListener("click", close);
    if (actBtn) actBtn.addEventListener("click", triggerAction);

    // Focus synchronously inside the tap gesture so iOS Safari opens the keyboard immediately
    if (!readOnly) {
      sourceTa.blur();
      edTa.focus();
      try { edTa.setSelectionRange(edTa.value.length, edTa.value.length); } catch (_) { }
    } else {
      doneBtn.focus();
    }
  }

  /* Pure live preview of what the parser will extract from a finding row
     (body areas, readings, outcome scores, target note section). */
  function previewFindingChips(doc, text) {
    const lines = String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return [];
    const seen = new Set();
    const chips = [];
    const push = (cls, label) => {
      const k = `${cls}:${label}`;
      if (seen.has(k)) return;
      seen.add(k);
      chips.push({ cls, label });
    };
    for (const line of lines) {
      try {
        const parsed = PR.parseUtterance(line);
        if (!parsed || !parsed.text) continue;
        const meas = parsed.measurements || {};
        for (const k of MEASUREMENT_KEYS) {
          for (const m of (meas[k] || [])) push("meas", readingLabel(k, m));
        }
        for (const o of (CL.extractOutcomes(parsed.text) || [])) {
          const t = CL.findTool(o.toolId);
          if (t) push("meas", `${t.name} ${o.score}${t.unit}`);
        }
        const nMeas = MEASUREMENT_KEYS.reduce((s, k) => s + ((meas[k] || []).length), 0);
        const clinician = PR.guessSpeaker(parsed.text) === "clinician";
        const sec = PR.classifyUtterance(parsed.text, parsed, meas);
        const notComplaint = ["reason", "precautions", "pmh", "assessment"].includes(sec);
        for (const m of (parsed.mentions || [])) {
          if ((nMeas || clinician || notComplaint) && m.summary && m.summary.startsWith("Mentioned this area")) continue;
          push("pin", `${m.side ? cap(m.side) + " " : ""}${m.part}`);
        }
        if (sec && fieldLabel(doc.type, sec)) push("sec", `→ ${fieldLabel(doc.type, sec)}`);
      } catch (_) { /* preview is best-effort */ }
    }
    return chips;
  }

  /* Specialized multi-row "Add findings" composer shared consistently across
     mobile (auto-opens on tap) and desktop ("Add multiple" button). Each row
     can hold one or multiple findings, previews live parsed pins/readings, and
     shows already-filed entries right below for instant review & undo. */
  function openFindingsEditor(doc, user, dstate, sourceTa) {
    if (!sourceTa || document.getElementById("focusEdBackdrop")) return;
    const backdrop = document.createElement("div");
    backdrop.id = "focusEdBackdrop";
    backdrop.className = "focus-ed-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", "Add findings");

    const seedLines = (sourceTa.value || "").split("\n").map((l) => l.trim()).filter(Boolean);
    const rowsData = seedLines.length ? seedLines : [""];

    backdrop.innerHTML = `
      <div class="focus-ed-card findings-ed-card">
        <div class="focus-ed-head">
          <div class="focus-ed-title">
            <div class="fe-head-line"><b>Add findings</b><span class="chip muted" id="feNoteCount"></span></div>
            <span class="focus-ed-sub">Put one or several findings in each row — parsed live to body map, readings &amp; sections</span>
          </div>
          <button class="btn small" id="focusEdDone" type="button">Done</button>
        </div>
        <div class="fe-scroll" id="feScroll">
          <div class="fe-rows" id="feRows"></div>
          <div class="fe-existing" id="feExisting" hidden></div>
        </div>
        <div class="focus-ed-status" id="focusEdStatus" aria-live="polite" hidden></div>
        <div class="focus-ed-foot fe-foot">
          <button class="btn small" id="feAddRow" type="button">＋ Another row</button>
          <span class="focus-ed-meta" id="focusEdMeta"></span>
          <button class="btn small primary" id="feSubmit" type="button">＋ Add finding</button>
        </div>
      </div>`;

    document.body.appendChild(backdrop);
    document.body.classList.add("focus-ed-open");

    const card = backdrop.querySelector(".focus-ed-card");
    const rowsHost = backdrop.querySelector("#feRows");
    const existingHost = backdrop.querySelector("#feExisting");
    const countChip = backdrop.querySelector("#feNoteCount");
    const statusEl = backdrop.querySelector("#focusEdStatus");
    const metaEl = backdrop.querySelector("#focusEdMeta");
    const addRowBtn = backdrop.querySelector("#feAddRow");
    const submitBtn = backdrop.querySelector("#feSubmit");
    const doneBtn = backdrop.querySelector("#focusEdDone");

    const setStatus = (msg) => {
      if (!msg) { statusEl.hidden = true; statusEl.textContent = ""; return; }
      statusEl.textContent = msg;
      statusEl.hidden = false;
    };

    const getRowValues = () => [...rowsHost.querySelectorAll(".fe-row-ta")].map((el) => el.value);

    const syncDraftToSource = () => {
      const joined = getRowValues().map((v) => v.trim()).filter(Boolean).join("\n");
      sourceTa.value = joined;
      sourceTa.dispatchEvent(new Event("input", { bubbles: true }));
    };

    const updateSummary = () => {
      const vals = getRowValues();
      const nonEmptyLines = vals.flatMap((v) => v.split("\n").map((l) => l.trim()).filter(Boolean));
      const n = nonEmptyLines.length;
      submitBtn.textContent = n > 1 ? `＋ Add ${n} findings` : "＋ Add finding";
      submitBtn.disabled = n === 0;
      metaEl.textContent = n
        ? `${n} finding${n === 1 ? "" : "s"} ready`
        : "Type findings above";
    };

    const autoFitRow = (ta) => {
      ta.style.height = "auto";
      ta.style.height = Math.max(54, Math.min(ta.scrollHeight + 2, 160)) + "px";
    };

    const renderExisting = () => {
      const t = (doc.data && doc.data.transcript) || [];
      countChip.textContent = `${t.length} on note`;
      if (!t.length) { existingHost.hidden = true; existingHost.innerHTML = ""; return; }
      existingHost.hidden = false;
      const pts = (doc.data && doc.data.mapPoints) || [];
      existingHost.innerHTML = `
        <div class="fe-ex-head">Already on this note (${t.length})</div>
        <div class="fe-ex-list">${t.map((u, i) => {
          const pins = pts.filter((pt) => pt.notes.some((x) => x.uttId === i))
            .map((pt) => `<span class="fe-chip pin">${esc(`${pt.side ? cap(pt.side) + " " : ""}${pt.part}`)}</span>`);
          const readings = MEASUREMENT_KEYS.flatMap((k) => (doc.data[k] || []).filter((m) => m.uttId === i)
            .map((m) => `<span class="fe-chip meas">${esc(readingLabel(k, m))}</span>`));
          const fields = [...new Set(((u.filed || {}).text || []).map((x) => x.field))]
            .map((f) => `<span class="fe-chip sec">→ ${esc(fieldLabel(doc.type, f))}</span>`);
          const tags = [...pins, ...readings, ...fields].join("");
          return `<div class="fe-ex-item">
            <span class="fe-ex-num">${i + 1}</span>
            <div class="fe-ex-main">
              <div class="fe-ex-text">${esc(u.text)}</div>
              ${tags ? `<div class="fe-preview">${tags}</div>` : ""}
            </div>
            <button class="icon-btn fe-ex-del" type="button" data-fe-del="${i}" title="Remove this finding" aria-label="Remove finding ${i + 1}">✕</button>
          </div>`;
        }).join("")}</div>`;
      existingHost.querySelectorAll("[data-fe-del]").forEach((btn) => {
        btn.addEventListener("click", () => {
          deleteEntry(doc, user, Number(btn.dataset.feDel), dstate);
          renderExisting();
          setStatus("Removed finding from note.");
        });
      });
    };

    const renumberRows = () => {
      const items = [...rowsHost.querySelectorAll(".fe-row")];
      items.forEach((row, idx) => {
        const num = row.querySelector(".fe-num");
        if (num) num.textContent = String(idx + 1);
        const del = row.querySelector(".fe-row-del");
        if (del) del.hidden = items.length <= 1;
      });
    };

    const appendRow = (initialText = "", { focus = false } = {}) => {
      const idx = rowsHost.querySelectorAll(".fe-row").length;
      const row = document.createElement("div");
      row.className = "fe-row";
      const placeholders = [
        "e.g. Left knee pain 6/10, worse on stairs; flexion 110 deg",
        "e.g. Right shoulder abduction 145 deg, painful arc at 90 deg",
        "e.g. Tolerated quad sets and wall slides without flare-up",
      ];
      row.innerHTML = `
        <span class="fe-num">${idx + 1}</span>
        <div class="fe-row-body">
          <textarea class="fe-row-ta" rows="2" placeholder="${placeholders[idx % placeholders.length]}"></textarea>
          <div class="fe-preview" hidden></div>
        </div>
        <button class="icon-btn fe-row-del" type="button" title="Remove row" aria-label="Remove row">✕</button>`;
      rowsHost.appendChild(row);
      const ta = row.querySelector(".fe-row-ta");
      const prev = row.querySelector(".fe-preview");
      const del = row.querySelector(".fe-row-del");
      ta.value = initialText;

      const updatePreview = () => {
        const chips = previewFindingChips(doc, ta.value);
        if (!chips.length) { prev.hidden = true; prev.innerHTML = ""; }
        else {
          prev.hidden = false;
          prev.innerHTML = chips.map((c) => `<span class="fe-chip ${c.cls}">${esc(c.label)}</span>`).join("");
        }
      };

      ta.addEventListener("input", () => {
        autoFitRow(ta);
        updatePreview();
        updateSummary();
        syncDraftToSource();
      });
      ta.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
          e.preventDefault();
          submitAll();
        }
      });
      del.addEventListener("click", () => {
        row.remove();
        renumberRows();
        updateSummary();
        syncDraftToSource();
        const lastTa = rowsHost.querySelector(".fe-row:last-child .fe-row-ta");
        if (lastTa) lastTa.focus();
      });

      renumberRows();
      autoFitRow(ta);
      updatePreview();
      updateSummary();
      if (focus) {
        ta.focus();
        try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) { }
        row.scrollIntoView({ block: "nearest" });
      }
      return ta;
    };

    const submitAll = () => {
      const lines = getRowValues().flatMap((v) => v.split("\n").map((l) => l.trim()).filter(Boolean));
      if (!lines.length) { setStatus("Type at least one finding first."); return; }
      lines.forEach((line) => routeUtterance(doc, user, line, dstate));
      const log = document.getElementById("routeLog");
      if (log && lines.length > 1) log.textContent = `Added ${lines.length} findings — one per line.`;
      sourceTa.value = "";
      sourceTa.dispatchEvent(new Event("input", { bubbles: true }));
      rowsHost.innerHTML = "";
      const freshTa = appendRow("", { focus: true });
      renderExisting();
      setStatus(lines.length === 1
        ? ((log && log.textContent) || "Finding added to note.")
        : `Added ${lines.length} findings to this note.`);
      if (freshTa) freshTa.focus();
    };

    let closed = false;
    let cleanupChrome = () => {};
    const close = () => {
      if (closed) return;
      closed = true;
      closeFocusOverlay = null;
      syncDraftToSource();
      if (document.activeElement && card.contains(document.activeElement)) document.activeElement.blur();
      cleanupChrome();
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      document.body.classList.remove("focus-ed-open");
    };
    closeFocusOverlay = close;
    layerOpened();
    cleanupChrome = bindFocusOverlayChrome(backdrop, card, close, { readOnly: false });

    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    };
    document.addEventListener("keydown", onKey, true);

    addRowBtn.addEventListener("click", () => appendRow("", { focus: true }));
    submitBtn.addEventListener("click", submitAll);
    doneBtn.addEventListener("click", close);

    // Seed initial rows and focus synchronously inside the tap gesture
    sourceTa.blur();
    let firstTa = null;
    rowsData.forEach((txt, i) => {
      const t = appendRow(txt, { focus: i === rowsData.length - 1 });
      if (i === 0) firstTa = t;
    });
    renderExisting();
    if (!rowsData.length && firstTa) firstTa.focus();
  }

  /* ---- System status banner (sync errors, expired session, storage full) ---- */
  function sysBannerHtml() {
    const sy = window.TheraSync || {};
    const stErr = S.storageError && S.storageError();
    if (sy.authExpired) {
      return `<div class="banner bad sys-banner" role="alert">
        <span><b>Session expired.</b> Sign in again so your changes can sync to the clinic server.</span>
        <button class="btn small primary" type="button" id="sysSignInBtn">Sign in</button>
      </div>`;
    }
    if (sy.syncError) {
      return `<div class="banner bad sys-banner" role="alert">
        <span><b>Sync needs attention:</b> ${esc(sy.syncError)}</span>
        <button class="btn small" type="button" id="sysRetryBtn">Retry sync</button>
      </div>`;
    }
    if (stErr) {
      return `<div class="banner warn sys-banner" role="alert">
        <span><b>Device storage is full.</b> Changes are kept in memory until space is freed — export a backup now.</span>
        <button class="btn small" type="button" id="sysBackupBtn">Export backup</button>
      </div>`;
    }
    return "";
  }
  function updateSysBanner() {
    const slot = document.getElementById("sysBannerSlot");
    if (!slot) return;
    slot.innerHTML = sysBannerHtml();
    const si = slot.querySelector("#sysSignInBtn");
    if (si) si.addEventListener("click", () => { S.logout(); location.hash = "#/signin"; render(); });
    const rt = slot.querySelector("#sysRetryBtn");
    if (rt) rt.addEventListener("click", async () => {
      rt.disabled = true; rt.textContent = "Retrying…";
      const r = window.TheraSync && window.TheraSync.syncNow ? await window.TheraSync.syncNow() : { ok: false };
      if (r.ok) showToast("Synced with clinic server", { tone: "good" });
      updateSysBanner();
    });
    const bk = slot.querySelector("#sysBackupBtn");
    if (bk) bk.addEventListener("click", () => {
      const blob = new Blob([S.exportAll()], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `therachart-backup-${todayIso()}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      showToast("Backup downloaded");
    });
  }
  S.setStorageErrorHook((info) => {
    if (info && info.recovered) {
      showToast("Freed device storage by trimming old local audit entries.", { tone: "warn" });
    }
    updateSysBanner();
  });

  /* ---- Optional idle screen-lock for shared clinic devices ---- */
  const LS_IDLE_LOCK = "therachart.idleLockMins";
  const getIdleLockMins = () => {
    try { return Math.max(0, Number(localStorage.getItem(LS_IDLE_LOCK) || 0) || 0); } catch (_) { return 0; }
  };
  const setIdleLockMins = (mins) => {
    try { localStorage.setItem(LS_IDLE_LOCK, String(Math.max(0, Number(mins) || 0))); } catch (_) { }
    resetIdleTimer();
  };
  let idleTimer = null;
  let idleLocked = false;
  /* Which account locked this device, kept in storage so a reload comes back
     locked instead of open. */
  const LS_LOCKED = "therachart.lockedUser";
  const lockedUserId = () => { try { return localStorage.getItem(LS_LOCKED) || ""; } catch (_) { return ""; } };
  const setLockedUser = (id) => { try { if (id) localStorage.setItem(LS_LOCKED, id); else localStorage.removeItem(LS_LOCKED); } catch (_) { } };
  let releaseBehindLock = () => {};
  function clearIdleLock() {
    setLockedUser("");
    const ov = document.getElementById("idleLockOverlay");
    if (ov) ov.remove();
    releaseBehindLock(); releaseBehindLock = () => {};
    idleLocked = false;
  }
  function showIdleLock() {
    const user = S.currentUser();
    if (!user || idleLocked) return;
    idleLocked = true;
    setLockedUser(user.id);
    const isGoogle = isGoogleAccount(user);
    // demo accounts hold no password at all, so there is nothing to ask for
    const isDemo = isDemoSession(user) || hasNoPassword(user);
    const ov = document.createElement("div");
    ov.id = "idleLockOverlay";
    ov.className = "idle-lock";
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-modal", "true");
    ov.setAttribute("aria-label", "Screen locked");
    ov.innerHTML = `<div class="idle-lock-card">
      <div class="idle-lock-logo">${ICON.logo}</div>
      <h2>Screen locked</h2>
      <p>Signed in as <b>${esc(user.name)}</b>. Your open work is untouched.</p>
      ${isGoogle || isDemo ? "" : `<div class="field"><label for="idleLockPw">Enter your password to unlock</label>
          <input id="idleLockPw" type="password" autocomplete="current-password" placeholder="Password" /></div>`}
      ${isGoogle ? `<div id="idleGoogle" class="idle-lock-google"></div>` : ""}
      <div id="idleLockErr" class="idle-lock-err" aria-live="polite"></div>
      <div class="idle-lock-acts">
        <button class="btn primary" id="idleUnlockBtn" type="button">${isGoogle ? "Unlock with Google" : isDemo ? "Resume session" : "Unlock"}</button>
        <button class="btn" id="idleSignOutBtn" type="button">Sign out</button>
      </div>
    </div>`;
    // the page behind can't be tabbed into or clicked while it is locked
    const behind = [...document.body.children].filter((el) => !el.inert && el.tagName !== "SCRIPT");
    behind.forEach((el) => { el.inert = true; });
    releaseBehindLock = () => behind.forEach((el) => { el.inert = false; });
    document.body.appendChild(ov);

    const pwEl = ov.querySelector("#idleLockPw");
    const errEl = ov.querySelector("#idleLockErr");
    const btn = ov.querySelector("#idleUnlockBtn");
    const outBtn = ov.querySelector("#idleSignOutBtn");
    const open = () => { clearIdleLock(); resetIdleTimer(); };
    let expired = false;
    const explain = (reason) => {
      if (reason === "expired") {
        expired = true;
        outBtn.textContent = "Sign in again";
        errEl.textContent = "Your session has expired. Sign in again to continue. Unsaved changes stay on this device and sync once you're in.";
      } else if (reason === "offline") {
        errEl.textContent = "This device can't reach the clinic server, so it can't check who you are. Your work is safe here: reconnect, then unlock. Signing out now would keep you out until you're back online.";
      } else if (reason === "error") {
        errEl.textContent = "The clinic server couldn't check your password. Try again in a moment.";
      } else {
        errEl.textContent = "Incorrect password.";
        pwEl.select(); pwEl.focus();
      }
    };
    const unlock = async () => {
      if (isDemo) return open();
      const sy = window.TheraSync;
      errEl.textContent = "";
      if (isGoogle) {
        if (!sy || sy.mode !== "server") return explain("offline");
        btn.hidden = true;
        const failed = (msg) => {
          btn.hidden = false;
          ov.querySelector("#idleGoogle").innerHTML = "";
          errEl.textContent = msg;
        };
        mountGoogleReauth(ov.querySelector("#idleGoogle"), (r) => {
          if (r.ok) return open();
          failed(r.error || "Google verification failed.");
          if (r.expired) explain("expired");
        }, () => failed("Couldn't load Google sign-in. Check your connection and try again."));
        return;
      }
      const pw = pwEl.value;
      if (!pw) { errEl.textContent = "Enter your password."; return; }
      btn.disabled = true;
      const r = sy && sy.checkPassword ? await sy.checkPassword(pw) : { ok: S.verifyPassword(user.id, pw), reason: "wrong" };
      btn.disabled = false;
      if (r.ok) open(); else explain(r.reason);
    };
    btn.addEventListener("click", unlock);
    if (pwEl) { pwEl.focus(); pwEl.addEventListener("keydown", (e) => { if (e.key === "Enter") unlock(); }); }
    else btn.focus();
    outBtn.addEventListener("click", async () => {
      clearIdleLock();
      // an expired session is only renewed: scanned pages and queued changes stay
      if (expired) { S.logout(); location.hash = "#/signin"; }
      else await signOutFully();
      render();
    });
  }
  let lastActivityAt = Date.now();
  function resetIdleTimer() {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (idleLocked) return;
    const mins = getIdleLockMins();
    if (!mins || !S.currentUser()) return;
    idleTimer = setTimeout(showIdleLock, mins * 60 * 1000);
  }
  const onUserActivity = () => {
    const now = Date.now();
    if (now - lastActivityAt < 2000) return;
    lastActivityAt = now;
    resetIdleTimer();
  };
  ["pointerdown", "keydown", "touchstart"].forEach((ev) => document.addEventListener(ev, onUserActivity, { passive: true }));

  // capture phase, so Escape closes the modal and not the drawer behind it too
  document.addEventListener("keydown", (e) => {
    const m = modalRoot.querySelector(".modal");
    if (!m) return;
    if (e.key === "Escape") { e.stopImmediatePropagation(); dismissModal(); return; }
    if (e.key !== "Tab") return;
    const items = [...m.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (!items.length) { e.preventDefault(); m.focus(); return; }
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === m)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }, true);

  /* Most forms are written `<div class="field"><label>Name</label><input …>`:
     the label sits beside its control but was never tied to it, so a screen
     reader announced each field as a bare "edit text". Rather than hand-wire
     every template, each such pair is tied as it reaches the page — the
     control gets an id if it has none and the label points at it. A label
     that already has `for`, wraps its control, or isn't followed by one is
     left alone, as is a control that names itself with aria-label. */
  let fieldSeq = 0;
  function tieFieldLabels() {
    document.querySelectorAll(".field > label:not([for])").forEach((l) => {
      const c = l.nextElementSibling;
      if (!c || !c.matches("input, select, textarea") || l.querySelector("input, select, textarea")) return;
      if (c.hasAttribute("aria-label") || c.hasAttribute("aria-labelledby")) return;
      if (!c.id) c.id = `fld-${++fieldSeq}`;
      l.htmlFor = c.id;
    });
  }
  new MutationObserver(tieFieldLabels).observe(document.body, { childList: true, subtree: true });

  /* ================= FORM VALIDATION (shared) =================

     validate.js decides what is wrong; this decides how it is shown. Three
     pieces, used by both the intake page and the patient edit windows:

     - paintFieldMessages puts each message under the input it belongs to.
       A fourteen-field form with one line of red at the bottom makes the user
       hunt; a message under the box does not.
     - wirePhoneMasks reformats a phone as it is typed, so the shape of a
       Philippine number is taught by the field rather than by an error after
       the fact. It preserves the caret at the end, which is where it is 99%
       of the time — a full caret-mapping implementation costs more than it
       saves for a field this short.
     - Errors block. Warnings are shown, and then the same button saves. */

  const fieldWrap = (scope, inputId) => {
    const el = scope.querySelector("#" + inputId);
    return el ? el.closest(".field") : null;
  };

  function clearFieldMessages(scope) {
    scope.querySelectorAll(".field.invalid, .field.warned")
      .forEach((f) => f.classList.remove("invalid", "warned"));
    scope.querySelectorAll(".field-msg").forEach((m) => m.remove());
  }

  /* messages: { fieldKey: text }, idFor: fieldKey -> DOM id.
     Unknown keys (a field this form doesn't show) are skipped, which is what
     lets the section-edit windows validate the whole patient but only surface
     what is on screen. */
  function paintFieldMessages(scope, messages, idFor, kind) {
    let firstEl = null;
    Object.keys(messages || {}).forEach((key) => {
      const id = idFor[key];
      if (!id) return;
      const wrap = fieldWrap(scope, id);
      if (!wrap) return;
      wrap.classList.add(kind);
      const msg = document.createElement("div");
      msg.className = "field-msg";
      msg.textContent = messages[key];
      wrap.appendChild(msg);
      if (!firstEl) firstEl = scope.querySelector("#" + id);
    });
    return firstEl;
  }

  function wirePhoneMasks(scope, ids) {
    ids.forEach((id) => {
      const el = scope.querySelector("#" + id);
      if (!el) return;
      el.setAttribute("inputmode", "tel");
      el.addEventListener("input", () => {
        const atEnd = el.selectionStart === el.value.length;
        const next = VD.formatPhoneAsTyped(el.value);
        if (next === el.value) return;
        el.value = next;
        if (atEnd) el.setSelectionRange(next.length, next.length);
      });
      // Whatever survives a blur is stored in its canonical form, so a number
      // pasted from a message app is filed the same way as a typed one.
      el.addEventListener("blur", () => {
        const res = VD.checkPhone(el.value);
        if (res.ok && res.value) el.value = res.value;
      });
    });
  }

  /* The one place that turns a validation result into screen state.

     Returns "ok" (save it), "errors" (something is impossible — blocked until
     fixed) or "confirm" (only warnings; the prompt is now on screen and the
     next click on the same button should go through). Callers distinguish the
     last two, because acknowledging a warning must not be a side effect of
     having been stopped for an error.

     Only keys present in `idFor` are considered, which is what lets the
     patient edit windows validate the whole record while surfacing and
     blocking on just the section that is open. */
  function applyValidation(scope, result, idFor, opts) {
    const o = opts || {};
    clearFieldMessages(scope);
    const summary = o.summaryEl || null;
    if (summary) summary.textContent = "";
    if (o.confirmEl) o.confirmEl.innerHTML = "";

    const shown = (map) => Object.keys(map || {}).filter((k) => idFor[k]);
    const blockingKeys = shown(result.errors);

    if (blockingKeys.length) {
      const first = paintFieldMessages(scope, result.errors, idFor, "invalid");
      if (summary) {
        summary.textContent = blockingKeys.length === 1
          ? "One field needs fixing before this can be saved."
          : `${blockingKeys.length} fields need fixing before this can be saved.`;
      }
      if (first) { first.focus(); first.scrollIntoView({ block: "center", behavior: "smooth" }); }
      return "errors";
    }

    const warnKeys = shown(result.warnings);
    paintFieldMessages(scope, result.warnings, idFor, "warned");
    if (!warnKeys.length || !o.confirmEl || o.warningsAcknowledged) return "ok";

    o.confirmEl.innerHTML = `<div class="warn-confirm">
      <b>Check this before saving</b>
      <ul>${warnKeys.map((k) => `<li>${esc(result.warnings[k])}</li>`).join("")}</ul>
      Press <b>${esc(o.saveLabel || "Save")}</b> again to save anyway.</div>`;
    return "confirm";
  }

  function printHTML(html) {
    printArea.innerHTML = html;
    window.print();
  }
  // release the printed chart's HTML instead of holding it in the DOM forever
  window.addEventListener("afterprint", () => { printArea.innerHTML = ""; });

  /* ---------------- body map figure (shared) ---------------- */

  /* Clinical body chart in the style used on PT/EMR pain diagrams:
     a segmented, anatomically proportioned figure with visible region
     boundaries and posterior landmarks (spine, scapulae, gluteal fold). */

  function capsule(x1, y1, x2, y2, w) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const ang = (Math.atan2(-dx, dy) * 180) / Math.PI;
    return `<rect class="sil-part" x="${-w / 2}" y="${-w / 2}" width="${w}" height="${len + w}" rx="${w / 2}"
      transform="translate(${x1},${y1}) rotate(${ang})"/>`;
  }

  function figureMarkup(view) {
    const mirror = (inner) => inner + inner.replace(/translate\((-?[\d.]+),/g, (m, x) => `translate(${200 - Number(x)},`)
      .replace(/rotate\((-?[\d.]+)\)/g, (m, a) => `rotate(${-Number(a)})`);

    // limbs (left/viewer side), mirrored programmatically
    const limbsOneSide =
      capsule(52, 100, 45, 151, 15) +     // upper arm
      capsule(45, 156, 38, 207, 12) +     // forearm
      capsule(37, 213, 33.5, 243, 10.5) + // hand
      capsule(85, 236, 83, 306, 21) +     // thigh
      capsule(83, 313, 84.5, 388, 14.5) + // lower leg
      capsule(84.5, 393, 79.5, 411, 12);  // foot

    const deltoids = `
      <circle class="sil-part" cx="53" cy="95" r="11"/>
      <circle class="sil-part" cx="147" cy="95" r="11"/>`;

    const trunk = `
      <path class="sil-part" d="M63,82 Q100,73 137,82 Q144,86 144,96 L139,142
        Q137,151 128,153 L72,153 Q63,151 61,142 L56,96 Q56,86 63,82 Z"/>
      <path class="sil-part" d="M71,153 L129,153 Q133,160 132,168 Q131,180 133,190 L67,190
        Q69,180 68,168 Q67,160 71,153 Z"/>
      <path class="sil-part" d="M67,190 L133,190 Q139,199 136,213 Q131,227 117,232
        Q108,235 100,235 Q92,235 83,232 Q69,227 64,213 Q61,199 67,190 Z"/>`;

    const headNeck = `
      <ellipse class="sil-part" cx="100" cy="36" rx="18.5" ry="22.5"/>
      ${view === "front" ? `<ellipse class="sil-part" cx="80.5" cy="39" rx="3" ry="5.5"/>
      <ellipse class="sil-part" cx="119.5" cy="39" rx="3" ry="5.5"/>` : ""}
      <path class="sil-part" d="M92,54 L92,70 Q92,77 84,81 L116,81 Q108,77 108,70 L108,54
        Q104,59 100,59 Q96,59 92,54 Z"/>`;

    const backDetail = view !== "back" ? "" : `
      <line class="sil-line" x1="100" y1="83" x2="100" y2="188"/>
      <path class="sil-line" d="M76,97 Q84,99 87,107 L84,126 Q76,122 73,112 Z"/>
      <path class="sil-line" d="M124,97 Q116,99 113,107 L116,126 Q124,122 127,112 Z"/>
      <line class="sil-line" x1="100" y1="196" x2="100" y2="232"/>
      <path class="sil-line" d="M70,226 Q85,234 99,232" fill="none"/>
      <path class="sil-line" d="M130,226 Q115,234 101,232" fill="none"/>`;

    const frontDetail = view !== "front" ? "" : `
      <path class="sil-line" d="M78,89 Q89,86 97,88" fill="none"/>
      <path class="sil-line" d="M122,89 Q111,86 103,88" fill="none"/>`;

    return `
<svg viewBox="-64 -6 328 476" xmlns="http://www.w3.org/2000/svg" data-view="${view}">
  <g class="mannequin">
    ${mirror(limbsOneSide)}
    ${deltoids}
    ${trunk}
    ${headNeck}
    ${backDetail}
    ${frontDetail}
  </g>
  <g class="points-layer"></g>
</svg>`;
  }

  /* ---------------- router ---------------- */

  let activeDictation = null; // stop mic when leaving a document
  /* The RECORDER's counterpart, and it exists because the dock exists. While
     leaving the note meant leaving a full-screen stage, navigating away with
     the microphone open was not reachable — the stage covered the nav. A
     therapist who can type in the note can also click the sidebar, so the
     recorder now needs the same teardown live dictation has had all along.

     Stopping keeps the audio: chunks are flushed to IndexedDB as they are
     captured, so the visit is offered back on return ("an unfinished
     recording from earlier is still here") rather than lost. */
  let activeRecording = null;
  /* Logged-out: which of the two pages to draw. THREE states, not two:
       null  → no explicit choice yet; fall back to the heuristic in render()
       true  → the visitor asked for the sign-in form
       false → the visitor asked for the landing (pressed "← Back")
     It was a plain boolean, and `false` was indistinguishable from "never
     chose" — so render() reached knowsAnAccount() either way and drew the form
     straight back over the landing the visitor had just asked for. */
  let showLogin = null;

  /* Has anyone ever signed in on this browser? That, and not "has been here
     before", is what decides whether a logged-out visitor sees the marketing
     page or the sign-in form. A visitor who read the landing
     and left still has no account, so on their next visit the pitch is
     still the right page — sending them to a sign-in form they cannot use was
     losing exactly the person the page is for. Someone who has signed in wants
     the form, so once it is set the flag stays set, including through sign-out.

     Device-scoped by nature: it lives in this browser, so a real account holder
     on a new phone gets the landing once and taps Sign in. That is the harmless
     direction to be wrong in — the other way round is not. */
  const LS_KNOWN = "therachart-known-account";
  const knowsAnAccount = () => { try { return localStorage.getItem(LS_KNOWN) === "1"; } catch { return false; } };
  const rememberAccount = () => { try { localStorage.setItem(LS_KNOWN, "1"); } catch { } };

  /* Who was signed in when they stepped into the demo — the EMAIL only, never
     the token. Entering the demo retires the real session server-side on
     purpose (see /api/demo-signin), so leaving cannot silently restore it; what
     this buys is a sign-in screen that already knows who is coming back,
     instead of a blank form and a "wait, which account was I on?". */
  const LS_DEMO_RETURN = "therachart-demo-return";
  const demoReturnEmail = () => { try { return localStorage.getItem(LS_DEMO_RETURN) || ""; } catch { return ""; } };
  const rememberDemoReturn = (email) => { try { if (email) localStorage.setItem(LS_DEMO_RETURN, email); } catch { } };
  const clearDemoReturn = () => { try { localStorage.removeItem(LS_DEMO_RETURN); } catch { } };

  /* Is this session a seeded demo account? Matched on the seeded ids, never on
     the email domain — a therapist added through Calendar gets an
     @therachart.demo address and is real staff. */
  const isDemoSession = (user) => !!(user && new Set(S.SEEDED_DEMO_USER_IDS || []).has(user.id));

  // prefilled into the sign-in form on the next render (leaving the demo)
  let pendingLoginEmail = "";
  let pendingLoginNote = "";

  /* A hash that names an actual app screen — a bookmark or a shared link that
     genuinely wants the app, so it still opens the sign-in form for a stranger.
     Deliberately a list of routes rather than "any hash": a leftover anchor
     from the landing page is not a request to sign in. */
  const APP_ROUTES = /^#\/(dashboard|drafts|patients|patient|intake|doc|calendar|scan|privacy|facility|clinics|profile)\b/;

  /* The sign-in card has its own address so the BROWSER's Back button works on
     it. Landing and login are one page swapping its contents, so without a hash
     of its own nothing is pushed onto history — pressing Back on the sign-in
     screen left the site altogether instead of returning to the pitch. Not in
     APP_ROUTES: those are screens that need an account, and this is the door. */
  const SIGNIN_ROUTE = "#/signin";

  /* Both directions go through the hash, so ONE mechanism drives the in-app
     "← Back", the browser's Back button and a typed URL alike. Each guards the
     no-op case: assigning the hash it already has fires no hashchange, so the
     repaint has to be asked for directly or the screen freezes on the old one. */
  const goSignIn = () => { if (location.hash !== SIGNIN_ROUTE) location.hash = SIGNIN_ROUTE; else render(); };
  const goLanding = () => { if (location.hash && location.hash !== "#/") location.hash = "#/"; else render(); };

  const NAV = [
    // `short` is the compact label used in the mobile bottom tab bar.
    { hash: "#/dashboard", label: "Dashboard", short: "Home", icon: ICON.dash, emr: true },
    { hash: "#/patients", label: "Patients", short: "Patients", icon: ICON.people, emr: true },
    { hash: "#/calendar", label: "Calendar", short: "Calendar", icon: ICON.cal, emr: true },
    { hash: "#/scan", label: "Scan documents", short: "Scan", icon: ICON.scan, emr: true },
    { hash: "#/privacy", label: "Privacy & Security", short: "Privacy", icon: ICON.shield, emr: false },
    { hash: "#/visit-time", label: "Visit time", short: "Time", icon: ICON.clock, emr: true, adminOnly: true },
    { hash: "#/facility", label: "Facility Admin", short: "Admin", icon: ICON.gear, emr: true, adminOnly: true },
    /* Operator-only: onboarding clinics is not something a clinic's own admin
       does. `emr: false` because it isn't clinical — an expired licence locks
       the EMR, and it must not lock the operator out of running the platform. */
    { hash: "#/clinics", label: "Clinics", short: "Clinics", icon: ICON.building, emr: false, ownerOnly: true },
    { hash: "#/profile", label: "My Profile", short: "Profile", icon: ICON.user, emr: false },
  ];

  /* Is this session the platform operator? The server decides and says so on
     every login and state fetch; in the browser-only build there is no operator
     at all. This only gates the NAV LINK and the route — /api/clinics checks
     again server-side, so a hand-typed #/clinics gets an empty page, not data. */
  const isOwner = () => !!(window.TheraSync && window.TheraSync.isOwner);

  /** A throwaway password for an account whose owner must change it at first
      login. Crypto-random where available; the Math.random fallback only ever
      guards a credential that is single-use by construction. */
  const genTempPassword = () => {
    const a = new Uint8Array(9);
    (window.crypto && window.crypto.getRandomValues) ? window.crypto.getRandomValues(a) : a.forEach((_, i) => (a[i] = Math.floor(Math.random() * 256)));
    return btoa(String.fromCharCode(...a)).replace(/[^a-zA-Z0-9]/g, "").slice(0, 12);
  };

  // A freshly-created draft being watched for accidental back-out: { id, snapshot }.
  // If the user leaves it untouched (see render()), it's auto-discarded.
  let pristineDraft = null;

  function renderCrashCard(err, user) {
    console.error("[render] view failed:", err);
    const msg = (err && err.message) ? String(err.message) : "Unexpected error while loading this screen.";
    const detail = err && err.stack ? String(err.stack).split("\n").slice(0, 4).join("\n") : msg;
    const html = `<div class="card crash-card" role="alert">
      <h2>Something went wrong on this screen</h2>
      <p style="color:var(--muted); font-size:14px">Your saved clinical records are safe. You can go back to the dashboard or reload the page.</p>
      <pre class="crash-pre">${esc(msg)}</pre>
      <div class="crash-actions">
        <a class="btn primary" href="#/dashboard">Go to Dashboard</a>
        <button class="btn" id="crashReload" type="button">Reload page</button>
        <button class="btn bug-trigger" id="crashBug" type="button">Report a bug</button>
      </div>
    </div>`;
    if (user) {
      try {
        return renderShell(location.hash || "#/dashboard", html, user, () => {
          const r = document.getElementById("crashReload");
          if (r) r.addEventListener("click", () => location.reload());
          const b = document.getElementById("crashBug");
          if (b) b.addEventListener("click", () => {
            setTimeout(() => {
              const sum = document.getElementById("bugSummary");
              if (sum && !sum.value) sum.value = `Screen error on ${location.hash || "#/dashboard"}: ${msg}`;
              const st = document.getElementById("bugSteps");
              if (st && !st.value) st.value = detail;
            }, 30);
          });
        });
      } catch (_) { /* fall back to bare card below */ }
    }
    app.innerHTML = `<div style="max-width:540px; margin:48px auto; padding:0 16px">${html}</div>`;
    const r = document.getElementById("crashReload");
    if (r) r.addEventListener("click", () => location.reload());
  }

  function render() {
    if (activeDictation) { activeDictation.stop(); activeDictation = null; window.__theraDict = null; window.__theraSay = null; }
    if (activeRecording) { activeRecording.stop(); activeRecording = null; }
    /* A section recording is a hot microphone too, and it is not held by
       activeRecording — it has its own engine. Stopping it here rather than
       letting stopSectionRecording() run means no processing screen is raised
       over a document the router has already replaced. */
    if (sectionRec) { try { sectionRec.engine.stop(); } catch (_) { } sectionRec = null; }
    currentDocState = null; // never carry one document's edit state into another
    if (pinMoveCleanup) pinMoveCleanup();
    closeModal();
    const user = S.currentUser();
    // Logged-out visitors land on the marketing page first; the Sign-in CTA
    // flips to the login form. A browser that has signed in before, or a deep
    // link into an app screen, goes straight to sign-in instead.
    if (!user) {
      clearTimeout(idleTimer); idleTimer = null;
      clearIdleLock();
      if (closeFocusOverlay) closeFocusOverlay();
      /* An explicit "← Back" outranks knowsAnAccount(). That flag is a GUESS
         about which page this visitor wants; a click is them saying it. A deep
         link into an app route still wins over both, because those screens
         cannot be drawn logged out — the form is the only honest answer. */
      const deepLink = APP_ROUTES.test(location.hash || "");
      if ((location.hash || "") === SIGNIN_ROUTE) return renderLogin();
      if (showLogin === false && !deepLink) return renderLanding();
      return (showLogin || knowsAnAccount() || deepLink) ? renderLogin() : renderLanding();
    }
    rememberAccount(); // signed in here at least once — see LS_KNOWN
    if (lockedUserId() === user.id) showIdleLock(); // still locked after a reload
    /* Drawing a screen is not activity: the sync layer redraws whenever another
       device saves, and restarting the countdown there meant a busy clinic's
       unattended screen never locked. Only onUserActivity restarts it. */
    else if (!idleTimer) resetIdleTimer();
    // New hires and admin-reset accounts must set their own password before doing anything.
    if (user.mustChangePassword) return renderForcePassword(user);

    // Auto-discard a just-created draft the user backed out of without touching
    // it — i.e. the document was opened by accident. Only fires when navigating
    // AWAY from that draft, and only if its content is byte-for-byte the pristine
    // freshly-created state (any edit or dictation keeps it).
    if (pristineDraft) {
      const goingToDoc = location.hash.startsWith("#/doc/") ? location.hash.split("/")[2] : null;
      if (goingToDoc !== pristineDraft.id) {
        const d = S.getDoc(pristineDraft.id);
        if (d && d.status === "draft" && !d.deletedAt && JSON.stringify(d.data) === pristineDraft.snapshot) S.deleteDoc(pristineDraft.id, user);
        pristineDraft = null;
      }
    }

    const hash = location.hash || "#/dashboard";
    const emrAllowed = S.canAccessEmr(user);
    const route = (hash.split("/")[1] || "dashboard").split("?")[0];

    try {
      const emrRoutes = ["dashboard", "patients", "intake", "patient", "doc", "drafts", "calendar", "scan", "facility", "visit-time"];
      if (!emrAllowed && emrRoutes.includes(route)) return renderShell(hash, blockedView(user), user);

      if (route === "dashboard") return renderShell(hash, dashboardView(user), user, bindDashboard);
      if (route === "drafts") return renderShell(hash, draftsView(user), user, bindDrafts);
      if (route === "patients") return renderShell(hash, patientsView(user), user, bindPatients);
      if (route === "intake") return renderShell(hash, intakeView(user), user, bindIntake);
      if (route === "patient") return renderShell(hash, patientView(user), user, bindPatient);
      if (route === "doc") return renderShell(hash, "", user, bindDoc); // doc builds its own DOM
      if (route === "calendar") return renderShell(hash, calendarView(user), user, bindCalendar);
      if (route === "scan") return renderShell(hash, scanView(user), user, bindScan);
      if (route === "privacy") return renderShell(hash, privacyView(user), user, bindPrivacy);
      if (route === "visit-time") {
        if (user.role !== "admin") return renderShell(hash, `<div class="card"><div class="empty-state">Visit time is for the clinic's administrators.</div></div>`, user);
        /* The dashboard's "not billed yet" reminder lands here: every unbilled
           visit, whatever its date. Read once, then the hash is put back so a
           later filter change isn't undone by the next render. */
        if (/[?&]show=unbilled\b/.test(hash)) {
          Object.assign(visitTimeState, { show: "unbilled", range: "all", anchor: null, therapist: "all", open: null });
          swapAddress("#/visit-time");
          return renderShell("#/visit-time", visitTimeView(user), user, bindVisitTime);
        }
        return renderShell(hash, visitTimeView(user), user, bindVisitTime);
      }
      if (route === "facility") {
        if (user.role !== "admin") return renderShell(hash, `<div class="card"><div class="empty-state">Facility administration is limited to admin accounts.</div></div>`, user);
        return renderShell(hash, facilityView(user), user, bindFacility);
      }
      if (route === "clinics") {
        // Same refusal whether you're a clinic admin or typed the URL — this page
        // spans every tenant, so it says nothing at all to anyone but the operator.
        if (!isOwner()) return renderShell(hash, `<div class="card"><div class="empty-state">This area is limited to the platform operator.</div></div>`, user);
        return renderShell(hash, clinicsView(user), user, bindClinics);
      }
      if (route === "profile") return renderShell(hash, profileView(user), user, bindProfile);
      // an address with no screen (the sign-in form, once signed in): replaced,
      // because adding the dashboard after it would trap Back between the two
      return enterApp();
    } catch (err) {
      renderCrashCard(err, user);
    }
  }

  /* Signed in: the dashboard takes the sign-in form's place in the history, so
     Back never lands on a form the user has already filled in. */
  function enterApp() {
    if (!swapAddress("#/dashboard")) { location.hash = "#/dashboard"; return; } // hashchange draws it
    render();
    focusRouteHeading();
  }

  /* Brief branded splash shown right after a successful sign-in — the logo,
     product name and facility. It covers the swap from the form to the app and
     nothing more: up for as long as it takes to fade in, then the app is drawn
     underneath and it fades away. It used to hold for 1.5 seconds, which is a
     wait at the start of every shift. */
  const SPLASH_MS = 320, SPLASH_REDUCED_MS = 120;
  function showSplash(done) {
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const el = document.createElement("div");
    el.className = "splash";
    el.setAttribute("role", "status");
    el.setAttribute("aria-label", "Signing in");
    el.innerHTML = `
      <div class="splash-inner">
        <div class="splash-logo">${LOGO_MARK}</div>
        <div class="splash-name">TheraChart EMR</div>
        <div class="splash-sub">${esc(S.currentClinicName())}</div>
      </div>`;
    document.body.appendChild(el);
    // Next frame so the fade-in transition actually runs from opacity 0.
    requestAnimationFrame(() => el.classList.add("show"));

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      done(); // render the app underneath, so the fade-out reveals it — not the login screen
      el.classList.add("leaving");
      let removed = false;
      const remove = () => { if (removed) return; removed = true; el.remove(); };
      el.addEventListener("transitionend", remove, { once: true });
      setTimeout(remove, 500); // backstop if transitionend never fires
    };
    setTimeout(finish, reduce ? SPLASH_REDUCED_MS : SPLASH_MS);
  }

  /* Where the current visit to a chart began. Opening a patient from the
     dashboard and pressing Back should land on the dashboard, not on the
     Patients list the user never looked at — so the trail into a patient,
     note or intake starts at whichever top-level screen they came in from,
     and the sidebar/tab bar keep that screen highlighted. Set on each
     hashchange (see boot); a chart opened by typed URL or reload starts at
     Patients, as before. */
  const CHART_ROUTES = ["patient", "doc", "intake"];
  const ORIGINS = {
    dashboard: { label: "Dashboard", hash: "#/dashboard" },
    patients: { label: "Patients", hash: "#/patients" },
    drafts: { label: "Unsigned drafts", hash: "#/drafts" },
    calendar: { label: "Calendar", hash: "#/calendar" },
  };
  let chartOrigin = ORIGINS.patients;
  let prevHash = "";
  const routeOf = (hash) => ((hash || "").replace(/^#\//, "").split("/")[0] || "dashboard").split("?")[0];
  const PAT_ALL = /^#\/patients\?all=1/; // the full patient list, vs the search screen
  function noteNavigation(from, to) {
    prevHash = from === "" || from === "#/" ? "#/dashboard" : from; // home is reached at #/ too
    if (CHART_ROUTES.includes(routeOf(to)) && !CHART_ROUTES.includes(routeOf(from))) {
      chartOrigin = ORIGINS[routeOf(from)] || ORIGINS.patients;
      if (routeOf(from) === "patients" && PAT_ALL.test(from)) chartOrigin = { label: "All patients", hash: from };
    }
  }
  // which main nav entry is "where we are": a chart counts under its origin
  const navActive = (navHash, hash) => hash.startsWith(navHash) ||
    (CHART_ROUTES.includes(routeOf(hash)) && routeOf(navHash) === routeOf(chartOrigin.hash));

  /* Breadcrumb trail for the current location — powers the back button and
     the "remember where I was" navigation inside a patient. */
  function breadcrumbFor(hash, user) {
    const seg = hash.replace(/^#\//, "").split("/");
    const route = (seg[0] || "dashboard").split("?")[0];
    const trail = [];
    const patientCrumb = (pid) => {
      const p = S.getPatient(pid);
      if (p) trail.push({ label: S.patientName(p), hash: `#/patient/${pid}` });
    };
    if (route === "patients") {
      trail.push({ label: "Patients", hash: "#/patients" });
      if (PAT_ALL.test(hash)) trail.push({ label: "All patients", hash });
    }
    else if (route === "patient") { trail.push(chartOrigin); patientCrumb((seg[1] || "").split("?")[0]); }
    else if (route === "doc") {
      const d = S.getDoc(seg[1]);
      trail.push(chartOrigin);
      if (d) { patientCrumb(d.patientId); trail.push({ label: d.title, hash }); }
    } else if (route === "intake") {
      trail.push(chartOrigin);
      const editId = (hash.split("?edit=")[1] || "").trim();
      if (editId) { patientCrumb(editId); trail.push({ label: "Edit info", hash }); }
      else trail.push({ label: "New intake", hash });
    } else if (route === "drafts") trail.push({ label: "Unsigned drafts", hash: "#/drafts" });
    else if (route === "calendar") trail.push({ label: "Calendar", hash: "#/calendar" });
    else if (route === "scan") trail.push({ label: "Scan documents", hash: "#/scan" });
    else if (route === "privacy") trail.push({ label: "Privacy & Security", hash: "#/privacy" });
    else if (route === "facility") trail.push({ label: "Facility Admin", hash: "#/facility" });
    else if (route === "visit-time") trail.push({ label: "Visit time", hash: "#/visit-time" });
    else if (route === "profile") trail.push({ label: "My Profile", hash: "#/profile" });
    return trail;
  }

  /* ---- page title + focus on navigation ----
     A single-page app never reloads, so a screen reader hears nothing when the
     route changes and the browser tab says "TheraChart EMR" on every screen.
     Each route names itself in document.title, and a navigation moves focus to
     the new page's heading so it is announced and Tab starts from there.
     Patient names are deliberately kept OUT of the title: it is written into
     browser history and shown on the tab strip and the OS window switcher. */
  const APP_NAME = "TheraChart EMR";
  const setTitle = (label) => { document.title = label ? `${label} — ${APP_NAME}` : APP_NAME; };
  function routeTitle(hash, crumbs) {
    const route = routeOf(hash);
    if (route === "dashboard") return "Dashboard";
    if (route === "patient") return "Patient chart";
    if (route === "doc") {
      const d = S.getDoc((hash.split("/")[2] || "").split("?")[0]);
      return d ? `${docMeta(d.type).label} — Patient chart` : "Document";
    }
    if (route === "intake") return hash.includes("?edit=") ? "Edit patient information" : "New patient intake";
    if (route === "clinics") return "Clinics";
    const last = crumbs[crumbs.length - 1];
    return last ? last.label : "";
  }
  /* Called after a hash navigation has drawn the new screen. A screen that put
     focus somewhere on purpose (a search box, a dialog) keeps it; otherwise the
     clicked link was destroyed with the old DOM and focus fell to <body>. */
  function focusRouteHeading() {
    const a = document.activeElement;
    if (a && a !== document.body && a.isConnected) return;
    const target = document.querySelector("#viewBody h1, #viewBody h2, .landing h1, .login-box h1") || document.getElementById("view");
    if (!target) return;
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }
  // The skip link targets a hash, which would be read as a route; jump by focus instead.
  document.addEventListener("click", (e) => {
    const skip = e.target.closest && e.target.closest("[data-skip]");
    if (!skip) return;
    e.preventDefault();
    const main = document.querySelector("#view, main");
    if (!main) return;
    const h = main.querySelector("h1") || main;
    if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
    h.focus();
  });

  let lastTabIdx = -1; // where the bottom tab pill sat on the previous screen
  /* Which screen the shell last drew, and a count of draws. A page transition
     runs its redraw a frame or more after the hashchange; if the screen was
     already drawn for that hash in between (sign-in draws the dashboard itself,
     a tile tap redraws it), the late redraw would wipe what the user just did. */
  let shellSeq = 0, shellHash = "";
  function renderShell(hash, content, user, bind) {
    shellSeq += 1; shellHash = hash;
    const emrAllowed = S.canAccessEmr(user);
    // the patient assistant drawer is available whenever a patient chart or note is open
    const drawerPid = /^#\/patient\//.test(hash)
      ? (hash.split("/")[2] || "").split("?")[0]
      : /^#\/doc\//.test(hash)
        ? ((S.getDoc((hash.split("/")[2] || "").split("?")[0]) || {}).patientId || null)
        : null;
    if (assistantFor !== drawerPid) { assistantOpen = false; assistantFor = drawerPid; }
    const groups = [
      { label: "Clinic", items: NAV.filter((n) => ["#/dashboard", "#/patients", "#/calendar", "#/scan", "#/visit-time"].includes(n.hash)) },
      { label: "Account", items: NAV.filter((n) => ["#/privacy", "#/facility", "#/clinics", "#/profile"].includes(n.hash)) },
    ];
    const linkHtml = (n) => {
      if (n.adminOnly && user.role !== "admin") return "";
      if (n.ownerOnly && !isOwner()) return "";
      const disabled = n.emr && !emrAllowed;
      const active = navActive(n.hash, hash);
      /* A locked entry has no href: without one an <a> is not in the Tab order
         and Enter does nothing, which pointer-events: none never stopped. The
         role and aria-disabled keep it announced as an unavailable link. */
      return `<a class="nav-link ${active ? "active" : ""} ${disabled ? "disabled" : ""}" ${disabled ? `role="link" aria-disabled="true"` : `href="${n.hash}"`}${active && !disabled ? ` aria-current="page"` : ""}>
        <span class="nav-ico">${n.icon}</span><span class="nav-label">${n.label}</span><span class="nav-label-short">${n.short || n.label}</span></a>`;
    };
    const nav = groups.map((g) => {
      const items = g.items.map(linkHtml).filter(Boolean).join("");
      return items ? `<div class="nav-group"><div class="nav-group-label">${g.label}</div>${items}</div>` : "";
    }).join("");

    // --- mobile bottom bar: the three main workflow destinations as a
    //     segmented pill slider, with a highlight that slides to where we are.
    const primaryNav = NAV.filter((n) => ["#/dashboard", "#/patients", "#/scan", "#/calendar"].includes(n.hash));
    const isTabActive = (n) => navActive(n.hash, hash);
    const activeTabIdx = primaryNav.findIndex(isTabActive);
    /* The whole shell is redrawn on every route, so a pill drawn straight at
       its new index never slides. Draw it where it WAS, then move it below. */
    const pillFrom = activeTabIdx >= 0 && lastTabIdx >= 0 ? lastTabIdx : activeTabIdx;
    const tabbar = `
      <nav class="tabbar" aria-label="Main tabs" style="--tab-count:${primaryNav.length}; --tab-index:${pillFrom < 0 ? 0 : pillFrom}">
        <span class="tab-pill ${activeTabIdx < 0 ? "hidden" : ""}" aria-hidden="true"></span>
        ${primaryNav.map((n) => {
          const disabled = n.emr && !emrAllowed;
          return `<a class="tab ${isTabActive(n) ? "active" : ""} ${disabled ? "disabled" : ""}" ${disabled ? `role="link" aria-disabled="true"` : `href="${n.hash}"`}>
            <span class="tab-ico">${n.icon}</span><span class="tab-label">${n.short}</span></a>`;
        }).join("")}
      </nav>`;

    // --- account menu: the pages that aren't part of the moment-to-moment
    //     workflow (Privacy, Admin, Profile) live here, opened from the avatar.
    const acctNav = NAV.filter((n) => ["#/visit-time", "#/privacy", "#/facility", "#/clinics", "#/profile"].includes(n.hash))
      .filter((n) => !(n.adminOnly && user.role !== "admin"))
      .filter((n) => !(n.ownerOnly && !isOwner()))
      .filter((n) => !(n.emr && !emrAllowed));
    const acctMenuHtml = `
      <div class="acct-menu" id="acctMenu" role="menu" aria-hidden="true">
        <div class="acct-menu-head">
          <div class="avatar">${esc(initials(user.name))}</div>
          <div><b>${esc(user.name)}</b><small>${esc(roleLabel(user))}</small></div>
        </div>
        ${acctNav.map((n) => `<a class="acct-item" role="menuitem" href="${n.hash}"><span class="acct-ico">${n.icon}</span>${esc(n.label)}</a>`).join("")}
        <button class="acct-item bug-trigger" role="menuitem" type="button"><span class="acct-ico">${ICON.wrench}</span>Report a bug</button>
        ${demoOffered() ? `<button class="acct-item demo-trigger" role="menuitem" type="button"><span class="acct-ico">${ICON.flask}</span>Demo clinic</button>` : ""}
        <button class="acct-item danger" id="acctLogout" role="menuitem" type="button"><span class="acct-ico">${ICON.signout}</span>Sign out</button>
      </div>`;

    const crumbs = breadcrumbFor(hash, user);
    const canBack = crumbs.length > 1;
    const crumbBar = crumbs.length ? `
      <div class="crumbbar">
        <nav class="crumbs" aria-label="Breadcrumb">${crumbs.map((c, i) =>
          i === crumbs.length - 1
            ? `<span class="crumb current" aria-current="page">${esc(c.label)}</span>`
            : `<a class="crumb" href="${c.hash}">${esc(c.label)}</a><span class="crumb-sep">›</span>`
        ).join("")}</nav>
      </div>` : "";

    setTitle(routeTitle(hash, crumbs));
    app.innerHTML = `
<div class="shell">
  <a class="skip-link" href="#view" data-skip>Skip to main content</a>
  <aside class="sidebar">
    <div class="sidebar-inner">
      <div class="brand">
        <div class="logo">${ICON.logo}</div>
        <div class="brand-text"><b>Thera<em>Chart</em></b><span>Clinic EMR</span></div>
        ${canBack ? `<button class="nav-back" id="crumbBack" type="button" title="Back" aria-label="Back">${ICON.back}<span>Back</span></button>` : ""}
      </div>
      <button class="note-pin" id="notePin" type="button" hidden></button>
      ${S.canAccessEmr(user) ? `<button class="qj-trigger" id="quickJumpBtn" type="button" title="Quick jump (/ or Ctrl+K / ⌘K)" aria-label="Quick jump"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span class="qj-trigger-label">Quick jump…</span><kbd class="qj-kbd">/</kbd></button>` : ""}
      <button class="topbar-sync" id="topSyncDot" type="button" title="Sync status" aria-label="Sync status">●</button>
      <nav class="nav" aria-label="Main">${nav}${drawerPid ? `<div class="nav-group sidebar-context">
        <div class="nav-group-label">This patient</div>
        <button class="nav-link nav-btn" id="assistantLaunch" type="button"><span class="nav-ico">${ICON.spark}</span><span class="nav-label">Ask about patient</span></button>
      </div>` : ""}</nav>
      <div class="spacer"></div>
      <div class="nav nav-utility"><div class="nav-group">
        <div class="nav-group-label">Help</div>${bugTriggerMarkup()}${demoTriggerMarkup()}
      </div></div>
      <div class="userchip">
        <button class="avatar avatar-btn" id="acctBtn" type="button" aria-haspopup="menu" aria-expanded="false" title="Account">${esc(initials(user.name))}</button>
        <div class="who"><b>${esc(user.name)}</b><small>${esc(roleLabel(user))}</small></div>
        <button id="logoutBtn" class="signout" title="Sign out">${ICON.signout}</button>
      </div>
      ${acctMenuHtml}
    </div>
  </aside>
  <main class="content ${drawerPid ? "patient-bg" : ""}" id="view" tabindex="-1"><div id="sysBannerSlot"></div>${demoBannerMarkup(user)}${crumbBar}<div id="viewBody">${content}</div></main>
  ${tabbar}
  ${drawerPid ? `
  <div class="assistant-backdrop" id="asstBackdrop"></div>
  <aside class="assistant-drawer" id="assistantDrawer" aria-hidden="true" aria-label="Patient assistant">
    <div class="assistant-drawer-head">
      <b>${ICON.spark} Patient assistant</b>
      <button class="drawer-close" id="asstClose" type="button" title="Close" aria-label="Close">✕</button>
    </div>
    <div class="asst-card assistant-drawer-body" id="patientAssistant"></div>
  </aside>` : ""}
  ${bugModalMarkup()}
</div>`;
    document.getElementById("logoutBtn").addEventListener("click", async () => { await signOutFully(); render(); });
    bindBugReporter(user);
    bindDemoSwitch();
    const demoExit = document.getElementById("demoExit");
    if (demoExit) demoExit.addEventListener("click", () => { demoExit.disabled = true; exitDemo(); });

    // account menu (Privacy / Admin / Profile / Sign out), opened from the avatar
    const acctBtn = document.getElementById("acctBtn");
    const acctMenu = document.getElementById("acctMenu");
    if (acctBtn && acctMenu) {
      const setOpen = (open) => {
        acctMenu.classList.toggle("open", open);
        acctBtn.setAttribute("aria-expanded", open ? "true" : "false");
        acctMenu.setAttribute("aria-hidden", open ? "false" : "true");
        // only listen for outside clicks while open — no listener accumulation
        if (open) document.addEventListener("click", onDocClick);
        else document.removeEventListener("click", onDocClick);
      };
      function onDocClick(e) {
        if (!acctMenu.contains(e.target) && !acctBtn.contains(e.target)) setOpen(false);
      }
      acctBtn.addEventListener("click", (e) => { e.stopPropagation(); setOpen(!acctMenu.classList.contains("open")); });
      acctMenu.querySelectorAll("a.acct-item, .acct-item.bug-trigger").forEach((a) => a.addEventListener("click", () => setOpen(false)));
      const acctLogout = document.getElementById("acctLogout");
      if (acctLogout) acctLogout.addEventListener("click", async () => { await signOutFully(); render(); });
    }
    // paint the top-bar sync dot with the live connection state & make it interactive
    if (window.TheraSync && window.TheraSync.refreshBadge) window.TheraSync.refreshBadge();
    const topDot = document.getElementById("topSyncDot");
    if (topDot) topDot.addEventListener("click", () => {
      if (window.TheraSync && window.TheraSync.togglePopover) window.TheraSync.togglePopover(topDot);
    });
    const qjBtn = document.getElementById("quickJumpBtn");
    if (qjBtn) qjBtn.addEventListener("click", () => openQuickJump(user));
    updateSysBanner();
    const back = document.getElementById("crumbBack");
    /* Back returns to the screen the user actually came from when it is on
       this trail (a draft opened straight from the dashboard goes back to the
       dashboard, not to the patient's chart); otherwise one step up the trail. */
    if (back) back.addEventListener("click", () => {
      const prev = crumbs.slice(0, -1).find((c) => c.hash === prevHash);
      goBackTo((prev || crumbs[crumbs.length - 2]).hash);
    });
    app.querySelectorAll("a.crumb").forEach((a) => a.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab is still a new tab
      e.preventDefault();
      goBackTo(a.getAttribute("href"));
    }));
    if (bind) bind(user);
    if (drawerPid) wireAssistantDrawer(drawerPid, user);
    restoreScroll(hash);
    const tabNav = app.querySelector(".tabbar");
    if (tabNav && pillFrom !== activeTabIdx && activeTabIdx >= 0) {
      void tabNav.offsetWidth; // commit the old position so the change transitions
      tabNav.style.setProperty("--tab-index", activeTabIdx);
    }
    lastTabIdx = activeTabIdx;
  }

  /* Mounts the patient assistant into the left drawer and wires its launchers.
     Open state + conversation persist across re-renders (see module state). */
  function wireAssistantDrawer(patientId, user) {
    const drawer = document.getElementById("assistantDrawer");
    const backdrop = document.getElementById("asstBackdrop");
    const body = document.getElementById("patientAssistant");
    if (!drawer || !backdrop) return;
    if (body) renderAssistant(body, patientId, user, { persistKey: patientId });

    const setOpen = (open) => {
      assistantOpen = open;
      drawer.classList.toggle("open", open);
      backdrop.classList.toggle("open", open);
      drawer.setAttribute("aria-hidden", open ? "false" : "true");
      if (open) { layerOpened(); const inp = drawer.querySelector("#asstInput"); if (inp) inp.focus(); }
    };
    [document.getElementById("assistantLaunch"), document.getElementById("assistantLaunchM")]
      .forEach((b) => b && b.addEventListener("click", () => setOpen(true)));
    const close = document.getElementById("asstClose");
    if (close) close.addEventListener("click", () => setOpen(false));
    backdrop.addEventListener("click", () => setOpen(false));
    document.addEventListener("keydown", function esc(e) {
      if (!document.getElementById("assistantDrawer")) return document.removeEventListener("keydown", esc);
      if (e.key === "Escape" && assistantOpen) setOpen(false);
    });
    setOpen(assistantOpen); // restore open state across tab-switch re-renders
  }

  const roleLabel = (u) =>
    u.role === "therapist" ? "Physical Therapist" : u.role === "frontdesk" ? "Front Desk" : "Administrator";

  /* Per-document-type identity: a colour + short label used everywhere a
     document appears, so the four note types are easy to tell apart. */
  const DOC_META = {
    eval:      { label: "Evaluation",  short: "EVAL", cls: "doc-eval" },
    daily:     { label: "Daily Note",  short: "DAILY", cls: "doc-daily" },
    progress:  { label: "Progress",    short: "PROG", cls: "doc-progress" },
    discharge: { label: "Discharge",   short: "DC",   cls: "doc-discharge" },
  };
  const docMeta = (t) => DOC_META[t] || { label: t, short: "", cls: "doc-daily" };

  /* Severity of a body-map finding, from its notes: pain rating, intensity
     words, and symptom type. Drives the pin colour on the body chart. */
  function severityOf(pt) {
    const text = (pt.notes || []).map((n) => n.summary).join(" ").toLowerCase();
    if (/denies/.test(text)) return { level: 0, cls: "sev-none", label: "resolved / denied" };
    const rate = text.match(/(\d{1,2})\/10/);
    const score = rate ? Number(rate[1]) : null;
    if (score !== null) {
      if (score >= 7) return { level: 3, cls: "sev-high", label: "severe" };
      if (score >= 4) return { level: 2, cls: "sev-mid", label: "moderate" };
      return { level: 1, cls: "sev-low", label: "mild" };
    }
    if (/\bsignificant\b|severe|excruciating/.test(text)) return { level: 3, cls: "sev-high", label: "severe" };
    if (/\bmild\b|slight|minor/.test(text)) return { level: 1, cls: "sev-low", label: "mild" };
    if (/pain|sharp|shooting|burning|throbbing/.test(text)) return { level: 2, cls: "sev-mid", label: "moderate" };
    return { level: 1, cls: "sev-low", label: "reported" };
  }

  function blockedView(user) {
    return `
<div class="banner bad">⚠ ${S.licenseExpired(user)
      ? `Your license (${esc(user.license.number)}) expired on ${fmtDate(user.license.expires)}. EMR access and clinical documentation are disabled until it is renewed.`
      : "Your account cannot access the EMR."}
</div>
<div class="card"><div class="empty-state">
  You can still open <a href="#/profile">My Profile</a> and <a href="#/privacy">Privacy &amp; Security</a>.<br>
  Contact your facility administrator to restore access.
</div></div>`;
  }

  /* ================= LOGIN ================= */


  function renderForcePassword(user) {
    setTitle("Set your password");
    app.innerHTML = `
<main class="login-wrap">
  <div class="login-box">
    <div class="brandline">
      <div class="logo">${LOGO_MARK}</div>
      <div><h1>TheraChart EMR</h1><div class="sub">${esc(S.currentClinicName())}</div></div>
    </div>
    <div class="card">
      <h2>Set your password</h2>
      <p style="font-size:13px; color:var(--muted)">Welcome, ${esc(user.name)}. Your account uses a temporary password — choose your own to continue.</p>
      <div class="field"><label>Current (temporary) password</label><input id="fpCur" type="password" autocomplete="current-password" /></div>
      <div class="field"><label>New password (at least 8 characters)</label><input id="fpNew" type="password" autocomplete="new-password" /></div>
      <div class="field"><label>Confirm new password</label><input id="fpConf" type="password" autocomplete="new-password" /></div>
      <button class="btn primary" id="fpSave" style="width:100%; justify-content:center">Set password &amp; continue</button>
      <div class="error" id="fpErr" style="color:var(--danger); font-size:13px; min-height:18px; margin-top:8px"></div>
      <button class="btn small" id="fpLogout" style="margin-top:10px">Sign out</button>
    </div>
  </div>
</main>`;
    const err = document.getElementById("fpErr");
    document.getElementById("fpLogout").addEventListener("click", async () => { await signOutFully(); render(); });
    document.getElementById("fpSave").addEventListener("click", async () => {
      const cur = document.getElementById("fpCur").value;
      const nw = document.getElementById("fpNew").value;
      const cf = document.getElementById("fpConf").value;
      if (nw.length < 8) { err.textContent = "New password must be at least 8 characters."; return; }
      if (nw !== cf) { err.textContent = "New passwords don't match."; return; }
      err.style.color = "var(--muted)"; err.textContent = "Saving…";
      const fail = await window.TheraSync.changePassword({ currentPassword: cur, newPassword: nw });
      if (fail) { err.style.color = "var(--danger)"; err.textContent = fail; return; }
      render(); // mustChangePassword is now cleared server-side + re-pulled
    });
  }

  function renderLanding() {
    // dictation is paused unless the server turns it on; the page only
    // promises what the app in front of the visitor actually does
    const voice = dictationOn();
    const privacyPoint = (icon, title, body) => `
      <div class="lp-privacy-card">
        <div class="lp-privacy-ico">${icon}</div>
        <h3>${title}</h3>
        <p>${body}</p>
      </div>`;
    const facility = esc(S.currentClinicName());
    const feature = (icon, title, body) => `
      <div class="lp-feature">
        <div class="lp-feature-ico">${icon}</div>
        <h3>${title}</h3>
        <p>${body}</p>
      </div>`;
    setTitle("");
    app.innerHTML = `
<div class="landing">
  <a class="skip-link" href="#lpMain" data-skip>Skip to main content</a>
  <header class="lp-nav">
    <div class="brandline">
      <div class="logo">${LOGO_MARK}</div>
      <div><b>TheraChart</b><span class="lp-nav-sub">EMR</span></div>
    </div>
    <div class="lp-nav-actions">
      <button class="btn primary" id="lpSignIn">Sign in</button>
    </div>
  </header>

  <main id="lpMain">
  <section class="lp-hero">
    <div class="lp-hero-copy">
      <div class="lp-eyebrow">Physical therapy EMR · built for the clinic floor</div>
      ${voice ? `<h1>Chart by voice.<br>Map the body.<br><span class="lp-accent">Trust the record.</span></h1>
      <p class="lp-lead">Press <b>Listen &amp; dictate live</b> and speak the way you normally would. TheraChart pins what the patient says to a body map, files ROM, strength and pain into the right fields, and keeps the full transcript — in <b>English and Tagalog together, or English and Cebuano together</b>, both languages understood in the same sentence. Then ask its AI assistant anything about the patient, answered <b>only</b> from that patient's own chart.</p>` : `<h1>Chart it once.<br>Map the body.<br><span class="lp-accent">Trust the record.</span></h1>
      <p class="lp-lead">Type what the patient reports and what you measured, the way you'd write it on paper. TheraChart pins each finding to a body map, files ROM, strength and pain into the right fields, and keeps every patient's evaluations, daily notes and progress reports in one place — with a clinic dashboard that shows exactly what is still outstanding.</p>`}
      <div class="lp-cta">
        <button class="btn primary lp-cta-btn" id="lpStart">Sign in to get started</button>
        <button class="btn ghost lp-cta-btn" data-open-walkthrough type="button">See how it works</button>
      </div>
      <div class="lp-trust">🔒 Records live in an <b>encrypted Google Cloud database</b> under a signed data protection agreement, with your clinic's charts walled off from every other clinic's by a check on the server. ${voice ? "Dictation audio is transcribed and discarded by default, and " : ""}Google's Vertex AI terms bar your patients' data from training its models.</div>
    </div>
    <div class="lp-hero-shot">
      ${voice
        ? `<img src="marketing-screenshots/walkthrough/05-dictation-body-map.jpg" alt="TheraChart dictation and body map" loading="lazy" />`
        : `<img src="marketing-screenshots/walkthrough/02-patient-overview.jpg" alt="TheraChart patient chart" loading="lazy" />`}
    </div>
  </section>

  <section class="lp-features" id="features">
    <h2 class="lp-section-title">Everything a session needs — in one flow</h2>
    <div class="lp-feature-grid">
      ${voice
        ? feature("🎤", "Voice-first dictation", "Speak naturally. Findings pin to the body map and measurements sort themselves into ROM, MMT, special tests and pain — no typing between patients.")
        : feature("✍", "Findings in, chart filed", "Type a finding once — “sharp pain left knee 6/10”, “knee flexion 110 degrees” — and it is pinned to the body map and sorted into ROM, MMT, special tests and pain.")}
      ${feature("🗺️", "Body-mapped findings", "Every symptom lands on a front/back body map with severity, so the whole picture is visible at a glance — and carries onto the printed chart as a labelled list of findings.")}
      ${voice
        ? feature("🌐", "Bilingual dictation", "Choose <b>English &amp; Tagalog</b> or <b>English &amp; Cebuano</b> — your clinic's pairing is the default on every device, any note can change it, and if a visit comes back sounding like the other language the note says so and offers to switch.")
        : feature("📋", "Outstanding work, at a glance", "One dashboard for unsigned notes, progress reports due, expiring authorisations and today's visits — and a search that finds any patient or therapist from one box.")}
      ${!voice ? feature("✦", "Optional AI polish", "When you want it, AI rewrites your entries into clear, professional note sections. You see every change and choose what to keep — the note is complete without it.") : ""}
      ${feature("✦", "Grounded AI assistant", "Ask about a patient's history, trends or precautions. Answers are drawn strictly from that patient's records — it cites its sources and says so when something isn't documented.")}
      ${feature("📈", "Clinical insights", "Cross-visit connections, ROM/pain trends and red flags surfaced as decision support for a licensed PT — never a diagnosis.")}
      ${feature("🛡️", "Privacy by design", "Your own database, walled off per clinic. E-signed notes that lock, amendments that are authorised and audited, and a plain-English page naming exactly which data leaves the clinic and where it goes.")}
    </div>
  </section>

  <section class="lp-shots">
    <div class="lp-shot"><img src="marketing-screenshots/walkthrough/02-patient-overview.jpg" alt="Patient chart overview" loading="lazy" /><span>Everything that needs attention on one patient, before you open a single note.</span></div>
    <div class="lp-shot"><img src="marketing-screenshots/walkthrough/01-dashboard.jpg" alt="Clinic dashboard" loading="lazy" /><span>Clinic-wide view: today's schedule, unsigned drafts and progress reports due.</span></div>
    <div class="lp-shot"><img src="marketing-screenshots/walkthrough/03-documents.jpg" alt="A patient's documents" loading="lazy" /><span>Evaluation, daily notes, progress reports and discharge — each colour-coded, each locked once signed.</span></div>
    <div class="lp-shot"><img src="marketing-screenshots/walkthrough/09-calendar.jpg" alt="Clinic calendar" loading="lazy" /><span>The clinic's schedule, with the visits that still have no note attached to them.</span></div>
  </section>


  <section class="lp-privacy" id="privacy">
    <h2 class="lp-section-title">What happens to your patients' data</h2>
    <p class="lp-privacy-lead">The questions worth asking any system that holds patient records, answered before you ask them.
      Nothing here is a promise about intentions — it is a description of how the software is built, and you can check every line of it from inside the app.</p>
    <div class="lp-privacy-grid">
      ${privacyPoint("📜", "Google is under contract, not just terms of service", `
        TheraChart runs on Google Cloud under a signed agreement covering every service your records
        touch — Cloud Run, Cloud SQL, Speech-to-Text and Vertex AI. It binds Google on how your patients'
        data may be handled and what it may never be used for, and it is already active on our account:
        nothing for your clinic to negotiate, and nothing to arrange before your first patient.`)}
      ${privacyPoint("🧱", "One clinic cannot see another", `
        Every record carries the clinic it belongs to, and every read is filtered by the signed-in user's clinic
        <b>on the server</b> — not hidden in the screen, where a determined browser could go round it.
        It is the single most tested thing in this application.`)}
      ${!voice ? "" : privacyPoint("🎤", "The audio is gone before the note is saved", `
        Dictation streams to Google Speech-to-Text, comes back as text, and the audio is discarded from memory —
        only the transcript reaches the chart. A clinic can turn on a short review window for
        <b>consenting patients only</b>; it is off unless someone deliberately turns it on, and the audio is
        deleted the moment the note is signed.`)}
      ${privacyPoint("🚫", "Your patients do not train anyone's model", `
        Note text sent to Gemini for cleanup or insights is covered by Google's Vertex AI terms, which state
        that customer prompts and responses are <b>not used to train Google's models</b> and are not sold.
        The AI only ever suggests — nothing enters a chart until a licensed clinician approves and signs it.`)}
      ${privacyPoint("⚖️", "The records stay yours", `
        They are your clinic's records, not ours. We hold them for you and act on your instructions, and you
        can take them back or wipe them at any time without asking. The servers sit in a <b>United States</b>
        region unless your clinic asks for a closer one — stated here rather than buried, and your
        administrator can read the exact region live from inside the app.`)}
      ${privacyPoint("📤", "Leaving is a button, not a negotiation", `
        <b>Export backup</b> takes the entire record set in an open format, and <b>Erase all data</b> removes it.
        Neither needs our permission or our help. A clinic that can only leave by asking nicely was never
        really holding its own records.`)}
    </div>
    <div class="lp-privacy-foot">Every notable action — who opened which chart, who signed what, who exported —
      is written to an activity log your administrator can read and filter. <b>Privacy &amp; Security</b> inside the
      app states all of this again, including the region your installation actually runs in, read live rather
      than written into the copy.</div>
  </section>

  <section class="lp-start" id="getting-started">
    <h2 class="lp-section-title">What it takes to start</h2>
    <p class="lp-privacy-lead">The practical questions. Nothing here needs an IT person.</p>
    <div class="lp-start-grid">
      <div class="lp-start-card">
        <h3>${voice ? "A browser and a microphone" : "Just a browser"}</h3>
        <p>Nothing to install and no server to run. TheraChart opens in any current browser on a laptop, tablet or phone,
          and adds itself to the home screen so it launches like an app.${voice ? ` Dictation uses the device's own microphone —
          a laptop's built-in one is enough in an ordinary treatment room.` : ""}</p>
      </div>
      <div class="lp-start-card">
        <h3>A connection, for the parts that need one</h3>
        <p>${voice ? "Dictation and the AI run" : "Syncing and the optional AI run"} on the server, so those need internet. Charts already on the device stay readable
          without it, and anything written while the connection is down is counted and merged the moment it returns —
          the sign-in screen tells you which of the two you are in.</p>
      </div>
      <div class="lp-start-card">
        <h3>Your existing records can come with you</h3>
        <p>Give it a scanned or exported PDF of a patient's past notes and it reads the visits out into the chart —
          dates, findings and measurements — and shows you what it found before a single line is filed.</p>
      </div>
      <div class="lp-start-card">
        <h3>Accounts are approved, never self-opened</h3>
        <p>Staff ask for an account from the sign-in screen and an administrator at your clinic approves it. Every
          account carries a role — therapist, front desk, administrator — and a therapist without a current licence
          number on file can read charts but cannot sign a note.</p>
      </div>
    </div>
    <div class="lp-start-foot">Setting up a new clinic is a short conversation with us rather than a form —
      we create the clinic and its first administrator, and your team requests their own accounts from there.</div>
  </section>

  <section class="lp-final">
    <h2>Ready when you are.</h2>
    <p>Already set up? Sign in with the account your administrator approved.<br>
      New here? Ask for an account from the same screen — or talk to us about setting up your clinic.</p>
    <button class="btn primary lp-cta-btn" id="lpStart2">Sign in</button>
    <div class="lp-foot">TheraChart EMR · ${facility}
      <span class="lp-foot-sep">·</span><a href="/privacy">Privacy Policy</a>
      <span class="lp-foot-sep">·</span><a href="/terms">Terms of Service</a>
    </div>
  </section>
  </main>
</div>
${walkthroughMarkup()}`;
    const go = () => { showLogin = true; goSignIn(); };
    ["lpSignIn", "lpStart", "lpStart2"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("click", go);
    });
    bindWalkthrough();
  }

  /* ================= BUG REPORTING =================

     A tester who spots something odd is the most valuable input this product
     gets, and almost all of it is lost in the gap between noticing and writing
     it down. So this is one button in the left rail — where app-level actions
     already live, rather than floating over the page — three short questions, and
     everything else collected automatically — the route, the screen size, the
     browser, the app revision — because those are exactly the details a tester
     shouldn't have to think about and a developer can't debug without.

     The screenshot is opt-in and carries an explicit warning, because a capture
     of an open chart contains patient information and the report leaves the
     clinic by email. During a demo the data is seeded and fake; on a real
     clinic's instance it would not be, and the warning has to survive that
     change of context.

     Screen capture uses getDisplayMedia, which desktop browsers support and
     iOS Safari does not — so attaching an image file is offered alongside it
     rather than as a fallback nobody finds. */

  const BUG_SEVERITIES = [
    { id: "blocks-me", label: "Blocks me", hint: "I can't carry on" },
    { id: "annoying", label: "Annoying", hint: "There's a way around it" },
    { id: "cosmetic", label: "Looks wrong", hint: "Layout, wording, spacing" },
    { id: "idea", label: "Idea", hint: "Not broken — could be better" },
  ];

  /* Sign out through the sync layer, which also revokes the server session —
     clearing only the local view would leave a live bearer token on the device. */
  async function signOutFully() {
    dropScanJob(); // scanned pages are patient records; they don't outlive the session
    const sync = window.TheraSync;
    if (sync && typeof sync.signOut === "function") await sync.signOut();
    await Promise.resolve(S.logout());
  }

  /* The opener lives in the left rail, styled as one more nav entry, so it sits
     where a tester already looks for app-level actions instead of floating over
     the content. On phones the rail's links collapse into the account menu, so
     the same trigger is rendered there too — hence a class, not an id. */
  function bugTriggerMarkup() {
    return `<button class="nav-link nav-btn bug-trigger" type="button" title="Report a problem or an idea">
      <span class="nav-ico">${ICON.wrench}</span><span class="nav-label">Report a bug</span></button>`;
  }

  /* The demo switch sits in the rail beside the reporter: both are "about the
     app" rather than about a patient, and neither should float over the chart
     it describes. Rendered only when the server offers an invite-only demo,
     which a real clinic deployment does not — so a clinician never sees it.
     Like the reporter it is a class, not an id: the rail collapses into the
     account menu on phones and both places render the same trigger. */
  function demoOffered() {
    return !!(window.TheraSync && window.TheraSync.demoInvite);
  }

  function demoTriggerMarkup() {
    if (!demoOffered()) return "";
    return `<button class="nav-link nav-btn demo-trigger" type="button" title="Sign in to the demo clinic to explore any role">
      <span class="nav-ico">${ICON.flask}</span><span class="nav-label">Demo clinic</span></button>`;
  }

  /* A standing marker on every screen of a demo session.

     The demo is a byte-for-byte copy of the real app pointed at seeded charts,
     which is exactly what makes it useful and exactly what makes it dangerous:
     without a permanent banner it is genuinely possible to write a note into
     the demo believing it is your own clinic. It sits above the breadcrumb, in
     the flow rather than floating, so it never covers the screen it describes. */
  function demoBannerMarkup(user) {
    if (!isDemoSession(user)) return "";
    const back = demoReturnEmail();
    return `
<div class="demo-banner" role="status">
  <span class="demo-badge">Demo</span>
  <span class="demo-banner-text">You're in the demo clinic — every patient here is made up. Nothing you do is saved to a real chart.</span>
  <button class="btn small" id="demoExit" type="button">${back ? `Leave the demo` : `Leave the demo`}</button>
</div>`;
  }

  /* Leaving hands back the sign-in screen, not the previous session: stepping
     into the demo deliberately retires the real token server-side, so there is
     nothing left on this device to return to. The email is remembered so the
     way back is one password rather than a blank form. */
  async function exitDemo() {
    const back = demoReturnEmail();
    clearDemoReturn();
    await signOutFully();
    showLogin = true;
    pendingLoginEmail = back;
    pendingLoginNote = back
      ? `You've left the demo. Sign back in as ${back} to return to your own clinic.`
      : "You've left the demo clinic.";
    /* Exactly one repaint. Changing the hash renders on its own, and calling
       render() as well painted the sign-in card twice — the second pass ran
       after the one-shot note had already been consumed, so the "you've left
       the demo" line and the remembered email flashed and vanished. */
    goSignIn();
  }

  /* Kept in step with the server's own cap in /api/bug-report. */
  const BUG_MAX_SHOTS = 4;
  // one document-level paste listener, replaced rather than stacked: the modal
  // markup is re-inserted on every shell render
  let bugPasteHandler = null;

  function bugModalMarkup() {
    return `
<div class="modal-backdrop bug-backdrop" id="bugBackdrop" role="dialog" aria-modal="true" aria-label="Report a bug" hidden>
  <div class="modal bug-modal">
    <h2>Report a bug or an idea</h2>
    <p class="bug-intro">Every report makes the app better for the clinicians who use it next — thank you for taking the time. Nothing here is too small to send.</p>

    <div class="field"><label for="bugSummary">What happened? *</label>
      <textarea id="bugSummary" rows="2" placeholder="e.g. The measurement table stayed empty after I typed the knee angles"></textarea></div>
    <div class="field"><label for="bugExpected">What did you expect instead?</label>
      <textarea id="bugExpected" rows="2" placeholder="e.g. I expected to see 120 degrees of knee flexion listed"></textarea></div>
    <div class="field"><label for="bugSteps">What were you doing just before?</label>
      <textarea id="bugSteps" rows="2" placeholder="e.g. Opened a patient chart, started a daily note, typed two measurements and pressed Add to note"></textarea></div>

    <div class="field"><label>How much does it get in your way?</label>
      <div class="bug-sevs" id="bugSevs">${BUG_SEVERITIES.map((sv, i) =>
        `<button class="bug-sev ${i === 1 ? "on" : ""}" data-sev="${sv.id}" type="button"><b>${sv.label}</b><small>${sv.hint}</small></button>`).join("")}</div></div>

    <div class="field"><label>Pictures of the problem (optional)</label>
      <div class="bug-shot-actions">
        <button class="btn small" id="bugCapture" type="button">Capture this screen</button>
        <label class="btn small" for="bugFile" style="cursor:pointer">Attach images</label>
        <input type="file" id="bugFile" accept="image/*" multiple hidden />
        <button class="btn small" id="bugShotClear" type="button" hidden>Remove all</button>
        <span class="bug-shot-count" id="bugShotCount"></span>
      </div>
      <div class="hint">Up to ${BUG_MAX_SHOTS} — the screen before and after is often what makes a bug obvious.
        You can also snip part of the screen the way you already do (<b>Windows: Win + Shift + S</b>, <b>Mac: ⌘ + Shift + 4</b>)
        and paste it straight in here with <b>Ctrl/⌘ + V</b>.</div>
      <div class="bug-shot-warn">⚠ A picture of an open chart will include patient details. Only attach one when you're on demo data, or blank out anything real first.</div>
      <div class="bug-shot-preview" id="bugShotPreview" hidden></div>
    </div>

    <div class="bug-ctx" id="bugCtx"></div>
    <div class="error" id="bugErr" style="color:var(--danger); font-size:12.5px; min-height:16px"></div>
    <div class="modal-actions">
      <button class="btn" id="bugCancel" type="button">Cancel</button>
      <button class="btn primary" id="bugSend" type="button">Send report</button>
    </div>
  </div>
</div>`;
  }

  /* Hand a signed-in account the demo clinic's roster and let them pick a role.

     Fetched rather than shipped with the page, so the list only ever leaves the
     server for someone already approved — that request is also the record of
     who asked.

     The picker opens WHILE STILL SIGNED IN. It used to sign out first and drop
     the evaluator at the sign-in screen, which worked while the demo was
     entered with a published password: the picker only had to fill a form. Now
     that entering is a request the server authorizes, signing out first threw
     away the very token that proves they may open it, and every name in the
     picker answered "sign in first". The session is retired instead at the
     moment they step in — by /api/demo-signin, server-side, where the demo
     token replaces it. */
  function bindDemoSwitch() {
    /* The rail and the phone account menu each render a trigger, so progress
       and failure have to show on whichever one was actually pressed while
       both stay disabled — a second click mid-request would sign the evaluator
       out from under the first. */
    const triggers = Array.from(document.querySelectorAll(".demo-trigger"));
    if (!triggers.length) return;
    const setBusy = (on) => triggers.forEach((t) => { t.disabled = on; });
    triggers.forEach((trigger) => {
      trigger.addEventListener("click", async () => {
        const sync = window.TheraSync || {};
        setBusy(true);
        // the rail entry labels its text; the menu row is plain text
        const label = trigger.querySelector(".nav-label") || trigger;
        const was = label.textContent;
        const revert = (msg) => {
          label.textContent = msg;
          setTimeout(() => { label.textContent = was; setBusy(false); }, 2500);
        };
        label.textContent = "Opening…";
        try {
          const r = await fetch("/api/demo-logins", {
            headers: sync.token ? { authorization: `Bearer ${sync.token}` } : {},
          });
          const data = await r.json().catch(() => ({}));
          if (!r.ok || !(data.accounts || []).length) return revert("Demo unavailable");
          label.textContent = was;
          setBusy(false);
          demoPickerModal(data.accounts);
        } catch (_) {
          revert("Couldn't reach the server");
        }
      });
    });
  }

  /* Choosing which role to look around as. Grouped by clinic for the same
     reason the sign-in panel groups: the blank clinic is a different promise
     from the staffed one, and a flat list makes the empty EMR look broken. */
  function demoPickerModal(accounts) {
    const roleWord = (r) => (r === "therapist" ? "Therapist" : r === "frontdesk" ? "Front desk" : "Admin");
    const groups = [];
    for (const a of accounts) {
      const label = a.clinic || "Demo Clinic";
      const g = groups.find((x) => x.label === label);
      (g || groups[groups.push({ label, rows: [] }) - 1]).rows.push(a);
    }
    groups.sort((a, b) => b.rows.length - a.rows.length);
    const m = showModal(`
<h2>Open the demo clinic</h2>
<p style="font-size:12.5px; color:var(--muted); margin-top:0">Pick a role to look around as. You'll be signed out of your own account and into the demo — sign back in whenever you're done.</p>
<div class="pt-pick">
  ${groups.map((g) => `
    ${groups.length > 1 ? `<div class="ta-group">${esc(g.label)}</div>` : ""}
    ${g.rows.map((a) => `
      <button type="button" class="pt-pick-row" data-demo-pick="${esc(a.id)}"${a.status ? " disabled" : ""}>
        <span class="ta-avatar">${esc(initials(a.name))}</span>
        <span class="ta-main"><span class="ta-name">${esc(a.name)}</span>
          <span class="ta-email">${esc(roleWord(a.role))}${a.status ? ` · ${esc(a.status)}` : ""}</span></span>
      </button>`).join("")}`).join("")}
</div>
<div class="error" id="demoPickErr" style="color:var(--danger); font-size:12.5px; min-height:16px"></div>
<div class="modal-actions"><button class="btn" id="demoPickCancel">Cancel</button></div>`);
    m.querySelector("#demoPickCancel").addEventListener("click", closeModal);
    m.querySelectorAll("[data-demo-pick]").forEach((b) =>
      b.addEventListener("click", async () => {
        m.querySelectorAll("[data-demo-pick]").forEach((x) => { x.disabled = true; });
        // captured before the swap: after it, the signed-in user IS the demo one
        const leaving = S.currentUser();
        if (leaving && !isDemoSession(leaving)) rememberDemoReturn(leaving.email || "");
        const fail = await Promise.resolve(S.loginAsDemo(b.dataset.demoPick));
        if (fail) {
          m.querySelectorAll("[data-demo-pick]").forEach((x) => { x.disabled = false; });
          m.querySelector("#demoPickErr").textContent = fail;
          return;
        }
        closeModal();
        showSplash(enterApp);
      }));
  }

  function bindBugReporter(user) {
    const triggers = document.querySelectorAll(".bug-trigger");
    const back = document.getElementById("bugBackdrop");
    if (!triggers.length || !back) return;
    const $ = (id) => document.getElementById(id);
    let severity = "annoying";
    let screenshots = [];

    const context = () => ({
      route: location.hash || "#/",
      screen: `${window.innerWidth}×${window.innerHeight}`,
      browser: navigator.userAgent,
      online: navigator.onLine,
    });

    const showCtx = () => {
      const c = context();
      $("bugCtx").innerHTML = `<b>Sent automatically with your report</b>
        <span>Screen: <span class="mono">${esc(c.route)}</span> · ${esc(c.screen)} · signed in as ${esc(user.name)} (${esc(roleLabel(user))})${c.online ? "" : " · offline"}</span>`;
    };

    const drawShots = () => {
      const prev = $("bugShotPreview");
      prev.hidden = !screenshots.length;
      prev.innerHTML = screenshots.map((src, i) => `
        <figure class="bug-shot">
          <img src="${src}" alt="Attached picture ${i + 1}" />
          <button class="bug-shot-drop" type="button" data-drop="${i}" title="Remove this picture" aria-label="Remove picture ${i + 1}">✕</button>
        </figure>`).join("");
      prev.querySelectorAll("[data-drop]").forEach((b) => b.addEventListener("click", () => {
        screenshots.splice(Number(b.dataset.drop), 1);
        drawShots();
      }));
      $("bugShotClear").hidden = !screenshots.length;
      $("bugShotCount").textContent = screenshots.length
        ? `${screenshots.length} of ${BUG_MAX_SHOTS} attached`
        : "";
    };

    /* Refuses silently-dropping the extras: someone who pastes a fifth picture
       has to be told the fifth is not going, or they will assume it did. */
    const addShot = async (srcUrl) => {
      if (!srcUrl) return;
      if (screenshots.length >= BUG_MAX_SHOTS) {
        $("bugErr").textContent = `That's the most we can send at once — remove one to add another (${BUG_MAX_SHOTS} max).`;
        return;
      }
      const small = await shrink(srcUrl);
      if (!small) { $("bugErr").textContent = "That file didn't look like an image."; return; }
      screenshots.push(small);
      $("bugErr").textContent = "";
      drawShots();
    };

    const open = () => {
      $("bugSummary").value = ""; $("bugExpected").value = ""; $("bugSteps").value = "";
      $("bugErr").textContent = ""; screenshots = []; drawShots(); severity = "annoying";
      back.querySelectorAll("[data-sev]").forEach((b) => b.classList.toggle("on", b.dataset.sev === severity));
      showCtx();
      back.hidden = false;
      layerOpened();
      $("bugSummary").focus();
    };
    const close = () => { back.hidden = true; };

    triggers.forEach((t) => t.addEventListener("click", open));
    $("bugCancel").addEventListener("click", close);
    back.addEventListener("click", (e) => { if (e.target === back) close(); });
    document.addEventListener("keydown", (e) => { if (!back.hidden && e.key === "Escape") close(); });

    back.querySelectorAll("[data-sev]").forEach((b) => b.addEventListener("click", () => {
      severity = b.dataset.sev;
      back.querySelectorAll("[data-sev]").forEach((x) => x.classList.toggle("on", x === b));
    }));

    /* Downscale before sending: a 4K screen grab is ~8 MB of base64, which the
       server rejects and an inbox doesn't want. 1400px wide is plenty to read a
       UI bug from. */
    const shrink = (srcUrl) => new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 1400 / img.naturalWidth);
        const c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = () => resolve(null);
      img.src = srcUrl;
    });

    $("bugCapture").addEventListener("click", async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        $("bugErr").textContent = "This browser can't capture the screen — use “Attach an image” instead.";
        return;
      }
      try {
        // hide our own dialog so the capture shows the app, not this form
        back.style.visibility = "hidden";
        await new Promise((r) => setTimeout(r, 250));
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "browser" }, audio: false });
        const track = stream.getVideoTracks()[0];
        const video = document.createElement("video");
        video.srcObject = stream;
        await video.play();
        await new Promise((r) => setTimeout(r, 300)); // let the first frame arrive
        const c = document.createElement("canvas");
        c.width = video.videoWidth; c.height = video.videoHeight;
        c.getContext("2d").drawImage(video, 0, 0);
        track.stop(); stream.getTracks().forEach((t) => t.stop());
        await addShot(c.toDataURL("image/png"));
      } catch (e) {
        // the user cancelling the picker is not an error worth shouting about
        if (e && e.name !== "NotAllowedError") $("bugErr").textContent = "Couldn't capture the screen — try “Attach an image”.";
      } finally {
        back.style.visibility = "";
      }
    });

    const readFile = (f) => new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(f);
    });

    $("bugFile").addEventListener("change", async (e) => {
      for (const f of Array.from(e.target.files || [])) await addShot(await readFile(f));
      e.target.value = ""; // so re-picking the same file still fires a change
    });
    $("bugShotClear").addEventListener("click", () => { screenshots = []; drawShots(); $("bugFile").value = ""; });

    /* Paste. This is how the OS snipping tools actually hand a picture over —
       Win+Shift+S and ⌘+Shift+4 both leave the crop on the clipboard — so
       supporting Ctrl/⌘+V is what makes "drag a box round the problem" work,
       without this app needing to be able to launch anything.

       On `document` because the paste lands wherever focus is, and replaced
       rather than added: the modal markup is re-inserted on every shell
       render, and stacking listeners would attach the same picture N times. */
    if (bugPasteHandler) document.removeEventListener("paste", bugPasteHandler);
    bugPasteHandler = async (e) => {
      if (back.hidden) return;
      const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
      const files = items.filter((i) => i.kind === "file" && /^image\//.test(i.type)).map((i) => i.getAsFile()).filter(Boolean);
      if (!files.length) return;
      e.preventDefault();
      for (const f of files) await addShot(await readFile(f));
    };
    document.addEventListener("paste", bugPasteHandler);

    $("bugSend").addEventListener("click", async () => {
      const summary = $("bugSummary").value.trim();
      if (!summary) { $("bugErr").textContent = "Please describe what happened, even in one line."; $("bugSummary").focus(); return; }
      const btn = $("bugSend");
      btn.disabled = true; btn.textContent = "Sending…"; $("bugErr").textContent = "";
      try {
        const sync = window.TheraSync || {};
        const fail = await (sync.sendBugReport ? sync.sendBugReport({
          summary, expected: $("bugExpected").value.trim(), steps: $("bugSteps").value.trim(),
          severity, screenshots, context: context(),
        }) : Promise.resolve("Bug reporting needs the clinic server — you appear to be offline."));
        if (fail) { $("bugErr").textContent = fail; return; }
        close();
        alertBanner("Report sent — thank you. That genuinely helps.");
      } finally { btn.disabled = false; btn.textContent = "Send report"; }
    });
  }

  /* ================= "SEE HOW IT WORKS" WALKTHROUGH =================

     A guided tour of real screenshots, opened from the landing page. It exists
     because the hard part of selling this isn't explaining features — it's
     showing a clinic that already has a workflow why they'd change it. So every
     step is framed as "what you do now" against "what happens here", and each
     one points at the actual screen where it lives.

     The images are captured from the running app rather than mocked up, so a
     stale screenshot is a bug we can see rather than a promise we can't keep.
     They are numbered by step because a visit genuinely is a sequence.

     Nothing here claims a feature the product doesn't have — the AI review,
     the 8-minute rule, the authorisation counter and the audit log are all
     shown in their own screens, from seeded clinical data. */

  const WALKTHROUGH = [
    {
      shot: "05-dictation-body-map",
      title: "Talk through the visit. It writes the note.",
      now: "You finish the session, then type the note up afterwards — usually after hours, usually from memory.",
      here: "Press <b>Listen &amp; dictate live</b> and speak the way you already speak. Your clinic's pairing — <b>English &amp; Tagalog</b> or <b>English &amp; Cebuano</b> — is what every device starts on, and you can change it on any note. Dictation sends one pairing at a time, so if the transcript comes back sounding like the other language the note tells you and offers to switch. What the patient says goes in their words; what you observe is filed as your findings. The body area they mention gets pinned to the map automatically.",
      where: "Inside any note · <b>Dictation &amp; body map</b>, top left",
    },
    {
      shot: "06-measurements-filed",
      title: "Measurements sort themselves into the right rows.",
      now: "ROM and strength go on a paper form, then get copied into the note, then copied again into the progress report.",
      here: 'Say <i>"right shoulder abduction 90 degrees, external rotation 45, deltoid strength 4 over 5"</i> and all three land as separate, labelled measurements — joint, motion, side and value — without you naming the joint twice.',
      where: "Inside any note · step <b>Objective</b>, in the note column",
    },
    {
      shot: "07-ai-review",
      title: "A second read before you sign.",
      now: "No one reviews the note before it is filed. Whatever was typed at the end of a long day is what the payer sees.",
      here: "Ask for a clean-up and it reorganises the transcript, proposes the findings, and tidies the wording. <b>You approve every line</b> — speaker labels, findings, section text. Nothing enters the chart until you accept it and sign.",
      where: "Inside any note · <b>✦ Review &amp; clean up with AI</b>",
    },
    {
      shot: "02-patient-overview",
      title: "The chart remembers, so you don't have to.",
      now: "\"How is this patient actually doing?\" means flipping back through months of paper and comparing numbers by eye.",
      here: "One screen: what needs attention today, goals against their target dates, outcome scores trended across the episode, and precautions on a banner that follows you into every screen of the chart.",
      where: "Any patient · <b>Overview</b> tab",
    },
    {
      shot: "08-billing",
      title: "Therapists log time. The manager does billing.",
      now: "Therapists work out codes and units between patients, and a miscount is either lost revenue or a claim problem.",
      here: "The therapist records one thing for the books: how long the visit took — tap 30, 45 or 60, or enter start and finish. The clinic manager sees every visit's time on one page and does the billing from there. The signature, licence number and timestamp lock to the note.",
      where: "Inside any note · the last step, <b>Time with the patient</b> · managers: <b>Visit time</b>",
    },
    {
      shot: "04-patient-info",
      title: "Authorisation you can see before the visit, not after.",
      now: "The HMO approval runs out unnoticed until the claim is rejected — months later, when the money is already spent.",
      here: "Visits authorised, visits used and the expiry date sit on the patient's chart and count down as they attend. Provider, member ID and approval reference are all in one place when the claim has to be filed.",
      where: "Any patient · <b>Info</b> tab · Insurance &amp; authorisation",
    },
    {
      shot: "10-intake-guardrails",
      title: "Intake errors are caught before the chart exists.",
      now: "A mistyped mobile number isn't discovered until someone tries to phone about a cancelled slot.",
      here: "Phone numbers format themselves as Philippine numbers as they're typed. Birth dates can't be in the future. A patient who already exists is flagged before a duplicate chart is made. Genuine errors are blocked; judgement calls are flagged as warnings, not refused.",
      where: "<b>Patients → New patient intake</b>",
    },
    {
      shot: "11-privacy",
      title: "Who saw what, in plain language.",
      now: "Records sit in a filing cabinet or a shared folder, and there's no way to answer \"who opened this chart?\"",
      here: "Every sign-in, chart opened, note signed and amendment is recorded and searchable. The same page states plainly which company processes what data and where, so when a patient asks where their records are, you can answer without going looking.",
      where: "<b>Privacy &amp; Security</b> in the sidebar",
    },
  ];

  /* The same tour with dictation paused: the steps that described speaking
     describe typing instead, so the tour never shows a control the app has
     hidden. Only the words change — the screenshots are still the dictation
     build's and want recapturing. */
  const WALKTHROUGH_TYPED = {
    "05-dictation-body-map": {
      title: "Type the findings once. The chart files them.",
      here: "Type what the patient reports and what you found into <b>Add findings</b> — <i>“sharp pain in the left knee, 6/10, worse on stairs”</i>. The body area is pinned on the map with its severity, the pain score goes to the measurement table, and the sentence lands in the right section of the note.",
      where: "Inside any note · <b>Findings &amp; body map</b>, top left",
    },
    "06-measurements-filed": {
      here: 'Type <i>"right shoulder abduction 90 degrees, external rotation 45, deltoid strength 4 over 5"</i> and all three land as separate, labelled measurements — joint, motion, side and value — without you naming the joint twice.',
    },
    "07-ai-review": {
      title: "An optional second read before you sign.",
      here: "When you want it, the AI reads your entries and offers a cleaner, more professional version of each section. <b>You approve every line</b> — nothing enters the chart until you accept it and sign, and the note is complete without it.",
      where: "Inside any note · <b>✦ Polish wording with AI</b>",
    },
  };
  const walkthroughSteps = () => (dictationOn()
    ? WALKTHROUGH
    : WALKTHROUGH.map((s) => Object.assign({}, s, WALKTHROUGH_TYPED[s.shot] || {})));

  function walkthroughMarkup() {
    const WALKTHROUGH = walkthroughSteps();
    const slides = WALKTHROUGH.map((s, i) => `
      <figure class="wt-slide ${i === 0 ? "on" : ""}" data-wt-slide="${i}" ${i === 0 ? "" : 'aria-hidden="true"'}>
        <div class="wt-shotwrap">
          <!-- data-src, not src+lazy: a lazy image inside a display:none slide
               never enters the viewport, so it never loads and the tour opens
               on a blank panel. show() assigns the real src for the current
               step and pre-loads the next one. -->
          <img data-src="marketing-screenshots/walkthrough/${s.shot}.jpg" alt="${esc(s.title)}" />
        </div>
        <figcaption class="wt-copy">
          <div class="wt-step">Step ${i + 1} of ${WALKTHROUGH.length}</div>
          <h3>${s.title}</h3>
          <div class="wt-compare">
            <div class="wt-now"><span class="wt-tag">How it works now</span><p>${s.now}</p></div>
            <div class="wt-here"><span class="wt-tag">With TheraChart</span><p>${s.here}</p></div>
          </div>
          <div class="wt-where"><span>Where it lives</span> ${s.where}</div>
        </figcaption>
      </figure>`).join("");

    return `
<div class="wt-backdrop" id="wtBackdrop" role="dialog" aria-modal="true" aria-label="How TheraChart works" hidden>
  <div class="wt-panel">
    <header class="wt-head">
      <div><b>How it works</b><span class="wt-sub">A visit, start to finish — in the real app</span></div>
      <button class="wt-close" id="wtClose" type="button" aria-label="Close">✕</button>
    </header>
    <div class="wt-stage" id="wtStage">${slides}</div>
    <footer class="wt-foot">
      <button class="btn" id="wtPrev" type="button">← Back</button>
      <div class="wt-dots" id="wtDots">${WALKTHROUGH.map((s, i) =>
        `<button class="wt-dot ${i === 0 ? "on" : ""}" data-wt-go="${i}" type="button" aria-label="Step ${i + 1}: ${esc(s.title)}"></button>`).join("")}</div>
      <button class="btn primary" id="wtNext" type="button">Next →</button>
    </footer>
  </div>
</div>`;
  }

  function bindWalkthrough() {
    const back = document.getElementById("wtBackdrop");
    if (!back) return;
    const slides = [...back.querySelectorAll("[data-wt-slide]")];
    const dots = [...back.querySelectorAll("[data-wt-go]")];
    const stage = document.getElementById("wtStage");
    let at = 0;

    // Load this step's screenshot and the next one, so paging forward is
    // instant without pulling all 2 MB the moment the tour opens.
    const load = (i) => {
      const img = slides[i] && slides[i].querySelector("img[data-src]");
      if (img) { img.src = img.dataset.src; img.removeAttribute("data-src"); }
    };

    const show = (n) => {
      at = Math.max(0, Math.min(WALKTHROUGH.length - 1, n));
      load(at); load(at + 1);
      slides.forEach((el, i) => {
        el.classList.toggle("on", i === at);
        if (i === at) el.removeAttribute("aria-hidden"); else el.setAttribute("aria-hidden", "true");
      });
      dots.forEach((d, i) => d.classList.toggle("on", i === at));
      document.getElementById("wtPrev").disabled = at === 0;
      const next = document.getElementById("wtNext");
      next.textContent = at === WALKTHROUGH.length - 1 ? "Sign in →" : "Next →";
      if (stage) stage.scrollTop = 0;
    };

    const open = () => {
      back.hidden = false;
      document.body.style.overflow = "hidden";
      layerOpened();
      show(0);
      document.getElementById("wtNext").focus();
    };
    const close = () => {
      back.hidden = true;
      document.body.style.overflow = "";
    };

    document.getElementById("wtClose").addEventListener("click", close);
    back.addEventListener("click", (e) => { if (e.target === back) close(); });
    document.getElementById("wtPrev").addEventListener("click", () => show(at - 1));
    document.getElementById("wtNext").addEventListener("click", () => {
      // the last step hands straight over to signing in — the whole point
      if (at === WALKTHROUGH.length - 1) { close(); showLogin = true; goSignIn(); return; }
      show(at + 1);
    });
    dots.forEach((d) => d.addEventListener("click", () => show(Number(d.dataset.wtGo))));

    document.addEventListener("keydown", (e) => {
      if (back.hidden) return;
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") show(at + 1);
      else if (e.key === "ArrowLeft") show(at - 1);
    });

    // the landing page's "See how it works" opens this instead of jumping to an anchor
    document.querySelectorAll('[data-open-walkthrough]').forEach((el) =>
      el.addEventListener("click", (e) => { e.preventDefault(); open(); }));
  }

  function renderLogin() {
    // Test/demo accounts shown on the sign-in screen so a handful of testers can
    // log straight in. The server advertises them via /api/bootstrap (only the
    // seeded @therachart.demo accounts — never real staff); in local demo mode
    // we build the same list from the on-device roster.
    let testAccounts = (window.TheraSync && window.TheraSync.testAccounts) || [];
    if (!testAccounts.length && window.TheraSync && window.TheraSync.mode === "local") {
      // Match on the seeded ids, not the email domain: a therapist added through
      // Calendar → "+ Add PT" is saved without an email and gets an
      // @therachart.demo one, so a domain filter would list real staff here as a
      // test account with a published password. (Server mode is gated separately,
      // behind THERACHART_DEMO_LOGINS — see server.js demoLogins.)
      const seeded = new Set(S.SEEDED_DEMO_USER_IDS || []);
      testAccounts = S.users()
        .filter((u) => seeded.has(u.id) && /@therachart\.demo$/i.test(u.email || ""))
        .map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role,
          status: u.active === false ? "sign-in blocked (voided)" : "",
          clinic: S.clinicName(u.clinicId) }));
    }
    testAccounts = testAccounts.slice(0, 10); // keep the panel short
    const roleWord = (r) => r === "therapist" ? "Therapist" : r === "frontdesk" ? "Front desk" : "Admin";

    /* The accounts collapse behind one summary so the sign-in card leads with
       the actual sign-in, not with six demo rows. Grouped by clinic and kept in
       ONE dropdown: u-fresh lives in its own empty clinic, and a flat list
       under a single "Demo Clinic" heading would promise the seeded charts and
       then open a blank EMR. The subheadings only appear when there is more
       than one group. <details> is deliberate — it opens without JavaScript,
       is keyboard-operable, and is announced as expandable by screen readers. */
    const demoGroups = [];
    for (const a of testAccounts) {
      const label = a.clinic || "Demo Clinic";
      const g = demoGroups.find((x) => x.label === label);
      (g || demoGroups[demoGroups.push({ label, rows: [] }) - 1]).rows.push(a);
    }
    // Biggest clinic first. The staffed demo clinic is the one to open on; the
    // blank single-admin clinic is the sideshow and reads as an odd lead.
    demoGroups.sort((a, b) => b.rows.length - a.rows.length);
    const demoRow = (a) => `
      <button type="button" class="ta-row" data-ta-id="${esc(a.id || "")}">
        <span class="ta-avatar">${esc(initials(a.name))}</span>
        <span class="ta-main"><span class="ta-name">${esc(a.name)}</span><span class="ta-email">${esc(a.email)}</span></span>
        <span class="ta-role">${esc(roleWord(a.role))}${a.status ? `<span class="ta-status">${esc(a.status)}</span>` : ""}</span>
      </button>`;
    // Google sign-in appears only when the server advertises a client id.
    const googleClientId = (window.TheraSync && window.TheraSync.googleClientId) || "";
    // Requesting an account needs the approval queue, which only the server has.
    const serverMode = !!(window.TheraSync && window.TheraSync.mode === "server");
    setTitle("Sign in");
    app.innerHTML = `
<main class="login-wrap">
  <div class="login-box">
    <div class="brandline">
      <div class="logo">${LOGO_MARK}</div>
      <div>
        <h1>TheraChart EMR</h1>
        <div class="sub">${esc(S.currentClinicName())}</div>
      </div>
    </div>
    <div class="card">
      <div class="login-cardhead">
        <h2>Sign in</h2>
        <button class="btn small ghost" id="backToLanding" type="button">← Back</button>
      </div>
      ${pendingLoginNote ? `<div class="banner" style="margin-top:4px">${esc(pendingLoginNote)}</div>` : ""}
      <div class="field" style="margin-top:4px">
        <label for="emailInput">Email</label>
        <input id="emailInput" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="you@clinic.com" value="${esc(pendingLoginEmail)}" />
      </div>
      <div class="field">
        <label for="pinInput">Password</label>
        <input id="pinInput" type="password" autocomplete="current-password" placeholder="Enter your password" />
      </div>
      <button class="btn primary" id="loginBtn" style="width:100%; justify-content:center">Sign in</button>
      <div class="error" id="loginErr" style="color:var(--danger); font-size:13px; min-height:18px; margin-top:8px"></div>
      ${googleClientId ? `<div class="login-or"><span>or</span></div><div id="googleBtnWrap" class="google-btn-wrap"></div>` : ""}
      ${serverMode ? `
      <div class="signup-cta">
        No account yet? <button type="button" class="linkish" id="askAccountBtn">Request an account</button>
      </div>
      <div class="signup-panel" id="askAccountPanel" hidden>
        <div class="signup-intro">An administrator approves every account before it works. Choose your password now — you'll use it once you're approved.</div>
        <div class="field"><label for="suName">Your name</label>
          <input id="suName" type="text" autocomplete="name" placeholder="Maria Santos" /></div>
        <div class="field"><label for="suEmail">Email</label>
          <input id="suEmail" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="you@clinic.com" /></div>
        <div class="field"><label for="suPw">Choose a password</label>
          <input id="suPw" type="password" autocomplete="new-password" placeholder="At least 8 characters" /></div>
        <div class="signup-actions">
          <button class="btn primary" id="suSend" type="button">Send request</button>
          <button class="btn" id="suCancel" type="button">Cancel</button>
        </div>
        <div class="signup-msg" id="suMsg"></div>
      </div>` : ""}
      ${testAccounts.length ? `
      <!-- open by default: this panel only renders on a box that publishes its
           demo logins, where being one click from inside is the entire point.
           (It used to wait for a demoOpen flag set by the demo switch, which
           now opens its own picker inside the app — leaving nothing to set it
           and the panel permanently shut.) -->
      <details class="test-accounts" id="demoAccounts" open>
        <summary class="ta-summary">
          <span class="ta-sum-main">
            <span class="ta-sum-title">Demo Clinic</span>
            <span class="ta-sum-sub">Try any role — ${testAccounts.length} test ${testAccounts.length === 1 ? "account" : "accounts"}</span>
          </span>
          <svg class="ta-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </summary>
        <div class="ta-body">
          <div class="ta-pw">Tap a name to open that account — no password needed.</div>
          ${demoGroups.map((g) => `
          ${demoGroups.length > 1 ? `<div class="ta-group">${esc(g.label)}</div>` : ""}
          <div class="ta-list">${g.rows.map(demoRow).join("")}</div>`).join("")}
        </div>
      </details>`
        : `<div class="demo-note">Use the email and password your administrator gave you. First time in? You'll set your own password.</div>`}
    </div>
  </div>
</main>`;
    // one-shot: the "you've left the demo" note belongs to this render only
    pendingLoginNote = "";
    pendingLoginEmail = "";
    const emailEl = document.getElementById("emailInput");
    const pinEl = document.getElementById("pinInput");
    if (emailEl.value) pinEl.focus();
    const doLogin = async () => {
      const err = document.getElementById("loginErr");
      const email = emailEl.value.trim();
      if (!email) { err.style.color = "var(--danger)"; err.textContent = "Enter your email."; emailEl.focus(); return; }
      err.style.color = "var(--muted)"; err.textContent = "Signing in…";
      // S.login may be wrapped by the sync layer and return a promise
      const fail = await Promise.resolve(S.login(email, pinEl.value));
      if (fail) { err.style.color = "var(--danger)"; err.textContent = fail; return; }
      // A brief branded splash marks the transition, then the app appears.
      showSplash(enterApp);
    };
    document.getElementById("loginBtn").addEventListener("click", doLogin);
    [emailEl, pinEl].forEach((el) => el.addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); }));
    /* Clicking a demo account opens it. It used to fill the password in for
       you, which meant the demo was only ever as private as a string printed on
       the screen; now the server decides whether this caller may open it and no
       password is involved at all. */
    document.querySelectorAll(".ta-row").forEach((row) => row.addEventListener("click", async () => {
      const id = row.getAttribute("data-ta-id");
      const err = document.getElementById("loginErr");
      if (!id) return;
      if (err) { err.style.color = "var(--danger)"; err.textContent = ""; }
      document.querySelectorAll(".ta-row").forEach((r) => { r.disabled = true; });
      const fail = await Promise.resolve(S.loginAsDemo(id));
      if (fail) {
        document.querySelectorAll(".ta-row").forEach((r) => { r.disabled = false; });
        if (err) err.textContent = fail;
        return;
      }
      showSplash(enterApp);
    }));
    /* Request an account. The reply is deliberately the same whether or not the
       address is already known — the server decides that, and the wording here
       must not give it away either. */
    const askBtn = document.getElementById("askAccountBtn");
    if (askBtn) {
      const panel = document.getElementById("askAccountPanel");
      const msg = document.getElementById("suMsg");
      const send = document.getElementById("suSend");
      askBtn.addEventListener("click", () => {
        panel.hidden = false;
        askBtn.closest(".signup-cta").hidden = true;
        document.getElementById("suName").focus();
      });
      document.getElementById("suCancel").addEventListener("click", () => {
        panel.hidden = true;
        askBtn.closest(".signup-cta").hidden = false;
        msg.textContent = "";
      });
      send.addEventListener("click", async () => {
        const name = document.getElementById("suName").value.trim();
        const email = document.getElementById("suEmail").value.trim();
        const password = document.getElementById("suPw").value;
        msg.className = "signup-msg";
        if (!name) { msg.classList.add("bad"); msg.textContent = "Please give your name."; return; }
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.classList.add("bad"); msg.textContent = "Enter a valid email address."; return; }
        if (password.length < 8) { msg.classList.add("bad"); msg.textContent = "Choose a password of at least 8 characters."; return; }
        send.disabled = true;
        msg.textContent = "Sending…";
        const r = await window.TheraSync.requestAccount({ name, email, password });
        send.disabled = false;
        if (r.error) { msg.classList.add("bad"); msg.textContent = r.error; return; }
        msg.classList.add("good");
        msg.textContent = r.message || "Request sent.";
        ["suName", "suEmail", "suPw"].forEach((id) => { document.getElementById(id).value = ""; });
      });
    }

    const back = document.getElementById("backToLanding");
    if (back) back.addEventListener("click", () => { showLogin = false; goLanding(); });
    if (googleClientId) mountGoogleButton(googleClientId);
    emailEl.focus();
  }

  /* Render Google's "Sign in with Google" button into the login card and wire
     its callback. On success the server verifies the returned ID token, maps the
     email to a role (allowlist), and hands back a session — then we splash into
     the app, exactly like a password sign-in. The GIS library is loaded once. */
  /* Make sure the GIS library is loaded and initialized, wherever we are in the
     app — mountGoogleButton only runs on the login card, so by the time someone
     signs a note the library may never have been initialized at all.
     Calls back with true once google.accounts.id is ready to render a button. */
  function ensureGis(clientId, cb) {
    const ready = () => !!(window.google && google.accounts && google.accounts.id);
    if (!clientId) return cb(false);
    if (ready()) return cb(true);
    if (!document.getElementById("gsiScript")) {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true; s.defer = true; s.id = "gsiScript";
      s.onload = () => cb(ready());
      s.onerror = () => { s.remove(); cb(false); }; // so a retry loads it afresh
      document.head.appendChild(s);
      return;
    }
    // script tag present but the library is still initialising
    const t = setInterval(() => { if (ready()) { clearInterval(t); cb(true); } }, 150);
    setTimeout(() => { clearInterval(t); if (!ready()) cb(false); }, 5000);
  }

  /** Does this account sign in with Google (and so have no password to re-enter)? */
  const isGoogleAccount = (u) => !!u && u.authProvider === "google" && !u.passwordHash && !u.pin;

  /* An account with no password on file at all — the seeded demo accounts, whose
     credentials the server strips on every boot so a leaked "1234" is worthless.
     They are entered by being picked, not by typing a secret, so /api/verify-password
     can never pass for one: asking them for a password to e-sign is a locked door
     with no key, and it made the demo unable to do the one thing the product is for.
     They re-attest the way the modal already asks everyone to — by typing their full
     registered name, which store.signDoc() checks server-side.

     Explicitly `=== false`, so a server too old to send the flag still gets the
     password field. The failure to avoid is dropping the gate for an account that
     really does have one. */
  const hasNoPassword = (u) => !!u && !isGoogleAccount(u) && u.hasPassword === false;

  /* Render a Google button inside a modal that yields a FRESH id token and
     verifies it against the signed-in account server-side. This is how a
     Google user re-authenticates to e-sign: they have no password, so
     /api/verify-password can never pass for them.
     onResult receives { ok } or { ok:false, error }. */
  function mountGoogleReauth(el, onResult, onUnavailable) {
    const clientId = (window.TheraSync && window.TheraSync.googleClientId) || "";
    el.textContent = "Loading Google…";
    ensureGis(clientId, (ok) => {
      if (!ok) {
        if (onUnavailable) return onUnavailable();
        el.innerHTML = '<div class="banner warn" style="margin:0">Couldn\'t load Google sign-in, so this signature can\'t be confirmed right now. Check your connection and reopen this dialog.</div>';
        return;
      }
      google.accounts.id.initialize({
        client_id: clientId,
        callback: async (resp) => {
          el.textContent = "Confirming with Google…";
          const r = await window.TheraSync.verifyGoogle(resp.credential);
          onResult(r);
        },
      });
      el.innerHTML = "";
      google.accounts.id.renderButton(el, { theme: "outline", size: "large", text: "continue_with", width: 280 });
    });
  }

  function mountGoogleButton(clientId) {
    const onCredential = async (resp) => {
      const err = document.getElementById("loginErr");
      if (err) { err.style.color = "var(--muted)"; err.textContent = "Signing in with Google…"; }
      const fail = await window.TheraSync.googleLogin(resp.credential);
      if (fail) { if (err) { err.style.color = "var(--danger)"; err.textContent = fail; } return; }
      showSplash(enterApp);
    };
    const draw = () => {
      const wrap = document.getElementById("googleBtnWrap");
      if (!wrap || !(window.google && google.accounts && google.accounts.id)) return false;
      google.accounts.id.initialize({ client_id: clientId, callback: onCredential });
      wrap.innerHTML = "";
      google.accounts.id.renderButton(wrap, { theme: "outline", size: "large", text: "signin_with", width: 320 });
      return true;
    };
    if (draw()) return;
    if (!document.getElementById("gsiScript")) {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true; s.defer = true; s.id = "gsiScript";
      s.onload = draw;
      document.head.appendChild(s);
    } else {
      // tag present but library still initialising — poll briefly, then give up
      const t = setInterval(() => { if (draw()) clearInterval(t); }, 150);
      setTimeout(() => clearInterval(t), 5000);
    }
  }

  const phoneWidth = window.matchMedia("(max-width: 720px)"); // the phone layout's own breakpoint

  /* ================= DASHBOARD ================= */

  /* Whose work the dashboard shows: "me", "clinic", or a staff id picked from
     the search. A therapist starts on their own queue and front desk/admin
     accounts start on the clinic's, because that is the question each of them
     opens the app with. Kept in memory only — it is a view, not a setting. */
  const dashState = { scope: null, forUser: null };

  /* Who a patient's outstanding work belongs to. There is no assigned
     therapist on a patient record, so it is whoever wrote the most recent
     note, falling back to whoever the latest visit is booked with. */
  function patientOwner(p) {
    const docs = S.docsFor(p.id);
    if (docs.length) return docs[docs.length - 1].createdBy;
    const appts = S.appointments().filter((a) => a.patientId === p.id && a.status !== "cancelled")
      .sort((a, b) => (a.start < b.start ? 1 : -1));
    return appts.length ? appts[0].therapistId : null;
  }

  const daysSince = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
  const ageLabel = (iso) => { const d = daysSince(iso); return d === 0 ? "today" : d === 1 ? "1 day old" : `${d} days old`; };
  /* A draft older than this is no longer "today's paperwork" — it is a note a
     payer or a covering therapist may already be missing. */
  const DRAFT_OVERDUE_DAYS = 2;

  // today's visits in time order, each with the note written for it so far
  function visitsToday(scope) {
    const today = todayIso(), docs = S.documents().filter((d) => dayOf(d.createdAt) === today);
    return S.apptsOn(today).filter((a) => a.status !== "cancelled" && (scope === "clinic" || a.therapistId === scope))
      .sort((a, b) => (a.start < b.start ? -1 : 1))
      .map((appt) => ({
        appt,
        note: docs.filter((d) => d.patientId === appt.patientId).sort((x) => (x.status === "signed" ? -1 : 1))[0] || null,
      }));
  }

  /* Everything the dashboard needs, computed once per render and filtered to
     the chosen scope. The patient-level items come from needsAttention() — the
     same checklist the patient chart shows — so the two can never disagree
     about what is outstanding. */
  function workload(user, scope) {
    const owns = (id) => scope === "clinic" || id === scope;
    const patients = S.patients();
    const docs = S.documents();

    const drafts = docs.filter((d) => d.status === "draft" && owns(d.createdBy))
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)); // oldest first: the most overdue leads
    const overdueDrafts = drafts.filter((d) => daysSince(d.createdAt) >= DRAFT_OVERDUE_DAYS);

    const visits = visitsToday(scope);
    // a no-show has nothing to write up
    const visitsNoNote = visits.filter((v) => !v.note && v.appt.status !== "no-show");

    // patient-level follow-ups: drafts and today's-visit items are already
    // their own sections, so they are left out here rather than counted twice
    const followUps = [];
    const housekeeping = [];
    patients.forEach((p) => {
      const owner = patientOwner(p);
      if (scope !== "clinic" && owner !== scope) return;
      needsAttention(p).forEach((it) => {
        if (it.tab === "documents" && it.status === "draft") return;
        if (/^Visit booked today/.test(it.text)) return;
        const row = Object.assign({ patient: p, owner }, it);
        (it.level === "warn" ? followUps : housekeeping).push(row);
      });
    });
    const progressDue = followUps.filter((r) => /^Progress report due/.test(r.text));

    // staff licences are the clinic's problem, so they only show clinic-wide
    const licences = scope === "clinic" && user.role === "admin"
      ? S.staff().filter((u) => u.active && S.licenseExpiresSoon(u)) : [];

    // change requests wait on whoever runs the schedule, on their own view
    const requests = S.canEditSchedule(user) && (scope === "clinic" || scope === user.id)
      ? S.scheduleRequests().filter((r) => r.status === "pending") : [];

    /* Signed visits with no service codes wait on whoever does the billing —
       an admin with billing access — on their own view or the whole clinic's.
       One queue item for all of them: billing is done as a batch on Visit
       time, not patient by patient. Drafts are left out; a note is billed
       once it is signed. So are imported paper records, which were billed (or
       not) long before they were scanned. */
    const unbilled = S.canSetPrices(user) && (scope === "clinic" || scope === user.id)
      ? docs.filter((d) => d.status === "signed" && !d.imported && !S.visitCharges(d).length)
        .sort((a, b) => ((a.date || a.createdAt) < (b.date || b.createdAt) ? -1 : 1))
      : [];

    return { drafts, overdueDrafts, visits, visitsNoNote, followUps, progressDue, housekeeping, licences, requests, unbilled };
  }

  /* The work queue is each person's own to arrange, one list at a time.
     Every section has its own Filter button: sort (most overdue first by
     default, or name, type, or the person's own order), what kind of item to
     show, and one patient. Items move by their ⠿ grip. The sort and the order
     are kept per user and per section in this browser, like the collapsed
     note groups; the kind/patient filters last for the visit. Sections show
     QUEUE_PAGE items with "Show all" rather than pages: the most urgent work
     stays on screen, and the filters are the way to narrow a long list. */
  const QUEUE_PAGE = 5;
  // "Default order" is most overdue first. A hand arrangement isn't a sort to
  // pick: dragging an item makes it ("Custom order"), and Reset undoes it.
  const QUEUE_SORTS = [["overdue", "Default order"], ["name", "Name"], ["type", "Type"]];
  const sortLabel = (k) => (k === "mine" ? "Custom order" : (QUEUE_SORTS.find(([x]) => x === k) || [, k])[1]);
  // what each list can be narrowed to, in the order "Type" sorts by
  const QUEUE_KINDS = {
    drafts: [["eval", "Evals"], ["daily", "Daily notes"], ["progress", "Progress reports"], ["discharge", "Discharges"]],
    today: [["nonote", "No note yet"], ["draft", "Draft started"], ["signed", "Signed"], ["noshow", "No-show"]],
    follow: [["request", "Schedule requests"], ["progress", "Progress reports"], ["auth", "Authorisations"], ["order", "Doctor's orders"], ["goal", "Goals"], ["time", "Visit time"], ["billing", "Billing"], ["licence", "Licences"], ["other", "Other"]],
  };
  QUEUE_KINDS.house = QUEUE_KINDS.follow;
  /* Sort, hand order and pins are saved on the person's account (store
     setMyPrefs), so they follow them across devices and survive the app
     closing. An earlier build kept them in this browser only; that copy is
     read once and moved onto the account. */
  const LS_QUEUE_ITEMS = "therachart-queue-items";
  function queuePrefs(user) {
    const saved = S.myPrefs(user).queue;
    if (saved) return saved;
    let legacy = null;
    try { legacy = (JSON.parse(localStorage.getItem(LS_QUEUE_ITEMS) || "{}") || {})[user.id] || null; } catch { /* unreadable */ }
    if (legacy) {
      S.setMyPrefs(user, "queue", legacy);
      try { localStorage.removeItem(LS_QUEUE_ITEMS); } catch { /* fine */ }
    }
    return legacy || {};
  }
  function setQueuePrefs(user, patch) {
    const next = { ...queuePrefs(user), ...patch };
    Object.keys(next).forEach((k) => { if (next[k] == null) delete next[k]; });
    S.setMyPrefs(user, "queue", next);
  }
  /* A long list is grouped (by age, time of day or kind) rather than paged:
     paging would split a drag across pages. Past QUEUE_GROUP_AT items the
     list is shown as collapsible groups, the most urgent open first. */
  const QUEUE_GROUP_AT = 12;
  // per-section kind/patient filters, which list is expanded, which panel is
  // open, and which groups are open (`${section}|${group}` → true/false)
  const queueFilter = { by: {}, expanded: new Set(), open: null, groups: new Map(), openAll: null };
  // per-section sorts; an older build saved one sort for the whole queue
  const sortMap = (prefs) => (prefs.sort && typeof prefs.sort === "object" ? prefs.sort : {});
  let queuePopCleanup = null; // removes the open panel's document listeners
  const secFilter = (id) => queueFilter.by[id] || (queueFilter.by[id] = { kind: "all", patient: "all" });
  const followKind = (text) => (/Progress report/.test(text) ? "progress" : /uthoris|authorised/.test(text) ? "auth"
    : /order/.test(text) ? "order" : /goal/.test(text) ? "goal" : /visit time/.test(text) ? "time" : "other");

  /** Which group an item falls in for a long list: by name range or kind when
      sorted that way, otherwise each list's natural chunks — notes by age,
      visits by time of day, follow-ups by kind. Groups keep the order in which
      they first appear in the sorted list, so the most urgent leads. */
  const NAME_RANGES = [["a", "A–F", /^[a-f]/i], ["g", "G–L", /^[g-l]/i], ["m", "M–R", /^[m-r]/i], ["s", "S–Z", /^[s-z]/i]];
  function queueGroupOf(secId, sort, it, kinds) {
    const kindLabel = () => [it.kind, (kinds.find(([k]) => k === it.kind) || [, "Other"])[1]];
    if (sort === "name") { const r = NAME_RANGES.find(([, , re]) => re.test(it.name)); return r ? [r[0], r[1]] : ["#", "Other"]; }
    if (sort === "type" || secId === "follow" || secId === "house") return kindLabel();
    if (secId === "drafts") return it.age > 30 ? ["old", "Over 30 days old"] : it.age > 7 ? ["mid", "8–30 days old"] : ["new", "Last 7 days"];
    if (secId === "today") return it.hour < 12 ? ["am", "Morning"] : it.hour < 17 ? ["pm", "Afternoon"] : ["eve", "Evening"];
    return ["all", "All"];
  }

  /** Apply the person's sort to one section's items. Default order is the
      order the section was built in (most overdue / earliest first). */
  function sortQueueItems(items, sort, saved, kinds) {
    const base = items.map((it, i) => ({ it, i }));
    const by = (f) => base.sort((a, b) => f(a, b) || a.i - b.i).map((x) => x.it);
    const rank = (k) => { const i = (kinds || []).findIndex(([x]) => x === k); return i < 0 ? 99 : i; };
    if (sort === "name") return by((a, b) => a.it.name.localeCompare(b.it.name));
    if (sort === "type") return by((a, b) => rank(a.it.kind) - rank(b.it.kind));
    if (sort === "mine" && saved && saved.length) {
      const pos = new Map(saved.map((k, i) => [k, i]));
      // anything new since they arranged it goes after, in default order
      return by((a, b) => (pos.has(a.it.key) ? pos.get(a.it.key) : 1e6) - (pos.has(b.it.key) ? pos.get(b.it.key) : 1e6));
    }
    return items.slice();
  }

  /* ================= TODAY (the phone's Home) =================
     Between patients there is time for one question: who is next, and what do I
     need to know. So on a phone Home opens on that, then the rest of the day,
     and the work queue comes after. The desktop dashboard has room for all of
     it at once and is unchanged.

     Who leads: the first visit that isn't finished with and hasn't run out its
     time, so a patient in the room stays until the slot ends or the note is
     signed. "Finished with" is a signed note for a clinician; for the front
     desk, who write no notes, it is the patient having arrived. */
  const TODAY_ROWS = 6; // a longer day starts at the next visit, with "Show all"
  const todayState = { all: false, checkedInAt: 0, html: "" };

  function todayHtml(user, scope) {
    const now = Date.now(), desk = !S.canDocument(user);
    const visits = visitsToday(scope);
    const startOf = (a) => new Date(a.start).getTime();
    const endOf = (a) => startOf(a) + (a.minutes || S.settings().slotMinutes) * 60000;
    const signed = (v) => !!v.note && v.note.status === "signed";
    const owesNote = (v) => !desk && v.appt.status !== "no-show" && !signed(v);
    const waiting = (v) => (desk ? v.appt.status === "booked" : owesNote(v) && v.appt.status !== "completed");
    const nameOf = (pid) => esc(S.patientName(S.getPatient(pid)) || "");
    const therapist = (a) => (scope === user.id ? "" : ` · ${esc((S.getUser(a.therapistId) || {}).name || "—")}`);
    const lead = visits.find((v) => waiting(v) && endOf(v.appt) > now);
    // with nobody left to see, what is left is the writing
    const unwritten = lead ? null : visits.find(owesNote);

    const inTime = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`);
    const card = (when, title, sub, rest = "") => `<div class="card nx${lead ? " nx-lead" : ""}">
      <div class="nx-when">${when}</div><h2 class="nx-name">${title}</h2><div class="nx-sub">${sub}</div>${rest}</div>`;

    /* Before the door opens: what can hurt them, what is waiting on this
       patient, and what was planned last time. */
    const know = (v) => {
      const p = S.getPatient(v.appt.patientId), rows = [];
      const precautions = S.patientPrecautions(p);
      // said either way: nothing on file is not the same as nothing to worry about
      rows.push(precautions ? `<li class="nx-care"><b>Precautions</b> ${esc(precautions)}</li>` : `<li>No precautions recorded</li>`);
      // the front desk can act on an authorisation, not on a goal
      const due = needsAttention(p).filter((it) => it.level === "warn" && it.status !== "draft" && (!desk || followKind(it.text) === "auth"));
      const unsigned = desk ? null : S.docsFor(p.id).find((d) => d.status === "draft" && dayOf(d.createdAt) !== todayIso());
      if (unsigned) rows.push(`<li class="nx-due">${esc(unsigned.title)} from ${fmtShortDate(unsigned.createdAt)} not signed yet</li>`);
      due.slice(0, 2).forEach((it) => rows.push(`<li class="nx-due">${esc(it.text)}</li>`));
      const last = desk ? null : S.lastVisitSource(p.id, v.note ? v.note.id : null);
      const plan = last ? (last.data.plan || "").trim() : "", did = last ? (last.data.summary || "").trim() : "";
      if (plan || did) rows.push(`<li><b>${plan ? "Plan" : "Last visit"}, ${fmtShortDate(last.createdAt)}</b> ${esc(plan || did)}</li>`);
      return `<ul class="nx-know">${rows.join("")}</ul>`;
    };
    const actions = (v) => {
      const pid = v.appt.patientId;
      const chart = `<a class="btn" href="#/patient/${pid}">Chart</a>`;
      if (desk) return `<div class="nx-acts"><button class="btn primary" type="button" data-tcheckin="${esc(v.appt.id)}">Check in</button><button class="btn" type="button" data-tappt="${esc(v.appt.id)}">Details</button></div>`;
      if (v.note) return `<div class="nx-acts"><a class="btn primary" href="#/doc/${v.note.id}">${endOf(v.appt) > now ? "Continue note" : "Finish &amp; sign"}</a>${chart}</div>`;
      // a colleague's visit is looked up from here, not written up by one tap
      if (v.appt.therapistId !== user.id) return `<div class="nx-acts"><a class="btn primary" href="#/patient/${pid}">Open chart</a></div>`;
      const type = S.docsFor(pid).some((d) => d.type === "eval" || d.type === "daily") ? "daily" : "eval";
      return `<div class="nx-acts"><button class="btn primary" type="button" data-tstart="${type}" data-pid="${pid}">Start ${type === "eval" ? "evaluation" : "daily note"}</button>${chart}</div>`;
    };
    const subOf = ({ appt }) => {
      const p = S.getPatient(appt.patientId) || {};
      return [fmtTime(appt.start), `${Math.round((endOf(appt) - startOf(appt)) / 60000)} min`, p.dob ? `${age(p.dob)} y` : "", esc(appt.note || "")].filter(Boolean).join(" · ") + therapist(appt);
    };

    let top;
    if (lead) {
      const a = lead.appt, min = Math.ceil((startOf(a) - now) / 60000);
      const when = min > 0 ? `<b>Next patient</b> in ${inTime(min)}`
        : desk ? `<b>Expected</b> at ${fmtTime(a.start)}, not here yet` : `<b>Now</b> until ${fmtTime(new Date(endOf(a)).toISOString())}`;
      top = card(`${when}${a.status === "arrived" ? ` <span class="chip info">Checked in</span>` : ""}`,
        nameOf(a.patientId), subOf(lead), know(lead) + actions(lead));
    } else {
      const after = S.appointments().filter((a) => (scope === "clinic" || a.therapistId === scope) && a.status !== "cancelled" && startOf(a) > now && dayOf(a.start) !== todayIso())
        .sort((a, b) => (a.start < b.start ? -1 : 1))[0];
      const tomorrow = localIso(new Date(now + 86400000));
      const upNext = after ? `Next visit: ${dayOf(after.start) === tomorrow ? "tomorrow" : fmtShortDate(after.start)} at ${fmtTime(after.start)}, ${nameOf(after.patientId)}${therapist(after)}` : "Nothing booked after today.";
      top = unwritten
        ? card("<b>No more visits today.</b> Still to write up:", nameOf(unwritten.appt.patientId), subOf(unwritten), actions(unwritten))
        : card(`<b>Today</b>`, visits.length ? "Done for today" : "No visits today", upNext, `<div class="nx-acts"><a class="btn" href="#/calendar">Open calendar</a></div>`);
    }

    const row = (v) => {
      const a = v.appt, over = endOf(a) <= now;
      const [tone, text] = a.status === "no-show" ? ["bad", "No-show"]
        : !desk && signed(v) ? ["good", "Signed"]
        : !desk && v.note ? ["info", "Draft"]
        : !desk && (over || a.status === "completed") ? ["warn", "No note yet"]
        : a.status !== "booked" ? [APPT_STATUS_META[a.status].chip, APPT_STATUS_META[a.status].label]
        : desk && startOf(a) < now ? ["warn", "Not here yet"] : ["", ""];
      const inner = `<span class="td-time num">${fmtTime(a.start)}</span>
        <span class="td-main"><b>${nameOf(a.patientId)}</b>${a.note || therapist(a) ? `<small>${esc(a.note || "Visit")}${therapist(a)}</small>` : ""}</span>
        ${text ? `<span class="chip ${tone}">${text}</span>` : v === lead ? `<span class="chip muted">Next</span>` : ""}<span class="step-chev" aria-hidden="true">›</span>`;
      const cls = `td-row${v === lead ? " here" : ""}${over || (!desk && signed(v)) ? " past" : ""}`;
      return `<li>${desk ? `<button class="${cls}" type="button" data-tappt="${esc(a.id)}">${inner}</button>`
        : v.note ? `<a class="${cls}" href="#/doc/${v.note.id}">${inner}</a>`
        : `<a class="${cls}" href="#/patient/${a.patientId}" data-tdocs="${a.patientId}">${inner}</a>`}</li>`;
    };
    const from = Math.max(0, Math.min(lead ? visits.indexOf(lead) : visits.length, visits.length - TODAY_ROWS));
    const shown = todayState.all ? visits : visits.slice(from, from + TODAY_ROWS);
    // one visit that the card already shows is not a list
    const day = visits.length > 1 || (visits.length && !lead && !unwritten) ? `<div class="card td">
      <div class="td-head"><h2>${lead || unwritten ? "Today's visits" : "Today"}</h2><span class="q-count">${visits.length}</span></div>
      <ol class="td-rows">${shown.map(row).join("")}</ol>
      ${visits.length > TODAY_ROWS ? `<button class="q-more" type="button" data-tall>${todayState.all ? "Show fewer" : `Show all ${visits.length}`}</button>` : ""}</div>` : "";
    return top + day;
  }

  /* "in 25 min" has to stay true while the phone lies on the desk. Only this
     part is redrawn, and only when it reads differently, so nothing else on
     the page moves: not the search box, not an open filter. */
  function refreshToday() {
    const el = document.getElementById("today"), user = S.currentUser();
    if (!el || !user || document.hidden) return;
    const html = todayHtml(user, dashState.scope);
    if (html === todayState.html) return;
    const at = [...el.querySelectorAll("a, button")].indexOf(document.activeElement);
    el.innerHTML = todayState.html = html;
    if (at >= 0) (el.querySelectorAll("a, button")[at] || el).focus();
  }
  setInterval(refreshToday, 20000);
  document.addEventListener("visibilitychange", refreshToday);

  function bindToday(user, rerender) {
    const el = document.getElementById("today");
    if (el) el.addEventListener("click", (e) => {
      const t = e.target.closest("[data-tstart], [data-tcheckin], [data-tappt], [data-tdocs], [data-tall]");
      if (!t) return;
      const { tstart, tcheckin, tappt, tdocs, pid } = t.dataset;
      if (tstart) { t.disabled = true; startNote(pid, tstart, user); } // a second tap must not start a second note
      else if (tdocs) { patientTab = "documents"; patientTabFor = tdocs; }
      else if (tappt) apptModal(user, tappt);
      else if (tcheckin) {
        // the next patient is now under the thumb: a double tap must not check them in too
        if (Date.now() - todayState.checkedInAt < 700) return;
        const res = S.setAppointmentStatus(tcheckin, "arrived", user);
        if (res.error) return alertBanner(res.error);
        todayState.checkedInAt = Date.now();
        showToast(`${S.patientName(S.getPatient(res.appt.patientId))} checked in.`, {
          tone: "good", actionLabel: "Undo",
          onAction: () => { S.setAppointmentStatus(tcheckin, "booked", user); render(); },
        });
        rerender();
      } else { todayState.all = !todayState.all; rerender(); }
    });
  }

  function dashboardView(user) {
    const phone = phoneWidth.matches;
    if (dashState.forUser !== user.id) {
      dashState.forUser = user.id;
      dashState.scope = user.role !== "frontdesk" ? user.id : "clinic";
      queueFilter.by = {}; queueFilter.expanded.clear(); queueFilter.open = null; queueFilter.groups.clear();
      todayState.all = false;
    }
    // a staff member removed since the scope was picked falls back to the clinic
    if (dashState.scope !== "clinic" && !S.getUser(dashState.scope)) dashState.scope = "clinic";
    const scope = dashState.scope;
    const w = workload(user, scope);
    const who = scope === "clinic" ? null : S.getUser(scope);
    const isMe = scope === user.id;
    const firstName = (u) => esc(u.name.split(",")[0].split(" ")[0]);
    const nameOf = (id) => esc((S.getUser(id) || {}).name || "—");

    // the unbilled visits are one queue item (billing is one batch), so they count once
    const total = w.drafts.length + w.visitsNoNote.length + w.followUps.length + w.licences.length + w.requests.length + (w.unbilled.length ? 1 : 0);
    const summary = total
      ? `${total} thing${total === 1 ? "" : "s"} outstanding${w.overdueDrafts.length ? ` · <b>${w.overdueDrafts.length} overdue</b>` : ""}`
      : "Nothing outstanding";

    /* Each tile carries an icon in its category's colour — the same colour as
       the queue section it jumps to — so the four read apart before the label
       is read. The tiles themselves stay plain white: the count is the signal,
       and urgency is shown once, on the items in the queue below. */
    const TILE_ICONS = {
      notes: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>',
      visits: '<rect x="3" y="4.5" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/><path d="M12 13v3l2 1.2"/>',
      progress: '<path d="M4 19h16"/><path d="m5 15 4.5-4.5 3.5 3.5L19 8"/><path d="M15 8h4v4"/>',
      follow: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
    };
    const tile = (num, label, target, icon, kind) => `
      <a class="stat-tile" href="#q-${target}" data-qjump="${target}"${kind ? ` data-qkindjump="${kind}"` : ""}>
        <span class="stat-ico ico-${icon}" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${TILE_ICONS[icon]}</svg></span>
        <div class="stat-num">${num}</div><div class="stat-label">${label}</div></a>`;

    // one row of the work queue: a grip to move it, and the link itself
    const qrow = ({ key, tag, title, sub, chips, href, ptab, pid, action, level }) => `
      <div class="q-item" data-qkey="${esc(key)}">
        <button class="q-grip" type="button" data-qgrip="${esc(key)}" aria-label="Move ${title} — drag, or use the arrow keys" title="Drag to reorder">⠿</button>
        <a class="q-row ${level || ""}" href="${href}"${ptab ? ` data-ptab-goto="${ptab}" data-pid="${pid}"` : ""}>
          <span class="q-tag">${tag}</span>
          <span class="q-main"><b>${title}</b><small>${sub}</small></span>
          <span class="q-chips">${chips || ""}</span>
          <span class="q-go">${esc(action)} →</span>
        </a>
        <button class="q-menu-btn" type="button" data-qmenu="${esc(key)}" aria-label="More for ${title}: move or pin" aria-haspopup="menu" title="Move or pin">⋯</button>
      </div>`;
    const pName = (pid) => S.patientName(S.getPatient(pid)) || "";

    const draftItems = w.drafts.map((d) => {
      const overdue = daysSince(d.createdAt) >= DRAFT_OVERDUE_DAYS;
      return {
        key: d.id, kind: d.type, pid: d.patientId, name: pName(d.patientId), age: daysSince(d.createdAt),
        html: qrow({
          key: d.id,
          tag: `<span class="doc-tag ${docMeta(d.type).cls}">${docMeta(d.type).short}</span>`,
          title: esc(pName(d.patientId)),
          sub: `${esc(d.title)}${scope === "clinic" || !isMe ? ` · ${nameOf(d.createdBy)}` : ""}`,
          chips: `<span class="chip ${overdue ? "bad" : "warn"}">${overdue ? "overdue · " : ""}${ageLabel(d.createdAt)}</span>`,
          href: `#/doc/${d.id}`, action: "Finish & sign", level: overdue ? "bad" : "warn",
        }),
      };
    });

    const visitItems = w.visits.map(({ appt, note }) => {
      const missed = !note && appt.status === "no-show";
      const state = missed ? "" : !note ? `<span class="chip warn">no note yet</span>`
        : note.status === "signed" ? `<span class="chip good">signed</span>` : `<span class="chip info">draft started</span>`;
      const apSt = appt.status === "arrived" ? `<span class="chip info">checked in</span>`
        : appt.status === "completed" ? `<span class="chip good">completed</span>`
        : appt.status === "no-show" ? `<span class="chip bad">no-show</span>` : "";
      return {
        key: appt.id, kind: missed ? "noshow" : !note ? "nonote" : note.status === "signed" ? "signed" : "draft", pid: appt.patientId, name: pName(appt.patientId), hour: new Date(appt.start).getHours(),
        html: qrow({
          key: appt.id,
          tag: `<span class="q-time num">${fmtTime(appt.start)}</span>`,
          title: esc(pName(appt.patientId)),
          sub: `${esc(appt.note || "Visit")}${scope === "clinic" || !isMe ? ` · ${nameOf(appt.therapistId)}` : ""}`,
          chips: `${apSt}${state}`,
          href: note ? `#/doc/${note.id}` : `#/patient/${appt.patientId}`,
          ptab: note ? null : "documents", pid: appt.patientId,
          action: missed ? "Open chart" : !note ? "Start note" : note.status === "signed" ? "Open" : "Continue",
          level: note || missed ? "" : "warn",
        }),
      };
    });

    const followItem = (r) => {
      const key = `${r.patient.id}|${r.tab || ""}|${r.text.split(/[—(]/)[0].trim()}`;
      return {
        key, kind: followKind(r.text), pid: r.patient.id, name: S.patientName(r.patient),
        html: qrow({
          key,
          tag: `<span class="q-ico">${/Progress report/.test(r.text) ? "📈" : /uthoris|authorised/.test(r.text) ? "🪪" : /order/.test(r.text) ? "🩺" : /goal/.test(r.text) ? "🎯" : /visit time/.test(r.text) ? "⏱" : "•"}</span>`,
          title: esc(S.patientName(r.patient)),
          sub: `${esc(r.text)}${(scope === "clinic" || !isMe) && r.owner ? ` · ${nameOf(r.owner)}` : ""}`,
          href: `#/patient/${r.patient.id}`, ptab: r.tab, pid: r.patient.id, action: r.action, level: r.level,
        }),
      };
    };
    const licenceItems = w.licences.map((u) => ({
      key: `lic-${u.id}`, kind: "licence", pid: null, name: u.name,
      html: qrow({
        key: `lic-${u.id}`, tag: `<span class="q-ico">🪪</span>`, title: esc(u.name),
        sub: `Licence ${esc(u.license.number)} expires ${fmtDate(u.license.expires)}`,
        href: "#/facility", action: "Staff", level: "warn",
      }),
    }));
    const billingItems = w.unbilled.length ? (() => {
      const n = w.unbilled.length;
      const oldest = w.unbilled[0];
      const days = daysSince(oldest.date || oldest.createdAt);
      return [{
        key: "billing-unbilled", kind: "billing", pid: null, name: "Billing",
        html: qrow({
          key: "billing-unbilled", tag: `<span class="q-ico">₱</span>`,
          title: `${n} visit${n > 1 ? "s" : ""} not billed yet`,
          sub: `Signed notes with no service codes${n > 1 ? ` · oldest ${days === 0 ? "from today" : days === 1 ? "1 day old" : `${days} days old`}` : ""}`,
          href: "#/visit-time?show=unbilled", action: "Bill", level: "warn",
        }),
      }];
    })() : [];
    const requestItems = w.requests.map((r) => {
      const appt = r.apptId ? S.appointments().find((a) => a.id === r.apptId) : null;
      const pid = r.patientId || (appt && appt.patientId) || null;
      const requester = (S.getUser(r.requestedBy) || {}).name || "Someone";
      return {
        key: r.id, kind: "request", pid, name: pid ? pName(pid) : requester,
        html: qrow({
          key: r.id, tag: `<span class="q-ico">🗓️</span>`, title: esc(requester),
          sub: `Asks to ${esc(requestSummary(r, true))}`,
          href: "#/calendar", action: "Review", level: "info",
        }),
      };
    });

    const SECTIONS = [
      { id: "drafts", n: 1, title: "Finish and sign", hint: `Drafts older than ${DRAFT_OVERDUE_DAYS} days are overdue.`, items: draftItems, empty: "Every note is signed." },
      { id: "today", n: 2, title: "Today's visits", hint: "Each visit and whether its note exists.", items: visitItems, empty: `No visits booked today. <a href="#/calendar">Open the calendar</a>` },
      { id: "follow", n: 3, title: "Follow up", hint: `${w.requests.length ? "Schedule requests, p" : "P"}rogress reports, authorisations, doctor's orders, goals${w.unbilled.length ? ", visit time and billing" : " and visit time"}.`, items: [...requestItems, ...billingItems, ...w.followUps.map(followItem), ...licenceItems], empty: "No follow-ups waiting." },
      { id: "house", n: null, title: "Housekeeping", hint: "Smaller gaps — files, future bookings, goals not set", items: w.housekeeping.map(followItem), empty: "" },
    ].filter((s) => !(phone && s.id === "today")); // it leads the page there
    if (phone) SECTIONS.forEach((s, i) => { if (s.n) s.n = i + 1; });

    // ---- per-section filters
    const prefs = queuePrefs(user);
    const sortOf = (id) => {
      const v = sortMap(prefs)[id];
      if (v === "mine") return (prefs.order || {})[id] ? "mine" : "overdue";
      return QUEUE_SORTS.some(([k]) => k === v) ? v : "overdue";
    };
    const label = (pairs, k) => (pairs.find(([x]) => x === k) || [, k])[1];

    // each section is its own card with a coloured header and a count, with
    // page background between them, so the lists never run into one another
    const count = (k, of) => `<span class="q-count ${k ? "" : "zero"}">${of != null && of !== k ? `${k} of ${of}` : k}</span>`;
    const renderSection = (sec) => {
      const f = secFilter(sec.id);
      const kinds = QUEUE_KINDS[sec.id];
      // forget a patient or kind that has left this list since it was picked
      if (f.patient !== "all" && !sec.items.some((it) => it.pid === f.patient)) f.patient = "all";
      if (f.kind !== "all" && !sec.items.some((it) => it.kind === f.kind)) f.kind = "all";
      const sort = sortOf(sec.id);
      const sorted = sortQueueItems(sec.items, sort, (prefs.order || {})[sec.id], kinds);
      const matches = (it) => (f.kind === "all" || it.kind === f.kind) && (f.patient === "all" || it.pid === f.patient);
      const filtering = f.kind !== "all" || f.patient !== "all";
      const shown = sorted.filter(matches);
      if (sec.id === "house" && !sec.items.length) return "";
      // pinned items sit above everything, in the order they were pinned
      const pinnedKeys = (prefs.pinned || {})[sec.id] || [];
      const pinned = pinnedKeys.map((k) => shown.find((it) => it.key === k)).filter(Boolean);
      const rest = shown.filter((it) => !pinnedKeys.includes(it.key));
      const listOf = (items, extra) => `<div class="q-list" data-qlist="${sec.id}"${extra || ""}>${items.map((it) => it.html).join("")}</div>`;
      const pinnedHtml = pinned.length ? `<div class="q-group q-pinned">
          <div class="q-ghead static"><span class="q-gico" aria-hidden="true">📌</span>Pinned<span class="q-gcount">${pinned.length}</span></div>
          ${listOf(pinned, ' data-qpinned="1"')}</div>` : "";
      let restHtml = "";
      if (rest.length > QUEUE_GROUP_AT && sort !== "mine") {
        const groups = [];
        for (const it of rest) {
          const [gk, gl] = queueGroupOf(sec.id, sort, it, kinds);
          let g = groups.find((x) => x.key === gk);
          if (!g) groups.push((g = { key: gk, label: gl, items: [] }));
          g.items.push(it);
        }
        if (queueFilter.openAll === sec.id) groups.forEach((g) => queueFilter.groups.set(`${sec.id}|${g.key}`, true));
        restHtml = groups.map((g, i) => {
          const id = `${sec.id}|${g.key}`;
          const isOpen = queueFilter.groups.has(id) ? queueFilter.groups.get(id) : i === 0;
          return `<div class="q-group">
            <button class="q-ghead" type="button" data-qgroup="${esc(id)}" aria-expanded="${isOpen}">
              <span class="q-gchev" aria-hidden="true">${isOpen ? "▾" : "▸"}</span>${esc(g.label)}<span class="q-gcount">${g.items.length}</span></button>
            ${isOpen ? listOf(g.items) : ""}</div>`;
        }).join("");
      } else if (rest.length) {
        const open = queueFilter.expanded.has(sec.id) || queueFilter.openAll === sec.id;
        const visible = open ? rest : rest.slice(0, QUEUE_PAGE);
        const more = rest.length - visible.length;
        restHtml = `${pinned.length ? `<div class="q-ghead static q-rest">Everything else<span class="q-gcount">${rest.length}</span></div>` : ""}${listOf(visible)}
          ${rest.length > QUEUE_PAGE ? `<button class="q-more" type="button" data-qmore="${sec.id}">${open ? "Show fewer" : `Show all ${rest.length} <span class="q-more-n">+${more} more</span>`}</button>` : ""}`;
      }
      /* Every section folds, the way Housekeeping always did. Housekeeping
         starts folded (it is a summary of small gaps); the other three start
         open. A fold is remembered per user with the rest of the queue prefs,
         and a tile that jumps to a section always unfolds it. */
      const folded = queueFilter.openAll === sec.id ? false
        : Object.prototype.hasOwnProperty.call(prefs.collapsed || {}, sec.id) ? !!prefs.collapsed[sec.id]
        : sec.id === "house";
      if (queueFilter.openAll === sec.id) queueFilter.openAll = null;
      const list = shown.length ? `<div class="q-body">${pinnedHtml}${restHtml}</div>`
        : filtering ? `<div class="q-empty">Nothing here matches this filter. <button class="btn-link" type="button" data-qclear="${sec.id}">Clear filter</button></div>`
        : `<div class="q-empty">✓ ${sec.empty}</div>`;
      // the section's whole current order, for saving a move (bindQueueReorder)
      const full = `data-qfull="${esc(sorted.map((it) => it.key).join("\n"))}"`;

      // what is narrowing this list, said in the header so it's never a surprise
      const active = [
        sort !== "overdue" ? sortLabel(sort) : "",
        f.kind !== "all" ? label(kinds, f.kind) : "",
        f.patient !== "all" ? pName(f.patient) : "",
      ].filter(Boolean);
      const nOn = (sort !== "overdue") + (f.kind !== "all") + (f.patient !== "all");
      const present = kinds.filter(([k]) => sec.items.some((it) => it.kind === k));
      const pts = [...new Map(sec.items.filter((it) => it.pid).map((it) => [it.pid, it.name])).entries()].sort((x, y) => x[1].localeCompare(y[1]));
      const opt = (attr, val, text, on, n) => `<button class="fchip ${on ? "on" : ""}" type="button" ${attr}="${esc(val)}" data-qsec-of="${sec.id}">${text}${n != null ? ` <span class="fchip-n">${n}</span>` : ""}</button>`;
      const panel = queueFilter.open === sec.id ? `
        <div class="q-pop" role="dialog" aria-label="Filter ${esc(sec.title)}" data-qpop="${sec.id}">
          <div class="q-pop-head"><b>Filter ${esc(sec.title)}</b><button class="q-pop-x" type="button" data-qclose aria-label="Close">✕</button></div>
          <div class="q-pop-group"><span class="fglabel">Sort by</span><div class="fchips">${QUEUE_SORTS.map(([k, l]) => opt("data-qsort", k, l, sort === k)).join("")}</div>
            ${sort === "mine"
              ? `<p class="q-pop-tip q-custom"><b>Custom order</b> — you've arranged this list by hand. <button class="btn small" type="button" data-qreset="${sec.id}">Reset to default order</button></p>`
              : `<p class="q-pop-tip">Drag ⠿ on any item to arrange the list yourself.</p>`}</div>
          ${present.length > 1 || f.kind !== "all" ? `<div class="q-pop-group"><span class="fglabel">Show</span><div class="fchips">
            ${opt("data-qkind", "all", "All", f.kind === "all", sec.items.filter((it) => f.patient === "all" || it.pid === f.patient).length)}
            ${present.map(([k, l]) => opt("data-qkind", k, l, f.kind === k, sec.items.filter((it) => it.kind === k && (f.patient === "all" || it.pid === f.patient)).length)).join("")}</div></div>` : ""}
          ${pts.length > 1 || f.patient !== "all" ? `<div class="q-pop-group"><span class="fglabel">Patient</span>
            <select data-qpatient="${sec.id}" aria-label="Show one patient"><option value="all">All patients</option>
              ${pts.map(([id, n]) => `<option value="${esc(id)}" ${f.patient === id ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></div>` : ""}
          <div class="q-pop-foot">${nOn ? `<button class="btn small" type="button" data-qclear="${sec.id}">Clear all</button>` : ""}<button class="btn small primary" type="button" data-qclose>Done</button></div>
        </div>` : "";
      const filterBtn = sec.items.length && sec.id !== "house" && !folded ? `<span class="q-filter-wrap">
        <button class="q-filter ${nOn ? "on" : ""}" type="button" data-qfilter="${sec.id}" aria-expanded="${queueFilter.open === sec.id}" aria-haspopup="dialog">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>
          Filter${nOn ? ` <span class="q-filter-n">${nOn}</span>` : ""}</button>${panel}</span>` : "";
      const chips = active.length ? `<span class="q-active">${active.map(esc).join(" · ")}<button class="q-active-x" type="button" data-qclear="${sec.id}" aria-label="Clear the filter on ${esc(sec.title)}">✕</button></span>` : "";
      // h2: these sit directly under the page's h1 (WCAG 1.3.1 — no skipped level).
      // The disclosure button lives INSIDE the heading, so a screen reader's
      // heading list still finds every section and announces whether it's open.
      const head = `<h2><button class="q-fold" type="button" data-qfold="${sec.id}" aria-expanded="${!folded}" aria-controls="qb-${sec.id}">
          <span class="q-chev" aria-hidden="true"></span>${sec.n ? `${sec.n} · ` : ""}${sec.title}</button></h2>${count(shown.length, filtering ? sec.items.length : null)}${chips}${folded ? "" : `<span class="q-hint">${sec.hint}</span>`}${filterBtn}`;
      return `<section class="q-section${folded ? " folded" : ""}" id="q-${sec.id}" data-qsec="${sec.id}" ${full}><div class="q-head" data-qfold-head="${sec.id}">${head}</div><div class="q-fold-body" id="qb-${sec.id}"${folded ? " hidden" : ""}>${list}</div></section>`;
    };
    const queueHtml = SECTIONS.map(renderSection).join("");

    // team view: only meaningful clinic-wide with more than one clinician
    const clinicians = S.staff().filter((u) => u.active && u.role !== "frontdesk");
    const team = scope === "clinic" && clinicians.length > 1 ? (() => {
      const rows = clinicians.map((u) => {
        const t = workload(user, u.id);
        const oldest = t.drafts[0];
        return `<tr class="team-row" data-scope="${esc(u.id)}" tabindex="0">
          <td><b>${esc(u.name)}</b><small class="team-role">${esc(roleLabel(u))}</small></td>
          <td class="num">${t.visits.length}${t.visitsNoNote.length ? ` <span class="chip warn">${t.visitsNoNote.length} no note</span>` : ""}</td>
          <td class="num">${t.drafts.length}${t.overdueDrafts.length ? ` <span class="chip bad">${t.overdueDrafts.length} overdue</span>` : ""}</td>
          <td class="num">${t.followUps.length}</td>
          <td class="num">${oldest ? ageLabel(oldest.createdAt) : "—"}</td>
          <td><span class="q-go">View →</span></td></tr>`;
      }).join("");
      return `<div class="card">
        <h2>Team workload</h2>
        <div class="table-scroll"><table class="list team-table">
          <thead><tr><th>Clinician</th><th>Visits today</th><th>Unsigned notes</th><th>Follow-ups</th><th>Oldest draft</th><th></th></tr></thead>
          <tbody>${rows}</tbody></table></div></div>`;
    })() : "";

    const scopeBtn = (val, label) => `<button class="fchip ${scope === val ? "on" : ""}" data-scope="${esc(val)}" type="button">${label}</button>`;

    // ---- New-clinic onboarding checklist (dismissible; shown for brand-new clinics) ----
    const LS_ONBOARD_HIDE = "therachart.onboardDismissed";
    const onboardDismissed = (() => { try { return localStorage.getItem(LS_ONBOARD_HIDE) === S.currentClinicId(); } catch (_) { return false; } })();
    const pricesSet = Object.keys(S.settings().servicePrices || {}).some((k) => Number(S.settings().servicePrices[k]) > 0);
    const hasStaff = S.staff().filter((u) => u.active).length > 1;
    const hasPatients = S.patients().length > 0;
    const showOnboard = user.role === "admin" && !onboardDismissed && (!hasPatients || (S.patients().length <= 1 && !pricesSet));
    const onboardHtml = showOnboard ? `
<div class="card onboard-card" id="onboardCard">
  <div class="onboard-head">
    <div><h2>Getting started with ${esc(S.currentClinicName())}</h2><div class="sub">Four quick steps to get your clinic ready</div></div>
    <button class="btn small" type="button" id="onboardDismiss">Dismiss</button>
  </div>
  <ul class="onboard-list">
    <li class="onboard-item done"><span class="onboard-chk">✓</span><div><b>Confirm clinic hours &amp; slot length</b><small>Defaults to ${S.settings().dayStartHour}:00–${S.settings().dayEndHour}:00 (${S.settings().slotMinutes} min slots)</small></div><a class="btn small" href="#/facility">Settings</a></li>
    <li class="onboard-item ${pricesSet ? "done" : ""}"><span class="onboard-chk">${pricesSet ? "✓" : "2"}</span><div><b>Try out visit billing</b><small>Enter hypothetical amounts to see example subtotals in Visit time</small></div><a class="btn small" href="#/facility">Set amounts</a></li>
    <li class="onboard-item ${hasStaff ? "done" : ""}"><span class="onboard-chk">${hasStaff ? "✓" : "3"}</span><div><b>Add your therapists &amp; front desk</b><small>${S.staff().filter((u) => u.active).length} active account${S.staff().filter((u) => u.active).length === 1 ? "" : "s"} so far</small></div><a class="btn small" href="#/facility">Staff</a></li>
    <li class="onboard-item ${hasPatients ? "done" : ""}"><span class="onboard-chk">${hasPatients ? "✓" : "4"}</span><div><b>Create your first patient chart</b><small>Intake a patient or scan an existing paper chart</small></div><a class="btn small primary" href="#/intake">+ New patient</a></li>
  </ul>
</div>` : "";

    // ---- Answered schedule-change requests (for therapists) ----
    const LS_SEEN_SCHED = "therachart.seenSchedReqs";
    const seenSched = new Set((() => { try { return JSON.parse(localStorage.getItem(LS_SEEN_SCHED) || "[]"); } catch (_) { return []; } })());
    const answeredReqs = !S.canEditSchedule(user)
      ? S.scheduleRequests().filter((r) => r.requestedBy === user.id && r.status !== "pending" && !seenSched.has(r.id))
      : [];
    const answeredSchedHtml = answeredReqs.length ? `
<div class="card dash-notice-card">
  <div class="dash-notice-head"><b>Schedule request update${answeredReqs.length === 1 ? "" : "s"}</b><button class="btn small" type="button" id="dismissSchedAnswers">Dismiss</button></div>
  <div class="dash-notice-list">
    ${answeredReqs.map((r) => `<div class="dash-notice-row">
      <span class="chip ${r.status === "approved" ? "good" : "bad"}">${esc(r.status)}</span>
      <span>${esc(requestSummary(r, false))}${r.response ? ` — <i>“${esc(r.response)}”</i>` : ""}</span>
      <a class="btn small" href="#/calendar">Calendar →</a>
    </div>`).join("")}
  </div>
</div>` : "";

    const scopeBar = `<div class="dash-scope">
    <span class="fglabel">Showing</span>
    <div class="fchips">
      ${user.role !== "frontdesk" ? scopeBtn(user.id, "My work") : ""}
      ${scopeBtn("clinic", "Whole clinic")}
      ${who && !isMe ? `<span class="fchip on scope-person">${esc(who.name)}<button class="scope-x" data-scope="${user.role !== "frontdesk" ? esc(user.id) : "clinic"}" type="button" aria-label="Stop showing ${esc(who.name)}'s work">✕</button></span>` : ""}
    </div>
  </div>`;

    return `
<div class="page-head">
  <div><h1>Good day, ${firstName(user)}</h1>
  <div class="sub">${fmtDate(new Date().toISOString())} · ${esc(S.currentClinicName())}</div></div>
</div>
${phone ? `${user.role !== "frontdesk" ? scopeBar : ""}${onboardHtml}
<section class="today" id="today" aria-label="Today" tabindex="-1">${todayState.html = todayHtml(user, scope)}</section>
${answeredSchedHtml}` : `${onboardHtml}${answeredSchedHtml}`}

<div class="card dash-bar">
  <div class="dash-search">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <input id="dashSearch" type="search" autocomplete="off" placeholder="Search patients and therapists${phone ? "" : " — name, phone, physician, email…"}" aria-label="Search patients and therapists" />
    <div class="dash-results" id="dashResults" hidden></div>
  </div>
  ${phone && user.role !== "frontdesk" ? "" : scopeBar}
</div>

<div class="dash-summary">${who && !isMe ? `${esc(who.name)} — ` : ""}${summary}</div>

<div class="stat-tiles${phone ? " three" : ""}">
  ${tile(w.drafts.length, "Unsigned notes", "drafts", "notes")}
  ${phone ? "" : tile(w.visits.length, `Visits today${w.visitsNoNote.length ? ` · ${w.visitsNoNote.length} without a note` : ""}`, "today", "visits")}
  ${tile(w.progressDue.length, "Progress reports due", "follow", "progress", w.progressDue.length ? "progress" : "")}
  ${tile(w.followUps.length - w.progressDue.length + w.licences.length + w.requests.length + (w.unbilled.length ? 1 : 0), "Other follow-ups", "follow", "follow")}
</div>

<div class="work-queue" id="workQueue">
  ${queueHtml}
</div>

${team}`;
  }

  /* The queue's filter bar, "Show all", and moving an item by its ⠿ grip.
     Pointer events rather than HTML drag-and-drop, so it works with a finger
     on a phone; arrow keys move a focused grip one place. An item moves within
     its own section. Moving one makes the list's "Custom order" and saves it. */
  function bindQueueReorder(user, rerender) {
    const on = (sel, ev, fn) => document.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, (e) => fn(el, e)));
    const prefsOf = () => queuePrefs(user);
    // a choice in the panel applies at once and keeps the panel open
    on("[data-qfilter]", "click", (el, e) => {
      e.preventDefault(); e.stopPropagation(); // inside Housekeeping's <summary>: don't toggle it
      queueFilter.open = queueFilter.open === el.dataset.qfilter ? null : el.dataset.qfilter;
      rerender();
      const pop = document.querySelector("[data-qpop] .fchip.on, [data-qpop] button");
      if (pop) pop.focus();
    });
    on("[data-qpop]", "click", (el, e) => e.stopPropagation());
    // fold / unfold a section: its heading button, or a tap anywhere on the
    // header band that isn't another control (a big target for a thumb)
    const fold = (sec) => {
      const prefs = prefsOf();
      const el = document.querySelector(`[data-qsec="${sec}"]`);
      const nowFolded = !(el && el.classList.contains("folded"));
      if (nowFolded && queueFilter.open === sec) queueFilter.open = null;
      setQueuePrefs(user, { collapsed: { ...(prefs.collapsed || {}), [sec]: nowFolded } });
      rerender();
      const b = document.querySelector(`[data-qfold="${sec}"]`); if (b) b.focus();
    };
    on("[data-qfold]", "click", (el, e) => { e.preventDefault(); e.stopPropagation(); fold(el.dataset.qfold); });
    on("[data-qfold-head]", "click", (el, e) => {
      if (e.target.closest("button, a, input, select, [data-qpop]")) return;
      fold(el.dataset.qfoldHead);
    });
    on("[data-qclose]", "click", (el, e) => { e.preventDefault(); queueFilter.open = null; rerender(); });
    // a hand arrangement can't be picked again once left, so leaving it drops it
    const withoutOrder = (sec) => { const order = { ...(prefsOf().order || {}) }; delete order[sec]; return order; };
    on("[data-qsort]", "click", (el) => {
      const sec = el.dataset.qsecOf;
      setQueuePrefs(user, { order: withoutOrder(sec), sort: { ...sortMap(prefsOf()), [sec]: el.dataset.qsort } });
      rerender();
    });
    on("[data-qkind]", "click", (el) => { secFilter(el.dataset.qsecOf).kind = el.dataset.qkind; rerender(); });
    on("[data-qpatient]", "change", (el) => { secFilter(el.dataset.qpatient).patient = el.value; rerender(); });
    on("[data-qclear]", "click", (el, e) => {
      e.preventDefault(); e.stopPropagation();
      const sec = el.dataset.qclear;
      queueFilter.by[sec] = { kind: "all", patient: "all" };
      setQueuePrefs(user, { order: withoutOrder(sec), sort: { ...sortMap(prefsOf()), [sec]: "overdue" } });
      rerender();
    });
    on("[data-qreset]", "click", (el) => {
      const sec = el.dataset.qreset;
      setQueuePrefs(user, { order: withoutOrder(sec), sort: { ...sortMap(prefsOf()), [sec]: "overdue" } });
      rerender();
    });
    on("[data-qmore]", "click", (el) => {
      const id = el.dataset.qmore;
      if (queueFilter.expanded.has(id)) queueFilter.expanded.delete(id); else queueFilter.expanded.add(id);
      rerender();
    });
    // the panel closes on Escape or a click anywhere else
    if (queuePopCleanup) queuePopCleanup();
    if (document.querySelector("[data-qpop]")) {
      const outside = (e) => {
        if (e.target.closest("[data-qpop], [data-qfilter]")) return;
        queuePopCleanup(); queueFilter.open = null;
        if (document.getElementById("workQueue")) rerender();
      };
      const onKey = (e) => {
        if (e.key !== "Escape") return;
        const sec = queueFilter.open;
        queuePopCleanup(); queueFilter.open = null; rerender();
        const b = document.querySelector(`[data-qfilter="${sec}"]`); if (b) b.focus();
      };
      document.addEventListener("click", outside, true);
      document.addEventListener("keydown", onKey);
      queuePopCleanup = () => {
        document.removeEventListener("click", outside, true);
        document.removeEventListener("keydown", onKey);
        queuePopCleanup = null;
      };
    }

    /* Save a section's new order. Only the visible items moved, so they are
       put back into the positions the visible items held in the section's full
       current order — items hidden by a filter, a closed group or past "Show
       all" keep theirs. The pinned group is its own short list: moving within
       it reorders the pins and leaves the rest of the list alone. */
    const focusGrip = (key) => { const g = key && document.querySelector(`[data-qgrip="${CSS.escape(key)}"]`); if (g) g.focus(); };
    const saveOrder = (sec, next, focusKey) => {
      const prefs = queuePrefs(user);
      setQueuePrefs(user, { sort: { ...sortMap(prefs), [sec]: "mine" }, order: { ...(prefs.order || {}), [sec]: next } });
      rerender(); focusGrip(focusKey);
    };
    const savePins = (sec, next, focusKey) => {
      const prefs = queuePrefs(user);
      setQueuePrefs(user, { pinned: { ...(prefs.pinned || {}), [sec]: next } });
      rerender(); focusGrip(focusKey);
    };
    const fullOf = (sec) => document.querySelector(`[data-qsec="${sec}"]`).dataset.qfull.split("\n").filter(Boolean);
    const commit = (list, startKeys, focusKey) => {
      const sec = list.dataset.qlist;
      const now = [...list.querySelectorAll("[data-qkey]")].map((el) => el.dataset.qkey);
      if (list.dataset.qpinned) return savePins(sec, now, focusKey);
      const full = fullOf(sec);
      const slots = full.map((k, i) => (startKeys.includes(k) ? i : -1)).filter((i) => i >= 0);
      const next = full.slice();
      slots.forEach((slot, j) => { next[slot] = now[j]; });
      saveOrder(sec, next, focusKey);
    };

    // Move to top / bottom and pin, from each item's ⋯ menu — for long lists
    // where dragging an item forty rows is the wrong tool
    const act = (sec, key, what, inPinned) => {
      const pins = ((queuePrefs(user).pinned || {})[sec] || []).slice();
      if (what === "pin") return savePins(sec, [key, ...pins.filter((k) => k !== key)]);
      if (what === "unpin") return savePins(sec, pins.filter((k) => k !== key));
      if (inPinned) {
        const rest = pins.filter((k) => k !== key);
        return savePins(sec, what === "top" ? [key, ...rest] : [...rest, key]);
      }
      const rest = fullOf(sec).filter((k) => k !== key);
      saveOrder(sec, what === "top" ? [key, ...rest] : [...rest, key]);
    };
    let closeMenu = null;
    document.querySelectorAll("[data-qmenu]").forEach((btn) => btn.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      const wasOpen = btn.getAttribute("aria-expanded") === "true";
      if (closeMenu) closeMenu();
      if (wasOpen) return;
      const key = btn.dataset.qmenu;
      const sec = btn.closest("[data-qsec]").dataset.qsec;
      const inPinned = !!btn.closest("[data-qpinned]");
      const menu = document.createElement("div");
      menu.className = "q-menu";
      menu.setAttribute("role", "menu");
      menu.innerHTML = `
        <button type="button" role="menuitem" data-qact="top">⤒ Move to top</button>
        <button type="button" role="menuitem" data-qact="bottom">⤓ Move to bottom</button>
        <button type="button" role="menuitem" data-qact="${inPinned ? "unpin" : "pin"}">📌 ${inPinned ? "Unpin" : "Pin to top"}</button>`;
      btn.after(menu);
      btn.setAttribute("aria-expanded", "true");
      const outside = (ev) => { if (!menu.contains(ev.target) && ev.target !== btn) closeMenu(); };
      const onKey = (ev) => { if (ev.key === "Escape") { closeMenu(); btn.focus(); } };
      closeMenu = () => {
        menu.remove(); btn.setAttribute("aria-expanded", "false");
        document.removeEventListener("click", outside, true); document.removeEventListener("keydown", onKey);
        closeMenu = null;
      };
      setTimeout(() => document.addEventListener("click", outside, true));
      document.addEventListener("keydown", onKey);
      menu.querySelectorAll("[data-qact]").forEach((b) => b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const what = b.dataset.qact;
        closeMenu();
        act(sec, key, what, inPinned);
      }));
      menu.querySelector("button").focus();
    }));

    // group headers open and close their group
    document.querySelectorAll("[data-qgroup]").forEach((b) => b.addEventListener("click", () => {
      queueFilter.groups.set(b.dataset.qgroup, b.getAttribute("aria-expanded") !== "true");
      rerender();
    }));

    document.querySelectorAll("[data-qlist]").forEach((list) => {
      const items = () => [...list.querySelectorAll(":scope > [data-qkey]")];
      list.querySelectorAll("[data-qgrip]").forEach((g) => {
        const item = g.closest("[data-qkey]");
        g.addEventListener("click", (e) => e.preventDefault());
        g.addEventListener("keydown", (e) => {
          const start = items().map((el) => el.dataset.qkey);
          if (e.key === "Home" || e.key === "End") {
            e.preventDefault();
            if (e.key === "Home") list.prepend(item); else list.append(item);
            if (items().map((el) => el.dataset.qkey).join() !== start.join()) commit(list, start, item.dataset.qkey);
            return;
          }
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          const sib = e.key === "ArrowUp" ? item.previousElementSibling : item.nextElementSibling;
          if (!sib || !sib.matches("[data-qkey]")) return;
          if (e.key === "ArrowUp") list.insertBefore(item, sib); else list.insertBefore(sib, item);
          commit(list, start, item.dataset.qkey);
        });
        g.addEventListener("pointerdown", (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          const start = items().map((el) => el.dataset.qkey);
          item.classList.add("q-dragging");
          document.body.classList.add("q-sorting");
          let lastY = e.clientY;
          const place = () => {
            const others = items().filter((el) => el !== item);
            const before = others.find((el) => { const r = el.getBoundingClientRect(); return lastY < r.top + r.height / 2; });
            if (before) { if (item.nextElementSibling !== before) list.insertBefore(item, before); }
            else if (others.length && others[others.length - 1].nextElementSibling !== item) others[others.length - 1].after(item);
          };
          /* Near the top or bottom edge the page scrolls by itself, faster the
             closer the finger is, so an item can travel a long list in one
             drag. The phone's bottom tab bar counts as the edge. */
          const EDGE = 80;
          const bar = document.querySelector(".tabbar");
          const bottomEdge = () => window.innerHeight - (bar && bar.offsetHeight ? bar.offsetHeight : 0);
          let raf = 0;
          const tick = () => {
            const top = lastY - EDGE, bottom = bottomEdge() - EDGE - lastY;
            const v = top < 0 ? Math.max(-24, top / 3) : bottom < 0 ? Math.min(24, -bottom / 3) : 0;
            if (v) { window.scrollBy(0, v); place(); }
            raf = requestAnimationFrame(tick);
          };
          raf = requestAnimationFrame(tick);
          // listen on the window: moving the item in the DOM drops pointer capture
          const move = (ev) => { lastY = ev.clientY; place(); };
          const up = () => {
            cancelAnimationFrame(raf);
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            window.removeEventListener("pointercancel", up);
            item.classList.remove("q-dragging");
            document.body.classList.remove("q-sorting");
            if (items().map((el) => el.dataset.qkey).join() !== start.join()) commit(list, start);
          };
          window.addEventListener("pointermove", move);
          window.addEventListener("pointerup", up);
          window.addEventListener("pointercancel", up);
        });
      });
    });
  }

  /* One box for the two lookups a clinic does all day: a patient (open their
     chart) or a colleague (see their workload). Patients match on name, phone
     and referring physician; staff on name, role and email. */
  function dashSearchResults(q) {
    const ql = q.trim().toLowerCase();
    if (!ql) return { patients: [], staff: [] };
    const has = (...xs) => xs.filter(Boolean).join(" ").toLowerCase().includes(ql);
    const patients = S.patients()
      .filter((p) => has(p.firstName, p.lastName, `${p.firstName} ${p.lastName}`, `${p.lastName}, ${p.firstName}`, p.phone, p.referringPhysician))
      .sort((a, b) => (a.lastName < b.lastName ? -1 : 1)).slice(0, 6);
    const staff = S.staff()
      .filter((u) => u.active && has(u.name, u.email, roleLabel(u)))
      .sort((a, b) => (a.name < b.name ? -1 : 1)).slice(0, 5);
    return { patients, staff };
  }

  function bindDashboard(user) {
    user = user || S.currentUser();
    const rerender = () => renderShell(location.hash, dashboardView(user), user, bindDashboard);
    const setScope = (val) => { dashState.scope = val; rerender(); };
    const obDis = document.getElementById("onboardDismiss");
    if (obDis) obDis.addEventListener("click", () => {
      try { localStorage.setItem("therachart.onboardDismissed", S.currentClinicId()); } catch (_) { }
      rerender();
    });
    const disSched = document.getElementById("dismissSchedAnswers");
    if (disSched) disSched.addEventListener("click", () => {
      try {
        const prev = JSON.parse(localStorage.getItem("therachart.seenSchedReqs") || "[]");
        const ids = S.scheduleRequests().filter((r) => r.requestedBy === user.id && r.status !== "pending").map((r) => r.id);
        localStorage.setItem("therachart.seenSchedReqs", JSON.stringify([...new Set([...prev, ...ids])]));
      } catch (_) { }
      rerender();
    });
    document.querySelectorAll("[data-scope]").forEach((el) => {
      el.addEventListener("click", (e) => { e.preventDefault(); setScope(el.dataset.scope); });
      el.addEventListener("keydown", (e) => { if (e.key === "Enter") setScope(el.dataset.scope); });
    });
    /* A tile opens its section: every group and the full list shown, the
       progress-report tile filtered to progress reports, then scrolled into
       view with a brief highlight so the eye lands on it. */
    document.querySelectorAll("[data-qjump]").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      const sec = a.dataset.qjump;
      queueFilter.expanded.add(sec);
      queueFilter.openAll = sec;
      const qp = queuePrefs(user);
      if ((qp.collapsed || {})[sec] || sec === "house") setQueuePrefs(user, { collapsed: { ...(qp.collapsed || {}), [sec]: false } });
      if (a.dataset.qkindjump) secFilter(sec).kind = a.dataset.qkindjump;
      else if (sec === "follow") secFilter(sec).kind = "all";
      rerender();
      const el = document.getElementById(`q-${sec}`);
      if (!el) return;
      // land the section's header just under the fixed top bar, not behind it
      const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY - topBarCover() - 16);
      /* Next frame, after the redraw has put the old position back. Going there
         now and having that restore agree looked the same, except when the page
         was still moving as the tile was tapped: the scroll it had pending
         overwrote the remembered spot, and the tap went nowhere. */
      requestAnimationFrame(() => window.scrollTo(0, top));
      el.classList.add("q-flash");
      setTimeout(() => el.classList.remove("q-flash"), 1500);
    }));
    // a follow-up opens the patient on the tab that holds it
    document.querySelectorAll("[data-ptab-goto]").forEach((a) => a.addEventListener("click", () => {
      patientTab = a.dataset.ptabGoto;
      patientTabFor = a.dataset.pid;
    }));
    bindQueueReorder(user, rerender);
    bindToday(user, rerender);

    const input = document.getElementById("dashSearch");
    const box = document.getElementById("dashResults");
    if (!input || !box) return;
    let active = -1;
    const items = () => [...box.querySelectorAll(".dr-item")];
    const choose = (el) => {
      if (!el) return;
      if (el.dataset.staff) { setScope(el.dataset.staff); return; }
      location.hash = el.dataset.href;
    };
    const draw = () => {
      const { patients, staff } = dashSearchResults(input.value);
      active = -1;
      if (!input.value.trim()) { box.hidden = true; box.innerHTML = ""; return; }
      const prow = (p) => `<button class="dr-item" type="button" data-href="#/patient/${p.id}">
          <span class="dr-av">${esc(((p.firstName || "")[0] || "") + ((p.lastName || "")[0] || ""))}</span>
          <span class="dr-main"><b>${esc(S.patientName(p))}</b><small>${esc([p.dob ? `${age(p.dob)} y` : "", p.phone, p.referringPhysician].filter(Boolean).join(" · "))}</small></span>
          <span class="dr-go">Open chart</span></button>`;
      const srow = (u) => {
        const t = workload(user, u.id);
        return `<button class="dr-item" type="button" data-staff="${esc(u.id)}">
          <span class="dr-av staff">${esc(u.name.split(" ").map((x) => x[0]).join("").slice(0, 2))}</span>
          <span class="dr-main"><b>${esc(u.name)}</b><small>${esc(roleLabel(u))}${u.role !== "frontdesk" ? ` · ${t.drafts.length} unsigned · ${t.visits.length} visit${t.visits.length === 1 ? "" : "s"} today` : ""}</small></span>
          <span class="dr-go">${u.role === "frontdesk" ? "" : "View work"}</span></button>`;
      };
      box.innerHTML = (patients.length ? `<div class="dr-group">Patients</div>${patients.map(prow).join("")}` : "")
        + (staff.length ? `<div class="dr-group">Therapists &amp; staff</div>${staff.map(srow).join("")}` : "")
        + (!patients.length && !staff.length ? `<div class="dr-none">No patient or staff member matches “${esc(input.value.trim())}”.</div>` : "");
      box.hidden = false;
      items().forEach((el) => el.addEventListener("mousedown", (e) => { e.preventDefault(); choose(el); }));
    };
    const highlight = () => items().forEach((el, i) => el.classList.toggle("on", i === active));
    input.addEventListener("input", draw);
    input.addEventListener("focus", () => { if (input.value.trim()) draw(); });
    input.addEventListener("blur", () => { box.hidden = true; });
    input.addEventListener("keydown", (e) => {
      const list = items();
      if (e.key === "ArrowDown") { e.preventDefault(); active = Math.min(list.length - 1, active + 1); highlight(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(0, active - 1); highlight(); }
      else if (e.key === "Enter") { e.preventDefault(); choose(list[active >= 0 ? active : 0]); }
      else if (e.key === "Escape") { input.value = ""; draw(); }
    });
  }

  /* ================= UNSIGNED DRAFTS (clinic-wide) ================= */

  const draftFilter = { type: "all", therapist: "all", patient: "all", from: "", to: "" };

  function draftsView(user) {
    const all = S.documents()
      .filter((d) => d.status === "draft")
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)); // newest first

    // dropdown options built only from who/what actually has drafts
    const therapistOpts = [...new Map(all.map((d) => [d.createdBy, (S.getUser(d.createdBy) || {}).name || d.createdBy])).entries()].sort((a, b) => (a[1] < b[1] ? -1 : 1));
    const patientOpts = [...new Map(all.map((d) => [d.patientId, S.patientName(S.getPatient(d.patientId))])).entries()].sort((a, b) => (a[1] < b[1] ? -1 : 1));

    const f = draftFilter;
    const drafts = all.filter((d) =>
      (f.type === "all" || d.type === f.type) &&
      (f.therapist === "all" || d.createdBy === f.therapist) &&
      (f.patient === "all" || d.patientId === f.patient) &&
      (!f.from || dayOf(d.createdAt) >= f.from) &&
      (!f.to || dayOf(d.createdAt) <= f.to));

    const typeChip = (val, label) => `<button class="fchip ft-type ft-${val} ${f.type === val ? "on" : ""}" data-dtype="${val}">${val === "all" ? "" : '<i class="fdot"></i>'}${label}</button>`;
    const filterBar = `
      <div class="doc-filters">
        <div class="fgroup"><span class="fglabel">Type</span>
          <div class="fchips">${typeChip("all", "All")}${typeChip("eval", "Eval")}${typeChip("daily", "Daily")}${typeChip("progress", "Progress")}${typeChip("discharge", "Discharge")}</div></div>
        <div class="fgroup"><span class="fglabel">Started by</span>
          <select class="fsel" id="dTherapist" aria-label="Started by"><option value="all">All therapists</option>${therapistOpts.map(([id, name]) => `<option value="${esc(id)}"${f.therapist === id ? " selected" : ""}>${esc(name)}</option>`).join("")}</select></div>
        <div class="fgroup"><span class="fglabel">Patient</span>
          <select class="fsel" id="dPatient" aria-label="Patient"><option value="all">All patients</option>${patientOpts.map(([id, name]) => `<option value="${esc(id)}"${f.patient === id ? " selected" : ""}>${esc(name)}</option>`).join("")}</select></div>
        <div class="fgroup fgroup-date"><span class="fglabel">Date</span>
          <input type="date" class="fdate" id="dFrom" value="${f.from}" aria-label="From date" />
          <span class="fgsep">–</span>
          <input type="date" class="fdate" id="dTo" value="${f.to}" aria-label="To date" />
          <button class="btn small" id="dClear">Clear</button></div>
      </div>`;

    return `
<div class="page-head">
  <div>
    <a class="btn small back-inline" href="#/dashboard">${ICON.back} Dashboard</a>
    <h1>Unsigned drafts</h1>
    <div class="sub">${all.length} draft${all.length === 1 ? "" : "s"} across the clinic — resume, review, and sign</div>
  </div>
</div>
<div class="card">
  ${filterBar}
  ${drafts.length ? `<div class="table-scroll"><table class="list">
    <thead><tr><th>Document</th><th>Patient</th><th>Started by</th><th>Started</th><th></th></tr></thead>
    <tbody>${drafts.map((d) => `
      <tr class="rowlink" data-href="#/doc/${d.id}">
        <td><span class="doc-tag ${docMeta(d.type).cls}">${docMeta(d.type).short}</span><a class="row-link" href="#/doc/${d.id}"><b>${esc(d.title)}</b></a></td>
        <td>${esc(S.patientName(S.getPatient(d.patientId)))}</td>
        <td>${esc((S.getUser(d.createdBy) || {}).name || "—")}</td>
        <td class="num">${fmtDate(d.createdAt)}</td>
        <td><span class="chip warn">draft</span></td>
      </tr>`).join("")}</tbody>
  </table></div>`
    : `<div class="empty-state">${all.length ? "No drafts match these filters." : "Everything is signed. ✓ No unsigned drafts across the clinic."}</div>`}
</div>`;
  }

  function bindDrafts(user) {
    bindRowLinks();
    const rerender = () => renderShell(location.hash, draftsView(user), user, bindDrafts);
    document.querySelectorAll("[data-dtype]").forEach((b) => b.addEventListener("click", () => { draftFilter.type = b.dataset.dtype; rerender(); }));
    const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
    on("dTherapist", "change", (e) => { draftFilter.therapist = e.target.value; rerender(); });
    on("dPatient", "change", (e) => { draftFilter.patient = e.target.value; rerender(); });
    on("dFrom", "change", (e) => { draftFilter.from = e.target.value; rerender(); });
    on("dTo", "change", (e) => { draftFilter.to = e.target.value; rerender(); });
    on("dClear", "click", () => { draftFilter.type = "all"; draftFilter.therapist = "all"; draftFilter.patient = "all"; draftFilter.from = ""; draftFilter.to = ""; rerender(); });
  }

  /* The whole row is a click target for the mouse, but a <tr> cannot take
     focus — so each row also carries a real `a.row-link` on its name. That
     link is what Tab and a screen reader reach; without it a keyboard user had
     no way to open a chart from the Patients list at all. */
  function bindRowLinks() {
    document.querySelectorAll("tr.rowlink").forEach((tr) =>
      tr.addEventListener("click", () => { location.hash = tr.dataset.href; })
    );
  }

  /* ================= PATIENTS LIST ================= */

  /* Patients opens on a search box, not a roster: a clinician looking for one
     person types a few letters and taps them. The whole list is one tap away
     ("Show all patients", #/patients?all=1) and the same box filters it there.
     The query survives a trip into a chart and Back, so a near-miss search
     doesn't have to be retyped. */
  const LS_RECENT_PATS = "therachart.recentPatients";
  function recordRecentPatient(pid) {
    if (!pid) return;
    try {
      const prev = JSON.parse(localStorage.getItem(LS_RECENT_PATS) || "[]");
      const next = [pid, ...prev.filter((x) => x !== pid)].slice(0, 8);
      localStorage.setItem(LS_RECENT_PATS, JSON.stringify(next));
    } catch (_) { }
  }
  function getRecentPatients() {
    try {
      const ids = JSON.parse(localStorage.getItem(LS_RECENT_PATS) || "[]");
      return ids.map((id) => S.getPatient(id)).filter(Boolean);
    } catch (_) { return []; }
  }

  let patQuery = "";
  const patHay = (p) => [p.firstName, p.lastName, p.preferredName, S.patientName(p), p.phone, p.referringPhysician].join(" ").toLowerCase();
  // every typed word must appear somewhere: "mateo villa" finds "Villanueva, Mateo"
  const patMatches = (q) => {
    const words = (q || "").toLowerCase().split(/\s+/).filter(Boolean);
    return S.patients()
      .filter((p) => words.every((w) => patHay(p).includes(w)))
      .sort((a, b) => (a.lastName < b.lastName ? -1 : a.lastName > b.lastName ? 1 : 0));
  };

  function patientsView(user) {
    const all = PAT_ALL.test(location.hash || "");
    const count = S.patients().length;
    const search = `<div class="pat-search">
    <svg class="pat-search-ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <input id="patSearch" type="search" autocomplete="off" spellcheck="false" aria-label="${all ? "Filter patients" : "Search patients"}"
      placeholder="${all ? "Filter by name, phone, or physician…" : "Search a patient by name, phone, or physician (or note text)…"}" value="${esc(patQuery)}"${all ? "" : ` aria-controls="patResults"`} />
  </div>`;
    if (all) return `
<div class="page-head">
  <div><h1>All patients</h1><div class="sub">${count} patient${count === 1 ? "" : "s"} · type to filter</div></div>
  <div class="page-actions"><a class="btn primary" href="#/intake">+ New patient intake</a></div>
</div>
<div class="card">
  ${search}
  <div class="table-scroll"><table class="list" id="patTable">
    <thead><tr><th>Name</th><th>DOB</th><th>Phone</th><th>Referring physician</th><th>Visits</th><th></th></tr></thead>
    <tbody></tbody>
  </table></div>
</div>`;
    return `
<div class="page-head">
  <div><h1>Patients</h1><div class="sub">Find a patient to open their chart · press <kbd>/</kbd> from anywhere to quick-jump</div></div>
  <div class="page-actions"><a class="btn primary" href="#/intake">+ New patient intake</a></div>
</div>
<div class="card pat-finder">
  ${search}
  <div id="patResults" class="pat-results" role="listbox" aria-label="Matching patients"></div>
  <div id="patQuick" class="pat-quick"></div>
  ${count ? `<div class="pat-foot"><a class="btn" id="patShowAll" href="#/patients?all=1">Show all patients <span class="pat-count">${count}</span></a></div>` : ""}
</div>`;
  }

  function bindPatients() {
    const input = document.getElementById("patSearch");
    if (PAT_ALL.test(location.hash || "")) {
      const tbody = document.querySelector("#patTable tbody");
      const draw = (q) => {
        const rows = patMatches(q)
          // data-label names each cell for the phone layout, where the table
          // becomes one card per patient (styles.css, #patTable)
          .map((p) => `<tr class="rowlink" data-href="#/patient/${p.id}">
          <td class="pt-name"><a class="row-link" href="#/patient/${p.id}"><b>${esc(S.patientName(p))}</b></a></td>
          <td class="num pt-dob" data-label="Born">${esc(p.dob)} (${age(p.dob)})</td>
          <td class="num pt-phone" data-label="Phone">${esc(p.phone)}</td>
          <td class="pt-doc" data-label="Referred by">${esc(p.referringPhysician || "—")}</td>
          <td class="num pt-visits" data-label="Visits">${S.visitCount(p.id)}${S.progressDue(p.id) ? ' <span class="chip info">progress due</span>' : ""}</td>
          <td class="pt-open"><span class="chip muted">open →</span></td></tr>`).join("");
        tbody.innerHTML = rows || `<tr><td colspan="6"><div class="empty-state">No patients match “${esc(q)}”.</div></td></tr>`;
        bindRowLinks();
      };
      draw(patQuery);
      input.addEventListener("input", (e) => { patQuery = e.target.value; draw(patQuery); });
      return;
    }
    const box = document.getElementById("patResults");
    const quick = document.getElementById("patQuick");
    const MAX = 8;
    const hitCard = (p, extraChip, cls = "pat-hit") => {
      const meta = [p.dob ? `${age(p.dob)} y` : "", p.phone, p.referringPhysician].filter(Boolean).join(" · ");
      return `<a class="${cls}"${cls === "pat-hit" ? ' role="option"' : ""} href="#/patient/${p.id}">
        <span class="pat-hit-av" aria-hidden="true">${esc(initials(S.patientName(p)))}</span>
        <span class="pat-hit-main"><b>${esc(S.patientName(p))}</b><small>${esc(meta)}</small></span>
        ${extraChip || ""}${S.progressDue(p.id) ? '<span class="chip info">progress due</span>' : ""}
        <span class="pat-hit-go" aria-hidden="true">›</span></a>`;
    };
    const draw = (q) => {
      if (!S.patients().length) {
        box.innerHTML = `<div class="pat-hint">No patients found in this clinic yet. <a href="#/intake">Start the first intake</a></div>`;
        if (quick) quick.innerHTML = "";
        return;
      }
      if (!q.trim()) {
        box.innerHTML = `<div class="pat-hint">Start typing — matching patients and notes appear here.</div>`;
        if (quick) {
          const todayAppts = S.apptsOn(todayIso()).sort((a, b) => (a.start < b.start ? -1 : 1));
          const seen = new Set();
          const todayPats = [];
          for (const a of todayAppts) {
            if (seen.has(a.patientId)) continue;
            const p = S.getPatient(a.patientId);
            if (p) { seen.add(a.patientId); todayPats.push({ p, time: fmtTime(a.start) }); }
          }
          const recents = getRecentPatients().filter((p) => !seen.has(p.id)).slice(0, 5);
          recents.forEach((p) => seen.add(p.id));
          const activeFallback = !todayPats.length
            ? S.patients().filter((p) => !seen.has(p.id)).slice(0, 6)
            : [];
          quick.innerHTML =
            (todayPats.length ? `<div class="pat-quick-label">Scheduled today</div><div class="pat-results">${todayPats.map(({ p, time }) => hitCard(p, `<span class="chip muted num">${esc(time)}</span>`, "pat-hit pat-quick-hit")).join("")}</div>` : "") +
            (recents.length ? `<div class="pat-quick-label">Recently opened</div><div class="pat-results">${recents.map((p) => hitCard(p, "", "pat-hit pat-quick-hit")).join("")}</div>` : "") +
            (activeFallback.length ? `<div class="pat-quick-label">Active charts</div><div class="pat-results">${activeFallback.map((p) => hitCard(p, "", "pat-hit pat-quick-hit")).join("")}</div>` : "");
        }
        return;
      }
      if (quick) quick.innerHTML = "";
      const hits = patMatches(q);
      const noteHits = typeof searchDocsFullText === "function" ? searchDocsFullText(q, { limit: 5 }) : [];
      if (!hits.length && !noteHits.length) {
        box.innerHTML = `<div class="pat-hint">No patients or notes match “${esc(q.trim())}”. <a href="#/intake">Start a new intake</a></div>`;
        return;
      }
      box.innerHTML =
        (hits.length ? hits.slice(0, MAX).map((p) => hitCard(p)).join("") +
          (hits.length > MAX ? `<a class="pat-more" href="#/patients?all=1">${hits.length - MAX} more match — see them in the full list</a>` : "") : "") +
        (noteHits.length ? `<div class="pat-quick-label">Matching clinical notes</div>${noteHits.map((h) => `
          <a class="pat-hit" role="option" href="#/doc/${h.doc.id}">
            <span class="doc-tag ${docMeta(h.doc.type).cls}">${docMeta(h.doc.type).short}</span>
            <span class="pat-hit-main"><b>${esc(S.patientName(h.patient))} · ${esc(h.doc.title)}</b><small>${esc(h.snippet)}</small></span>
            <span class="pat-hit-go" aria-hidden="true">›</span></a>`).join("")}` : "");
    };
    draw(patQuery);
    input.addEventListener("input", (e) => { patQuery = e.target.value; draw(patQuery); });
    // Enter opens the top match, so typing a name and pressing Enter is enough
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const first = box.querySelector(".pat-hit");
      if (first) { e.preventDefault(); location.hash = first.getAttribute("href"); }
    });
    // a fresh visit puts the cursor in the box; a return from a chart keeps the page as it was
    if (!patQuery && window.matchMedia("(hover: hover)").matches) input.focus({ preventScroll: true });
  }

  /* ================= INTAKE ================= */

  function intakeView(user) {
    const editId = (location.hash.split("?edit=")[1] || "").trim();
    const p = editId ? S.getPatient(editId) : null;
    const v = (k) => esc(p ? p[k] || "" : "");
    const ins = (k) => esc(p && p.insurance ? p.insurance[k] || "" : "");
    const ec = (k) => esc(p && p.emergencyContact ? p.emergencyContact[k] || "" : "");
    const au = (k) => esc(p && p.authorization ? (p.authorization[k] === 0 ? "" : p.authorization[k] || "") : "");
    return `
<div class="page-head">
  <div><h1>${p ? "Edit patient information" : "New patient intake"}</h1>
  <div class="sub">Completed by front desk staff — stored in your clinic's own database, not a shared vendor system</div></div>
</div>
<div class="card" style="max-width:760px">
  <h2>Personal information</h2>
  <div class="field-row">
    <div class="field"><label>First name *</label><input id="in-first" value="${v("firstName")}" /></div>
    <div class="field"><label>Last name *</label><input id="in-last" value="${v("lastName")}" /></div>
  </div>
  <div class="field"><label>Preferred name / nickname</label>
    <input id="in-preferred" value="${v("preferredName")}" placeholder="What they actually answer to — e.g. Bong" />
    <div class="hint">Used on the schedule and appointment reminders, and shown beside their name on the chart.
      It never appears on a signed document, a printed chart or a claim — those carry the legal name.</div>
  </div>
  <div class="field-row">
    <div class="field"><label>Date of birth *</label><input id="in-dob" type="date" max="${todayIso()}" value="${v("dob")}" /></div>
    <div class="field"><label>Sex</label><select id="in-sex">
      <option value="">—</option><option ${p && p.sex === "F" ? "selected" : ""}>F</option><option ${p && p.sex === "M" ? "selected" : ""}>M</option>
    </select></div>
  </div>
  <div class="field"><label>Address</label><input id="in-address" value="${v("address")}" /></div>
  <div class="field-row">
    <div class="field"><label>Phone number *</label><input id="in-phone" value="${v("phone")}" placeholder="0917 555 0101" />
      <div class="field-hint">Mobile 0917 555 0101 · landline (02) 8123 4567 · a number from abroad starts with +</div></div>
    <div class="field"><label>Email</label><input id="in-email" type="email" value="${v("email")}" placeholder="name@example.com" /></div>
  </div>
  <div class="field"><label>Referring physician</label><input id="in-ref" value="${v("referringPhysician")}" placeholder="Name and specialty" /></div>

  <h2 style="margin-top:16px">Safety &amp; emergency contact</h2>
  <div class="field"><label>Precautions</label>
    <textarea id="in-precautions" rows="2" placeholder="Allergies, weight-bearing status, fall risk, contraindicated modalities… or leave blank if none known">${v("precautions")}</textarea>
    <div class="field-hint">Everything anyone must know before treating this patient. Shows on the banner from every screen of the chart.</div></div>
  <div class="field-row">
    <div class="field"><label>Emergency contact</label><input id="in-ecname" value="${ec("name")}" placeholder="Full name" /></div>
    <div class="field"><label>Relationship</label><input id="in-ecrel" value="${ec("relationship")}" placeholder="Spouse, son, friend…" /></div>
  </div>
  <div class="field"><label>Emergency contact phone</label><input id="in-ecphone" value="${ec("phone")}" placeholder="0917 555 0101" /></div>

  <h2 style="margin-top:16px">Insurance / payment</h2>
  <div class="field-row">
    <div class="field"><label>Provider</label><input id="in-prov" value="${ins("provider")}" placeholder="PhilHealth, HMO, self-pay…" /></div>
    <div class="field"><label>Member / policy ID</label><input id="in-member" value="${ins("memberId")}" /></div>
  </div>
  <div class="field"><label>Payment notes</label><input id="in-paynotes" value="${ins("notes")}" placeholder="Co-pay, approvals, etc." /></div>
  <div class="field-row">
    <div class="field"><label>Visits authorised</label><input id="in-authvisits" type="number" min="0" value="${au("visitsAuthorized")}" placeholder="e.g. 12" /></div>
    <div class="field"><label>Authorisation expires</label><input id="in-authexp" type="date" value="${au("expiresOn")}" /></div>
  </div>
  <div class="field"><label>Authorisation reference</label><input id="in-authref" value="${au("reference")}" placeholder="Approval / reference number" /></div>
  <div class="field-row">
    <div class="field"><label>Guarantee letter number</label><input id="in-authgl" value="${au("guaranteeLetter")}" placeholder="LOA / guarantee letter no." /></div>
    <div class="field"><label>Date of submission of documents</label><input id="in-authsub" type="date" max="${todayIso()}" value="${au("submittedOn")}" /></div>
  </div>
  <div id="intakeWarn"></div>
  <div style="display:flex; gap:8px; margin-top:6px">
    <button class="btn primary" id="intakeSave">${p ? "Save changes" : "Register patient"}</button>
    <a class="btn" href="${p ? `#/patient/${p.id}` : "#/patients"}">Cancel</a>
  </div>
  <div class="error" id="intakeErr" style="color:var(--danger); font-size:13px; min-height:16px; margin-top:8px"></div>
</div>`;
  }

  /* Which DOM input each validate.js field key belongs to. Keeping the map
     here — rather than naming the inputs after the keys — leaves the existing
     `in-*` ids alone, and lets the patient edit windows reuse the same
     validator against a completely different set of ids. */
  const INTAKE_IDS = {
    firstName: "in-first", lastName: "in-last", preferredName: "in-preferred", dob: "in-dob", address: "in-address",
    phone: "in-phone", email: "in-email", referringPhysician: "in-ref", precautions: "in-precautions",
    ecName: "in-ecname", ecRelationship: "in-ecrel", ecPhone: "in-ecphone",
    provider: "in-prov", memberId: "in-member", paymentNotes: "in-paynotes",
    visitsAuthorized: "in-authvisits", authExpires: "in-authexp", authReference: "in-authref",
    guaranteeLetter: "in-authgl", authSubmitted: "in-authsub",
  };

  /* The same keys again for the patient edit windows, which show one section
     at a time under their own `pe-*` ids. A key missing from the map is a
     field this window doesn't show — applyValidation skips it. */
  const PERSONAL_IDS = {
    firstName: "pe-first", lastName: "pe-last", preferredName: "pe-preferred", dob: "pe-dob",
    address: "pe-address", phone: "pe-phone", email: "pe-email", referringPhysician: "pe-ref",
  };
  const SAFETY_IDS = {
    precautions: "pe-precautions", ecName: "pe-ecname", ecRelationship: "pe-ecrel", ecPhone: "pe-ecphone",
  };
  const INSURANCE_IDS = {
    provider: "pe-prov", memberId: "pe-member", paymentNotes: "pe-paynotes",
    visitsAuthorized: "pe-authvisits", authExpires: "pe-authexp", authReference: "pe-authref",
    guaranteeLetter: "pe-authgl", authSubmitted: "pe-authsub",
  };
  /* The precautions box on the Info tab edits one field in place, so it maps
     that field alone — everything else validatePatient looks at is off screen
     and must not be surfaced or focused here. */
  const PRECAUTIONS_IDS = { precautions: "ip-precautions" };

  function bindIntake(user) {
    const form = document.getElementById("intakeSave").closest(".card");
    const errEl = document.getElementById("intakeErr");
    wirePhoneMasks(form, ["in-phone", "in-ecphone"]);

    /* Warnings are acknowledged per attempt: any edit after the prompt appears
       re-opens the question, so "save anyway" can never be inherited by a
       different set of values than the one it was shown for. */
    let acknowledged = false;
    form.addEventListener("input", () => { acknowledged = false; });

    document.getElementById("intakeSave").addEventListener("click", () => {
      const g = (id) => document.getElementById(id).value.trim();
      const editId = (location.hash.split("?edit=")[1] || "").trim();
      const raw = {
        firstName: g("in-first"), lastName: g("in-last"), preferredName: g("in-preferred"), dob: g("in-dob"),
        sex: g("in-sex"), address: g("in-address"), phone: g("in-phone"),
        email: g("in-email"), referringPhysician: g("in-ref"),
        precautions: g("in-precautions"),
        emergencyContact: { name: g("in-ecname"), relationship: g("in-ecrel"), phone: g("in-ecphone") },
        insurance: { provider: g("in-prov"), memberId: g("in-member"), notes: g("in-paynotes") },
        authorization: {
          visitsAuthorized: g("in-authvisits"), expiresOn: g("in-authexp"), reference: g("in-authref"),
          guaranteeLetter: g("in-authgl"), submittedOn: g("in-authsub"),
        },
      };
      const result = VD.validatePatient(raw, {
        today: todayIso(),
        existingPatients: S.patients(),
        patientId: editId || null,
      });
      const verdict = applyValidation(form, result, INTAKE_IDS, {
        summaryEl: errEl,
        confirmEl: document.getElementById("intakeWarn"),
        warningsAcknowledged: acknowledged,
        saveLabel: editId ? "Save changes" : "Register patient",
      });
      if (verdict === "errors") return;
      if (verdict === "confirm") { acknowledged = true; return; }

      // Store the cleaned values, not what was typed: a phone entered as
      // +63 917 555 0101 is filed as 0917 555 0101 like every other one.
      const p = editId
        ? S.updatePatient(editId, result.cleaned, user.id)
        : S.addPatient(result.cleaned, user.id);
      location.hash = `#/patient/${p.id}`;
    });
  }

  /* ---------- Patient edit: pick a section, edit it in a focused window ---------- */

  // "Edit info" first asks WHICH set of details is changing, then opens just
  // that window — so personal and insurance edits never blur together, and the
  // user is warned before discarding anything unsaved.
  function openEditChooser(p, user) {
    const m = showModal(`
      <h2>Edit patient details</h2>
      <p style="font-size:13px; color:var(--muted); margin:0 0 14px">Choose what you're changing. Nothing saves until you press Save inside that window.</p>
      <div class="edit-choice-grid">
        <button class="edit-choice" data-sec="personal" type="button">
          <span class="edit-choice-ico ec-personal">📇</span>
          <b>Personal information</b>
          <small>Name, birth date, contact, referring physician</small>
        </button>
        <button class="edit-choice" data-sec="safety" type="button">
          <span class="edit-choice-ico ec-safety">⚠️</span>
          <b>Precautions &amp; emergency contact</b>
          <small>Shown on the patient banner before anyone treats them</small>
        </button>
        <button class="edit-choice" data-sec="insurance" type="button">
          <span class="edit-choice-ico ec-insurance">💳</span>
          <b>Insurance &amp; authorisation</b>
          <small>Provider, member ID, authorised visits, expiry</small>
        </button>
      </div>
      <div class="modal-actions"><button class="btn" id="ecClose">Cancel</button></div>`);
    m.querySelector("#ecClose").addEventListener("click", closeModal);
    m.querySelectorAll("[data-sec]").forEach((b) =>
      b.addEventListener("click", () => openPatientSectionEdit(p, user, b.dataset.sec)));
  }

  function openPatientSectionEdit(p, user, section) {
    const isPersonal = section === "personal";
    const isSafety = section === "safety";
    const insur = p.insurance || {};
    const ec = p.emergencyContact || {};
    const au = p.authorization || {};
    const TITLES = { personal: "Edit personal information", safety: "Edit precautions & emergency contact", insurance: "Edit insurance & authorisation" };
    const SAVE_LABELS = { personal: "Save personal info", safety: "Save safety details", insurance: "Save insurance" };
    const SECTION_NAMES = { personal: "personal information", safety: "precautions & emergency contact", insurance: "insurance & authorisation" };
    const fieldsHtml = isPersonal ? `
      <div class="field-row">
        <div class="field"><label>First name *</label><input id="pe-first" value="${esc(p.firstName || "")}" /></div>
        <div class="field"><label>Last name *</label><input id="pe-last" value="${esc(p.lastName || "")}" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Preferred name / nickname</label>
          <input id="pe-preferred" value="${esc(p.preferredName || "")}" placeholder="What they answer to" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Date of birth *</label><input id="pe-dob" type="date" max="${todayIso()}" value="${esc(p.dob || "")}" /></div>
        <div class="field"><label>Sex</label><select id="pe-sex">
          <option value="">—</option><option ${p.sex === "F" ? "selected" : ""}>F</option><option ${p.sex === "M" ? "selected" : ""}>M</option></select></div>
      </div>
      <div class="field"><label>Address</label><input id="pe-address" value="${esc(p.address || "")}" /></div>
      <div class="field-row">
        <div class="field"><label>Phone number *</label><input id="pe-phone" value="${esc(p.phone || "")}" placeholder="0917 555 0101" />
          <div class="field-hint">Mobile 0917 555 0101 · landline (02) 8123 4567</div></div>
        <div class="field"><label>Email</label><input id="pe-email" type="email" value="${esc(p.email || "")}" placeholder="name@example.com" /></div>
      </div>
      <div class="field"><label>Referring physician</label><input id="pe-ref" value="${esc(p.referringPhysician || "")}" /></div>`
    : isSafety ? `
      <div class="field"><label>Precautions</label>
        <textarea id="pe-precautions" rows="3" placeholder="Allergies, weight-bearing status, fall risk, contraindicated modalities… leave blank if none known">${esc(S.patientPrecautions(p))}</textarea></div>
      <p style="font-size:12.5px; color:var(--muted); margin:-4px 0 10px">Anything entered here shows on the patient banner, on every screen in the chart.</p>
      <div class="field-row">
        <div class="field"><label>Emergency contact</label><input id="pe-ecname" value="${esc(ec.name || "")}" placeholder="Full name" /></div>
        <div class="field"><label>Relationship</label><input id="pe-ecrel" value="${esc(ec.relationship || "")}" placeholder="Spouse, son, friend…" /></div>
      </div>
      <div class="field"><label>Emergency contact phone</label><input id="pe-ecphone" value="${esc(ec.phone || "")}" placeholder="0917 555 0101" /></div>`
    : `
      <div class="field-row">
        <div class="field"><label>Provider</label><input id="pe-prov" value="${esc(insur.provider || "")}" placeholder="PhilHealth, HMO, self-pay…" /></div>
        <div class="field"><label>Member / policy ID</label><input id="pe-member" value="${esc(insur.memberId || "")}" /></div>
      </div>
      <div class="field"><label>Payment notes</label><input id="pe-paynotes" value="${esc(insur.notes || "")}" placeholder="Co-pay, approvals, etc." /></div>
      <div class="field-row">
        <div class="field"><label>Visits authorised</label><input id="pe-authvisits" type="number" min="0" value="${au.visitsAuthorized || ""}" placeholder="e.g. 12" /></div>
        <div class="field"><label>Authorisation expires</label><input id="pe-authexp" type="date" value="${esc(au.expiresOn || "")}" /></div>
      </div>
      <div class="field"><label>Authorisation reference</label><input id="pe-authref" value="${esc(au.reference || "")}" placeholder="Approval / reference number" /></div>
      <div class="field-row">
        <div class="field"><label>Guarantee letter number</label><input id="pe-authgl" value="${esc(au.guaranteeLetter || "")}" placeholder="LOA / guarantee letter no." /></div>
        <div class="field"><label>Date of submission of documents</label><input id="pe-authsub" type="date" max="${todayIso()}" value="${esc(au.submittedOn || "")}" /></div>
      </div>`;

    const m = showModal(`
      <h2>${TITLES[section] || TITLES.insurance}</h2>
      ${fieldsHtml}
      <div id="pe-warn"></div>
      <div class="error" id="pe-err" style="color:var(--danger); font-size:12.5px; min-height:16px; margin-top:6px"></div>
      <div class="modal-actions" id="pe-actions"></div>`);

    const ids = isPersonal ? ["pe-first", "pe-last", "pe-preferred", "pe-dob", "pe-sex", "pe-address", "pe-phone", "pe-email", "pe-ref"]
              : isSafety ? ["pe-precautions", "pe-ecname", "pe-ecrel", "pe-ecphone"]
                         : ["pe-prov", "pe-member", "pe-paynotes", "pe-authvisits", "pe-authexp", "pe-authref", "pe-authgl", "pe-authsub"];
    const snap = () => ids.map((id) => m.querySelector("#" + id).value).join("");
    const initial = snap();
    const isDirty = () => snap() !== initial;
    const actions = m.querySelector("#pe-actions");
    const defaultActions = `<button class="btn" id="pe-cancel">Cancel</button><button class="btn primary" id="pe-save">${SAVE_LABELS[section] || SAVE_LABELS.insurance}</button>`;

    wirePhoneMasks(m, isPersonal ? ["pe-phone"] : isSafety ? ["pe-ecphone"] : []);
    let acknowledged = false;
    m.addEventListener("input", () => { acknowledged = false; });

    const doSave = () => {
      const g = (id) => (m.querySelector("#" + id).value || "").trim();
      let edited, idFor;
      if (isPersonal) {
        idFor = PERSONAL_IDS;
        edited = { firstName: g("pe-first"), lastName: g("pe-last"), preferredName: g("pe-preferred"), dob: g("pe-dob"), sex: g("pe-sex"),
                   address: g("pe-address"), phone: g("pe-phone"), email: g("pe-email"), referringPhysician: g("pe-ref") };
      } else if (isSafety) {
        idFor = SAFETY_IDS;
        edited = {
          precautions: g("pe-precautions"),
          emergencyContact: { name: g("pe-ecname"), relationship: g("pe-ecrel"), phone: g("pe-ecphone") },
        };
      } else {
        idFor = INSURANCE_IDS;
        edited = {
          insurance: { provider: g("pe-prov"), memberId: g("pe-member"), notes: g("pe-paynotes") },
          authorization: {
            visitsAuthorized: g("pe-authvisits"), expiresOn: g("pe-authexp"), reference: g("pe-authref"),
            guaranteeLetter: g("pe-authgl"), submittedOn: g("pe-authsub"),
          },
        };
      }

      /* Validate the whole patient, not just this window: the duplicate check
         needs the name and birth date even when insurance is what's open. Only
         this section's fields are surfaced or blocked on, so a record that
         predates these rules can still have its insurance corrected without
         first being made to fix a phone number that isn't on screen. */
      const result = VD.validatePatient({ ...p, ...edited }, {
        today: todayIso(),
        existingPatients: S.patients(),
        patientId: p.id,
      });
      const verdict = applyValidation(m, result, idFor, {
        summaryEl: m.querySelector("#pe-err"),
        confirmEl: m.querySelector("#pe-warn"),
        warningsAcknowledged: acknowledged,
        saveLabel: SAVE_LABELS[section] || SAVE_LABELS.insurance,
      });
      if (verdict === "errors") return;
      if (verdict === "confirm") { acknowledged = true; return; }

      // Write back only this section, taking the cleaned values so a phone
      // corrected here is stored in the same shape as one typed at intake.
      const c = result.cleaned;
      const fields = isPersonal
        ? { firstName: c.firstName, lastName: c.lastName, dob: c.dob, sex: c.sex,
            address: c.address, phone: c.phone, email: c.email, referringPhysician: c.referringPhysician }
        : isSafety
          /* `allergies: undefined` is how the rename lands in the record:
             Object.assign copies the key, JSON.stringify drops it, and the
             chart stops carrying two answers to the same question. */
          ? { precautions: c.precautions, allergies: undefined, emergencyContact: c.emergencyContact }
          : { insurance: c.insurance, authorization: c.authorization };

      S.updatePatient(p.id, fields, user.id);
      closeModal();
      alertBanner(`${cap(SECTION_NAMES[section] || SECTION_NAMES.insurance)} saved.`);
      renderShell(location.hash, patientView(user), user, bindPatient);
    };
    const onCancel = () => {
      if (!isDirty()) return closeModal();
      actions.innerHTML = `<div class="unsaved-warn">⚠ Unsaved changes to ${SECTION_NAMES[section] || SECTION_NAMES.insurance} won't be saved if you leave.</div>
        <button class="btn" id="pe-keep">Keep editing</button>
        <button class="btn danger" id="pe-discard">Discard changes</button>`;
      m.querySelector("#pe-discard").addEventListener("click", closeModal);
      m.querySelector("#pe-keep").addEventListener("click", () => { actions.innerHTML = defaultActions; wire(); });
    };
    const wire = () => {
      m.querySelector("#pe-cancel").addEventListener("click", onCancel);
      m.querySelector("#pe-save").addEventListener("click", doSave);
    };
    actions.innerHTML = defaultActions;
    wire();
    modalCancel = onCancel;
  }

  /* ================= PATIENT CENTER ================= */

  const currentPatientId = () => (location.hash.split("/")[2] || "").split("?")[0];

  /* The patient chart is split into tabs so the busy document list isn't the
     first thing you see. Overview leads with what needs attention; the full
     document list, files, info and scheduling each get their own tab. */
  let patientTab = "overview";
  let patientTabFor = null; // the patient id the tab/filter state belongs to
  const docFilter = { type: "all", status: "all", from: "", to: "", q: "" };
  const searchDocsFullText = (q, opts) => (S.searchDocuments ? S.searchDocuments(q, opts) : []);
  const aiReviewRuns = {}; // patientId -> true while an AI review request is in flight
  let completingItemId = null; // action item currently showing its "done + note" form

  // Patient assistant drawer (left slide-in): open state + conversation survive
  // full re-renders (tab switches) so the chat isn't lost mid-conversation.
  let assistantOpen = false;
  let assistantFor = null;   // patient id the open-state/conversation belongs to
  const assistantConvos = {}; // patientId -> [turns]

  const PATIENT_TABS = [
    { id: "overview", label: "Overview" },
    { id: "documents", label: "Documents" },
    { id: "files", label: "Files" },
    { id: "info", label: "Info" },
    { id: "schedule", label: "Schedule" },
  ];

  const NEWDOC_TYPES = [
    { type: "eval", label: "Evaluation", cls: "doc-eval" },
    { type: "daily", label: "Daily note", cls: "doc-daily" },
    { type: "progress", label: "Progress report", cls: "doc-progress" },
    { type: "discharge", label: "Discharge", cls: "doc-discharge" },
  ];

  const docRow = (d) => `
    <tr class="rowlink" data-href="#/doc/${d.id}">
      <td><span class="doc-tag ${docMeta(d.type).cls}">${docMeta(d.type).short}</span><a class="row-link" href="#/doc/${d.id}"><b>${esc(d.title)}</b></a></td>
      <td>${d.status === "signed" ? '<span class="chip good">signed & locked</span>' : '<span class="chip warn">draft</span>'}${d.imported ? ' <span class="chip muted">imported</span>' : ""}${d.amendments.length ? ` <span class="chip info">${d.amendments.length} amendment${d.amendments.length > 1 ? "s" : ""}</span>` : ""}</td>
      <td>${esc((S.getUser(d.createdBy) || {}).name || "—")}</td>
      <td class="num">${fmtDate(d.createdAt)}</td>
    </tr>`;

  function patientView(user) {
    const p = S.getPatient(currentPatientId());
    if (!p) return `<div class="card"><div class="empty-state">Patient not found.</div></div>`;
    recordRecentPatient(p.id);
    // reset per-patient view state when a different chart is opened
    if (patientTabFor !== p.id) {
      patientTab = "overview"; patientTabFor = p.id;
      docFilter.type = "all"; docFilter.status = "all"; docFilter.from = ""; docFilter.to = ""; docFilter.q = "";
      completingItemId = null;
    }
    const tab = patientTab;
    const tabStrip = `<div class="ptabs" role="tablist">
      ${PATIENT_TABS.map((t) => `<button class="ptab ${tab === t.id ? "active" : ""}" data-ptab="${t.id}" role="tab" aria-selected="${tab === t.id}">${t.label}</button>`).join("")}
    </div>`;

    const sexBits = p.sex ? ` · ${esc(p.sex)}` : "";
    // Precautions belong on the banner, not three clicks into a tab — they're
    // the one thing that has to be seen before anyone touches the patient.
    const precautions = S.patientPrecautions(p);
    const precautionChip = precautions
      ? `<span class="pb-chip precaution" title="${esc(precautions)}"><span class="pb-k">⚠ Precautions</span>${esc(precautions)}</span>`
      : `<span class="pb-chip"><span class="pb-k">Precautions</span>None recorded</span>`;
    return `
<div class="patient-banner">
  <div class="pb-avatar" aria-hidden="true">${esc(initials(S.patientName(p)))}</div>
  <div class="pb-id">
    <h1 class="pb-name">${esc(S.patientName(p))}${(p.preferredName || "").trim() && (p.preferredName || "").trim().toLowerCase() !== (p.firstName || "").trim().toLowerCase()
      ? `<span class="pb-nick">“${esc(p.preferredName.trim())}”</span>` : ""}</h1>
    <div class="pb-meta">
      <span class="pb-chip"><span class="pb-k">Age</span>${age(p.dob)} · ${esc(p.dob)}${sexBits}</span>
      <span class="pb-chip"><span class="pb-k">Phone</span>${esc(p.phone || "—")}</span>
      <span class="pb-chip"><span class="pb-k">Referral</span>${esc(p.referringPhysician || "—")}</span>
      ${precautionChip}
    </div>
  </div>
  <div class="pb-actions">
    <button class="btn only-mobile" id="assistantLaunchM" type="button">${ICON.spark} Ask about patient</button>
    <button class="btn" id="printChartBtn">Print / export chart (PDF)</button>
    <button class="btn" id="editInfoBtn" type="button">Edit info</button>
  </div>
</div>
${tabStrip}
<div class="ptab-panel">${patientTabContent(tab, p, user)}</div>`;
  }

  function patientTabContent(tab, p, user) {
    if (tab === "documents") return documentsPanel(p, user);
    if (tab === "files") return filesPanel(p, user);
    if (tab === "info") return infoPanel(p, user);
    if (tab === "schedule") return schedulePanel(p, user);
    return overviewPanel(p, user);
  }

  /* ---------- Overview: what needs attention + AI review ---------- */

  // Deterministic, instant checklist of documentation/workflow gaps.
  function needsAttention(p) {
    const items = [];
    const docs = S.docsFor(p.id);
    const drafts = docs.filter((d) => d.status === "draft");
    const today = todayIso();

    if (drafts.length) items.push({ level: "warn", text: `${drafts.length} unsigned draft${drafts.length > 1 ? "s" : ""} to finish and sign`, tab: "documents", status: "draft", action: "Review drafts" });
    if (S.progressDue(p.id)) items.push({ level: "warn", text: `Progress report due — ${S.visitCount(p.id)} visits completed`, tab: "documents", action: "Open documents" });
    const hasEval = docs.some((d) => d.type === "eval");
    if (!hasEval && docs.some((d) => d.type === "daily")) items.push({ level: "warn", text: "Daily notes on file but no initial evaluation", tab: "documents", action: "Open documents" });

    const visitToday = S.apptsOn(today).some((a) => a.patientId === p.id && a.status !== "cancelled" && a.status !== "no-show");
    const noteToday = docs.some((d) => d.type === "daily" && dayOf(d.createdAt) === today);
    if (visitToday && !noteToday) items.push({ level: "info", text: "Visit booked today — no note started yet", tab: "documents", action: "Start a note" });

    /* A doctor's order nobody has acted on. First in the list after the
       drafts, because it can change what may be done to the patient today —
       an unread "no overhead loading until cleared" is the one item here that
       is a safety issue rather than a paperwork one. */
    const orders = S.outstandingOrders(p.id);
    if (orders.length) items.push({
      level: "warn",
      text: orders.length === 1
        ? `Doctor's order not yet actioned — ${orders[0].text.slice(0, 70)}${orders[0].text.length > 70 ? "…" : ""}`
        : `${orders.length} doctor's orders not yet actioned`,
      tab: "info", action: "Open info",
    });

    // Insurance authorisation — the clinic stops getting paid the moment this
    // runs out, and nobody notices until the claim is denied.
    const auth = S.authStatus(p);
    if (auth.expired) items.push({ level: "warn", text: `Authorisation expired ${auth.expiresOn} — ${auth.used} visits delivered`, tab: "info", action: "Open info" });
    else if (auth.exhausted) items.push({ level: "warn", text: `All ${auth.authorized} authorised visits used`, tab: "info", action: "Open info" });
    else if (auth.low) items.push({ level: "warn", text: `${auth.remaining} authorised visit${auth.remaining === 1 ? "" : "s"} left — request more`, tab: "info", action: "Open info" });

    // Goals past their target date still sitting open
    const goals = CL.goalSummary(S.goalsFor(p.id), today);
    if (goals.overdue) items.push({ level: "warn", text: `${goals.overdue} goal${goals.overdue > 1 ? "s" : ""} past the target date`, tab: "documents", action: "Open documents" });
    if (!goals.total && hasEval) items.push({ level: "info", text: "No plan-of-care goals set", tab: "documents", action: "Open documents" });

    /* A signed visit with no time logged leaves the manager nothing to bill
       from. Notes from before time logging that already carry codes were
       billed the old way and are left alone. */
    const untimed = docs.filter((d) => d.status === "signed" && !(Number((d.data.timeLog || {}).minutes) > 0) && !S.visitCharges(d).length);
    if (untimed.length) items.push({ level: "warn", text: `${untimed.length} signed note${untimed.length > 1 ? "s have" : " has"} no visit time logged`, tab: "documents", status: "signed", action: "Open documents" });

    if (!(p.attachments || []).length) items.push({ level: "info", text: "No referral or imaging files uploaded", tab: "files", action: "Add files" });

    const upcoming = S.appointments().some((a) => a.patientId === p.id && a.status === "booked" && a.start >= new Date().toISOString());
    if (!upcoming && !docs.some((d) => d.type === "discharge")) items.push({ level: "info", text: "No upcoming visits booked", tab: "schedule", action: "Book visits" });

    return items;
  }

  /* How long this patient takes to dictate — shown so the desk can book a slot
     that fits, and expanded to the last few visits for anyone who wants to see
     where the figure came from.

     Written as a property of the PATIENT, never of whoever was holding the
     microphone: a complex presentation legitimately takes longer to describe.
     The same numbers sliced by clinician would be a stopwatch on staff, and
     would push therapists to say less about harder patients. */
  function dictationRow(p) {
    const d = S.patientDictation(p.id);
    if (!d.typical) return ""; // fewer than 3 dictated visits — no honest answer yet
    const note = d.longer
      ? `<span class="chip warn">runs long</span> <span class="hint">allow a longer slot</span>`
      : d.shorter
        ? `<span class="chip good">quick</span> <span class="hint">a shorter slot would fit</span>`
        : d.clinicTypical ? `<span class="hint">about typical for your clinic</span>` : "";
    return `<tr><td style="color:var(--muted)">Typical dictation</td><td>
        <div class="dict-cell">
          <div class="dict-cell-head"><span class="num">${mmssOf(d.typical)}</span> ${note}</div>
          <details class="dict-hist"><summary>last ${d.recent.length} visit${d.recent.length === 1 ? "" : "s"}</summary>
            <div class="dict-hist-body">
              ${d.recent.map((r) => `<div class="dict-hist-row">
                <span class="doc-tag ${docMeta(r.type).cls}">${docMeta(r.type).short}</span>
                <span class="dict-hist-date">${fmtDate(r.createdAt)}</span>
                <span class="dict-hist-secs num">${mmssOf(r.seconds)}</span></div>`).join("")}
              <div class="dict-hist-foot">Median of ${d.visits} dictated visit${d.visits === 1 ? "" : "s"}${d.clinicTypical ? ` · clinic typical ${mmssOf(d.clinicTypical)}` : ""}. Speech only — pauses aren't counted.</div>
            </div>
          </details>
        </div>
      </td></tr>`;
  }

  function overviewPanel(p, user) {
    const gaps = needsAttention(p);        // deterministic documentation / workflow gaps
    const tasks = S.actionItems(p.id);     // accepted AI recommendations + manual tasks

    // An accepted recommendation: complete it (with an optional note) or drop it.
    const taskRow = (it) => {
      if (completingItemId === it.id) {
        return `<div class="attn-item task completing" data-item="${it.id}">
            <span class="attn-dot"></span>
            <div class="task-body">
              <span class="attn-text">${esc(it.text)}</span>
              <div class="task-complete-form">
                <input type="text" id="taskNote-${it.id}" class="task-note-input" placeholder="Note (optional): what was done…" />
                <button class="btn small primary" data-complete-save="${it.id}">Save as done</button>
                <button class="btn small" data-complete-cancel="${it.id}">Cancel</button>
              </div>
            </div>
          </div>`;
      }
      return `<div class="attn-item task" data-item="${it.id}">
          <span class="attn-dot"></span>
          <span class="attn-text">${esc(it.text)}${it.source === "ai" ? ` <span class="task-tag">AI</span>` : ""}${it.rationale ? `<span class="task-why"> — ${esc(it.rationale)}</span>` : ""}</span>
          <span class="task-actions">
            <button class="btn small good" data-complete="${it.id}" title="Mark done">✓ Done</button>
            <button class="btn small ghost" data-del-item="${it.id}" title="Remove — not needed">✕</button>
          </span>
        </div>`;
    };
    const gapRow = (it) => `<div class="attn-item ${it.level}">
        <span class="attn-dot"></span>
        <span class="attn-text">${esc(it.text)}</span>
        <button class="btn small" data-goto-tab="${it.tab}"${it.status ? ` data-goto-status="${it.status}"` : ""}>${esc(it.action)}</button>
      </div>`;

    const attnBody = (tasks.length || gaps.length)
      ? `<div class="attn-list">${tasks.map(taskRow).join("")}${gaps.map(gapRow).join("")}</div>`
      : `<div class="empty-state" style="padding:12px">✓ Nothing outstanding — drafts are signed and documentation looks complete.</div>`;
    const attentionCard = `
      <div class="card">
        <div class="ins-head"><h2>Needs attention</h2></div>
        ${attnBody}
      </div>`;

    // "At a glance" quick facts
    const docs = S.docsFor(p.id);
    const last = docs.length ? docs[docs.length - 1] : null;
    const nextAppt = S.appointments()
      .filter((a) => a.patientId === p.id && a.status === "booked" && a.start >= new Date().toISOString())
      .sort((a, b) => (a.start < b.start ? -1 : 1))[0];
    const prog = S.progressToward(p.id);
    const auth = S.authStatus(p);
    const authRow = auth.hasAuth
      ? `<tr><td style="color:var(--muted)">Visits authorised</td><td>
          <span class="num">${auth.used}/${auth.authorized || "—"}</span>
          ${auth.exhausted ? '<span class="chip bad">exhausted</span>'
            : auth.low ? `<span class="chip warn">${auth.remaining} left</span>` : ""}
          ${auth.expired ? `<span class="chip bad">expired ${esc(auth.expiresOn)}</span>`
            : auth.expiresOn ? `<span style="color:var(--muted)"> · to ${esc(auth.expiresOn)}</span>` : ""}
        </td></tr>`
      : "";
    const glance = `
      <div class="card">
        <h2>At a glance</h2>
        <table class="list"><tbody>
          <tr><td style="color:var(--muted)">Last document</td><td>${last ? `<span class="doc-tag ${docMeta(last.type).cls}">${docMeta(last.type).short}</span> ${fmtDate(last.createdAt)}` : "—"}</td></tr>
          <tr><td style="color:var(--muted)">Next visit</td><td>${nextAppt ? fmtDT(nextAppt.start) : "None booked"}</td></tr>
          <tr><td style="color:var(--muted)">Visits documented</td><td class="num">${S.visitCount(p.id)}</td></tr>
          ${authRow}
          <tr><td style="color:var(--muted)">Toward next progress report</td><td class="num">${prog.done}/${prog.every}</td></tr>
          ${dictationOn() ? dictationRow(p) : ""}
        </tbody></table>
      </div>`;

    const goalsCard = goalsOverviewCard(p);
    const outcomesCard = outcomesOverviewCard(p);
    const trendsCard = progressTrendsCard(p);

    // Recommendation history: AI recommendations (or manual tasks) that were
    // accepted and then carried out — a record of what was recommended and done.
    const history = S.careHistory(p.id).slice().reverse();
    const historyCard = history.length ? `
      <div class="card">
        <div class="ins-head"><h2>Recommendation history</h2><span class="chip muted">${history.length} completed</span></div>
        <div class="care-log">${history.map((h) => `
          <div class="care-entry">
            <span class="care-check">✓</span>
            <div class="care-main">
              <div class="care-text">${esc(h.text)}${h.source === "ai" ? ` <span class="task-tag">AI</span>` : ""}</div>
              ${h.note ? `<div class="care-note">“${esc(h.note)}”</div>` : ""}
              <div class="care-meta">Done by ${esc((S.getUser(h.completedBy) || {}).name || h.completedBy || "—")} · ${fmtDate(h.completedAt)}</div>
            </div>
          </div>`).join("")}</div>
      </div>` : "";

    // AI chart review sits after the instant checklist and quick facts; the
    // record of completed recommendations closes out the overview.
    // (The Q&A assistant lives in the left-side drawer, "Ask about patient".)
    return `${attentionCard}
      ${glance}
      ${goalsCard}
      ${trendsCard}
      ${outcomesCard}
      <div class="card" id="patientAiReview"></div>
      ${historyCard}`;
  }

  /* ---------- Overview cards: goals, clinical trends and outcome measures ---------- */

  function renderTrendSvg({ label, unit = "", points, yMin, yMax, lowerIsBetter = false }) {
    if (!points || points.length < 2) return "";
    const W = 280, H = 96, padL = 30, padR = 14, padT = 12, padB = 22;
    const vals = points.map((pt) => Number(pt.value));
    const lo = yMin != null ? Math.min(yMin, ...vals) : Math.min(...vals);
    const hi = yMax != null ? Math.max(yMax, ...vals) : Math.max(...vals);
    const span = Math.max(1, hi - lo);
    const iw = W - padL - padR, ih = H - padT - padB;
    const coords = points.map((pt, i) => {
      const x = padL + (i / (points.length - 1)) * iw;
      const y = padT + (1 - (pt.value - lo) / span) * ih;
      return { x, y, pt };
    });
    const first = vals[0], last = vals[vals.length - 1];
    const diff = last - first;
    const improved = lowerIsBetter ? diff < 0 : diff > 0;
    const declined = lowerIsBetter ? diff > 0 : diff < 0;
    const stroke = improved ? "var(--good)" : declined ? "var(--danger)" : "var(--accent)";
    const poly = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
    const area = `${padL},${padT + ih} ${poly} ${coords[coords.length - 1].x.toFixed(1)},${padT + ih}`;
    const mid = Math.round(((lo + hi) / 2) * 10) / 10;
    const fmtShort = (iso) => {
      if (!iso) return "";
      const d = new Date(asLocalDay(iso.slice(0, 10)));
      return isNaN(d.getTime()) ? "" : d.toLocaleDateString([], { month: "short", day: "numeric" });
    };
    return `<svg class="trend-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}: ${first}${unit} to ${last}${unit}">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" class="trend-grid" />
      <line x1="${padL}" y1="${padT + ih / 2}" x2="${W - padR}" y2="${padT + ih / 2}" class="trend-grid" />
      <line x1="${padL}" y1="${padT + ih}" x2="${W - padR}" y2="${padT + ih}" class="trend-grid" />
      <text x="${padL - 5}" y="${padT + 4}" text-anchor="end" class="trend-axis">${hi}${esc(unit)}</text>
      <text x="${padL - 5}" y="${padT + ih / 2 + 4}" text-anchor="end" class="trend-axis">${mid}</text>
      <text x="${padL - 5}" y="${padT + ih + 3}" text-anchor="end" class="trend-axis">${lo}</text>
      <polygon points="${area}" fill="${stroke}" opacity="0.11" />
      <polyline points="${poly}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />
      ${coords.map((c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.4" fill="var(--panel)" stroke="${stroke}" stroke-width="2"><title>${esc(fmtShort(c.pt.date))}: ${c.pt.value}${esc(unit)}</title></circle>`).join("")}
      <text x="${padL}" y="${H - 4}" text-anchor="start" class="trend-axis">${esc(fmtShort(points[0].date))}</text>
      <text x="${W - padR}" y="${H - 4}" text-anchor="end" class="trend-axis">${esc(fmtShort(points[points.length - 1].date))}</text>
    </svg>`;
  }

  function progressTrendsCard(p, { compact = false } = {}) {
    const docs = S.docsFor(p.id).slice().sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    if (docs.length < 2) return "";
    // 1. Pain trajectory (max reported pain per visit)
    const painPts = [];
    for (const d of docs) {
      const scores = ((d.data && d.data.pain) || []).map((x) => Number(x.score)).filter((n) => !isNaN(n));
      if (scores.length) painPts.push({ date: d.createdAt, value: Math.max(...scores) });
    }
    // 2. ROM trajectories (grouped by side + joint + motion + active/passive, >=2
    //    readings). AROM and PROM are different measurements: a passive 120° then
    //    an active 95° is not a decline.
    const romByKey = new Map();
    for (const d of docs) {
      for (const r of (d.data && d.data.rom) || []) {
        const deg = Number(r.degrees);
        if (isNaN(deg) || !r.joint || !r.motion) continue;
        const key = `${(r.side || "").toLowerCase()}|${r.joint.toLowerCase()}|${r.motion.toLowerCase()}|${romLabel(r)}`;
        const label = `${r.side ? cap(r.side) + " " : ""}${cap(r.joint)} ${r.motion}${r.quality ? ` (${romLabel(r)})` : ""}`;
        if (!romByKey.has(key)) romByKey.set(key, { label, norm: romNorm(r), points: [] });
        romByKey.get(key).points.push({ date: d.createdAt, value: deg });
      }
    }
    const romSeries = [...romByKey.values()]
      .filter((s) => s.points.length >= 2)
      .sort((a, b) => b.points.length - a.points.length)
      .slice(0, compact ? 2 : 4);

    if (painPts.length < 2 && !romSeries.length) return "";
    const cards = [];
    if (painPts.length >= 2) {
      const first = painPts[0].value, last = painPts[painPts.length - 1].value;
      const delta = last - first;
      const chip = delta <= -2 ? `<span class="chip good">${delta} pts (improved)</span>`
        : delta >= 2 ? `<span class="chip bad">+${delta} pts</span>`
        : `<span class="chip muted">${delta === 0 ? "unchanged" : `${delta > 0 ? "+" : ""}${delta} pt`}</span>`;
      cards.push(`<div class="trend-tile">
        <div class="trend-head"><b>Pain rating (0–10)</b>${chip}</div>
        <div class="trend-nums num">${first}/10 <span class="otrend-arrow">→</span> <b>${last}/10</b> <span class="hint">across ${painPts.length} visits</span></div>
        ${renderTrendSvg({ label: "Pain rating", unit: "/10", points: painPts, yMin: 0, yMax: 10, lowerIsBetter: true })}
      </div>`);
    }
    for (const s of romSeries) {
      const first = s.points[0].value, last = s.points[s.points.length - 1].value;
      const delta = last - first;
      const chip = delta >= 10 ? `<span class="chip good">+${delta}°</span>`
        : delta <= -10 ? `<span class="chip bad">${delta}°</span>`
        : `<span class="chip muted">${delta >= 0 ? "+" : ""}${delta}°</span>`;
      cards.push(`<div class="trend-tile">
        <div class="trend-head"><b>${esc(s.label)}</b>${chip}</div>
        <div class="trend-nums num">${first}° <span class="otrend-arrow">→</span> <b>${last}°</b>${s.norm != null ? ` <span class="hint">(norm ${s.norm}°)</span>` : ""}</div>
        ${renderTrendSvg({ label: s.label, unit: "°", points: s.points, yMin: 0, yMax: s.norm != null ? Math.max(s.norm, last, first) : null, lowerIsBetter: false })}
      </div>`);
    }
    return `<div class="card${compact ? " trend-inline" : ""}">
      <div class="ins-head"><h2>Clinical progress trends</h2><span class="chip muted">${cards.length} chart${cards.length === 1 ? "" : "s"}</span></div>
      <div class="trend-grid">${cards.join("")}</div>
    </div>`;
  }

  function goalsOverviewCard(p) {
    const sum = CL.goalSummary(S.goalsFor(p.id), todayIso());
    if (!sum.total) return "";
    // met goals sink to the bottom; what's overdue floats up
    const order = { overdue: 0, "due-soon": 1, "on-track": 2, "no-date": 3, met: 4, closed: 5 };
    const items = sum.items.slice().sort((a, b) => (order[a.status.state] ?? 9) - (order[b.status.state] ?? 9));
    return `
      <div class="card">
        <div class="ins-head"><h2>Plan-of-care goals</h2>
          <span class="chip ${sum.overdue ? "bad" : "muted"}">${sum.met}/${sum.total} met${sum.overdue ? ` · ${sum.overdue} overdue` : ""}</span>
        </div>
        <div class="goal-list">
          ${items.map(({ goal, status }) => `
            <div class="goal-row">
              <span class="goal-state ${status.state}">${esc(status.label)}</span>
              <div class="goal-main">
                <div class="goal-text">${esc(goal.text)}<span class="goal-term">${goal.term === "long" ? "long-term" : "short-term"}</span></div>
                ${goal.baseline || goal.target ? `<div class="goal-bt">${goal.baseline ? `from <b>${esc(goal.baseline)}</b>` : ""}${goal.baseline && goal.target ? " → " : ""}${goal.target ? `to <b>${esc(goal.target)}</b>` : ""}</div>` : ""}
              </div>
            </div>`).join("")}
        </div>
      </div>`;
  }

  /* A sparkline plus the one number a payer asks for: did the change clear
     the tool's minimal clinically important difference? */
  function outcomesOverviewCard(p) {
    const trends = CL.outcomeTrends(S.outcomeSeries(p.id));
    if (!trends.length) return "";
    return `
      <div class="card">
        <div class="ins-head"><h2>Outcome measures</h2><span class="chip muted">${trends.length} tracked</span></div>
        <div class="outcome-trends">
          ${trends.map((t) => {
            const tool = CL.findTool(t.toolId);
            const pts = (t.points || []).map((x) => ({ date: x.date, value: x.score }));
            return `
            <div class="otrend ${t.direction}">
              <div class="otrend-head">
                <b title="${esc(t.full)}">${esc(t.name)}</b>
                ${t.meaningful ? `<span class="chip ${t.direction === "better" ? "good" : "bad"}">${t.direction === "better" ? "clinically meaningful" : "meaningful decline"}</span>` : ""}
              </div>
              <div class="otrend-nums">
                <span class="otrend-from">${t.first}${esc(t.unit)}</span>
                <span class="otrend-arrow">→</span>
                <span class="otrend-to">${t.latest}${esc(t.unit)}</span>
              </div>
              ${t.n >= 2 ? renderTrendSvg({ label: t.name, unit: t.unit, points: pts, lowerIsBetter: !!(tool && tool.better === "down") }) : ""}
              <div class="otrend-foot">${t.n < 2
                ? "Baseline only — repeat it to show change."
                : `${t.improvement > 0 ? "+" : ""}${Math.round(t.improvement * 10) / 10} toward better · MCID ${t.mcid}`}</div>
            </div>`;
          }).join("")}
        </div>
      </div>`;
  }

  // Complete / delete accepted action items in the Needs-attention card.
  function bindOverviewActions(p, user) {
    const refresh = () => render();
    document.querySelectorAll("[data-complete]").forEach((b) => b.addEventListener("click", () => {
      completingItemId = b.dataset.complete; refresh();
    }));
    document.querySelectorAll("[data-complete-cancel]").forEach((b) => b.addEventListener("click", () => {
      completingItemId = null; refresh();
    }));
    document.querySelectorAll("[data-complete-save]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.completeSave;
      const inp = document.getElementById("taskNote-" + id);
      const res = S.completeActionItem(p.id, id, inp ? inp.value : "", user);
      if (res && res.error) return alertBanner(res.error);
      completingItemId = null; refresh();
    }));
    document.querySelectorAll("[data-del-item]").forEach((b) => b.addEventListener("click", () => {
      S.deleteActionItem(p.id, b.dataset.delItem, user); refresh();
    }));
    if (completingItemId) {
      const inp = document.getElementById("taskNote-" + completingItemId);
      if (inp) { inp.focus(); inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { const sv = document.querySelector(`[data-complete-save="${completingItemId}"]`); if (sv) sv.click(); } }); }
    }
  }

  /* ---------- AI chart review (async, re-runs when the chart changes) ----------

     The heading said "once per day" for a while after that stopped being true:
     chartReviewKey() has keyed the cache on the chart's own content since the
     metering pass. Left uncorrected it reads like a standing cost leak that was
     in fact already closed — which is exactly how it was misread. */

  function aiReviewAvailable() {
    return !!((window.TheraSync && window.TheraSync.getInsights) ||
      (window.TheraInsights && window.TheraInsights.buildInsights));
  }

  // Decide what to show and, on the first open of the day, kick off the review.
  function mountAiReview(p, user) {
    const el = document.getElementById("patientAiReview");
    if (!el) return;
    if (!S.docsFor(p.id).length) {
      el.innerHTML = `<div class="ins-head"><h2>✦ AI chart review</h2></div>
        <div class="empty-state" style="padding:12px">No documents yet — the AI review appears once this chart has an evaluation or notes.</div>`;
      return;
    }
    if (!aiReviewAvailable()) {
      el.innerHTML = `<div class="ins-head"><h2>✦ AI chart review</h2></div>
        <div class="banner warn" style="margin-top:6px">AI review is unavailable on this server. ${dictationOn() ? "Dictation, the body map" : "Findings, the body map"} and the measurement table all work as normal — the note is written and signed the usual way.</div>`;
      return;
    }
    if (aiReviewRuns[p.id]) return renderAiReviewCard(el, p, user, "running");
    /* Reuse the stored review whenever the chart has not changed since it ran.
       A failed review is NOT cached — an error should be retried, not shown
       back for a week. */
    if (p.aiReview && !p.aiReview.error && p.aiReview.key && p.aiReview.key === chartReviewKey(p)) {
      return renderAiReviewCard(el, p, user, "done");
    }
    // Fall back to the old date guard for reviews stored before keys existed,
    // so upgrading doesn't re-run every chart in the clinic at once.
    if (p.aiReview && !p.aiReview.key && p.aiReview.ranOn === todayIso()) {
      return renderAiReviewCard(el, p, user, p.aiReview.error ? "error" : "done");
    }
    startAiReview(p, user); // chart changed (or never reviewed) → run
  }

  function renderAiReviewCard(el, p, user, state) {
    const review = p.aiReview || {};
    const stale = state === "done" && reviewMissesDraft(p);
    const note = `<p class="ins-disclaimer">Runs automatically when a note is signed, amended or removed${review.ranAt ? ` · last run ${fmtDT(review.ranAt)}` : ""}. Decision support for a licensed PT — <b>verify before acting</b>.</p>`
      + (stale ? `<div class="banner info ins-stale">This chart has an unsigned note written since the review ran, so today's work is not in it yet. <b>Re-run review</b> to include it, or sign the note and it will re-run on its own.</div>` : "");
    let body;
    if (state === "running") {
      body = `<div class="empty-state" style="padding:16px">
        <span class="asst-typing">Reviewing this chart…</span>
        <div style="margin-top:8px; font-size:12px; color:var(--muted)">Running in the background — the rest of the chart is ready to use.</div></div>`;
    } else if (state === "error") {
      body = `<div class="banner bad">AI review couldn't finish: ${esc(review.error || "unknown error")}. Try again with Re-run.</div>`;
    } else {
      body = review.result ? insightsHtml(review.result, { recMode: "chart", filterKeys: S.resolvedRecKeys(p.id) }) : `<div class="empty-state" style="padding:12px">No review yet.</div>`;
    }
    /* The button is OFF when there is nothing to re-read.

       It used to be live at all times, which made the most expensive call in
       the product one idle click away and told the therapist nothing. Now it
       is the state of the chart: greyed and reading "Up to date" when the
       review already covers every signed note, live and inviting when an
       unsigned note has been written since. The same glance answers "is this
       current?" and "is there any point pressing this?".

       Disabled rather than hidden. A control that vanishes reads as a feature
       someone has lost; one that is visibly off, with the reason on hover,
       says the work is already done. */
    const upToDate = state === "done" && !stale;
    const btnLabel = state === "running" ? "Reviewing…"
      : state === "error" ? "Try again"
      : upToDate ? "✓ Up to date" : "Re-run review";
    const btnTitle = state === "running" ? "The review is running now"
      : upToDate ? "This review already covers every signed note on this chart. It re-runs on its own when a note is signed, amended or removed."
      : stale ? "An unsigned note has been written since this review ran — re-run to include it"
      : "Run the chart review again";
    const btnOff = state === "running" || upToDate;

    el.innerHTML = `
      <div class="ins-head">
        <h2>✦ AI chart review</h2>
        <button class="btn small ${upToDate ? "" : "ai"}" id="aiReviewBtn"
                title="${esc(btnTitle)}" ${btnOff ? "disabled" : ""}>${btnLabel}</button>
      </div>
      ${note}
      <div id="aiReviewBody">${body}</div>`;
    const btn = el.querySelector("#aiReviewBtn");
    if (btn) btn.addEventListener("click", () => startAiReview(p, user));
    const recAt = (b) => (review.result && review.result.recommendations || [])[Number(b.dataset.recidx)];
    el.querySelectorAll(".rec-accept").forEach((b) => b.addEventListener("click", () => {
      const rec = recAt(b); if (!rec) return;
      const res = S.acceptRecommendation(p.id, rec, user);
      if (res && res.error) return alertBanner(res.error);
      render(); // refresh Needs attention + AI review together
    }));
    el.querySelectorAll(".rec-dismiss").forEach((b) => b.addEventListener("click", () => {
      const rec = recAt(b); if (!rec) return;
      S.dismissRecommendation(p.id, rec, user);
      render();
    }));
  }

  /* A fingerprint of everything the chart review actually reads.

     The review used to be cached on the DATE — "have I run today?" — which
     meant opening a chart to check a phone number burned a full deep-thinking
     run over the last twelve visits, and cost scaled with charts BROWSED
     rather than visits documented. Keyed on content instead, an unchanged
     chart costs nothing to reopen and a changed one re-runs immediately,
     which is also better clinical behaviour than waiting for tomorrow.

     Deliberately cheap and deliberately over-sensitive: it hashes the same
     inputs gatherInsightContext feeds the model (document ids, their
     modification stamps, status and type, plus the patient facts that reach
     the prompt). Anything that changes the prompt changes this string; a
     false MISS costs one extra run, a false HIT would show a stale review, so
     it errs toward re-running. */
  function chartReviewKey(p) {
    /* SIGNED documents only.

       The key used to include every document's modification stamp, drafts
       included. A draft autosaves on each keystroke, so typing one sentence
       changed the key, and the next time the Overview tab rendered it fired a
       full `thinking: high` run — the single most expensive call in the
       product. A therapist who moves between the note and the Overview two or
       three times during a visit paid for the whole chart review two or three
       times, for one visit.

       What the review is *about* is the episode of care, and a half-written
       draft is not part of that record yet. Signing it is — so signing flips
       its status, which changes this key, and the review re-runs then. So do
       an amendment to a signed note, a document being deleted, and the patient
       facts that reach the prompt.

       The draft is still READ when the review runs (gatherInsightContext takes
       the latest document whatever its status). This decides only WHEN, not
       WHAT. A therapist who wants today's unsigned dictation included presses
       Re-run — and the card tells them when that would add something, rather
       than leaving them to wonder. */
    const docs = S.docsFor(p.id)
      .filter((d) => d.status === "signed")
      .map((d) => `${d.id}:${d._mod || d.createdAt}:${d.type}`)
      .sort()
      .join("|");
    const facts = [p.dob, p.sex, p.referringPhysician, p.pmh, S.patientPrecautions(p)].join("~");
    // FNV-1a: not cryptographic, just a stable short digest of a long string
    let h = 0x811c9dc5;
    const str = docs + "#" + facts;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return `${str.length.toString(36)}-${h.toString(36)}`;
  }

  /** An unsigned note changed since this review ran, i.e. the review is correct
      about the record but does not know about today's work yet. This is the
      honest cost of not re-running on every keystroke, so it is said out loud
      rather than left for the therapist to discover. */
  function reviewMissesDraft(p) {
    const r = p.aiReview;
    if (!r || !r.ranAt) return false;
    return S.docsFor(p.id).some((d) =>
      d.status !== "signed" && (d._mod || d.createdAt) > r.ranAt);
  }

  async function startAiReview(p, user) {
    if (aiReviewRuns[p.id]) return;
    aiReviewRuns[p.id] = true;
    const el0 = document.getElementById("patientAiReview");
    if (el0) renderAiReviewCard(el0, p, user, "running");

    let result = null, error = null;
    try {
      const latest = S.docsFor(p.id).slice().sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1))[0];
      const ctx = gatherInsightContext(latest);
      const sync = window.TheraSync || {};
      result = sync.getInsights ? await sync.getInsights(ctx) : window.TheraInsights.buildInsights(ctx);
    } catch (e) { error = e.message || "review failed"; }

    delete aiReviewRuns[p.id];
    const review = { ranOn: todayIso(), ranAt: new Date().toISOString(), key: chartReviewKey(p) };
    if (error) review.error = error; else review.result = result;
    S.saveAiReview(p.id, review);
    if (!error) S.audit(user.id, "ai-chart-review", `${S.patientName(p)}: ${(result.connections || []).length} connections, ${(result.recommendations || []).length} recs`);

    // sync may have swapped the state object during the await — re-fetch, and
    // only repaint if the review card is still mounted (user still on Overview)
    const cur = S.getPatient(p.id) || p;
    const el = document.getElementById("patientAiReview");
    if (el) renderAiReviewCard(el, cur, user, error ? "error" : "done");
  }

  /* ---------- Documents tab: new-doc picker + filters ---------- */

  function documentsPanel(p, user) {
    const canDoc = S.canDocument(user);
    const due = S.progressDue(p.id);
    return `
      <div class="card" id="documentsCard">
        <div class="ins-head"><h2>Therapy documents</h2></div>
        ${canDoc ? `<div class="newdoc">
          <div class="newdoc-btns">
            ${NEWDOC_TYPES.map((t) => `<button class="btn small newdoc-btn ${t.cls} ${t.type === "progress" && due ? "primary" : ""}" data-newdoc-type="${t.type}"><i class="dt-swatch"></i>+ ${t.label}${t.type === "progress" && due ? " (due)" : ""}</button>`).join("")}
          </div>
          <div class="newdoc-picker" id="newdocPicker" hidden></div>
        </div>` : `<div class="banner warn" style="margin-bottom:12px">Your account can view this chart but cannot create or edit clinical documents.</div>`}
        ${docFilterBar(p)}
        <div class="table-scroll" id="docListWrap">${docListHtml(p)}</div>
      </div>`;
  }

  function docFilterBar(p) {
    /* Deleted drafts are a status, not a separate screen. A therapist looking
       for a note they binned looks in the same list they binned it from, so
       the trash is one more chip beside Draft and Signed. */
    const trashed = p ? S.deletedDocsFor(p.id).length : 0;
    // per-type / per-status classes let each chip carry its own accent colour
    // so the groups read as colour-coded sets instead of one blob of pills.
    const typeChip = (val, label) => `<button class="fchip ft-type ft-${val} ${docFilter.type === val ? "on" : ""}" data-ftype="${val}">${val === "all" ? "" : '<i class="fdot"></i>'}${label}</button>`;
    const statChip = (val, label) => `<button class="fchip fs-${val} ${docFilter.status === val ? "on" : ""}" data-fstatus="${val}">${label}</button>`;
    return `
      <div class="doc-filters">
        <div class="fgroup fgroup-search"><span class="fglabel">Search</span>
          <input type="search" class="fsearch" id="fQuery" value="${esc(docFilter.q || "")}" placeholder="Search inside notes, findings, measurements…" aria-label="Search inside notes" /></div>
        <div class="fgroup"><span class="fglabel">Type</span>
          <div class="fchips">${typeChip("all", "All")}${typeChip("eval", "Eval")}${typeChip("daily", "Daily")}${typeChip("progress", "Progress")}${typeChip("discharge", "Discharge")}</div></div>
        <div class="fgroup"><span class="fglabel">Status</span>
          <div class="fchips">${statChip("all", "All")}${statChip("draft", "Draft")}${statChip("signed", "Signed")}${statChip("deleted", `Deleted${trashed ? ` (${trashed})` : ""}`)}</div></div>
        <div class="fgroup fgroup-date"><span class="fglabel">Date</span>
          <input type="date" class="fdate" id="fFrom" value="${docFilter.from}" aria-label="From date" />
          <span class="fgsep">–</span>
          <input type="date" class="fdate" id="fTo" value="${docFilter.to}" aria-label="To date" />
          <button class="btn small" id="fClear">Clear</button></div>
      </div>`;
  }

  function filteredDocs(p) {
    const q = (docFilter.q || "").trim();
    if (docFilter.status === "deleted") {
      let gone = S.deletedDocsFor(p.id); // already most-recently-deleted first
      if (docFilter.type !== "all") gone = gone.filter((d) => d.type === docFilter.type);
      if (docFilter.from) gone = gone.filter((d) => dayOf(d.createdAt) >= docFilter.from);
      if (docFilter.to) gone = gone.filter((d) => dayOf(d.createdAt) <= docFilter.to);
      if (q) gone = gone.filter((d) => (d.title || "").toLowerCase().includes(q.toLowerCase()));
      return gone;
    }
    let docs = S.docsFor(p.id).slice().reverse(); // newest first
    let snippets = null;
    if (q) {
      const hits = searchDocsFullText(q, { patientId: p.id, limit: 200 });
      snippets = new Map(hits.map((h) => [h.doc.id, h.snippet]));
      docs = docs.filter((d) => snippets.has(d.id));
    }
    if (docFilter.type !== "all") docs = docs.filter((d) => d.type === docFilter.type);
    if (docFilter.status !== "all") docs = docs.filter((d) => d.status === docFilter.status);
    if (docFilter.from) docs = docs.filter((d) => dayOf(d.createdAt) >= docFilter.from);
    if (docFilter.to) docs = docs.filter((d) => dayOf(d.createdAt) <= docFilter.to);
    docs._snippets = snippets;
    return docs;
  }

  function docListHtml(p) {
    const docs = filteredDocs(p);
    if (docFilter.status === "deleted") {
      if (!docs.length) return `<div class="empty-state">Nothing deleted. Drafts you delete land here and can be put back.</div>`;
      return `<table class="list"><thead><tr><th>Document</th><th>Deleted</th><th>Started</th><th></th></tr></thead>
        <tbody>${docs.map((d) => {
          const spent = S.docConsumption(d);
          return `<tr>
            <td><span class="doc-tag ${docMeta(d.type).cls}">${docMeta(d.type).short}</span><b>${esc(d.title)}</b>
              ${spent.billed ? `<div class="hint">Used ${esc(spendParts(spent, false).join(" · "))}</div>` : ""}</td>
            <td>${fmtDT(d.deletedAt)}<div class="hint">by ${esc((S.getUser(d.deletedBy) || {}).name || "—")}</div></td>
            <td class="num">${fmtDate(d.createdAt)}</td>
            <td><button class="btn small" data-restore-doc="${d.id}">Put back</button></td>
          </tr>`;
        }).join("")}</tbody></table>`;
    }
    const anyDocs = S.docsFor(p.id).length;
    if (!docs.length) {
      return `<div class="empty-state">${anyDocs ? "No documents match these filters." : `No documents yet.${S.canDocument(S.currentUser()) ? " Start with an <b>Evaluation</b> above." : ""}`}</div>`;
    }
    const snips = docs._snippets;
    const row = (d) => snips && snips.get(d.id)
      ? `<tr class="rowlink" data-href="#/doc/${d.id}">
          <td><span class="doc-tag ${docMeta(d.type).cls}">${docMeta(d.type).short}</span><a class="row-link" href="#/doc/${d.id}"><b>${esc(d.title)}</b></a>
            <div class="doc-snip">${esc(snips.get(d.id))}</div></td>
          <td>${d.status === "signed" ? '<span class="chip good">signed & locked</span>' : '<span class="chip warn">draft</span>'}${d.imported ? ' <span class="chip muted">imported</span>' : ""}</td>
          <td>${esc((S.getUser(d.createdBy) || {}).name || "—")}</td>
          <td class="num">${fmtDate(d.createdAt)}</td>
        </tr>`
      : docRow(d);
    return `<table class="list"><thead><tr><th>Document</th><th>Status</th><th>Therapist</th><th>Date</th></tr></thead>
      <tbody>${docs.map(row).join("")}</tbody></table>`;
  }

  // The picker that replaces auto-creating a draft: shows existing unsigned
  // drafts of the chosen type to resume, plus an explicit "start a new one".
  function draftPickerHtml(p, type) {
    const meta = docMeta(type);
    const label = NEWDOC_TYPES.find((t) => t.type === type).label.toLowerCase();
    const drafts = S.docsFor(p.id).filter((d) => d.type === type && d.status === "draft").slice().reverse();
    const rows = drafts.length ? drafts.map((d) => `
      <div class="draft-row">
        <div><span class="doc-tag ${meta.cls}">${meta.short}</span> <b>${esc(d.title)}</b>
          <small style="color:var(--muted)"> · started ${fmtDT(d.createdAt)}</small></div>
        <a class="btn small" href="#/doc/${d.id}">Resume</a>
      </div>`).join("") : `<div class="empty-state" style="padding:8px">No unsigned ${label} drafts in progress.</div>`;
    return `
      <div class="draft-picker-head">${esc(NEWDOC_TYPES.find((t) => t.type === type).label)} drafts in progress</div>
      ${rows}
      <div class="draft-picker-actions">
        <button class="btn small primary" data-startdoc="${type}">+ Start a new ${label}</button>
        <button class="btn small" data-closepicker>Cancel</button>
      </div>`;
  }

  /* ---------- Files tab ---------- */

  /* `capture="environment"` on the photo input opens the rear camera directly
     on a phone or tablet instead of the file picker, which is the whole point:
     a wound, a posture, a home setup — photographed and in the chart without
     going through the camera roll, where a patient's photograph would
     otherwise sit on somebody's personal device. On a desktop with no camera
     the attribute is ignored and the control is a second file picker, so it
     is safe to show everywhere rather than sniffing for a device. */
  function filesPanel(p) {
    return `
      <div class="card">
        <h2>Referrals, imaging & other files</h2>
        ${p.attachments.length ? `<table class="list"><tbody>${p.attachments.map((a) => `
          <tr><td><b>${esc(a.name)}</b>${a.size ? ` <small style="color:var(--muted)">(${fmtBytes(a.size)})</small>` : ""}<br><small style="color:var(--muted)">added ${fmtDT(a.uploadedAt)} by ${esc((S.getUser(a.uploadedBy) || {}).name || "—")}</small></td>
          <td style="text-align:right"><button class="btn small" data-dl-att="${esc(a.id)}">Download</button></td></tr>`).join("")}</tbody></table>`
          : `<div class="empty-state">No files yet — add the physician referral, X-rays, or other documents.</div>`}
        <div style="margin-top:10px; display:flex; gap:8px; align-items:center; flex-wrap:wrap">
          <label class="btn small" style="position:relative; overflow:hidden">
            Upload file<input id="fileUpload" type="file" style="position:absolute; inset:0; opacity:0; cursor:pointer" />
          </label>
          <label class="btn small" style="position:relative; overflow:hidden" title="Opens the camera on a phone or tablet — the photo goes straight into the chart, not into your camera roll">
            📷 Take a photo<input id="photoCapture" type="file" accept="image/*" capture="environment" style="position:absolute; inset:0; opacity:0; cursor:pointer" />
          </label>
          <small style="color:var(--muted)">Referrals, imaging & scans · up to 20 MB per file</small>
        </div>
        <p class="scan-elsewhere">Old paper records? <a href="#/scan">Scan them on the Scan tab</a> — they're read first and you choose the patient after.</p>
      </div>`;
  }

  /* ---------- Info tab ---------- */

  function infoPanel(p, user) {
    const au = p.authorization || {};
    return `
      <div class="cards-2">
        <div class="card">
          <h2>Personal information</h2>
          <table class="list"><tbody>
            <tr><td style="color:var(--muted)">Legal name</td><td>${esc(S.patientName(p))}</td></tr>
            <tr><td style="color:var(--muted)">Goes by</td><td>${esc((p.preferredName || "").trim() || "—")}</td></tr>
            <tr><td style="color:var(--muted)">Address</td><td>${esc(p.address || "—")}</td></tr>
            <tr><td style="color:var(--muted)">Phone</td><td class="num">${esc(p.phone)}</td></tr>
            <tr><td style="color:var(--muted)">Email</td><td>${esc(p.email || "—")}</td></tr>
            <tr><td style="color:var(--muted)">Referring physician</td><td>${esc(p.referringPhysician || "—")}</td></tr>
            <tr><td style="color:var(--muted)">Registered</td><td>${fmtDT(p.createdAt)} by ${esc((S.getUser(p.createdBy) || {}).name || "—")}</td></tr>
          </tbody></table>
        </div>
        <div class="card">
          <h2>Insurance / payment</h2>
          <table class="list"><tbody>
            <tr><td style="color:var(--muted)">Provider</td><td>${esc((p.insurance || {}).provider || "—")}</td></tr>
            <tr><td style="color:var(--muted)">Member ID</td><td class="num">${esc((p.insurance || {}).memberId || "—")}</td></tr>
            <tr><td style="color:var(--muted)">Notes</td><td>${esc((p.insurance || {}).notes || "—")}</td></tr>
            ${authInfoRows(p)}
            <tr><td style="color:var(--muted)">Guarantee letter</td><td class="num">${esc(au.guaranteeLetter || "—")}</td></tr>
            <tr><td style="color:var(--muted)">Documents submitted</td><td>${au.submittedOn ? esc(au.submittedOn) : "—"}</td></tr>
          </tbody></table>
          <div style="margin-top:10px">
            <button class="btn small" id="attendanceBtn" type="button" title="Every documented visit, formatted for the insurer">🖨 Attendance record</button>
          </div>
        </div>
        ${precautionsCard(p)}
        <div class="card">
          <h2>Emergency contact</h2>
          ${(p.emergencyContact || {}).name
            ? `<table class="list"><tbody>
                <tr><td style="color:var(--muted)">Name</td><td>${esc(p.emergencyContact.name)}</td></tr>
                <tr><td style="color:var(--muted)">Relationship</td><td>${esc(p.emergencyContact.relationship || "—")}</td></tr>
                <tr><td style="color:var(--muted)">Phone</td><td class="num">${esc(p.emergencyContact.phone || "—")}</td></tr>
              </tbody></table>`
            : `<div class="empty-state" style="padding:12px">No emergency contact on file.</div>`}
        </div>
      </div>
      ${doctorCommsCard(p, user)}`;
  }

  /* ---------- Doctor's communication log ----------

     The referring physician rings the front desk, or sends a note in with the
     patient: a new order, a lifted restriction, a change of frequency. It had
     nowhere to live except somebody's memory or the middle of a treatment
     note, where the next therapist would not find it.

     An ORDER stays outstanding until a clinician says they have acted on it,
     and shows on the chart's Needs-attention list until they do. That is the
     whole point of writing it down. */
  function doctorCommsCard(p, user) {
    const entries = S.doctorComms(p.id).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    const canLog = S.canAccessEmr(user);
    const canSign = S.canDocument(user);

    const rows = entries.map((e) => `
      <div class="dc-row ${e.kind === "order" && !e.acknowledged ? "open" : ""}">
        <div class="dc-main">
          <div class="dc-head">
            <span class="chip ${e.kind === "order" ? (e.acknowledged ? "good" : "warn") : "muted"}">${e.kind === "order" ? "Order" : "Note"}</span>
            <b>${esc(e.date)}</b>
            ${e.physician ? `<span style="color:var(--muted)">· ${esc(e.physician)}</span>` : ""}
            ${e.via ? `<span style="color:var(--muted)">· ${esc(e.via)}</span>` : ""}
          </div>
          <div class="dc-text">${esc(e.text)}</div>
          <div class="dc-foot">
            logged by ${esc((S.getUser(e.createdBy) || {}).name || "—")} ${fmtDT(e.createdAt)}
            ${e.acknowledged ? ` · <b>actioned</b> by ${esc((S.getUser(e.acknowledgedBy) || {}).name || "—")} ${fmtDT(e.acknowledgedAt)}` : ""}
          </div>
        </div>
        <div class="dc-actions">
          ${e.kind === "order" && !e.acknowledged && canSign
            ? `<button class="btn small primary" data-dcack="${esc(e.id)}">Mark actioned</button>` : ""}
          ${canSign ? `<button class="btn small" data-dcdel="${esc(e.id)}" title="Remove">✕</button>` : ""}
        </div>
      </div>`).join("");

    return `
      <div class="card" id="doctorCommsCard">
        <div class="ins-head"><h2>Doctor's communication</h2></div>
        <p style="font-size:12.5px; color:var(--muted); margin:0 0 10px">
          New orders and messages from the referring physician. An order stays on the chart's needs-attention list until a clinician marks it actioned.
        </p>
        <div class="dc-list">${rows || `<div class="empty-state" style="padding:12px">Nothing logged yet.</div>`}</div>
        ${canLog ? `<details class="dc-add">
          <summary>＋ Log a communication</summary>
          <div class="dc-add-body">
            <div class="field-row">
              <div class="field"><label>Date</label><input id="dc-date" type="date" max="${todayIso()}" value="${todayIso()}" /></div>
              <div class="field"><label>Kind</label><select id="dc-kind">
                <option value="order">New order — needs actioning</option>
                <option value="note">Note — for the record</option>
              </select></div>
            </div>
            <div class="field-row">
              <div class="field"><label>Physician</label><input id="dc-doc" value="${esc(p.referringPhysician || "")}" placeholder="Who it was from" /></div>
              <div class="field"><label>How it came in</label><input id="dc-via" placeholder="Phone, letter, with the patient…" /></div>
            </div>
            <div class="field"><label>What was said</label>
              <textarea id="dc-text" rows="3" placeholder="e.g. Cleared for overhead loading. Increase to 3x/week for 4 weeks."></textarea></div>
            <div style="display:flex; gap:8px; align-items:center">
              <button class="btn primary small" id="dc-save" type="button">Log it</button>
              <span class="outcome-err" id="dc-err"></span>
            </div>
          </div>
        </details>` : ""}
      </div>`;
  }

  /* Precautions are the one field on this tab that changes mid-episode — a
     surgeon lifts a weight-bearing restriction, a patient starts a new
     anticoagulant — so they are edited where they are read, rather than
     behind Edit info and a section chooser. Everything else on the tab is
     registration data that belongs in the focused windows. */
  function precautionsCard(p) {
    const text = S.patientPrecautions(p);
    return `
      <div class="card" id="precautionsCard">
        <div class="ins-head">
          <h2>Precautions</h2>
          <button class="btn small" id="precEdit" type="button">${text ? "Edit" : "Add"}</button>
        </div>
        <div id="precRead">
          ${text
            ? `<div class="precaution-box">⚠ ${esc(text)}</div>`
            : `<div class="empty-state" style="padding:12px">None recorded. If the patient has none, that's worth writing down explicitly.</div>`}
        </div>
        <div id="precEditor" hidden>
          <div class="field" style="margin-bottom:6px">
            <textarea id="ip-precautions" rows="4" placeholder="Allergies, weight-bearing status, fall risk, contraindicated modalities…">${esc(text)}</textarea>
            <div class="field-hint">Shows on the patient banner, on every screen in the chart.</div>
          </div>
          <div id="ip-warn"></div>
          <div class="error" id="ip-err" style="color:var(--danger); font-size:12.5px; min-height:16px"></div>
          <div style="display:flex; gap:8px">
            <button class="btn primary small" id="precSave" type="button">Save precautions</button>
            <button class="btn small" id="precCancel" type="button">Cancel</button>
          </div>
        </div>
      </div>`;
  }

  function bindInfo(p, user) {
    const att = document.getElementById("attendanceBtn");
    if (att) att.addEventListener("click", () => printAttendanceRecord(p));

    const reopen = () => renderShell(location.hash, patientView(user), user, bindPatient);
    const dcSave = document.getElementById("dc-save");
    if (dcSave) dcSave.addEventListener("click", () => {
      const g = (id) => (document.getElementById(id).value || "").trim();
      const res = S.addDoctorComm(p.id, {
        date: g("dc-date"), kind: g("dc-kind"), physician: g("dc-doc"),
        via: g("dc-via"), text: g("dc-text"),
      }, user);
      if (res.error) { document.getElementById("dc-err").textContent = res.error; return; }
      alertBanner(res.entry.kind === "order" ? "Order logged — it stays on the chart until it's actioned." : "Note logged.");
      reopen();
    });
    document.querySelectorAll("[data-dcack]").forEach((b) => b.addEventListener("click", () => {
      const res = S.acknowledgeDoctorComm(p.id, b.dataset.dcack, user);
      if (res.error) return alertBanner(res.error);
      reopen();
    }));
    document.querySelectorAll("[data-dcdel]").forEach((b) => b.addEventListener("click", () => {
      const res = S.deleteDoctorComm(p.id, b.dataset.dcdel, user);
      if (res.error) return alertBanner(res.error);
      reopen();
    }));

    const editBtn = document.getElementById("precEdit");
    if (!editBtn) return;
    const read = document.getElementById("precRead");
    const editor = document.getElementById("precEditor");
    const box = document.getElementById("ip-precautions");
    const errEl = document.getElementById("ip-err");
    const warnEl = document.getElementById("ip-warn");

    const show = (editing) => {
      read.hidden = editing;
      editor.hidden = !editing;
      editBtn.hidden = editing;
      if (editing) { box.focus(); box.selectionStart = box.value.length; }
    };
    editBtn.addEventListener("click", () => show(true));
    document.getElementById("precCancel").addEventListener("click", () => {
      box.value = S.patientPrecautions(p);
      errEl.textContent = ""; warnEl.innerHTML = "";
      show(false);
    });

    let acknowledged = false;
    box.addEventListener("input", () => { acknowledged = false; });

    document.getElementById("precSave").addEventListener("click", () => {
      /* Validate the whole patient so the length ceiling and the duplicate
         check behave exactly as they do in the edit window; only this one
         field is surfaced, so a record that predates a rule elsewhere can
         still have its precautions corrected. */
      const result = VD.validatePatient({ ...p, precautions: box.value }, {
        today: todayIso(),
        existingPatients: S.patients(),
        patientId: p.id,
      });
      const verdict = applyValidation(document.getElementById("precautionsCard"), result, PRECAUTIONS_IDS, {
        summaryEl: errEl,
        confirmEl: warnEl,
        warningsAcknowledged: acknowledged,
        saveLabel: "Save precautions",
      });
      if (verdict === "errors") return;
      if (verdict === "confirm") { acknowledged = true; return; }

      // `allergies: undefined` retires the pre-rename key — see doSave().
      S.updatePatient(p.id, { precautions: result.cleaned.precautions, allergies: undefined }, user.id);
      alertBanner("Precautions saved.");
      renderShell(location.hash, patientView(user), user, bindPatient);
    });
  }

  /* ---------- Attendance record ----------

     What an insurer asks for when it wants proof the visits it is being
     billed for happened: one line per documented visit, with the date, what
     was done, and who signed it. Built from the chart rather than typed, so
     it cannot disagree with the notes it summarises.

     Unsigned drafts are listed and marked as such rather than left out — a
     record that quietly omitted visits would understate the episode, and the
     clinic would rather see the gap than discover it at the claim. */
  function attendanceRows(p) {
    return S.docsFor(p.id)
      .slice()
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
      .map((d) => {
        const sig = d.signatures[0];
        const charges = S.visitCharges(d); // billed on Visit time, or an older note's own codes
        return {
          date: (d.date || d.createdAt).slice(0, 10),
          type: docMeta(d.type).label || d.type,
          therapist: sig ? sig.name : (S.getUser(d.createdBy) || {}).name || "—",
          license: sig ? sig.license || "" : ((S.getUser(d.createdBy) || {}).license || {}).number || "",
          signed: d.status === "signed",
          codes: charges.map((c) => `${c.code}${Number(c.units) > 1 ? ` ×${Number(c.units)}` : ""}`).join(", "),
        };
      });
  }

  function printAttendanceRecord(p) {
    const rows = attendanceRows(p);
    const au = p.authorization || {};
    const ins = p.insurance || {};
    const a = S.authStatus(p);
    const signed = rows.filter((r) => r.signed).length;
    const period = rows.length ? `${rows[0].date} to ${rows[rows.length - 1].date}` : "—";

    const html = `
<h1>${esc(S.currentClinicName())}</h1>
<div class="print-muted">Attendance record — printed ${fmtDT(new Date().toISOString())}</div>
<h2>Patient &amp; authorisation</h2>
<table>
  <tr><th>Patient</th><td>${esc(S.patientName(p))}</td><th>Date of birth</th><td>${esc(p.dob)} (age ${age(p.dob)})</td></tr>
  <tr><th>Insurer</th><td>${esc(ins.provider || "—")}</td><th>Member / policy ID</th><td>${esc(ins.memberId || "—")}</td></tr>
  <tr><th>Guarantee letter</th><td>${esc(au.guaranteeLetter || "—")}</td><th>Documents submitted</th><td>${esc(au.submittedOn || "—")}</td></tr>
  <tr><th>Authorisation reference</th><td>${esc(au.reference || "—")}</td><th>Authorisation expires</th><td>${esc(a.expiresOn || "—")}${a.expired ? " (expired)" : ""}</td></tr>
  <tr><th>Visits authorised</th><td>${a.hasAuth ? `${a.used} of ${a.authorized || "—"} used` : "None recorded"}
        <span class="print-muted">(treatment sessions)</span></td>
      <th>Referring physician</th><td>${esc(p.referringPhysician || "—")}</td></tr>
  ${/* Two counts sit side by side here meaning different things, and a
        claims clerk reconciling them deserves to be told which is which:
        the authorisation counts treatment sessions, this table counts every
        attendance — the evaluation and the discharge visit included. */""}
  <tr><th>Period covered</th><td>${esc(period)}</td>
      <th>Attendances listed</th><td>${rows.length}${signed < rows.length ? ` (${signed} signed, ${rows.length - signed} still draft)` : ""}
        <span class="print-muted">(every documented visit, evaluation and discharge included)</span></td></tr>
</table>
<h2>Visits attended</h2>
${rows.length ? `<table>
  <tr><th>#</th><th>Date</th><th>Service</th><th>Codes</th><th>Therapist</th><th>License</th><th>Status</th></tr>
  ${rows.map((r, i) => `<tr>
    <td>${i + 1}</td><td>${esc(r.date)}</td><td>${esc(r.type)}</td><td>${esc(r.codes || "—")}</td>
    <td>${esc(r.therapist)}</td><td>${esc(r.license || "—")}</td>
    <td>${r.signed ? "Signed" : "Draft — not yet signed"}</td></tr>`).join("")}
</table>` : `<p class="print-muted">No visits documented for this patient yet.</p>`}
<p class="print-muted">Every line above is taken from a document in this patient's chart. Nothing on this page is entered by hand.</p>
<div class="sig-line" style="margin-top:28px">Certified by: ______________________________  &nbsp;&nbsp; License no.: ________________  &nbsp;&nbsp; Date: ____________</div>`;

    S.audit(S.currentUser().id, "attendance-printed", `${S.patientName(p)} — ${rows.length} visit(s)`);
    printHTML(html);
  }

  /* Authorisation is only meaningful next to what's been used, so the two are
     always shown together rather than as a static number on a form. */
  function authInfoRows(p) {
    const a = S.authStatus(p);
    if (!a.hasAuth) return `<tr><td style="color:var(--muted)">Visit authorisation</td><td>None recorded</td></tr>`;
    return `
      <tr><td style="color:var(--muted)">Visits authorised</td><td>
        <span class="num">${a.used} of ${a.authorized || "—"} used</span>
        ${a.exhausted ? '<span class="chip bad">exhausted</span>' : a.low ? `<span class="chip warn">${a.remaining} left</span>` : ""}
      </td></tr>
      <tr><td style="color:var(--muted)">Authorisation expires</td><td>
        ${a.expiresOn ? esc(a.expiresOn) : "—"} ${a.expired ? '<span class="chip bad">expired</span>' : ""}
      </td></tr>
      ${a.reference ? `<tr><td style="color:var(--muted)">Reference</td><td class="num">${esc(a.reference)}</td></tr>` : ""}`;
  }

  /* ---------- Schedule tab: bulk booking + upcoming visits ---------- */

  // Clock labels for the time <select>, generated from the facility's hours.
  function bulkTimeOptions() {
    const s = S.settings();
    const opts = [];
    for (let m = s.dayStartHour * 60; m < s.dayEndHour * 60; m += s.slotMinutes) {
      const hh = Math.floor(m / 60), mm = m % 60;
      const value = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
      const label = fmtTime(new Date(2000, 0, 1, hh, mm).toISOString());
      opts.push(`<option value="${value}"${hh === s.dayStartHour && mm === 0 ? " selected" : ""}>${label}</option>`);
    }
    return opts.join("");
  }

  // From a start date + chosen weekdays + time, produce `count` ISO slot times,
  // skipping days the facility is closed. Deterministic, so preview == confirm.
  function generateSeries({ startIso, weekdays, time, count }) {
    const [hh, mm] = time.split(":").map(Number);
    const workDays = S.settings().workDays;
    const starts = [];
    const d = new Date(startIso + "T00:00:00");
    let guard = 0;
    while (starts.length < count && guard < 730) {
      guard++;
      const dow = d.getDay();
      if (weekdays.includes(dow) && workDays.includes(dow)) {
        const slot = new Date(d); slot.setHours(hh, mm, 0, 0);
        starts.push(slot.toISOString());
      }
      d.setDate(d.getDate() + 1);
    }
    return starts;
  }

  function schedulePanel(p, user) {
    const ths = therapists();
    const dow = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
    const defaults = [1, 3, 5]; // Mon/Wed/Fri
    const upcoming = S.appointments()
      .filter((a) => a.patientId === p.id && a.status === "booked" && a.start >= new Date(new Date().setHours(0, 0, 0, 0)).toISOString())
      .sort((a, b) => (a.start < b.start ? -1 : 1));

    const canEdit = S.canEditSchedule(user);
    const form = !canEdit ? `
      <div class="bulk-actions"><button class="btn primary" id="bkRequest" type="button">Request a booking</button>
      <span class="hint">The admin or front desk books it and you'll see their answer on the calendar.</span></div>`
      : ths.length ? `
      <div class="bulk-form">
        <div class="field"><label>Therapist</label><select id="bkTherapist">${ths.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select></div>
        <div class="field"><label>Start date</label><input type="date" id="bkStart" value="${todayIso()}" /></div>
        <div class="field"><label>Time</label><select id="bkTime">${bulkTimeOptions()}</select></div>
        <div class="field"><label>Number of visits</label><input type="number" id="bkCount" min="1" max="60" value="12" /></div>
        <div class="field bulk-days"><label>Days of week</label>
          <div class="dow-picker">${dow.map(([v, l]) => `<label class="dow"><input type="checkbox" value="${v}" ${defaults.includes(v) ? "checked" : ""} />${l}</label>`).join("")}</div>
        </div>
        <div class="field"><label>Note (optional)</label><input id="bkNote" placeholder="e.g. Post-op ROM course" /></div>
        <div class="bulk-actions"><button class="btn primary" id="bkPreviewBtn">Preview schedule</button></div>
      </div>
      <div id="bulkPreview"></div>`
      : `<div class="banner warn">No active licensed therapists to schedule — update staff licenses in Facility Admin.</div>`;

    return `
      <div class="card sched-card sched-book">
        <div class="sched-cardhead"><span class="sched-ico">🗓️</span>
          <div><h2>${canEdit ? "Schedule recurring visits" : "Ask for visits"}</h2>
          <p class="sched-cardsub">${canEdit ? "Generate a recurring schedule in one step — preview every visit (and any conflicts) before it's booked. Each visit gets the usual automatic reminders." : "Only the admin or front desk changes the schedule. Send them a request for a time, and add any details — e.g. a course of 12 visits."}</p></div>
        </div>
        ${form}
      </div>
      <div class="card sched-card sched-upcoming">
        <div class="sched-cardhead"><span class="sched-ico">📆</span>
          <div><h2>Upcoming visits</h2><p class="sched-cardsub">Booked and on the calendar${upcoming.length ? ` · ${upcoming.length}` : ""}.</p></div>
        </div>
        ${upcoming.length ? `<div class="table-scroll"><table class="list"><thead><tr><th>When</th><th>Therapist</th><th>Note</th><th></th></tr></thead><tbody>
          ${upcoming.map((a) => `<tr><td class="num">${fmtDT(a.start)}</td><td>${esc((S.getUser(a.therapistId) || {}).name || "—")}</td><td>${esc(a.note || "")}</td>
            <td style="text-align:right">${canEdit ? `<button class="btn small" data-cancelappt="${a.id}">Cancel</button>` : `<button class="btn small" data-reqappt="${a.id}">Request change</button>`}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="empty-state">No upcoming visits booked.</div>`}
      </div>
      <div class="card sched-card sched-history">
        <div class="sched-cardhead"><span class="sched-ico">🧾</span>
          <div><h2>Visit history</h2><p class="sched-cardsub">What's been documented and booked so far.</p></div>
        </div>
        <table class="list"><tbody>
          <tr><td>Daily visits documented</td><td class="num">${S.visitCount(p.id)}</td></tr>
          <tr><td>Upcoming bookings</td><td class="num">${upcoming.length}</td></tr>
        </tbody></table>
      </div>`;
  }

  function readBulkForm() {
    const therapistId = document.getElementById("bkTherapist").value;
    const startIso = document.getElementById("bkStart").value;
    const time = document.getElementById("bkTime").value;
    const count = Math.max(1, Math.min(60, parseInt(document.getElementById("bkCount").value, 10) || 0));
    const weekdays = Array.from(document.querySelectorAll(".dow-picker input:checked")).map((c) => Number(c.value));
    const note = (document.getElementById("bkNote") || {}).value || "";
    return { therapistId, startIso, time, count, weekdays, note };
  }

  function renderBulkPreview(p, user) {
    const wrap = document.getElementById("bulkPreview");
    if (!wrap) return;
    const f = readBulkForm();
    if (!f.startIso) { wrap.innerHTML = `<div class="banner warn">Pick a start date.</div>`; return; }
    if (!f.weekdays.length) { wrap.innerHTML = `<div class="banner warn">Pick at least one day of the week.</div>`; return; }

    const starts = generateSeries({ startIso: f.startIso, weekdays: f.weekdays, time: f.time, count: f.count });
    const existing = S.appointments().filter((a) => a.status !== "cancelled" && a.therapistId === f.therapistId);
    const rows = starts.map((s) => ({ start: s, clash: existing.some((a) => a.start === s) }));
    const bookable = rows.filter((r) => !r.clash).length;

    wrap.innerHTML = `
      <div class="bulk-preview">
        <div class="bulk-preview-head">${bookable} visit${bookable === 1 ? "" : "s"} will be booked${rows.length - bookable ? ` · ${rows.length - bookable} skipped (conflict)` : ""}</div>
        <div class="table-scroll" style="max-height:260px; overflow:auto"><table class="list"><tbody>
          ${rows.map((r) => `<tr><td class="num">${fmtDT(r.start)}</td><td style="text-align:right">${r.clash ? '<span class="chip bad">conflict — skipped</span>' : '<span class="chip good">available</span>'}</td></tr>`).join("")}
        </tbody></table></div>
        <div class="bulk-actions">
          <button class="btn primary" id="bkConfirmBtn" ${bookable ? "" : "disabled"}>Book ${bookable} visit${bookable === 1 ? "" : "s"}</button>
          <button class="btn" id="bkCancelPreview">Cancel</button>
        </div>
      </div>`;

    document.getElementById("bkCancelPreview").addEventListener("click", () => { wrap.innerHTML = ""; });
    document.getElementById("bkConfirmBtn").addEventListener("click", () => {
      const res = S.bookSeries({ patientId: p.id, therapistId: f.therapistId, starts, note: f.note }, user);
      const msg = `${res.booked.length} visit${res.booked.length === 1 ? "" : "s"} booked${res.skipped.length ? `, ${res.skipped.length} skipped for conflicts` : ""}.`;
      alertBanner(msg);
      renderShell(location.hash, patientView(user), user, bindPatient);
    });
  }

  /* ---------- patient bindings ---------- */

  function bindPatient(user) {
    bindRowLinks();
    const p = S.getPatient(currentPatientId());
    if (!p) return;

    // tab switching
    document.querySelectorAll("[data-ptab]").forEach((b) =>
      b.addEventListener("click", () => {
        patientTab = b.dataset.ptab;
        renderShell(location.hash, patientView(user), user, bindPatient);
      }));
    // "needs attention" jump-to-tab actions (may also set a document filter)
    document.querySelectorAll("[data-goto-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        patientTab = b.dataset.gotoTab;
        if (b.dataset.gotoStatus) docFilter.status = b.dataset.gotoStatus;
        renderShell(location.hash, patientView(user), user, bindPatient);
      }));

    const pr = document.getElementById("printChartBtn");
    if (pr) pr.addEventListener("click", () => printPatientChart(p));

    const ei = document.getElementById("editInfoBtn");
    if (ei) ei.addEventListener("click", () => openEditChooser(p, user));

    if (patientTab === "overview") { bindOverviewActions(p, user); mountAiReview(p, user); }
    if (patientTab === "documents") { bindNewDoc(p, user); bindDocFilters(p, user); }
    if (patientTab === "files") bindFiles(p, user);
    if (patientTab === "info") bindInfo(p, user);
    if (patientTab === "schedule") bindSchedule(p, user);
  }

  function startNote(patientId, type, user) {
    const res = S.createDoc(patientId, type, user);
    if (res.error) return alertBanner(res.error);
    // watch this fresh draft so it self-discards if backed out untouched
    pristineDraft = { id: res.doc.id, snapshot: JSON.stringify(res.doc.data) };
    location.hash = `#/doc/${res.doc.id}`;
  }

  function bindNewDoc(p, user) {
    const picker = document.getElementById("newdocPicker");
    if (!picker) return;
    let openType = null;
    const closePicker = () => { picker.hidden = true; picker.innerHTML = ""; openType = null; document.querySelectorAll("[data-newdoc-type]").forEach((b) => b.classList.remove("active")); };
    const wirePicker = () => {
      const start = picker.querySelector("[data-startdoc]");
      if (start) start.addEventListener("click", () => startNote(p.id, start.dataset.startdoc, user));
      const close = picker.querySelector("[data-closepicker]");
      if (close) close.addEventListener("click", closePicker);
      bindRowLinks();
    };
    document.querySelectorAll("[data-newdoc-type]").forEach((b) =>
      b.addEventListener("click", () => {
        const type = b.dataset.newdocType;
        if (openType === type) return closePicker();
        openType = type;
        document.querySelectorAll("[data-newdoc-type]").forEach((x) => x.classList.toggle("active", x === b));
        picker.innerHTML = draftPickerHtml(p, type);
        picker.hidden = false;
        wirePicker();
      }));
  }

  /* Shrink a camera capture before it is stored.

     A phone photograph is 3-5 MB straight off the sensor, and the sizes that
     matters at are not obvious:

       - OFFLINE, an attachment is held as a data URL inside the synced state,
         and anything over ~2 MB is refused outright (see sync.storeBytes). A
         home visit is exactly where the camera is most useful and exactly
         where the upload has nowhere to go, so an un-shrunk photo fails in
         the one place the feature was added for.
       - ONLINE it uploads fine and then every device pulls it.

     1600px on the long edge at JPEG 0.8 is a wound, a posture or a home
     setup at diagnostic quality for roughly 200-400 KB. Anything the browser
     cannot decode is passed through untouched rather than dropped — an
     unshrunk photo is worth more than no photo. */
  const PHOTO_MAX_EDGE = 1600;
  const PHOTO_QUALITY = 0.8;

  async function shrinkPhoto(file) {
    if (!/^image\//i.test(file.type) || /svg/i.test(file.type)) return file;
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
      // already small enough, and re-encoding would only lose quality
      if (scale === 1 && file.size <= 1.5 * 1024 * 1024) { bitmap.close(); return file; }
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", PHOTO_QUALITY));
      if (!blob || blob.size >= file.size) return file;   // no gain; keep the original
      return new File([blob], file.name, { type: "image/jpeg", lastModified: file.lastModified });
    } catch (e) {
      console.error("[photo] could not resize, storing as taken:", e);
      return file;
    }
  }

  /* "2026-09-04 1432" — sortable, and readable in a list of attachments. */
  function photoStamp(now) {
    const d = now || new Date();
    return `${localIso(d)} ${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function bindDocFilters(p, user) {
    /* Also run once against the markup the view arrived with: the Deleted
       filter survives a tab switch, so the list can already be on screen
       before any filter chip is pressed. */
    const wireRestore = () => {
      document.querySelectorAll("[data-restore-doc]").forEach((b) => b.addEventListener("click", () => {
        const r = S.restoreDoc(b.dataset.restoreDoc, user);
        if (r && r.error) { alertBanner(r.error); return; }
        renderShell(location.hash, patientView(user), user, bindPatient);
      }));
    };
    wireRestore();
    const refresh = () => {
      const w = document.getElementById("docListWrap");
      if (!w) return;
      w.innerHTML = docListHtml(p);
      bindRowLinks();
      wireRestore();
    };
    document.querySelectorAll("[data-ftype]").forEach((b) =>
      b.addEventListener("click", () => {
        docFilter.type = b.dataset.ftype;
        document.querySelectorAll("[data-ftype]").forEach((x) => x.classList.toggle("on", x.dataset.ftype === docFilter.type));
        refresh();
      }));
    document.querySelectorAll("[data-fstatus]").forEach((b) =>
      b.addEventListener("click", () => {
        docFilter.status = b.dataset.fstatus;
        document.querySelectorAll("[data-fstatus]").forEach((x) => x.classList.toggle("on", x.dataset.fstatus === docFilter.status));
        refresh();
      }));
    const fq = document.getElementById("fQuery"), from = document.getElementById("fFrom"), to = document.getElementById("fTo"), clr = document.getElementById("fClear");
    if (fq) fq.addEventListener("input", () => { docFilter.q = fq.value; refresh(); });
    if (from) from.addEventListener("change", () => { docFilter.from = from.value; refresh(); });
    if (to) to.addEventListener("change", () => { docFilter.to = to.value; refresh(); });
    if (clr) clr.addEventListener("click", () => {
      docFilter.type = "all"; docFilter.status = "all"; docFilter.from = ""; docFilter.to = ""; docFilter.q = "";
      renderShell(location.hash, patientView(user), user, bindPatient);
    });
  }

  /* One upload path. The camera button, the file picker and a saved scan
     differ only in what the browser puts in front of the user; everything
     after the bytes arrive is identical, so a photo is an attachment like any
     other. */
  function attachmentUploader(p, user) {
    return async (f, rename) => {
      if (!f) return;
      if (f.size > 20 * 1024 * 1024) return alertBanner("File is too large (limit 20 MB).");
      try {
        // bytes go to storage (GCS/local); only a small reference is kept on the patient
        const ref = await window.TheraSync.uploadFile(f);
        // re-fetch: a background sync pull during the upload swaps the state
        // object, and a push to the stale copy would be silently lost
        const cur = S.getPatient(p.id) || p;
        (cur.attachments || (cur.attachments = [])).push({
          id: S.uid("a"), name: rename || f.name, type: f.type, size: f.size,
          ...ref, uploadedBy: user.id, uploadedAt: new Date().toISOString(),
        });
        S.save();
        S.audit(user.id, "attachment-added", `${rename || f.name} → ${S.patientName(cur)}`);
        render();
        return true;
      } catch (e) { alertBanner(e.message || "Upload failed."); return false; }
    };
  }

  function bindFiles(p, user) {
    const upload = attachmentUploader(p, user);
    const up = document.getElementById("fileUpload");
    if (up) up.addEventListener("change", () => upload(up.files[0]));

    const cam = document.getElementById("photoCapture");
    if (cam) cam.addEventListener("change", () => {
      const f = cam.files[0];
      if (!f) return;
      /* A camera capture arrives called "image.jpg", or on some Androids with
         no useful name at all. Three of those in a chart is a chart nobody can
         read, so it is named for the moment it was taken before it is stored. */
      /* Named from what actually comes back, not from what we hoped: a
         capture the browser could not decode is stored as taken, and calling
         a PNG ".jpg" would put a wrong file name in the chart. */
      shrinkPhoto(f).then((small) =>
        upload(small, `Photo ${photoStamp()}${/jpe?g/i.test(small.type) ? ".jpg" : (small.name.match(/\.[a-z0-9]+$/i) || [".jpg"])[0]}`));
      cam.value = ""; // so the same camera button works twice running
    });
    document.querySelectorAll("[data-dl-att]").forEach((b) =>
      b.addEventListener("click", async () => {
        const att = (p.attachments || []).find((a) => a.id === b.dataset.dlAtt);
        if (!att) return;
        try { await window.TheraSync.downloadFile(att); }
        catch (e) { alertBanner(e.message || "Download failed."); }
      })
    );
  }

  function bindSchedule(p, user) {
    const redraw = () => renderShell(location.hash, patientView(user), user, bindPatient);
    const prev = document.getElementById("bkPreviewBtn");
    if (prev) prev.addEventListener("click", () => renderBulkPreview(p, user));
    const ask = document.getElementById("bkRequest");
    if (ask) ask.addEventListener("click", () => scheduleRequestModal(user, { kind: "book", patientId: p.id }, redraw));
    document.querySelectorAll("[data-reqappt]").forEach((b) => b.addEventListener("click", () => {
      const a = S.appointments().find((x) => x.id === b.dataset.reqappt);
      if (a) scheduleRequestModal(user, { kind: "move", apptId: a.id, date: localIso(new Date(a.start)), time: hhmm(a.start) }, redraw);
    }));
    document.querySelectorAll("[data-cancelappt]").forEach((b) =>
      b.addEventListener("click", () => {
        const res = S.cancelAppointment(b.dataset.cancelappt, user);
        if (res.error) return alertBanner(res.error);
        renderShell(location.hash, patientView(user), user, bindPatient);
      }));
  }

  function alertBanner(msg) {
    const m = showModal(`<h2>Notice</h2><p style="font-size:14px">${esc(msg)}</p>
      <div class="modal-actions"><button class="btn primary" id="okBtn">OK</button></div>`);
    m.querySelector("#okBtn").addEventListener("click", closeModal);
  }

  /* ========== Import visit history from a scanned document (PDF) ==========
     Gemini reads the scan into one structured entry per visit; the user
     reviews and edits everything before any document is created. Imported
     documents are dated with their original visit date and locked, with the
     importing clinician's attestation. */

  // Vercel serverless caps request bodies at ~4.5 MB; the clinic server allows 8 MB
  function importLimitMb() {
    return (window.TheraSync || {}).mode === "server" ? 8 : 3;
  }

  /* ========== Scan tab: scan → read → choose the patient → file ==========
     Paper is scanned FIRST and filed after. Whoever is at the scanner picks up
     a page of a chart, not a patient: the document is photographed page by
     page (or a scanned PDF is uploaded), read by the AI — what it is, whose
     name and birth date are on it, any past visits — and only then does the
     person choose which patient it belongs to, from suggested matches, a
     search, or a new patient made from what was read.

     Each photo is cleaned up on the device (TheraScan.enhancePage) and the
     pages are joined into ONE PDF (TheraScan.buildPdf). Nothing leaves the
     device until Read is pressed. The job lives here, in memory, so leaving
     the tab and coming back keeps the pages; it is dropped on sign-out and
     never belongs to a different user. */

  const SCAN_DB = "therachart-scans";
  function scanIdb() {
    return new Promise((resolve) => {
      let req;
      try { req = indexedDB.open(SCAN_DB, 1); } catch (_) { return resolve(null); }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("pages")) db.createObjectStore("pages", { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  }
  const scanTx = async (mode, fn) => {
    const db = await scanIdb();
    if (!db) return null;
    return new Promise((resolve) => {
      let out = null;
      const end = (v) => { db.close(); resolve(v); };
      const tx = db.transaction("pages", mode);
      out = fn(tx.objectStore("pages"));
      tx.oncomplete = () => end(out ? out.result : null);
      // a full disk aborts rather than errors; either way nothing was changed
      tx.onabort = () => end(null);
    });
  };
  /* One at a time, in the order asked for, each a single all-or-nothing
     transaction. These are patient records: a slow save finishing after the
     pages were discarded, filed or signed out of must not bring them back. */
  let scanWork = Promise.resolve();
  const inScanOrder = (fn) => (scanWork = scanWork.then(fn, fn));
  const replaceSaved = (userId, rows) => scanTx("readwrite", (st) => {
    const all = st.getAll();
    all.onsuccess = () => {
      for (const r of all.result) if (!userId || r.userId === userId) st.delete(r.id);
      for (const r of rows) st.put(r);
    };
    return null;
  });
  const savedScans = {
    saveJob: (j) => inScanOrder(() => {
      if (scanJob !== j || j.pdf) return null; // dropped while this waited its turn
      return replaceSaved(j.userId, j.pages.filter((p) => p && p.blob && p.bytes)
        .map((p, i) => ({ id: p.id, userId: j.userId, order: i, blob: p.blob, at: Date.now() })));
    }),
    loadUser: (userId) => inScanOrder(async () => {
      const all = await scanTx("readonly", (st) => st.getAll());
      return (all || []).filter((r) => r.userId === userId).sort((a, b) => (a.order || 0) - (b.order || 0));
    }),
    clearUser: (userId) => inScanOrder(() => replaceSaved(userId, [])),
  };

  let scanJob = null;
  const newScanJob = (user) => ({
    userId: user.id, step: "capture", pages: [], pdf: null, queue: Promise.resolve(),
    file: null, b64: null, result: null, readError: null, chosenId: null, query: "", hydrated: false,
  });
  function dropScanJob(keepSaved) {
    const uid = scanJob && scanJob.userId;
    if (scanJob) scanJob.pages.forEach((x) => x.url && URL.revokeObjectURL(x.url));
    scanJob = null;
    if (!keepSaved) savedScans.clearUser(uid || null);
  }
  function persistScanPages(j) {
    if (!j || scanJob !== j || j.pdf) return;
    savedScans.saveJob(j);
  }

  const SCAN_KINDS = {
    "therapy-notes": "Therapy notes", referral: "Referral", imaging: "Imaging report", lab: "Lab result",
    intake: "Intake form", consent: "Consent form", insurance: "Insurance / HMO", other: "Other document",
  };

  function scanView(user) {
    if (!scanJob || scanJob.userId !== user.id) { dropScanJob(true); scanJob = newScanJob(user); }
    const j = scanJob;
    if (!j.hydrated && !j.pages.length && !j.pdf && j.step === "capture") {
      j.hydrated = true;
      savedScans.loadUser(user.id).then(async (rows) => {
        if (scanJob !== j || j.pages.length || j.pdf || !rows.length) return;
        const back = [];
        for (const r of rows) {
          if (!r.blob) continue;
          /* The saved image is the finished one, already turned the right way
             up, so it starts again from 0: reapplying the old angle on the next
             Rotate would turn it twice. */
          back.push({ id: r.id, file: r.blob, rotate: 0, busy: false, blob: r.blob, bytes: new Uint8Array(await r.blob.arrayBuffer()) });
        }
        // reading them took a moment: the scan may have been dropped or moved on
        if (scanJob !== j || j.pdf || j.step !== "capture") return;
        back.forEach((p) => { p.url = URL.createObjectURL(p.blob); });
        const added = j.pages.length;
        j.pages.unshift(...back);
        if (added) persistScanPages(j);
        if (back.length) {
          showToast(`Restored ${back.length} scanned page${back.length === 1 ? "" : "s"} from earlier.`);
          if (j.draw) j.draw(); else redrawScan(user);
        }
      });
    }
    const steps = [["capture", "Scan"], ["reading", "Read"], ["file", "File"]];
    const at = steps.findIndex(([k]) => k === j.step);
    const stepper = `<ol class="scan-steps" aria-label="Steps">${steps.map(([k, label], i) =>
      `<li class="${i < at ? "done" : i === at ? "now" : ""}"${i === at ? ' aria-current="step"' : ""}><span>${i + 1}</span>${label}</li>`).join("")}</ol>`;
    let body = "";
    if (j.step === "capture") body = scanCaptureHtml(user);
    else if (j.step === "reading") body = `
      <h1 class="scan-h1">Reading the document…</h1>
      <p class="scan-intro">The AI is working out what this is, whose name and birth date are on it, and any past visits in it. You choose the patient next.</p>
      <div class="empty-state scan-working">Working… long handwritten scans can take a minute.</div>`;
    else body = scanFileHtml(user);
    return `<div class="scan-page">${stepper}<div class="card scan-card">${body}</div></div>`;
  }

  function scanCaptureHtml(user) {
    const j = scanJob;
    return `
      <div class="scan-head"><h1 class="scan-h1">Scan documents</h1>
        <button class="btn small" type="button" id="scanReset">Start over</button></div>
      <p class="scan-intro">Photograph a paper record page by page — or upload a PDF from a scanner. It's read first; you choose the patient after.<span class="scan-intro-more"> Photos are cleaned up to high-contrast grayscale on this device, and nothing is sent anywhere until you press Read.</span></p>
      ${j.pdf ? `<div class="scan-pdf"><span class="scan-pdf-ico" aria-hidden="true">📄</span><div><b>${esc(j.pdf.name)}</b><small>${fmtBytes(j.pdf.size)} · uploaded PDF</small></div>
          <button class="btn small" type="button" id="scanPdfDrop">Remove</button></div>`
        : `<div id="scanGrid" class="scan-grid" aria-live="polite"></div>`}
      <div class="scan-foot">
        <div class="scan-add">
          <label class="btn ${j.pdf ? "" : "primary"}">📷 Add page<input id="scanCam" type="file" accept="image/*" capture="environment" /></label>
          <label class="btn">🖼 Photos<input id="scanPick" type="file" accept="image/*" multiple /></label>
          <label class="btn">📄 PDF<input id="scanPdf" type="file" accept="application/pdf" /></label>
        </div>
        <div id="scanMeta" class="scan-meta"></div>
        <div class="scan-actions">
          ${scanCanRead(user) ? `<button class="btn" type="button" id="scanSkip" title="Choose the patient and save the file without the AI reading it">Skip reading</button>
            <button class="btn primary" type="button" id="scanRead">Read it ✦</button>`
            : `<button class="btn primary" type="button" id="scanSkip">Next: choose patient</button>`}
        </div>
      </div>`;
  }

  // Reading needs Gemini itself — there is no local fallback for a document.
  // `sync.ai` is present even when the server has no model, so ask what it has.
  const scanCanRead = (user) => {
    const ai = (window.TheraSync || {}).ai;
    return S.canDocument(user) && !!ai && ai.assistant !== "unavailable";
  };
  const scanReady = () => scanJob.pages.filter((x) => x.bytes);
  const scanBytes = () => scanJob.pdf ? scanJob.pdf.size : scanReady().reduce((a, x) => a + x.bytes.length, 0);

  function bindScan(user) {
    const j = scanJob;
    if (j.step === "capture") return bindScanCapture(user);
    if (j.step === "reading") return; // the read in flight redraws when it lands
    bindScanFile(user);
  }
  const redrawScan = (user) => {
    if (routeOf(location.hash) === "scan") renderShell(location.hash, scanView(user), user, bindScan);
  };

  function bindScanCapture(user) {
    const j = scanJob;
    const T = window.TheraScan;
    const limit = importLimitMb() * 1024 * 1024;
    const grid = document.getElementById("scanGrid");
    const meta = document.getElementById("scanMeta");
    const readBtn = document.getElementById("scanRead");
    const skipBtn = document.getElementById("scanSkip");

    function draw() {
      if (!meta || !meta.isConnected) return;
      const pages = j.pages;
      if (grid) {
        grid.innerHTML = pages.length ? pages.map((pg, i) => `
          <figure class="scan-tile${pg.error ? " bad" : ""}">
            <div class="scan-thumb">${pg.url ? `<img src="${pg.url}" alt="Page ${i + 1}" />` : `<span>${pg.error ? "Couldn't read this photo" : "Cleaning up…"}</span>`}
              <b class="scan-num" aria-hidden="true">${i + 1}</b>
              <button class="btn small scan-del" type="button" data-scan-del="${pg.id}" aria-label="Remove page ${i + 1}" title="Remove">✕</button></div>
            <figcaption>
              <button class="btn small" type="button" data-scan-rot="${pg.id}" aria-label="Rotate page ${i + 1}" title="Rotate" ${pg.busy ? "disabled" : ""}>↻</button>
              <button class="btn small" type="button" data-scan-mv="${pg.id}:-1" aria-label="Move page ${i + 1} earlier" title="Earlier" ${i === 0 ? "disabled" : ""}>←</button>
              <button class="btn small" type="button" data-scan-mv="${pg.id}:1" aria-label="Move page ${i + 1} later" title="Later" ${i === pages.length - 1 ? "disabled" : ""}>→</button>
            </figcaption>
          </figure>`).join("")
          : `<div class="empty-state">No pages yet — tap <b>Add page</b> to photograph the first one.</div>`;
        grid.querySelectorAll("[data-scan-rot]").forEach((b) => b.addEventListener("click", () => {
          const pg = j.pages.find((x) => x.id === b.dataset.scanRot);
          if (pg) { pg.rotate = (pg.rotate + 1) % 4; process(pg); }
        }));
        grid.querySelectorAll("[data-scan-mv]").forEach((b) => b.addEventListener("click", () => {
          const [id, d] = b.dataset.scanMv.split(":");
          const i = j.pages.findIndex((x) => x.id === id), k = i + Number(d);
          if (i < 0 || k < 0 || k >= j.pages.length) return;
          [j.pages[i], j.pages[k]] = [j.pages[k], j.pages[i]];
          persistScanPages(j);
          draw();
        }));
        grid.querySelectorAll("[data-scan-del]").forEach((b) => b.addEventListener("click", () => {
          const i = j.pages.findIndex((x) => x.id === b.dataset.scanDel);
          if (i < 0) return;
          if (j.pages[i].url) URL.revokeObjectURL(j.pages[i].url);
          j.pages.splice(i, 1);
          persistScanPages(j);
          draw();
        }));
      }
      const busy = pages.some((x) => x.busy);
      const bad = pages.filter((x) => x.error).length;
      const n = j.pdf ? 0 : scanReady().length;
      const size = scanBytes();
      const over = size > limit;
      const empty = !j.pdf && !n;
      meta.innerHTML = j.pdf ? "" : (pages.length
        ? `${n} page${n === 1 ? "" : "s"} · ${fmtBytes(size)}${busy ? " · still cleaning up…" : ""}` +
          (bad ? ` · <span class="warn-text">${bad} photo${bad === 1 ? "" : "s"} couldn't be read — remove ${bad === 1 ? "it" : "them"} or try again</span>` : "")
        : "") +
        (over ? `<span class="warn-text">${j.pdf ? "This PDF is" : "That's"} too big for the AI to read in one go (limit ${importLimitMb()} MB). ${j.pdf ? "Split it into smaller PDFs," : "Read these, then scan the rest as a second document,"} or skip reading and just file it.</span>` : "");
      if (readBtn) readBtn.disabled = busy || empty || over;
      if (skipBtn) skipBtn.disabled = busy || empty || size > 20 * 1024 * 1024;
    }

    // one page at a time: a phone holding several full-size camera frames
    // decoded at once is how a tab gets killed mid-scan
    function process(pg) {
      pg.busy = true; pg.started = true; pg.error = null;
      draw();
      j.queue = j.queue.then(async () => {
        if (!j.pages.includes(pg)) return;
        try {
          const out = await T.enhancePage(pg.file, { rotate: pg.rotate });
          if (pg.url) URL.revokeObjectURL(pg.url);
          Object.assign(pg, { blob: out.blob, bytes: out.bytes, url: URL.createObjectURL(out.blob) });
          persistScanPages(j);
        } catch (e) {
          console.error("[scan] page failed:", e);
          pg.error = e.message || "unreadable"; pg.bytes = null;
        }
        pg.busy = false;
        j.draw(); // whichever screen is up now — the tab may have been redrawn since
      });
    }
    j.draw = draw;

    const addPhotos = (files) => {
      const imgs = [...(files || [])].filter((f) => /^image\//i.test(f.type));
      if (!imgs.length) return;
      j.pdf = null;
      const added = imgs.map((f) => ({ id: S.uid("pg"), file: f, rotate: 0, busy: true }));
      j.pages.push(...added);
      if (!grid) return redrawScan(user); // was showing a PDF: bring the grid back, which starts them
      added.forEach(process);
    };
    // pages added while the grid wasn't on screen start here
    j.pages.filter((x) => x.busy && !x.started).forEach(process);

    const cam = document.getElementById("scanCam"), pick = document.getElementById("scanPick"), pdf = document.getElementById("scanPdf");
    cam.addEventListener("change", () => { addPhotos(cam.files); cam.value = ""; });
    pick.addEventListener("change", () => { addPhotos(pick.files); pick.value = ""; });
    pdf.addEventListener("change", async () => {
      const f = pdf.files[0];
      pdf.value = "";
      if (!f) return;
      if (j.pages.length) {
        const ok = await confirmModal({
          title: "Replace photographed pages?",
          body: `Use this PDF instead of the ${j.pages.length} photographed page${j.pages.length === 1 ? "" : "s"}?`,
          confirmLabel: "Use PDF",
          cancelLabel: "Keep pages",
        });
        if (!ok) return;
      }
      j.pages.forEach((x) => x.url && URL.revokeObjectURL(x.url));
      j.pages = [];
      savedScans.clearUser(j.userId);
      j.pdf = f;
      redrawScan(user);
    });
    const drop = document.getElementById("scanPdfDrop");
    if (drop) drop.addEventListener("click", () => { j.pdf = null; redrawScan(user); });

    document.getElementById("scanReset").addEventListener("click", async () => {
      if (j.pages.length || j.pdf) {
        const ok = await confirmModal({
          title: "Start over?",
          body: "The pages scanned so far will be discarded.",
          confirmLabel: "Discard pages",
          cancelLabel: "Keep scanning",
          danger: true,
        });
        if (!ok) return;
      }
      dropScanJob();
      redrawScan(user);
    });

    // the document as one file: the uploaded PDF, or the pages joined into one
    const assemble = () => {
      if (j.pdf) return j.pdf;
      const n = scanReady().length;
      return new File([T.buildPdf(scanReady().map((x) => x.bytes))],
        `Scan ${photoStamp()} (${n} page${n === 1 ? "" : "s"}).pdf`, { type: "application/pdf" });
    };
    if (readBtn) readBtn.addEventListener("click", async () => {
      try { j.file = assemble(); } catch (e) { return alertBanner("Couldn't put the pages together: " + e.message); }
      j.step = "reading"; j.result = null; j.readError = null;
      redrawScan(user);
      try {
        j.b64 = await fileToB64(j.file);
        j.result = await window.TheraSync.extractRecords(j.b64, "application/pdf");
        S.audit(user.id, "scan-read", `${j.file.name}: ${(j.result.visits || []).length} visit(s) read`);
      } catch (e) {
        const hint = /timeout|abort/i.test(e.message) ? " Long or unclear scans can take too long — try again, or scan fewer pages at a time." : "";
        j.readError = "Couldn't read the document: " + e.message + hint;
      }
      if (scanJob !== j) return; // started over meanwhile
      j.step = "file";
      j.chosenId = null;
      const top = j.result ? window.TheraScan.matchPatients(j.result, S.patients())[0] : null;
      if (top && top.strength === "strong") j.chosenId = top.patient.id;
      redrawScan(user);
    });
    skipBtn.addEventListener("click", () => {
      try { j.file = assemble(); } catch (e) { return alertBanner("Couldn't put the pages together: " + e.message); }
      j.step = "file"; j.result = null; j.readError = null; j.chosenId = null;
      redrawScan(user);
    });
    draw();
  }

  const fileToB64 = (f) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(new Error("couldn't read the file"));
    r.readAsDataURL(f);
  });

  function scanPatientRow(p, extra, chosen) {
    const bits = [p.dob ? `born ${fmtDate(p.dob)}` : "", p.phone || ""].filter(Boolean).join(" · ");
    return `<label class="scan-pt ${chosen ? "on" : ""}">
      <input type="radio" name="scanPt" value="${esc(p.id)}" ${chosen ? "checked" : ""} />
      <span class="scan-pt-body"><b>${esc(S.patientName(p))}</b>${bits ? `<small>${esc(bits)}</small>` : ""}${extra || ""}</span>
    </label>`;
  }

  function scanSearch(q) {
    const ql = q.trim().toLowerCase();
    if (!ql) return [];
    const has = (...xs) => xs.filter(Boolean).join(" ").toLowerCase().includes(ql);
    return S.patients().filter((p) => has(p.firstName, p.lastName, p.preferredName, `${p.firstName} ${p.lastName}`, `${p.lastName}, ${p.firstName}`, p.phone, p.dob))
      .sort((a, b) => (a.lastName < b.lastName ? -1 : 1)).slice(0, 8);
  }

  function scanFileHtml(user) {
    const j = scanJob;
    const r = j.result;
    const T = window.TheraScan;
    const matches = r ? T.matchPatients(r, S.patients()) : [];
    const chosen = j.chosenId ? S.getPatient(j.chosenId) : null;
    const advice = r ? T.adviceFor(r) : null;
    const visits = r ? r.visits || [] : [];
    const canDoc = S.canDocument(user);

    const what = r ? `
      <div class="scan-what">
        <div class="scan-what-head">
          <span class="chip info">${esc(SCAN_KINDS[r.docKind] || "Document")}</span>
          ${visits.length ? `<span class="chip good">${visits.length} visit${visits.length === 1 ? "" : "s"} found</span>` : ""}
        </div>
        ${r.docDescription ? `<p>${esc(r.docDescription)}</p>` : ""}
        <dl class="scan-facts">
          <div><dt>Name on it</dt><dd>${esc(r.patientName || "— not readable")}</dd></div>
          <div><dt>Born</dt><dd>${r.patientDob ? esc(fmtDate(r.patientDob)) : "— not on it"}</dd></div>
          ${r.patientPhone ? `<div><dt>Phone</dt><dd>${esc(r.patientPhone)}</dd></div>` : ""}
          ${r.referringPhysician ? `<div><dt>Referred by</dt><dd>${esc(r.referringPhysician)}</dd></div>` : ""}
        </dl>
        ${visits.length ? `<ul class="scan-visits">${visits.slice(0, 8).map((v) => `<li><span class="chip muted">${esc(docMeta(v.type).label)}</span> ${v.date ? esc(fmtDate(v.date)) : "<i>no date</i>"}</li>`).join("")}${visits.length > 8 ? `<li>…and ${visits.length - 8} more</li>` : ""}</ul>` : ""}
        <div class="banner info scan-advice"><b>Suggested:</b> ${esc(advice.text)}${matches[0] && matches[0].strength !== "possible" ? ` It looks like <b>${esc(S.patientName(matches[0].patient))}</b>'s.` : ""}</div>
      </div>`
      : `<div class="scan-what">${j.readError ? `<div class="banner warn">${esc(j.readError)}</div>` : ""}
          <p class="scan-intro">${esc(j.file ? j.file.name : "")} · ${fmtBytes(j.file ? j.file.size : 0)} — not read by the AI. Choose the patient and it's saved to their Files.</p>
          ${j.readError && scanCanRead(user) ? `<button class="btn small" type="button" id="scanRetry">Try reading again</button>` : ""}</div>`;

    const matchHtml = matches.length ? `
      <h3 class="scan-h3">Suggested</h3>
      <div class="scan-pts">${matches.map((m) => scanPatientRow(m.patient,
        `<span class="scan-why"><span class="chip ${m.strength === "strong" ? "good" : m.strength === "likely" ? "info" : "muted"}">${m.strength} match</span> ${m.reasons.map((x) => `<span class="${/differs/.test(x) ? "warn-text" : ""}">${esc(x)}</span>`).join(" · ")}</span>`,
        m.patient.id === j.chosenId)).join("")}</div>`
      : (r ? `<p class="scan-none">No patient here matches the name${r.patientDob ? " or birth date" : ""} on this document.</p>` : "");

    const searchHits = scanSearch(j.query);
    const actions = !chosen ? `<p class="scan-pick-hint">Choose a patient above to file this document.</p>`
      : (visits.length && canDoc && r)
        ? `<button class="btn" type="button" id="scanFileOnly">Only save the file</button>
           <button class="btn primary" type="button" id="scanReview">Review ${visits.length} visit${visits.length === 1 ? "" : "s"} →</button>`
        : `<button class="btn primary" type="button" id="scanFileOnly">Save to their chart</button>`;
    // who it is going to, said once where the buttons are — the list may be scrolled away
    const filingTo = chosen ? `<div class="scan-to">Filing to <b>${esc(S.patientName(chosen))}</b>${chosen.dob ? ` · born ${esc(fmtDate(chosen.dob))}` : ""}</div>` : "";

    return `
      <h1 class="scan-h1">File this document</h1>
      <div class="scan-file">
        <section class="scan-file-doc" aria-label="What was scanned">
          ${j.pages.length && j.pages[0].url ? `<img class="scan-cover" src="${j.pages[0].url}" alt="First page" />` : ""}
          ${what}
        </section>
        <section class="scan-file-who" aria-label="Choose the patient">
          <h2 class="scan-h2">Whose record is this?</h2>
          ${matchHtml}
          <h3 class="scan-h3">Find a patient</h3>
          <input id="scanQuery" type="search" autocomplete="off" placeholder="Name, phone or birth date…" value="${esc(j.query)}" aria-label="Search patients" />
          <div class="scan-pts" id="scanHits">${searchHits.map((p) => scanPatientRow(p, "", p.id === j.chosenId)).join("")}</div>
          <button class="btn small scan-newpt" type="button" id="scanNewPt">+ New patient${r && r.patientName ? " from this document" : ""}</button>
        </section>
      </div>
      <div class="scan-foot scan-file-foot">
        ${filingTo}
        <div class="scan-actions">
          <button class="btn" type="button" id="scanBack">← Back to pages</button>
          ${actions}
        </div>
      </div>`;
  }

  function bindScanFile(user) {
    const j = scanJob;
    const choose = (id) => { j.chosenId = id; redrawScan(user); };
    const wireRadios = (root) => root.querySelectorAll('input[name="scanPt"]').forEach((el) =>
      el.addEventListener("change", () => choose(el.value)));
    wireRadios(document);

    const q = document.getElementById("scanQuery");
    const hits = document.getElementById("scanHits");
    q.addEventListener("input", () => {
      j.query = q.value;
      hits.innerHTML = scanSearch(j.query).map((p) => scanPatientRow(p, "", p.id === j.chosenId)).join("");
      wireRadios(hits);
    });

    document.getElementById("scanBack").addEventListener("click", () => { j.step = "capture"; redrawScan(user); });
    const retry = document.getElementById("scanRetry");
    if (retry) retry.addEventListener("click", () => { j.step = "capture"; redrawScan(user); setTimeout(() => { const b = document.getElementById("scanRead"); if (b) b.click(); }, 0); });
    document.getElementById("scanNewPt").addEventListener("click", () => openScanNewPatient(user));

    const chosen = j.chosenId && S.getPatient(j.chosenId);
    const done = (p, tab) => {
      dropScanJob();
      patientTab = tab; patientTabFor = p.id;
      location.hash = `#/patient/${p.id}`;
    };
    const fileOnly = document.getElementById("scanFileOnly");
    if (fileOnly) fileOnly.addEventListener("click", async () => {
      fileOnly.disabled = true;
      const ok = await attachmentUploader(chosen, user)(j.file);
      if (ok) done(chosen, "files"); else fileOnly.disabled = false;
    });
    const review = document.getElementById("scanReview");
    if (review) review.addEventListener("click", () =>
      openImportReviewModal(chosen, user, j.file, j.b64, j.result, () => done(chosen, "documents")));
  }

  /* A new patient made from what the document says — the same validation as
     intake (required fields, duplicate warning), so a scan never creates a
     half-registered chart. Everything else is added later from the Info tab. */
  function openScanNewPatient(user) {
    const r = scanJob.result || {};
    const nm = window.TheraScan.splitName(r.patientName);
    const m = showModal(`
<h2>New patient from this document</h2>
<p style="font-size:12.5px; color:var(--muted); margin-top:-4px">Filled in from what was read — check it against the paper. Everything else can be added later on the patient's Info tab.</p>
<div class="form-grid scan-np">
  <div class="field"><label for="np-first">First name</label><input id="np-first" value="${esc(nm.firstName)}" autocomplete="off" /></div>
  <div class="field"><label for="np-last">Last name</label><input id="np-last" value="${esc(nm.lastName)}" autocomplete="off" /></div>
  <div class="field"><label for="np-dob">Date of birth</label><input id="np-dob" type="date" value="${esc(r.patientDob || "")}" /></div>
  <div class="field"><label for="np-sex">Sex</label><select id="np-sex"><option value=""></option><option value="F" ${r.patientSex === "F" ? "selected" : ""}>Female</option><option value="M" ${r.patientSex === "M" ? "selected" : ""}>Male</option></select></div>
  <div class="field"><label for="np-phone">Phone</label><input id="np-phone" type="tel" value="${esc(r.patientPhone || "")}" autocomplete="off" /></div>
  <div class="field"><label for="np-ref">Referring physician</label><input id="np-ref" value="${esc(r.referringPhysician || "")}" autocomplete="off" /></div>
</div>
<div id="npWarn"></div>
<div class="error" id="npErr"></div>
<div class="modal-actions">
  <button class="btn" type="button" id="npCancel">Cancel</button>
  <button class="btn primary" type="button" id="npSave">Register patient</button>
</div>`);
    wirePhoneMasks(m, ["np-phone"]);
    let acknowledged = false;
    m.addEventListener("input", () => { acknowledged = false; });
    m.querySelector("#npCancel").addEventListener("click", closeModal);
    m.querySelector("#npSave").addEventListener("click", () => {
      const g = (id) => m.querySelector("#" + id).value.trim();
      const result = VD.validatePatient({
        firstName: g("np-first"), lastName: g("np-last"), dob: g("np-dob"), sex: g("np-sex"),
        phone: g("np-phone"), referringPhysician: g("np-ref"),
      }, { today: todayIso(), existingPatients: S.patients(), patientId: null });
      const verdict = applyValidation(m, result, {
        firstName: "np-first", lastName: "np-last", dob: "np-dob", phone: "np-phone", referringPhysician: "np-ref",
      }, { summaryEl: m.querySelector("#npErr"), confirmEl: m.querySelector("#npWarn"),
        warningsAcknowledged: acknowledged, saveLabel: "Register patient" });
      if (verdict === "errors") return;
      if (verdict === "confirm") { acknowledged = true; return; }
      const p = S.addPatient(result.cleaned, user.id);
      closeModal();
      scanJob.chosenId = p.id;
      redrawScan(user);
    });
  }

  function openImportReviewModal(p, user, f, b64, result, onDone) {
    const existing = S.docsFor(p.id);
    const isDupe = (v) => !!v.date && existing.some((d) => d.type === v.type && dayOf(d.createdAt) === v.date);
    const visits = result.visits.map((v) => {
      const dupe = isDupe(v);
      return { ...v, _inc: !dupe, _dupe: dupe,
        findings: (v.findings || []).map((x) => ({ ...x, _inc: true })),
        rom: (v.rom || []).map((x) => ({ ...x, _inc: true })),
        mmt: (v.mmt || []).map((x) => ({ ...x, _inc: true })),
        pain: (v.pain || []).map((x) => ({ ...x, _inc: true })),
        special: (v.special || []).map((x) => ({ ...x, _inc: true })),
      };
    });

    const nameOnDoc = (result.patientName || "").toLowerCase();
    const mismatch = nameOnDoc &&
      !nameOnDoc.includes((p.lastName || "").toLowerCase()) &&
      !nameOnDoc.includes((p.firstName || "").toLowerCase());

    const measRow = (i, kind, j, label, valueHtml) => `
      <div class="imp-row">
        <input type="checkbox" data-minc="${i}:${kind}:${j}" checked />
        <span style="color:var(--muted); min-width:0">${esc(label)}</span>${valueHtml}
      </div>`;

    const visitCard = (v, i) => `
      <div class="rev-finding" style="align-items:flex-start">
        <label class="rev-inc"><input type="checkbox" data-vinc="${i}" ${v._inc ? "checked" : ""}/></label>
        <div class="rev-fbody" style="min-width:0; flex:1">
          <div class="rev-fhead imp-head" style="flex-wrap:wrap">
            <input type="date" data-vdate="${i}" value="${esc(v.date)}" style="width:150px"/>
            <select data-vtype="${i}">
              ${["eval", "daily", "progress", "discharge"].map((t) => `<option value="${t}" ${v.type === t ? "selected" : ""}>${docMeta(t).label}</option>`).join("")}
            </select>
            ${v.therapist ? `<span class="chip muted">PT: ${esc(v.therapist)}</span>` : ""}
            ${v._dupe ? `<span class="chip warn">possible duplicate — unchecked</span>` : ""}
            ${!v.date ? `<span class="chip warn">no date read — set one</span>` : ""}
          </div>
          ${[["subjective", "Subjective"], ["objective", "Objective"], ["assessment", "Assessment"], ["treatment", "Treatment / plan"]].map(([k, label]) => `
            <label class="imp-label">${label}</label>
            <textarea data-vfield="${i}:${k}" rows="2" class="imp-text">${esc(v[k] || "")}</textarea>`).join("")}
          ${v.findings.length ? `<label class="imp-label">Body-map findings</label>
            ${v.findings.map((x, j) => `<div class="imp-row">
              <input type="checkbox" data-finc="${i}:${j}" checked />
              <b style="white-space:nowrap">${esc(x.side ? cap(x.side) + " " : "")}${esc(x.part)}</b>
              <input data-fsum="${i}:${j}" value="${esc(x.summary)}" style="flex:1"/>
            </div>`).join("")}` : ""}
          ${(v.rom.length + v.mmt.length + v.pain.length + v.special.length) ? `<label class="imp-label">Measurements</label>
            ${v.rom.map((r, j) => measRow(i, "rom", j, `${romLabel(r)} ${r.side || ""} ${r.joint} ${r.motion}`,
              `<input type="number" data-mval="${i}:rom:${j}" value="${r.degrees}" style="width:74px"/><span>°</span>`)).join("")}
            ${v.mmt.map((r, j) => measRow(i, "mmt", j, `MMT ${r.side ? r.side + " " : ""}${r.context || ""}`,
              `<input data-mval="${i}:mmt:${j}" value="${esc(r.grade)}" style="width:64px"/>`)).join("")}
            ${v.pain.map((r, j) => measRow(i, "pain", j, `Pain ${r.location || ""}`,
              `<input type="number" min="0" max="10" data-mval="${i}:pain:${j}" value="${r.score}" style="width:60px"/><span>/10</span>`)).join("")}
            ${v.special.map((r, j) => measRow(i, "special", j, r.name,
              `<select data-mval="${i}:special:${j}"><option ${r.result === "positive" ? "selected" : ""}>positive</option><option ${r.result === "negative" ? "selected" : ""}>negative</option></select>`)).join("")}` : ""}
        </div>
      </div>`;

    const scanPages = (scanJob && scanJob.pages || []).filter((pg) => pg && pg.url);
    const pdfBlobUrl = !scanPages.length && f ? URL.createObjectURL(f) : null;
    const hasPreview = scanPages.length > 0 || !!pdfBlobUrl;
    let previewIdx = 0;

    const previewPane = hasPreview ? `
      <div class="imp-preview" id="impPreview">
        <div class="imp-preview-head">
          <b>Scanned record</b>
          ${scanPages.length > 1 ? `<div class="imp-preview-nav">
            <button class="btn small" type="button" id="impPgPrev" aria-label="Previous page">←</button>
            <span class="num" id="impPgNum">1 / ${scanPages.length}</span>
            <button class="btn small" type="button" id="impPgNext" aria-label="Next page">→</button>
          </div>` : scanPages.length === 1 ? `<span class="hint">1 page</span>` : ""}
        </div>
        ${scanPages.length
          ? `<div class="imp-preview-stage"><img id="impPgImg" src="${scanPages[0].url}" alt="Scanned page 1" title="Click to zoom" /></div>
             <div class="hint" style="margin-top:4px">Click image to toggle zoom · check dates and numbers beside the scan.</div>`
          : `<div class="imp-preview-pdf">
              <div style="font-size:28px" aria-hidden="true">📄</div>
              <b>${esc(f.name)}</b>
              <small>${fmtBytes(f.size)}</small>
              <a class="btn small" href="${pdfBlobUrl}" target="_blank" rel="noopener">Open PDF in new tab ↗</a>
            </div>`}
      </div>` : "";

    const m = showModal(`
<h2>⇪ Review imported visits <span class="chip info">AI</span></h2>
<p style="font-size:12.5px; color:var(--muted); margin-top:-4px">
  Read from <b>${esc(f.name)}</b>${result.docDescription ? ` — ${esc(result.docDescription)}` : ""}.
  Check the dates and values against the scan; edit anything. Only checked visits are saved — each becomes a locked
  historical document dated to the original visit.</p>
${mismatch ? `<div class="banner warn">△ The document reads as belonging to <b>${esc(result.patientName)}</b>, but this chart is <b>${esc(S.patientName(p))}</b>. Make sure you're importing into the right patient.</div>` : ""}
<div class="${hasPreview ? "imp-split" : ""}">
  ${previewPane}
  <div class="imp-visits">${visits.map(visitCard).join("")}</div>
</div>
<div class="modal-actions">
  <button class="btn" id="impCancel">Cancel</button>
  <button class="btn primary" id="impApply">Add ${visits.length} visit${visits.length === 1 ? "" : "s"} to chart</button>
</div>`);
    m.classList.add(hasPreview ? "imp-modal-split" : "wide");

    if (scanPages.length) {
      const img = m.querySelector("#impPgImg");
      const num = m.querySelector("#impPgNum");
      const prev = m.querySelector("#impPgPrev");
      const next = m.querySelector("#impPgNext");
      const paintPg = () => {
        if (!img) return;
        img.src = scanPages[previewIdx].url;
        img.alt = `Scanned page ${previewIdx + 1}`;
        img.classList.remove("zoomed");
        if (num) num.textContent = `${previewIdx + 1} / ${scanPages.length}`;
        if (prev) prev.disabled = previewIdx === 0;
        if (next) next.disabled = previewIdx === scanPages.length - 1;
      };
      if (img) img.addEventListener("click", () => img.classList.toggle("zoomed"));
      if (prev) prev.addEventListener("click", () => { if (previewIdx > 0) { previewIdx--; paintPg(); } });
      if (next) next.addEventListener("click", () => { if (previewIdx < scanPages.length - 1) { previewIdx++; paintPg(); } });
      paintPg();
    }
    if (pdfBlobUrl) {
      const obs = new MutationObserver(() => {
        if (!m.isConnected) { URL.revokeObjectURL(pdfBlobUrl); obs.disconnect(); }
      });
      obs.observe(modalRoot, { childList: true });
    }

    // live edits back into the working copies
    m.querySelectorAll("[data-vinc]").forEach((c) => c.addEventListener("change", () => { visits[+c.dataset.vinc]._inc = c.checked; updateApplyLabel(); }));
    m.querySelectorAll("[data-vdate]").forEach((el) => el.addEventListener("input", () => { visits[+el.dataset.vdate].date = el.value; }));
    m.querySelectorAll("[data-vtype]").forEach((el) => el.addEventListener("change", () => { visits[+el.dataset.vtype].type = el.value; }));
    m.querySelectorAll("[data-vfield]").forEach((el) => el.addEventListener("input", () => {
      const [i, k] = el.dataset.vfield.split(":");
      visits[+i][k] = el.value;
    }));
    m.querySelectorAll("[data-finc]").forEach((c) => c.addEventListener("change", () => {
      const [i, j] = c.dataset.finc.split(":");
      visits[+i].findings[+j]._inc = c.checked;
    }));
    m.querySelectorAll("[data-fsum]").forEach((el) => el.addEventListener("input", () => {
      const [i, j] = el.dataset.fsum.split(":");
      visits[+i].findings[+j].summary = el.value;
    }));
    m.querySelectorAll("[data-minc]").forEach((c) => c.addEventListener("change", () => {
      const [i, kind, j] = c.dataset.minc.split(":");
      visits[+i][kind][+j]._inc = c.checked;
    }));
    m.querySelectorAll("[data-mval]").forEach((el) => el.addEventListener("input", () => {
      const [i, kind, j] = el.dataset.mval.split(":");
      const row = visits[+i][kind][+j];
      if (kind === "rom") row.degrees = Number(el.value) || 0;
      else if (kind === "pain") row.score = Math.max(0, Math.min(10, Number(el.value) || 0));
      else if (kind === "mmt") row.grade = el.value;
      else if (kind === "special") row.result = el.value;
    }));

    const applyBtn = m.querySelector("#impApply");
    const updateApplyLabel = () => {
      const n = visits.filter((v) => v._inc).length;
      applyBtn.textContent = `Add ${n} visit${n === 1 ? "" : "s"} to chart`;
      applyBtn.disabled = !n;
    };
    updateApplyLabel();

    m.querySelector("#impCancel").addEventListener("click", closeModal);
    applyBtn.addEventListener("click", async () => {
      applyBtn.disabled = true;
      await applyImport(p, user, f, b64, visits);
      closeModal();
      if (onDone) onDone();
    });
  }

  function importDocData(v) {
    const kept = (arr) => arr.filter((x) => x._inc !== false);
    const mapPoints = kept(v.findings)
      .filter((x) => (x.summary || "").trim())
      .map((x) => ({ key: x.key, part: x.part, side: x.side, view: x.view, x: x.x, y: x.y,
        notes: [{ time: "", summary: x.summary.trim(), quote: "", uttId: null, marks: [] }] }));
    const data = {
      mapPoints, transcript: [],
      rom: kept(v.rom).map(({ side, joint, motion, degrees }) => ({ side, joint, motion, degrees })),
      mmt: kept(v.mmt).map(({ side, context, grade }) => ({ side: side || null, context, grade })),
      pain: kept(v.pain).map(({ location, score }) => ({ location, score })),
      special: kept(v.special).map(({ name, result }) => ({ name, result })),
    };
    const s = (t) => (t || "").trim();
    if (v.type === "eval") {
      data.subjective = s(v.subjective); data.objectiveText = s(v.objective);
      data.assessment = s(v.assessment); data.plan = s(v.treatment);
    } else if (v.type === "progress") {
      data.currentStatus = s(v.subjective); data.updatedFindings = s(v.objective);
      data.assessment = s(v.assessment); data.goalsProgress = s(v.treatment);
    } else if (v.type === "discharge") {
      data.summary = [s(v.subjective), s(v.objective)].filter(Boolean).join("\n");
      data.outcome = s(v.assessment); data.recommendations = s(v.treatment);
    } else { // daily
      data.subjective = s(v.subjective);
      data.summary = [s(v.treatment), s(v.objective), s(v.assessment)].filter(Boolean).join("\n");
    }
    return data;
  }

  async function applyImport(p, user, f, b64, visits) {
    let n = 0;
    for (const v of visits) {
      if (!v._inc) continue;
      const res = S.addImportedDoc(p.id, { type: v.type, date: v.date, data: importDocData(v) }, user, f.name);
      if (!res.error) n++;
    }
    // keep the source scan on the chart — bytes go to storage, not the blob
    if (n && f.size <= 20 * 1024 * 1024 && !p.attachments.some((a) => a.name === f.name)) {
      try {
        const ref = await window.TheraSync.storeBytes(f.name, f.type || "application/pdf", b64, f.size);
        const cur = S.getPatient(p.id) || p; // re-fetch after await (sync pull may have swapped state)
        (cur.attachments || (cur.attachments = [])).push({
          id: S.uid("a"), name: f.name, type: f.type || "application/pdf", size: f.size,
          ...ref, uploadedBy: user.id, uploadedAt: new Date().toISOString(),
        });
        S.save();
      } catch (_) { /* extraction still succeeded; skip keeping the scan */ }
    }
    S.audit(user.id, "pdf-import-applied", `${f.name}: ${n} visit${n === 1 ? "" : "s"} → ${S.patientName(p)}`);
    render();
  }

  /* ---------- patient chart printing / PDF export ---------- */

  function measurementTables(d) {
    const rom = (d.rom || []).length ? `<h3>Range of motion</h3><table><tr><th>Type</th><th>Side</th><th>Joint</th><th>Motion</th><th>Degrees</th></tr>
      ${d.rom.map((r) => `<tr><td>${romLabel(r)}</td><td>${esc(r.side || "—")}</td><td>${esc(r.joint)}</td><td>${esc(r.motion)}</td><td>${r.degrees}°</td></tr>`).join("")}</table>` : "";
    const mmt = (d.mmt || []).length ? `<h3>Manual muscle testing</h3><table><tr><th>Side</th><th>Muscle / context</th><th>Grade</th></tr>
      ${d.mmt.map((r) => `<tr><td>${esc(r.side || "—")}</td><td>${esc(r.context || "—")}</td><td>${esc(r.grade)}</td></tr>`).join("")}</table>` : "";
    const sp = (d.special || []).length ? `<h3>Special tests</h3><table><tr><th>Test</th><th>Result</th></tr>
      ${d.special.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.result)}</td></tr>`).join("")}</table>` : "";
    const pain = (d.pain || []).length ? `<h3>Pain</h3><table><tr><th>Location</th><th>Rating</th></tr>
      ${d.pain.map((r) => `<tr><td>${esc(r.location || "—")}</td><td>${r.score}/10</td></tr>`).join("")}</table>` : "";
    return rom + mmt + sp + pain;
  }

  /* `opts.includeGoals` prints the plan of care with the note. The full chart
     print already prints goals once at the top, so it passes false; printing
     ONE note used to drop them entirely, which is how an evaluation reached a
     referring physician with no goals attached to it. */
  function docPrintHtml(doc, opts) {
    const d = doc.data;
    const secs = [];
    const put = (label, val) => { if (val && String(val).trim()) secs.push(`<h3>${label}</h3><p>${esc(val)}</p>`); };
    if (doc.type === "eval") {
      put("Reason for referral", d.reason); put("Precautions", d.precautions);
      put("Past medical history", d.pmh); put("Subjective", d.subjective);
      put("Objective findings", d.objectiveText);
      secs.push(measurementTables(d));
      put("Assessment", d.assessment); put("Plan", d.plan);
    } else if (doc.type === "daily") {
      put("Subjective", d.subjective); put("Treatment summary", d.summary);
      secs.push(measurementTables(d));
      put("Assessment", d.assessment); put("Plan", d.plan);
    } else if (doc.type === "progress") {
      put("Baseline subjective (from evaluation)", d.baselineSubjective);
      put("Current status", d.currentStatus); put("Updated findings", d.updatedFindings);
      secs.push(measurementTables(d));
      put("Progress toward goals", d.goalsProgress); put("Assessment", d.assessment);
    } else if (doc.type === "discharge") {
      put("Summary of care", d.summary); put("Outcome", d.outcome); put("Recommendations", d.recommendations);
    }
    if ((d.hep || []).length) {
      secs.push(`<h3>Home exercise program (HEP)</h3><table><tr><th>Exercise</th><th>Sets × Reps</th><th>Hold</th><th>Frequency</th><th>Notes</th></tr>
        ${d.hep.map((ex) => `<tr><td><b>${esc(ex.name)}</b></td><td>${esc([ex.sets ? `${ex.sets} sets` : "", ex.reps ? `${ex.reps} reps` : ""].filter(Boolean).join(" × ") || "—")}</td><td>${esc(ex.hold || "—")}</td><td>${esc(ex.frequency || "—")}</td><td>${esc(ex.notes || "")}</td></tr>`).join("")}</table>`);
    }
    // Outcome scores and the charge sheet are what a payer or referring
    // physician reads for proof and for the claim, so both print.
    if ((d.outcomes || []).length) {
      secs.push(`<h3>Outcome measures</h3><table><tr><th>Measure</th><th>Score</th></tr>
        ${d.outcomes.map((o) => {
          const tool = CL.findTool(o.toolId);
          return tool ? `<tr><td>${esc(tool.name)} — ${esc(tool.full)}</td><td>${o.score}${esc(tool.unit)}</td></tr>` : "";
        }).join("")}</table>`);
    }
    /* Time with the patient prints; codes and prices do not — billing is
       the manager's, done from the Visit time page, not part of the note. */
    {
      const t = d.timeLog || {};
      const m = Math.round(Number(t.minutes) || 0);
      if (m || t.start || t.end) {
        secs.push(`<h3>Time with the patient</h3><div>${m ? fmtMinutes(m) : "—"}${t.start && t.end ? ` <span class="print-muted">(${esc(t.start)}–${esc(t.end)})</span>` : ""}</div>`);
      }
    }

    /* The plan of care. Goals live on the patient, not the note, so a
       single-note print had nothing to show and showed nothing — the one
       section a payer reads to judge whether the visits were justified. */
    if (opts && opts.includeGoals && ["eval", "progress", "discharge"].includes(doc.type)) {
      const goals = S.goalsFor(doc.patientId);
      if (goals.length) {
        const sum = CL.goalSummary(goals, todayIso());
        secs.push(`<h3>Plan of care — goals (${sum.met}/${sum.total} met)</h3>
          <table><tr><th>Goal</th><th>Baseline</th><th>Target</th><th>Target date</th><th>Status</th></tr>
          ${sum.items.map(({ goal, status }) => `<tr>
            <td>${esc(goal.text)} <span class="print-muted">(${goal.term === "long" ? "long" : "short"}-term)</span></td>
            <td>${esc(goal.baseline || "—")}</td><td>${esc(goal.target || "—")}</td>
            <td>${esc(goal.targetDate || "—")}</td><td>${esc(status.label)}</td></tr>`).join("")}</table>`);
      }
    }

    const maps = (d.mapPoints || []).length
      ? `<h3>Body chart findings</h3><ul>${d.mapPoints.map((pt) => `<li><b>${esc(pt.side ? pt.side + " " : "")}${esc(pt.part)}</b> (${pt.view} view): ${pt.notes.map((n) => esc(n.summary)).join("; ")}</li>`).join("")}</ul>` : "";

    /* Say on the page that a machine rewrote parts of this. A note whose
       sections were drafted by AI and confirmed by the therapist is a
       different document from one they typed, and the printed copy is the one
       that outlives the session — so it is the copy that has to say so. */
    const r = d.refinement;
    const cleanup = r && r.applied
      /* The printed copy DOES name the system, and deliberately so. On screen
         the chip says what the thing does, because a clinician mid-visit does
         not need a vendor's name to read a chip. On a signed clinical document
         the question is different: someone reading this record later needs to
         know what actually wrote the text, and "AI" does not answer that. The
         interface names the function; the record names the system. Same reason
         the audit line stores the engine verbatim. */
      ? `<div class="print-muted" style="margin-top:8px">AI review &amp; clean-up applied ${fmtDT(r.ranAt)} using ${r.engine === "gemini" ? "Google Gemini" : "the local reviewer"}${(r.sections || []).length ? ` — sections rewritten: ${r.sections.map(esc).join(", ")}` : ""}. Reviewed and accepted by the signing clinician.</div>`
      : "";
    const sigs = doc.signatures.map((s) =>
      `<div class="sig-line">E-signed: ${esc(s.name)}${s.license ? ` (License ${esc(s.license)})` : ""} — ${fmtDT(s.time)} — ${esc(s.reason)}</div>`).join("");
    const amds = doc.amendments.map((a) =>
      `<div><b>Amendment</b> (${fmtDT(a.time)}, ${esc(a.name)} — reason: ${esc(a.reason)}): ${esc(a.text)}</div>`).join("");
    return `<h2>${esc(doc.title)} — ${fmtDate(doc.createdAt)} <span class="print-muted">(${doc.status})</span></h2>
      ${secs.join("")}${maps}${cleanup}${amds}${sigs}`;
  }

  function printPatientChart(p) {
    const docs = S.docsFor(p.id);
    const html = `
<h1>${esc(S.currentClinicName())}</h1>
<div class="print-muted">Patient chart — printed ${fmtDT(new Date().toISOString())}</div>
<h2>Patient information</h2>
<table>
  <tr><th>Name</th><td>${esc(S.patientName(p))}</td><th>DOB</th><td>${esc(p.dob)} (age ${age(p.dob)})</td></tr>
  <tr><th>Phone</th><td>${esc(p.phone)}</td><th>Email</th><td>${esc(p.email || "—")}</td></tr>
  <tr><th>Address</th><td colspan="3">${esc(p.address || "—")}</td></tr>
  <tr><th>Referring physician</th><td>${esc(p.referringPhysician || "—")}</td>
      <th>Insurance</th><td>${esc((p.insurance || {}).provider || "—")} ${esc((p.insurance || {}).memberId || "")}</td></tr>
  <tr><th>Precautions</th><td>${esc(S.patientPrecautions(p) || "None recorded")}</td>
      <th>Emergency contact</th><td>${esc((p.emergencyContact || {}).name || "—")}${(p.emergencyContact || {}).phone ? ` · ${esc(p.emergencyContact.phone)}` : ""}</td></tr>
  ${(() => {
    const a = S.authStatus(p);
    return a.hasAuth
      ? `<tr><th>Visits authorised</th><td>${a.used} of ${a.authorized || "—"} used</td>
             <th>Authorisation expires</th><td>${esc(a.expiresOn || "—")}${a.expired ? " (expired)" : ""}</td></tr>`
      : "";
  })()}
</table>
${(() => {
  const goals = S.goalsFor(p.id);
  if (!goals.length) return "";
  const sum = CL.goalSummary(goals, todayIso());
  return `<h2>Plan of care — goals (${sum.met}/${sum.total} met)</h2>
    <table><tr><th>Goal</th><th>Baseline</th><th>Target</th><th>Target date</th><th>Status</th></tr>
    ${sum.items.map(({ goal, status }) => `<tr>
      <td>${esc(goal.text)} <span class="print-muted">(${goal.term === "long" ? "long" : "short"}-term)</span></td>
      <td>${esc(goal.baseline || "—")}</td><td>${esc(goal.target || "—")}</td>
      <td>${esc(goal.targetDate || "—")}</td><td>${esc(status.label)}</td></tr>`).join("")}</table>`;
})()}
${(() => {
  const trends = CL.outcomeTrends(S.outcomeSeries(p.id));
  if (!trends.length) return "";
  return `<h2>Outcome measures — change over the episode</h2>
    <table><tr><th>Measure</th><th>Baseline</th><th>Latest</th><th>Change</th><th>MCID</th><th>Clinically meaningful?</th></tr>
    ${trends.map((t) => `<tr>
      <td>${esc(t.name)} — ${esc(t.full)}</td>
      <td>${t.first}${esc(t.unit)} <span class="print-muted">${esc(t.firstDate)}</span></td>
      <td>${t.latest}${esc(t.unit)} <span class="print-muted">${esc(t.latestDate)}</span></td>
      <td>${t.improvement > 0 ? "+" : ""}${Math.round(t.improvement * 10) / 10} toward better</td>
      <td>${t.mcid}</td>
      <td>${t.n < 2 ? "baseline only" : t.meaningful ? "Yes" : "No"}</td></tr>`).join("")}</table>`;
})()}
${(() => {
  const comms = S.doctorComms(p.id);
  if (!comms.length) return "";
  return `<h2>Doctor's communication</h2>
    <table><tr><th>Date</th><th>Kind</th><th>From</th><th>What was said</th><th>Actioned</th></tr>
    ${comms.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).map((e) => `<tr>
      <td>${esc(e.date)}</td><td>${e.kind === "order" ? "Order" : "Note"}</td>
      <td>${esc(e.physician || "—")}</td><td>${esc(e.text)}</td>
      <td>${e.kind !== "order" ? "—" : e.acknowledged
        ? `${esc((S.getUser(e.acknowledgedBy) || {}).name || "—")}, ${fmtDate(e.acknowledgedAt)}`
        : "Not yet actioned"}</td></tr>`).join("")}</table>`;
})()}
${p.attachments.length ? `<h2>Files on record</h2><ul>${p.attachments.map((a) => `<li>${esc(a.name)} (added ${fmtDate(a.uploadedAt)})</li>`).join("")}</ul>` : ""}
${docs.map((d, i) => `<div class="${i > 0 ? "doc-break" : ""}">${docPrintHtml(d)}</div>`).join("")}`;
    S.audit(S.currentUser().id, "chart-printed", S.patientName(p));
    printHTML(html);
  }

  /* ================= DOCUMENT EDITOR ================= */

  function bindDoc(user) {
    const docId = location.hash.split("/")[2];
    const doc = S.getDoc(docId);
    const view = document.getElementById("viewBody");
    if (!doc) { view.innerHTML = `<div class="card"><div class="empty-state">Document not found.</div></div>`; return; }
    /* A deleted draft opened by a stale link or a back button: show it as
       deleted rather than as an editable note, so nobody spends ten minutes
       writing into something that isn't in the chart. */
    if (doc.deletedAt) {
      view.innerHTML = `
        <div class="card">
          <h2>${esc(doc.title)}</h2>
          <div class="banner warn">This draft was deleted ${fmtDT(doc.deletedAt)} by ${esc((S.getUser(doc.deletedBy) || {}).name || "—")}. It isn't part of the chart until you put it back.</div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px">
            ${S.canDocument(user) ? `<button class="btn primary" id="undeleteDocBtn">Put it back</button>` : ""}
            <a class="btn" href="#/patient/${doc.patientId}">Back to the chart</a>
          </div>
        </div>`;
      const un = document.getElementById("undeleteDocBtn");
      if (un) un.addEventListener("click", () => {
        const r = S.restoreDoc(doc.id, user);
        if (r && r.error) return alertBanner(r.error);
        render();
      });
      return;
    }
    const meta = docMeta(doc.type);
    const p = S.getPatient(doc.patientId);
    const locked = doc.status === "signed";
    const canDoc = S.canDocument(user);
    const editable = !locked && canDoc;
    /* Not with dictation on: a step hides the others, and the recorder and its
       "still recording" bar live in the first one. A microphone that is open
       somewhere off the page is the one thing this screen must never have. */
    const canStep = editable && !dictationOn();

    /* Each label says who fills it. An empty box that dictation is about to
       fill and an empty box waiting for the therapist look identical, and
       that ambiguity is what got notes signed with an empty Plan. */
    /* Every narrative section carries its own microphone.

       One long dictation that the software then sorts into sections was the
       single biggest thing Kim's field test asked us to change: not because
       the sorting is bad, but because when it puts a sentence in the wrong
       place the therapist has to find it and move it, and doing that four
       times costs more than typing the note would have. Aiming the mic at a
       section removes the guess — the therapist has already answered the
       question the classifier was trying to infer.

       The whole-visit mic in the dictation bar stays exactly as it was. It is
       the right tool while the patient is talking and nobody is holding a
       screen; this is the right one when the therapist is writing up. */
    const ta = (field, label, placeholder, rows) => {
      const src = fieldSourceOf(doc.type, field);
      const meta = sourceMeta()[src];
      /* Labelled, not a bare icon. This is a new affordance on a screen that
         already has several, and a therapist who does not notice it goes on
         re-sorting one long dictation by hand — which is the thing it exists
         to end. The word costs a few pixels the label row has to spare. */
      const mic = editable && dictationOn() && isDictatable(doc.type, field)
        ? `<button type="button" class="field-mic" data-fieldmic="${field}"
             title="Record straight into ${esc(label)} — nothing is written until you stop, then the AI writes this section from what you said"
             aria-label="Dictate into ${esc(label)}"><span class="field-mic-dot"></span>🎤 <span class="field-mic-word">Dictate</span></button>`
        : "";
      /* Where the accuracy check on an aimed dictation burst draws itself.
         Below the box rather than above it: the check is about text that is
         already in that box, and pushing the box down the screen every time
         the microphone leaves a section moves the thing the therapist is
         reading. Empty until there is something to say. */
      return `
      <div class="field field-src-${src}" data-fieldwrap="${field}"><label>${label}
        <span class="src-badge src-${src}" title="${esc(meta.blurb)}">${meta.mark} ${esc(meta.label)}</span>${mic}<button type="button" class="field-expand" data-fieldexpand="${field}" title="Open ${esc(label)} in larger view" aria-label="Expand ${esc(label)}">⤢</button></label>
      <textarea data-field="${field}" aria-label="${esc(label)}" rows="${rows || 3}" placeholder="${placeholder || ""}" ${editable ? "" : "disabled"}>${esc(doc.data[field] || "")}</textarea>
      ${editable && isDictatable(doc.type, field) ? `<div class="dict-check" data-fieldcheck="${field}" hidden></div>` : ""}</div>`;
    };

    /* The note column is a stack of workflow groups rather than one long form.
       A note is always written in the same order — what you were told, what you
       found, what you make of it, what happens next, what it bills — and every
       document type follows that spine under the same headings, so the sequence
       is learned once and recognised in all four. Each group carries its own
       fill count and collapses, so a therapist can shut the parts they are not
       in yet instead of scrolling past them. */
    let step = 0;
    const group = (title, hint, items, body) => {
      step += 1;
      const key = `${doc.type}:${items.join(",") || title}`;
      const done = items.filter((it) => docItemDone(doc, it)).length;
      return `
      <details class="card doc-group" data-group="${esc(key)}" data-items="${esc(items.join(","))}" ${groupCollapsed(key) ? "" : "open"}>
        <summary class="doc-group-head">
          <span class="doc-group-step">${step}</span>
          <span class="doc-group-title">${title}<small>${hint}</small></span>
          ${items.length ? `<span class="chip ${groupTone(done, items.length)} doc-group-count">${done}/${items.length}</span>` : ""}
          <span class="doc-group-chev">›</span>
        </summary>
        <div class="doc-group-body">${body}</div>
      </details>`;
    };

    let sections = "";
    if (doc.type === "eval") {
      sections =
        group("Referral &amp; history", "Why they were sent, and what to work around",
          ["reason", "precautions", "pmh"],
          ta("reason", "Reason for referral", "Why was the patient referred?") +
          ta("precautions", "Precautions", "Contraindications, restrictions…") +
          ta("pmh", "Past medical history", "Relevant conditions, surgeries…")) +
        group("Subjective", "What the patient reports",
          ["subjective"],
          ta("subjective", "Subjective", `What the patient reports — type it${dictationOn() ? ", or press Dictate and speak" : ""}`)) +
        group("Objective", "What you observed and measured",
          ["objectiveText", "@measurements", "@outcomes"],
          ta("objectiveText", "Objective findings (narrative)", "Observations; measured values go to the tables below") +
          measurementEditor(doc, editable) +
          outcomeEditor(doc, editable)) +
        group("Assessment", "Your clinical impression",
          ["assessment"],
          ta("assessment", "Assessment", "Clinical impression")) +
        group("Plan &amp; goals", "Where care goes from here",
          ["plan", "@goals"],
          ta("plan", "Plan", "Frequency, duration, interventions") +
          hepEditor(doc, editable) +
          goalsEditor(doc, editable));
    } else if (doc.type === "daily") {
      sections =
        group("Subjective", "How the patient reports they are today",
          ["subjective"],
          ta("subjective", "Subjective", "Patient-reported status today")) +
        group("Objective", "What you did, and what you measured",
          ["summary", "@measurements"],
          ta("summary", "Treatment summary", `Treatments performed this visit — type it${dictationOn() ? ", or press Dictate and speak" : ""}`) +
          measurementEditor(doc, editable)) +
        group("Assessment", "How they responded to treatment",
          ["assessment"],
          ta("assessment", "Assessment", "Response to treatment, clinical reasoning, progress toward goals", 2)) +
        group("Plan", "Next visit and home programme",
          ["plan"],
          ta("plan", "Plan", "Next visit, frequency, HEP, progressions", 2) +
          hepEditor(doc, editable));
    } else if (doc.type === "progress") {
      sections =
        group("Since the evaluation", "Where they started, and where they are now",
          ["currentStatus"],
          `<div class="field"><label>Baseline subjective — carried over from the evaluation</label>
            <textarea rows="2" disabled>${esc(doc.data.baselineSubjective || "(no signed evaluation found)")}</textarea></div>` +
          progressTrendsCard(p, { compact: true }) +
          ta("currentStatus", "Current status", "How the patient presents now")) +
        group("Objective", "What you observed and measured",
          ["updatedFindings", "@measurements", "@outcomes"],
          ta("updatedFindings", "Updated findings", "New objective findings — measured values go to the tables below") +
          measurementEditor(doc, editable) +
          outcomeEditor(doc, editable)) +
        group("Assessment", "Your clinical impression",
          ["assessment"],
          ta("assessment", "Assessment", "")) +
        group("Goals &amp; progress", "Where care goes from here",
          ["@goals", "goalsProgress"],
          goalsEditor(doc, editable) +
          hepEditor(doc, editable) +
          ta("goalsProgress", "Progress toward goals — narrative", ""));
    } else if (doc.type === "discharge") {
      sections =
        group("Summary of care", "What happened across the episode",
          ["summary"],
          ta("summary", "Summary of care", "")) +
        group("Objective", "Final measures and where the goals ended",
          ["@outcomes", "@goals"],
          outcomeEditor(doc, editable) +
          goalsEditor(doc, editable)) +
        group("Outcome", "How the episode finished",
          ["outcome"],
          ta("outcome", "Outcome", "")) +
        group("Recommendations", "What happens after discharge",
          ["recommendations"],
          ta("recommendations", "Recommendations", ""));
    }
    /* Every visit records how long it took. No codes, units or prices on a
       note: the therapist says how long they spent with the patient, and the
       clinic manager turns that into billing from the Visit time page. */
    {
      sections += group("Time with the patient", "How long this visit took",
        ["@time"],
        timeEditor(doc, editable));
    }

    const sigBlock = `
      <div class="sig-block">
        ${doc.signatures.map((s) => `<div class="sig">✒ <b>${esc(s.name)}</b> ${s.license ? `· License ${esc(s.license)}` : ""} · ${fmtDT(s.time)} <span style="color:var(--muted)">— ${esc(s.reason)}</span></div>`).join("")}
        ${doc.amendments.map((a) => `<div class="amendment"><b>Amendment</b> · ${esc(a.name)} · ${fmtDT(a.time)}<br>${esc(a.text)}<br><small style="color:var(--muted)">Authorization reason: ${esc(a.reason)}</small></div>`).join("")}
      </div>`;

    /* The typed-findings box. With dictation paused it leads the panel — it
       is how findings reach the note, not a fallback for a missed sentence —
       and it keeps the same id and the same routeUtterance path, so one line
       in still files the measurements, the section text and the body-map pin. */
    /* One box, one gesture: type a finding, press Enter, and it is filed —
       the line becomes a point on the list right underneath, its reading goes
       to the table and its body area is pinned on the map. No "another row"
       button and no "add" step between findings: the next one is typed into
       the same box, which is cleared and keeps focus. A pasted block of lines
       files one finding per line. The ↵ button does the same as Enter for
       anyone whose on-screen keyboard hides it. */
    const entriesHead = (editable) => `<div class="transcript-head findings-head">
      <h3>Findings on this note <span class="findings-n" id="findingsCount"></span></h3>
      ${editable ? (() => {
        const aiOn = ((window.TheraSync || {}).refine || "unavailable") === "gemini";
        return `<button class="btn small" id="refineBtn"${aiOn ? "" : " disabled"} title="${aiOn
          ? "Optional — AI rewrites your entries into clear, professional note sections. You see every change and choose what to keep."
          : "AI polish isn't configured on this server — the note works the same without it"}">✦ Polish wording with AI <span class="opt-tag">optional</span></button>`;
      })() : ""}
    </div>`;
    const typedBox = (primary) => primary ? `<div class="typed-dictation typed-primary findings-box">
      <div class="findings-label-row"><label for="typedDictation">Add findings</label><button type="button" class="field-expand labelled" id="typedDictationExpand" title="Open multi-row findings composer" aria-label="Open multi-row findings composer">⤢ Add multiple</button></div>
      <p class="typed-why">Type a finding and press <kbd>Enter</kbd> — it's added straight away. Readings go to the table, the text to the right section, and body areas are pinned on the map.</p>
      <div class="finding-input">
        <textarea id="typedDictation" rows="1" enterkeyhint="enter" autocomplete="off"
          placeholder="e.g. Left knee pain 6/10, worse on stairs"></textarea>
        <button class="finding-go" id="typedDictationAdd" type="button" title="Add this finding (or press Enter)" aria-label="Add this finding">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 5v7a3 3 0 0 1-3 3H5"/><path d="m9 19-4-4 4-4"/></svg>
        </button>
      </div>
      <div class="route-log" id="routeLog" aria-live="polite"></div>
      ${entriesHead(true)}
      <div class="transcript-log findings-list" id="docTranscript"></div>
    </div>` : `<div class="typed-dictation">
      <label for="typedDictation">Type it out — anything the mic missed</label>
      <textarea id="typedDictation" rows="3" placeholder="No mic, or dictation missed something? Type here and press Enter to file it into the note (Shift+Enter for a new line)…"></textarea>
      <div class="typed-dictation-actions"><span class="hint">Enter files it · Shift+Enter = new line</span><button class="btn small ai" id="typedDictationAdd" type="button">＋ Add to note</button></div>
    </div>`;

    const carrySrc = doc.type === "daily" && editable && S.lastVisitSource ? S.lastVisitSource(doc.patientId, doc.id) : null;
    const carryNote = doc.data && doc.data.carriedFrom
      ? `<div class="banner info carry-banner" data-step="findings">Carried forward from <b>${esc(doc.data.carriedFrom.title)}</b> (${fmtDate(doc.data.carriedFrom.date)}) — review and update for today's visit before signing.</div>`
      : "";

    view.innerHTML = `
<div class="doc-page ${meta.cls}">
<div class="page-head doc-head ${meta.cls}">
  <div>
    <div class="doc-title-row"><span class="doc-tag ${meta.cls}">${meta.short}</span><h1>${esc(doc.title)}</h1></div>
    <div class="sub">created ${fmtDT(doc.createdAt)} by ${esc((S.getUser(doc.createdBy) || {}).name || "—")}</div>
  </div>
  <div class="page-actions">
    ${carrySrc ? `<button class="btn" id="carryForwardBtn" data-step="findings" type="button" title="Bring forward selected items from the patient's previous visit">Copy from last visit</button>` : ""}
    <button class="btn" id="printDocBtn" data-step="finish">Print / PDF</button>
    ${locked
      ? (canDoc ? `<button class="btn" id="amendBtn">Add amendment</button>` : "")
      : (canDoc ? `<button class="btn primary" id="signBtn">✒ Sign &amp; lock</button>` : "")}
  </div>
</div>

${locked ? `<div class="lock-banner">🔒 Signed &amp; locked. Edits require a signed amendment with an authorization reason.</div>` : ""}
${!canDoc && !locked ? `<div class="banner warn">Read-only: your account cannot edit clinical documents.</div>` : ""}
${carryNote}

<nav class="doc-jumpbar" aria-label="Jump to section">
  ${canStep ? `<button class="doc-jump doc-steps-on" type="button" id="stepsOnBtn">Step by step</button>` : ""}
  <button class="doc-jump" type="button" data-djump="#docMapCard">Body map</button>
  ${doc.type === "eval" ? `<button class="doc-jump" type="button" data-djump='details[data-group="eval:reason,precautions,pmh"]'>Intake</button>` : ""}
  ${doc.type === "eval" ? `<button class="doc-jump" type="button" data-djump='details[data-group="eval:subjective"]'>Subjective</button>` : ""}
  ${doc.type === "daily" ? `<button class="doc-jump" type="button" data-djump='details[data-group="daily:subjective"]'>Subjective</button>` : ""}
  ${doc.type === "progress" ? `<button class="doc-jump" type="button" data-djump='details[data-group="progress:currentStatus"]'>Status</button>` : ""}
  ${doc.type === "discharge" ? `<button class="doc-jump" type="button" data-djump='details[data-group="discharge:summary"]'>Summary</button>` : ""}
  ${doc.type === "eval" ? `<button class="doc-jump" type="button" data-djump='details[data-group="eval:objectiveText,@measurements,@outcomes"]'>Objective</button>` : ""}
  ${doc.type === "daily" ? `<button class="doc-jump" type="button" data-djump='details[data-group="daily:summary,@measurements"]'>Objective</button>` : ""}
  ${doc.type === "progress" ? `<button class="doc-jump" type="button" data-djump='details[data-group="progress:updatedFindings,@measurements,@outcomes"]'>Objective</button>` : ""}
  ${doc.type === "eval" ? `<button class="doc-jump" type="button" data-djump='details[data-group="eval:plan,@goals"]'>Plan &amp; HEP</button>` : ""}
  ${doc.type === "daily" ? `<button class="doc-jump" type="button" data-djump='details[data-group="daily:plan"]'>Plan &amp; HEP</button>` : ""}
  ${doc.type === "progress" ? `<button class="doc-jump" type="button" data-djump='details[data-group="progress:@goals,goalsProgress"]'>Goals &amp; HEP</button>` : ""}
  <button class="doc-jump" type="button" data-djump="#insightsCard">Insights</button>
  <button class="doc-jump doc-jump-asst" type="button" id="assistantLaunchM">${ICON.spark} Ask AI</button>
</nav>

${canStep ? `<div class="card steps-review" id="stepsReview" data-step="finish"></div>` : ""}

<div class="doc-layout">
  <div class="card map-card" id="docMapCard" data-step="findings">
    <div class="map-card-head">
      <h2>${dictationOn() ? "Dictation &amp; body map" : "Findings &amp; body map"}</h2>
      <div class="sev-legend">
        <span><i class="sev-dot sev-high"></i>severe</span>
        <span><i class="sev-dot sev-mid"></i>moderate</span>
        <span><i class="sev-dot sev-low"></i>mild</span>
        <span><i class="sev-dot sev-none"></i>resolved</span>
      </div>
    </div>
    ${!dictationOn() ? (editable ? typedBox(true) : "") : editable ? `
    <!-- Recording is the way in now, and live dictation is the deliberate
         choice below it. The order is the argument: the live pass pins a
         region the moment it hears the word and cannot take it back, so a
         patient who corrects themselves leaves a mark the therapist has to
         find and remove. Recording the visit and reading it once does not
         have that failure mode. Live is kept because it is genuinely better
         for a short daily note dictated one sentence at a time — but it is
         no longer what a therapist falls into without choosing it. -->
    <div class="rec-primary">
      <div class="rec-primary-head">
        <span>Record the visit</span>
        <select id="langSel" title="What you'll be speaking" ${editable ? "" : "disabled"}>
          ${langOptions(localStorage.getItem("therachart-lang"))}
        </select>
      </div>
      <div class="rec-bar" id="recBar">
        <div class="rec-main">
          <button class="btn rec-btn primary" id="recBtn" type="button"><span class="rec-dot"></span><span id="recBtnLabel">Record the visit</span></button>
          <button class="btn primary" id="recProcess" type="button" hidden>Process audio</button>
          <button class="btn small" id="recDiscard" type="button" hidden>Discard</button>
          <span class="rec-meta" id="recMeta">Record straight through. Nothing is written to the note until you have read what the visit said and approved it.</span>
        </div>
        <div class="rec-progress" id="recProgress" hidden></div>
      </div>
      <!-- Outside the collapsed section on purpose: a mis-transcription
           corrected during record-then-process has to be visible whether or
           not live dictation is open. -->
      <span class="dict-fixes" id="dictFixes" hidden title="A known speech-recognition misreading, corrected before it reached the note"></span>
    </div>

    <details class="live-dict">
      <summary>Or dictate live, one sentence at a time</summary>
      <p class="live-dict-why">Live dictation files each sentence as you say it, so anything the patient corrects later has to be taken off the note and the body map by hand. Good for a short daily note; for an evaluation, record the visit instead.</p>
      <div class="dict-bar">
        <button class="mic-btn" id="micBtn"><span>🎤</span><span id="micLabel">Listen &amp; dictate live</span></button>
        <span class="dict-status" id="dictStatus">Mic off</span>
        <span class="mic-level" id="micLevel" hidden title="How loud you are, and where the gate is set. Speech should push past the line; the room shouldn't.">
          <i class="mic-level-fill" id="micLevelFill"></i><i class="mic-level-bar" id="micLevelBar"></i>
        </span>
        <span class="dict-meter" id="dictMeter" hidden></span>
      </div>
    </details>` : `
    <div class="dict-bar">
      <button class="mic-btn" id="micBtn" disabled><span>🎤</span><span id="micLabel">Listen &amp; dictate live</span></button>
      <select id="langSel" title="What you'll be speaking" disabled>
        ${langOptions(localStorage.getItem("therachart-lang"))}
      </select>
      <span class="dict-status" id="dictStatus">Locked</span>
      <span class="dict-meter" id="dictMeter" hidden></span>
      <span class="dict-fixes" id="dictFixes" hidden></span>
    </div>`}
    ${dictationLine(doc)}
    <div class="figures">
      <figure><figcaption>Front <span class="hint">(patient's L on your right)</span></figcaption><div class="bodymap" id="mapFront">${figureMarkup("front")}</div></figure>
      <figure><figcaption>Back</figcaption><div class="bodymap" id="mapBack">${figureMarkup("back")}</div></figure>
    </div>
    <div class="map-notes" id="mapNotes"></div>
    <div id="cleanupSummary"></div>
    <div class="lang-mismatch" id="langMismatch" hidden></div>
    ${!dictationOn() && editable ? "" : `<div class="transcript-head" style="margin-top:12px">
      <h3>${dictationOn() ? "Transcript" : "Entries"} <span style="font-weight:400; color:var(--muted); font-size:11px">${editable ? (dictationOn() ? "click a line to edit · click the speaker tag to relabel" : "click a line to edit · ✕ deletes it and what it added") : "click a finding to see its source"}</span></h3>
      ${editable ? (() => {
        /* Disabled rather than hidden when there is no AI. A button that
           vanishes reads as a bug or a permission the therapist has lost; one
           that is visibly off, with a reason on hover, tells them the feature
           exists and is not switched on here. The dialog behind it is still
           wired as the backstop, for a server that goes unavailable between
           the page loading and the click. */
        const aiOn = ((window.TheraSync || {}).refine || "unavailable") === "gemini";
        /* With dictation paused the AI is an optional extra, not a step in
           charting: the note is complete without it, and the button offers a
           more professional, easier-to-read version for the therapist to
           accept or ignore. The review screen behind it is unchanged —
           nothing reaches the note until they approve it. */
        if (!dictationOn()) {
          return `<button class="btn small" id="refineBtn"${aiOn ? "" : " disabled"} title="${aiOn
            ? "Optional — AI rewrites your entries into clear, professional note sections. You see every change and choose what to keep."
            : "AI polish isn't configured on this server — the note works the same without it"}">✦ Polish wording with AI <span class="opt-tag">optional</span></button>`;
        }
        return `<button class="btn small" id="refineBtn"${aiOn ? "" : " disabled"} title="${aiOn
          ? "AI re-reads the whole conversation, splits patient vs clinician, and cleans up the findings"
          : "AI review isn't configured on this server — write and sign the note as usual"}">✦ Review &amp; clean up with AI</button>`;
      })() : ""}
    </div>
    <div class="transcript-log" id="docTranscript"></div>`}
    ${dictationOn() ? `<div class="interim-bar"><b>Hearing:</b><span id="interim">…</span></div>` : ""}
    ${editable && dictationOn() ? typedBox(false) : ""}
    ${editable && dictationOn() ? `
    <!-- Where the recorder controls MOVE to while a visit is being recorded.
         Empty on purpose: wireRecorder() relocates the real #recBar and the
         two meters into these slots and puts them back afterwards, so the
         buttons on the stage are the same buttons with the same listeners.
         A second copy would need its own wiring, and two record buttons that
         disagree about whether the mic is open is precisely the failure this
         screen exists to prevent. -->
    <div class="rec-stage" id="recStage" hidden>
      <div class="rec-stage-inner">
        <div class="rec-stage-who">
          <div class="rec-stage-eyebrow"><span class="rec-dot"></span>Recording this visit</div>
          <h2>${esc(S.patientName(p))}</h2>
          <div class="rec-stage-doc">${esc(doc.title)}</div>
        </div>
        <div class="rec-stage-meters" id="recStageMeters"></div>
        <div class="rec-stage-slot" id="recStageSlot"></div>
        <p class="rec-stage-note">Nothing is written to the note <i>for</i> you while you record. When you stop, the whole visit is read in one pass and you approve what goes in — so a detail the patient corrects later never reaches the chart. You can type your own notes as you go: anything you write yourself is never overwritten without you ticking it.</p>
        <button class="btn rec-stage-back" id="recStageBack" type="button">← Type in the note while this records</button>
      </div>
    </div>

    <!-- Where the recorder controls move when the therapist goes BACK to the
         note with the microphone still open. The stage exists so a running
         recorder cannot be forgotten; this bar carries that same duty in the
         one situation the stage cannot cover, which is a therapist who needs
         to type while the visit is being recorded.

         It is docked, not floating, and it holds the REAL #recBar — the same
         node, the same listeners — for exactly the reason the stage does. The
         invariant is unchanged and is the whole point: there is only ever one
         record button in the document, so two of them can never disagree
         about whether the microphone is open. -->
    <!-- What the therapist watches between pressing Stop and reading the
         review. It replaces a one-line status in the toolbar, which was the
         whole feedback for a step that can run the better part of a minute on
         a long visit — a screen that still says "Transcribing…" ninety seconds
         later is indistinguishable from one that has hung.

         The steps are the three things that genuinely happen, and no more. An
         invented fourth step with a bar creeping across it would be theatre,
         and this is the screen a therapist is staring at while wondering
         whether their visit survived. -->
    <div class="proc-stage" id="procStage" hidden>
      <div class="proc-stage-inner">
        <div class="proc-eyebrow"><span class="proc-spin"></span><span id="procScope">Processing this visit</span></div>
        <h2>${esc(S.patientName(p))}</h2>
        <div class="proc-doc">${esc(doc.title)}</div>
        <ol class="proc-steps">
          <li class="proc-step" data-step="captured">
            <span class="proc-mark"></span>
            <span class="proc-body"><b>Recording captured</b><small data-detail="captured" data-default=""></small></span>
          </li>
          <li class="proc-step" data-step="transcribe">
            <span class="proc-mark"></span>
            <span class="proc-body"><b>Transcribing what was said</b><small data-detail="transcribe" data-default="Speech only — the silence was never sent.">Speech only — the silence was never sent.</small></span>
          </li>
          <li class="proc-step" data-step="read">
            <span class="proc-mark"></span>
            <span class="proc-body"><b data-title="read" data-default="Reading the whole visit">Reading the whole visit</b><small data-detail="read" data-default="Splitting who spoke, correcting the body map, and drafting each section.">Splitting who spoke, correcting the body map, and drafting each section.</small></span>
          </li>
        </ol>
        <p class="proc-note" id="procNote" data-default="Nothing reaches the chart yet. When this finishes you get to read every line and tick what belongs.">Nothing reaches the chart yet. When this finishes you get to read every line and tick what belongs.</p>
        <div class="proc-actions" id="procActions" hidden></div>
      </div>
    </div>

    <div class="rec-dock" id="recDock" hidden>
      <div class="rec-dock-inner">
        <div class="rec-dock-who"><span class="rec-dot"></span><b>Recording</b> · ${esc(S.patientName(p))}</div>
        <div class="rec-dock-meters" id="recDockMeters"></div>
        <div class="rec-dock-slot" id="recDockSlot"></div>
        <button class="btn small rec-dock-back" id="recDockBack" type="button">Full screen ↗</button>
      </div>
    </div>` : ""}
    ${dictationOn() && S.settings().audioReview ? `<div class="audio-review" id="audioReview"></div>` : ""}
    ${!dictationOn() && editable ? "" : `<div class="route-log" id="routeLog"></div>`}
  </div>
  <div class="doc-fields ${meta.cls}">
    <div class="card doc-guide-card" id="fieldGuide"></div>
    ${sections}
    ${doc.signatures.length || doc.amendments.length ? `<div class="card doc-sig-card"><h2>Signatures &amp; amendments</h2>${sigBlock}</div>` : ""}
  </div>
</div>
<div class="card" id="insightsCard" data-step="finish"></div>
${!locked && canDoc ? `<!-- at the very end, not beside Sign & lock: a thumb reaching for one must not find the other -->
<div class="doc-end" data-step="finish"><button class="btn danger" id="deleteDocBtn" type="button">Delete draft</button></div>` : ""}
${canStep ? `<nav class="step-bar" id="stepBar" aria-label="Note steps">
  <button class="step-prev" id="stepPrev" type="button" aria-label="Previous step">${ICON.back}</button>
  <button class="step-now" id="stepNow" type="button" aria-haspopup="dialog"></button>
  <button class="step-next" id="stepNext" type="button"></button>
</nav>` : ""}
</div>`;

    // ------- shared dictation/map state -------
    const dstate = { selectedKey: null, editable };
    currentDocState = dstate;
    drawAllPoints(doc);
    drawMapNotes(doc, dstate);
    drawTranscript(doc, null, dstate);
    renderCleanupSummary(doc);
    fieldGuideSig = null;        // the host element is new; nothing to reuse
    renderFieldGuide(doc);
    view.querySelectorAll("details.doc-group").forEach((g) => {
      // step by step, every section is open: that is not the therapist's choice to remember
      g.addEventListener("toggle", () => { if (!stepsOn()) setGroupCollapsed(g.dataset.group, !g.open); });
      g.querySelector("summary").addEventListener("click", (e) => { if (stepsOn()) e.preventDefault(); });
    });
    view.querySelectorAll("[data-djump]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const target = view.querySelector(btn.dataset.djump);
        if (!target) return;
        if (target.tagName === "DETAILS" && !target.open) target.open = true;
        const y = Math.max(0, target.getBoundingClientRect().top + window.scrollY - topBarCover() - 62);
        window.scrollTo({ top: y, behavior: "smooth" });
      }));
    renderInsightsCard(doc, user);
    if (dictationOn() && S.settings().audioReview) bindAudioReview(doc, user, editable);
    const refineBtn = document.getElementById("refineBtn");
    if (refineBtn) refineBtn.addEventListener("click", () => runRefine(doc, user, dstate));
    document.getElementById("printDocBtn").addEventListener("click", () => {
      /* Re-read the document rather than printing the copy this view was
         bound with. An AI cleanup, an autosave or a sync can all have landed
         since; printing the stale copy is how a note reaches a physician
         missing the section that was just rewritten. */
      const fresh = S.getDoc(doc.id) || doc;
      printHTML(`<h1>${esc(S.currentClinicName())}</h1>
        <div class="print-muted">${esc(S.patientName(p))} · DOB ${esc(p.dob)}</div>${docPrintHtml(fresh, { includeGoals: true })}`);
    });

    // autosave + auto-grow + mobile tap-to-expand on narrative fields
    view.querySelectorAll("textarea[data-field]").forEach((t) => {
      autoSizeNoteTa(t);
      const openExpanded = () => openFocusEditor(t, {
        title: t.getAttribute("aria-label") || t.dataset.field,
        readOnly: !editable,
        ...(stepsOn() ? { actionLabel: "Next ›", onAction: (_, ed) => { ed.close(); nextFrom(t); } } : {}),
      });
      // on to the next box of this step, keyboard still up; after the last one, the next step
      const nextFrom = (from) => {
        const boxes = [...from.closest("[data-step]").querySelectorAll("textarea[data-field]")];
        const after = boxes[boxes.indexOf(from) + 1];
        if (after) after.dispatchEvent(new CustomEvent("open-editor")); else goToStep(noteSteps.at + 1);
      };
      t.addEventListener("open-editor", openExpanded);
      const expBtn = view.querySelector(`[data-fieldexpand="${t.dataset.field}"]`);
      if (expBtn) expBtn.addEventListener("click", openExpanded);
      if (editable) {
        t.addEventListener("input", () => {
          /* Typed in by hand from here on. The cleanup pass reads this and
             stops pre-ticking the field, so running a review never quietly
             replaces a paragraph the therapist wrote themselves. */
          markAiFilled(doc, t.dataset.field, false);
          S.updateDocData(doc.id, { [t.dataset.field]: t.value, aiFilled: doc.data.aiFilled }, user);
          renderFieldGuide(doc);
          autoSizeNoteTa(t);
        });
        t.addEventListener("click", (e) => {
          if (window.innerWidth <= 720 && e.isTrusted) openExpanded();
        });
      }
    });
    if (editable) {
      bindMeasurementEditor(doc, user);
      bindTimeEditor(doc, user);
      bindOutcomeEditor(doc, user);
    }
    bindHepEditor(doc, p, user, editable);
    const carryBtn = document.getElementById("carryForwardBtn");
    if (carryBtn && carrySrc) carryBtn.addEventListener("click", () => openCarryForwardModal(doc, carrySrc, user));
    // goal status is part of the plan of care, not the note body: a locked
    // note still shows the goals, but only an editable one can change them
    if (editable) bindGoalsEditor(doc, user);

    // sign / amend
    const signBtn = document.getElementById("signBtn");
    if (signBtn) signBtn.addEventListener("click", () => signModal(doc, user));
    const amendBtn = document.getElementById("amendBtn");
    if (amendBtn) amendBtn.addEventListener("click", () => amendModal(doc, user));
    const delBtn = document.getElementById("deleteDocBtn");
    if (delBtn) delBtn.addEventListener("click", () => deleteDraftModal(doc, user));

    if (canStep) startSteps(doc, view, signBtn); else noteSteps = null;

    // ------- speech -------
    if (editable) {
      if (dictationOn()) startDictation(doc, user, dstate);
      const typed = document.getElementById("typedDictation");
      const fit = () => { if (typed && typed.closest(".finding-input")) { typed.style.height = "auto"; typed.style.height = typed.scrollHeight + "px"; } };
      const submitTyped = () => {
        const text = typed.value.trim();
        if (!text) { typed.focus(); return; }
        // route each non-empty line as its own utterance so multi-line entries
        // file cleanly, the same way separate dictated sentences would
        const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
        lines.forEach((line) => routeUtterance(doc, user, line, dstate));
        if (lines.length > 1) {
          const log = document.getElementById("routeLog");
          if (log) log.textContent = `Added ${lines.length} findings — one per line.`;
        }
        typed.value = "";
        fit();
        typed.focus();
      };
      /* Enter files it (Shift+Enter keeps a line break for a long finding).
         An IME confirming a word with Enter is not a submit. Some Android
         keyboards send no usable keydown for Enter, so the line break they
         try to insert is caught as well. */
      if (typed) {
        let shiftBreak = false;
        typed.addEventListener("keydown", (e) => {
          shiftBreak = e.key === "Enter" && e.shiftKey;
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); submitTyped(); }
        });
        typed.addEventListener("beforeinput", (e) => {
          if (e.inputType !== "insertLineBreak" && e.inputType !== "insertParagraph") return;
          if (shiftBreak || e.isComposing) { shiftBreak = false; return; }
          e.preventDefault(); submitTyped();
        });
        typed.addEventListener("input", fit);
      }
      const typedAdd = document.getElementById("typedDictationAdd");
      if (typed && typedAdd) typedAdd.addEventListener("click", submitTyped);
      const openFindingsExpanded = () => {
        if (!typed) return;
        openFindingsEditor(doc, user, dstate, typed);
      };
      if (typed) {
        typed.addEventListener("click", (e) => {
          if (window.innerWidth <= 720 && e.isTrusted) openFindingsExpanded();
        });
      }
      const typedExp = document.getElementById("typedDictationExpand");
      if (typedExp) typedExp.addEventListener("click", openFindingsExpanded);
    }
  }

  /* ---- Home Exercise Program (HEP) + printable patient handout ---- */

  function hepEditor(doc, editable) {
    const list = (doc.data && doc.data.hep) || [];
    const rows = list.map((ex, i) => `
      <tr>
        <td><b>${esc(ex.name)}</b>${ex.notes ? `<div class="hint">${esc(ex.notes)}</div>` : ""}</td>
        <td class="num">${esc([ex.sets ? `${ex.sets} ×` : "", ex.reps ? `${ex.reps}` : ""].filter(Boolean).join(" ") || "—")}</td>
        <td>${esc(ex.hold || "—")}</td>
        <td>${esc(ex.frequency || "—")}</td>
        ${editable ? `<td><button class="icon-btn" type="button" data-hep-del="${i}" aria-label="Remove exercise" title="Remove">✕</button></td>` : ""}
      </tr>`).join("");
    return `
    <div class="hep-box" id="hepBox">
      <div class="hep-head">
        <div><b>Home exercise program (HEP)</b>${list.length ? ` <span class="chip muted">${list.length}</span>` : ""}</div>
        ${list.length ? `<button class="btn small" type="button" id="hepPrintBtn">Print patient handout</button>` : ""}
      </div>
      ${list.length ? `<div class="table-scroll"><table class="list hep-table">
        <thead><tr><th>Exercise</th><th>Sets × Reps</th><th>Hold</th><th>Frequency</th>${editable ? "<th></th>" : ""}</tr></thead>
        <tbody>${rows}</tbody></table></div>` : `<div class="hint" style="margin:4px 0 8px">No home exercises added yet.</div>`}
      ${editable ? `<div class="hep-form">
        <input id="hepName" class="hep-in-name" placeholder="Exercise name (e.g. Wall slides, Quad sets)" aria-label="Exercise name" />
        <input id="hepSets" class="hep-in-sm" placeholder="Sets (3)" aria-label="Sets" />
        <input id="hepReps" class="hep-in-sm" placeholder="Reps (10)" aria-label="Reps" />
        <input id="hepHold" class="hep-in-sm" placeholder="Hold (5s)" aria-label="Hold" />
        <input id="hepFreq" class="hep-in-md" placeholder="Frequency (2x/day)" aria-label="Frequency" />
        <input id="hepNotes" class="hep-in-notes" placeholder="Cues / precautions (optional)" aria-label="Exercise notes" />
        <button class="btn small primary" type="button" id="hepAddBtn">＋ Add exercise</button>
      </div>` : ""}
    </div>`;
  }

  function printHepHandout(doc, p, user) {
    const list = (doc.data && doc.data.hep) || [];
    if (!list.length) return;
    const prec = S.patientPrecautions(p);
    const html = `
      <h1>${esc(S.currentClinicName())}</h1>
      <div class="print-muted">Home Exercise Program · Printed ${fmtDate(new Date().toISOString())}</div>
      <h2>For: ${esc(S.patientNameWithPreferred(p))}</h2>
      <p style="font-size:13px; margin:0 0 10px">Prescribed by <b>${esc((S.getUser(doc.createdBy) || user || {}).name || "Your Physical Therapist")}</b> · Stop any exercise that causes sharp or worsening pain and let your therapist know at your next visit.</p>
      ${prec ? `<div style="border:1.5px solid #c22f43; background:#fde8ea; padding:8px 12px; border-radius:6px; margin-bottom:12px; font-size:13px"><b>Important precautions:</b> ${esc(prec)}</div>` : ""}
      <table>
        <thead><tr><th>#</th><th>Exercise &amp; instructions</th><th>Sets × Reps</th><th>Hold</th><th>Frequency</th><th>Mon–Sun check-off</th></tr></thead>
        <tbody>${list.map((ex, i) => `
          <tr>
            <td>${i + 1}</td>
            <td><b>${esc(ex.name)}</b>${ex.notes ? `<div class="print-muted">${esc(ex.notes)}</div>` : ""}</td>
            <td>${esc([ex.sets ? `${ex.sets} sets` : "", ex.reps ? `${ex.reps} reps` : ""].filter(Boolean).join(" × ") || "—")}</td>
            <td>${esc(ex.hold || "—")}</td>
            <td>${esc(ex.frequency || "—")}</td>
            <td style="letter-spacing:3px; white-space:nowrap">☐ ☐ ☐ ☐ ☐ ☐ ☐</td>
          </tr>`).join("")}</tbody>
      </table>`;
    printHTML(html);
  }

  function bindHepEditor(doc, p, user, editable) {
    const redraw = () => {
      const box = document.getElementById("hepBox");
      if (!box) return;
      const fresh = S.getDoc(doc.id) || doc;
      box.outerHTML = hepEditor(fresh, editable);
      bindHepEditor(fresh, p, user, editable);
    };
    const printBtn = document.getElementById("hepPrintBtn");
    if (printBtn) printBtn.addEventListener("click", () => printHepHandout(S.getDoc(doc.id) || doc, p, user));
    if (!editable) return;
    const add = () => {
      const nameEl = document.getElementById("hepName");
      const name = (nameEl && nameEl.value || "").trim();
      if (!name) { if (nameEl) nameEl.focus(); return; }
      const g = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const fresh = S.getDoc(doc.id) || doc;
      const next = [...((fresh.data && fresh.data.hep) || []), {
        id: S.uid("hep"), name, sets: g("hepSets"), reps: g("hepReps"), hold: g("hepHold"), frequency: g("hepFreq"), notes: g("hepNotes"),
      }];
      S.updateDocData(doc.id, { hep: next }, user);
      redraw();
      const n2 = document.getElementById("hepName");
      if (n2) n2.focus();
    };
    const addBtn = document.getElementById("hepAddBtn");
    if (addBtn) addBtn.addEventListener("click", add);
    ["hepName", "hepSets", "hepReps", "hepHold", "hepFreq", "hepNotes"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
    });
    document.querySelectorAll("[data-hep-del]").forEach((b) =>
      b.addEventListener("click", () => {
        const idx = Number(b.dataset.hepDel);
        const fresh = S.getDoc(doc.id) || doc;
        const next = ((fresh.data && fresh.data.hep) || []).filter((_, i) => i !== idx);
        S.updateDocData(doc.id, { hep: next }, user);
        redraw();
      }));
  }

  /* ---- Carry forward from last visit (explicit, clinician-picked) ---- */

  function openCarryForwardModal(doc, src, user) {
    const sx = src.data || {};
    const opts = [];
    if ((sx.summary || "").trim()) opts.push({ key: "summary", label: "Treatment summary", preview: sx.summary.trim() });
    if ((sx.plan || "").trim()) opts.push({ key: "plan", label: "Plan", preview: sx.plan.trim() });
    if ((sx.hep || []).length) opts.push({ key: "hep", label: `Home exercise program (${sx.hep.length} exercise${sx.hep.length === 1 ? "" : "s"})`, preview: sx.hep.map((e) => e.name).join(", ") });
    if ((sx.mapPoints || []).length) opts.push({ key: "mapPoints", label: `Active body-map areas (${sx.mapPoints.length} pin${sx.mapPoints.length === 1 ? "" : "s"})`, preview: sx.mapPoints.map((pt) => pinLabel(pt.part, pt.side)).join(", ") });
    if (!opts.length) return showToast("Nothing to carry forward from the last visit.");
    /* Anything today's note already has starts unticked, and copying it adds to
       what is there. Nothing the clinician typed today is ever replaced. */
    const today = (S.getDoc(doc.id) || doc).data || {};
    for (const o of opts) {
      o.has = o.key === "hep" ? (today.hep || []).length > 0
        : o.key === "mapPoints" ? false // only areas not already pinned are added
        : !!String(today[o.key] || "").trim();
    }
    const m = showModal(`
      <h2>Copy from last visit</h2>
      <p style="font-size:13px; color:var(--muted); margin-top:-2px">From <b>${esc(src.title)}</b> (${fmtDate(src.createdAt)}). Pick what to bring into today's draft — you can edit everything afterwards.</p>
      <div class="carry-list">
        ${opts.map((o) => `<label class="carry-opt">
          <input type="checkbox" data-carry="${o.key}"${o.has ? "" : " checked"} />
          <span><b>${esc(o.label)}</b>${o.has ? `<small class="carry-has">Today's note already has this. Tick to add the earlier ${o.key === "hep" ? "exercises" : "text"} below it.</small>` : ""}<small>${esc(o.preview.slice(0, 140))}${o.preview.length > 140 ? "…" : ""}</small></span>
        </label>`).join("")}
      </div>
      <div class="modal-actions">
        <button class="btn" id="cfCancel" type="button">Cancel</button>
        <button class="btn primary" id="cfApply" type="button">Copy selected</button>
      </div>`);
    m.querySelector("#cfCancel").addEventListener("click", closeModal);
    m.querySelector("#cfApply").addEventListener("click", () => {
      const picked = [...m.querySelectorAll("[data-carry]:checked")].map((c) => c.dataset.carry);
      if (!picked.length) return closeModal();
      const fresh = S.getDoc(doc.id) || doc;
      const patch = { carriedFrom: { docId: src.id, title: src.title, date: src.createdAt } };
      const now = fresh.data || {};
      const addText = (cur, old) => {
        const c = String(cur || "").trim(), o = String(old || "").trim();
        return !c ? old : c.includes(o) ? cur : `${c}\n${o}`;
      };
      if (picked.includes("summary")) patch.summary = addText(now.summary, sx.summary);
      if (picked.includes("plan")) patch.plan = addText(now.plan, sx.plan);
      if (picked.includes("hep")) {
        const nameOf = (e) => String(e.name || "").trim().toLowerCase();
        const have = new Set((now.hep || []).map(nameOf));
        patch.hep = (now.hep || []).concat((sx.hep || []).filter((e) => !have.has(nameOf(e))).map((e) => ({ ...e, id: S.uid("hep") })));
      }
      if (picked.includes("mapPoints")) {
        const existing = (fresh.data && fresh.data.mapPoints) || [];
        const keys = new Set(existing.map((pt) => `${pt.part}|${pt.side || ""}`));
        const copied = (sx.mapPoints || [])
          .filter((pt) => !keys.has(`${pt.part}|${pt.side || ""}`))
          .map((pt) => ({ ...pt, notes: (pt.notes || []).map((n) => ({ ...n, uttId: null })) }));
        patch.mapPoints = existing.concat(copied);
      }
      S.updateDocData(doc.id, patch, user);
      S.audit(user.id, "doc-carry-forward", `${doc.title} copied ${picked.join(", ")} from ${src.title}`);
      closeModal();
      showToast(`Copied ${picked.length} section${picked.length === 1 ? "" : "s"} from ${src.title}.`, { tone: "good" });
      render();
    });
  }

  /* ---- measurement tables ---- */

  /* ROM, AROM or PROM — one spelling, used everywhere a reading is shown,
     so the table, the printed note and the cleanup screen cannot disagree
     about which kind of range a number is. */
  const romLabel = (r) => (r && r.quality === "active" ? "AROM" : r && r.quality === "passive" ? "PROM" : "ROM");

  /* The structured form's vocabulary. Motions per joint are the standard
     goniometry set; `norm` is the usual adult reference (AAOS), shown beside
     a reading as context — never used to judge it. Joint and motion strings
     are the ones the parser writes, so a typed row and a filed one are the
     same record and trend together. */
  const ROM_SPEC = {
    shoulder: { flexion: 180, extension: 60, abduction: 180, "internal rotation": 70, "external rotation": 90 },
    elbow: { flexion: 150, extension: 0, supination: 80, pronation: 80 },
    wrist: { flexion: 80, extension: 70, "radial deviation": 20, "ulnar deviation": 30 },
    hip: { flexion: 120, extension: 30, abduction: 45, adduction: 30, "internal rotation": 45, "external rotation": 45 },
    knee: { flexion: 135, extension: 0 },
    ankle: { dorsiflexion: 20, plantarflexion: 50, inversion: 35, eversion: 15 },
    neck: { flexion: 45, extension: 45, "lateral flexion": 45, rotation: 60 },
    lumbar: { flexion: 60, extension: 25, "lateral flexion": 25, rotation: 30 },
  };
  const romNorm = (r) => { const j = ROM_SPEC[String(r.joint || "").toLowerCase()]; const n = j && j[String(r.motion || "").toLowerCase().replace(/plantar\s+flexion/, "plantarflexion")]; return n == null ? null : n; };
  const MMT_GRADES = ["5", "4+", "4", "4-", "3+", "3", "3-", "2+", "2", "2-", "1", "0"];
  const SPECIAL_TESTS = ["Neer test", "Hawkins-Kennedy test", "Empty can test", "Drop arm test", "Speed's test", "Yergason's test",
    "Apprehension test", "Lachman test", "Anterior drawer test", "Posterior drawer test", "McMurray test", "Thessaly test",
    "Valgus stress test", "Varus stress test", "Thomas test", "FABER test", "FADIR test", "Ober test", "Straight leg raise",
    "Slump test", "Spurling's test", "Phalen's test", "Tinel's sign", "Finkelstein's test", "Trendelenburg sign", "Talar tilt test", "Thompson test"];
  const MMT_MOVES = ["shoulder flexion", "shoulder abduction", "shoulder external rotation", "shoulder internal rotation", "elbow flexion",
    "elbow extension", "wrist extension", "grip", "hip flexion", "hip extension", "hip abduction", "hip adduction", "knee extension",
    "knee flexion", "ankle dorsiflexion", "ankle plantarflexion", "quadriceps", "hamstrings", "gluteus medius", "deltoid"];
  // which add-form tab is showing — a view preference, kept out of the doc
  let measFormType = "rom";

  /* One line naming a reading — the finding's receipt chip uses it. */
  function readingLabel(kind, m) {
    const side = m.side ? `${m.side} ` : "";
    if (kind === "rom") return `${romLabel(m)} ${side}${m.joint} ${m.motion} ${m.degrees}°`;
    if (kind === "mmt") return `Strength ${side}${m.context || ""} ${m.grade}`.replace(/\s+/g, " ");
    if (kind === "special") return `${m.name} ${m.result}`;
    return `Pain ${m.score}/10`;
  }

  /* Four small tables instead of one mixed one: a range of motion, a muscle
     grade, a special test and a pain score are different kinds of reading,
     with different columns, and a single Type/Detail/Value grid made every
     one of them read the same. The form below enters a reading as its parts
     — side, joint, motion, value — so nothing depends on phrasing it right. */
  function measurementEditor(doc, editable) {
    const d = doc.data;
    const del = (kind, i) => editable ? `<button class="icon-btn" data-delmeas="${kind}:${i}" title="Remove" aria-label="Remove reading">✕</button>` : "";
    const sideCell = (s) => `<td class="meas-side">${s ? esc(cap(s)) : `<span class="muted">—</span>`}</td>`;
    const group = (title, head, rows) => rows.length ? `
      <div class="meas-group">
        <div class="meas-group-head">${title}<span class="meas-n">${rows.length}</span></div>
        <table class="list meas-table"><thead><tr>${head.map((h) => `<th${/Value|Grade|Score|Result/.test(h) ? ' class="num"' : ""}>${h}</th>`).join("")}<th></th></tr></thead>
        <tbody>${rows.join("")}</tbody></table>
      </div>` : "";
    const rom = (d.rom || []).map((r, i) => {
      const norm = romNorm(r);
      return `<tr><td class="meas-what">${esc(r.side ? r.side + " " : "")}${esc(r.joint)} ${esc(r.motion)}</td><td><span class="meas-kind">${romLabel(r)}</span></td>
        <td class="num"><b>${r.degrees}°</b>${norm != null ? `<span class="meas-norm">of ${norm}°</span>` : ""}</td><td>${del("rom", i)}</td></tr>`;
    });
    const mmt = (d.mmt || []).map((r, i) => `<tr><td class="meas-what">${esc(r.side ? r.side + " " : "")}${esc(r.context || "—")}</td><td class="num"><b>${esc(r.grade)}</b></td><td>${del("mmt", i)}</td></tr>`);
    const special = (d.special || []).map((r, i) => {
      const pos = /^pos/i.test(r.result || "");
      return `<tr><td>${esc(r.name)}</td>${sideCell(r.side)}<td class="num"><span class="meas-result ${pos ? "pos" : /^neg/i.test(r.result || "") ? "neg" : ""}">${esc(r.result)}</span></td><td>${del("special", i)}</td></tr>`;
    });
    const pain = (d.pain || []).map((r, i) => `<tr><td class="meas-what">${esc(r.location || "—")}</td>
      <td class="num"><span class="meas-pain"><span class="meas-pain-bar" style="--v:${Math.max(0, Math.min(10, Number(r.score) || 0)) * 10}%"></span><b>${r.score}/10</b></span></td><td>${del("pain", i)}</td></tr>`);
    const body = [
      group("Range of motion", ["Joint · motion", "Type", "Value"], rom),
      group("Strength (MMT)", ["Muscle / movement", "Grade"], mmt),
      group("Special tests", ["Test", "Side", "Result"], special),
      group("Pain", ["Location", "Score"], pain),
    ].join("");

    const sideSel = (id) => `<select id="${id}" aria-label="Side"><option value="">Side —</option><option value="left">Left</option><option value="right">Right</option><option value="bilateral">Both</option></select>`;
    const joints = Object.keys(ROM_SPEC);
    const pinAreas = [...new Set((d.mapPoints || []).map((p) => pinLabel(p.part, p.side).toLowerCase()))];
    const tab = (id, label) => `<button type="button" role="tab" class="meas-tab${measFormType === id ? " on" : ""}" data-mtab="${id}" aria-selected="${measFormType === id}">${label}</button>`;
    const panel = (id, inner) => `<div class="meas-panel" data-mpanel="${id}" role="tabpanel" ${measFormType === id ? "" : "hidden"}>${inner}<button class="btn small primary" type="button" data-madd="${id}">＋ Add</button></div>`;
    const form = !editable ? "" : `
  <div class="meas-form">
    <div class="meas-tabs" role="tablist" aria-label="Kind of measurement">
      ${tab("rom", "Range of motion")}${tab("mmt", "Strength")}${tab("special", "Special test")}${tab("pain", "Pain")}
    </div>
    ${panel("rom", `
      <label class="mf">Side${sideSel("mRomSide")}</label>
      <label class="mf">Joint<select id="mRomJoint">${joints.map((j) => `<option value="${j}">${cap(j)}</option>`).join("")}</select></label>
      <label class="mf">Motion<select id="mRomMotion">${Object.keys(ROM_SPEC[joints[0]]).map((m) => `<option value="${m}">${cap(m)}</option>`).join("")}</select></label>
      <label class="mf">Type<select id="mRomQual"><option value="">ROM</option><option value="active">AROM</option><option value="passive">PROM</option></select></label>
      <label class="mf mf-num">Degrees<span class="mf-unit"><input id="mRomDeg" type="number" inputmode="numeric" min="-30" max="200" placeholder="120" />°</span></label>`)}
    ${panel("mmt", `
      <label class="mf">Side${sideSel("mMmtSide")}</label>
      <label class="mf mf-wide">Muscle / movement<input id="mMmtCtx" list="mMmtList" placeholder="e.g. knee extension" /></label>
      <datalist id="mMmtList">${MMT_MOVES.map((m) => `<option value="${m}">`).join("")}</datalist>
      <label class="mf">Grade<select id="mMmtGrade">${MMT_GRADES.map((g) => `<option value="${g}/5" ${g === "4" ? "selected" : ""}>${g} / 5</option>`).join("")}</select></label>`)}
    ${panel("special", `
      <label class="mf mf-wide">Test<input id="mSpName" list="mSpList" placeholder="e.g. Lachman test" /></label>
      <datalist id="mSpList">${SPECIAL_TESTS.map((t) => `<option value="${esc(t)}">`).join("")}</datalist>
      <label class="mf">Side${sideSel("mSpSide")}</label>
      <label class="mf">Result<select id="mSpResult"><option value="positive">Positive</option><option value="negative">Negative</option><option value="equivocal">Equivocal</option></select></label>`)}
    ${panel("pain", `
      <label class="mf mf-wide">Location<input id="mPainLoc" list="mPainList" placeholder="e.g. left knee" /></label>
      <datalist id="mPainList">${pinAreas.map((a) => `<option value="${esc(a)}">`).join("")}</datalist>
      <label class="mf">Score<select id="mPainScore">${Array.from({ length: 11 }, (_, n) => `<option value="${n}" ${n === 5 ? "selected" : ""}>${n} / 10</option>`).join("")}</select></label>`)}
    <span class="outcome-err" id="measErr"></span>
    <details class="meas-quick"><summary>Or type it in one line</summary>
      <input id="measInput" aria-label="Add a measurement" placeholder='e.g. "left knee flexion 95 degrees" — press Enter' />
    </details>
  </div>`;
    return `
<div class="field"><label>Objective measurements</label>
  <div class="meas-groups" id="measTable">${body || `<div class="empty-state" style="padding:10px">None yet — add one below, or ${dictationOn() ? "dictate" : "type"} it as a finding, e.g. “shoulder flexion 120 degrees”, “quad strength 4 out of 5”, “positive Neer test”.</div>`}</div>
  ${form}
</div>`;
  }

  /* ---------- Time with the patient ----------

     What the therapist records about the visit for the clinic's books is how
     long it took — nothing else. Codes, units and prices are the manager's
     job and live on the Visit time page, so a therapist finishing a note is
     never doing billing arithmetic between patients.

     Stored as doc.data.timeLog = { minutes, start, end }. Start and finish
     are optional; when both are filled they set the total, which can still be
     typed or tapped (15/30/45/60/90) directly. */
  const TIME_PICKS = [15, 30, 45, 60, 90];
  const visitMinutes = (doc) => Math.max(0, Math.round(Number(((doc.data || {}).timeLog || {}).minutes) || 0));
  const fmtMinutes = (m) => {
    if (!m) return "—";
    const h = Math.floor(m / 60), mm = m % 60;
    return h ? `${h} h${mm ? ` ${mm} min` : ""}` : `${mm} min`;
  };
  function timeEditor(doc, editable) {
    const t = doc.data.timeLog || {};
    const mins = visitMinutes(doc);
    const dis = editable ? "" : "disabled";
    return `
<div class="field time-field" id="timeField">
  <label for="timeMinutes">Total time with the patient</label>
  <div class="time-main">
    <div class="time-mins"><input id="timeMinutes" type="number" inputmode="numeric" min="0" max="720" step="1"
      value="${mins || ""}" placeholder="0" aria-describedby="timeHint" ${dis}/><span>min</span></div>
    ${editable ? `<div class="time-chips" role="group" aria-label="Quick pick">${TIME_PICKS.map((m) =>
      `<button type="button" class="time-chip${mins === m ? " on" : ""}" data-timeset="${m}" aria-pressed="${mins === m}">${m}</button>`).join("")}</div>` : ""}
  </div>
  <div class="time-span">
    <label>Started<input type="time" id="timeStart" value="${esc(t.start || "")}" ${dis}/></label>
    <label>Finished<input type="time" id="timeEnd" value="${esc(t.end || "")}" ${dis}/></label>
    ${editable ? `<button class="btn small" type="button" id="timeNow">Finished now</button>` : ""}
  </div>
  <p class="hint" id="timeHint">Start and finish are optional — fill both and the total works itself out. No billing here: the clinic manager does that from this time.</p>
</div>`;
  }

  function bindTimeEditor(doc, user) {
    const box = document.getElementById("timeField");
    if (!box) return;
    const minsEl = document.getElementById("timeMinutes");
    const startEl = document.getElementById("timeStart");
    const endEl = document.getElementById("timeEnd");
    const toMin = (v) => { const m = /^(\d{1,2}):(\d{2})/.exec(v || ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
    const save = (patch) => {
      doc.data.timeLog = { ...(doc.data.timeLog || {}), ...patch };
      S.updateDocData(doc.id, { timeLog: doc.data.timeLog }, user);
      const m = visitMinutes(doc);
      if (document.activeElement !== minsEl) minsEl.value = m || "";
      box.querySelectorAll("[data-timeset]").forEach((b) => {
        const on = Number(b.dataset.timeset) === m;
        b.classList.toggle("on", on); b.setAttribute("aria-pressed", on);
      });
      // the group's n/1 chip in its header
      const grp = box.closest(".doc-group");
      const chip = grp && grp.querySelector(".doc-group-count");
      if (chip) { chip.textContent = `${m ? 1 : 0}/1`; chip.className = `chip ${groupTone(m ? 1 : 0, 1)} doc-group-count`; }
      renderFieldGuide(doc);
    };
    const fromSpan = () => {
      const a = toMin(startEl.value), b = toMin(endEl.value);
      const patch = { start: startEl.value || "", end: endEl.value || "" };
      if (a != null && b != null) patch.minutes = (b - a + 1440) % 1440; // past midnight wraps
      save(patch);
    };
    minsEl.addEventListener("change", () => save({ minutes: Math.max(0, Math.min(720, Math.round(Number(minsEl.value) || 0))) }));
    startEl.addEventListener("change", fromSpan);
    endEl.addEventListener("change", fromSpan);
    box.querySelectorAll("[data-timeset]").forEach((b) => b.addEventListener("click", () => {
      save({ minutes: Number(b.dataset.timeset) });
      minsEl.value = b.dataset.timeset;
    }));
    const now = document.getElementById("timeNow");
    if (now) now.addEventListener("click", () => {
      const d = new Date();
      endEl.value = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      fromSpan();
    });
  }

  /* ---------- Outcome measures ---------- */

  /* Standardised scores are what a payer or referrer actually reads as proof
     of progress. Recorded here per visit; trended across the episode on the
     patient's Overview. */
  /* Which outcome rows are showing their answer sheet. Per note, and held
     outside the doc so opening one to check an item never counts as an edit
     to the record. */
  let openOutcomeItems = {};

  /* The score this patient had on the same measure at their last note before
     this one — what a payer, a referrer and the therapist all compare it to. */
  function priorOutcome(doc, toolId) {
    const mine = (doc.createdAt || "").slice(0, 10);
    const prior = S.outcomeSeries(doc.patientId)
      .filter((s) => s.toolId === toolId && s.docId !== doc.id && (!mine || s.date <= mine));
    return prior.length ? prior[prior.length - 1] : null;
  }

  /* One card per measure rather than a row in a bare table: the score is read
     against its scale (where 52 sits on 0–80, and which way is better), and
     against last time — the change and whether it reaches the measure's
     minimal clinically important difference. */
  function outcomeEditor(doc, editable) {
    const list = doc.data.outcomes || [];

    const cards = list.map((o, i) => {
      const tool = CL.findTool(o.toolId);
      if (!tool) return "";
      const spec = CL.itemsFor(o.toolId);
      const answers = o.items || [];
      const scored = spec ? CL.scoreFromItems(o.toolId, answers) : null;
      const open = !!openOutcomeItems[o.toolId];

      /* A score COMPUTED from the answer sheet is not typeable — the sum is
         the instrument's, and letting it be overwritten by hand is how a
         total stops matching the items printed underneath it. Recorded as a
         single number (the usual case, and every older record) it stays a
         plain input. */
      const fromItems = !!(scored && scored.ok && answers.length);
      const scoreCell = fromItems
        ? `<b class="om-score-big">${scored.score}</b>`
        : editable
          ? `<input type="number" step="0.5" min="${tool.min}" max="${tool.max}" data-outcome="${i}" value="${o.score}" class="om-score-input" aria-label="${esc(tool.name)} score" />`
          : `<b class="om-score-big">${o.score}</b>`;

      const v = Number(fromItems ? scored.score : o.score);
      const pct = Math.max(0, Math.min(100, ((v - tool.min) / ((tool.max - tool.min) || 1)) * 100));
      const prior = priorOutcome(doc, o.toolId);
      let trend = `<span class="om-trend first">First time recorded</span>`;
      if (prior && isFinite(Number(prior.score))) {
        const raw = v - Number(prior.score);
        const better = tool.better === "up" ? raw : -raw;
        const meaningful = Math.abs(better) >= tool.mcid;
        const cls = !raw ? "flat" : better > 0 ? (meaningful ? "better" : "slight") : (meaningful ? "worse" : "slight");
        trend = `<span class="om-trend ${cls}">${raw > 0 ? "▲" : raw < 0 ? "▼" : "■"} ${raw > 0 ? "+" : ""}${Math.round(raw * 10) / 10}
          since ${esc(fmtDate(prior.date))} (${esc(String(prior.score))}) · ${!raw ? "no change" : meaningful ? (better > 0 ? "meaningful improvement" : "meaningful decline") : `under the ${tool.mcid}-point MCID`}</span>`;
      }

      const itemGrid = !open || !spec ? "" : `
          <div class="om-items">
            <div class="om-items-head">
              <b>${esc(tool.name)} answer sheet</b>
              <span class="hint">${spec.count} item${spec.count > 1 ? "s" : ""}, each ${spec.min}–${spec.max}${spec.named ? " · name the activity the patient chose" : ""}</span>
            </div>
            <div class="om-grid">
              ${Array.from({ length: spec.count }, (_, n) => `
                <label class="om-item">
                  ${spec.named
                    ? `<input class="om-label" data-omlabel="${i}:${n}" value="${esc((o.labels || [])[n] || "")}" placeholder="Activity ${n + 1}" ${editable ? "" : "disabled"} />`
                    : `<span class="om-n">${n + 1}</span>`}
                  <input type="number" class="om-score" data-omitem="${i}:${n}" min="${spec.min}" max="${spec.max}"
                    value="${answers[n] === undefined || answers[n] === null ? "" : answers[n]}" ${editable ? "" : "disabled"} />
                </label>`).join("")}
            </div>
            <div class="om-items-foot">
              ${scored && scored.answered
                ? `<b>${scored.answered}</b> of ${scored.of} answered · scores <b>${scored.score}${esc(tool.unit)}</b>${
                    /* A half-filled questionnaire totals to a number that
                       looks like severe disability and is really an unanswered
                       form. Never let that pass as the instrument's score. */
                    scored.complete ? "" : ` <span class="om-partial">— incomplete, not the ${esc(tool.name)} score yet</span>`}`
                : `Nothing answered yet.`}
              ${/* only where it adds something the line above hasn't already
                     said — "Nothing answered yet. No items answered yet." */
                scored && scored.error && scored.answered
                  ? `<span class="om-partial"> ${esc(scored.error)}</span>` : ""}
            </div>
          </div>`;

      return `<div class="om-card">
        <div class="om-card-head">
          <div class="om-name"><b>${esc(tool.name)}</b><span>${esc(tool.full)}</span></div>
          ${editable ? `<button class="icon-btn" data-deloutcome="${i}" title="Remove" aria-label="Remove ${esc(tool.name)}">✕</button>` : ""}
        </div>
        <div class="om-card-body">
          <span class="score-cell">${scoreCell}<span class="score-unit">${esc(tool.unit)}</span></span>
          <div class="om-scale" title="${tool.min}–${tool.max}, ${tool.better === "up" ? "higher" : "lower"} is better">
            <div class="om-track ${tool.better === "up" ? "up" : "down"}"><span class="om-mark" style="left:${pct}%"></span></div>
            <div class="om-scale-ends"><span>${tool.min}</span><span>${tool.better === "up" ? "higher is better →" : "← lower is better"}</span><span>${tool.max}</span></div>
          </div>
        </div>
        <div class="om-card-foot">
          ${trend}
          ${spec ? `<button class="btn small om-toggle" data-omopen="${esc(o.toolId)}" type="button">${open ? "Hide items" : `Answer sheet (${(scored && scored.answered) || 0}/${spec.count})`}</button>` : ""}
        </div>
        ${itemGrid}
      </div>`;
    }).join("");

    const first = CL.OUTCOME_TOOLS[0];
    return `
<div class="field" id="outcomeField">
  <label>Outcome measures</label>
  <div class="om-cards">${cards || `<div class="empty-state" style="padding:10px">None recorded${editable ? ` — add one below, or ${dictationOn() ? "dictate" : "type"} it as a finding, e.g. “LEFS 52 out of 80”.` : "."}</div>`}</div>
  ${editable ? `<div class="om-add">
    <label class="mf mf-wide">Measure<select id="outcomeTool">${CL.OUTCOME_TOOLS.map((t) => `<option value="${t.id}">${t.name} — ${esc(t.full)}</option>`).join("")}</select></label>
    <label class="mf mf-num">Score<span class="mf-unit"><input type="number" step="0.5" id="outcomeScore" placeholder="${first.min}–${first.max}" /><span id="outcomeUnit">${esc(first.unit)}</span></span></label>
    <button class="btn small primary" id="addOutcomeBtn" type="button">＋ Record score</button>
    <button class="btn small" id="addOutcomeItemsBtn" type="button" title="Add the measure and open its answer sheet — the score is worked out from the items">Score item by item</button>
    <span class="outcome-err" id="outcomeErr"></span>
  </div>
  <div class="hint" style="margin-top:6px">Item scores are entered from the clinic's own copy of the form — TheraChart holds each instrument's structure and scoring, not its licensed wording.</div>` : ""}
</div>`;
  }

  function bindOutcomeEditor(doc, user) {
    const persist = () => { S.updateDocData(doc.id, doc.data, user); render(); };

    document.querySelectorAll("[data-deloutcome]").forEach((b) =>
      b.addEventListener("click", () => {
        doc.data.outcomes.splice(Number(b.dataset.deloutcome), 1);
        persist();
      }));

    document.querySelectorAll("[data-outcome]").forEach((el) =>
      el.addEventListener("change", () => {
        const o = doc.data.outcomes[Number(el.dataset.outcome)];
        if (!o) return;
        const v = CL.validateScore(o.toolId, el.value);
        if (!v.ok) return alertBanner(v.error);
        o.score = v.value;
        persist();
      }));

    // opening an answer sheet is a view, not an edit — no write, no re-render
    // of the whole note
    document.querySelectorAll("[data-omopen]").forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.dataset.omopen;
        openOutcomeItems[id] = !openOutcomeItems[id];
        refreshOutcomes(doc, user);
      }));

    document.querySelectorAll("[data-omitem]").forEach((el) =>
      el.addEventListener("change", () => {
        const [oi, n] = el.dataset.omitem.split(":").map(Number);
        const o = doc.data.outcomes[oi];
        const spec = o && CL.itemsFor(o.toolId);
        if (!o || !spec) return;
        if (!o.items) o.items = [];
        const raw = el.value.trim();
        o.items[n] = raw === "" ? null : Number(raw);
        /* The reported score follows the items the moment one changes. It is
           the instrument's arithmetic, not the therapist's, and a total left
           behind by an edited item is the bug this whole feature exists to
           remove. Held at the last complete value while the form is being
           filled, so the row does not read as a plummeting score mid-entry. */
        const out = CL.scoreFromItems(o.toolId, o.items);
        if (out.ok && out.complete) o.score = out.score;
        persist();
      }));

    document.querySelectorAll("[data-omlabel]").forEach((el) =>
      el.addEventListener("change", () => {
        const [oi, n] = el.dataset.omlabel.split(":").map(Number);
        const o = doc.data.outcomes[oi];
        if (!o) return;
        if (!o.labels) o.labels = [];
        o.labels[n] = el.value.trim();
        persist();
      }));

    const addTool = () => document.getElementById("outcomeTool").value;
    /* The score box says the chosen measure's range and unit, and "item by
       item" is only offered for a measure that has items. */
    const toolSel = document.getElementById("outcomeTool");
    const syncTool = () => {
      const t = CL.findTool(toolSel.value);
      if (!t) return;
      document.getElementById("outcomeScore").placeholder = `${t.min}–${t.max}`;
      document.getElementById("outcomeUnit").textContent = t.unit;
      document.getElementById("addOutcomeItemsBtn").hidden = !CL.itemsFor(t.id);
      document.getElementById("outcomeErr").textContent = "";
    };
    if (toolSel) { toolSel.addEventListener("change", syncTool); syncTool(); }
    const add = document.getElementById("addOutcomeBtn");
    if (add) add.addEventListener("click", () => {
      const toolId = addTool();
      const raw = document.getElementById("outcomeScore").value;
      const err = document.getElementById("outcomeErr");
      const v = CL.validateScore(toolId, raw);
      if (!v.ok) { err.textContent = v.error; return; }
      if (!doc.data.outcomes) doc.data.outcomes = [];
      const existing = doc.data.outcomes.find((o) => o.toolId === toolId);
      // one score per tool per visit — re-recording replaces rather than stacks
      if (existing) existing.score = v.value;
      else doc.data.outcomes.push({ toolId, score: v.value });
      persist();
    });

    const addItems = document.getElementById("addOutcomeItemsBtn");
    if (addItems) addItems.addEventListener("click", () => {
      const toolId = addTool();
      const err = document.getElementById("outcomeErr");
      if (!CL.itemsFor(toolId)) {
        err.textContent = `${(CL.findTool(toolId) || {}).name || "That measure"} is a single reading, not a questionnaire.`;
        return;
      }
      if (!doc.data.outcomes) doc.data.outcomes = [];
      if (!doc.data.outcomes.some((o) => o.toolId === toolId)) {
        doc.data.outcomes.push({ toolId, score: 0, items: [] });
      }
      openOutcomeItems[toolId] = true;
      persist();
    });
  }

  /* Repaint the outcome table alone. Opening an answer sheet must not redraw
     the note — a therapist mid-sentence in Assessment would lose their
     cursor to a control that changed nothing about the record. */
  function refreshOutcomes(doc, user) {
    const holder = document.getElementById("outcomeField");
    if (!holder) return render();
    const temp = document.createElement("div");
    temp.innerHTML = outcomeEditor(doc, doc.status !== "signed" && S.canDocument(S.currentUser()));
    holder.replaceWith(temp.firstElementChild);
    bindOutcomeEditor(doc, user);
  }

  /* ---------- Plan-of-care goals (patient-level, edited from a note) ---------- */

  // whether the suggestions panel is expanded — a view preference, kept out
  // of the document so opening it is never an edit
  let goalSuggestOpen = false;

  function goalsEditor(doc, editable) {
    const p = S.getPatient(doc.patientId);
    const goals = S.goalsFor(doc.patientId);
    const sum = CL.goalSummary(goals, todayIso());
    const canEdit = editable && !!p;

    /* Stacked rows, not a table: this sits in the note's narrow right-hand
       column, where four columns squeeze goal text down to one word a line. */
    const rows = sum.items.map(({ goal, status }) => `
      <div class="goal-edit-row">
        <div class="goal-edit-main">
          <div class="goal-text">${esc(goal.text)}<span class="goal-term">${goal.term === "long" ? "long-term" : "short-term"}</span></div>
          ${goal.baseline || goal.target ? `<div class="goal-bt">${goal.baseline ? `from <b>${esc(goal.baseline)}</b>` : ""}${goal.baseline && goal.target ? " → " : ""}${goal.target ? `to <b>${esc(goal.target)}</b>` : ""}</div>` : ""}
        </div>
        <div class="goal-edit-controls">
          <span class="goal-state ${status.state}">${esc(status.label)}</span>
          ${canEdit
            ? `<select data-goal="${goal.id}" class="goal-status-sel" aria-label="Status of goal: ${esc(goal.text)}">${CL.GOAL_STATUS.map((s) => `<option value="${s.id}" ${(goal.status || "active") === s.id ? "selected" : ""}>${s.label}</option>`).join("")}</select>
               <button class="btn small" data-delgoal="${goal.id}" title="Remove goal">✕</button>`
            : `<span class="goal-state closed">${esc((CL.GOAL_STATUS.find((s) => s.id === (goal.status || "active")) || {}).label || "")}</span>`}
        </div>
      </div>`).join("");

    /* Prompts built from what THIS note measured. Nothing here reaches the
       plan of care until the therapist presses it, and pressing it fills the
       form below rather than committing the goal — so the wording, the target
       and the date are theirs before anything is written. Each carries the
       rule that produced it, because a therapist accepting a number should be
       able to see where it came from. */
    const suggestions = canEdit
      ? CL.suggestGoals({
          rom: doc.data.rom, mmt: doc.data.mmt, pain: doc.data.pain,
          outcomes: doc.data.outcomes,
        }, goals)
      : [];
    const suggestHtml = suggestions.length ? `
      <details class="goal-suggest" ${goalSuggestOpen ? "open" : ""}>
        <summary>✦ ${suggestions.length} goal${suggestions.length > 1 ? "s" : ""} this visit's measurements suggest</summary>
        <div class="goal-suggest-body">
          ${suggestions.map((g, i) => `
            <div class="goal-suggest-row">
              <div class="goal-suggest-main">
                <div class="goal-suggest-text">${esc(g.text)}</div>
                <div class="goal-suggest-rule">${esc(g.baseline)}${g.target ? ` → ${esc(g.target)}` : ""} · ${esc(g.rule)}</div>
              </div>
              <button class="btn small" type="button" data-usegoal="${i}">Use it</button>
            </div>`).join("")}
          <div class="hint">These are prompts from today's numbers, not a plan. Pressing one fills the form below — edit it before you add it.</div>
        </div>
      </details>` : "";

    return `
<div class="field">
  <label>Plan-of-care goals${sum.total ? ` — ${sum.met}/${sum.total} met` : ""}</label>
  <div class="goal-edit-list">${rows || `<div class="empty-state" style="padding:10px">No goals set${canEdit ? " — add the first one below." : "."}</div>`}</div>
  ${suggestHtml}
  ${canEdit ? `<div class="goal-add">
    <input id="goalText" aria-label="Goal" placeholder="Goal — e.g. “Climb a flight of stairs without the rail”" />
    <div class="goal-add-row">
      <input id="goalBaseline" aria-label="Baseline now" placeholder="Baseline now" />
      <input id="goalTarget" aria-label="Target" placeholder="Target" />
      <input id="goalDate" type="date" title="Target date" aria-label="Target date" />
      <select id="goalTerm" aria-label="Goal term"><option value="short">Short-term</option><option value="long">Long-term</option></select>
      <button class="btn small" id="addGoalBtn" type="button">＋ Add goal</button>
    </div>
    <span class="outcome-err" id="goalErr"></span>
  </div>` : ""}
</div>`;
  }

  function bindGoalsEditor(doc, user) {
    const redraw = () => render();

    const panel = document.querySelector(".goal-suggest");
    if (panel) panel.addEventListener("toggle", () => { goalSuggestOpen = panel.open; });

    /* Fills the form; does NOT add the goal. A suggestion the software
       committed on its own would be the software writing the plan of care. */
    const suggestions = CL.suggestGoals({
      rom: doc.data.rom, mmt: doc.data.mmt, pain: doc.data.pain, outcomes: doc.data.outcomes,
    }, S.goalsFor(doc.patientId));
    document.querySelectorAll("[data-usegoal]").forEach((b) =>
      b.addEventListener("click", () => {
        const g = suggestions[Number(b.dataset.usegoal)];
        if (!g) return;
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        set("goalText", g.text);
        set("goalBaseline", g.baseline);
        set("goalTarget", g.target);
        set("goalTerm", g.term);
        const text = document.getElementById("goalText");
        if (text) { text.focus(); text.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
      }));

    document.querySelectorAll("[data-goal]").forEach((sel) =>
      sel.addEventListener("change", () => {
        const res = S.updateGoal(doc.patientId, sel.dataset.goal, { status: sel.value }, user);
        if (res.error) return alertBanner(res.error);
        redraw();
      }));

    document.querySelectorAll("[data-delgoal]").forEach((b) =>
      b.addEventListener("click", () => {
        const res = S.deleteGoal(doc.patientId, b.dataset.delgoal, user);
        if (res.error) return alertBanner(res.error);
        redraw();
      }));

    const add = document.getElementById("addGoalBtn");
    if (add) add.addEventListener("click", () => {
      const g = (id) => (document.getElementById(id).value || "").trim();
      const res = S.addGoal(doc.patientId, {
        text: g("goalText"), baseline: g("goalBaseline"), target: g("goalTarget"),
        targetDate: g("goalDate"), term: g("goalTerm"),
      }, user);
      if (res.error) { document.getElementById("goalErr").textContent = res.error; return; }
      redraw();
    });
  }

  function bindMeasurementEditor(doc, user) {
    const save = () => { S.updateDocData(doc.id, doc.data, user); refreshMeasTable(doc); };
    document.querySelectorAll("[data-delmeas]").forEach((b) =>
      b.addEventListener("click", () => {
        const [kind, i] = b.dataset.delmeas.split(":");
        doc.data[kind].splice(Number(i), 1);
        save();
      })
    );
    const $ = (id) => document.getElementById(id);
    document.querySelectorAll("[data-mtab]").forEach((b) => b.addEventListener("click", () => {
      measFormType = b.dataset.mtab;
      document.querySelectorAll("[data-mtab]").forEach((t) => { const on = t === b; t.classList.toggle("on", on); t.setAttribute("aria-selected", on); });
      document.querySelectorAll("[data-mpanel]").forEach((p) => { p.hidden = p.dataset.mpanel !== measFormType; });
      if ($("measErr")) $("measErr").textContent = "";
    }));
    const joint = $("mRomJoint");
    if (joint) joint.addEventListener("change", () => {
      $("mRomMotion").innerHTML = Object.keys(ROM_SPEC[joint.value] || {}).map((m) => `<option value="${m}">${cap(m)}</option>`).join("");
    });
    const push = (kind, item) => {
      if (!doc.data[kind]) doc.data[kind] = [];
      doc.data[kind].push(item);
      save();
    };
    const fail = (msg, id) => { $("measErr").textContent = msg; if (id && $(id)) $(id).focus(); };
    const adders = {
      rom: () => {
        const deg = $("mRomDeg").value.trim();
        if (deg === "" || !isFinite(Number(deg))) return fail("Enter the degrees.", "mRomDeg");
        const item = { side: $("mRomSide").value || null, joint: joint.value, motion: $("mRomMotion").value, degrees: Math.round(Number(deg)) };
        if ($("mRomQual").value) item.quality = $("mRomQual").value;
        push("rom", item);
      },
      mmt: () => {
        const ctx = $("mMmtCtx").value.trim();
        if (!ctx) return fail("Name the muscle or movement tested.", "mMmtCtx");
        push("mmt", { side: $("mMmtSide").value || null, context: ctx, grade: $("mMmtGrade").value });
      },
      special: () => {
        const name = $("mSpName").value.trim();
        if (!name) return fail("Name the test.", "mSpName");
        const item = { name, result: $("mSpResult").value };
        if ($("mSpSide").value) item.side = $("mSpSide").value;
        push("special", item);
      },
      pain: () => push("pain", { score: Number($("mPainScore").value), location: $("mPainLoc").value.trim() || null }),
    };
    document.querySelectorAll("[data-madd]").forEach((b) => b.addEventListener("click", () => adders[b.dataset.madd]()));
    // Enter in any field of a panel adds that panel's reading
    document.querySelectorAll("[data-mpanel] input").forEach((inp) => inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); adders[inp.closest("[data-mpanel]").dataset.mpanel](); }
    }));
    const inp = $("measInput");
    if (inp) inp.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || !inp.value.trim()) return;
      const parsed = PR.parseUtterance(inp.value);
      const n = mergeMeasurements(doc, parsed.measurements);
      if (n) save();
      else {
        fail("No measurement recognised in that phrase — try the fields above.");
        inp.select();
      }
    });
  }

  /* One score per tool per note: saying a number twice in a session is a
     correction, not a second data point. */
  function mergeOutcomes(doc, found) {
    if (!found || !found.length) return 0;
    if (!doc.data.outcomes) doc.data.outcomes = [];
    let n = 0;
    for (const o of found) {
      const existing = doc.data.outcomes.find((x) => x.toolId === o.toolId);
      if (existing) { if (existing.score !== o.score) { existing.score = o.score; n++; } }
      else { doc.data.outcomes.push({ toolId: o.toolId, score: o.score }); n++; }
    }
    return n;
  }

  /* uttId, when given, is the entry that filed the reading — so deleting that
     entry can take its readings back with it. A reading typed straight into
     the measurement table has none, and no entry can remove it. */
  function mergeMeasurements(doc, meas, uttId) {
    let n = 0;
    for (const k of ["rom", "mmt", "special", "pain"]) {
      if (!doc.data[k]) doc.data[k] = [];
      for (const item of meas[k] || []) {
        if (uttId != null) item.uttId = uttId;
        doc.data[k].push(item); n++;
      }
    }
    return n;
  }

  /* ---- body map drawing ---- */

  const layerFor = (view) =>
    document.querySelector(`#map${view === "back" ? "Back" : "Front"} .points-layer`);

  const svgNS = "http://www.w3.org/2000/svg";
  const mkSvg = (tag, attrs) => {
    const e = document.createElementNS(svgNS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  };

  /* Draw the body chart as a callout diagram: a small severity-coloured dot
     at the exact spot, a leader line out to a numbered marker in the gutter
     beside the figure. Numbers sit OUTSIDE the mannequin and are spaced apart,
     so several findings can point at the same area and each stays legible. */
  function drawAllPoints(doc) {
    ["front", "back"].forEach((v) => { const l = layerFor(v); if (l) l.innerHTML = ""; });
    const pts = doc.data.mapPoints || [];
    // re-pin every point to the current lexicon coordinates + tag its number
    pts.forEach((pt, i) => {
      // a pin the therapist placed by hand stays exactly where they put it
      if (pt.part && !pt.manual) { const c = PR.coordForName(pt.part, pt.side); pt.x = c.x; pt.y = c.y; pt.view = c.view; }
      // display-only annotations: non-enumerable so they never get saved/synced
      Object.defineProperty(pt, "_num", { value: i + 1, configurable: true });
      Object.defineProperty(pt, "_sev", { value: severityOf(pt), configurable: true });
    });
    for (const view of ["front", "back"]) {
      const layer = layerFor(view);
      if (!layer) continue;
      const here = pts.filter((p) => p.view === view);
      for (const side of ["left", "right"]) {
        const col = here.filter((p) => (p.x <= 100 ? "left" : "right") === side).sort((a, b) => a.y - b.y);
        layoutGutter(col, side).forEach(({ pt, ly }) => drawCallout(doc, layer, pt, side, ly));
      }
    }
  }

  // spread label y-positions in a gutter so markers never overlap
  function layoutGutter(col, side) {
    const GAP = 30, MIN = 8, MAX = 452;
    let y = MIN;
    return col.map((pt) => {
      const ly = Math.min(MAX, Math.max(y, pt.y));
      y = ly + GAP;
      return { pt, ly };
    });
  }

  function drawCallout(doc, layer, pt, side, ly) {
    const lx = side === "left" ? -46 : 246; // gutter x
    const elbow = side === "left" ? -30 : 230;
    const g = mkSvg("g", { class: `point-group ${pt._sev.cls}${pt.provisional ? " provisional" : ""}` });
    g.dataset.key = pt.key;

    // leader line: dot → elbow → marker
    const line = mkSvg("polyline", {
      class: "leader",
      points: `${pt.x},${pt.y} ${elbow},${ly} ${lx + (side === "left" ? 12 : -12)},${ly}`,
    });
    const dot = mkSvg("circle", { class: "loc-dot", cx: pt.x, cy: pt.y, r: 3.6 });
    const ring = mkSvg("circle", { class: "loc-ring", cx: pt.x, cy: pt.y, r: 3.6 });
    const marker = markerShape(pt._sev.cls, lx, ly);
    const num = mkSvg("text", { class: "marker-num", x: lx, y: ly });
    num.textContent = pt._num;
    const title = document.createElementNS(svgNS, "title");
    const latest = pt.notes[pt.notes.length - 1];
    title.textContent = `${pt.side ? cap(pt.side) + " " : ""}${pt.part}${latest ? " — " + latest.summary : ""} (${pt._sev.label})`
      + (pt.provisional ? " · heard while recording, not checked yet" : "");
    marker.appendChild(title);

    g.append(line, ring, dot, marker, num);
    g.addEventListener("click", () => selectMapPoint(doc, pt.key));
    /* On an editable note the dot itself can be dragged to the exact spot.
       The hit area is far bigger than the 3.6px dot so a finger can take it. */
    if (currentDocState && currentDocState.editable) {
      const hit = mkSvg("circle", { class: "loc-hit", cx: pt.x, cy: pt.y, r: 13 });
      const t2 = document.createElementNS(svgNS, "title");
      t2.textContent = `Drag to move pin ${pt._num}`;
      hit.appendChild(t2);
      g.appendChild(hit);
      bindPinDrag(doc, pt, hit, [dot, ring], line, side, ly);
    }
    if (pt.manual) g.classList.add("manual");
    layer.appendChild(g);
  }

  /* The numbered marker's SHAPE carries severity as well as its colour, so the
     map reads on a monochrome print and for a therapist who cannot separate
     red from orange: severe is a diamond, moderate a square, mild a circle,
     resolved/denied a hexagon. The legend above the map uses the same shapes.
     Sized to roughly the same area as the r=11 circle so none looks louder. */
  function markerShape(cls, x, y) {
    if (cls === "sev-high") {
      const d = 13.5;
      return mkSvg("polygon", { class: "marker", points: `${x},${y - d} ${x + d},${y} ${x},${y + d} ${x - d},${y}` });
    }
    if (cls === "sev-mid") return mkSvg("rect", { class: "marker", x: x - 9.75, y: y - 9.75, width: 19.5, height: 19.5, rx: 3 });
    if (cls === "sev-none") {
      const r = 11.5;
      const pts = [0, 60, 120, 180, 240, 300].map((a) => {
        const t = (a * Math.PI) / 180;
        return `${(x + r * Math.cos(t)).toFixed(2)},${(y + r * Math.sin(t)).toFixed(2)}`;
      });
      return mkSvg("polygon", { class: "marker", points: pts.join(" ") });
    }
    return mkSvg("circle", { class: "marker", cx: x, cy: y, r: 11 });
  }

  function drawMapNotes(doc, dstate) {
    const box = document.getElementById("mapNotes");
    if (!box) return;
    const editable = dstate && dstate.editable;
    const pts = doc.data.mapPoints || [];
    box.innerHTML = pts.length ? pts.map((pt, i) => {
      const sev = severityOf(pt);
      const where = `${pt.side ? cap(pt.side) + " " : ""}${pt.part}`;
      return `
      <div class="map-note ${sev.cls} ${pt.provisional ? "provisional " : ""}${dstate && dstate.selectedKey === pt.key ? "selected" : ""}" data-key="${esc(pt.key)}">
        <div class="map-note-head">
          <b><span class="badge ${sev.cls}">${i + 1}</span><span class="note-part" ${editable ? `contenteditable="true" data-editpart="${esc(pt.key)}" title="Click to correct the body area — the marker re-pins to wherever you name (e.g. “back of leg”, “left knee”)"` : ""}>${esc(where)}</span><span class="sev-word">${esc(sev.label)}</span></b>
          ${pt.provisional ? `<span class="chip muted prov-chip" title="Heard while the visit was recording. The AI re-reads the whole conversation when you stop, and this may move or go.">not checked yet</span>` : ""}
          ${editable ? `<button class="btn small pin-move${dstate.movingKey === pt.key ? " on" : ""}" type="button" data-movepin="${esc(pt.key)}" aria-pressed="${dstate.movingKey === pt.key}" title="Put this pin somewhere else on the body">${dstate.movingKey === pt.key ? "Tap the body…" : "Move pin"}</button>
          <button class="icon-btn" type="button" data-delpoint="${esc(pt.key)}" title="Remove this finding" aria-label="Remove finding ${i + 1}, ${esc(where)}">✕</button>` : ""}
        </div>
        ${pt.notes.map((n, ni) => `<div>· <span class="note-summary" ${editable ? `contenteditable="true" data-editnote="${esc(pt.key)}::${ni}"` : ""}>${esc(n.summary)}</span> ${n.quote ? `<span class="quote">“${esc(n.quote)}”</span>` : ""}</div>`).join("")}
      </div>`;
    }).join("")
      : `<div class="empty-state" style="padding:8px">${dictationOn() ? "Body areas the patient mentions will be pinned here automatically." : "Body areas in your findings are pinned here automatically."}</div>`;
    /* Said once, above the list, rather than repeated on every row. The chips
       mark WHICH pins are unconfirmed; this says what unconfirmed means. */
    if (pts.some((p) => p.provisional)) {
      box.insertAdjacentHTML("afterbegin", `<div class="map-prov-note">
        Dashed pins are what the microphone has heard so far — <b>not the chart</b>.
        When you stop recording, the whole conversation is read at once and these are
        confirmed, corrected or dropped.</div>`);
    }

    box.querySelectorAll(".map-note").forEach((el) =>
      el.addEventListener("click", (e) => {
        if (e.target.closest("[contenteditable], [data-delpoint], [data-movepin]")) return;
        selectMapPoint(doc, el.dataset.key);
      })
    );
    if (editable) {
      const user = S.currentUser();
      // Rename a finding's body area — re-pin the marker to wherever it now names.
      box.querySelectorAll("[data-editpart]").forEach((el) => {
        el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } });
        el.addEventListener("blur", () => {
          const pt = (doc.data.mapPoints || []).find((x) => x.key === el.dataset.editpart);
          if (!pt) return;
          const raw = el.textContent.trim();
          // The label already carries the side word (e.g. "Left Knee"), so let the
          // typed text alone decide part + side.
          const c = PR.coordForName(raw, null);
          if (!raw || (c.part === pt.part && (c.side || null) === (pt.side || null))) {
            drawMapNotes(doc, dstate); // no real change — restore the tidy label
            return;
          }
          pt.part = c.part; pt.side = c.side || null; pt.view = c.view; pt.x = c.x; pt.y = c.y;
          delete pt.manual;
          pt.key = `${c.part}|${c.side || ""}`;
          if (dstate.selectedKey === el.dataset.editpart) dstate.selectedKey = pt.key;
          S.updateDocData(doc.id, doc.data, user);
          drawAllPoints(doc);
          drawMapNotes(doc, dstate);
        });
      });
      box.querySelectorAll("[data-editnote]").forEach((el) => {
        el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } });
        el.addEventListener("blur", () => {
          const [key, ni] = el.dataset.editnote.split("::");
          const pt = (doc.data.mapPoints || []).find((x) => x.key === key);
          if (!pt || !pt.notes[ni]) return;
          const v = el.textContent.trim();
          if (v && v !== pt.notes[ni].summary) { pt.notes[ni].summary = v; S.updateDocData(doc.id, doc.data, user); }
        });
      });
      box.querySelectorAll("[data-movepin]").forEach((b) =>
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          startPinMove(doc, dstate, dstate.movingKey === b.dataset.movepin ? null : b.dataset.movepin);
        })
      );
      box.querySelectorAll("[data-delpoint]").forEach((b) =>
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          doc.data.mapPoints = (doc.data.mapPoints || []).filter((x) => x.key !== b.dataset.delpoint);
          S.updateDocData(doc.id, doc.data, user);
          drawAllPoints(doc);
          drawMapNotes(doc, dstate);
        })
      );
    }
  }

  /* ---- moving a pin by hand ----

     The parser puts a pin on the region a finding names. When that is wrong,
     or the therapist wants it more exact (the medial joint line rather than
     "knee"), there are two ways to put it right: drag the dot on the map, or
     press Move pin on its card and tap the body where it belongs (the easier
     one on a phone). Either way the pin is marked `manual` and keeps that
     spot. If the new spot sits nearer a different body area than the pin's
     label, the therapist is offered the rename — never done for them. */
  function svgPointFor(svg, clientX, clientY) {
    const m = svg.getScreenCTM();
    if (!m) return null;
    const p = svg.createSVGPoint();
    p.x = clientX; p.y = clientY;
    const r = p.matrixTransform(m.inverse());
    return { x: Math.max(4, Math.min(196, r.x)), y: Math.max(4, Math.min(456, r.y)) };
  }
  const viewOfSvg = (svg) => (svg.closest("#mapBack") ? "back" : "front");
  const pinLabel = (part, side) => `${side ? cap(side) + " " : ""}${part}`;

  function placePin(doc, key, view, x, y) {
    const user = S.currentUser();
    const dstate = currentDocState || {};
    const pts = doc.data.mapPoints || [];
    const n = pts.findIndex((p) => p.key === key);
    const pt = pts[n];
    if (!pt) return;
    pt.x = Math.round(x * 10) / 10; pt.y = Math.round(y * 10) / 10; pt.view = view; pt.manual = true;
    dstate.movingKey = null;
    dstate.selectedKey = pt.key;
    S.updateDocData(doc.id, doc.data, user);
    endPinMoveUi();
    drawAllPoints(doc);
    drawMapNotes(doc, dstate);
    drawTranscript(doc, null, dstate);
    /* Said in the same sticky bar the instruction was in, so on a phone the
       answer is where the eye already is — not under the back figure. */
    const figs = document.querySelector(".figures");
    if (!figs) return;
    figs.insertAdjacentHTML("beforebegin", `<div class="pin-move-bar done" id="pinMoveBar" role="status">
      <span id="pinLog"></span><button class="btn small" type="button" id="pinDone">OK</button></div>`);
    const log = document.getElementById("pinLog");
    const bar = document.getElementById("pinMoveBar");
    document.getElementById("pinDone").addEventListener("click", () => bar.remove());
    /* Offer the rename only when the move clearly changed what the pin is
       on: the other side, the other view, or well away from its own region
       and much nearer another. A nudge to the exact spot on the same knee
       must not start suggesting "Leg". */
    const near = PR.nearestPart(view, pt.x, pt.y);
    const own = PR.coordForName(pt.part, pt.side);
    const ownDist = own.view === view ? Math.hypot(own.x - pt.x, own.y - pt.y) : Infinity;
    const differs = near && (near.part !== pt.part || (near.side || null) !== (pt.side || null))
      && ((near.side || null) !== (pt.side || null) || ownDist === Infinity || (ownDist > 20 && near.dist < ownDist * 0.5));
    log.innerHTML = `Pin ${n + 1} moved.${differs
      ? ` This spot is nearer <b>${esc(pinLabel(near.part, near.side))}</b> than ${esc(pinLabel(pt.part, pt.side))}. <button class="btn-link" id="pinRename" type="button">Rename to ${esc(pinLabel(near.part, near.side))}</button>`
      : ""}`;
    const rn = document.getElementById("pinRename");
    if (rn) rn.addEventListener("click", () => {
      const newKey = `${near.part}|${near.side || ""}`;
      const other = pts.find((p) => p !== pt && p.key === newKey);
      if (other) {
        // that area already has a pin: this finding joins it, at the spot just chosen
        other.notes.push(...pt.notes);
        Object.assign(other, { x: pt.x, y: pt.y, view: pt.view, manual: true });
        doc.data.mapPoints = pts.filter((p) => p !== pt);
      } else {
        Object.assign(pt, { part: near.part, side: near.side || null, key: newKey });
      }
      dstate.selectedKey = newKey;
      S.updateDocData(doc.id, doc.data, user);
      drawAllPoints(doc);
      drawMapNotes(doc, dstate);
      drawTranscript(doc, null, dstate);
      log.textContent = `Renamed to ${pinLabel(near.part, near.side)}.`;
      setTimeout(() => bar.remove(), 2500);
    });
    if (!differs) setTimeout(() => bar.remove(), 2500);
  }

  let pinMoveCleanup = null;
  function endPinMoveUi() {
    if (pinMoveCleanup) pinMoveCleanup();
    document.querySelectorAll(".figures").forEach((f) => f.classList.remove("placing"));
    const bar = document.getElementById("pinMoveBar");
    if (bar) bar.remove();
  }
  function startPinMove(doc, dstate, key) {
    endPinMoveUi();
    dstate.movingKey = key;
    drawMapNotes(doc, dstate);
    if (!key) return;
    const pts = doc.data.mapPoints || [];
    const n = pts.findIndex((p) => p.key === key);
    const pt = pts[n];
    if (!pt) return;
    startPlacing(`<b>Tap the body</b> where pin ${n + 1} (${esc(pinLabel(pt.part, pt.side))}) belongs — front or back.`,
      (view, x, y) => placePin(doc, key, view, x, y),
      () => startPinMove(doc, dstate, null));
  }

  /* One finding, its own pin. Pins are shared by region — "Head pain" and
     "Front head damage" both sit on pin 3 — so moving the PIN moved every
     finding on it, and a finding filed on the wrong pin could not be pulled
     off on its own. This takes just entry `i` off whatever pin(s) it is on and
     gives it a new pin where the therapist taps, named after that spot. */
  function startEntryPlace(doc, dstate, i) {
    const u = (doc.data.transcript || [])[i];
    if (!u) return;
    endPinMoveUi();
    startPlacing(`<b>Tap the body</b> where finding ${i + 1} (“${esc(u.text.length > 40 ? u.text.slice(0, 38) + "…" : u.text)}”) belongs — it gets its own pin.`,
      (view, x, y) => placeEntry(doc, dstate, i, view, x, y),
      () => endPinMoveUi());
  }

  function placeEntry(doc, dstate, i, view, x, y) {
    const user = S.currentUser();
    const d = doc.data;
    const u = (d.transcript || [])[i];
    if (!u) return;
    const moved = [];
    d.mapPoints = (d.mapPoints || []).map((pt) => {
      moved.push(...pt.notes.filter((n) => n.uttId === i));
      pt.notes = pt.notes.filter((n) => n.uttId !== i);
      return pt;
    }).filter((pt) => pt.notes.length);
    const near = PR.nearestPart(view, x, y, 200) || { part: "Back", side: null };
    const base = `${near.part}|${near.side || ""}`;
    let key = base;
    for (let k = 2; d.mapPoints.some((p) => p.key === key); k++) key = `${base}#${k}`;
    if (!moved.length) {
      const loose = PR.parseUtterance(u.text).loose;
      moved.push({ time: u.time || nowTime(), summary: (loose && loose.summary) || u.text, quote: "", uttId: i, marks: [[0, u.text.length, false]] });
    }
    const pt = { key, part: near.part, side: near.side || null, view, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, manual: true, notes: moved };
    d.mapPoints.push(pt);
    dstate.selectedKey = key;
    S.updateDocData(doc.id, d, user);
    endPinMoveUi();
    drawAllPoints(doc);
    drawMapNotes(doc, dstate);
    drawTranscript(doc, null, dstate);
    const figs = document.querySelector(".figures");
    if (!figs) return;
    figs.insertAdjacentHTML("beforebegin", `<div class="pin-move-bar done" id="pinMoveBar" role="status">
      <span>Finding ${i + 1} now has its own pin — <b>${d.mapPoints.length}</b>, ${esc(pinLabel(pt.part, pt.side))}. Drag the dot to fine-tune it.</span>
      <button class="btn small" type="button" id="pinDone">OK</button></div>`);
    const bar = document.getElementById("pinMoveBar");
    document.getElementById("pinDone").addEventListener("click", () => bar.remove());
    setTimeout(() => bar.isConnected && bar.remove(), 5000);
  }

  /* The tap-the-body mode both of the above use: a sticky instruction bar,
     the figures marked as a target, Escape or Cancel to back out. */
  function startPlacing(msgHtml, onPlace, onCancel) {
    const figs = document.querySelector(".figures");
    if (!figs) return;
    figs.classList.add("placing");
    figs.insertAdjacentHTML("beforebegin", `<div class="pin-move-bar" id="pinMoveBar" role="status">
      <span>${msgHtml}</span>
      <button class="btn small" type="button" id="pinMoveCancel">Cancel</button></div>`);
    // bring the bar and the figures to the tap — below the fixed top bar on a phone
    const barTop = document.getElementById("pinMoveBar").getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: Math.max(0, barTop - 76), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    document.getElementById("pinMoveCancel").addEventListener("click", onCancel);
    const onTap = (e) => {
      const svg = e.target.closest(".bodymap svg");
      if (!svg) return;
      e.preventDefault(); e.stopPropagation();
      const at = svgPointFor(svg, e.clientX, e.clientY);
      if (at) onPlace(viewOfSvg(svg), at.x, at.y);
    };
    const onKey = (e) => { if (e.key === "Escape") onCancel(); };
    figs.addEventListener("click", onTap, true);
    document.addEventListener("keydown", onKey);
    pinMoveCleanup = () => {
      figs.removeEventListener("click", onTap, true);
      document.removeEventListener("keydown", onKey);
      pinMoveCleanup = null;
    };
  }

  /* Drag the dot. Pointer events, so it is the same code for a mouse and a
     finger; the leader line follows so the callout stays attached. A press
     that barely moves is left as a click (it selects the pin). */
  function bindPinDrag(doc, pt, hit, dots, line, side, ly) {
    hit.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const svg = hit.ownerSVGElement;
      const from = { x: e.clientX, y: e.clientY };
      let moved = false, at = null;
      hit.setPointerCapture(e.pointerId);
      const elbow = side === "left" ? -30 : 230, lx = side === "left" ? -46 : 246;
      const move = (ev) => {
        if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
        moved = true;
        at = svgPointFor(svg, ev.clientX, ev.clientY);
        if (!at) return;
        [hit, ...dots].forEach((c) => { c.setAttribute("cx", at.x); c.setAttribute("cy", at.y); });
        line.setAttribute("points", `${at.x},${at.y} ${elbow},${ly} ${lx + (side === "left" ? 12 : -12)},${ly}`);
        hit.closest(".point-group").classList.add("dragging");
      };
      const up = () => {
        hit.removeEventListener("pointermove", move);
        hit.removeEventListener("pointerup", up);
        hit.removeEventListener("pointercancel", up);
        if (moved && at) {
          // swallow the click that follows a drag, so it doesn't also select
          hit.closest(".point-group").addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
          placePin(doc, pt.key, viewOfSvg(svg), at.x, at.y);
        }
      };
      hit.addEventListener("pointermove", move);
      hit.addEventListener("pointerup", up);
      hit.addEventListener("pointercancel", up);
    });
  }

  let currentDocState = null;

  function selectMapPoint(doc, key) {
    const dstate = currentDocState || {};
    dstate.selectedKey = dstate.selectedKey === key ? null : key;
    drawMapNotes(doc, dstate);
    // transcript highlight
    const pt = (doc.data.mapPoints || []).find((x) => x.key === key);
    const marksByUtt = new Map();
    if (dstate.selectedKey && pt) {
      for (const n of pt.notes) {
        if (n.uttId == null) continue;
        if (!marksByUtt.has(n.uttId)) marksByUtt.set(n.uttId, []);
        marksByUtt.get(n.uttId).push(...(n.marks || []));
      }
    }
    drawTranscript(doc, marksByUtt, dstate);
    if (dstate.selectedKey && marksByUtt.size) {
      const first = Math.min(...marksByUtt.keys());
      const target = document.querySelector(`#docTranscript [data-utt="${first}"]`);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    // flash the dot
    const g = document.querySelector(`.point-group[data-key="${CSS.escape(key)}"]`);
    if (g) { g.classList.add("flash"); setTimeout(() => g.classList.remove("flash"), 1100); }
  }

  function uttHtml(text, marks) {
    if (!marks || !marks.length) return esc(text);
    const level = new Uint8Array(text.length);
    for (const [s, e, strong] of marks) {
      const lv = strong ? 2 : 1;
      for (let i = Math.max(0, s); i < Math.min(text.length, e); i++) if (level[i] < lv) level[i] = lv;
    }
    let html = "", i = 0;
    while (i < text.length) {
      const lv = level[i];
      let j = i;
      while (j < text.length && level[j] === lv) j++;
      const chunk = esc(text.slice(i, j));
      html += lv === 2 ? `<mark class="hl strong">${chunk}</mark>` : lv === 1 ? `<mark class="hl">${chunk}</mark>` : chunk;
      i = j;
    }
    return html;
  }

  const SPEAKER_NEXT = { patient: "clinician", clinician: "", "": "patient" };
  const speakerTag = (sp) =>
    sp === "patient" ? `<span class="spk spk-patient">Patient</span>`
      : sp === "clinician" ? `<span class="spk spk-clin">Clinician</span>`
        : `<span class="spk spk-none">—</span>`;

  function drawTranscript(doc, marksByUtt, dstate) {
    const box = document.getElementById("docTranscript");
    if (!box) return;
    const editable = dstate && dstate.editable;
    const t = doc.data.transcript || [];
    /* Who spoke only means something for a recorded conversation. With
       dictation paused every entry is the therapist's own writing, so the
       patient/clinician toggle goes and each row shows when it was added. */
    const voice = dictationOn();
    /* With typed findings each entry is a point, and it says what it did: the
       pin(s) it put on the body map (tap one to find it there), how many
       readings went to the table, and which sections took its text. That is
       how a therapist checks, line by line, that the mannequin got it right. */
    const pts = doc.data.mapPoints || [];
    const receipt = (u, i) => {
      if (voice) return "";
      const pins = pts.map((pt, n) => ({ pt, n })).filter(({ pt }) => pt.notes.some((x) => x.uttId === i));
      /* Name the reading itself. "1 reading → table" told the therapist that
         SOMETHING went to the measurements and left them to go and find what;
         "Pain 8/10 → Measurements" is checkable at a glance. */
      const readings = MEASUREMENT_KEYS.flatMap((k) => (doc.data[k] || []).filter((m) => m.uttId === i).map((m) => readingLabel(k, m)));
      const fields = [...new Set(((u.filed || {}).text || []).map((x) => x.field))];
      const scores = ((u.filed || {}).outcomes || []).map((o) => { const t = CL.findTool(o.toolId); return t ? `${t.name} ${o.score}${t.unit}` : ""; }).filter(Boolean);
      const bits = [
        ...pins.map(({ pt, n }) => { const sev = severityOf(pt); return `<button class="utt-pin ${sev.cls}" type="button" data-pinjump="${esc(pt.key)}" title="Show pin ${n + 1} on the body map"><span class="badge ${sev.cls}">${n + 1}</span>${esc(`${pt.side ? cap(pt.side) + " " : ""}${pt.part}`)}</button>`; }),
        // a reading or a score is data, not a place on the body — no offer to pin it
        editable && !pins.length && !readings.length && !scores.length ? `<button class="utt-pin add" type="button" data-pinentry="${i}" title="Tap the body map to pin this finding">＋ Pin on body</button>` : "",
        ...readings.map((r) => `<span class="utt-tag" title="Added to the Objective measurements table">${esc(r)} → Measurements</span>`),
        ...scores.map((r) => `<span class="utt-tag" title="Recorded under Outcome measures">${esc(r)} → Outcomes</span>`),
        ...fields.map((f) => `<span class="utt-tag" title="This finding's sentence was added to the end of ${esc(fieldLabel(doc.type, f))}">→ ${esc(fieldLabel(doc.type, f))}</span>`),
        editable && pins.length ? `<button class="utt-move" type="button" data-pinentry="${i}" title="Take this finding off its pin and give it its own pin where you tap">Re-pin</button>` : "",
      ].filter(Boolean);
      return `<div class="utt-receipt">${bits.length ? bits.join("") : `<span class="utt-tag muted">kept as a note only</span>`}</div>`;
    };
    const countEl = document.getElementById("findingsCount");
    if (countEl) countEl.textContent = t.length ? `(${t.length})` : "";
    box.innerHTML = t.length ? t.map((u, i) => `
      <div class="utt ${voice ? "" : "utt-point "}${u.speaker ? "utt-" + u.speaker : ""}" data-utt="${i}">
        <span class="utt-meta">
          ${voice && editable
        ? `<span class="spk-toggle" data-spk="${i}" role="button" tabindex="0" title="Click to relabel speaker">${speakerTag(u.speaker || "")}</span>`
        : (voice && u.speaker ? speakerTag(u.speaker) : `<span class="utt-time">${esc(u.time || "")}</span>`)}
        </span>
        ${voice ? "" : `<span class="utt-num" aria-hidden="true">${i + 1}</span>`}
        <span class="utt-body"><span class="utt-text" ${editable ? `contenteditable="true" data-edittext="${i}"` : ""}>${uttHtml(u.text, marksByUtt ? marksByUtt.get(i) : null)}</span>${receipt(u, i)}</span>
        ${editable ? `<button class="utt-del" type="button" data-delutt="${i}" title="Delete this entry and what it added to the note" aria-label="Delete entry">✕</button>` : ""}
      </div>`).join("")
      : `<div class="empty-state" style="padding:8px">${dictationOn() ? "Everything said while listening is saved here, word for word." : "Nothing added yet — each finding you enter shows up here as its own point."}</div>`;
    if (!marksByUtt) box.scrollTop = box.scrollHeight;
    box.querySelectorAll("[data-pinentry]").forEach((b) => b.addEventListener("click", () =>
      startEntryPlace(doc, dstate, Number(b.dataset.pinentry))));
    box.querySelectorAll("[data-pinjump]").forEach((b) => b.addEventListener("click", () => {
      selectMapPoint(doc, b.dataset.pinjump);
      const g = document.querySelector(`.point-group[data-key="${CSS.escape(b.dataset.pinjump)}"]`);
      const fig = g && g.closest("figure");
      if (fig) fig.scrollIntoView({ behavior: "smooth", block: "center" });
    }));

    if (editable) {
      const user = S.currentUser();
      box.querySelectorAll("[data-edittext]").forEach((el) => {
        el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } });
        el.addEventListener("blur", () => {
          const i = Number(el.dataset.edittext);
          const u = doc.data.transcript[i];
          const v = el.textContent.trim();
          if (!u) return;
          if (!v) { el.textContent = u.text; return; }
          if (v === u.text) return;
          /* Recorded speech is the verbatim record: correcting a misheard word
             fixes the transcript, it does not re-file the visit. */
          if (voice) {
            u.text = v; u.edited = true;
            S.updateDocData(doc.id, doc.data, user);
            return;
          }
          checkEntryEdit(doc, user, dstate, i, v, el);
        });
      });
      const relabel = (i) => {
        const u = doc.data.transcript[i];
        u.speaker = SPEAKER_NEXT[u.speaker || ""];
        S.updateDocData(doc.id, doc.data, user);
        drawTranscript(doc, null, dstate);
      };
      box.querySelectorAll("[data-spk]").forEach((el) => {
        el.addEventListener("click", () => relabel(Number(el.dataset.spk)));
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); relabel(Number(el.dataset.spk)); } });
      });
      box.querySelectorAll("[data-delutt]").forEach((el) =>
        el.addEventListener("click", () => deleteEntry(doc, user, Number(el.dataset.delutt), dstate)));
    }

    /* Checked here rather than at each of the three places a transcript can
       arrive — live dictation, the visit recorder and a section's own mic all
       end up redrawing, so this is the one point that cannot be bypassed by a
       fourth path added later. It also means the evidence ACCUMULATES: live
       dictation delivers one short utterance at a time, and no single sentence
       should be enough to tell a clinic it has the wrong language set. */
    renderLangMismatch(doc, editable);
  }

  /* Take a sentence back out of a section, undoing appendField(). Returns null
     when the sentence is no longer there word for word — the therapist has
     edited it, and their edit is not ours to delete. */
  function removeSentence(text, sentence) {
    const at = (text || "").lastIndexOf(sentence);
    if (at < 0) return null;
    const head = text.slice(0, at).replace(/\s+$/, "");
    const tail = text.slice(at + sentence.length).replace(/^\.?\s*/, "");
    return head && tail ? `${head} ${tail}` : head || tail;
  }

  /* Delete one entry and everything it put in the note: its pins (and a pin
     left with no notes at all), the readings it filed, the outcome scores it
     set, and the sentences it appended to a section. An entry is the source
     of those things, so removing only the line would leave a body-map pin and
     a pain score in the chart with nothing behind them.

     Entries are addressed by position (uttId), so every later entry's pins and
     readings move down one. A short Undo puts the whole note back. */
  /* Take back everything entry i put in the note, leaving the entry itself.
     Returns the sections whose text had been edited by hand since (left as
     the therapist wrote them) and whether an outcome score changed. */
  function unfileEntry(d, i, keepPins) {
    const entry = (d.transcript || [])[i];
    const filed = (entry && entry.filed) || {};
    const keptIn = [];
    (filed.text || []).forEach(({ field, sentence }) => {
      const next = removeSentence(d[field], sentence);
      if (next === null) { if (!keptIn.includes(field)) keptIn.push(field); }
      else d[field] = next;
    });
    MEASUREMENT_KEYS.forEach((k) => { if (d[k]) d[k] = d[k].filter((m) => m.uttId !== i); });
    let outcomesChanged = false;
    (filed.outcomes || []).forEach((o) => {
      const cur = (d.outcomes || []).find((x) => x.toolId === o.toolId);
      // only if nothing since has changed it again
      if (!cur || cur.score !== o.score) return;
      if (o.prev == null) d.outcomes = d.outcomes.filter((x) => x !== cur); else cur.score = o.prev;
      outcomesChanged = true;
    });
    if (!keepPins) {
      d.mapPoints = (d.mapPoints || []).map((pt) => Object.assign(pt, { notes: pt.notes.filter((n) => n.uttId !== i) }))
        .filter((pt) => pt.notes.length);
    }
    return { keptIn, outcomesChanged };
  }

  /* An edited finding is filed again from its new wording — its sentence in
     Subjective, its readings, its scores and (unless kept) its pins — so the
     note never keeps saying what the finding no longer says. */
  function refileEntry(doc, user, dstate, i, text, keepPins) {
    const d = doc.data;
    const before = JSON.parse(JSON.stringify(d));
    const { keptIn } = unfileEntry(d, i, keepPins);
    routeUtterance(doc, user, text, dstate, true, { at: i, keepPins, skipFields: keptIn });
    S.updateDocData(doc.id, d, user);
    redrawEntryEffects(doc, user, dstate, true);
    const log = document.getElementById("routeLog");
    if (!log) return;
    log.innerHTML = `Finding ${i + 1} updated${keptIn.length
      ? ` — ${keptIn.map((f) => esc(fieldLabel(doc.type, f))).join(", ")} had been edited by hand, so it was left as you wrote it`
      : ", and the note with it"}. <button class="btn-link" id="undoEditEntry" type="button">Undo</button>`;
    document.getElementById("undoEditEntry").addEventListener("click", () => {
      Object.keys(d).forEach((k) => { if (!(k in before)) delete d[k]; });
      Object.assign(d, before);
      S.updateDocData(doc.id, d, user);
      redrawEntryEffects(doc, user, dstate, true);
      log.textContent = "Edit undone.";
    });
  }

  /* Before an edit is filed: does the new wording name a different body
     area from the pin this finding is on? "Head pain" rewritten as "Knee
     pain" would otherwise leave the pin on the head, or — re-filed silently —
     move it without the therapist noticing. So when the area changes, say
     what the pin will become and let them choose. */
  function checkEntryEdit(doc, user, dstate, i, text, el) {
    const pts = doc.data.mapPoints || [];
    const mine = pts.map((pt, n) => ({ pt, n })).filter(({ pt }) => pt.notes.some((x) => x.uttId === i));
    const parsed = PR.parseUtterance(text);
    const names = [...new Map(parsed.mentions.map((m) => [`${m.partName}|${m.side || ""}`, pinLabel(m.partName, m.side)])).values()];
    const oldKeys = new Set(mine.map(({ pt }) => `${pt.part}|${pt.side || ""}`));
    const newKeys = new Set(parsed.mentions.map((m) => `${m.partName}|${m.side || ""}`));
    const same = oldKeys.size === newKeys.size && [...oldKeys].every((k) => newKeys.has(k));
    if (same) return refileEntry(doc, user, dstate, i, text, false);

    const list = (a) => a.map((x) => `<b>${esc(x)}</b>`).join(" and ");
    const was = list(mine.map(({ pt, n }) => `pin ${n + 1}, ${pinLabel(pt.part, pt.side)}`));
    const now = list(names);
    const msg = !mine.length
      ? `Finding ${i + 1} now names ${now}. It isn't pinned yet — pin it there?`
      : !names.length
        ? `Finding ${i + 1} no longer names a body area. It is still on ${was}.`
        : `Finding ${i + 1} now names ${now}, but it is pinned on ${was}.`;
    const acts = !names.length
      ? [["keep", `Keep it on ${mine.map(({ pt }) => pinLabel(pt.part, pt.side)).join(" & ")}`], ["move", "Remove the pin"], ["undo", "Undo my edit"]]
      : !mine.length
        ? [["move", `Pin to ${names.join(" & ")}`], ["keep", "Save without a pin"], ["undo", "Undo my edit"]]
        : [["move", `Move it to ${names.join(" & ")}`], ["keep", `Keep it on ${mine.map(({ pt }) => pinLabel(pt.part, pt.side)).join(" & ")}`], ["undo", "Undo my edit"]];
    const body = el.closest(".utt-body");
    const old = body.querySelector(".utt-edit-check");
    if (old) old.remove();
    body.insertAdjacentHTML("beforeend", `<div class="utt-edit-check" role="alertdialog" aria-label="Body area changed">
      ${msg}
      <div class="acts">${acts.map(([a, label], k) => `<button class="btn small${k === 0 ? " primary" : ""}" type="button" data-editact="${a}">${esc(label)}</button>`).join("")}</div>
    </div>`);
    const box = body.querySelector(".utt-edit-check");
    box.querySelectorAll("[data-editact]").forEach((b) => b.addEventListener("click", () => {
      const a = b.dataset.editact;
      if (a === "undo") { box.remove(); el.textContent = doc.data.transcript[i].text; return; }
      refileEntry(doc, user, dstate, i, text, a === "keep");
    }));
    box.querySelector("[data-editact]").focus();
  }

  function deleteEntry(doc, user, i, dstate) {
    const d = doc.data;
    const entry = (d.transcript || [])[i];
    if (!entry) return;
    const before = JSON.parse(JSON.stringify(d));
    const { keptIn, outcomesChanged } = unfileEntry(d, i, false);

    d.transcript.splice(i, 1);
    const shift = (o) => { if (o && typeof o.uttId === "number" && o.uttId > i) o.uttId -= 1; };
    d.mapPoints.forEach((pt) => pt.notes.forEach(shift));
    MEASUREMENT_KEYS.forEach((k) => (d[k] || []).forEach(shift));

    S.updateDocData(doc.id, d, user);
    redrawEntryEffects(doc, user, dstate, outcomesChanged);

    const log = document.getElementById("routeLog");
    if (!log) return;
    log.innerHTML = `Entry deleted${keptIn.length
      ? ` — the text you edited in ${keptIn.map((f) => esc(fieldLabel(doc.type, f))).join(", ")} was left as you wrote it`
      : ", with what it added to the note"}. <button class="btn-link" id="undoDelEntry" type="button">Undo</button>`;
    document.getElementById("undoDelEntry").addEventListener("click", () => {
      Object.keys(d).forEach((k) => { if (!(k in before)) delete d[k]; });
      Object.assign(d, before);
      S.updateDocData(doc.id, d, user);
      redrawEntryEffects(doc, user, dstate, true);
      log.textContent = "Entry restored.";
    });
  }

  function redrawEntryEffects(doc, user, dstate, outcomes) {
    drawAllPoints(doc);
    drawMapNotes(doc, dstate);
    drawTranscript(doc, null, dstate);
    refreshMeasTable(doc);
    if (outcomes) refreshOutcomes(doc, user);
    document.querySelectorAll("textarea[data-field]").forEach((t) => { t.value = doc.data[t.dataset.field] || ""; autoSizeNoteTa(t); });
    renderFieldGuide(doc);
  }

  /* ---- dictation + routing ---- */

  const TREAT_RE = /\b(performed|completed|exercis\w*|therex|sets?|reps?|ultrasound|massage|stretch\w*|mobilizat\w*|manual therapy|gait|ice|heat|e-?stim\w*|modalit\w*|educat\w*|hep|home program|tens)\b/i;

  /* Dictation runs on Google Cloud Speech-to-Text (Chirp 2) under the clinic's
     BAA. There is no engine picker: the choice was never a clinical one, and
     the cheap-looking option was the one without a healthcare agreement behind
     it. See cloudEngine below.

     browserEngine (the Web Speech API) survives only as the automatic fallback
     for a server with no Google Cloud credentials — the preview and local demo.
     It streams audio to the browser vendor's consumer service, so it is never
     used where Cloud STT is configured, and the dictation bar says so. */

  function browserEngine({ lang, onText, onInterim, onStatus }) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const rec = new SR();
    let listening = false;
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = lang();
    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) onText(res[0].transcript);
        else interim += res[0].transcript;
      }
      onInterim(interim);
    };
    rec.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        listening = false;
        onStatus("Mic blocked — allow microphone access and retry.", false);
      } else if (event.error === "language-not-supported") {
        onStatus("This speech language isn't supported here — try another device, or type below.", listening);
      } else if (event.error === "network") {
        onStatus("No connection — dictation needs the internet. Type into the box below until you're back online.", listening);
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        onStatus(`Mic error: ${event.error}`, listening);
      }
    };
    rec.onend = () => { if (listening) { try { rec.start(); } catch (_) { } } };
    return {
      name: "browser",
      start() { listening = true; rec.lang = lang(); try { rec.start(); } catch (_) { } },
      stop() { listening = false; try { rec.stop(); } catch (_) { } },
      setLang(l) { rec.lang = l; },
      pending: () => 0,
    };
  }

  function encodeWav(float32, inRate, outRate = 16000) {
    // downsample (linear) + 16-bit PCM WAV encode, entirely in the page
    const ratio = inRate / outRate;
    const outLen = Math.floor(float32.length / ratio);
    const pcm = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const s = float32[i0] * (1 - frac) + (float32[Math.min(i0 + 1, float32.length - 1)] || 0) * frac;
      pcm[i] = Math.max(-1, Math.min(1, s)) * 0x7fff;
    }
    const buf = new ArrayBuffer(44 + pcm.length * 2);
    const dv = new DataView(buf);
    const str = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
    str(0, "RIFF"); dv.setUint32(4, 36 + pcm.length * 2, true); str(8, "WAVE");
    str(12, "fmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, outRate, true); dv.setUint32(28, outRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    str(36, "data"); dv.setUint32(40, pcm.length * 2, true);
    new Int16Array(buf, 44).set(pcm);
    return buf;
  }

  /* BCP-47 code Google Cloud Speech-to-Text is asked for, per UI choice.

     ONE code per choice, not two, even though the choices read "English &
     Tagalog" / "English & Cebuano": Chirp 2 refuses a list of language codes
     ("Multiple language recognition is only available in the following
     locations: eu, global, us" — and Chirp 2 does not exist in any of those),
     so a pair would fail the request outright. It does not need the list —
     Chirp 2 is a universal model and the code is a hint, not a filter. English
     spoken under fil-PH comes back as English; the hint tilts the ambiguous
     words towards Tagalog/Cebuano, which is the whole point of the pairs.

     NO ENGLISH-ONLY CHOICE, deliberately. Measured live against this project
     on a 148-word clinical script, word error rate by language code:

       American-accented English   en-US 8.8% / 13.5%  ← the only case it wins
       Filipino-accented English   en-US 27.7% / 20.3% · fil-PH 27.0% / 20.3%
                                   · ceb-PH 26.4% / 19.6%

     So en-US buys nothing for the people who will use this, and the failure is
     one-sided: Tagalog spoken while the code sits on en-US loses WHOLE
     utterances (a 4s segment came back as "oppo") and is still billed for
     them. English spoken under fil-PH costs a word or two at most. An option
     whose only effect is a cliff in one direction is not worth offering. */
  const STT_LANG = { "fil-PH": "fil-PH", "ceb-PH": "ceb-PH" };
  // Tagalog is the lingua franca; a Visayas/Mindanao clinic switches once and
  // the choice sticks. Also the fallback for a stored "en-US" from before the
  // English-only option was withdrawn.
  const STT_LANG_DEFAULT = "fil-PH";

  /* The pairing a device that has never been set starts on.

     Not STT_LANG_DEFAULT directly. The therapist's own choice is stored per
     device and still wins over this; what this decides is the case where there
     is no choice to honour — a new tablet, a cleared browser, a second profile,
     or a stored "en-US" from before the English-only option was withdrawn. All
     of those used to land on Tagalog no matter where the clinic was, which let
     a Cebuano clinic revert to the wrong pairing with nobody touching the
     control and nothing on screen saying so. The clinic sets it once, in
     Settings, for every device it will ever own. */
  const STT_LANG_LABEL = { "fil-PH": "English & Tagalog", "ceb-PH": "English & Cebuano" };
  // The half of the pairing that is actually in dispute. Both pairings carry
  // English, so "the visit sounds like English & Cebuano" names the wrong
  // thing — what the words disagree about is Tagalog vs Cebuano.
  const STT_LANG_OTHER_HALF = { "fil-PH": "Tagalog", "ceb-PH": "Cebuano" };

  function clinicLang() {
    const c = (S.settings() || {}).dictationLang;
    return STT_LANG[c] ? c : STT_LANG_DEFAULT;
  }

  // The two <option>s, with the clinic's pairing already chosen — so a note
  // opens showing what it will actually send rather than flashing Tagalog and
  // correcting itself once startDictation() runs.
  function langOptions(selected) {
    const cur = STT_LANG[selected] ? selected : clinicLang();
    return [["fil-PH", "English &amp; Tagalog"], ["ceb-PH", "English &amp; Cebuano"]]
      .map(([v, label]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${label}</option>`).join("");
  }
  // The one dictation model. Chirp 2 is GA for both languages above, and it is
  // what the per-visit cost model is priced on.
  const STT_MODEL = "chirp2";

  /* ---- side-by-side review after processing ----

     The therapist has two versions of the same visit: what they typed while it
     was happening, and what the AI produced from the recording. Neither is
     authoritative. This puts them next to each other while the patient is still
     in the room and the memory is fresh, and makes the therapist choose.

     Deliberately NOT a merge button that runs first and asks later. The note is
     a legal record they sign; a blend they did not read is exactly the failure
     this whole product is meant to avoid. Both columns are editable and
     nothing is written until Apply.

     There WAS a "Blend both" here, and it could never work. This screen is
     reached only when sync.refine is not "gemini", and that is the same
     condition that makes /api/blend-note answer 503 — so the one screen
     offering the button was the one screen guaranteed to have the service
     behind it switched off. It failed politely, which is worse than failing
     loudly: a control that never works teaches a therapist the app is
     unreliable, and they stop trusting the ones that do.

     Blending still exists where it can run — the AI review's per-section
     Blend, which only appears when the model answered in the first place. */

  const COMPARE_FIELDS = {
    eval: [["subjective", "Subjective"], ["objectiveText", "Objective"], ["assessment", "Assessment"], ["plan", "Plan"]],
    daily: [["subjective", "Subjective"], ["summary", "Treatment summary"], ["assessment", "Assessment"], ["plan", "Plan"]],
    progress: [["currentStatus", "Current status"], ["updatedFindings", "Updated findings"], ["goalsProgress", "Progress toward goals"], ["assessment", "Assessment"]],
    discharge: [["summary", "Summary of care"], ["outcome", "Outcome"], ["recommendations", "Recommendations"]],
  };

  function openCompare(doc, user) {
    const fields = COMPARE_FIELDS[doc.type] || COMPARE_FIELDS.daily;
    const mine = doc.data._preRecording || {};
    const rows = fields.filter(([k]) => (mine[k] || "").trim() || (doc.data[k] || "").trim());
    if (!rows.length) return; // nothing to compare — the AI filled empty fields

    const m = showModal(`
      <h2>Check the AI against your own notes</h2>
      <p style="font-size:13px; color:var(--muted); margin:-4px 0 14px">
        Left is what you wrote. Right is what the recording produced. Keep whichever is right,
        or edit either one. <b>Nothing changes in the note until you press Apply.</b></p>
      <div class="cmp-list">
        ${rows.map(([k, lbl], i) => `
          <div class="cmp-row" data-cmp="${k}">
            <div class="cmp-label">${esc(lbl)}</div>
            <div class="cmp-cols">
              <div class="cmp-col">
                <div class="cmp-head">Yours</div>
                <textarea class="cmp-mine" data-mine="${k}" rows="4">${esc(mine[k] || "")}</textarea>
              </div>
              <div class="cmp-col">
                <div class="cmp-head ai">From the recording</div>
                <textarea class="cmp-ai" data-ai="${k}" rows="4">${esc(doc.data[k] || "")}</textarea>
              </div>
            </div>
            <div class="cmp-actions">
              <button class="btn small" data-keep="mine:${k}" type="button">Keep mine</button>
              <button class="btn small" data-keep="ai:${k}" type="button">Keep the AI's</button>
              <span class="cmp-state" data-state="${k}"></span>
            </div>
          </div>`).join("")}
      </div>
      <div class="error" id="cmpErr" style="color:var(--danger); font-size:12.5px; min-height:16px"></div>
      <div class="modal-actions">
        <button class="btn" id="cmpCancel" type="button">Leave the note as it is</button>
        <button class="btn primary" id="cmpApply" type="button">Apply to the note</button>
      </div>`);

    const setState = (k, txt) => { const el = m.querySelector(`[data-state="${k}"]`); if (el) el.textContent = txt; };

    m.querySelectorAll("[data-keep]").forEach((b) => b.addEventListener("click", () => {
      const [which, k] = b.dataset.keep.split(":");
      const src = m.querySelector(which === "mine" ? `[data-mine="${k}"]` : `[data-ai="${k}"]`);
      const dst = m.querySelector(which === "mine" ? `[data-ai="${k}"]` : `[data-mine="${k}"]`);
      dst.value = src.value;
      setState(k, which === "mine" ? "using yours" : "using the AI's");
    }));

    m.querySelector("#cmpCancel").addEventListener("click", closeModal);
    m.querySelector("#cmpApply").addEventListener("click", () => {
      /* The right-hand column is the one that lands, because every action above
         writes its result there. Whatever the therapist is looking at is what
         gets saved — no hidden third version. */
      const patch = {};
      rows.forEach(([k]) => { patch[k] = m.querySelector(`[data-ai="${k}"]`).value.trim(); });
      S.updateDocData(doc.id, patch, user);
      delete doc.data._preRecording;
      closeModal();
      alertBanner("Note updated — read it once more before signing.");
      renderShell(location.hash, "", user, bindDoc);
    });
  }

  /* ================= RECORD-THEN-PROCESS DICTATION =================

     The therapist records the whole dictation uninterrupted, then presses
     Process. Nothing is transcribed until they do.

     WHY THIS EXISTS, AND WHY IT IS NOT batchRecognize.
     Live dictation cuts on every pause and POSTs ~54 separate clips, and Google
     rounds EVERY request up to the next second — so a visit pays roughly 27
     seconds for silence it never recorded. Sending one recording collapses that
     to a handful of rounding events.
     Google's batchRecognize would be the obvious home for a long recording, but
     it requires the audio to land in Cloud Storage first and returns a
     long-running operation. The therapist needs the result while the patient is
     still in the room, so instead the gated audio is split into chunks inside
     the SYNC limit (1 minute / 10 MB per request) and sent in parallel. Same
     billed seconds, answers in seconds, no bucket, no polling, nothing to
     clean up afterwards.

     Silence is dropped as it is captured, for the same reason live dictation
     now does it: Speech-to-Text bills by the second of audio submitted, so a
     pause costs the same as a sentence. The pre/post roll is deliberately
     generous — clipping the "no" off "no numbness" is a clinical safety event.

     Chunks are written to IndexedDB as they are captured. Six minutes of audio
     is ~11 MB, a backgrounded tab can be killed by the OS, and losing a
     therapist's whole dictation because a phone locked would be far worse than
     any amount we save. */

  const RECORD_DB = "therachart-audio";
  const CHUNK_SECONDS = 50;        // start looking for a pause here; hard ceiling is 58s
  const RECORD_MAX_MINUTES = 20;   // a hard stop, so a stuck recorder can't run away

  function audioStore() {
    return new Promise((resolve) => {
      let req;
      try { req = indexedDB.open(RECORD_DB, 1); } catch (_) { return resolve(null); }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("chunks")) db.createObjectStore("chunks", { keyPath: "id", autoIncrement: true });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null); // private mode / quota — fall back to memory only
    });
  }

  const audioTx = async (mode, fn) => {
    const db = await audioStore();
    if (!db) return null;
    return new Promise((resolve) => {
      let out = null;
      const tx = db.transaction("chunks", mode);
      out = fn(tx.objectStore("chunks"));
      tx.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      tx.onerror = () => resolve(null);
    });
  };

  const savedAudio = {
    async put(docId, pcm) { await audioTx("readwrite", (st) => st.add({ docId, pcm, at: Date.now() })); },
    async forDoc(docId) {
      const all = await audioTx("readonly", (st) => st.getAll());
      return (all || []).filter((r) => r.docId === docId).sort((a, b) => a.id - b.id);
    },
    async clear(docId) {
      const all = await audioTx("readonly", (st) => st.getAll());
      for (const r of (all || [])) if (r.docId === docId) await audioTx("readwrite", (st) => st.delete(r.id));
    },
  };

  /* ---------------- the voice gate ----------------

     Deciding "is this speech?" is what makes dictation cost speech-time rather
     than wall-clock time, and a fixed threshold got that wrong in exactly one
     situation — a room louder than the threshold.

     That case is not rare here and it is not benign. A Philippine clinic runs
     an aircon or an electric fan essentially always, and when room tone clears
     the gate, EVERY protection fails at once: noise is buffered and billed as
     speech, and because `idleMs` only accumulates on non-voiced frames, the
     microphone's own idle auto-stop never fires either. Both safeguards hang
     off this one number.

     So the number is measured instead of assumed. Sample the room before
     trusting it, set the bar above whatever the room is doing, and re-check as
     the session goes on — an aircon that cycles on mid-visit moves the floor.

     Bounded at both ends, because each end is a different failure:
       FLOOR  — a silent room must not get a hair-trigger gate that bills for
                breathing and keyboard clicks.
       CAP    — the threshold must never climb so high that real speech stops
                registering. Losing a clinician's words to save a peso is the
                worse bug by a wide margin, so the cap wins ties.

     The ambient estimate is a MINIMUM rather than a mean: if someone happens
     to be talking during calibration, the mean is their voice, but the quietest
     frame in half a second is still the room. */
  /* What we ask the browser for when we open the microphone.

     `autoGainControl` is OFF, and that is the change that matters in a busy
     clinic. Left on — which is every browser's default — the mic ramps its
     own gain up whenever the room goes quiet, which is exactly when the only
     thing left to amplify is the conversation at the next plinth. A therapist
     pausing to think had the room brought up to meet them, and the pause came
     back transcribed as somebody else's consultation.

     It also breaks the gate. voiceGate() decides speech from an RMS level
     against a rolling estimate of the room, and AGC moves both of those
     underneath it on its own schedule — the estimator is reading a signal
     something else is actively rescaling. With AGC off the level means what
     the gate assumes it means.

     Echo cancellation and noise suppression stay ON: both are narrow-band and
     do not rescale speech the way AGC does. */
  function micConstraints() {
    return {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: false,
      channelCount: 1,
    };
  }

  function voiceGate() {
    const FLOOR = 0.012;          // a silent room's bar; never gate below this
    /* The bar may never sit on top of ordinary speech. 0.05 did: a therapist
       dictating at a normal indoor level measured around 0.03-0.04 here, so a
       gate parked at the old cap heard them as silence — no transcript, no
       billing, and the idle backstop hanging up mid-visit. The cap is the one
       number protecting the clinician's words, so it is set below the quietest
       speech we are willing to lose rather than above the loudest room we
       would like to reject. */
    const CAP = 0.03;
    const MARGIN = 3;             // speech must clear the room by this factor
    const SPEECHY = 0.02;         // a "room" this loud is somebody talking
    const IDLE_MARGIN = 1.6;      // how far above the room counts as "someone is here"
    const DROPOUT = 0.0005;       // below this is a buffer glitch, not a quiet room
    const CALIBRATE_MS = 500;     // first estimate; see test()
    const WINDOW_FRAMES = 60;     // ~5s — one re-estimate per window, thereafter

    let calMs = 0, calMin = Infinity, ready = false;
    let threshold = FLOOR, room = FLOOR;
    let winMin = Infinity, winN = 0;

    const set = (ambient) => {
      room = ambient;
      threshold = Math.min(CAP, Math.max(FLOOR, ambient * MARGIN));
    };

    return {
      threshold: () => threshold,
      room: () => room,
      calibrated: () => ready,
      /* The bar the IDLE backstop asks about, which is deliberately NOT the
         billing bar. The billing bar wants a wide margin so quiet moments are
         not charged; the hang-up decision wants a narrow one, so that a room
         the billing gate has failed open on can still be recognised as a room
         with nobody in it. Without this the two failures compounded: a gate
         sitting under the room tone marked every frame "speech", so the idle
         timer never advanced and the microphone ran until someone noticed. */
      idleBar: () => Math.max(FLOOR, room * IDLE_MARGIN),
      /** Is this frame speech? */
      test(rms, ms) {
        /* Track the room from a rolling MINIMUM of every frame, speech
           included, because in any five seconds of a real visit there is a gap
           between words and the quietest frame in that window is the room.

           The old estimator only sampled frames it had already judged to be
           silence, which meant it could ratchet the bar DOWN and never back
           up. That made the first 500ms load-bearing in a way it could not
           support: it was the single moment the gate could ever learn that a
           room was loud, and if the therapist was already talking through it —
           which is what people do — the bar stayed at the floor for the whole
           visit. Room tone then read as speech forever: billed as speech, and
           invisible to the idle backstop, which is the runaway this gate
           exists to prevent. Sampling everything lets the estimate move in
           both directions, and demotes calibration to a head start.

           A frame below DROPOUT is a glitch rather than a quiet room; letting
           one drag the floor to zero would pin the bar at FLOOR again. */
        if (rms > DROPOUT) {
          winMin = Math.min(winMin, rms);
          if (++winN >= WINDOW_FRAMES) { set(winMin); winMin = Infinity; winN = 0; }
        }

        if (!ready) {
          calMin = Math.min(calMin, rms);
          calMs += ms;
          if (calMs >= CALIBRATE_MS) {
            /* If the QUIETEST frame of the calibration window is already
               speech-loud, nobody sampled a room — the therapist was talking
               through it, and calMin is their voice. Discard the window and
               stay on FLOOR; the rolling estimate above corrects it either way
               within a few seconds. */
            if (calMin < SPEECHY) set(calMin);
            ready = true;
          }
          // during calibration fall back to the fixed floor, so a therapist who
          // starts talking immediately doesn't lose their first half-second
          return rms > FLOOR;
        }
        return rms > threshold;
      },
    };
  }

  /* Capture gated audio and hand back one Float32Array per ~55s chunk. */
  function recorderEngine({ docId, onLevel, onElapsed, onStop, onChunk, billedSoFar, ceilingSeconds }) {
    let ctx = null, stream = null, proc = null, on = false;
    let chunk = [], chunkSamples = 0, voicedMs = 0, tailMs = 0, totalMs = 0;
    let preRoll = [];
    const PRE_ROLL_CHUNKS = 4, POST_ROLL = 350;
    const chunks = [];   // in-memory mirror of what is in IndexedDB
    const gate = voiceGate();
    // the visit's ceiling counts what earlier recordings on this note already
    // billed, or "record more" would walk straight around it
    const priorSec = Number(billedSoFar) || 0;
    const ceilSec = Number(ceilingSeconds) || 0;

    const flushChunk = async () => {
      if (!chunk.length) return;
      const flat = new Float32Array(chunk.reduce((n, a) => n + a.length, 0));
      let off = 0; for (const a of chunk) { flat.set(a, off); off += a.length; }
      chunk = []; chunkSamples = 0;
      const made = { pcm: flat, rate: ctx ? ctx.sampleRate : 16000 };
      const index = chunks.length;
      chunks.push(made);
      try { await savedAudio.put(docId, flat); } catch (_) { /* memory copy still holds it */ }
      /* Handed over AFTER it is on disk, and never awaited. A chunk closes at
         a pause in the conversation, which is exactly the moment the recorder
         must not be blocked on a network call — the next words are already
         arriving. Whatever the caller does with it, it does on its own time. */
      if (onChunk) { try { onChunk(made, index); } catch (_) { } }
    };

    return {
      voicedSeconds: () => voicedMs / 1000,
      chunks: () => chunks,
      async start() {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
        } catch (e) { console.error("[recorder] microphone unavailable:", e); return false; }
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        const src = ctx.createMediaStreamSource(stream);
        proc = ctx.createScriptProcessor(4096, 1, 1);
        const perChunk = CHUNK_SECONDS * ctx.sampleRate;
        proc.onaudioprocess = (e) => {
          if (!on) return;
          const data = e.inputBuffer.getChannelData(0);
          const ms = (data.length / ctx.sampleRate) * 1000;
          totalMs += ms;
          let rms = 0;
          for (let i = 0; i < data.length; i += 8) rms += data[i] * data[i];
          rms = Math.sqrt(rms / (data.length / 8));
          const voiced = gate.test(rms, ms);

          if (voiced) {
            if (!chunk.length && preRoll.length) {
              for (const p of preRoll) { chunk.push(p); chunkSamples += p.length; }
              preRoll = [];
            }
            chunk.push(new Float32Array(data)); chunkSamples += data.length;
            voicedMs += ms; tailMs = 0;
          } else if (chunk.length && tailMs < POST_ROLL) {
            chunk.push(new Float32Array(data)); chunkSamples += data.length; tailMs += ms;
          } else if (!chunk.length) {
            preRoll.push(new Float32Array(data));
            while (preRoll.length > PRE_ROLL_CHUNKS) preRoll.shift();
          } else { tailMs += ms; }

          if (onLevel) onLevel(voiced, rms);
          if (onElapsed) onElapsed(totalMs / 1000, voicedMs / 1000);

          /* Cut chunks at a PAUSE, never mid-word.

             Each chunk is transcribed as an independent request, so a word
             split across a boundary is mangled in both halves — "shoulder"
             becomes "shoul" + "der" and the model recovers neither. Since the
             audio is already voice-gated we have natural boundaries to use:
             once a chunk is long enough, wait for the speaker to stop before
             closing it.

             hardCap is the backstop for someone who genuinely does not pause.
             It sits below Google's 60-second sync limit, and cutting mid-word
             there is the lesser evil against the request being rejected
             outright — but at 58 seconds of continuous speech it is close to
             unreachable in dictation. */
          const softCap = perChunk;                       // ~55s: start looking for a pause
          const hardCap = 58 * ctx.sampleRate;            // absolute ceiling under the API limit
          if (chunkSamples >= hardCap) flushChunk();
          else if (chunkSamples >= softCap && !voiced && tailMs >= POST_ROLL) flushChunk();
          if (totalMs > RECORD_MAX_MINUTES * 60000) { this.stop(); if (onStop) onStop("limit"); }
          /* The per-visit ceiling. This is the backstop for a room that beats
             the adaptive gate anyway — it counts BILLED speech, not wall-clock,
             so a normal visit can never reach it however long the appointment
             runs. Stops loudly, like the idle stop, and the therapist can start
             a fresh recording if they genuinely need to keep going. */
          if (ceilSec && priorSec + voicedMs / 1000 >= ceilSec) { this.stop(); if (onStop) onStop("ceiling"); }
        };
        src.connect(proc); proc.connect(ctx.destination);
        on = true;
        return true;
      },
      async stop() {
        on = false;
        await flushChunk();
        try { if (proc) proc.disconnect(); } catch (_) { }
        try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (_) { }
        try { if (ctx) ctx.close(); } catch (_) { }
        return chunks;
      },
    };
  }

  /* Send every chunk to /api/stt in parallel and stitch the transcript back in
     order. Each chunk is inside the sync limit, so each returns on its own.

     A chunk that FAILS leaves a hole, and the hole has to be visible. Joining
     the surviving chunks with a space spliced the sentence before a lost fifty
     seconds onto the sentence after it, so "…denies numbness" and "…in the
     right shoulder" read in the record as one continuous statement nobody ever
     said. The marker is deliberately not speech-shaped: it names no region and
     carries no symptom, so it stands in the verbatim transcript and the
     note-filling pass files none of it. */
  const AUDIO_GAP_MARK = "[audio not transcribed — this part of the recording failed]";

  /* One chunk, one request. Pulled out of processRecording so the SAME call
     serves both the end-of-visit sweep and the live pass that transcribes each
     chunk as it is captured — two code paths posting audio to two slightly
     different places is how a billing figure or a language setting drifts. */
  async function transcribeChunk(docId, lang, chunk) {
    const wav = encodeWav(chunk.pcm, chunk.rate);
    try {
      const res = await fetch(`/api/stt?lang=${encodeURIComponent(STT_LANG[lang] || STT_LANG_DEFAULT)}&model=${encodeURIComponent(STT_MODEL)}&docId=${encodeURIComponent(docId)}`, {
        method: "POST",
        headers: Object.assign({ "content-type": "audio/wav" },
          (window.TheraSync && window.TheraSync.token) ? { authorization: `Bearer ${window.TheraSync.token}` } : {}),
        body: wav,
      });
      const data = await res.json().catch(() => ({}));
      /* Take the SERVER's billed figure, not our own count of voiced
         milliseconds. The two are close, but only one of them is the number
         on the invoice — and a chunk that failed at Google was still billed,
         so this is read whether or not the request succeeded. */
      const billedSeconds = typeof data.billedSeconds === "number" ? data.billedSeconds : 0;
      if (!res.ok) return { billedSeconds, error: (data && data.error) || `HTTP ${res.status}` };
      return { billedSeconds, text: data.text || "" };
    } catch (e) { return { billedSeconds: 0, error: e.message || "network error" }; }
  }

  /* `prior` is what the live pass already transcribed, indexed by chunk. A
     chunk answered during the visit is NOT sent again — it is the same audio,
     and paying Google twice for it would double the largest line in the cost
     model. */
  async function processRecording(docId, lang, chunks, onProgress, prior) {
    const done = new Array(chunks.length).fill(null);
    let finished = 0, billedSeconds = 0;
    await Promise.all(chunks.map(async (c, i) => {
      const already = prior && prior[i];
      const r = already || await transcribeChunk(docId, lang, c);
      billedSeconds += r.billedSeconds || 0;
      done[i] = r.error ? { error: r.error } : (r.text || "");
      finished += 1;
      if (onProgress) onProgress(finished, chunks.length);
    }));
    const errors = done.filter((d) => d && d.error).map((d) => d.error);
    // consecutive failures are one hole, not one marker each
    const text = done
      .map((d) => (typeof d === "string" ? d : AUDIO_GAP_MARK))
      .filter((t, i) => t !== AUDIO_GAP_MARK || i === 0 || typeof done[i - 1] === "string")
      .join(" ").replace(/\s+/g, " ").trim();
    // a run of markers and nothing else is not a transcript
    const heard = done.some((d) => typeof d === "string" && d.trim());
    /* `parts` is per chunk, so the caller can tell which chunks the live pass
       already wrote into the transcript and append only what is new. */
    return { text: heard ? text : "", errors, chunks: chunks.length, billedSeconds,
      parts: done.map((d) => (typeof d === "string" ? d : "")) };
  }

  /** "6:12" for 372 seconds. For ONE visit, where seconds are meaningful. */
  function mmssOf(s) {
    return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
  }

  /** "1,300 min" — a month's worth. Plain minutes, not h/m: the plan is sold
      and billed in minutes (see overagePerMinute), so the meter should read
      in the unit a clinic would actually check its bill against. */
  function minutesOf(mins) {
    return `${Math.round(mins).toLocaleString()} min`;
  }

  /* What this visit's dictation actually cost, in the unit that was billed.
     Shown to the clinician on their own note — it is a feedback loop on their
     own work, not a scoreboard, so it is deliberately stated as speech time
     and never as money or as a comparison against anyone else.

     It is also withheld until the note is SIGNED. A clock ticking away on the
     screen during an evaluation makes the therapist watch the visit's length
     instead of the patient, which is the opposite of what dictation is for.
     The number is real and the therapist is entitled to it — just afterwards,
     when reading it can no longer shorten the visit it is describing. */
  /* A correction the therapist cannot see is a correction they cannot
     disagree with. These are narrow and deterministic, but they are still the
     software changing a word, so it says which one — on the same line that
     already reports where dictation was filed. */
  function noteDictationFixes(fixes) {
    const el = document.getElementById("dictFixes");
    if (!el || !fixes.length) return;
    const seen = new Map();
    for (const f of fixes) seen.set(`${f.from}→${f.to}`, f);
    el.hidden = false;
    el.innerHTML = `heard <b>${[...seen.values()].map((f) => `${esc(f.from)}</b> → <b>${esc(f.to)}`).join("</b>, <b>")}</b>`;
  }

  /* ---- the pairing disagrees with what was actually said ----

     The one moment a wrong language pairing is visible to anybody: the words
     came back, and they are not in the language the request was sent under.
     Everything else about this control is set once and then silent, which is
     how a tablet left on English & Tagalog in a Bisaya clinic degrades every
     visit without ever being suspected.

     It says which way round the disagreement is, and quotes the words it is
     reading, because a warning a therapist cannot check is a warning they can
     only obey or ignore. Switching is one press and it is honest about what it
     does NOT do: the audio already transcribed is not sent again.

     Dismissable, and re-evaluated as the transcript grows. A clinic that
     genuinely runs bilingual has to be able to put it away — a notice that
     cannot be dismissed is the one that stops being read, and then the next
     one is not read either. */
  const langWarningOff = new Set();

  function renderLangMismatch(doc, editable) {
    const host = document.getElementById("langMismatch");
    if (!host) return;
    const sel = document.getElementById("langSel");
    const hide = () => { host.hidden = true; host.innerHTML = ""; };
    if (!sel || !editable || langWarningOff.has(doc.id)) return hide();

    const said = (doc.data.transcript || []).map((u) => u.text).join(" ");
    const m = PR.pairingMismatch(said, sel.value);
    if (!m) return hide();

    const name = (code) => (STT_LANG_LABEL[code] || code);
    host.hidden = false;
    host.innerHTML = `<div class="lang-mismatch-say">`
      + `<b>This is being sent as ${esc(name(sel.value))}, but the visit sounds like ${esc(STT_LANG_OTHER_HALF[m.lang] || name(m.lang))}.</b>`
      + ` Heard ${m.markers.slice(0, 4).map((w) => `“${esc(w)}”`).join(", ")}`
      + ` — the pairing this device is on transcribes those worse than it needs to.</div>`
      + `<div class="lang-mismatch-act">`
      + `<button class="btn small primary" id="langSwitch" type="button">Switch to ${esc(name(m.lang))}</button>`
      + `<button class="btn small" id="langKeep" type="button">Keep ${esc(name(sel.value))}</button>`
      + `<span class="hint">Switching changes what the NEXT recording is sent as. What is already transcribed above is not sent again.</span></div>`;

    document.getElementById("langSwitch").addEventListener("click", () => {
      sel.value = m.lang;
      // the same path the <select> itself takes: store it, re-aim a live
      // engine, redraw. Nothing here writes the code the long way round.
      sel.dispatchEvent(new Event("change"));
      renderLangMismatch(doc, editable);
    });
    document.getElementById("langKeep").addEventListener("click", () => {
      langWarningOff.add(doc.id);
      hide();
    });
  }

  function dictationLine(doc) {
    const s = Number((doc.data || {})._dictationSeconds) || 0;
    if (!s || doc.status !== "signed" || !dictationOn()) return "";
    return `<div class="dict-total" id="dictTotal">🎙 <b>${mmssOf(s)}</b> of dictation billed on this visit`
      + `<span class="hint"> · pauses aren't counted — only speech</span></div>`;
  }

  /* ---- live dictation meter ----
     The one number a therapist genuinely needs mid-visit: how much speech this
     visit has spent, while the mic is actually open. Dictation is the most
     expensive thing the app does, and finding out afterwards that you have run
     into the per-visit ceiling is worse than knowing.

     What makes a clock oppressive is SECONDS. So this counts in whole minutes
     and only redraws when the minute rolls over — glance at it and you learn
     roughly where you are; stare at it and nothing happens. It reads as spend
     against the visit's allowance, never as how long the appointment has run,
     and it disappears the moment the mic closes. */
  let meterMinute = -1;
  function showDictMeter(seconds, ceilingSeconds) {
    const el = document.getElementById("dictMeter");
    if (!el) return;
    const mins = Math.floor((Number(seconds) || 0) / 60);
    if (el.hidden) { el.hidden = false; meterMinute = -1; }
    if (mins === meterMinute) return; // only ever redraws on the minute
    meterMinute = mins;
    const ceilMin = Math.round((Number(ceilingSeconds) || 0) / 60);
    el.innerHTML = mins < 1
      ? `🎙 under a minute of speech`
      : `🎙 <b>${mins} min</b> of speech${ceilMin ? ` <span class="hint">· ${ceilMin} min allowed on this visit</span>` : ""}`;
  }
  function hideDictMeter() {
    const el = document.getElementById("dictMeter");
    if (el) { el.hidden = true; el.innerHTML = ""; }
    meterMinute = -1;
  }

  /** Add billed dictation seconds to a visit, so the chart carries what the
      documentation actually cost. Additive: a therapist can record, process,
      then record more onto the same note, and each pass is real spend. */
  function recordDictationSeconds(docId, seconds, user) {
    if (!seconds || seconds <= 0) return;
    const live = S.getDoc(docId);
    if (!live || live.status === "signed") return; // signed docs are locked
    const prev = Number(live.data._dictationSeconds) || 0;
    S.updateDocData(docId, { _dictationSeconds: prev + seconds }, user);
  }

  /* Google Cloud Speech-to-Text engine. Records short WAV segments in the page
     and POSTs each straight to /api/stt, which proxies to Google Cloud Chirp 2
     under the clinic's BAA. Segments are held only in memory and sent
     immediately — no audio is written to the device — and are delivered in
     order via a promise chain. */
  function cloudEngine({ docId, lang, onText, onInterim, onStatus, onAutoStop, onBilled, onLevel, billedSoFar, ceilingSeconds }) {
    let ctx = null, stream = null, proc = null, listening = false;
    let seg = [], voicedMs = 0, silenceMs = 0, segMs = 0;
    const gate = voiceGate();
    let sentSec = Number(billedSoFar) || 0;   // billed on this visit, incl. earlier runs
    const ceilSec = Number(ceilingSeconds) || 0;
    /* Voice gating. PRE_ROLL_CHUNKS x ~85ms of audio is carried across the
       moment speech starts so a soft onset isn't clipped; POST_ROLL keeps the
       tail of an utterance for the same reason in reverse. IDLE_STOP_MS is the
       backstop for a microphone nobody turned off. */
    const PRE_ROLL_CHUNKS = 4;     // ~340ms at 4096 samples / 48kHz
    const POST_ROLL = 350;         // ms of trailing silence kept per utterance
    /* How long a mic may sit with nobody speaking into it. Silence itself is
       nearly free — the gate means it is never sent and never billed — so this
       is not a silence budget. It is the backstop for a gate that has failed
       OPEN in a loud room, where room tone is billed as speech indefinitely.
       Read that way a minute was far too short: an evaluation has plenty of
       quiet stretches where the therapist is doing goniometry with both hands,
       and hanging up on them there costs a re-tap and the first words of what
       they say next. Three minutes still bounds a runaway mic, and the
       per-visit ceiling bounds it again. */
    const IDLE_STOP_MS = 180000;
    let preRoll = [], tailMs = 0, idleMs = 0;
    let pending = 0;               // segments in flight
    let chain = Promise.resolve(); // keeps segments transcribing in order

    const label = "Google Cloud · Chirp 2";
    const status = () => {
      const q = pending ? ` — transcribing ${pending} segment${pending > 1 ? "s" : ""}…` : "";
      if (listening) onStatus(`Listening (${label})${q}`, true);
      else if (pending) onStatus(`Mic off${q}`, false);
      else onStatus("Mic off", false);
    };

    function send(wav) {
      pending++; status();
      chain = chain.then(async () => {
        const sync = window.TheraSync || {};
        try {
          const res = await fetch(`/api/stt?lang=${encodeURIComponent(STT_LANG[lang()] || STT_LANG_DEFAULT)}&model=${encodeURIComponent(STT_MODEL)}&docId=${encodeURIComponent(docId)}`, {
            method: "POST",
            headers: Object.assign({ "content-type": "audio/wav" }, sync.token ? { authorization: `Bearer ${sync.token}` } : {}),
            body: wav,
          });
          const data = await res.json().catch(() => ({}));
          // billed whether or not the transcript came back usable
          if (typeof data.billedSeconds === "number") {
            sentSec += data.billedSeconds;
            if (typeof onBilled === "function") onBilled(data.billedSeconds);
            /* Per-visit ceiling — the backstop for a room that beats the
               adaptive gate. Enforced on what has actually been BILLED, so it
               tracks spend rather than how long the appointment ran. */
            if (ceilSec && sentSec >= ceilSec && listening) {
              const msg = `Dictation stopped — this visit has reached ${Math.round(ceilSec / 60)} minutes of recorded speech. Tap Listen & dictate live to carry on if you need to.`;
              release();
              onStatus(msg, false);
              if (typeof onAutoStop === "function") onAutoStop(msg);
            }
          }
          if (res.ok) { if (data.text) onText(data.text); }
          else onStatus(res.status === 501
            ? "Google Cloud dictation isn't set up on the server yet — see Privacy & Security."
            : `Dictation error: ${(data.error || "server " + res.status)}`, listening);
        } catch (_) {
          onStatus("Couldn't reach the server for dictation — check your connection.", listening);
        } finally { pending = Math.max(0, pending - 1); status(); }
      });
    }

    function cut(force) {
      const dur = segMs;
      const samples = seg;
      seg = []; voicedMs = 0; silenceMs = 0; segMs = 0; tailMs = 0;
      if (!samples.length || voicedTotal(samples) === 0) return;
      if (!force && dur < 900) return;
      const flat = new Float32Array(samples.reduce((n, a) => n + a.length, 0));
      let off = 0;
      for (const a of samples) { flat.set(a, off); off += a.length; }
      send(encodeWav(flat, ctx ? ctx.sampleRate : 16000));
    }
    // rough check that a segment contains any speech-level audio at all
    function voicedTotal(samples) {
      let n = 0;
      for (const a of samples) for (let i = 0; i < a.length; i += 160) if (Math.abs(a[i]) > 0.015) n++;
      return n;
    }

    /* Let go of the microphone. Split out of stop() because the idle and
       ceiling backstops have to release it too, and neither of them did: they
       announced a stop and left the audio graph connected and `listening`
       true. The mic stayed hot, so speech after an "auto-stop" was still
       gated, still POSTed to /api/stt and still billed while the button read
       Listen — and because the idle condition was never cleared, the branch
       re-fired on every frame. Worse, the next tap ran start() again and built
       a SECOND graph on top of the live one, both pushing into the same
       buffer: doubled audio, garbled transcripts, doubled spend.

       Idempotent, so start() can call it first and guarantee exactly one
       graph. */
    function release() {
      listening = false;
      preRoll = []; idleMs = 0;
      cut(true); // flush whatever was being said
      try { if (proc) { proc.onaudioprocess = null; proc.disconnect(); } } catch (_) { }
      try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (_) { }
      try { if (ctx && typeof ctx.close === "function") ctx.close(); } catch (_) { }
      proc = null; stream = null; ctx = null;
    }

    return {
      name: "cloud",
      pending: () => pending,
      async start() {
        release(); // never stack a second graph on a live one
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
        } catch (e) {
          /* Logged, not just reported. Every ordinary cause of this is a
             permission or a device problem the message covers — but a
             programming error inside the try lands here too, and a silent
             "Mic blocked" is how one hides for a week. */
          console.error("[dictation] microphone unavailable:", e);
          onStatus("Mic blocked — allow microphone access and retry.", false);
          return false;
        }
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        const src = ctx.createMediaStreamSource(stream);
        proc = ctx.createScriptProcessor(4096, 1, 1);
        proc.onaudioprocess = (e) => {
          if (!listening) return;
          const data = e.inputBuffer.getChannelData(0);
          const chunkMs = (data.length / ctx.sampleRate) * 1000;
          let rms = 0;
          for (let i = 0; i < data.length; i += 8) rms += data[i] * data[i];
          rms = Math.sqrt(rms / (data.length / 8));
          const voiced = gate.test(rms, chunkMs);

          /* Only buffer audio that is worth transcribing.

             Speech-to-Text bills by the SECOND OF AUDIO SUBMITTED, so every
             quiet moment inside a segment was money. This used to push every
             chunk unconditionally, which made billed seconds equal
             microphone-on wall-clock time rather than speech time.

             PRE_ROLL keeps the moment before the mic decided someone was
             talking, so a soft word onset is not clipped; POST_ROLL keeps the
             tail so a trailing negation — "…no numbness" — cannot be cut off.
             Both are deliberately generous: losing the "no" from a denial is a
             clinical safety event, and it is worth paying for 600ms of silence
             per segment to make that impossible. */
          if (voiced) {
            if (!seg.length && preRoll.length) {
              for (const p of preRoll) { seg.push(p); segMs += (p.length / ctx.sampleRate) * 1000; }
              preRoll.length = 0;
            }
            seg.push(new Float32Array(data));
            segMs += chunkMs;
            voicedMs += chunkMs; silenceMs = 0; tailMs = 0;
          } else if (seg.length) {
            // still inside an utterance: keep the tail, but only POST_ROLL of it
            if (tailMs < POST_ROLL) { seg.push(new Float32Array(data)); segMs += chunkMs; }
            tailMs += chunkMs;
            silenceMs += chunkMs;
          } else {
            // between utterances: remember just enough to rewind into
            preRoll.push(new Float32Array(data));
            while (preRoll.length > PRE_ROLL_CHUNKS) preRoll.shift();
            silenceMs += chunkMs;
          }

          /* Audible-but-ungated sound still counts as "someone is here
             talking" — the hang-up bar is the gate's own, and sits nearer the
             room than the billing bar does. See voiceGate().idleBar(). */
          idleMs = (voiced || rms > gate.idleBar()) ? 0 : idleMs + chunkMs;
          if (onLevel) onLevel(rms, voiced, gate.threshold());
          onInterim(voicedMs > 200 ? "recording…" : "");
          // cut on a natural pause, or hard-cut long monologues
          if ((voicedMs > 400 && silenceMs > 750) || segMs > 15000) cut(false);

          /* A microphone nobody stopped bills until someone notices. Nothing
             here stopped it but a button press or navigating away, so a mic
             left on through hands-on treatment ran at roughly a peso a minute
             indefinitely. Stop it — LOUDLY, because a silent auto-stop that
             swallowed what the therapist said next would be a data-loss bug
             wearing a saving's clothes. */
          if (idleMs > IDLE_STOP_MS) {
            const msg = `Dictation stopped — no speech for ${Math.round(IDLE_STOP_MS / 60000)} minutes. Tap Listen & dictate live to carry on.`;
            release(); // flushes the buffer, then hands the mic back to the OS
            onStatus(msg, false);
            if (typeof onAutoStop === "function") onAutoStop(msg);
            return;
          }
        };
        src.connect(proc);
        proc.connect(ctx.destination);
        listening = true;
        status();
        return true;
      },
      stop() { release(); status(); },
      setLang() { },
      // test hook: feed synthetic samples through the same path as the mic
      _testPush(float32, sampleRate) {
        ctx = ctx || { sampleRate: sampleRate || 16000 };
        seg.push(float32);
        segMs += (float32.length / ctx.sampleRate) * 1000;
        voicedMs += 1000;
        cut(true);
      },
    };
  }

  function startDictation(doc, user, dstate) {
    currentDocState = dstate;
    const micBtn = document.getElementById("micBtn");
    const micLabel = document.getElementById("micLabel");
    const statusEl = document.getElementById("dictStatus");
    const interimEl = document.getElementById("interim");
    const langSel = document.getElementById("langSel");
    // a device that still has "en-US" stored from the three-option bar lands on
    // the default rather than on a value the select no longer has
    const stored = localStorage.getItem("therachart-lang");
    langSel.value = STT_LANG[stored] ? stored : clinicLang();

    /* Dictation is Google Cloud Chirp 2 wherever the server has credentials for
       it. Where it hasn't — this preview, a local demo — the browser engine is
       the only thing left, and that is said out loud rather than left to look
       like the real product: it streams audio to the browser vendor's consumer
       service, which is fine for demo data and for nothing else. */
    const stt = (window.TheraSync && window.TheraSync.stt) || { available: false };
    /* ---- record-then-process ----
       A second way to dictate that costs less and asks less of the therapist's
       attention: record straight through, process once, then read what the AI
       produced next to what you wrote yourself. Nothing reaches the note until
       the therapist accepts it. */
    /* The mic level meter. Declared BEFORE the recorder is wired, not after:
       wireRecorder() calls showIdle() as it runs, showIdle() puts the meter
       away, and a `const` further down the function is still in its temporal
       dead zone at that point — which threw, and took every listener bound
       after it (including typed dictation) down with it. */
    const levelEl = document.getElementById("micLevel");
    const levelFill = document.getElementById("micLevelFill");
    const levelBar = document.getElementById("micLevelBar");
    const LEVEL_FULL = 0.08; // an RMS that reads as full scale — a raised voice

    (function wireRecorder() {
      const bar = document.getElementById("recBar");
      if (!bar) return;
      const btn = document.getElementById("recBtn");
      const label = document.getElementById("recBtnLabel");
      const processBtn = document.getElementById("recProcess");
      const discardBtn = document.getElementById("recDiscard");
      const meta = document.getElementById("recMeta");
      const prog = document.getElementById("recProgress");
      let rec = null, recording = false, captured = null;
      /* What the live pass transcribed, and how far into the chunk list its
         text has already reached the transcript. Both are reset at the start
         of every recording — "Record more" makes a fresh chunk list, and a
         stale index would skip real text or duplicate it. */
      let liveParts = [], capturedThroughChunk = 0;

      /* ---- the recording stage ----

         The controls are MOVED onto the full-screen stage, not copied. A
         second set of buttons would need its own listeners, and two record
         buttons that disagree about whether the mic is open is exactly the
         failure this screen exists to prevent. Moving a node keeps every
         listener attached, so the button on the stage IS the button.

         Where each element came from is remembered so it goes back exactly
         where it was — the toolbar order matters, and appending them to the
         end of their old parent would quietly rearrange the dictation bar. */
      const stage = document.getElementById("recStage");
      const stageBack = document.getElementById("recStageBack");
      const meterEl = document.getElementById("dictMeter");
      const homes = new Map();
      const remember = (el) => { if (el && !homes.has(el)) homes.set(el, [el.parentNode, el.nextSibling]); };

      /* The recorder controls live in exactly one of three places, and they
         are MOVED between them rather than copied — see the note above. The
         dock is the state that lets a therapist type into the note while the
         visit is still recording.

         The stage used to be a one-way door: no way off it except Stop, on
         the reasoning that a therapist who walks away from a running recorder
         leaves a hot microphone nobody can see. That reasoning is still
         right, and it is what the dock answers — leaving the stage does not
         hide the recorder, it re-homes it into a bar pinned to the viewport
         that carries the same pulsing dot and the same Stop button. What is
         forbidden is a running recorder with NO visible control, and neither
         of these two states is that. */
      const dock = document.getElementById("recDock");
      const dockBack = document.getElementById("recDockBack");

      /* Every element this moves is remembered BEFORE it is moved — that is
         the whole contract of `homes`, and it is easy to break by reordering.
         remember() records an element's CURRENT parent, so calling it after a
         re-parent records the new home as the original one and exitStage()
         then "restores" the element to where it already is: an overlay
         orphaned onto <body>, outliving the document that owned it, holding
         an id the next note is about to render again. */
      const moveControls = (slotId, metersId) => {
        const slot = document.getElementById(slotId);
        const meters = document.getElementById(metersId);
        if (!slot || !meters) return;
        for (const el of [bar, levelEl, meterEl]) remember(el);
        if (levelEl) meters.appendChild(levelEl);
        if (meterEl) meters.appendChild(meterEl);
        slot.appendChild(bar);
      };

      const enterStage = () => {
        if (!stage) return;
        /* The stage moves to <body> first. position:fixed with a high z-index
           is not enough on its own: an ancestor inside the page already forms
           a stacking context, so the stage's z-index was being resolved
           INSIDE it and the fixed sidebar (z-index 30) painted straight over
           a "full screen" recorder. Re-parenting to <body> is what actually
           makes it full screen; it is restored with everything else. */
        remember(stage);                 // before the move — see moveControls
        document.body.appendChild(stage);
        moveControls("recStageSlot", "recStageMeters");
        stage.hidden = false;
        if (dock) dock.hidden = true;
        document.body.classList.add("recording-stage");
        document.body.classList.remove("recording-docked");
      };

      /* Off the stage, mic still live, note editable. The dock is re-parented
         to <body> for the same stacking-context reason the stage is. */
      const dockStage = () => {
        if (!dock) return exitStage();
        /* Remembered BEFORE it is re-parented, exactly as the stage is.
           Without this exitStage() only hid the dock and left it attached to
           <body> — so it outlived the document that owned it, and the next
           note rendered a second #recDock inside #app while the orphan sat
           there holding the same id. */
        remember(dock);
        document.body.appendChild(dock);
        moveControls("recDockSlot", "recDockMeters");
        dock.hidden = false;
        if (stage) stage.hidden = true;
        document.body.classList.remove("recording-stage");
        document.body.classList.add("recording-docked");
        /* The therapist pressed this to type, so put them in a box rather
           than leaving them to find one. The first empty dictatable section
           is the one they are most likely to be reaching for; if every
           section already has text, focus is left alone rather than stealing
           the caret out of whatever they were reading. */
        const first = [...document.querySelectorAll("textarea[data-field]")]
          .find((t) => isDictatable(doc.type, t.dataset.field) && !t.value.trim());
        if (first) { first.scrollIntoView({ block: "center", behavior: "smooth" }); first.focus(); }
      };

      // the mic is off but the audio is still here: bring the controls home so
      // Process and Discard sit where the therapist already knows to look
      const stageIdle = () => { exitStage(); };

      const exitStage = () => {
        for (const [el, [parent, next]] of homes) if (parent) parent.insertBefore(el, next);
        homes.clear();
        if (stage) stage.hidden = true;
        if (dock) dock.hidden = true;
        document.body.classList.remove("recording-stage");
        document.body.classList.remove("recording-docked");
      };
      /* Leaving the stage means DOCKING while the mic is open, and going all
         the way home once it is shut. Reading `recording` rather than a flag
         of its own keeps the two in step: there is one source of truth for
         whether audio is being captured, and this is a reader of it. */
      if (stageBack) stageBack.addEventListener("click", () => (recording ? dockStage() : exitStage()));
      if (dockBack) dockBack.addEventListener("click", enterStage);

      /* Deliberately no running clock while the mic is open — see
         dictationLine(). The pulsing dot on the button is the "still
         recording" cue; a mm:ss counter would just be the visit timer we
         took out of the note. */
      /* Undo what onLevel did, and give the gate marker back to live
         dictation — it owns the threshold, the recorder does not. */
      const clearRecLevel = () => {
        if (!levelEl) return;
        levelEl.hidden = true;
        levelFill.style.width = "0%";
        levelFill.classList.remove("voiced");
        if (levelBar) levelBar.style.display = "";
      };

      const showIdle = () => {
        clearRecLevel();
        label.textContent = captured && captured.length ? "Record more" : "Record the visit";
        btn.classList.remove("on");
        processBtn.hidden = !(captured && captured.length);
        discardBtn.hidden = processBtn.hidden;
      };

      btn.addEventListener("click", async () => {
        if (recording) {
          recording = false;
          const chunks = await rec.stop();
          hideDictMeter();
          captured = chunks;
          meta.textContent = "Recording captured — process it when you're ready. Silence was skipped.";
          showIdle();
          stageIdle();
          /* Stopping used to end in a one-line status in the toolbar, which a
             therapist who had been looking at the patient rather than the
             screen never saw — so a captured visit sat unprocessed, looking
             exactly like a visit that had not been recorded.

             This says what was captured and asks for the one decision that
             actually remains. "Record more" is kept and kept FIRST-CLASS: a
             visit interrupted by a phone call is the normal reason to stop,
             and a dialog that only offered Process would have made the
             interruption cost the rest of the recording. */
          const mins = Math.max(1, Math.round((Number(doc.data._dictationSeconds) || 0) / 60));
          const m = showModal(`
            <h2>Recording stopped</h2>
            <p style="font-size:13.5px; line-height:1.55; margin-top:-2px">
              About <b>${mins} minute${mins > 1 ? "s" : ""}</b> of speech captured on this visit.
              Processing it takes <b>a few seconds</b> — the whole conversation is transcribed and read
              in one pass, and then you get to check every line before anything reaches the chart.</p>
            <p style="font-size:12.5px; color:var(--muted)">Not finished with the patient? Record more and process it all together at the end.</p>
            <div class="modal-actions">
              <button class="btn" id="recMore" type="button">Record more</button>
              <button class="btn primary" id="recGo" type="button">Process the visit</button>
            </div>`);
          m.querySelector("#recMore").addEventListener("click", closeModal);
          m.querySelector("#recGo").addEventListener("click", () => { closeModal(); processBtn.click(); });
          return;
        }
        /* Said BEFORE the microphone opens, not after. Two reasons: the
           therapist is about to record a patient and should know what is and
           is not being written down before that starts, and the button press
           inside this dialog is the user gesture the browser wants for the
           microphone permission prompt — asking from here keeps the prompt
           attached to a deliberate action rather than to a page that already
           moved on.

           It is shown every time on purpose. This is the screen that says the
           note will NOT fill itself in as you speak, and a therapist who has
           dismissed it once still needs that to be true the tenth time. */
        if (!(await confirmRecording(doc, !!(captured && captured.length)))) return;
        const ceilMin = S.settings().maxDictationMinutesPerVisit || 30;
        const priorSec = Number(doc.data._dictationSeconds) || 0;
        /* Chunks transcribed DURING the visit, indexed as the recorder made
           them. Two things come out of this: the map can show what has been
           heard while there is still a patient in the room, and the wait after
           Stop shrinks to the AI read, because the transcription it used to
           start from is already done. Neither costs an extra peso — it is the
           same audio, sent once, billed by the second either way. */
        liveParts = [];
        capturedThroughChunk = 0;
        rec = recorderEngine({
          docId: doc.id,
          billedSoFar: priorSec,
          ceilingSeconds: ceilMin * 60,
          // whole minutes only — see showDictMeter()
          onElapsed: (total, voiced) => showDictMeter(priorSec + voiced, ceilMin * 60),
          onChunk: async (chunk, i) => {
            /* The live pass runs ONLY where something later confirms it.

               A provisional pin is a question the whole-visit read answers. On
               a server with no AI there is no such read — the parser's routing
               at the end IS the answer — so drawing dashed pins there would
               promise a confirmation that never comes, and capturing the
               transcript early would have that routing file every line twice.
               No AI, no live pass, and the old end-of-visit path is unchanged. */
            if (((window.TheraSync || {}).refine || "unavailable") !== "gemini") return;
            const r = await transcribeChunk(doc.id, langSel.value, chunk);
            liveParts[i] = r;
            if (!r.text || !r.text.trim()) return;
            /* Write into the LIVE document. A sync pull can replace the state
               while a forty-minute visit records, and appending to the copy
               this closure captured would drop everything heard since. */
            const live = S.getDoc(doc.id);
            if (!live || live.status === "signed") return;
            const fixed = PR.correctDictation(r.text);
            const seg = location.hash.split("/");
            const open = seg[1] === "doc" && seg[2] === doc.id;
            captureUtterances(live, user, fixed.text, open ? currentDocState : null);
            capturedThroughChunk = Math.max(capturedThroughChunk, i + 1);
            if (open) addProvisionalPins(live, user, fixed.text, currentDocState);
          },
          /* The "I can hear you" signal. It matters more here than it does on
             the live path: nothing is interpreted during a recording any more,
             so without this the screen is completely still for forty minutes
             and a dead microphone looks exactly like a quiet room.

             NOTE the argument order is (voiced, rms) — the REVERSE of the live
             engine's (rms, voiced, threshold). Swapping them paints the bar
             from a boolean and is wrong in a way nothing reports. The gate
             marker is hidden rather than left where live dictation last put
             it, because the recorder does not publish its threshold and a
             stale line is worse than no line. */
          onLevel: (voiced, rms) => {
            if (!levelEl) return;
            levelEl.hidden = false;
            if (levelBar) levelBar.style.display = "none";
            levelFill.style.width = Math.max(0, Math.min(100, (rms / LEVEL_FULL) * 100)) + "%";
            levelFill.classList.toggle("voiced", !!voiced);
          },
          onStop: (why) => {
            if (why === "limit") meta.textContent = "Stopped at the 20-minute limit — process this, then start another.";
            else if (why === "ceiling") meta.textContent = `Stopped — this visit has reached ${ceilMin} minutes of recorded speech. Process this, then start another recording if you need to.`;
            recording = false; hideDictMeter(); showIdle(); stageIdle();
          },
        });
        const ok = await rec.start();
        if (!ok) { meta.textContent = "Mic blocked — allow microphone access and try again."; return; }
        recording = true;
        meta.textContent = "Recording — speak normally, and take as long as the patient needs.";
        label.textContent = "Stop recording";
        btn.classList.add("on");
        processBtn.hidden = true; discardBtn.hidden = true;
        enterStage();   // only once the mic is genuinely open, never before
      });

      discardBtn.addEventListener("click", async () => {
        captured = null;
        await savedAudio.clear(doc.id).catch(() => {});
        meta.textContent = "Recording discarded.";
        exitStage();
        showIdle();
      });

      processBtn.addEventListener("click", async () => {
        if (!captured || !captured.length) return;
        processBtn.disabled = true; btn.disabled = true;
        prog.hidden = false;
        prog.textContent = `Transcribing ${captured.length} chunk${captured.length > 1 ? "s" : ""}…`;
        /* Onto the processing screen for the whole arc. exitStage() first so
           this never stacks on top of a recording stage or a dock that is
           still up — the two overlays share a scroll lock, and whichever
           released it last would win. */
        exitStage();
        procStage.show();
        const spokenMin = Math.max(1, Math.round((Number(doc.data._dictationSeconds) || 0) / 60));
        procStage.set("captured", "done",
          `${captured.length} chunk${captured.length > 1 ? "s" : ""} · about ${spokenMin} minute${spokenMin > 1 ? "s" : ""} of speech`);
        /* Most of this is usually already done — the live pass transcribed
           each chunk as the visit ran. Saying so is the difference between a
           step that looks stuck and one that is all but finished. */
        const alreadyDone = liveParts.filter(Boolean).length;
        procStage.set("transcribe", "active", alreadyDone
          ? `${alreadyDone} of ${captured.length} already done while you recorded`
          : `0 of ${captured.length}`);
        try {
          const out = await processRecording(doc.id, langSel.value, captured,
            (n, total) => {
              prog.textContent = `Transcribing… ${n} of ${total}`;
              procStage.set("transcribe", "active", `${n} of ${total}`);
            }, liveParts);
          if (!out.text) {
            const why = out.errors.length
              ? `Couldn't transcribe: ${out.errors[0]}. The recording is still on this device — press Process again to retry.`
              : "Nothing recognisable in that recording. The audio is still here if you want to try again.";
            prog.textContent = why;
            procStage.fail("transcribe", why);
            return;
          }
          /* Whether the whole conversation gets read at once, or line by line.
             It decides the message below as well as the routing, so it is
             settled before anything is said to the therapist. */
          const aiOn = ((window.TheraSync || {}).refine || "unavailable") === "gemini";
          if (out.errors.length) {
            prog.textContent = `Transcribed, but ${out.errors.length} chunk(s) failed. The gap${out.errors.length > 1 ? "s are" : " is"} marked in the transcript, and the recording is still here — press Process again to retry.`;
            /* Done, not failed: a chunk that did not come back leaves a marked
               gap in the transcript and everything else is still usable. The
               step says so rather than going red on a visit that survived. */
            procStage.set("transcribe", "done",
              `${out.errors.length} of ${captured.length} chunk${out.errors.length > 1 ? "s" : ""} failed — the gap${out.errors.length > 1 ? "s are" : " is"} marked in the transcript`);
          } else {
            prog.textContent = aiOn
              ? "Transcribed. Reading the whole visit before anything is filed…"
              : "Transcribed. Review what was filled in against your own notes below.";
            procStage.set("transcribe", "done", "Speech only — the silence was never sent.");
          }
          // Record the spend first: a crash further down should not lose what
          // we were already billed for.
          recordDictationSeconds(doc.id, out.billedSeconds, user);
          const repaired = PR.correctDictation(out.text);
          if (repaired.fixes.length) noteDictationFixes(repaired.fixes);

          /* NOTHING is interpreted here when the AI review is available. The
             transcript is stored as spoken and the whole visit is read in one
             pass, so a region the patient takes back late in the conversation
             is retracted BEFORE the first pin is drawn — rather than pinned,
             then offered for deletion afterwards.

             Without the AI there is no whole-visit reader, so this falls back
             to the live pass. A transcript on its own would be less than this
             button used to give, and the note is still the therapist's to
             write and sign in the usual way. */
          if (aiOn) {
            /* Only the chunks the live pass did NOT already write. Capturing
               `repaired.text` wholesale would put the whole visit into the
               transcript a second time, underneath the first copy. */
            const fresh = (out.parts || []).slice(capturedThroughChunk).join(" ").trim();
            if (fresh) captureUtterances(doc, user, PR.correctDictation(fresh).text, dstate);
          } else {
            /* Snapshot what the therapist wrote BEFORE the routing touches
               anything, so the comparison is against their own words. */
            const keys = (COMPARE_FIELDS[doc.type] || COMPARE_FIELDS.daily).map(([k]) => k);
            doc.data._preRecording = Object.fromEntries(keys.map((k) => [k, doc.data[k] || ""]));
            repaired.text.split(/(?<=[.!?])\s+/).map((l) => l.trim()).filter(Boolean)
              .forEach((line) => routeUtterance(doc, user, line, dstate));
          }
          /* Only discard the audio once ALL of it was transcribed. A partial
             failure used to clear the recording anyway, so the words in the
             chunk that failed were gone for good — while the message on screen
             told the therapist to review them. The whole-failure path already
             kept the audio; the partial one is where keeping it matters more. */
          if (!out.errors.length) {
            captured = null;
            await savedAudio.clear(doc.id).catch(() => {});
          }
          /* The processing screen stays up THROUGH the whole-visit read and
             comes down as the review opens — runRefine owns that step and
             hides the screen itself. Without the AI there is no such step, so
             it comes down here.

             An early return above leaves the screen up on purpose, showing
             the failed step and a way back, so a failed transcription is not
             silently swapped for the note it could not fill. */
          showIdle();
          if (aiOn) { await runRefine(doc, user, dstate); }
          else { procStage.hide(); openCompare(doc, user); }
        } finally { processBtn.disabled = false; btn.disabled = false; }
      });

      /* Leaving the document with the microphone open. Registered here rather
         than inside a listener because render() has to be able to reach it
         without knowing anything about this closure.

         Deliberately NOT awaited: stop() flushes the tail chunk into
         IndexedDB, and every chunk before it is already there, so the visit
         survives whatever the router does next. Blocking a navigation on a
         disk write would be a worse trade than a fraction of a second of
         audio in the very last chunk. */
      activeRecording = {
        isRecording: () => recording,
        stop() {
          if (!recording) { exitStage(); return; }
          recording = false;
          Promise.resolve(rec && rec.stop()).catch(() => {});
          hideDictMeter();
          exitStage();
        },
      };

      // an unfinished recording from a previous session (tab closed, phone locked)
      savedAudio.forDoc(doc.id).then((rows) => {
        if (!rows || !rows.length || recording) return;
        captured = rows.map((r) => ({ pcm: r.pcm, rate: 16000 }));
        meta.textContent = `An unfinished recording from earlier is still here (${rows.length} chunk${rows.length > 1 ? "s" : ""}). Process it, or discard.`;
        showIdle();
      }).catch(() => {});

      showIdle();
    })();

    const useCloud = !!stt.available;

    let listening = false;
    let liveSeconds = Number(doc.data._dictationSeconds) || 0; // incl. earlier runs on this visit
    // deliver a finished utterance, but only draw into the note if it's still
    // the one on screen — a cloud segment can land just after we navigate away
    /* Everything the recogniser hands back passes through here first.
       Correcting a known mis-transcription is part of arriving at a
       transcript, not an edit to one — see PR.correctDictation(). Typed
       dictation deliberately does NOT go through it: a therapist who typed
       "MPT" typed what they meant. */
    const deliver = (raw) => {
      const fixed = PR.correctDictation(raw);
      const text = fixed.text;
      if (fixed.fixes.length) noteDictationFixes(fixed.fixes);
      const seg = location.hash.split("/");
      const open = seg[1] === "doc" && seg[2] === doc.id;
      // route into the LIVE doc object — a sync pull may have replaced the
      // state since this engine was created (writes to the captured copy
      // would be lost); the doc can also have been signed in the meantime
      const live = S.getDoc(doc.id);
      if (!live || live.status === "signed") return;
      routeUtterance(live, user, text, open ? currentDocState : null, !open);
    };
    const callbacks = {
      docId: doc.id,
      lang: () => langSel.value,
      onText: deliver,
      onInterim: (t) => { interimEl.textContent = t ? t + " …" : "…"; },
      /* The one thing about dictation nobody could see. Whether the gate is
         set sensibly for a given room was an assumption in a constant, and a
         therapist whose words were being dropped had no way to tell that from
         a mic that wasn't working. The meter makes it observable: your voice
         should push past the line, the room alone should not. It is also why
         there is no "calibrating…" countdown — a 500ms wait says nothing and
         delays the first word, while this keeps saying something all visit. */
      onLevel: (rms, voiced, threshold) => {
        if (!levelEl) return;
        const pct = (v) => Math.max(0, Math.min(100, (v / LEVEL_FULL) * 100));
        levelFill.style.width = pct(rms) + "%";
        levelFill.classList.toggle("voiced", !!voiced);
        levelBar.style.left = pct(threshold) + "%";
      },
      onStatus: (msg, isListening) => { statusEl.textContent = msg; if (isListening === false && !listening) setUI(); },
      /* A backstop stopped the mic itself; put the button back in step so the
         therapist can see it happened and tap once to resume. The REASON is
         carried through rather than just printed: onStatus writes it to the
         status line, then setUI() immediately overwrote it with a bare "Mic
         off" — which is why an auto-stop looked to the clinician like the mic
         had died on its own. Held until they tap the button. */
      onAutoStop: (msg) => { autoStopNotice = msg || ""; listening = false; setUI(); },
      // Live dictation bills exactly as record-then-process does, so it lands
      // on the visit the same way — otherwise the chart would show a cost of
      // zero for a note dictated the other way round.
      /* Live dictation bills per segment, and the server's figure is the
         honest one — so the meter counts what was actually charged rather
         than what the page guessed. */
      onBilled: (secs) => {
        recordDictationSeconds(doc.id, secs, user);
        liveSeconds += secs;
        if (listening) showDictMeter(liveSeconds, callbacks.ceilingSeconds);
      },
      // the ceiling counts everything already billed on this visit, so
      // starting a second run doesn't walk around it
      billedSoFar: Number(doc.data._dictationSeconds) || 0,
      ceilingSeconds: (S.settings().maxDictationMinutesPerVisit || 30) * 60,
    };

    let autoStopNotice = ""; // why the mic stopped, until the therapist acts on it
    let engine = null;
    function makeEngine() {
      if (useCloud) {
        engine = cloudEngine(callbacks);
      } else {
        engine = browserEngine(callbacks);
        if (!engine) statusEl.textContent = "Speech not supported in this browser — type into the dictation box instead.";
        else statusEl.textContent = "Mic off · browser dictation — Google Cloud isn't set up here";
      }
      /* Test hook. `deliver` is exposed alongside the engine because it is the
         only way to exercise an AIMED utterance end to end: the engine below
         it takes audio, and everything above it — routing, the burst
         accumulator, the section check — is reachable only from a finished
         line of text. The e2e suite's say() drives the typed-dictation box,
         which has no aim, so without this the section-aimed path has no test
         that runs it. */
      window.__theraDict = engine;
      window.__theraSay = (text) => deliver(text);
    }
    makeEngine();

    const sectionBtns = () => document.querySelectorAll("[data-fieldmic]");

    /* This paints the WHOLE-VISIT mic only. The section buttons are
       setSectionMicUI()'s, and they are not this engine's to touch: a section
       mic drives its own recorder now, so repainting them from the live
       engine's state would switch one off in the middle of recording. */
    const setUI = () => {
      micBtn.classList.toggle("listening", listening);
      micLabel.textContent = listening ? "Stop listening" : "Listen & dictate live";
      if (levelEl) {
        levelEl.hidden = !listening;
        if (!listening) levelFill.style.width = "0%";
      }
      // the meter belongs to an open mic only — see showDictMeter()
      if (listening && useCloud) showDictMeter(liveSeconds, callbacks.ceilingSeconds);
      else hideDictMeter();
      if (!listening && engine && engine.pending() === 0) statusEl.textContent = autoStopNotice || "Mic off";
      // the cloud engine writes its own richer status (model + queue); only the
      // browser engine needs setUI to set the "Listening…" line
      if (listening && !useCloud) {
        statusEl.textContent = `Listening… (${langSel.selectedOptions[0].text})`;
      }
    };

    /** Open or close the whole-visit live microphone.

        It used to take a `target` and could be aimed at one section, which is
        what made a second press "re-aim" rather than "stop". Section mics
        record now — they drive their own recorder and never touch this engine
        — so there is one microphone here and one thing the button does. */
    async function toggleMic() {
      if (!engine) return;
      autoStopNotice = ""; // the therapist has seen it and acted
      if (listening) {
        listening = false;
        engine.stop();
      } else {
        listening = true;
        const ok = await Promise.resolve(engine.start());
        if (ok === false) listening = false;
      }
      setUI();
    }

    micBtn.addEventListener("click", () => toggleMic());
    /* Section mics RECORD; they do not open the live engine. Same arc as the
       visit recorder — record, stop, transcribe, let the AI write it, approve
       — so a therapist meets one workflow rather than two. The live engine is
       still what the whole-visit mic above uses, and is still the deliberate
       choice under "Or dictate live". */
    sectionBtns().forEach((b) => b.addEventListener("click", async () => {
      const field = b.dataset.fieldmic;
      if (sectionRecordingActive()) return;      // stop is on the panel, not here
      if (listening) { await toggleMic(); }      // one microphone: close the live one first
      if (activeRecording && activeRecording.isRecording && activeRecording.isRecording()) {
        showCheckPanel(doc, user, field, { error: "The whole visit is being recorded. Stop that first, or type into this section instead." });
        return;
      }
      b.disabled = true;
      const ok = await startSectionRecording(doc, user, field);
      b.disabled = false;
      setSectionMicUI();
      if (!ok) setSectionMicUI();
    }));

    langSel.addEventListener("change", () => {
      localStorage.setItem("therachart-lang", langSel.value);
      if (engine) engine.setLang(langSel.value);
      setUI();
      // the warning is about a disagreement between the words and this control,
      // so moving the control has to settle it — including when the therapist
      // reaches for the <select> directly instead of pressing Switch.
      renderLangMismatch(doc, true);
    });

    activeDictation = {
      stop() { if (engine) engine.stop(); listening = false; },
    };
  }

  /* Temporary session-audio review panel. Shows only when the facility enabled
     the feature. Lets the clinician record the patient's consent, then (once
     Google Cloud dictation is in use) replay the kept segments to double-check
     the transcript. Audio auto-deletes when the note is signed or after the
     retention window; here we also offer an immediate "Delete now". */
  async function bindAudioReview(doc, user, editable) {
    const host = document.getElementById("audioReview");
    if (!host) return;
    const sync = window.TheraSync || {};
    const onServer = sync.mode === "server" && sync.token;
    const p = S.getPatient(doc.patientId);
    const consent = p && p.audioConsent && p.audioConsent.granted;

    // fetch kept segments (server-side; only meaningful in clinic/cloud mode)
    let segments = [], reviewDays = 7;
    if (onServer) {
      try {
        const r = await fetch(`/api/audio?docId=${encodeURIComponent(doc.id)}`, { headers: { authorization: `Bearer ${sync.token}` } });
        if (r.ok) { const d = await r.json(); segments = d.segments || []; reviewDays = d.reviewDays || 7; }
      } catch (_) { /* offline: just show the consent state */ }
    }

    const consentLine = consent
      ? `<span class="chip good">🎙 Consented</span> <span style="color:var(--muted)">Patient agreed ${p.audioConsent.at ? fmtDT(p.audioConsent.at) : ""} · audio is kept only to double-check dictation, then deleted when you sign (or after ${reviewDays} days).</span>${editable ? ` <button class="btn small" id="arRevoke">Revoke consent</button>` : ""}`
      : `<span class="chip muted">Session-audio review available</span> <span style="color:var(--muted)">With the patient's consent, Google Cloud dictation audio is kept briefly so you can re-check the transcript, then auto-deleted.</span>${editable ? ` <button class="btn small" id="arConsent">Record patient consent</button>` : ""}`;

    const segList = segments.length
      ? `<div style="margin-top:8px; display:flex; flex-direction:column; gap:6px">
          ${segments.map((s, i) => `<div style="display:flex; align-items:center; gap:8px; font-size:12.5px">
            <button class="btn small" data-ar-play="${esc(s.id)}">▶ Segment ${i + 1}</button>
            <span style="color:var(--muted)">${fmtDT(new Date(s.time).toISOString())} · ${(s.size / 1024).toFixed(0)} KB</span>
          </div>`).join("")}
          <div><button class="btn small danger" id="arDeleteAll">Delete all session audio now</button></div>
        </div>`
      : consent
        ? `<div style="margin-top:6px; font-size:12.5px; color:var(--muted)">No session audio kept yet — dictate with a Google Cloud engine and segments will appear here for review.</div>`
        : "";

    host.innerHTML = `<div class="banner info" style="display:block">
      <div style="font-weight:600; margin-bottom:4px">Session audio (temporary)</div>
      <div style="font-size:12.5px; line-height:1.6">${consentLine}</div>
      ${segList}
    </div>`;

    const rec = document.getElementById("arConsent");
    if (rec) rec.addEventListener("click", () => {
      S.updatePatient(p.id, { audioConsent: { granted: true, at: new Date().toISOString(), by: user.id } }, user.id);
      S.audit(user.id, "audio-consent-granted", S.patientName(p));
      bindAudioReview(doc, user, editable);
    });
    const rev = document.getElementById("arRevoke");
    if (rev) rev.addEventListener("click", () => {
      S.updatePatient(p.id, { audioConsent: { granted: false, at: new Date().toISOString(), by: user.id } }, user.id);
      S.audit(user.id, "audio-consent-revoked", S.patientName(p));
      deleteSessionAudio(doc.id); // stop keeping any audio already captured
      bindAudioReview(doc, user, editable);
    });
    const del = document.getElementById("arDeleteAll");
    if (del) del.addEventListener("click", async () => { await deleteSessionAudio(doc.id); bindAudioReview(doc, user, editable); });
    host.querySelectorAll("[data-ar-play]").forEach((b) => b.addEventListener("click", () => playSegment(doc.id, b.dataset.arPlay, b)));
  }

  async function deleteSessionAudio(docId) {
    const sync = window.TheraSync || {};
    if (!(sync.mode === "server" && sync.token)) return;
    try { await fetch(`/api/audio?docId=${encodeURIComponent(docId)}`, { method: "DELETE", headers: { authorization: `Bearer ${sync.token}` } }); } catch (_) { }
  }

  async function playSegment(docId, segId, btn) {
    const sync = window.TheraSync || {};
    if (!(sync.mode === "server" && sync.token)) return;
    const old = btn.textContent; btn.textContent = "Loading…"; btn.disabled = true;
    try {
      const r = await fetch(`/api/audio?docId=${encodeURIComponent(docId)}&seg=${encodeURIComponent(segId)}`, { headers: { authorization: `Bearer ${sync.token}` } });
      if (!r.ok) throw new Error("unavailable");
      const url = URL.createObjectURL(await r.blob());
      const a = new Audio(url);
      a.onended = a.onerror = () => URL.revokeObjectURL(url); // release either way
      try { await a.play(); } catch (e) { URL.revokeObjectURL(url); throw e; }
    } catch (_) { /* ignore */ } finally { btn.textContent = old; btn.disabled = false; }
  }

  /* Which sections the machine wrote and which the therapist did. Dictation
     and the cleanup pass set a field here; typing in it clears the flag.

     Two things depend on knowing: the note can say, per field, whether
     anything is going to arrive on its own or whether it is waiting for the
     therapist — and the cleanup pass can overwrite its own earlier guess
     without also overwriting a paragraph somebody sat down and wrote. */
  function markAiFilled(doc, field, filled) {
    if (!doc.data.aiFilled) doc.data.aiFilled = {};
    doc.data.aiFilled[field] = !!filled;
  }
  const isAiFilled = (doc, field) => !!(doc.data.aiFilled || {})[field];

  function appendField(doc, field, sentence, silent) {
    const cur = (doc.data[field] || "").trim();
    doc.data[field] = cur ? cur + (cur.endsWith(".") ? " " : ". ") + sentence : sentence;
    markAiFilled(doc, field, true);
    if (silent) return; // data only — the open view belongs to another doc
    const t = document.querySelector(`textarea[data-field="${field}"]`);
    if (t) t.value = doc.data[field];
  }

  /* One spoken breath usually carries several documentation sentences. Split
     on sentence enders so each lands in its own section; a paragraph with no
     punctuation at all stays whole rather than being chopped arbitrarily.

     Titles are the exception that mattered: "Dr. Santos referred me for the
     shoulder" split at the period after "Dr", so Subjective got the word
     "Dr." on its own and Reason for referral got a sentence starting with a
     surname. Abbreviations are stitched back onto the sentence they belong
     to before anything is routed. */
  const ABBREV_RE = /(?:^|\s)(?:dr|dra|mr|mrs|ms|sr|jr|st|prof|atty|engr|capt|gen|rev|no|vs|approx|est|fig|dept|univ|inc|ltd|co|e\.g|i\.e|etc|a\.m|p\.m|[a-z])\.$/i;

  function splitSentences(text) {
    const raw = String(text || "").match(/[^.!?;]+[.!?;]*/g) || [];
    const parts = [];
    for (const piece of raw) {
      const prev = parts[parts.length - 1];
      if (prev !== undefined && ABBREV_RE.test(prev)) parts[parts.length - 1] = prev + piece;
      else parts.push(piece);
    }
    const out = parts.map((x) => x.trim()).filter(Boolean);
    return out.length ? out : [text];
  }

  /* ---- what the therapist already wrote, against what the AI proposes ----

     A therapist who typed during the recording arrives at the review holding
     two accounts of the same visit. The question they have to answer, per
     section, is not "is this text good" — it is "is any of this SOMETHING I
     DID NOT ALREADY SAY". Reading two paragraphs word by word to find out is
     exactly the work the review exists to remove, so the comparison is drawn
     rather than left to the eye.

     Sentence-level, not word-level, and the choice matters. Word-level
     highlighting on clinical prose lights up every "the" and "patient" and
     says nothing; a sentence is also the unit a therapist actually keeps or
     drops. Each of the AI's sentences is scored on how much of its CONTENT
     survives in what the therapist wrote, and called `seen` above a
     threshold.

     Numbers are content words on purpose and are never normalised: "flexion
     120 degrees" and "flexion 130 degrees" must not read as the same
     sentence, because the entire reason to look at this screen is to catch
     the visit where they disagree.

     This is a reading aid and it is labelled as one in the UI. It has no vote
     in what gets applied — the therapist's tick decides that, exactly as
     before. */
  const OVERLAP_STOP = new Set(("a an and are as at be been being but by for from had has have he her him his i in "
    + "into is it its me my of on or our she that the their them then there these they this those to was were "
    + "what when which who will with you your patient pt reports reported report states stated denies denied "
    + "notes noted per also very quite about").split(" "));

  /* Content tokens, lowercased. Slashes and decimals are kept inside a token
     so "7/10", "4+/5" and "1.5" survive as single comparable units — split
     them and a pain score of 7/10 would half-match a 7-week history. */
  function contentWords(s) {
    return String(s || "").toLowerCase()
      .replace(/[^a-z0-9+/.\s-]+/g, " ")
      .split(/\s+/)
      .map((w) => w.replace(/^[-.]+|[-.]+$/g, ""))
      .filter((w) => w && !OVERLAP_STOP.has(w));
  }

  /* SEEN_AT is deliberately high. The cost of the two mistakes is not
     symmetric: calling a genuinely new sentence "already written" invites the
     therapist to skip past a finding that is not in their note, while calling
     a duplicate "new" costs them one line of reading. So the benefit of the
     doubt goes to NEW. */
  const SEEN_AT = 0.7;

  function overlapSentences(mine, theirs) {
    const have = new Set(contentWords(mine));
    return splitSentences(theirs).map((text) => {
      const words = contentWords(text);
      if (!words.length) return { text, seen: false, score: 0, words: 0 };
      const hit = words.filter((w) => have.has(w)).length;
      const score = hit / words.length;
      return { text, seen: have.size > 0 && score >= SEEN_AT, score, words: words.length };
    });
  }

  /* ---- provisional pins ----

     What the body map shows WHILE the visit is still recording. The parser
     reads each chunk as it comes back from transcription and marks the regions
     it hears; the whole-visit AI pass then replaces the lot when the therapist
     approves the review.

     Measured against the eval transcripts, the parser and the AI agree on the
     map for 78% of visits. On the rest the parser both over-pins and
     under-pins — one case shows six regions where the AI keeps two, another
     shows none where the AI finds both knees — so these marks are drawn as a
     QUESTION, not as the chart. Dashed, dimmed, and labelled "not checked yet"
     wherever they appear, because a mannequin that confidently shows six pins
     and then drops to two teaches a therapist to distrust the map.

     They exist for one reason: a therapist recording a forty-minute visit at a
     screen that never moves cannot tell a working microphone from a dead one.
     This is the "I am hearing you, and here is what I think I heard" signal —
     the same job the level meter does for audio, one layer up.

     Deliberately NOT written: section text, measurements, outcome scores.
     Those are the note, they are what the therapist signs, and nothing reaches
     them until the visit has been read whole. */
  function addProvisionalPins(doc, user, text, dstate) {
    if (!doc.data.mapPoints) doc.data.mapPoints = [];
    let added = 0;
    for (const raw of splitSentences(String(text || ""))) {
      const parsed = PR.parseUtterance(raw);
      if (!parsed.text || !parsed.mentions.length) continue;
      /* The same gate routeUtterance applies, and for the same reasons: a
         region named inside a measurement, by the clinician, or in a section
         that is not a complaint is vocabulary rather than a finding. */
      const meas = parsed.measurements || {};
      const nMeas = (meas.rom || []).length + (meas.mmt || []).length
        + (meas.special || []).length + (meas.pain || []).length;
      const clinician = PR.guessSpeaker(parsed.text) === "clinician";
      const section = PR.classifyUtterance(parsed.text, parsed, parsed.measurements);
      const notAComplaint = ["reason", "precautions", "pmh", "assessment"].includes(section);
      for (const m of parsed.mentions) {
        if ((nMeas || clinician || notAComplaint) && m.summary.startsWith("Mentioned this area")) continue;
        const before = doc.data.mapPoints.length;
        addDocMapPoint(doc, m, null, "");
        const pt = doc.data.mapPoints[doc.data.mapPoints.length - 1];
        /* A repeat merges into the pin that is already there, so the flag is
           set on whatever addDocMapPoint touched rather than only on new
           points — a provisional pin mentioned twice is still provisional. */
        if (pt) pt.provisional = true;
        if (doc.data.mapPoints.length > before) added += 1;
      }
    }
    if (!added && !doc.data.mapPoints.some((p) => p.provisional)) return 0;
    S.updateDocData(doc.id, doc.data, user);
    drawAllPoints(doc);
    drawMapNotes(doc, dstate);
    return added;
  }

  /* ---- recording into ONE section ----

     The same arc as the visit recorder, at section scale: record, stop,
     transcribe, let the AI read it, then show the therapist what it wrote and
     wait. Nothing is written into the section while the microphone is open,
     for exactly the reason the visit recorder does not either — a sentence the
     therapist restarts halfway through should never have reached the note.

     It deliberately does NOT reuse the visit recorder's state. Two recordings
     that share `captured` would have a section burst processed as part of the
     visit, or a visit discarded by finishing a section. They share the ENGINE
     and the processing screen; they share no state.

     Audio is keyed `docId#field` rather than docId, so the unfinished-recording
     probe on the visit recorder — an exact match on docId — never picks a
     section burst up and offers to process it as the whole visit.

     There is no pre-recording dialog here and that is deliberate. That screen
     exists to set expectations before a therapist walks away from a
     forty-minute recording; a section burst is a few seconds they start and
     stop on purpose, and a modal in front of each one is ceremony they would
     learn to click through. */
  let sectionRec = null;   // { field, engine, stop() } while a section is recording

  function sectionRecordingActive() { return !!sectionRec; }

  async function startSectionRecording(doc, user, field) {
    const label = fieldLabel(doc.type, field);
    const key = `${doc.id}#${field}`;
    const ceilMin = S.settings().maxDictationMinutesPerVisit || 30;
    const priorSec = Number(doc.data._dictationSeconds) || 0;

    const engine = recorderEngine({
      docId: key,
      billedSoFar: priorSec,          // the visit's ceiling covers every mic on it
      ceilingSeconds: ceilMin * 60,
      onLevel: (voiced) => paintSectionRecording(field, label, voiced),
      /* Fires only for the engine's OWN stops — the 20-minute limit and the
         per-visit ceiling. A stop the therapist presses goes straight to
         stopSectionRecording, because engine.stop() does not call this. */
      onStop: () => { stopSectionRecording(doc, user, field); },
    });
    const ok = await engine.start();
    if (!ok) {
      showCheckPanel(doc, user, field, { error: "Mic blocked — allow microphone access and try again." });
      return false;
    }
    /* doc and user ride along: the Stop button is painted by a module-level
       function that has neither, and reaching for S.currentUser() there would
       be a second source of truth for who is writing this note. */
    sectionRec = { field, engine, doc, user };
    paintSectionRecording(field, label, false);
    return true;
  }

  /* The recording indicator lives in the section's own panel — the same slot
     the result comes back into. One place for the whole lifecycle means the
     therapist's eye never has to move, and the Stop control is on screen for
     as long as the microphone is open, which is the property that matters. */
  function paintSectionRecording(field, label, voiced) {
    const host = document.querySelector(`[data-fieldcheck="${field}"]`);
    if (!host) return;
    const live = host.querySelector(".dict-rec");
    if (live) { live.classList.toggle("voiced", !!voiced); return; }
    host.hidden = false;
    host.innerHTML = `
      <div class="dict-rec">
        <span class="rec-dot"></span>
        <span class="dict-rec-what">Recording into <b>${esc(label)}</b> — nothing is written until you stop.</span>
        <button class="btn small primary" data-recstop="${esc(field)}" type="button">Stop &amp; process</button>
      </div>`;
    host.querySelector("[data-recstop]").addEventListener("click", () => {
      const b = host.querySelector("[data-recstop]");
      if (b) { b.disabled = true; b.textContent = "Stopping…"; }
      /* stopSectionRecording owns engine.stop(); calling the engine here would
         shut the microphone with nothing left to carry the chunks onward. */
      if (sectionRec && sectionRec.field === field) {
        stopSectionRecording(sectionRec.doc, sectionRec.user, field);
      }
    });
  }

  /* Stop, then the same three steps the visit recorder shows. The screen is
     shared on purpose: a therapist should not have to learn two different
     answers to "is it working, and how much longer". */
  async function stopSectionRecording(doc, user, field) {
    const rec = sectionRec;
    sectionRec = null;
    if (!rec || rec.field !== field) return;
    const label = fieldLabel(doc.type, field);
    const key = `${doc.id}#${field}`;
    const chunks = await rec.engine.stop();
    const secs = rec.engine.voicedSeconds();
    setSectionMicUI();
    /* The microphone is shut, so the panel must stop saying it is open.

       Everything below either replaces this panel with a result or hands the
       screen to procStage — but not on every path: a transcription that fails
       leaves the processing screen showing the failure and returns, and the
       section was left reading "Recording into … nothing is written until you
       stop" underneath it, indefinitely. Clearing here rather than on each
       path means a route added later cannot reintroduce that. */
    clearCheckPanel(field);

    if (!chunks.length || secs < 1) {
      showCheckPanel(doc, user, field, { error: `Nothing was recorded into ${label}. Press Dictate and speak, then stop.` });
      await savedAudio.clear(key).catch(() => {});
      return;
    }

    procStage.show(label);
    const mins = Math.max(1, Math.round(secs / 60));
    procStage.set("captured", "done", `Dictated into ${label} · about ${mins} minute${mins > 1 ? "s" : ""} of speech`);
    procStage.set("transcribe", "active", `0 of ${chunks.length}`);
    const lang = (document.getElementById("langSel") || {}).value || "fil-PH";
    let out;
    try {
      out = await processRecording(key, lang, chunks,
        (n, total) => procStage.set("transcribe", "active", `${n} of ${total}`));
    } catch (e) {
      procStage.fail("transcribe", "Couldn't transcribe that. The recording is still on this device.");
      return;
    }
    /* Billed the moment it comes back, before anything can throw below it —
       the same rule the visit recorder follows, and for the same reason. */
    recordDictationSeconds(doc.id, out.billedSeconds, user);
    if (!out.text) {
      procStage.fail("transcribe", out.errors.length
        ? `Couldn't transcribe: ${out.errors[0]}. Nothing was written into ${label}.`
        : `Nothing recognisable in that recording. Nothing was written into ${label}.`);
      await savedAudio.clear(key).catch(() => {});
      return;
    }
    const repaired = PR.correctDictation(out.text);
    if (repaired.fixes.length) noteDictationFixes(repaired.fixes);
    await savedAudio.clear(key).catch(() => {});

    /* The transcript is kept whatever the AI does next. It is what was said,
       it is billed, and a therapist whose section draft fails should still be
       able to read their own words rather than be told to say them again. */
    const live = S.getDoc(doc.id) || doc;
    captureUtterances(live, user, repaired.text, currentDocState);

    procStage.set("transcribe", "done", "Speech only — the silence was never sent.");
    procStage.set("read", "active", `Writing ${label} from what you said.`);
    const sync = window.TheraSync || {};
    if (!sync.checkSection) {
      procStage.fail("read", `The AI isn't available here, so ${label} wasn't written. What you said is in the transcript.`);
      return;
    }
    let res;
    try {
      res = await sync.checkSection({ spoken: repaired.text, label, field });
    } catch (e) { res = null; }
    if (!res) {
      procStage.fail("read", `Couldn't write ${label} from that recording. What you said is in the transcript.`);
      return;
    }
    procStage.set("read", "done", "Written. Nothing is in the note yet — check it below.");
    procStage.hide();
    showCheckPanel(live, user, field, { filed: "", result: res, spoken: repaired.text });
    const wrap = document.querySelector(`[data-fieldwrap="${field}"]`);
    if (wrap) wrap.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  /* Repaint every section mic from the one piece of state that decides it.
     Defined at module level because both the button handler and the stop path
     need it, and they do not share a closure. */
  function setSectionMicUI() {
    for (const b of document.querySelectorAll("[data-fieldmic]")) {
      const on = !!sectionRec && sectionRec.field === b.dataset.fieldmic;
      b.classList.toggle("listening", on);
      const wrap = b.closest("[data-fieldwrap]");
      if (wrap) wrap.classList.toggle("dictating", on);
      /* Every OTHER section mic is disabled while one is open. There is one
         microphone on the device, and a second button that looks pressable is
         a therapist dictating into a section that is not listening. */
      b.disabled = !!sectionRec && !on;
    }
  }

  /* What recording does, said before the microphone opens.

     The one thing on it that matters: the note does NOT fill itself in as you
     speak. That is the single most surprising property of this flow to anyone
     who has used dictation software before, and a therapist who believes the
     opposite spends the visit waiting for text that is never coming, then
     assumes the microphone is broken.

     Returns a promise for the therapist's answer, so the caller can simply
     not start the recorder when they back out. */
  function confirmRecording(doc, hasPrior) {
    return new Promise((resolve) => {
      const m = showModal(`
        <h2>${hasPrior ? "Record more of this visit" : "Record this visit"}</h2>
        <p style="font-size:13.5px; line-height:1.55; margin-top:-2px">
          Speak normally, for as long as the patient needs. ${hasPrior
            ? "This is added to what you already recorded, and it is all processed together."
            : "Take the whole visit in one go."}</p>
        <ul style="font-size:13px; line-height:1.6; padding-left: 18px; margin: 10px 0">
          <li><b>The note does not fill itself in while you speak.</b> Nothing is written until you stop and approve it — so a detail the patient corrects later never reaches the chart.</li>
          <li><b>You can still type.</b> Leave the recording screen at any time and write in any section; the microphone stays open and visible.</li>
          <li><b>Only speech is sent.</b> Silence is skipped.</li>
        </ul>
        <div class="modal-actions">
          <button class="btn" id="recCancel" type="button">Not now</button>
          <button class="btn primary" id="recStart" type="button">🎤 Start recording</button>
        </div>`);
      let answered = false;
      const done = (v) => { if (answered) return; answered = true; closeModal(); resolve(v); };
      m.querySelector("#recCancel").addEventListener("click", () => done(false));
      m.querySelector("#recStart").addEventListener("click", () => done(true));
      /* Dismissing by clicking the backdrop is a "no". showModal wires that
         click to closeModal directly, so the promise has to be settled from
         the node going away or a therapist who clicked outside would leave
         this pending forever and the record button dead. */
      const root = document.getElementById("modalRoot");
      const obs = new MutationObserver(() => {
        if (!root.contains(m)) { obs.disconnect(); done(false); }
      });
      obs.observe(root, { childList: true, subtree: true });
    });
  }

  /* ---- the processing screen ----

     Owns the whole arc between Stop and the review: transcription, the
     whole-visit read, and whatever failed on the way. It is a module-level
     object rather than a closure because two callers drive it — the recorder,
     which owns transcription, and runRefine(), which is a top-level function
     and cannot see the recorder's scope.

     Every step is a real step. `detail` carries the honest running count; no
     step invents progress it cannot measure, and there is no bar creeping
     across a call whose duration nobody knows. */
  const procStage = {
    el: () => document.getElementById("procStage"),
    /* `scope` retitles the screen for a section run. Omitted, it resets to the
       whole-visit wording — a section run must not leave "Writing Subjective"
       standing on the next visit's processing screen. */
    show(scope) {
      const el = this.el();
      if (!el) return;
      const put = (sel, text) => {
        const n = el.querySelector(sel);
        if (n) n.textContent = text != null ? text : (n.dataset.default || "");
      };
      put("#procScope", scope ? "Processing this section" : "Processing this visit");
      put('[data-title="read"]', scope ? `Writing ${scope}` : null);
      put("#procNote", scope
        ? `Nothing reaches ${scope} yet. When this finishes you get to read it and decide.`
        : null);
      /* Re-parented to <body> for the same stacking-context reason the
         recording stage is: an ancestor already forms one, and a "full
         screen" overlay resolved inside it paints under the sidebar. */
      document.body.appendChild(el);
      el.hidden = false;
      document.body.classList.add("recording-stage");   // reuses the scroll lock
      const actions = document.getElementById("procActions");
      if (actions) { actions.hidden = true; actions.innerHTML = ""; }
      const spin = el.querySelector(".proc-spin");
      if (spin) spin.classList.remove("stopped");
      /* Detail text is reset too, not just state. A second run through this
         screen kept whatever the first one ended on — so a failed retry showed
         the previous run's "Read." under a step that had not started, which is
         the one place a therapist is reading closely for what went wrong. */
      for (const k of ["captured", "transcribe", "read"]) {
        const d = el.querySelector(`[data-detail="${k}"]`);
        if (d) d.textContent = d.dataset.default || "";
        this.set(k, "waiting");
      }
    },
    hide() {
      const el = this.el();
      if (!el) return;
      el.hidden = true;
      document.body.classList.remove("recording-stage");
    },
    /* state: waiting | active | done | failed */
    set(key, state, detail) {
      const el = this.el();
      if (!el) return;
      const li = el.querySelector(`[data-step="${key}"]`);
      if (!li) return;
      li.dataset.state = state;
      if (detail != null) {
        const d = li.querySelector(`[data-detail="${key}"]`);
        if (d) d.textContent = detail;
      }
    },
    /* The screen has to be able to END on a failure. Without this a failed
       transcription left a spinner turning over a step that was never coming
       back, which reads as a hang rather than as the error it is — and the
       recording is still on the device, which is the one thing the therapist
       needs told. */
    fail(key, message, onClose) {
      this.set(key, "failed", message);
      const el = this.el();
      const actions = document.getElementById("procActions");
      if (!el || !actions) return;
      const spin = el.querySelector(".proc-spin");
      if (spin) spin.classList.add("stopped");
      actions.hidden = false;
      actions.innerHTML = `<button class="btn primary" id="procClose" type="button">Back to the note</button>`;
      actions.querySelector("#procClose").addEventListener("click", () => {
        this.hide();
        if (onClose) onClose();
      });
    },
  };

  /* ---- what the AI wrote for one section, drawn under that section ----

     The offer, and only the offer. The note is not touched until the therapist
     presses a button here — a section that rewrote itself the moment the
     recording stopped would be the live-dictation mistake one layer up: text
     arriving in a signed record that nobody chose to put there.

     When the section is EMPTY this is a simple accept. When it already holds
     something — the therapist typed while recording, or dictated into it
     earlier — it becomes the same reconciliation the whole-visit review does,
     marked the same way by the same function, because a therapist should not
     have to learn two answers to one question. */
  const CHECK_KIND = {
    missed: ["warn", "said, but not written here"],
    misplaced: ["warn", "may belong in another section"],
    ambiguous: ["info", "worth a second look"],
  };

  /** Empty the section's panel. Shared so "the mic is closed" and "here is the
      result" cannot disagree about who owns that space. */
  function clearCheckPanel(field) {
    const host = document.querySelector(`[data-fieldcheck="${field}"]`);
    if (host) { host.hidden = true; host.innerHTML = ""; }
  }

  function showCheckPanel(doc, user, field, state) {
    const host = document.querySelector(`[data-fieldcheck="${field}"]`);
    if (!host) return;
    const close = () => { host.hidden = true; host.innerHTML = ""; };
    const label = fieldLabel(doc.type, field);
    const dismissable = (html) => {
      host.hidden = false;
      host.innerHTML = html;
      host.querySelector("[data-checkclose]").addEventListener("click", close);
    };

    if (state.error) {
      return dismissable(`<div class="dict-check-line warn">${esc(state.error)}
        <button class="btn small" data-checkclose="1" type="button">Dismiss</button></div>`);
    }

    const out = state.result || {};
    const issues = out.issues || [];
    const drafted = String(out.tidied || "").trim();
    const current = String(doc.data[field] || "").trim();

    /* The recording carried nothing this section could use. Said plainly, and
       the transcript is named — what was said IS kept, and a therapist who
       believes their words vanished will simply say them again. */
    if (!drafted) {
      return dismissable(`<div class="dict-check-line warn">
        Nothing in that recording belonged in ${esc(label)}. What you said is in the transcript.
        <button class="btn small" data-checkclose="1" type="button">Dismiss</button></div>`);
    }

    const parts = current ? overlapSentences(current, drafted) : [];
    const fresh = parts.filter((s) => !s.seen).length;

    host.hidden = false;
    host.innerHTML = `
      <div class="dict-check-head">✦ Written from what you said</div>
      ${issues.length ? `<ul class="dict-check-issues">${issues.map((x) => {
        const k = CHECK_KIND[x.kind] || CHECK_KIND.ambiguous;
        return `<li><span class="chip ${k[0]}">${esc(k[1])}</span> ${esc(x.detail)}</li>`;
      }).join("")}</ul>` : ""}
      ${current ? `
        <div class="rev-cmp">
          <div class="rev-cmp-head">
            <b>${fresh
              ? `${fresh} of ${parts.length} sentence${parts.length > 1 ? "s" : ""} say something ${esc(label)} doesn't already`
              : `${esc(label)} already says all of this`}</b>
            <span class="rev-cmp-key"><i class="cmp-new"></i>new <i class="cmp-seen"></i>already there</span>
          </div>
          <p class="rev-cmp-body">${parts.map((s) =>
            `<span class="${s.seen ? "cmp-seen" : "cmp-new"}">${esc(s.text)}</span>`).join(" ")}</p>
        </div>` : ""}
      <label class="dict-check-label">${current ? "What the recording said" : "Suggested wording"} — edit it, or leave it</label>
      <textarea class="dict-check-text" rows="3">${esc(drafted)}</textarea>
      <div class="dict-check-actions">
        ${current
          ? `<button class="btn small ai" data-checkuse="replace" type="button">Replace ${esc(label)}</button>
             <button class="btn small" data-checkuse="append" type="button">Add to the end</button>
             <button class="btn small" data-checkclose="1" type="button">Keep mine</button>`
          : `<button class="btn small ai" data-checkuse="replace" type="button">Use this</button>
             <button class="btn small" data-checkclose="1" type="button">Discard</button>`}
        <span class="hint">Nothing changes in ${esc(label)} until you press one of these.</span>
      </div>`;

    host.querySelector("[data-checkclose]").addEventListener("click", close);
    for (const btn of host.querySelectorAll("[data-checkuse]")) {
      btn.addEventListener("click", () => {
        const typed = host.querySelector(".dict-check-text").value.trim();
        if (!typed) return close();
        const text = btn.dataset.checkuse === "append" && current
          ? `${current}${/[.!?]$/.test(current) ? "" : "."} ${typed}`
          : typed;
        const ta = document.querySelector(`textarea[data-field="${field}"]`);
        if (ta) ta.value = text;
        doc.data[field] = text;
        /* Still machine-written. The therapist accepted a draft the recording
           produced; they did not write the section themselves, and marking it
           by hand would stop the whole-visit review from ever pre-ticking it. */
        markAiFilled(doc, field, true);
        S.updateDocData(doc.id, { [field]: text, aiFilled: doc.data.aiFilled }, user);
        renderFieldGuide(doc);
        close();
      });
    }
  }

  /* Subjective is, by definition, what the PATIENT reports. The live router
     had no notion of who was speaking, so every question the therapist asked
     and every cue they gave ("where does it hurt?", "push against my hand")
     was written into the patient's own words. These are the fields that only
     the patient can fill. */
  const PATIENT_VOICE_FIELDS = new Set(["subjective", "currentStatus"]);

  /** Which field of `type` one sentence belongs in — null means "nowhere in
      the note" (it still stands in the transcript, which is the verbatim
      record). `speaker` is optional; pass it and the clinician's own words
      stay out of the patient's sections. */
  function fieldForSentence(type, sentence, voice) {
    // A standardised score is data, not narrative: "LEFS is now 58 out of 80"
    // belongs in the outcome table the same way a ROM reading does, and
    // repeating it in Subjective just pads the note.
    if (CL.extractOutcomes(sentence).length) return null;

    /* The gate that decides note vs transcript. Everything below it is about
       WHICH section; this is about whether the sentence belongs in any of
       them. Without it the fallback was "Subjective", so small talk, parking,
       greetings and the therapist's own instructions all became the patient's
       reported history. */
    if (!PR.noteWorthy(sentence).file) return null;

    if (type === "discharge") return "summary";
    const meas = PR.extractMeasurements(sentence);
    if (type === "daily") {
      // ROM/MMT/special tests live in the measurement table only; pain ratings
      // are patient-reported, so those sentences still belong in Subjective
      const objMeas = meas.rom.length + meas.mmt.length + meas.special.length;
      if (objMeas) return null;
      if (/\bplan\b|\bnext (?:visit|session)\b|\bcontinue\b|\bfollow[- ]up\b|\btimes? a week\b|\bx\/week\b/i.test(sentence)) return "plan";
      if (/\b(assessment|impression|consistent with|tolerated|progressing|responding)\b/i.test(sentence)) return "assessment";
      return TREAT_RE.test(sentence) ? "summary" : "subjective";
    }
    const section = PR.classifyUtterance(sentence, PR.parseUtterance(sentence), meas);
    const field = type === "eval"
      ? { reason: "reason", precautions: "precautions", pmh: "pmh", assessment: "assessment", objective: "objectiveText", subjective: "subjective" }[section]
      : type === "progress"
        ? { reason: "currentStatus", precautions: "currentStatus", pmh: "currentStatus", assessment: "assessment", objective: "updatedFindings", subjective: "currentStatus" }[section]
        : null;
    if (!field) return null;
    /* The therapist observing out loud is an objective observation, not the
       patient's report — send it to the objective narrative rather than
       putting the clinician's words in the patient's mouth.

       This gate reads the VOICE rather than the speaker, and the difference is
       the whole point: "patient reports right shoulder pain 7/10" is spoken by
       the clinician but IS the patient's report, and gating on who spoke would
       file it as an objective finding. */
    if (voice === "clinician" && PATIENT_VOICE_FIELDS.has(field)) {
      return type === "eval" ? "objectiveText" : type === "progress" ? "updatedFindings" : null;
    }
    return field;
  }

  /* Which sections a therapist can aim the microphone at, per note type.
     The narrative fields only: a measurement table and a charge sheet are
     filled from what was said, not dictated into. */
  const DICTATABLE = {
    eval: ["reason", "precautions", "pmh", "subjective", "objectiveText", "assessment", "plan"],
    daily: ["subjective", "summary", "assessment", "plan"],
    progress: ["currentStatus", "updatedFindings", "assessment", "goalsProgress"],
    discharge: ["summary", "outcome", "recommendations"],
  };
  const isDictatable = (type, field) => (DICTATABLE[type] || []).includes(field);

  /**
   * File one spoken utterance into the note.
   *
   * `target` is the section the microphone was aimed at, or null for the
   * whole-visit mic that works the section out for itself. Aiming it is the
   * fix for the thing no classifier gets right often enough: whether a
   * sentence is the patient's report or the therapist's observation. When
   * the therapist has said which section they are filling, that answer beats
   * anything this code can infer from the words — so a target skips the
   * classifier entirely rather than being one more hint fed into it.
   */
  /* Store dictated lines in the transcript WITHOUT interpreting them.

     routeUtterance below is a one-way street: it pins a region the moment it
     hears the word, and nothing said later can un-pin it. A patient who
     revises themselves three sentences on ("not the right, the left") leaves
     BOTH pins on the mannequin and the therapist has to spot the wrong one.

     Live dictation has no choice — it only ever has the sentence in front of
     it. A finished recording has no such excuse: the whole conversation is in
     hand, so the reading is deferred to the refine pass, which can see the
     correction coming before anything reaches the chart or the body map. */
  function captureUtterances(doc, user, text, dstate) {
    if (!doc.data.transcript) doc.data.transcript = [];
    const time = nowTime();
    let n = 0;
    for (const line of String(text || "").split(/(?<=[.!?])\s+/)) {
      // the same normalisation parseUtterance opens with, and nothing else
      const t = line.trim().replace(/\s+/g, " ");
      if (!t) continue;
      doc.data.transcript.push({ time, text: t });
      n += 1;
    }
    if (!n) return 0;
    S.updateDocData(doc.id, doc.data, user);
    drawTranscript(doc, null, dstate);
    return n;
  }

  /* opts (all optional) re-file an entry that is already in the list:
       at         its index — the entry is rewritten in place, not appended
       keepPins   leave its pins exactly as they are (the therapist chose to)
       skipFields sections NOT to append to — ones the therapist has edited by
                  hand, where the old sentence could not be taken back out */
  function routeUtterance(doc, user, raw, dstate, silent, opts) {
    const o = opts || {};
    const parsed = PR.parseUtterance(raw);
    if (!parsed.text) return;
    if (!doc.data.transcript) doc.data.transcript = [];
    const redo = o.at != null && !!doc.data.transcript[o.at];
    const time = redo ? doc.data.transcript[o.at].time || nowTime() : nowTime();
    const uttId = redo ? o.at : doc.data.transcript.length;
    /* `filed` is the entry's receipt: the sentences it appended and the
       outcome scores it set, so deleting the entry can undo exactly that.
       Pins and readings carry the entry's uttId themselves. */
    const filed = { text: [], outcomes: [] };
    if (redo) Object.assign(doc.data.transcript[o.at], { text: parsed.text, filed, edited: true });
    else doc.data.transcript.push({ time, text: parsed.text, filed });

    const routed = [];
    const nMeas = mergeMeasurements(doc, parsed.measurements, uttId);
    if (nMeas) routed.push(`${nMeas} measurement${nMeas > 1 ? "s" : ""} → Objective`);

    // standardised scores ("LEFS 52 out of 80") file into the outcome table
    const foundOutcomes = CL.extractOutcomes(parsed.text) || [];
    foundOutcomes.forEach((o) => {
      const was = (doc.data.outcomes || []).find((x) => x.toolId === o.toolId);
      filed.outcomes.push({ toolId: o.toolId, score: o.score, prev: was ? was.score : null });
    });
    const nOut = mergeOutcomes(doc, foundOutcomes);
    if (nOut) routed.push(`${nOut} outcome measure${nOut > 1 ? "s" : ""} → Outcomes`);

    /* map points — skip mentions that are only part of a measurement
       ("shoulder flexion 130 degrees" is data, not a complaint), of a
       treatment narration ("we did manual therapy on the shoulder"), or of
       anything else the clinician said. A region the THERAPIST names without
       describing is nearly always vocabulary — "push against my hand",
       "point to your shoulder" — and pinning it put marks on the mannequin
       that no patient ever complained about. */
    /* Two different questions, asked separately. `clinician` is WHO SPOKE and
       decides whether a bare region-name is vocabulary rather than a
       complaint; `voice` is WHOSE REPORT it is and decides which section the
       text belongs in. Third-person narration is the case that separates
       them — the clinician's mouth, the patient's report. */
    const clinician = PR.guessSpeaker(parsed.text) === "clinician";
    const voice = PR.reportedVoice(parsed.text);
    /* A referral, a precaution, a history line or an impression names a
       region without complaining about it — "Dr. Santos referred me for the
       right shoulder", "consistent with a rotator cuff impingement". Those
       belong in their sections; putting them on the mannequin as well marks
       a body the patient never said anything about. */
    const section = PR.classifyUtterance(parsed.text, parsed, parsed.measurements);
    const notAComplaint = ["reason", "precautions", "pmh", "assessment"].includes(section);
    const pinnable = parsed.mentions.filter(
      (m) => !((nMeas || clinician || notAComplaint) && m.summary.startsWith("Mentioned this area"))
    );
    if (!o.keepPins) for (const m of pinnable) addDocMapPoint(doc, m, uttId, time);
    /* A loose signal attaches to whatever was pinned last, which is right for
       a follow-up ("about a seven out of ten") and wrong for a section that
       is not about the complaint at all — "no lifting for SIX WEEKS" is the
       precaution's duration, and it was landing on the shoulder. */
    /* Only while LISTENING. A typed finding is a point the therapist entered
       on purpose, not the next breath of the same complaint — "Waist
       tightness" typed under "Front head damage" was being filed on the head
       pin. Typed, it is left unpinned and the entry offers "Pin on body". */
    if (o.keepPins) {
      // the therapist kept this finding's pins as they were — nothing to do
    } else if (!parsed.mentions.length && parsed.loose && !notAComplaint && !dictationOn()) {
      routed.push("no body area recognised — use “Pin on body” to place it");
    } else if (!parsed.mentions.length && parsed.loose && !notAComplaint && (doc.data.mapPoints || []).length) {
      const pt = doc.data.mapPoints[doc.data.mapPoints.length - 1];
      pt.notes.push({ time, summary: parsed.loose.summary, quote: parsed.loose.quote, uttId, marks: [[0, parsed.text.length, false]] });
      routed.push(`follow-up → ${pt.part}`);
    } else if (pinnable.length) {
      routed.push(`${pinnable.length} body area${pinnable.length > 1 ? "s" : ""} → map`);
    }

    // text routing — sentence by sentence. Therapists talk in paragraphs
    // ("shoulder still hurts, flexion is 140, we did scaption"), and routing
    // the whole utterance to one field meant everything but the first match
    // was dropped: a daily note that mentioned any measurement lost its
    // subjective and treatment text entirely.
    const filedTo = [];
    let heldBack = 0;
    for (const sentence of splitSentences(parsed.text)) {
      /* A sentence can be half small talk and half complaint. File the half
         that is documentation and leave the wedding in the transcript. */
      const clinical = PR.trimToClinical(sentence);
      if (!clinical) { heldBack += 1; continue; }
      const field = fieldForSentence(doc.type, clinical, voice);
      if (!field) { heldBack += 1; continue; }
      if ((o.skipFields || []).includes(field)) continue;
      appendField(doc, field, cap(clinical), silent);
      filed.text.push({ field, sentence: cap(clinical) });
      if (!filedTo.includes(field)) filedTo.push(field);
    }
    for (const f of filedTo) routed.push(`text → ${fieldLabel(doc.type, f)}`);
    /* Say so out loud. A sentence that reaches the transcript and no section
       is the normal, correct outcome for small talk — but silence about it
       reads exactly like the mic missing a real complaint. */
    if (heldBack && !filedTo.length) routed.push("transcript only — nothing clinical to file");
    else if (heldBack) routed.push(`${heldBack} line${heldBack > 1 ? "s" : ""} kept to the transcript only`);

    S.updateDocData(doc.id, doc.data, user);
    if (silent) return;
    drawAllPoints(doc);
    drawMapNotes(doc, dstate);
    drawTranscript(doc, null, dstate);
    refreshMeasTable(doc);
    /* The note's own header summary and the per-group fill counts both describe
       what is in the document, and dictation is the main thing that puts
       anything there — without this a group filled itself while its count sat
       at 0, which is precisely the case the count exists for. */
    renderFieldGuide(doc);
    const log = document.getElementById("routeLog");
    if (log) log.textContent = routed.length ? "Filed: " + routed.join(" · ") : "Heard (saved to transcript)";
  }

  /* Every field DICTATABLE offers the microphone on needs an entry here.

     The fallback is `|| field`, which returns the raw camelCase property name
     — and that string is not cosmetic. It is shown to the therapist ("Nothing
     was recorded into goalsProgress"), and it is sent to the section writer as
     `SECTION: <label>` (server.js), where it is the ONLY thing telling the
     model which section it is writing. goalsProgress, outcome and
     recommendations were missing until 2026-09-09, so all three shipped the
     property name to both audiences. */
  function fieldLabel(type, field) {
    return ({
      reason: "Reason for referral", precautions: "Precautions", pmh: "Past medical history",
      subjective: "Subjective", objectiveText: "Objective", assessment: "Assessment", plan: "Plan",
      summary: type === "discharge" ? "Summary of care" : "Treatment summary",
      currentStatus: "Current status", updatedFindings: "Updated findings",
      goalsProgress: "Progress toward goals", outcome: "Outcome",
      recommendations: "Recommendations",
    })[field] || field;
  }

  function refreshMeasTable(doc) {
    const table = document.getElementById("measTable");
    if (!table) return;
    const holder = table.closest(".field");
    const temp = document.createElement("div");
    temp.innerHTML = measurementEditor(doc, doc.status !== "signed" && S.canDocument(S.currentUser()));
    holder.replaceWith(temp.firstElementChild);
    bindMeasurementEditor(doc, S.currentUser());
    renderFieldGuide(doc);
  }

  function addDocMapPoint(doc, m, uttId, time) {
    if (!doc.data.mapPoints) doc.data.mapPoints = [];
    const key = `${m.partName}|${m.side || ""}`;
    let pt = doc.data.mapPoints.find((x) => x.key === key);
    if (!pt) {
      pt = { key, part: m.partName, side: m.side, view: m.view, x: m.x, y: m.y, notes: [] };
      while (doc.data.mapPoints.some((o) => o !== pt && o.view === pt.view && Math.abs(o.x - pt.x) < 9 && Math.abs(o.y - pt.y) < 10)) pt.y += 12;
      doc.data.mapPoints.push(pt);
    }
    const last = pt.notes[pt.notes.length - 1];
    if (!last || last.summary !== m.summary || last.uttId !== uttId) {
      pt.notes.push({ time, summary: m.summary, quote: m.quote, uttId, marks: [[m.winStart, m.winEnd, false], [m.start, m.end, true]] });
    }
  }

  /* ================= what fills itself, and what does not =================

     A therapist looking at a blank evaluation could not tell which boxes were
     waiting for dictation to arrive and which were waiting for them. Both
     look identical: an empty textarea. So either they typed everything —
     including the six sections the microphone was about to fill — or they
     dictated and signed a note with an empty Plan, because nothing ever said
     that the Plan is not something a transcript can produce.

     Three honest answers, per field:

       filled     dictation and the AI cleanup both write here
       drafted    they write here only if you say it out loud, and it is a
                  clinical judgement, so you confirm it either way
       yours      nothing writes here but you

     The map is derived from what the router ACTUALLY does — fieldForSentence
     for the narrative fields, mergeMeasurements and mergeOutcomes for the
     tables — rather than from what would be nice. If routing changes, this
     has to change with it, and the check in test/adversarial.test.js fails
     when the two disagree. */

  const FIELD_SOURCES = {
    /* Referral, precautions and history file only when a finding reads like
       one ("referred by Dr. Santos…", "history of diabetes"). Ordinary
       findings never do, so in practice the therapist writes these from the
       referral and intake — "Filled from your findings" over-promised. */
    eval: {
      reason: "drafted", precautions: "drafted", pmh: "drafted",
      subjective: "filled", objectiveText: "filled",
      assessment: "drafted", plan: "yours",
    },
    daily: {
      subjective: "filled", summary: "filled",
      assessment: "drafted", plan: "drafted",
    },
    progress: {
      currentStatus: "filled", updatedFindings: "filled",
      assessment: "drafted", goalsProgress: "yours",
    },
    discharge: {
      summary: "filled", outcome: "yours", recommendations: "yours",
    },
  };

  /* The parts of a note that are not textareas. Measurements and outcome
     scores file themselves from dictation; goals and the charge sheet never
     do, and a therapist who assumed otherwise would sign an unbillable note. */
  const SECTION_SOURCES = {
    measurements: { label: "Objective measurements", source: "filled", types: ["eval", "daily", "progress"] },
    outcomes: { label: "Outcome measures", source: "filled", types: ["eval", "progress", "discharge"] },
    bodymap: { label: "Body chart findings", source: "filled", types: ["eval", "daily", "progress"] },
    goals: { label: "Goals", source: "yours", types: ["eval", "progress", "discharge"] },
    time: { label: "Time with the patient", source: "yours", types: ["eval", "daily", "progress", "discharge"] },
  };

  /* One row per source, and every surface naming a source reads from here: the
     badge on a field label, the tooltip behind it, and the legend under the
     progress bar. They used to be three separate strings in three voices — the
     badge said "AI fills this", the legend "AI fills it", the tooltip opened
     lowercase mid-sentence, and the legend drew a plain dot where the badge
     drew a star, so the key and the thing it keyed did not look related.

     The wording is third person throughout. A note is read later by someone
     who is not the person who wrote it — a colleague, a reviewer, the same
     therapist a year on — and "the clinician" is who the record means. It also
     stops the AI-filled sections reading as finished: the therapist reviews
     and edits every one of them before it is signed. */
  /* The same three sources, described for a clinic with dictation paused:
     typed findings fill a section, the AI only polishes on request. */
  const SOURCE_META_TYPED = {
    filled: {
      tone: "muted", mark: "↳", label: "Filled from your findings",
      blurb: "Findings you type above the body map file here. Edit freely before signing — the optional AI polish can tidy the wording.",
    },
    drafted: {
      tone: "warn", mark: "↳", label: "Filled if a finding fits",
      blurb: "Files here only when a finding clearly belongs. Usually you write it; it is always yours to confirm.",
    },
    yours: {
      tone: "muted", mark: "✍", label: "You write",
      blurb: "Nothing files here automatically — write this section yourself.",
    },
  };
  const sourceMeta = () => (dictationOn() ? SOURCE_META : SOURCE_META_TYPED);

  const SOURCE_META = {
    filled: {
      tone: "muted", mark: "✦", label: "AI fills · clinician reviews",
      blurb: "Dictation writes this section and the AI review rewrites it. The clinician reviews and edits it before signing.",
    },
    drafted: {
      tone: "warn", mark: "✦", label: "AI drafts · clinician confirms",
      blurb: "Written only if it is said out loud, and always the clinician's call to confirm or change.",
    },
    yours: {
      tone: "muted", mark: "✍", label: "Clinician writes",
      blurb: "Nothing files here from dictation — the clinician writes this section.",
    },
  };

  const fieldSourceOf = (type, field) => (FIELD_SOURCES[type] || {})[field] || "yours";

  /* ---- note workflow groups (the right-hand column of a document) ----

     An item is either a text field by name, or a non-textarea section written
     "@measurements" / "@goals". Both answer the same question — has this part
     of the note got anything in it — which is what the group's fill count on
     the header is counting. */
  /* Measurements are not one array — dictation sorts them into rom / mmt /
     special / pain as it files them, and the editor renders the four as one
     table. Counting `data.measurements` counted a key nothing ever writes, so
     the Objective group read 0 with four measurements sitting under it. */
  const MEASUREMENT_KEYS = ["rom", "mmt", "special", "pain"];
  const docPartCount = (doc, id) => {
    const data = doc.data || {};
    if (id === "goals") return S.goalsFor(doc.patientId).length;
    if (id === "measurements") return MEASUREMENT_KEYS.reduce((n, k) => n + ((data[k] || []).length), 0);
    if (id === "time") return Number((data.timeLog || {}).minutes) > 0 ? 1 : 0;
    return (data[id] || []).length;
  };
  const docItemDone = (doc, it) => (it.charAt(0) === "@"
    ? docPartCount(doc, it.slice(1)) > 0
    : !!String((doc.data || {})[it] || "").trim());
  const groupTone = (done, total) => (done >= total ? "good" : done ? "warn" : "muted");

  /* Which groups a therapist keeps shut, remembered across notes and reloads.
     Keyed by document type, so collapsing Billing on daily notes doesn't also
     collapse it on the evaluation where they do fill it in. */
  const LS_DOC_GROUPS = "therachart-doc-groups";
  const collapsedGroups = () => {
    try { return JSON.parse(localStorage.getItem(LS_DOC_GROUPS) || "{}") || {}; } catch { return {}; }
  };
  const groupCollapsed = (key) => !!collapsedGroups()[key];
  function setGroupCollapsed(key, on) {
    try {
      const m = collapsedGroups();
      if (on) m[key] = 1; else delete m[key];
      localStorage.setItem(LS_DOC_GROUPS, JSON.stringify(m));
    } catch { /* private browsing — the preference just doesn't stick */ }
  }

  /** Repaint every group's "2/3" chip in place. Called from renderFieldGuide so
      the headers track what has actually been filled without a re-render — a
      dictated sentence lands in a collapsed group and the count still moves. */
  function refreshGroupCounts(doc) {
    document.querySelectorAll("details.doc-group[data-items]").forEach((el) => {
      const items = (el.dataset.items || "").split(",").filter(Boolean);
      const chip = el.querySelector(".doc-group-count");
      if (!items.length || !chip) return;
      const done = items.filter((it) => docItemDone(doc, it)).length;
      chip.textContent = `${done}/${items.length}`;
      chip.className = `chip ${groupTone(done, items.length)} doc-group-count`;
    });
  }

  /* ================= STEP BY STEP (a draft note on a phone) =================
     A daily note is six screens tall on a phone. Here it is one section at a
     time, with Next under the thumb where the tab bar was.

     Nothing is moved or drawn twice. The whole note is on the page exactly as
     on a desktop — same ids, same autosave, same listeners — and each part says
     which step it belongs to (data-step); the parts of the other steps are
     hidden. So a finding typed in the first step still fills the sections of
     the later ones, and "show the whole note" only has to stop hiding.

     First step: findings. Last: finish — how long the visit took, what is still
     empty, insights, sign. One step per section in between. */
  const LS_WHOLE_NOTE = "therachart-note-whole", LS_NOTE_STEP = "therachart-note-step";
  const wholeNote = () => { try { return localStorage.getItem(LS_WHOLE_NOTE) === "1"; } catch { return false; } };
  let noteSteps = null; // { doc, page, list: [{ id, label, items }], at, movedAt }
  const stepsOn = () => !!(noteSteps && noteSteps.page.isConnected && phoneWidth.matches && !wholeNote());

  // which step each draft was left on: a phone closes the app between patients
  const leftAt = () => { try { return JSON.parse(localStorage.getItem(LS_NOTE_STEP) || "[]"); } catch { return []; } };
  const rememberStep = (docId, id) => {
    try { localStorage.setItem(LS_NOTE_STEP, JSON.stringify([[docId, id], ...leftAt().filter(([d]) => d !== docId)].slice(0, 30))); } catch { }
  };

  function startSteps(doc, view, signBtn) {
    const list = [{ id: "findings", label: "Findings" }];
    view.querySelectorAll("details.doc-group").forEach((g) => {
      const items = (g.dataset.items || "").split(",").filter(Boolean);
      const last = items.includes("@time"); // asked at the end, with signing
      g.dataset.step = last ? "finish" : g.dataset.group;
      if (!last) list.push({ id: g.dataset.group, label: g.querySelector(".doc-group-title").firstChild.textContent.trim(), items });
    });
    list.push({ id: "finish", label: "Finish & sign" });
    // a redraw of the open note (data arriving) keeps the step; so does coming back to it later
    const was = noteSteps && noteSteps.doc.id === doc.id ? noteSteps.list[noteSteps.at].id : (leftAt().find(([d]) => d === doc.id) || [])[1];
    noteSteps = { doc, page: view.querySelector(".doc-page"), list, at: Math.max(0, list.findIndex((s) => s.id === was)), movedAt: 0 };

    const on = (id, fn) => document.getElementById(id).addEventListener("click", fn);
    on("stepPrev", () => goToStep(noteSteps.at - 1));
    on("stepNow", openStepList);
    on("stepNext", () => {
      if (noteSteps.at < noteSteps.list.length - 1) return goToStep(noteSteps.at + 1);
      // Next turned into Sign under the thumb: a quick double tap isn't a decision to sign
      if (Date.now() - noteSteps.movedAt > 500) signBtn.click();
    });
    on("stepsOnBtn", () => setWholeNote(false));
    document.getElementById("stepsReview").addEventListener("click", (e) => {
      const b = e.target.closest("[data-gostep]");
      if (b) goToStep(Number(b.dataset.gostep));
    });
    applySteps();
  }

  // draw the note the way this width and this device's preference ask for
  function applySteps() {
    if (!noteSteps || !noteSteps.page.isConnected) return;
    const on = stepsOn();
    noteSteps.page.classList.toggle("stepped", on);
    noteSteps.page.querySelectorAll("details.doc-group").forEach((g) => { g.open = on || !groupCollapsed(g.dataset.group); });
    showStep();
  }
  phoneWidth.addEventListener("change", () => { applySteps(); if (document.getElementById("workQueue")) render(); });
  function setWholeNote(on) {
    try { if (on) localStorage.setItem(LS_WHOLE_NOTE, "1"); else localStorage.removeItem(LS_WHOLE_NOTE); } catch { }
    applySteps();
    window.scrollTo(0, 0);
  }

  function showStep() {
    const { page, list, at } = noteSteps;
    page.querySelectorAll("[data-step]").forEach((el) => el.classList.toggle("on-step", el.dataset.step === list[at].id));
    // a box can't measure its text while it is hidden
    page.querySelectorAll("textarea[data-field]").forEach((t) => { if (t.offsetParent) autoSizeNoteTa(t); });
    drawStepMarks();
  }

  function goToStep(to) {
    const { page, list, at, doc } = noteSteps;
    const next = Math.max(0, Math.min(list.length - 1, to));
    if (next === at) return;
    noteSteps.at = next;
    noteSteps.movedAt = Date.now();
    rememberStep(doc.id, list[next].id);
    showStep();
    page.classList.remove("step-fwd", "step-back");
    void page.offsetWidth; // restart the slide
    page.classList.add(next > at ? "step-fwd" : "step-back");
    window.scrollTo(0, 0);
    // announced, and Tab starts from here
    const head = page.querySelector(".on-step h2, .on-step .doc-group-title");
    if (head) { head.tabIndex = -1; head.focus({ preventScroll: true }); }
  }

  /* What a step has in it: "" when there is nothing to say (the last one). */
  function stepState(s) {
    const doc = noteSteps.doc;
    if (s.id === "findings") {
      const n = (doc.data.transcript || []).length;
      return n ? { tone: "good", text: `${n} finding${n === 1 ? "" : "s"}` } : { tone: "muted", text: "None yet" };
    }
    if (!s.items) return { tone: "", text: "" };
    const done = s.items.filter((it) => docItemDone(doc, it)).length;
    return { tone: groupTone(done, s.items.length), text: !done ? "Empty" : done < s.items.length ? `${done} of ${s.items.length}` : "Done" };
  }
  const stepRows = (list) => list.map((s) => {
    const i = noteSteps.list.indexOf(s), st = stepState(s);
    return `<li><button class="step-row${i === noteSteps.at ? " here" : ""}" type="button" data-gostep="${i}"${i === noteSteps.at ? ` aria-current="step"` : ""}>
      <span class="step-num tone-${st.tone}">${st.tone === "good" ? "✓" : i + 1}</span><span class="step-name">${esc(s.label)}</span>
      ${st.text ? `<span class="chip ${st.tone}">${st.text}</span>` : ""}<span class="step-chev" aria-hidden="true">›</span></button></li>`;
  }).join("");

  // the bar and the finish list, kept true as the note is written
  function drawStepMarks() {
    if (!stepsOn()) return;
    const { list, at } = noteSteps, last = at === list.length - 1;
    document.getElementById("stepPrev").disabled = at === 0;
    const now = document.getElementById("stepNow");
    now.setAttribute("aria-label", `${list[at].label}, step ${at + 1} of ${list.length}. Show all steps`);
    now.innerHTML = `<span class="step-label">${esc(list[at].label)}</span>
      <span class="step-dots" aria-hidden="true">${list.map((s, i) => `<i class="tone-${stepState(s).tone}${i === at ? " here" : ""}"></i>`).join("")}</span>
      <span class="step-count">Step ${at + 1} of ${list.length}</span>`;
    const next = document.getElementById("stepNext");
    next.textContent = last ? "Sign" : "Next";
    next.classList.toggle("signing", last);
    next.setAttribute("aria-label", last ? "Sign and lock this note" : `Next: ${list[at + 1].label}`);

    const written = list.slice(0, -1);
    const empty = written.filter((s) => s.items && stepState(s).tone === "muted").length; // a note can stand without findings
    document.getElementById("stepsReview").innerHTML = `<h2>Before you sign</h2>
      <p class="steps-sum">${empty ? `${empty} ${empty === 1 ? "section is" : "sections are"} still empty. Tap one to go back to it.` : "Every section has something in it. Tap one to read it again."}</p>
      <ol class="step-rows">${stepRows(written)}</ol>`;
  }

  function openStepList() {
    const m = showModal(`<h2>Go to a section</h2>
      <ol class="step-rows">${stepRows(noteSteps.list)}</ol>
      <div class="modal-actions"><button class="btn" id="stepsOff" type="button">Show the whole note on one page</button></div>`);
    m.querySelectorAll("[data-gostep]").forEach((b) => b.addEventListener("click", () => { closeModal(); goToStep(Number(b.dataset.gostep)); }));
    m.querySelector("#stepsOff").addEventListener("click", () => { closeModal(); setWholeNote(true); });
    m.querySelector(".step-row.here").focus();
  }

  /** Every part of `doc`, in note order, with who fills it and whether it has
      anything in it yet. The progress bar counts these and the outstanding
      list filters them, so the two can never disagree about what a note is
      made of — which they could when each walked FIELD_SOURCES itself. */
  function noteParts(doc) {
    const parts = [];
    for (const [field, source] of Object.entries(FIELD_SOURCES[doc.type] || {})) {
      parts.push({
        field, source, label: fieldLabel(doc.type, field),
        done: !!String(doc.data[field] || "").trim(),
      });
    }
    for (const [key, def] of Object.entries(SECTION_SOURCES)) {
      if (!def.types.includes(doc.type)) continue;
      // goals belong to the episode of care, not to one note; measurements are
      // spread across four arrays — docPartCount knows both
      parts.push({ field: key, source: def.source, label: def.label, done: docPartCount(doc, key) > 0 });
    }
    return parts;
  }

  /** Sections of `doc` that nothing will fill on its own and that are empty. */
  function outstandingWork(doc) {
    return noteParts(doc).filter((p) => !p.done && p.source !== "filled");
  }

  /** The banner above the note's fields: how far the note has got, and which
      sections are still waiting on the clinician.

      The count was a sentence before — "Still waiting on you:" followed by a
      row of chips — which says what is left but never how much is done. A bar
      answers "am I nearly there" without reading anything, which is the
      question a therapist actually has between patients, and it moves while
      they dictate. The chips stay underneath: the bar gives the shape, the
      chips name the work. */
  /* The signature of what the guide DISPLAYS — which parts are done, in order.
     renderFieldGuide runs on every keystroke of a draft (see the autosave
     handler), and typing the second character of a section changes nothing it
     shows: the section was already counted as done by the first. Rebuilding
     the markup anyway threw away and recreated the bar on every letter, which
     also meant its width transition never had two frames to run between. */
  let fieldGuideSig = null;

  /* The same count, pinned where it's always in view: in the top bar on a
     phone, under the logo on the desktop rail. It belongs to whichever note is
     open, and tapping it scrolls back to the full guide. */
  function renderNotePin(doc, done, total, tone) {
    const pin = document.getElementById("notePin");
    if (!pin) return;
    const pct = total ? Math.round((done / total) * 100) : 0;
    const meta = docMeta(doc.type);
    pin.hidden = false;
    pin.title = `${doc.title}: ${done} of ${total} sections written — show what's left`;
    pin.setAttribute("aria-label", pin.title);
    pin.innerHTML = `<span class="np-head"><span class="doc-tag ${meta.cls}">${meta.short}</span><span class="np-name">Note completeness</span></span>
      <span class="np-row"><span class="np-track"><span class="np-fill tone-${tone}" style="width:${pct}%"></span></span><span class="np-count"><b>${done}</b>/${total}</span></span>`;
    if (!pin.dataset.bound) {
      pin.dataset.bound = "1";
      pin.addEventListener("click", () => {
        if (stepsOn()) return goToStep(noteSteps.list.length - 1); // where what's left is listed
        const g = document.getElementById("fieldGuide");
        if (g) g.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
  }

  function renderFieldGuide(doc) {
    const host = document.getElementById("fieldGuide");
    if (!host) return;
    const parts = noteParts(doc);
    {
      // the pin is redrawn with the shell, so it is refreshed even when the guide isn't
      const d = parts.filter((p) => p.done).length;
      renderNotePin(doc, d, parts.length, d >= parts.length ? "good" : d ? "warn" : "muted");
    }
    const sig = `${doc.id}|${parts.map((p) => (p.done ? "1" : "0")).join("")}`;
    drawStepMarks();
    if (sig === fieldGuideSig && host.firstElementChild) return;
    fieldGuideSig = sig;
    const total = parts.length;
    const done = parts.filter((p) => p.done).length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    const todo = parts.filter((p) => !p.done && p.source !== "filled");
    /* Tone tracks the bar, not the outstanding list: a note with every section
       written is complete even though signing has its own checks to run. */
    const tone = done >= total ? "good" : done ? "warn" : "muted";

    host.innerHTML = `
      <div class="field-guide">
        <div class="note-progress">
          <div class="note-progress-head">
            <b>Note completeness</b>
            <span class="note-progress-count"><b>${done}</b> of ${total} sections</span>
          </div>
          <div class="note-progress-track" role="progressbar"
               aria-valuenow="${done}" aria-valuemin="0" aria-valuemax="${total}"
               aria-label="Note completeness: ${done} of ${total} sections written">
            <span class="note-progress-fill tone-${tone}" style="width:${pct}%"></span>
          </div>
        </div>
        ${todo.length
          ? `<div class="field-guide-todo">
               <span class="field-guide-label">Waiting on the clinician:</span>
               ${todo.map((t) => `<span class="chip ${sourceMeta()[t.source].tone}" title="${esc(sourceMeta()[t.source].blurb)}">${esc(t.label)}</span>`).join("")}
             </div>`
          : `<div class="field-guide-todo"><span class="chip good">Nothing outstanding</span>
               <span class="field-guide-label">${dictationOn() ? "Every section either has content or fills itself from dictation." : "Every section has content or fills from your findings."}</span></div>`}
        <div class="field-guide-legend">
          ${["filled", "drafted", "yours"].map((src) => {
            const m = sourceMeta()[src];
            return `<span title="${esc(m.blurb)}"><i class="src-mark src-${src}">${m.mark}</i>${esc(m.label)}</span>`;
          }).join("")}
        </div>
      </div>`;
    refreshGroupCounts(doc);
  }

  /* ================= AI review & clean-up (second pass) ================= */

  function renderCleanupSummary(doc) {
    const box = document.getElementById("cleanupSummary");
    if (!box) return;
    const r = doc.data.refinement;
    if (!r || !r.applied) { box.innerHTML = ""; return; }
    box.innerHTML = `
      <div class="cleanup-card">
        <div class="cleanup-head">
          <b>✦ AI cleanup applied</b>
          <span class="chip ${r.engine === "gemini" ? "info" : "muted"}">${r.engine === "gemini" ? "AI" : "offline reviewer"}</span>
          <button class="btn small" id="viewChangesBtn">See what changed</button>
        </div>
        <div class="cleanup-line">${esc(r.headline || "")}</div>
      </div>`;
    const btn = document.getElementById("viewChangesBtn");
    if (btn) btn.addEventListener("click", () => showChangesModal(doc));
  }

  function showChangesModal(doc) {
    const r = doc.data.refinement;
    if (!r) return;
    const rows = (r.changes || []).map((c) => `
      <tr><td><span class="chip ${c.tag === "added" ? "good" : c.tag === "dropped" ? "bad" : c.tag === "reworded" || c.tag === "trimmed" ? "warn" : "muted"}">${esc(c.tag)}</span></td>
      <td>${esc(c.label)}</td><td>${esc(c.detail || "")}</td></tr>`).join("");
    const m = showModal(`
<h2>Live transcript vs AI cleanup</h2>
<p style="font-size:12.5px; color:var(--muted)">What the live pass captured while you spoke, and what the ${r.engine === "gemini" ? "AI" : "offline"} review changed on ${fmtDT(r.ranAt)}.</p>
<div class="table-scroll"><table class="list"><thead><tr><th>Change</th><th>Finding</th><th>Detail</th></tr></thead>
<tbody>${rows || `<tr><td colspan="3"><div class="empty-state">No differences — the AI confirmed the live findings.</div></td></tr>`}</tbody></table></div>
<div style="font-size:12.5px; margin-top:10px"><b>${r.clinicianTurns || 0}</b> line${r.clinicianTurns === 1 ? "" : "s"} were identified as the clinician speaking and excluded from the patient findings.</div>
<div class="modal-actions"><button class="btn primary" id="chOk">Close</button></div>`);
    m.querySelector("#chOk").addEventListener("click", closeModal);
  }

  async function runRefine(doc, user, dstate) {
    const utterances = (doc.data.transcript || []).map((u) => u.text).filter(Boolean);
    if (!utterances.length) return alertBanner("There's no transcript to review yet — dictate or type something first.");
    const sync = window.TheraSync || {};

    /* The clinician is told what is reading their note, not who makes it. The
       model behind this has changed twice already and the name in front of a
       therapist mid-visit should not have to change with it. */
    /* Two ways in, one screen. Arriving from Process, the screen is already up
       with transcription ticked off and this is its third step. Arriving from
       the Review button on a typed or previously-transcribed note, there is no
       screen yet — so it is raised here with the two earlier steps marked done,
       because they genuinely are: the transcript being read already exists. */
    const fresh = (procStage.el() || {}).hidden !== false;
    if (fresh) {
      procStage.show();
      procStage.set("captured", "done", "Working from the transcript already on this note.");
      procStage.set("transcribe", "done", "Already transcribed.");
    }
    procStage.set("read", "active",
      "Splitting who spoke, correcting the body map, and drafting each section. A long visit can take a minute or two.");
    let result;
    try {
      /* No offline branch. A build with no sync layer has no AI either, and
         the parser's heuristic is not a smaller version of this feature — it
         is a different one, and not the one the button offers. */
      result = sync.refineTranscript
        ? await sync.refineTranscript(utterances)
        : { aiFailed: true, unavailable: true, error: "AI review is not configured on this server." };
    } catch (e) {
      procStage.hide();
      return refineFailed(doc, user, dstate, e.message, false);
    }
    /* The AI was asked and could not answer. Everything below this point
       presents a reviewed note; presenting the offline keyword pass there
       instead — which is what happened before, behind a muted chip — hands
       the therapist a quietly downgraded note that looks like a reviewed one.
       Refuse it, say so, and let them decide. */
    if (result.aiFailed) {
      procStage.hide();
      return refineFailed(doc, user, dstate, result.error, result.unavailable);
    }
    // counted the moment it runs, not when it is accepted: the call was made
    // and billed whether or not the therapist keeps the result. A failed call
    // is not counted — a throttled request is rejected before it costs
    // anything, and this meter is the clinician's own usage.
    S.recordDocAiCall(doc.id);
    procStage.set("read", "done", "Read. Nothing is on the chart yet — check it below.");
    procStage.hide();
    openReviewModal(doc, user, dstate, result);
  }

  /* What the therapist sees when the AI could not read the note.

     It has to do three things: say plainly that the note was NOT reviewed, so
     nobody signs something believing it was; leave the transcript and the
     note exactly as they were, and say so, because the first fear is that the
     work was lost; and offer the way forward rather than a dead end. Retry is
     first because the failures this recovers from are transient by nature —
     a busy shared model, a slow draw — and a second attempt usually lands. */
  function refineFailed(doc, user, dstate, detail, unavailable) {
    /* Two different sentences, because they are two different situations and
       the clinician's next move differs. A call that FAILED is worth trying
       again — these failures are transient by nature. A server with no AI
       configured will fail identically forever, and telling that clinician to
       "try again" wastes their time and their trust; what they need is to
       know it is not coming and who to ask.

       Neither offers a lesser review as a consolation. Reviewing a visit is
       the model's work — splitting who spoke, catching a correction three
       sentences later, telling a screening question from a symptom — and a
       keyword pass wearing the same name would be a worse artifact under a
       label the therapist has learned to trust. The note stays theirs to
       write, which they are qualified to do. */
    const m = showModal(unavailable
      ? `<h2>AI review isn't available</h2>
        <p style="font-size:14px">This server doesn't have the AI review configured, so the transcript can't be cleaned up automatically. <b>Nothing has changed</b> — your transcript and everything you've written are exactly as you left them.</p>
        <p style="font-size:13px; color:var(--muted)">Dictation, the body map and the measurement table all work as normal. You can write the note yourself and sign it in the usual way. If you expected this to be switched on, your clinic administrator can enable it.</p>
        <div class="modal-actions"><button class="btn primary" id="refineCancel">Close</button></div>`
      : `<h2>AI review didn't complete</h2>
        <p style="font-size:14px">The AI wasn't able to process this note. <b>Nothing has changed</b> — your transcript and everything you've written are exactly as you left them.</p>
        <p style="font-size:13px; color:var(--muted)">This is usually temporary. Trying again in a moment normally works. If it keeps failing, you can carry on writing the note yourself — dictation and the body map are unaffected.</p>
        ${detail ? `<details style="margin-top:8px"><summary style="font-size:12px; color:var(--muted); cursor:pointer">Technical detail</summary>
          <div style="font-size:12px; color:var(--muted); margin-top:6px; word-break:break-word">${esc(String(detail).slice(0, 300))}</div></details>` : ""}
        <div class="modal-actions">
          <button class="btn" id="refineCancel">Cancel</button>
          <button class="btn primary" id="refineRetry">Try again</button>
        </div>`);
    m.querySelector("#refineCancel").addEventListener("click", closeModal);
    const retry = m.querySelector("#refineRetry");
    if (retry) retry.addEventListener("click", () => { closeModal(); runRefine(doc, user, dstate); });
  }

  function openReviewModal(doc, user, dstate, result) {
    // Build the merged, editable finding list: live points vs AI findings.
    const livePts = doc.data.mapPoints || [];
    const liveKeys = new Set(livePts.map((p) => p.key));
    const aiByKey = new Map(result.findings.map((f) => [f.key, f]));
    /* Regions the clean-up pass wants off the chart — corrected, hypothetical,
       somebody else's, or misheard. The live pass pinned them the moment the
       words were said; it cannot hear the end of the sentence, let alone the
       rest of the visit. They are shown unticked WITH the reason rather than
       vanishing: the therapist was in the room and gets the last word. */
    const correctedBy = new Map((result.corrections || []).map((t) => [t.key, t]));
    const rows = [];
    /* A finding whose whole summary is "Mentioned this area" is a region that
       was named and never described. It reads like a finding on the map and
       carries nothing, so it starts unticked wherever it came from. */
    const isEmpty = (summary) => PR.isBareMention(summary);
    for (const f of result.findings) {
      const t = correctedBy.get(f.key);
      const bare = !t && isEmpty(f.summary);
      /* A pertinent negative. The model is asked for these deliberately and
         they belong in the write-up, but a symptom the patient said they do
         NOT have must not pin itself on the body map — unticked with the
         reason, and the Subjective still carries the denial. */
      const denied = !t && !bare && PR.isDenial(f.summary);
      /* A knee, but which knee?

         A finding on a region that HAS a left and a right, arriving with no
         side, is not wrong — it is incomplete, and it pins the figure's centre
         as though that were an answer. It stays ticked, because the complaint
         is real and dropping it would lose more than it saves; it is labelled
         instead, so the one person who was in the room can say which.

         Dictation is where this comes from, in any language: a side that was
         said out loud but did not survive transcription cannot be recovered
         downstream, and no amount of clean-up can put it back. Asking is the
         only honest move left. */
      const noSide = !t && !bare && !denied && !f.side && PR.isPaired(f.part);
      const inLive = liveKeys.has(f.key);
      rows.push({ key: f.key, part: f.part, side: f.side, view: f.view, x: f.x, y: f.y,
        summary: f.summary, quote: f.quote, include: !t && !bare && !denied, section: "",
        note: t ? t.reason : bare ? "Named, but nothing was reported about it"
          : denied ? "Reported as ABSENT — kept in the write-up, not pinned on the body map"
            : noSide ? `Which ${String(f.part).toLowerCase()} — left or right? Nobody said, so it is pinned without a side.` : "",
        origin: t ? t.kind || "corrected" : bare ? "empty" : denied ? "denied"
          : noSide ? "no-side" : inLive ? "confirmed" : "added" });
    }
    for (const p of livePts) {
      if (aiByKey.has(p.key)) continue;
      const sum = p.notes.map((n) => n.summary).join(" · ");
      const t = correctedBy.get(p.key);
      /* A point the live pass made out of a bare mention — the region was
         named and nothing was said about it. It looks like a finding on the
         map and is not one. */
      const bare = !t && (p.notes || []).every((n) => isEmpty(n.summary));
      rows.push({ key: p.key, part: p.part, side: p.side, view: p.view, x: p.x, y: p.y,
        summary: sum, quote: (p.notes[0] || {}).quote || "",
        include: !t && !bare, section: "",
        note: t ? t.reason : bare ? "Named, but nothing was reported about it" : "",
        origin: t ? t.kind || "corrected" : bare ? "empty" : "live-only" });
    }

    /* What the deterministic pass makes of what the model wrote.

       It has no understanding and is not a second opinion on the model's
       clinical judgement — it checks literal fact: were these words, this
       region and this number actually said? That is exactly where a language
       model is weakest and a regex is strongest, and it is the only automatic
       defence the note has against a fluent sentence nobody spoke.

       It decides nothing. An untraceable finding is unticked and labelled,
       and the therapist — who was in the room — has the last word. */
    const grounding = result.grounding || {};
    const ungrounded = new Map((grounding.findings || []).map((g) => [g.key, g.reason]));
    for (const r of rows) {
      const why = ungrounded.get(r.key);
      /* A row that already carries a reason keeps it. "The patient corrected
         this" tells the therapist something specific; replacing it with the
         generic grounding note would be a downgrade. */
      if (!why || r.note) continue;
      r.include = false;
      r.origin = "ungrounded";
      r.note = why;
    }

    /* The two eval failures that survived every model bump were both here,
       in the PROSE rather than the findings: a body region named that nobody
       mentioned, and a treatment written for a visit that describes none. The
       drafted paragraphs have no sourceQuote to check, so they are flagged as
       a whole and left for the therapist to re-read. */
    const proseWarnings = [];
    const commas = (xs) => xs.join(", ");
    if ((grounding.regions || []).length)
      proseWarnings.push(`names a body region nobody mentioned (${commas(grounding.regions)})`);
    if ((grounding.numbers || []).length)
      proseWarnings.push(`states a number nobody said (${commas(grounding.numbers)})`);
    if ((grounding.laterality || []).length)
      proseWarnings.push(`asserts a side that was never spoken (${commas(grounding.laterality)})`);
    if (grounding.treatmentWithoutOne)
      proseWarnings.push("records a treatment for a visit that describes none");
    if (grounding.treatmentIsAPlan)
      proseWarnings.push("writes a plan for next time into the record of what was done");

    /* Only ONE thing can reach this modal now. A failed call and an
       unconfigured server are both turned away in runRefine, and there is no
       longer a second engine that could have produced this, so the chip has
       nothing left to disambiguate. */
    const engineChip = `<span class="chip info">AI</span>`;

    // which note field the cleaned subjective / treatment text writes into

    /* Every section the review can write, paired with the note field it goes
       to. Applying used to replace the Subjective and nothing else, so the
       five other sections dictation fills kept whatever the raw live pass had
       guessed — including lines this very review had just called small talk. */
    const REVIEW_SECTIONS = ({
      eval: [
        ["reason", "reason", "why the patient was referred"],
        ["precautions", "precautions", "restrictions stated in the visit"],
        ["pmh", "pmh", "history the patient reported"],
        ["subjective", "subjective", "from the patient's statements"],
        ["objective", "objectiveText", "what the clinician observed out loud"],
        ["assessment", "assessment", "only if an impression was stated"],
      ],
      daily: [
        ["subjective", "subjective", "from the patient's statements"],
        ["treatment", "summary", "interventions performed"],
        ["assessment", "assessment", "only if an impression was stated"],
      ],
      progress: [
        ["subjective", "currentStatus", "from the patient's statements"],
        ["objective", "updatedFindings", "what the clinician observed out loud"],
        ["assessment", "assessment", "only if an impression was stated"],
      ],
      discharge: [["subjective", "summary", "from the patient's statements"]],
    })[doc.type] || [];

    /* One row per section, each with its own tick. The default answers the
       only question that matters: is there something here a person wrote?

         empty field           → ticked. Nothing to lose.
         written by dictation  → ticked. Replacing a machine's earlier guess
                                 with its reviewed one is the whole point.
         typed by the therapist → NOT ticked, and says so. A cleanup that
                                 silently overwrote a paragraph somebody sat
                                 down and wrote would be worse than no
                                 cleanup at all.  */
    const sectionRows = REVIEW_SECTIONS.map(([key, field, hint]) => {
      const proposed = String(result[key] || "").trim();
      const current = String(doc.data[field] || "").trim();
      const byHand = !!current && !isAiFilled(doc, field);
      return {
        key, field, hint, proposed, current, byHand,
        /* `proposed` is the working copy and every edit moves it, so the AI's
           own words have to be kept separately or "Use the AI's" would only
           ever restore whatever was last typed over them. */
        aiOriginal: proposed,
        apply: !!proposed && !byHand && proposed !== current,
        unchanged: !!proposed && proposed === current,
      };
    }).filter((r) => r.proposed || r.current);

    /* The AI's draft, sentence by sentence, marked against what the therapist
       already wrote. Only drawn when there is something on BOTH sides — with
       an empty section there is nothing to compare and every sentence would
       be "new", which is a paragraph of green saying nothing. */
    const compareStripHtml = (r) => {
      if (!r.proposed || !r.current) return "";
      const parts = overlapSentences(r.current, r.proposed);
      const fresh = parts.filter((s) => !s.seen).length;
      return `
        <div class="rev-cmp">
          <div class="rev-cmp-head">
            <b>${fresh ? `${fresh} of ${parts.length} sentence${parts.length > 1 ? "s" : ""} say something you didn't write` : "Everything here is already in your own words"}</b>
            <span class="rev-cmp-key"><i class="cmp-new"></i>new <i class="cmp-seen"></i>you already wrote this</span>
          </div>
          <p class="rev-cmp-body">${parts.map((s) =>
            `<span class="${s.seen ? "cmp-seen" : "cmp-new"}">${esc(s.text)}</span>`).join(" ")}</p>
          <div class="rev-cmp-hint">Matched on wording, not on meaning — a sentence that says the same thing in different words will read as new. It changes nothing on its own; your tick decides what lands.</div>
        </div>`;
    };

    /* Three ways to resolve one section, and none of them writes to the note.
       Every button here edits the textarea below it, which is the single thing
       that lands if the row is ticked — the same "no hidden third version"
       rule openCompare() is built on. Blend is the only one that costs a call,
       so it is the only one that can fail, and it says so in place. */
    const sectionActionsHtml = (r, i) => {
      if (!r.proposed || !r.current) return "";
      return `
        <div class="rev-sec-actions">
          <button class="btn small" data-sec-mine="${i}" type="button">Keep mine</button>
          <button class="btn small" data-sec-ai="${i}" type="button">Use the AI's</button>
          <button class="btn small ai" data-sec-blend="${i}" type="button">✦ Blend both</button>
          <span class="rev-sec-state" data-sec-state="${i}"></span>
        </div>`;
    };

    const sectionRowHtml = (r, i) => {
      const state = r.unchanged ? ["muted", "unchanged"]
        : !r.proposed ? ["muted", "the visit said nothing for this section"]
          : r.byHand ? ["warn", "you typed this — ticking replaces it"]
            : r.current ? ["info", "replaces what dictation filed"]
              : ["good", "fills an empty section"];
      return `
      <div class="rev-section${r.apply ? "" : " dropping"}">
        <label class="rev-inc"><input type="checkbox" data-sec-apply="${i}" ${r.apply ? "checked" : ""} ${r.proposed ? "" : "disabled"}/></label>
        <div class="rev-fbody">
          <div class="rev-fhead"><b>${esc(fieldLabel(doc.type, r.field))}</b>
            <span class="chip ${state[0]}">${esc(state[1])}</span>
            <span class="rev-hint">${esc(r.hint)}</span></div>
          ${r.byHand && r.proposed ? `<div class="rev-why">Currently in the note: “${esc(r.current.slice(0, 180))}${r.current.length > 180 ? "…" : ""}”</div>` : ""}
          ${compareStripHtml(r)}
          <textarea data-sec-text="${i}" rows="2" class="rev-text" ${r.proposed ? "" : "disabled"}>${esc(r.proposed)}</textarea>
          ${sectionActionsHtml(r, i)}
        </div>
      </div>`;
    };

    /* Built from the CURRENT ticks, not from the raw result: a reading whose
       region is being taken off the chart must not be promised here and then
       quietly withheld on apply. Re-rendered whenever a finding is ticked, so
       putting a corrected region back brings its readings back with it. */
    /* A number the therapist SAID that reached no row at all.

       Everything else on this screen explains itself: a finding carries a chip
       saying where it came from, and a measurement the review declines to file
       says why. A reading the parser never extracted is in neither list — the
       screen simply shows a shorter list, and a note that looks complete. That
       is the one loss with no signal, and it is silent in whichever language
       the visit was dictated in.

       Computed once from the transcript rather than per render: it does not
       depend on which findings are ticked, only on what was spoken. */
    const unfiled = (() => {
      const said = (result.dialogue || []).map((d) => d.text).join(" ");
      return PR.unfiledMeasurements(said, result.measurements) || [];
    })();

    const measBlockHtml = () => {
      const keptNow = new Set(rows.filter((r) => r.include && r.summary.trim()).map((r) => r.key));
      const { keep, dropped } = splitMeasurements(result.measurements, correctedBy, keptNow);
      const list = [];
      for (const kind of ["rom", "mmt", "special", "pain"]) for (const item of keep[kind]) list.push(measLabel(kind, item));
      return `<label>Objective measurements to file (${list.length})</label>
        ${list.length ? `<ul class="rev-meas">${list.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`
          : `<div class="empty-state" style="padding:8px">No measurements detected in the transcript.</div>`}
        ${dropped.length ? `<div class="rev-why">${dropped.map((d) =>
            `<div><b>Not filed — ${esc(measLabel(d.kind, d.item))}</b>: ${esc(d.reason)}</div>`).join("")
          }<div>Tick that region back on under Findings and its readings come with it.</div></div>` : ""}
        ${unfiled.length ? `<div class="banner warn" style="margin-top:6px">
            <b>${unfiled.length === 1 ? "A number was spoken that isn't in the list above"
              : `${unfiled.length} numbers were spoken that aren't in the list above`}.</b>
            Check the transcript and add ${unfiled.length === 1 ? "it" : "them"} by hand if ${unfiled.length === 1 ? "it belongs" : "they belong"} in the chart.
            ${unfiled.map((u) => `<div class="rev-why" style="margin-top:4px">“${esc(u.quote)}”</div>`).join("")}
          </div>` : ""}`;
    };
    /* What this review cannot write, said plainly on the same screen. A
       therapist who has just watched the AI fill six sections will assume it
       filled the rest too, and the Plan and the charge sheet are exactly the
       two that decide whether the visit is defensible and billable. */
    const yoursNow = outstandingWork(doc);

    const sectionsHtml = `
      ${proseWarnings.length ? `<div class="banner warn rev-grounding">
        <b>Read these lines before you approve.</b> Checked word for word against the transcript, the drafted text below ${esc(proseWarnings.join("; "))}.
        <span class="hint">This is a literal check, not a clinical one — an inherited side or a number you worked out yourself will show up here too. It flags what to re-read, not what is wrong.</span>
      </div>` : ""}
      <div class="rev-legend">Every section the review can write, each with its own tick. Ticked sections <b>replace</b> what is in the note — all still editable afterwards. Anything you typed by hand starts unticked.</div>
      ${sectionRows.length ? sectionRows.map(sectionRowHtml).join("") : `<div class="empty-state">The visit said nothing that belongs in a note section.</div>`}
      <div class="field" id="revMeas">${measBlockHtml()}</div>
      ${yoursNow.length ? `<div class="rev-yours">
        <b>The review does not write these — the clinician does:</b>
        ${yoursNow.map((t) => `<span class="chip ${sourceMeta()[t.source].tone}">${esc(t.label)}</span>`).join("")}
      </div>` : ""}`;

    const dialogueHtml = result.dialogue.map((d, i) => `
      <div class="rev-turn${d.keep === false ? " dropping" : ""}" data-turnrow="${i}">
        <label class="rev-inc" title="Keep this line in the transcript"><input type="checkbox" data-keep="${i}" ${d.keep === false ? "" : "checked"}/></label>
        <select data-spk="${i}" class="rev-spk">
          <option value="patient" ${d.speaker === "patient" ? "selected" : ""}>Patient</option>
          <option value="clinician" ${d.speaker === "clinician" ? "selected" : ""}>Clinician</option>
        </select>
        <textarea data-turn="${i}" rows="1" class="rev-text">${esc(d.text)}</textarea>
        <div class="rev-drop-why">Will be removed — ${esc(d.dropReason || "nothing clinical in this line")}</div>
      </div>`).join("");

    const ORIGIN = {
      added: ["good", "AI added"],
      confirmed: ["muted", "confirmed"],
      "live-only": ["warn", "live only — AI didn't confirm"],
      corrected: ["bad", "the patient corrected this"],
      hypothetical: ["bad", "an example, not a complaint"],
      "not-the-patient": ["bad", "not the patient speaking"],
      misheard: ["bad", "misheard by dictation"],
      empty: ["warn", "nothing was reported"],
      denied: ["warn", "reported as absent"],
      "no-side": ["warn", "which side?"],
      manual: ["good", "you added this"],
      ungrounded: ["bad", "not traceable to the transcript"],
    };
    /* Where a finding's own words are written, on top of pinning it.

       "Body map only" is the default for anything the AI found, and it is not
       a cop-out: the drafted Subjective above was written from the very same
       sentences, so filing the finding's summary as well would say the same
       thing twice in one note. A finding the therapist ADDS has no drafted
       prose behind it — nothing else in the review knows it exists — so it
       needs a real section or its text never reaches the note at all. */
    const SECTION_CHOICES = [["", "Body map only"]]
      .concat(REVIEW_SECTIONS.map(([key, field]) => [key, fieldLabel(doc.type, field)]));
    // what a newly added finding starts on: Subjective where the note has one
    const ADD_DEFAULT = (SECTION_CHOICES.find(([v]) => v === "subjective")
      || SECTION_CHOICES[1] || SECTION_CHOICES[0])[0];

    const sectionSelect = (i, value) => `<select class="rev-sec" data-sec-of="${i}"
      title="Where this finding's words are written. Body map only pins the region without adding a line to the note.">
      ${SECTION_CHOICES.map(([v, lbl]) =>
        `<option value="${esc(v)}"${(value || "") === v ? " selected" : ""}>${esc(lbl)}</option>`).join("")}
    </select>`;

    const findingRow = (r, i) => {
      const [cls, label] = ORIGIN[r.origin] || ORIGIN.confirmed;
      return `
      <div class="rev-finding${r.include ? "" : " dropping"}" data-sec="${esc(r.section || "map")}">
        <label class="rev-inc"><input type="checkbox" data-inc="${i}" ${r.include ? "checked" : ""}/></label>
        <div class="rev-fbody">
          <div class="rev-fhead"><b>${esc(r.side ? cap(r.side) + " " : "")}${esc(r.part)}</b>
            <span class="chip ${cls}">${label}</span>
            ${sectionSelect(i, r.section)}</div>
          ${r.note ? `<div class="rev-why">${esc(r.note)} — leave it unticked and it comes off the note and the body map. Tick it to keep it.</div>` : ""}
          <textarea data-fsum="${i}" rows="1" class="rev-text">${esc(r.summary)}</textarea>
        </div>
      </div>`;
    };

    /* A side was spoken and nothing on the body map carries one.

       The companion to the unfiled-measurement warning below, for the loss that
       cannot be chipped: a region word lost in transcription creates no
       finding, and a finding that was never created has no row to mark. The
       side word is the tell, because it is only ever said about a body part.

       Recomputed on each render rather than once, because unticking the last
       sided finding recreates exactly the situation this warns about. */
    const unpinnedSideNow = () => {
      const said = (result.dialogue || []).map((d) => d.text).join(" ");
      return PR.unpinnedSide(said, rows.filter((r) => r.include && r.summary.trim()));
    };

    const findingListHtml = () => {
      const gap = unpinnedSideNow();
      return (rows.map(findingRow).join("")
        || `<div class="empty-state">No patient findings detected.</div>`)
        + (gap ? `<div class="banner warn" style="margin-top:6px">
            <b>A side was mentioned, but nothing on the body map has one.</b>
            Dictation may have missed the body part. Check the transcript and add
            the region by hand if it belongs in the chart.
            <div class="rev-why" style="margin-top:4px">“${esc(gap.quote)}”</div>
          </div>` : "");
    };

    /* The therapist was in the room and the microphone was not. Until now the
       review could only subtract — untick what the AI got wrong — with no way
       to record a region it missed entirely, which is the one correction a
       clinician is best placed to make. */
    const addFormHtml = `
      <div class="rev-add">
        <div class="rev-add-head">＋ Add something the visit missed</div>
        <div class="rev-add-fields">
          <input type="text" id="revAddPart" autocomplete="off"
            placeholder="Body area — “left shoulder”, “lower back”, “kaliwang tuhod”" />
          ${sectionSelect("new", ADD_DEFAULT)}
        </div>
        <textarea id="revAddSummary" rows="2" class="rev-text"
          placeholder="What was found or reported — e.g. “Tenderness on palpation, 4/10”"></textarea>
        <div class="rev-add-actions">
          <span class="rev-add-err" id="revAddErr"></span>
          <button class="btn small" id="revAddBtn" type="button">Add finding</button>
        </div>
      </div>`;

    const m = showModal(`
<h2>What the visit said ${engineChip}</h2>
<p style="font-size:12.5px; color:var(--muted); margin-top:-4px">Nothing here is on the chart yet. Tick what belongs, edit any wording, and only then does it reach the note and the body map.</p>
<div class="rev-tabs">
  <button class="rev-tab active" data-tab="findings">Findings (<span id="revFindCount">${rows.length}</span>)</button>
  <button class="rev-tab" data-tab="sections">Note sections</button>
  <button class="rev-tab" data-tab="dialogue">Conversation</button>
</div>
<div class="rev-pane" data-pane="dialogue" style="display:none">
  <div class="rev-legend">Who said what — click a speaker to change it, edit text inline. Unticked lines carry nothing clinical and will be dropped from the transcript; what goes is listed afterwards under “See what changed”.</div>
  ${dialogueHtml || `<div class="empty-state">No dialogue.</div>`}
</div>
<div class="rev-pane" data-pane="findings">
  <div class="rev-legend">Findings drawn from the <b>patient's</b> statements, read across the whole visit — so a region they corrected later never reaches the map at all. Uncheck any you don't want; edit the wording freely. Anything the patient corrected, said only as an example, or named without reporting anything starts unticked. The dropdown on each row says where its words are written — <b>Body map only</b> pins the region without repeating it in a section the drafted text already covers.</div>
  <div id="revFindingList">${findingListHtml()}</div>
  ${addFormHtml}
</div>
<div class="rev-pane" data-pane="sections" style="display:none">${sectionsHtml}</div>
<div class="modal-actions">
  <button class="btn" id="revCancel">Cancel</button>
  <button class="btn primary" id="revApply">Approve &amp; fill the note</button>
</div>`);
    m.classList.add("wide");

    const fit = (ta) => { ta.style.height = "auto"; ta.style.height = Math.max(32, ta.scrollHeight) + "px"; };
    m.querySelectorAll(".rev-tab").forEach((t) => t.addEventListener("click", () => {
      m.querySelectorAll(".rev-tab").forEach((x) => x.classList.toggle("active", x === t));
      m.querySelectorAll(".rev-pane").forEach((p) => { p.style.display = p.dataset.pane === t.dataset.tab ? "" : "none"; });
      // re-fit textareas now that their pane is visible (scrollHeight was 0 while hidden)
      m.querySelectorAll(`.rev-pane[data-pane="${t.dataset.tab}"] textarea.rev-text`).forEach(fit);
    }));
    m.querySelectorAll("textarea.rev-text").forEach((ta) => {
      ta.addEventListener("input", () => fit(ta));
      setTimeout(() => fit(ta), 0);
    });

    // live edits back into the working copies
    m.querySelectorAll("[data-spk]").forEach((s) => s.addEventListener("change", () => { result.dialogue[Number(s.dataset.spk)].speaker = s.value; }));
    m.querySelectorAll("[data-turn]").forEach((t) => t.addEventListener("input", () => { result.dialogue[Number(t.dataset.turn)].text = t.value; }));
    const repaintMeas = () => { const el = m.querySelector("#revMeas"); if (el) el.innerHTML = measBlockHtml(); };

    /* Re-bound rather than bound once: adding a finding re-renders the list,
       and listeners attached to the elements it replaced would go with them.
       Scoped to #revFindingList so the add form's own controls — which share
       the data-sec-of attribute — are never caught by it. */
    const list = () => m.querySelector("#revFindingList");
    const bindFindingRows = () => {
      const root = list();
      if (!root) return;
      root.querySelectorAll("[data-fsum]").forEach((t) => {
        t.addEventListener("input", () => { rows[Number(t.dataset.fsum)].summary = t.value; fit(t); });
        fit(t);
      });
      root.querySelectorAll("[data-inc]").forEach((c) => c.addEventListener("change", () => {
        rows[Number(c.dataset.inc)].include = c.checked;
        c.closest(".rev-finding").classList.toggle("dropping", !c.checked);
        repaintMeas();   // a retracted region takes its readings with it
      }));
      root.querySelectorAll("[data-sec-of]").forEach((sel) => sel.addEventListener("change", () => {
        const row = rows[Number(sel.dataset.secOf)];
        row.section = sel.value;
        // the colour follows the choice without a re-render
        sel.closest(".rev-finding").dataset.sec = sel.value || "map";
      }));
    };
    const renderFindings = () => {
      const root = list();
      if (!root) return;
      root.innerHTML = findingListHtml();
      bindFindingRows();
      const count = m.querySelector("#revFindCount");
      if (count) count.textContent = String(rows.length);
      repaintMeas();
    };
    m.querySelectorAll("[data-keep]").forEach((c) => c.addEventListener("change", () => {
      result.dialogue[Number(c.dataset.keep)].keep = c.checked;
      c.closest(".rev-turn").classList.toggle("dropping", !c.checked);
    }));
    m.querySelectorAll("[data-sec-text]").forEach((t) => t.addEventListener("input", () => {
      sectionRows[Number(t.dataset.secText)].proposed = t.value;
    }));
    /* The strip describes the text in the box, so it has to follow it — but on
       `change` rather than `input`. Recomputing per keystroke re-colours a
       paragraph under the caret while somebody is mid-word in it, which reads
       as the screen fighting them. Settling on blur says the same thing and
       stays still while they type. */
    m.querySelectorAll("[data-sec-text]").forEach((t) => t.addEventListener("change", () => {
      repaintCompare(Number(t.dataset.secText));
    }));
    m.querySelectorAll("[data-sec-apply]").forEach((c) => c.addEventListener("change", () => {
      sectionRows[Number(c.dataset.secApply)].apply = c.checked;
      c.closest(".rev-section").classList.toggle("dropping", !c.checked);
    }));

    /* ---- resolving one section against what the therapist typed ----

       All three buttons write into the textarea and stop there. Nothing here
       reaches the note: the row's tick still decides that, and it is left
       exactly as the therapist set it. Pressing "Keep mine" on an unticked
       row does NOT tick it — the note already holds that text, so applying it
       would be a write with no effect, and ticking on their behalf is how a
       screen starts making decisions it was built to hand over. */
    const secState = (i, txt) => {
      const el = m.querySelector(`[data-sec-state="${i}"]`);
      if (el) el.textContent = txt;
    };
    const repaintCompare = (i) => {
      const row = m.querySelector(`[data-sec-text="${i}"]`);
      if (!row) return;
      const holder = row.closest(".rev-fbody");
      const strip = holder && holder.querySelector(".rev-cmp");
      if (!strip) return;
      const temp = document.createElement("div");
      temp.innerHTML = compareStripHtml(sectionRows[i]);
      if (temp.firstElementChild) strip.replaceWith(temp.firstElementChild);
    };
    const setSectionText = (i, text, note) => {
      const ta = m.querySelector(`[data-sec-text="${i}"]`);
      if (!ta) return;
      sectionRows[i].proposed = text;
      ta.value = text;
      fit(ta);
      repaintCompare(i);
      secState(i, note);
    };
    m.querySelectorAll("[data-sec-mine]").forEach((b) => b.addEventListener("click", () => {
      const i = Number(b.dataset.secMine);
      setSectionText(i, sectionRows[i].current, "using your wording");
    }));
    m.querySelectorAll("[data-sec-ai]").forEach((b) => b.addEventListener("click", () => {
      const i = Number(b.dataset.secAi);
      setSectionText(i, sectionRows[i].aiOriginal, "using the AI's wording");
    }));
    /* The one action here that costs a call, and the only one that can fail.
       It is deliberately not offered as "merge and apply": the merged text
       lands in the box for reading, and a therapist who does not like it still
       has both originals one button away. */
    m.querySelectorAll("[data-sec-blend]").forEach((b) => b.addEventListener("click", async () => {
      const i = Number(b.dataset.secBlend);
      const r = sectionRows[i];
      const mine = String(r.current || "").trim();
      const theirs = String(m.querySelector(`[data-sec-text="${i}"]`).value || "").trim();
      if (!mine || !theirs) return secState(i, "nothing to blend");
      b.disabled = true;
      secState(i, "blending…");
      try {
        const sync = window.TheraSync || {};
        const out = sync.blendNote
          ? await sync.blendNote({ mine, ai: theirs, field: r.field, type: doc.type })
          : null;
        if (out && out.text) setSectionText(i, out.text, "blended — read it before you tick it");
        else secState(i, "couldn't blend — edit by hand");
      } catch (e) { secState(i, "couldn't blend — edit by hand"); }
      finally { b.disabled = false; }
    }));

    bindFindingRows();

    /* Adding a finding the microphone never got. The therapist was in the
       room and it was not, and until now the review could only SUBTRACT —
       untick what the AI got wrong — with no way to record a region it missed
       entirely, which is the one correction a clinician is best placed to
       make.

       The typed area is resolved through the same lexicon that reads
       dictation, so "kaliwang tuhod" and "left knee" reach the same pin. An
       area it cannot place is refused out loud rather than dropped onto
       coordForName's "Back" fallback, which would put a finding on the lumbar
       spine because of a typo. */
    const addBtn = m.querySelector("#revAddBtn");
    if (addBtn) addBtn.addEventListener("click", () => {
      const partEl = m.querySelector("#revAddPart");
      const sumEl = m.querySelector("#revAddSummary");
      const secEl = m.querySelector('[data-sec-of="new"]');
      const errEl = m.querySelector("#revAddErr");
      const fail = (msg) => { errEl.textContent = msg; };
      errEl.textContent = "";
      const said = String(partEl.value || "").trim();
      const summary = String(sumEl.value || "").trim();
      if (!said) return fail("Name the body area first.");
      if (!summary) return fail("Say what was found there.");
      const mention = PR.parseUtterance(said).mentions[0];
      if (!mention) return fail(`“${said}” isn't a body area the map recognises — try the region on its own, like “left shoulder” or “lower back”.`);
      const c = PR.coordForName(mention.partName, mention.side);
      const key = `${c.part}|${c.side || ""}`;
      const existing = rows.find((r) => r.key === key);
      if (existing) {
        /* One region is one pin. addDocMapPoint merges a repeat into the same
           point anyway, so showing that now beats letting the therapist
           approve two rows and find one pin afterwards. */
        existing.summary = existing.summary.trim() ? `${existing.summary.trim()} · ${summary}` : summary;
        existing.include = true;
        if (secEl) existing.section = secEl.value;
      } else {
        rows.push({
          key, part: c.part, side: c.side, view: c.view, x: c.x, y: c.y,
          summary, quote: "", include: true, note: "", origin: "manual",
          section: secEl ? secEl.value : "",
        });
      }
      partEl.value = ""; sumEl.value = "";
      renderFindings();
      partEl.focus();
    });

    m.querySelector("#revCancel").addEventListener("click", closeModal);
    m.querySelector("#revApply").addEventListener("click", () => {
      applyRefinement(doc, user, dstate, result, rows, { sectionRows, sections: REVIEW_SECTIONS });
      closeModal();
    });
  }

  /* ---- measurements vs. what the patient took back ----

     The refine pass corrects FINDINGS but not MEASUREMENTS, and they come
     from different places: findings are the model's reading of the visit,
     while measurements are still the parser's regexes run over the dialogue
     (see normalizeRefinement in ai.js). The regex has no idea a region was
     retracted three lines later, so "my RIGHT shoulder is about a seven out
     of ten" — corrected to the left in the very next breath — filed a pain
     score against the right shoulder while the body map and the Subjective
     both said left.

     A note that contradicts itself across two sections is worse than one
     that is merely incomplete: the map says left, the objective table says
     right, and nothing on screen admits the disagreement. So a reading whose
     region the therapist has just taken off the chart is not filed.

     It is deliberately DROPPED rather than moved to the corrected side. The
     patient corrected where their symptom is; that is not the same statement
     as a reading having been taken on the other side, and re-siding a number
     onto a limb nobody measured would be inventing clinical data to protect
     a tidy-looking table. The sentence stays in the transcript and the drop
     is named in "See what changed", so the therapist can file it by hand. */
  /* One spelling for a reading, so the review screen and the "See what
     changed" list cannot describe the same measurement two different ways. */
  function measLabel(kind, r) {
    if (kind === "rom") return `${romLabel(r)} · ${r.side ? r.side + " " : ""}${r.joint} ${r.motion} ${r.degrees}°`;
    if (kind === "mmt") return `MMT · ${r.side ? r.side + " " : ""}${r.context || ""} ${r.grade}`;
    if (kind === "special") return `${r.name} — ${r.result}`;
    return `Pain · ${r.location || "—"} ${r.score}/10`;
  }

  function measurementRegionKey(kind, m) {
    if (kind === "special") return null;              // no region to contradict
    const text = kind === "pain" ? String(m.location || "")
      : kind === "rom" ? `${m.side || ""} ${m.joint || ""}`
        : `${m.side || ""} ${m.context || ""}`;
    if (!text.trim()) return null;
    /* parseUtterance, NOT coordForName: coordForName falls back to "Back"
       when it recognises nothing, so a strength grade whose context names no
       region would be filed against the lumbar spine. */
    const mention = PR.parseUtterance(text).mentions[0];
    if (!mention) return null;
    return `${mention.partName}|${(kind === "pain" ? mention.side : m.side || mention.side) || ""}`;
  }

  /* Split the readings into the ones that may be filed and the ones a
     retraction has orphaned. keptKeys is what the therapist has ticked, so
     ticking a corrected region back on brings its measurements with it. */
  function splitMeasurements(meas, correctedBy, keptKeys) {
    const keep = { rom: [], mmt: [], special: [], pain: [] };
    const dropped = [];
    for (const kind of ["rom", "mmt", "special", "pain"]) {
      for (const item of (meas || {})[kind] || []) {
        const key = measurementRegionKey(kind, item);
        const correction = key && !keptKeys.has(key) ? correctedBy.get(key) : null;
        if (correction) dropped.push({ kind, item, key, reason: correction.reason });
        else keep[kind].push(item);
      }
    }
    return { keep, dropped };
  }

  function applyRefinement(doc, user, dstate, result, rows, fields) {
    const before = doc.data.mapPoints || [];
    const beforeByKey = new Map(before.map((p) => [p.key, p.notes.map((n) => n.summary).join(" · ")]));
    const correctedBy = new Map((result.corrections || []).map((t) => [t.key, t]));
    const sectionChanges = [];
    const kept = rows.filter((r) => r.include && r.summary.trim());
    const keptKeys = new Set(kept.map((r) => r.key));

    /* 1) transcript becomes the speaker-labeled, cleaned dialogue, minus the
          lines that carry nothing.

          One rail before anything is deleted: a line that a KEPT finding was
          drawn from stays, whatever the trim thought of it. Losing the source
          of a finding that survives would leave a note nobody could trace back
          to what the patient actually said. */
    const quoteNeedle = (s) => String(s || "").toLowerCase().replace(/^[…\s]+|[…\s]+$/g, "").slice(0, 20);
    const sourceNeedles = kept.map((r) => quoteNeedle(r.quote)).filter(Boolean);
    const isSource = (text) => sourceNeedles.some((n) => text.toLowerCase().includes(n));

    const removed = [];
    doc.data.transcript = result.dialogue.filter((d) => {
      if (d.keep !== false || isSource(d.text)) return true;
      removed.push({ speaker: d.speaker, text: d.text, reason: d.dropReason || "nothing clinical in this line" });
      return false;
    }).map((d) => ({ time: "", speaker: d.speaker, text: d.text, edited: true }));

    // 2) rebuild body-map points from the findings the user kept, relinking
    //    each to the dialogue turn that contains its words (click-to-source)
    const findText = (needle) => {
      const key = quoteNeedle(needle);
      if (!key) return -1;
      return doc.data.transcript.findIndex((u) => u.text.toLowerCase().includes(key));
    };
    doc.data.mapPoints = kept.map((r) => {
      const c = PR.coordForName(r.part, r.side);
      const quoteIdx = findText(r.quote);
      const uttId = quoteIdx >= 0 ? quoteIdx : findText(r.part);
      const turnText = uttId >= 0 ? doc.data.transcript[uttId].text : "";
      return {
        key: r.key, part: c.part, side: r.side, view: c.view, x: c.x, y: c.y,
        notes: [{ time: "", summary: r.summary.trim(), quote: r.quote || "",
          uttId: uttId >= 0 ? uttId : null,
          marks: uttId >= 0 ? [[0, turnText.length, false]] : [] }],
      };
    });

    /* 2b) write every section the therapist ticked, and only those. The old
           pass wrote the Subjective (and, on a daily note, the treatment
           summary) unconditionally and left the rest of the note holding the
           raw live pass's guesses. */
    for (const r of (fields || {}).sectionRows || []) {
      const text = String(r.proposed || "").trim();
      if (!r.apply || !text) continue;
      if (doc.data[r.field] === text) continue;
      doc.data[r.field] = text;
      markAiFilled(doc, r.field, true);
      sectionChanges.push({
        tag: "section",
        label: fieldLabel(doc.type, r.field),
        detail: r.current ? "rewritten from the cleaned transcript" : "filled from the cleaned transcript",
      });
    }
    /* Findings the therapist routed into a section.

       Runs AFTER the section writes above, so a routed finding lands at the
       end of the drafted paragraph instead of being wiped by it. Most
       findings are "Body map only" and skip this entirely: the drafted prose
       was written from the same sentences, so filing the summary as well
       would say the same thing twice in one note. What mostly reaches here is
       what the therapist ADDED — nothing else in the review knows it exists,
       so this is the only way its words get into the note. */
    const fieldOfSection = new Map(((fields || {}).sections || []).map(([key, field]) => [key, field]));
    for (const r of kept) {
      const field = r.section && fieldOfSection.get(r.section);
      if (!field) continue;
      const text = cap(r.summary.trim());
      if (!text) continue;
      /* Never twice. Re-running the review on the same note would otherwise
         stack another copy of the finding onto the paragraph each time. */
      if (String(doc.data[field] || "").toLowerCase().includes(text.toLowerCase())) continue;
      appendField(doc, field, text, true);
      /* appendField marks the field AI-filled; this is not. A therapist put
         it there deliberately, so the next review has to OFFER to replace the
         paragraph rather than overwriting it unannounced. */
      markAiFilled(doc, field, false);
      sectionChanges.push({
        tag: "section",
        label: fieldLabel(doc.type, field),
        detail: `“${text}” filed from the ${r.side ? r.side + " " : ""}${r.part} finding`,
      });
    }

    /* Readings ALREADY on the note that the retraction contradicts.

       Filtering only what the review is about to ADD is not enough: the live
       pass files measurements as it hears them, so by the time a therapist
       presses review, the right shoulder's 7/10 is on the chart. Leaving it
       there would put it beside a body map that now says left — the same
       self-contradiction, arrived at from the other direction.

       mapPoints are already rebuilt wholesale from the kept findings a few
       lines above; this is the measurement table catching up with them. */
    const stale = [];
    for (const kind of ["rom", "mmt", "special", "pain"]) {
      const before = doc.data[kind] || [];
      if (!before.length) continue;
      doc.data[kind] = before.filter((item) => {
        const key = measurementRegionKey(kind, item);
        const correction = key && !keptKeys.has(key) ? correctedBy.get(key) : null;
        if (!correction) return true;
        stale.push({ kind, item, reason: correction.reason });
        return false;
      });
    }

    const split = splitMeasurements(result.measurements, correctedBy, keptKeys);
    let filed = 0;
    /* Key order is whatever the object was built in, and these travel through
       storage and back — so two identical readings could serialise
       differently and both be filed. Sort the keys before comparing. */
    const sig = (x) => JSON.stringify(Object.keys(x || {}).sort().map((k) => [k, x[k]]));
    for (const kind of ["rom", "mmt", "special", "pain"]) {
      if (!doc.data[kind]) doc.data[kind] = [];
      const seen = new Set(doc.data[kind].map(sig));
      for (const item of split.keep[kind]) {
        if (!seen.has(sig(item))) { doc.data[kind].push(item); seen.add(sig(item)); filed++; }
      }
    }
    if (filed) sectionChanges.push({ tag: "section", label: "Objective measurements", detail: `${filed} filed` });

    // 3) compute the change list (live vs cleaned) for the comparison view
    const changes = sectionChanges.slice();
    for (const r of kept) {
      const label = `${r.side ? cap(r.side) + " " : ""}${r.part}`;
      if (!beforeByKey.has(r.key)) changes.push({ tag: "added", label, detail: r.summary });
      else if (beforeByKey.get(r.key) !== r.summary) changes.push({ tag: "reworded", label, detail: `“${beforeByKey.get(r.key)}” → “${r.summary}”` });
      else changes.push({ tag: "kept", label, detail: r.summary });
    }
    for (const p of before) {
      if (keptKeys.has(p.key)) continue;
      const t = correctedBy.get(p.key);
      const row = rows.find((r) => r.key === p.key);
      changes.push({
        tag: "dropped",
        label: `${p.side ? cap(p.side) + " " : ""}${p.part}`,
        detail: t ? t.reason + (t.supersededBy ? ` — now recorded as ${t.supersededBy}` : "")
          : row && row.origin === "empty" ? "Named, but nothing was reported about it"
            : row && row.origin === "denied" ? "Reported as absent — it stays in the write-up, off the body map"
              : "removed in cleanup",
      });
    }
    /* One line per reading, whichever way it left. A reading the live pass
       had already filed AND the review would have re-filed is one fact, and
       saying it twice reads like two different problems. */
    const staleLabels = new Set(stale.map((d) => measLabel(d.kind, d.item)));
    for (const d of stale) {
      changes.push({
        tag: "dropped",
        label: measLabel(d.kind, d.item),
        detail: `${d.reason} — taken off the measurement table, which still had it from the live pass.`,
      });
    }
    for (const d of split.dropped) {
      const label = measLabel(d.kind, d.item);
      if (staleLabels.has(label)) continue;
      changes.push({
        tag: "dropped",
        label,
        detail: `${d.reason} — the reading was not filed. It is still in the transcript if you want to record it yourself.`,
      });
    }
    for (const r of removed) changes.push({ tag: "trimmed", label: `“${r.text}”`, detail: r.reason });

    const clinicianTurns = doc.data.transcript.filter((d) => d.speaker === "clinician").length;
    const added = changes.filter((c) => c.tag === "added").length;
    const reworded = changes.filter((c) => c.tag === "reworded").length;
    const dropped = changes.filter((c) => c.tag === "dropped").length;

    const secBit = sectionChanges.length ? ` · ${sectionChanges.length} section${sectionChanges.length === 1 ? "" : "s"} updated` : "";
    const trimBit = removed.length ? ` · ${removed.length} empty line${removed.length === 1 ? "" : "s"} trimmed` : "";
    doc.data.refinement = {
      applied: true,
      ranAt: new Date().toISOString(),
      // named on the printed copy, so the record says what a machine wrote
      sections: sectionChanges.map((c) => c.label),
      engine: result.source && result.source.startsWith("gemini") ? "gemini" : "local",
      changes, clinicianTurns, removed,
      headline: `${clinicianTurns} clinician line${clinicianTurns === 1 ? "" : "s"} set aside · ${added} added · ${reworded} reworded · ${dropped} dropped · ${kept.length} finding${kept.length === 1 ? "" : "s"} kept${trimBit}${secBit}.`,
    };

    S.updateDocData(doc.id, doc.data, user);
    S.audit(user.id, "transcript-refined", `${doc.title}: ${doc.data.refinement.engine} · ${kept.length} findings${secBit}`);
    dstate.selectedKey = null;
    // full re-render so the updated Subjective / Treatment / measurements and
    // body map all reflect the cleaned-up note
    render();
  }

  /* ================= AI clinical insights ================= */

  const findingsFromPoints = (pts) =>
    (pts || []).map((p) => ({ part: p.part, side: p.side, summary: (p.notes || []).map((n) => n.summary).join("; ") }));

  const docSubjective = (d) =>
    d.data.subjective || d.data.currentStatus || d.data.summary || "";

  const measOf = (d) => ({
    rom: d.data.rom || [], mmt: d.data.mmt || [], special: d.data.special || [], pain: d.data.pain || [],
  });

  // Assemble the chart context (current visit + full history) for the insights model.
  function gatherInsightContext(doc) {
    const p = S.getPatient(doc.patientId);
    const evalDoc = S.docsFor(doc.patientId).find((d) => d.type === "eval");
    const all = S.docsFor(doc.patientId)
      .filter((d) => d.id !== doc.id)
      .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1))
      .map((d) => ({
        date: d.createdAt.slice(0, 10), type: docMeta(d.type).label,
        subjective: docSubjective(d), assessment: d.data.assessment || "",
        findings: findingsFromPoints(d.data.mapPoints), measurements: measOf(d),
      }));
    // the 12 most recent visits go in full; anything older (e.g. years of
    // imported records) is compressed into a digest so the AI context stays
    // about a page no matter how long the chart gets
    const history = all.slice(0, 12);
    const historyDigest = all.length > 12 ? window.TheraInsights.buildHistoryDigest(all.slice(12)) : null;
    return {
      patient: p ? { age: age(p.dob), sex: p.sex || "" } : {},
      referral: (evalDoc && evalDoc.data.reason) || (p && p.referringPhysician) || "",
      pmh: (evalDoc && evalDoc.data.pmh) || "",
      current: { subjective: docSubjective(doc), findings: findingsFromPoints(doc.data.mapPoints), measurements: measOf(doc) },
      history, historyDigest,
    };
  }

  /* ================= Patient AI assistant (grounded Q&A) =================
     A NotebookLM-style helper scoped to a single patient. The corpus is built
     ONLY from that patient's own documents, so nothing bleeds between charts;
     the model is instructed to answer only from that corpus (see ai.js). */

  // Narrative fields differ by document type; collect the useful ones.
  const docObjective = (d) => d.data.objectiveText || d.data.updatedFindings || "";
  const docPlan = (d) => d.data.plan || d.data.summary || d.data.recommendations || d.data.goalsProgress || d.data.outcome || "";

  // Assemble a single patient's full chart as the assistant's grounding corpus.
  function gatherPatientCorpus(patientId) {
    const p = S.getPatient(patientId);
    const evalDoc = S.docsFor(patientId).find((d) => d.type === "eval");
    const all = S.docsFor(patientId)
      .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1))
      .map((d) => ({
        date: d.createdAt.slice(0, 10), type: docMeta(d.type).label,
        subjective: docSubjective(d), objective: docObjective(d),
        assessment: d.data.assessment || "", plan: docPlan(d),
        findings: findingsFromPoints(d.data.mapPoints), measurements: measOf(d),
      }));
    // 12 most-recent visits in full; anything older compressed to a digest so
    // the corpus stays about a page even for years of imported records.
    const docs = all.slice(0, 12);
    const historyDigest = all.length > 12 ? window.TheraInsights.buildHistoryDigest(all.slice(12)) : null;
    return {
      patient: p ? { age: age(p.dob), sex: p.sex || "" } : {},
      referral: (evalDoc && evalDoc.data.reason) || (p && p.referringPhysician) || "",
      pmh: (evalDoc && evalDoc.data.pmh) || "",
      docs, historyDigest,
    };
  }

  const assistantAvailable = () =>
    !!(window.TheraSync && window.TheraSync.ai && window.TheraSync.ai.assistant !== "unavailable");

  const ASSISTANT_STARTERS = [
    "Summarize this patient's history",
    "What were the most recent measurements?",
    "Any red flags or precautions noted?",
    "How has pain changed across visits?",
  ];

  // Render an assistant chat panel into `container` for one patient. `compact`
  // trims the intro for the in-note placement. Conversation is kept in memory
  // for the life of the view (not persisted to the chart).
  function renderAssistant(container, patientId, user, opts) {
    opts = opts || {};
    if (!container) return;
    const p = S.getPatient(patientId);
    if (!assistantAvailable()) {
      container.innerHTML = `
        <div class="asst-head"><h2>✦ Ask about this patient</h2></div>
        <div class="banner warn" style="margin-top:6px">The AI assistant isn't configured on this server, so it's unavailable. Clinical notes${dictationOn() ? " and dictation" : ""} still work as normal.</div>`;
      return;
    }
    // when a persistKey is given, reuse the stored conversation so it survives
    // re-renders (drawer stays mid-chat across patient-tab switches)
    const turns = opts.persistKey ? (assistantConvos[opts.persistKey] || (assistantConvos[opts.persistKey] = [])) : [];
    container.innerHTML = `
      <div class="asst-head">
        <h2>✦ Ask about this patient</h2>
      </div>
      ${opts.compact ? "" : `<p class="asst-disclaimer">Answers come <b>only</b> from ${esc(p ? S.patientName(p) : "this patient")}'s own records — notes, visits, and imported history. If something isn't documented, it will say so. Decision support for a licensed PT — <b>verify before acting</b>.</p>`}
      <div class="asst-log" id="asstLog">
        <div class="asst-empty">Ask a question about this patient's history, findings, or progress.</div>
        <div class="asst-starters">${ASSISTANT_STARTERS.map((s) => `<button class="chip asst-starter" type="button">${esc(s)}</button>`).join("")}</div>
      </div>
      <div class="asst-input">
        <textarea id="asstInput" rows="1" placeholder="Ask about this patient…"></textarea>
        <button class="icon-btn asst-expand" id="asstExpand" type="button" title="Expand message box" aria-label="Expand message box">⤢</button>
        <button class="btn ai" id="asstSend" title="Ask">Ask</button>
      </div>`;

    const log = container.querySelector("#asstLog");
    const input = container.querySelector("#asstInput");
    const sendBtn = container.querySelector("#asstSend");

    const bubble = (role, html, cls) =>
      `<div class="asst-msg ${role}${cls ? " " + cls : ""}">${html}</div>`;

    const redraw = (thinking) => {
      const rows = turns.map((t) => {
        if (t.role === "user") return bubble("user", esc(t.text));
        const cites = (t.citations || []).length
          ? `<div class="asst-cites">${t.citations.map((c) => `<span class="chip muted" title="${esc(c.quote || "")}">${esc(c.source)}</span>`).join("")}</div>` : "";
        return bubble("assistant", `${esc(t.text)}${cites}`, t.answered === false ? "unanswered" : "");
      }).join("");
      log.innerHTML = rows + (thinking ? bubble("assistant", `<span class="asst-typing">Reading the chart…</span>`, "thinking") : "");
      log.scrollTop = log.scrollHeight;
    };

    const ask = async (question) => {
      const q = String(question || "").trim();
      if (!q) return;
      input.value = ""; autosize();
      const history = turns.slice();
      turns.push({ role: "user", text: q });
      redraw(true);
      sendBtn.disabled = true;
      try {
        const r = await window.TheraSync.askPatient({ chart: gatherPatientCorpus(patientId), question: q, history });
        turns.push({ role: "assistant", text: r.answer || "(no answer)", answered: r.answered, citations: r.citations || [] });
        S.audit(user.id, "assistant-query", `${p ? S.patientName(p) : patientId}: "${q.slice(0, 80)}"`);
      } catch (e) {
        turns.push({ role: "assistant", text: `Couldn't answer that: ${e.message}`, answered: false, citations: [] });
      }
      sendBtn.disabled = false;
      redraw(false);
      input.focus();
    };

    const autosize = () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 140) + "px"; };
    input.addEventListener("input", autosize);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(input.value); }
    });
    sendBtn.addEventListener("click", () => ask(input.value));
    const openAsstExpanded = () => {
      openFocusEditor(input, {
        title: p ? `Ask about ${S.patientName(p)}` : "Ask about this patient",
        hint: "Tap Ask to send · Tap outside to keep draft",
        actionLabel: "Ask ✦",
        onAction: (text, ctx) => {
          if (!text.trim()) { ctx.setStatus("Type a question first."); return; }
          ctx.close();
          ask(text);
        },
      });
    };
    input.addEventListener("click", (e) => {
      if (window.innerWidth <= 720 && e.isTrusted) openAsstExpanded();
    });
    const expAsstBtn = container.querySelector("#asstExpand");
    if (expAsstBtn) expAsstBtn.addEventListener("click", openAsstExpanded);
    container.querySelectorAll(".asst-starter").forEach((b) =>
      b.addEventListener("click", () => ask(b.textContent)));
    if (turns.length) redraw(false); // restore a persisted conversation
  }

  const planFieldFor = (type) =>
    ({ eval: "plan", daily: "plan", progress: "assessment", discharge: "recommendations" })[type];

  function renderInsightsCard(doc, user) {
    const card = document.getElementById("insightsCard");
    if (!card) return;
    const editable = doc.status !== "signed" && S.canDocument(user);
    const ins = doc.data.insights;
    const engineChip = ins
      ? `<span class="chip info">AI</span>` : "";

    card.innerHTML = `
      <div class="ins-head">
        <h2>✦ Clinical insights ${engineChip}<span class="chip muted">decision support</span></h2>
        <button class="btn small ai" id="insBtn">${ins ? "Refresh" : "Find connections &amp; recommendations"}</button>
      </div>
      <p class="ins-disclaimer">Considers this visit <b>and</b> the patient's history. This is decision support for a licensed PT — <b>not a diagnosis</b>. Verify before acting.</p>
      <div id="insBody">${ins ? insightsHtml(ins) : `<div class="empty-state" style="padding:10px">No insights yet. Click above to check the transcript and history for possible connections and next-step recommendations.</div>`}</div>`;

    document.getElementById("insBtn").addEventListener("click", () => runInsights(doc, user));
    bindInsightActions(doc, user, editable);
  }

  /* The review reads as three separate things, so it is laid out as three:
     red flags (never behind a tab — a safety concern must be seen without a
     click), then two windows the therapist switches between: what to DO
     (recommendations) and what the chart SUGGESTS (possible connections).
     Each window is a card of its own with a count on its tab, so a long
     review is never one undifferentiated wall of text. The open tab is
     remembered per place (chart review vs note insights) across re-renders. */
  const insTabFor = { chart: "recs", note: "recs" };
  function insightsHtml(ins, opts) {
    opts = opts || {};
    const scope = opts.recMode === "chart" ? "chart" : "note";
    const CONF = { high: ["good", "High confidence"], medium: ["warn", "Medium confidence"], low: ["muted", "Low confidence"] };
    const PRIO = { urgent: ["bad", "Urgent"], high: ["warn", "High priority"], routine: ["muted", "Routine"] };
    const confChip = (c) => c ? `<span class="chip ${(CONF[c] || ["muted"])[0]}">${esc((CONF[c] || [, c])[1])}</span>` : "";
    const prioChip = (p) => { const [cls, label] = PRIO[p] || PRIO.routine; return `<span class="chip ${cls}">${label}</span>`; };
    const conns = (ins.connections || []).map((c) => `
      <article class="ins-item conn-item">
        <div class="ins-item-head"><h4 class="ins-title">${esc(c.title)}</h4>${confChip(c.confidence)}</div>
        ${c.detail ? `<p class="ins-detail">${esc(c.detail)}</p>` : ""}
        ${c.basis ? `<p class="ins-basis"><span>Based on</span>${esc(c.basis)}</p>` : ""}
      </article>`).join("");
    const flagList = ins.redFlags || [];
    const flags = flagList.map((f) => `
      <div class="ins-flag"><b>⚠ ${esc(f.flag)}</b>${f.action ? `<p class="ins-detail">${esc(f.action)}</p>` : ""}</div>`).join("");
    // "chart" mode (the patient's AI chart review) lets the therapist accept a
    // recommendation onto Needs attention or dismiss it; already-actioned recs
    // are filtered out via opts.filterKeys so they don't reappear.
    const chart = opts.recMode === "chart";
    const resolved = new Set(opts.filterKeys || []);
    const hadRecs = (ins.recommendations || []).length;
    const recList = (ins.recommendations || []).map((r, i) => ({ r, i }))
      .filter(({ r }) => !(chart && resolved.has((r.action || "").trim().toLowerCase())));
    const recs = recList.map(({ r, i }) => {
        const actions = chart
          ? `<div class="rec-actions">
              <button class="btn small good rec-accept" data-recidx="${i}" title="Add to Needs attention">✓ Accept</button>
              <button class="btn small ghost rec-dismiss" data-recidx="${i}" title="Dismiss this suggestion" aria-label="Dismiss">✕ Dismiss</button></div>`
          : (opts.withAdd === false ? "" : `<div class="rec-actions"><button class="btn small ins-add" data-rec="${i}" title="Append to the note's plan/assessment">＋ Add to note</button></div>`);
        return `
      <article class="ins-item rec-item">
        <div class="ins-item-head"><h4 class="ins-title">${esc(r.action)}</h4>${prioChip(r.priority)}</div>
        ${r.rationale ? `<p class="ins-detail"><span class="ins-why">Why</span>${esc(r.rationale)}</p>` : ""}
        ${actions}
      </article>`;
      }).join("");
    const recsEmpty = (chart && hadRecs)
      ? `<div class="empty-state" style="padding:8px">✓ Every recommendation has been accepted or dismissed — accepted items move to <b>Needs attention</b> above.</div>`
      : `<div class="empty-state" style="padding:8px">No specific recommendations.</div>`;
    const nConn = (ins.connections || []).length;
    const tab = insTabFor[scope] === "conns" ? "conns" : "recs";
    const tabBtn = (id, label, n, hint) => `<button class="ins-tab${tab === id ? " on" : ""}" type="button" role="tab"
        id="instab-${scope}-${id}" aria-controls="inspanel-${scope}-${id}" aria-selected="${tab === id}" tabindex="${tab === id ? 0 : -1}"
        data-instab="${id}" data-insscope="${scope}"><span class="ins-tab-label">${label}<span class="ins-tab-n">${n}</span></span><small>${hint}</small></button>`;
    return `
      ${flags ? `<div class="ins-flags" role="alert"><h3 class="ins-h">Red flags · ${flagList.length}</h3>${flags}</div>` : ""}
      <div class="ins-tabs" role="tablist" aria-label="AI review">
        ${tabBtn("recs", "Recommendations", recList.length, "What to do now")}
        ${tabBtn("conns", "Possible connections", nConn, "Patterns across visits")}
      </div>
      <div class="ins-panel rec-panel" role="tabpanel" id="inspanel-${scope}-recs" aria-labelledby="instab-${scope}-recs"${tab === "recs" ? "" : " hidden"}>${recs || recsEmpty}</div>
      <div class="ins-panel conn-panel" role="tabpanel" id="inspanel-${scope}-conns" aria-labelledby="instab-${scope}-conns"${tab === "conns" ? "" : " hidden"}>${conns || `<div class="empty-state" style="padding:8px">No cross-visit connections detected.</div>`}</div>`;
  }
  /* One delegated listener for every review's tabs: the cards re-render
     often, and the panels are already in the DOM, so a switch is a toggle. */
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-instab]");
    if (!b) return;
    const scope = b.dataset.insscope, id = b.dataset.instab;
    insTabFor[scope] = id;
    const list = b.closest(".ins-tabs");
    list.querySelectorAll("[data-instab]").forEach((t) => {
      const on = t === b;
      t.classList.toggle("on", on); t.setAttribute("aria-selected", on); t.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(t.getAttribute("aria-controls"));
      if (panel) panel.hidden = !on;
    });
  });
  document.addEventListener("keydown", (e) => {
    const b = e.target.closest && e.target.closest("[data-instab]");
    if (!b || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const tabs = [...b.closest(".ins-tabs").querySelectorAll("[data-instab]")];
    const next = tabs[(tabs.indexOf(b) + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    e.preventDefault(); next.focus(); next.click();
  });

  function bindInsightActions(doc, user, editable) {
    document.querySelectorAll(".ins-add").forEach((b) =>
      b.addEventListener("click", () => {
        if (!editable) return alertBanner("This note is locked — reopen or amend to add recommendations.");
        const rec = doc.data.insights.recommendations[Number(b.dataset.rec)];
        const field = planFieldFor(doc.type);
        if (!rec || !field) return;
        const cur = (doc.data[field] || "").trim();
        doc.data[field] = (cur ? cur + "\n" : "") + `- ${rec.action}${rec.rationale ? ` (${rec.rationale})` : ""}`;
        S.updateDocData(doc.id, doc.data, user);
        const ta = document.querySelector(`textarea[data-field="${field}"]`);
        if (ta) ta.value = doc.data[field];
        b.textContent = "✓ Added";
        b.disabled = true;
      })
    );
  }

  async function runInsights(doc, user) {
    const body = document.getElementById("insBody");
    if (body) body.innerHTML = `<div class="empty-state" style="padding:14px">Analyzing the transcript and history…</div>`;
    const ctx = gatherInsightContext(doc);
    let result;
    try {
      const sync = window.TheraSync || {};
      result = sync.getInsights ? await sync.getInsights(ctx) : window.TheraInsights.buildInsights(ctx);
    } catch (e) {
      if (body) body.innerHTML = `<div class="banner bad">Insights failed: ${esc(e.message)}</div>`;
      return;
    }
    doc.data.insights = { ...result, ranAt: new Date().toISOString() };
    S.updateDocData(doc.id, doc.data, user);
    S.recordDocAiCall(doc.id);
    S.audit(user.id, "insights-generated", `${doc.title}: ${result.source} · ${(result.connections || []).length} connections, ${(result.recommendations || []).length} recs`);
    renderInsightsCard(doc, user);
  }

  /* ---- sign & amend ---- */

  /* The sections a reviewer or payer expects to find filled in. Signing locks
     the note, so a blank one can only be corrected by amendment — worth a look
     before committing, though it stays the clinician's call. */
  const REQUIRED_SECTIONS = {
    eval: [["subjective", "Subjective"], ["objectiveText", "Objective findings"], ["assessment", "Assessment"], ["plan", "Plan"]],
    daily: [["subjective", "Subjective"], ["summary", "Treatment summary"], ["assessment", "Assessment"], ["plan", "Plan"]],
    progress: [["currentStatus", "Current status"], ["goalsProgress", "Progress toward goals"], ["assessment", "Assessment"]],
    discharge: [["summary", "Summary of care"], ["outcome", "Outcome"], ["recommendations", "Recommendations"]],
  };

  const emptySections = (doc) =>
    (REQUIRED_SECTIONS[doc.type] || [])
      .filter(([field]) => !String(doc.data[field] || "").trim())
      .map(([, label]) => label);

  /* Deleting a draft.

     Only drafts, ever: a signed note is a clinical record and the amendment
     trail exists so it never has to be removed. The dialog's real job is the
     billing sentence — dictation minutes are charged by Google as they are
     spoken and a Gemini pass as it runs, so a note deleted afterwards has
     already cost what it cost. Saying that here, before the click, is the
     difference between a clear invoice and an argument at the end of the
     month. */
  /* "4 min of dictation and 2 AI passes" — or just the half that actually
     happened. Naming a zero reads as though the thing ran and cost nothing:
     "0 min of dictation and 1 AI pass" says a microphone was open when none
     ever was. Seconds decide whether dictation is mentioned rather than
     rounded minutes, so a twenty-second burst says "under a minute" instead of
     rounding itself back into the zero this exists to avoid. */
  function spendParts(spent, bold) {
    const b = (t) => (bold ? `<b>${t}</b>` : t);
    const parts = [];
    if (spent.seconds > 0) {
      parts.push(spent.minutes >= 1
        ? `${b(minutesOf(spent.minutes))} of dictation`
        : `${b("under a minute")} of dictation`);
    }
    if (spent.aiCalls > 0) parts.push(`${b(spent.aiCalls)} AI pass${spent.aiCalls === 1 ? "" : "es"}`);
    return parts;
  }

  function deleteDraftModal(doc, user) {
    const spent = S.docConsumption(doc);
    const m = showModal(`
<h2>Delete this draft?</h2>
<p style="font-size:12.5px; color:var(--muted); margin-top:0">
  <b>${esc(doc.title)}</b> moves to <b>Deleted</b> on this patient's Documents tab. You can put it back from there at any time.</p>
${spent.billed ? `<div class="banner info">This draft used ${spendParts(spent, true).join(" and ")}. Deleting it doesn't undo that, and it still counts as one documented visit.</div>` : ""}
<div class="modal-actions">
  <button class="btn" id="delDocCancel">Keep it</button>
  <button class="btn danger" id="delDocGo">Delete draft</button>
</div>`);
    m.querySelector("#delDocCancel").addEventListener("click", closeModal);
    m.querySelector("#delDocGo").addEventListener("click", () => {
      const r = S.trashDoc(doc.id, user);
      if (r && r.error) { closeModal(); return alertBanner(r.error); }
      // a trashed draft must not also be swept up by the pristine-draft discard
      pristineDraft = null;
      closeModal();
      location.hash = `#/patient/${doc.patientId}`;
      alertBanner("Draft deleted — you'll find it under Deleted on the Documents tab.");
    });
  }

  function signModal(doc, user) {
    const pending = window.__theraDict && window.__theraDict.pending ? window.__theraDict.pending() : 0;
    const blanks = emptySections(doc);
    const m = showModal(`
<h2>E-sign &amp; lock — ${esc(doc.title)}</h2>
${pending ? `<div class="banner warn">△ ${pending} dictated segment${pending > 1 ? "s are" : " is"} still being transcribed — wait for them to land before signing, or they will need an amendment.</div>` : ""}
${blanks.length ? `<div class="banner warn">△ Still empty: <b>${blanks.map(esc).join(", ")}</b>. You can sign anyway, but filling these in now avoids an amendment later.</div>` : ""}
<p style="font-size:13px; color:var(--muted)">Signing certifies this documentation is accurate and complete. The document will lock; later changes require a signed amendment with an authorization reason.</p>
<div class="field"><label>Type your name to sign (${esc(S.signatureName(user.name))})</label><input id="sigName" autocomplete="off" autocapitalize="words" spellcheck="false" /></div>
${isGoogleAccount(user)
  ? `<div class="field"><label>Confirm it's you</label>
       <div style="font-size:12.5px; color:var(--muted); margin-bottom:6px">You sign in with Google, so confirm with Google instead of a password.</div>
       <div id="sigGoogle"></div></div>`
  : hasNoPassword(user)
  ? `<div class="banner">This account holds no password — it was opened by being picked. Your typed name above is the signature.</div>`
  : `<div class="field"><label>Password</label><input id="sigPin" type="password" autocomplete="current-password" /></div>`}
<div class="error" id="sigErr"></div>
<div class="modal-actions">
  <button class="btn" id="sigCancel">Cancel</button>
  <button class="btn primary" id="sigOk"${isGoogleAccount(user) ? " disabled" : ""}>✒ Sign &amp; lock</button>
</div>`);
    // A Google account has no password, so /api/verify-password can never pass
    // for one. Re-confirm with the same provider they signed in with, then
    // enable the sign button.
    let googleConfirmed = false;
    if (isGoogleAccount(user)) {
      mountGoogleReauth(m.querySelector("#sigGoogle"), (r) => {
        const err = m.querySelector("#sigErr");
        if (!r.ok) { err.textContent = r.error || "Google verification failed."; return; }
        googleConfirmed = true;
        err.style.color = "var(--ok, green)";
        err.textContent = "✓ Confirmed with Google — you can sign now.";
        m.querySelector("#sigGoogle").innerHTML = '<div class="chip good">Confirmed</div>';
        m.querySelector("#sigOk").disabled = false;
      });
    }
    m.querySelector("#sigCancel").addEventListener("click", closeModal);
    m.querySelector("#sigOk").addEventListener("click", async () => {
      if (window.TheraFeel) window.TheraFeel.prime(); // unlock audio inside the tap, before any await
      const err = m.querySelector("#sigErr");
      err.style.color = "";
      if (isGoogleAccount(user)) {
        if (!googleConfirmed) { err.textContent = "Confirm with Google first."; return; }
      } else if (!hasNoPassword(user) && !(await window.TheraSync.verifyPassword(m.querySelector("#sigPin").value))) { err.textContent = "Incorrect password."; return; }
      const res = S.signDoc(doc.id, user, m.querySelector("#sigName").value, "");
      if (res.error) { err.textContent = res.error; return; }
      deleteSessionAudio(doc.id); // signing locks the note — the review audio is no longer needed
      closeModal();
      render();
      if (window.TheraFeel) window.TheraFeel.signed("Signed &amp; locked");
    });
  }

  function amendModal(doc, user) {
    const m = showModal(`
<h2>Amend a locked document</h2>
<p style="font-size:13px; color:var(--muted)">The original stays intact. Your amendment is appended with your e-signature and an authorization reason, and is recorded in the audit log.</p>
<div class="field"><label>Amendment text *</label><textarea id="amText" rows="3"></textarea></div>
<div class="field"><label>Authorization reason *</label><input id="amReason" placeholder="e.g. Documentation error, late entry…" /></div>
<div class="field"><label>Type your name to sign (${esc(S.signatureName(user.name))})</label><input id="amName" autocomplete="off" autocapitalize="words" spellcheck="false" /></div>
${isGoogleAccount(user)
  ? `<div class="field"><label>Confirm it's you</label>
       <div style="font-size:12.5px; color:var(--muted); margin-bottom:6px">You sign in with Google, so confirm with Google instead of a password.</div>
       <div id="amGoogle"></div></div>`
  : hasNoPassword(user)
  ? `<div class="banner">This account holds no password — it was opened by being picked. Your typed name above is the signature.</div>`
  : `<div class="field"><label>Password</label><input id="amPin" type="password" autocomplete="current-password" /></div>`}
<div class="error" id="amErr"></div>
<div class="modal-actions">
  <button class="btn" id="amCancel">Cancel</button>
  <button class="btn primary" id="amOk"${isGoogleAccount(user) ? " disabled" : ""}>✒ Sign amendment</button>
</div>`);
    // same reasoning as signModal: a Google account has no password to re-enter
    let amGoogleConfirmed = false;
    if (isGoogleAccount(user)) {
      mountGoogleReauth(m.querySelector("#amGoogle"), (r) => {
        const err = m.querySelector("#amErr");
        if (!r.ok) { err.textContent = r.error || "Google verification failed."; return; }
        amGoogleConfirmed = true;
        err.style.color = "var(--ok, green)";
        err.textContent = "✓ Confirmed with Google — you can sign the amendment now.";
        m.querySelector("#amGoogle").innerHTML = '<div class="chip good">Confirmed</div>';
        m.querySelector("#amOk").disabled = false;
      });
    }
    m.querySelector("#amCancel").addEventListener("click", closeModal);
    m.querySelector("#amOk").addEventListener("click", async () => {
      if (window.TheraFeel) window.TheraFeel.prime();
      const err = m.querySelector("#amErr");
      err.style.color = "";
      if (isGoogleAccount(user)) {
        if (!amGoogleConfirmed) { err.textContent = "Confirm with Google first."; return; }
      } else if (!hasNoPassword(user) && !(await window.TheraSync.verifyPassword(m.querySelector("#amPin").value))) { err.textContent = "Incorrect password."; return; }
      const res = S.amendDoc(doc.id, user, m.querySelector("#amName").value,
        m.querySelector("#amText").value, m.querySelector("#amReason").value);
      if (res.error) { err.textContent = res.error; return; }
      closeModal();
      render();
      if (window.TheraFeel) window.TheraFeel.signed("Amendment signed");
    });
  }

  /* ================= CALENDAR ================= */

  let calDate = todayIso();
  let calMode = "day"; // "day" | "week"
  const calHidden = new Set(); // therapist ids whose column is hidden on the board

  const APPT_STATUS_META = {
    booked: { label: "Booked", chip: "muted" },
    arrived: { label: "Checked in", chip: "info" },
    completed: { label: "Completed", chip: "good" },
    "no-show": { label: "No-show", chip: "bad" },
  };
  const apptStatusBadge = (a) => {
    if (!a || !a.status || a.status === "booked") return "";
    const m = APPT_STATUS_META[a.status];
    return m ? ` <span class="chip ${m.chip} appt-st-chip">${m.label}</span>` : "";
  };
  function weekDaysOf(dateIso) {
    const d = new Date(dateIso + "T00:00:00");
    const dow = d.getDay();
    const mondayOffset = dow === 0 ? -6 : 1 - dow;
    d.setDate(d.getDate() + mondayOffset);
    return Array.from({ length: 7 }, (_, i) => {
      const x = new Date(d); x.setDate(d.getDate() + i);
      return localIso(x);
    });
  }

  function therapists() {
    /* No licence requirement: an approved therapist starts with none on file
       (the clinic adds it in Facility Admin), and a PT you cannot put on the
       board is a PT you cannot book. The licence still gates what matters —
       creating and signing clinical documents — which is checked where those
       happen, not here. */
    return S.staff().filter((u) => u.active && (u.role === "therapist" || u.role === "admin"));
  }

  /* Bookings don't always sit exactly on the generated grid: the facility can
     change slot length or opening hours after visits were booked, and a visit
     agreed over the phone rarely lands on a round slot. Matching slot times
     exactly made those bookings invisible — the toolbar said "2 booked" over a
     board of empty slots. Drop each appointment into the slot whose window
     contains it, and hand back anything outside the day's hours so it can be
     listed rather than lost. */
  function bucketAppointments(appts, slots, slotMinutes) {
    const byKey = new Map(); // `${therapistId}|${slotIso}` → [appt]
    const outside = [];
    const starts = slots.map((s) => new Date(s).getTime());
    const span = (slotMinutes || 45) * 60000;
    for (const a of appts) {
      const t = new Date(a.start).getTime();
      const i = starts.findIndex((s) => t >= s && t < s + span);
      if (i === -1) { outside.push(a); continue; }
      const key = `${a.therapistId}|${slots[i]}`;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(a);
    }
    return { byKey, outside };
  }

  function calendarView(user) {
    const canEdit = S.canEditSchedule(user);
    const ths = therapists();
    // forget any hidden ids for providers that no longer exist
    [...calHidden].forEach((id) => { if (!ths.some((t) => t.id === id)) calHidden.delete(id); });
    const cols = ths.filter((t) => !calHidden.has(t.id));
    const slots = S.slotsForDay(calDate);
    const appts = S.apptsOn(calDate);
    let grid = "";
    let toolbarStatus = "";

    if (calMode === "week") {
      const days = weekDaysOf(calDate);
      const today = todayIso();
      const visibleIds = new Set(cols.map((t) => t.id));
      let weekTotal = 0;
      const dayCols = days.map((isoDay) => {
        const dayDate = new Date(isoDay + "T00:00:00");
        const daySlots = S.slotsForDay(isoDay);
        const dayAppts = S.apptsOn(isoDay)
          .filter((a) => visibleIds.has(a.therapistId))
          .sort((a, b) => (a.start < b.start ? -1 : 1));
        weekTotal += dayAppts.length;
        const wkLabel = dayDate.toLocaleDateString([], { weekday: "short" });
        const mdLabel = dayDate.toLocaleDateString([], { month: "short", day: "numeric" });
        return `<div class="cal-wk-col${isoDay === today ? " is-today" : ""}${!daySlots.length ? " is-closed" : ""}">
          <button class="cal-wk-head" type="button" data-cal-open-day="${isoDay}" title="Open ${esc(mdLabel)} in Day view">
            <span class="cal-wk-dow">${esc(wkLabel)}</span>
            <b>${esc(mdLabel)}</b>
            <span class="cal-wk-cnt">${dayAppts.length || ""}</span>
          </button>
          <div class="cal-wk-body">
            ${!daySlots.length && !dayAppts.length ? `<div class="cal-wk-empty">Closed</div>`
              : !dayAppts.length ? `<div class="cal-wk-empty">No visits</div>`
              : dayAppts.map((a) => {
                const th = S.getUser(a.therapistId);
                return `<div class="slot-appt wk-appt st-${esc(a.status || "booked")}" data-appt="${a.id}">
                  <div class="wk-appt-top"><b class="num">${fmtTime(a.start)}</b>${apptStatusBadge(a)}</div>
                  <div class="wk-appt-pt">${esc(S.patientCallName(S.getPatient(a.patientId)))}</div>
                  <small>${esc(th ? th.name.split(",")[0] : "")}${a.note ? ` · ${esc(a.note)}` : ""}</small>
                </div>`;
              }).join("")}
          </div>
        </div>`;
      }).join("");
      const firstD = fmtDate(days[0]), lastD = fmtDate(days[6]);
      toolbarStatus = `${firstD} – ${lastD} · ${weekTotal} visit${weekTotal === 1 ? "" : "s"}`;
      grid = !ths.length
        ? `<div class="empty-state" style="padding:22px">No PTs in this clinic yet. Use <b>Request to add someone</b> in Facility Admin — once the operator approves them, they appear here.</div>`
        : !cols.length
        ? `<div class="empty-state" style="padding:22px">All PTs are hidden — tap a name under “Providers” to show their visits.</div>`
        : `<div class="cal-scroll"><div class="cal-week">${dayCols}</div></div>`;
    } else {
      const { byKey: apptsBySlot, outside: offHours } = bucketAppointments(appts, slots, S.settings().slotMinutes);
      const minW = Math.max(480, 72 + cols.length * 150); // keep columns readable; scroll when many
      // hidden providers keep their bookings off the board on purpose; a hidden
      // column is the user's own doing, so those don't belong in the overflow list
      const stranded = offHours.concat(
        slots.length ? appts.filter((a) => calHidden.has(a.therapistId)) : []
      );
      toolbarStatus = slots.length ? `${slots.length} slots · ${appts.length} booked` : "closed";
      const board = !ths.length
        ? `<div class="empty-state" style="padding:22px">No PTs in this clinic yet. Use <b>Request to add someone</b> in Facility Admin — once the operator approves them, they appear here.</div>`
        : !cols.length
        ? `<div class="empty-state" style="padding:22px">All PTs are hidden — tap a name under “Providers” to show their column.</div>`
        : !slots.length
        ? `<div class="empty-state" style="padding:22px">The facility is closed on this day.</div>`
        : `
<div class="cal-scroll">
  <div class="cal-grid" style="grid-template-columns: 72px repeat(${cols.length}, minmax(150px, 1fr)); min-width: ${minW}px">
    <div class="cal-cell cal-head cal-corner">Time</div>
    ${cols.map((t) => `<div class="cal-cell cal-head">${esc(t.name)}${S.licenseExpired(t) ? ' <span class="chip bad">expired</span>' : ""}</div>`).join("")}
    ${slots.map((slot) => `
      <div class="cal-cell cal-time">${fmtTime(slot)}</div>
      ${cols.map((t) => {
        const here = apptsBySlot.get(`${t.id}|${slot}`) || [];
        if (here.length) return `<div class="cal-cell">${here.map((a) => `
          <div class="slot-appt st-${esc(a.status || "booked")}" data-appt="${a.id}">${a.start !== slot ? `<b>${fmtTime(a.start)}</b> ` : ""}${esc(S.patientCallName(S.getPatient(a.patientId)))}${apptStatusBadge(a)}
          <small>${esc(a.note || "")}</small></div>`).join("")}</div>`;
        return `<div class="cal-cell"><span class="slot-free ${canEdit ? "" : "ask"}" data-slot="${slot}" data-ther="${t.id}"${canEdit ? "" : ` title="Ask for this slot"`}>${canEdit ? "+ Available" : "Available · Ask"}</span></div>`;
      }).join("")}`).join("")}
  </div>
</div>`;

      // Anything the board can't show still has to be visible somewhere, or the
      // toolbar's "N booked" count contradicts an apparently empty day.
      grid = board + (stranded.length ? `<div class="cal-offhours">
  <p><b>Booked, but not on this board</b> — outside the day's opening hours, or a provider without a column.</p>
  <div class="cal-offhours-list">
    ${stranded.map((a) => `<div class="slot-appt st-${esc(a.status || "booked")}" data-appt="${a.id}">${fmtTime(a.start)} · ${esc(S.patientCallName(S.getPatient(a.patientId)))}${apptStatusBadge(a)}
      <small>${esc((S.getUser(a.therapistId) || {}).name || "")}${a.note ? ` — ${esc(a.note)}` : ""}</small></div>`).join("")}
  </div>
</div>` : "");
    }

    const upcomingReminders = S.appointments()
      .filter((a) => a.status === "booked")
      .flatMap((a) => a.reminders.map((r) => ({ ...r, appt: a })))
      .filter((r) => new Date(r.when) >= new Date(new Date().setHours(0, 0, 0, 0)))
      .sort((a, b) => (a.when < b.when ? -1 : 1))
      .slice(0, 8);

    return `
<div class="page-head">
  <div><h1>Calendar</h1><div class="sub">${canEdit ? "All bookings record who created or changed them" : "You can see every schedule. Changes go through the admin or front desk — send a request."}</div></div>
  <div class="page-actions">
    ${canEdit ? "" : `<button class="btn primary" id="calRequest" type="button">Request a change</button>`}
    <button class="btn" id="printSchedBtn">Print schedule</button>
  </div>
</div>
${scheduleRequestsCard(user)}
<div class="card">
  <div class="cal-toolbar">
    <div class="seg-group" role="tablist" aria-label="Calendar view">
      <button class="seg-btn${calMode === "day" ? " on" : ""}" type="button" data-cal-mode="day" role="tab" aria-selected="${calMode === "day"}">Day</button>
      <button class="seg-btn${calMode === "week" ? " on" : ""}" type="button" data-cal-mode="week" role="tab" aria-selected="${calMode === "week"}">Week</button>
    </div>
    <button class="btn small" id="calPrev" title="${calMode === "week" ? "Previous week" : "Previous day"}">←</button>
    <input type="date" id="calDate" aria-label="Go to date" value="${calDate}" />
    <button class="btn small" id="calNext" title="${calMode === "week" ? "Next week" : "Next day"}">→</button>
    <button class="btn small" id="calToday">Today</button>
    <span class="dict-status">${toolbarStatus}</span>
    <span class="cal-toolbar-spacer"></span>
    <button class="btn small soft" id="calAddPt">+ Add PT</button>
  </div>
  ${ths.length ? `<div class="cal-ptbar">
    <span class="cal-ptbar-label">Providers</span>
    ${ths.map((t) => `<button class="calpt-chip ${calHidden.has(t.id) ? "off" : "on"}" data-toggle-pt="${t.id}" title="Show or hide ${esc(t.name)}"><span class="calpt-dot"></span>${esc(t.name)}</button>`).join("")}
    ${calHidden.size ? `<button class="btn small" id="calShowAll">Show all</button>` : ""}
  </div>` : ""}
  ${grid}
</div>
<div class="card">
  <h2>Automatic visit reminders</h2>
  <p style="font-size:12.5px; color:var(--muted); margin:0 0 10px">
    Each booking schedules an email/SMS reminder 3 days before and the morning of the visit.
    In this on-device demo the sending is <b>simulated</b> — connecting a real SMS/email gateway is a deployment step.</p>
  ${upcomingReminders.length ? `<div class="table-scroll"><table class="list rem-table"><thead><tr><th>Patient</th><th>Visit</th><th>Reminder goes out</th><th>Channel</th><th>Status</th></tr></thead><tbody>
    ${upcomingReminders.map((r) => `<tr>
      <td class="rem-pt"><b>${esc(S.patientName(S.getPatient(r.appt.patientId)))}</b></td>
      <td class="num rem-dt" data-label="Visit">${fmtShortDT(r.appt.start)}</td>
      <td class="num rem-dt" data-label="Reminder goes out">${fmtShortDT(r.when)}</td>
      <td data-label="Channel">${esc(channelLabel(r.method))}</td>
      <td data-label="Status"><span class="chip ${r.status.startsWith("sent") ? "good" : "info"}">${esc(r.status)}</span></td></tr>`).join("")}
  </tbody></table></div>` : `<div class="empty-state">No upcoming reminders.</div>`}
</div>`;
  }

  function bindCalendar(user) {
    const redraw = () => { renderShell(location.hash, calendarView(user), user, bindCalendar); };
    const stepDays = () => (calMode === "week" ? 7 : 1);
    document.querySelectorAll("[data-cal-mode]").forEach((b) =>
      b.addEventListener("click", () => { calMode = b.dataset.calMode; redraw(); }));
    document.querySelectorAll("[data-cal-open-day]").forEach((b) =>
      b.addEventListener("click", () => { calDate = b.dataset.calOpenDay; calMode = "day"; redraw(); }));
    document.getElementById("calDate").addEventListener("change", (e) => { calDate = e.target.value; redraw(); });
    document.getElementById("calPrev").addEventListener("click", () => { calDate = shiftDay(calDate, -stepDays()); redraw(); });
    document.getElementById("calNext").addEventListener("click", () => { calDate = shiftDay(calDate, stepDays()); redraw(); });
    document.getElementById("calToday").addEventListener("click", () => { calDate = todayIso(); redraw(); });
    document.getElementById("printSchedBtn").addEventListener("click", () => printSchedule(user));

    const addPt = document.getElementById("calAddPt");
    if (addPt) addPt.addEventListener("click", () => addProviderModal(user, redraw));
    const showAll = document.getElementById("calShowAll");
    if (showAll) showAll.addEventListener("click", () => { calHidden.clear(); redraw(); });
    document.querySelectorAll("[data-toggle-pt]").forEach((c) =>
      c.addEventListener("click", () => {
        const id = c.dataset.togglePt;
        if (calHidden.has(id)) calHidden.delete(id); else calHidden.add(id);
        redraw();
      }));

    const canEdit = S.canEditSchedule(user);
    document.querySelectorAll(".slot-free").forEach((s) =>
      s.addEventListener("click", () => canEdit
        ? bookingModal(user, s.dataset.slot, s.dataset.ther)
        : scheduleRequestModal(user, { kind: "book", date: calDate, time: hhmm(s.dataset.slot), therapistId: s.dataset.ther }, redraw))
    );
    const req = document.getElementById("calRequest");
    if (req) req.addEventListener("click", () => scheduleRequestModal(user, { kind: "book", date: calDate }, redraw));
    bindScheduleRequests(user, redraw);
    document.querySelectorAll(".slot-appt").forEach((s) =>
      s.addEventListener("click", () => apptModal(user, s.dataset.appt))
    );
  }

  // Add a schedule-only PT column straight from the calendar.
  /* Put an existing colleague on the board.

     This used to CREATE a therapist, which is no longer anybody's to do at a
     clinic — who joins a clinic is decided once, in the operator's approval
     queue. So it picks from the people already approved into this clinic and
     currently hidden from the board. Adding someone genuinely new is a request
     in Facility Admin, and the copy says so rather than leaving a dead end. */
  function addProviderModal(user, done) {
    const hidden = therapists().filter((t) => calHidden.has(t.id));
    const body = hidden.length
      ? `<div class="pt-pick">${hidden.map((t) => `
          <button type="button" class="pt-pick-row" data-pick-pt="${t.id}">
            <span class="ta-avatar">${esc(initials(t.name))}</span>
            <span class="ta-main"><span class="ta-name">${esc(t.name)}</span>
              <span class="ta-email">${esc(roleLabel(t))}${t.license && t.license.number ? ` · ${esc(t.license.number)}` : " · no licence on file"}</span></span>
          </button>`).join("")}</div>`
      : `<div class="empty-state" style="padding:18px">Everyone in this clinic is already on the board. To bring in someone new, use <b>Request to add someone</b> in Facility Admin — the operator approves them into this clinic and they appear here.</div>`;
    const m = showModal(`
<h2>Add a PT to the board</h2>
<p style="font-size:12.5px; color:var(--muted); margin-top:0">Shows a column for someone already approved into this clinic. ${hidden.length ? "Pick who to show." : ""}</p>
${body}
<div class="modal-actions">
  <button class="btn" id="ptCancel">${hidden.length ? "Cancel" : "Close"}</button>
</div>`);
    m.querySelector("#ptCancel").addEventListener("click", closeModal);
    m.querySelectorAll("[data-pick-pt]").forEach((b) =>
      b.addEventListener("click", () => {
        calHidden.delete(b.dataset.pickPt);
        closeModal();
        if (done) done(); else render();
      }));
  }

  const shiftDay = (iso, n) => {
    const d = new Date(iso + "T00:00:00");
    d.setDate(d.getDate() + n);
    return localIso(d);
  };

  function bookingModal(user, slot, therId) {
    const pats = S.patients().slice().sort((a, b) => (a.lastName < b.lastName ? -1 : 1));
    if (!pats.length) return alertBanner("No patients on file yet — register one in Intake first.");
    const m = showModal(`
<h2>Book visit — ${fmtDT(slot)}</h2>
<div class="field"><label>Patient</label><select id="bkPat">
  ${pats.map((p) => `<option value="${p.id}">${esc(S.patientName(p))}</option>`).join("")}
</select></div>
<div class="field"><label>Therapist</label><select id="bkTher">
  ${therapists().map((t) => `<option value="${t.id}" ${t.id === therId ? "selected" : ""}>${esc(t.name)}</option>`).join("")}
</select></div>
<div class="field"><label>Note (optional)</label><input id="bkNote" placeholder="e.g. Visit 5, re-eval" /></div>
<p style="font-size:12px; color:var(--muted)">Reminders will be scheduled automatically (3 days before + morning of). Booked by ${esc(user.name)} — recorded.</p>
<div class="error" id="bkErr"></div>
<div class="modal-actions">
  <button class="btn" id="bkCancel">Cancel</button>
  <button class="btn primary" id="bkOk">Book visit</button>
</div>`);
    m.querySelector("#bkCancel").addEventListener("click", closeModal);
    m.querySelector("#bkOk").addEventListener("click", () => {
      const res = S.bookAppointment({
        patientId: m.querySelector("#bkPat").value,
        therapistId: m.querySelector("#bkTher").value,
        start: slot, note: m.querySelector("#bkNote").value,
      }, user);
      if (res.error) { m.querySelector("#bkErr").textContent = res.error; return; }
      closeModal();
      showToast("Visit booked.", { tone: "good" });
      render();
    });
  }

  function apptModal(user, apptId) {
    const a = S.appointments().find((x) => x.id === apptId);
    if (!a) return;
    const p = S.getPatient(a.patientId);
    const curStatus = a.status || "booked";
    const meta = APPT_STATUS_META[curStatus] || { label: curStatus, chip: "muted" };
    const canEdit = S.canEditSchedule(user);
    const gcal = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent("PT visit — " + S.patientName(p))}&dates=${gcalTime(a.start)}/${gcalTime(new Date(new Date(a.start).getTime() + a.minutes * 60000).toISOString())}`;
    const m = showModal(`
<h2>${esc(S.patientNameWithPreferred(p))} — ${fmtDT(a.start)}</h2>
<table class="list"><tbody>
  <tr><td style="color:var(--muted)">Status</td><td><span class="chip ${meta.chip}">${esc(meta.label)}</span></td></tr>
  <tr><td style="color:var(--muted)">Therapist</td><td>${esc((S.getUser(a.therapistId) || {}).name || "—")}</td></tr>
  <tr><td style="color:var(--muted)">Note</td><td>${esc(a.note || "—")}</td></tr>
  <tr><td style="color:var(--muted)">Booked by</td><td>${esc((S.getUser(a.createdBy) || {}).name || "—")} · ${fmtDT(a.createdAt)}</td></tr>
</tbody></table>
${canEdit ? `<div class="appt-st-bar">
  <span class="fglabel">Visit status</span>
  <div class="fchips">
    ${["booked", "arrived", "completed", "no-show"].map((st) => `<button class="fchip ${curStatus === st ? "on" : ""}" type="button" data-appt-st="${st}">${esc(APPT_STATUS_META[st].label)}</button>`).join("")}
  </div>
</div>` : ""}
<h3 style="margin-top:10px">Change history</h3>
<table class="list"><tbody>${a.history.map((h) => `<tr><td>${esc(h.action)}</td><td>${esc((S.getUser(h.userId) || {}).name || "—")}</td><td class="num">${fmtDT(h.time)}</td></tr>`).join("")}</tbody></table>
<h3 style="margin-top:10px">Reminders</h3>
<table class="list"><tbody>${a.reminders.map((r) => `<tr><td class="num">${fmtDT(r.when)}</td><td>${esc(channelLabel(r.method))}</td><td><span class="chip info">${esc(r.status)}</span></td></tr>`).join("") || "<tr><td>None</td></tr>"}</tbody></table>
<div class="modal-actions">
  <a class="btn small" href="${gcal}" target="_blank" rel="noopener">Add to Google Calendar</a>
  <a class="btn small" href="#/patient/${p.id}" id="apChart">Open chart</a>
  ${canEdit
    ? `<button class="btn small danger" id="apCancel">Cancel visit</button>`
    : `<button class="btn small primary" id="apRequest">Request a change</button>`}
  <button class="btn small" id="apClose">Close</button>
</div>`);
    m.querySelector("#apClose").addEventListener("click", closeModal);
    m.querySelector("#apChart").addEventListener("click", closeModal);
    m.querySelectorAll("[data-appt-st]").forEach((b) => b.addEventListener("click", () => {
      const next = b.dataset.apptSt;
      const res = S.setAppointmentStatus(a.id, next, user);
      if (res.error) return alertBanner(res.error);
      closeModal();
      showToast(`Visit marked ${APPT_STATUS_META[next].label.toLowerCase()}.`, { tone: next === "no-show" ? "warn" : "good" });
      render();
    }));
    const cancel = m.querySelector("#apCancel");
    if (cancel) cancel.addEventListener("click", () => {
      const res = S.cancelAppointment(a.id, user);
      if (res.error) return alertBanner(res.error);
      closeModal();
      showToast("Visit cancelled.");
      render();
    });
    const ask = m.querySelector("#apRequest");
    if (ask) ask.addEventListener("click", () => {
      closeModal();
      scheduleRequestModal(user, { kind: "move", apptId: a.id, date: localIso(new Date(a.start)), time: hhmm(a.start) }, render);
    });
  }

  /* ---------- schedule change requests ----------
     A therapist sees the whole calendar but can't change it; they ask, and
     the admin or front desk answers. See store.requestScheduleChange. */
  const hhmm = (iso) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const fmtHhmm = (t) => (t ? fmtTime(new Date(`2000-01-01T${t}`).toISOString()) : "");
  const REQUEST_KIND_LABEL = { book: "Book a visit", move: "Move a visit", cancel: "Cancel a visit", other: "Something else — time off, a change to my hours" };

  /** One line saying what a request asks for. `bare` drops the leading capital
      so it can follow "Asks to …". */
  function requestSummary(r, bare) {
    const appt = r.apptId ? S.appointments().find((a) => a.id === r.apptId) : null;
    const pname = (pid) => S.patientCallName(S.getPatient(pid)) || "a patient";
    const when = `${r.date ? fmtDate(r.date + "T12:00:00") : ""}${r.time ? ` at ${fmtHhmm(r.time)}` : ""}`;
    const withWho = r.therapistId && r.therapistId !== r.requestedBy ? ` with ${(S.getUser(r.therapistId) || {}).name || "another PT"}` : "";
    const text = r.kind === "book" ? `book ${pname(r.patientId)}${withWho} on ${when}`
      : r.kind === "move" ? `move ${appt ? `${pname(appt.patientId)}'s visit on ${fmtDT(appt.start)}` : "a visit"} to ${when}`
      : r.kind === "cancel" ? `cancel ${appt ? `${pname(appt.patientId)}'s visit on ${fmtDT(appt.start)}` : "a visit"}`
      : `${when ? `${when}: ` : ""}${r.note}`;
    return bare ? text : text.charAt(0).toUpperCase() + text.slice(1);
  }

  function scheduleRequestModal(user, preset, done) {
    const pre = preset || {};
    const pats = S.patients().slice().sort((a, b) => (a.lastName < b.lastName ? -1 : 1));
    const now = new Date().toISOString();
    // visits that can be moved or cancelled: your own upcoming ones, plus the one clicked
    const visits = S.appointments()
      .filter((a) => a.status === "booked" && a.start >= now && (a.therapistId === user.id || a.id === pre.apptId))
      .sort((a, b) => (a.start < b.start ? -1 : 1));
    const timeOpts = (date, sel) => {
      const slots = date ? S.slotsForDay(date) : [];
      return slots.length
        ? slots.map((sl) => `<option value="${hhmm(sl)}" ${hhmm(sl) === sel ? "selected" : ""}>${fmtTime(sl)}</option>`).join("")
        : `<option value="">Closed this day</option>`;
    };
    const m = showModal(`
<h2>Request a schedule change</h2>
<p class="hint" style="margin-top:0">Goes to the admin and front desk. You'll see their answer under <b>My requests</b> on the calendar.</p>
<div class="field"><label for="rqKind">What do you need?</label><select id="rqKind">
  ${Object.entries(REQUEST_KIND_LABEL).map(([k, l]) => `<option value="${k}" ${k === (pre.kind || "book") ? "selected" : ""}>${l}</option>`).join("")}
</select></div>
<div class="field" data-rq="visit"><label for="rqAppt">Which visit</label><select id="rqAppt">
  ${visits.length ? visits.map((a) => `<option value="${a.id}" ${a.id === pre.apptId ? "selected" : ""}>${fmtDT(a.start)} · ${esc(S.patientCallName(S.getPatient(a.patientId)))}</option>`).join("") : `<option value="">You have no upcoming visits</option>`}
</select></div>
<div class="field" data-rq="patient"><label for="rqPat">Patient</label><select id="rqPat">
  ${pats.map((p) => `<option value="${p.id}" ${p.id === pre.patientId ? "selected" : ""}>${esc(S.patientName(p))}</option>`).join("")}
</select></div>
<div class="field" data-rq="ther"><label for="rqTher">With</label><select id="rqTher">
  ${therapists().map((t) => `<option value="${t.id}" ${t.id === (pre.therapistId || user.id) ? "selected" : ""}>${esc(t.name)}</option>`).join("")}
</select></div>
<div class="rq-when" data-rq="when">
  <div class="field"><label for="rqDate"><span data-rq-datelabel>Date</span></label><input type="date" id="rqDate" value="${esc(pre.date || todayIso())}" /></div>
  <div class="field" data-rq="time"><label for="rqTime">Time</label><select id="rqTime">${timeOpts(pre.date || todayIso(), pre.time)}</select></div>
</div>
<div class="field"><label for="rqNote">Details <span class="hint" data-rq-optional>(optional)</span></label>
  <textarea id="rqNote" rows="2" placeholder="e.g. Patient asked for an earlier slot"></textarea></div>
<div class="error" id="rqErr"></div>
<div class="modal-actions">
  <button class="btn" id="rqCancel" type="button">Cancel</button>
  <button class="btn primary" id="rqSend" type="button">Send request</button>
</div>`);
    const $ = (sel) => m.querySelector(sel);
    const sync = () => {
      const k = $("#rqKind").value;
      m.querySelector('[data-rq="visit"]').hidden = !(k === "move" || k === "cancel");
      m.querySelector('[data-rq="patient"]').hidden = k !== "book";
      m.querySelector('[data-rq="ther"]').hidden = k !== "book";
      m.querySelector('[data-rq="when"]').hidden = k === "cancel";
      m.querySelector('[data-rq="time"]').hidden = k === "other";
      m.querySelector("[data-rq-datelabel]").textContent = k === "move" ? "New date" : "Date";
      m.querySelector("[data-rq-optional]").hidden = k === "other";
      $("#rqNote").placeholder = k === "other" ? "e.g. Seminar that afternoon — keep me free from 1 PM"
        : k === "cancel" ? "e.g. Patient is travelling that week" : "e.g. Patient asked for an earlier slot";
    };
    sync();
    $("#rqKind").addEventListener("change", sync);
    $("#rqDate").addEventListener("change", () => { $("#rqTime").innerHTML = timeOpts($("#rqDate").value, $("#rqTime").value); });
    $("#rqCancel").addEventListener("click", closeModal);
    $("#rqSend").addEventListener("click", () => {
      const res = S.requestScheduleChange({
        kind: $("#rqKind").value, apptId: $("#rqAppt").value, patientId: $("#rqPat").value, therapistId: $("#rqTher").value,
        date: $("#rqDate").value, time: $("#rqTime").value, note: $("#rqNote").value,
      }, user);
      if (res.error) { $("#rqErr").textContent = res.error; return; }
      closeModal();
      if (done) done(); else render();
    });
  }

  /* Pending requests for whoever runs the schedule (answer them here), or the
     sender's own requests and their answers for everyone else. */
  function scheduleRequestsCard(user) {
    const canEdit = S.canEditSchedule(user);
    const all = S.scheduleRequests();
    const statusChip = (r) => `<span class="chip ${r.status === "approved" ? "good" : r.status === "declined" ? "bad" : r.status === "pending" ? "warn" : "muted"}">${esc(r.status)}</span>`;
    const by = (id) => esc((S.getUser(id) || {}).name || "—");
    const row = (r, actions) => `
      <div class="rq-row" data-rqid="${r.id}">
        <div class="rq-main">
          <b>${canEdit ? `${by(r.requestedBy)} — ` : ""}${esc(requestSummary(r))}</b>
          <small>${r.note && r.kind !== "other" ? `“${esc(r.note)}” · ` : ""}sent ${fmtDT(r.createdAt)}${r.resolvedBy ? ` · ${esc(r.status)} by ${by(r.resolvedBy)}` : ""}${r.response ? ` — “${esc(r.response)}”` : ""}</small>
        </div>
        <div class="rq-actions">${actions}</div>
      </div>`;
    if (canEdit) {
      const pending = all.filter((r) => r.status === "pending");
      const answered = all.filter((r) => r.status !== "pending").slice(0, 10);
      if (!pending.length && !answered.length) return "";
      const approveLabel = { book: "Book it", move: "Move it", cancel: "Cancel visit", other: "Approve" };
      return `<div class="card rq-card" id="calRequests">
        <h2>Change requests ${pending.length ? `<span class="chip warn">${pending.length} waiting</span>` : ""}</h2>
        ${pending.length ? pending.map((r) => row(r, `
          <button class="btn small primary" data-rq-approve="${r.id}" type="button">${approveLabel[r.kind]}</button>
          <button class="btn small" data-rq-decline="${r.id}" type="button">Decline</button>`)).join("")
          : `<div class="empty-state">No requests waiting.</div>`}
        ${answered.length ? `<details class="rq-older"><summary>Answered recently (${answered.length})</summary>
          ${answered.map((r) => row(r, statusChip(r))).join("")}</details>` : ""}
      </div>`;
    }
    const mine = all.filter((r) => r.requestedBy === user.id).slice(0, 10);
    return `<div class="card rq-card" id="calRequests">
      <h2>My requests</h2>
      ${mine.length ? mine.map((r) => row(r, `${statusChip(r)}${r.status === "pending" ? ` <button class="btn-link" data-rq-withdraw="${r.id}" type="button">Withdraw</button>` : ""}`)).join("")
        : `<div class="empty-state">Nothing requested yet. Click a free slot, a visit, or <b>Request a change</b>.</div>`}
    </div>`;
  }

  function bindScheduleRequests(user, redraw) {
    document.querySelectorAll("[data-rq-withdraw]").forEach((b) => b.addEventListener("click", () => {
      const res = S.withdrawScheduleRequest(b.dataset.rqWithdraw, user);
      if (res.error) return alertBanner(res.error);
      redraw();
    }));
    document.querySelectorAll("[data-rq-approve]").forEach((b) => b.addEventListener("click", () => {
      const res = S.resolveScheduleRequest(b.dataset.rqApprove, "approved", user);
      if (res.error) return alertBanner(`Couldn't approve: ${res.error}`);
      redraw();
    }));
    document.querySelectorAll("[data-rq-decline]").forEach((b) => b.addEventListener("click", () => {
      const m = showModal(`
<h2>Decline this request?</h2>
<p style="font-size:13px">${esc(requestSummary(S.scheduleRequests().find((r) => r.id === b.dataset.rqDecline) || {}))}</p>
<div class="field"><label for="rqReason">Reason <span class="hint">(shown to them)</span></label>
  <input id="rqReason" placeholder="e.g. Fully booked — try Thursday" /></div>
<div class="modal-actions">
  <button class="btn" id="rqKeep" type="button">Back</button>
  <button class="btn danger" id="rqNo" type="button">Decline</button>
</div>`);
      m.querySelector("#rqKeep").addEventListener("click", closeModal);
      m.querySelector("#rqNo").addEventListener("click", () => {
        S.resolveScheduleRequest(b.dataset.rqDecline, "declined", user, { response: m.querySelector("#rqReason").value });
        closeModal();
        redraw();
      });
    }));
  }

  const gcalTime = (iso) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

  /* Print what is on the board, not everything.
     This read `calTherapist`, a variable removed when the therapist dropdown
     became the per-column chips in e92d02f. app.js runs under "use strict", so
     reading it threw a ReferenceError and the button did nothing at all — no
     print dialog, no message. Reading `calHidden` instead both fixes it and
     makes the printout match the filtered board the user is looking at. */
  function printSchedule(user) {
    const shown = therapists().filter((t) => !calHidden.has(t.id));
    const ths = shown.length ? shown : therapists(); // never print a blank page
    const scope = calHidden.size && shown.length
      ? " — " + ths.map((t) => t.name).join(", ")
      : " — all therapists";
    const appts = S.apptsOn(calDate).sort((a, b) => (a.start < b.start ? -1 : 1));
    const html = `
<h1>${esc(S.currentClinicName())}</h1>
<div class="print-muted">Schedule for ${fmtDate(calDate + "T00:00:00")}${esc(scope)} · printed ${fmtDT(new Date().toISOString())} by ${esc(user.name)}</div>
${ths.map((t) => {
      const mine = appts.filter((a) => a.therapistId === t.id);
      return `<h2>${esc(t.name)}</h2>
      ${mine.length ? `<table><tr><th>Time</th><th>Patient</th><th>Phone</th><th>Note</th><th>Booked by</th></tr>
        ${mine.map((a) => {
        const p = S.getPatient(a.patientId);
        return `<tr><td>${fmtTime(a.start)}</td><td>${esc(S.patientNameWithPreferred(p))}</td><td>${esc(p ? p.phone : "")}</td><td>${esc(a.note || "")}</td><td>${esc((S.getUser(a.createdBy) || {}).name || "")}</td></tr>`;
      }).join("")}</table>` : `<p class="print-muted">No visits.</p>`}`;
    }).join("")}`;
    S.audit(user.id, "schedule-printed", calDate);
    printHTML(html);
  }

  /* ================= PRIVACY ================= */

  // Maps each audit action to a human phrase, a category tone (drives the badge
  // colour) and a glyph, so the activity log reads like a feed instead of a
  // spreadsheet of raw event codes.
  const AUDIT_META = {
    login: { emoji: "🔓", label: "signed in", tone: "tone-auth" },
    "login-offline": { emoji: "📴", label: "signed in (offline)", tone: "tone-auth" },
    "login-denied": { emoji: "⛔", label: "sign-in denied", tone: "tone-danger" },
    logout: { emoji: "🔒", label: "signed out", tone: "tone-auth" },
    "password-changed": { emoji: "🔑", label: "changed a password", tone: "tone-auth" },
    "doc-created": { emoji: "📝", label: "started a document", tone: "tone-doc" },
    "doc-signed": { emoji: "✒️", label: "signed a document", tone: "tone-doc" },
    "doc-amended": { emoji: "✏️", label: "amended a document", tone: "tone-doc" },
    "doc-imported": { emoji: "📥", label: "imported a document", tone: "tone-doc" },
    "doc-discarded": { emoji: "🗑", label: "discarded an empty draft", tone: "tone-doc" },
    "chart-printed": { emoji: "🖨", label: "printed a chart", tone: "tone-doc" },
    "attendance-printed": { emoji: "🖨", label: "printed an attendance record", tone: "tone-doc" },
    "doctor-order-logged": { emoji: "📋", label: "logged a doctor's order", tone: "tone-patient" },
    "doctor-note-logged": { emoji: "📋", label: "logged a doctor's note", tone: "tone-patient" },
    "doctor-order-actioned": { emoji: "✅", label: "actioned a doctor's order", tone: "tone-patient" },
    "doctor-entry-removed": { emoji: "🗑", label: "removed a doctor's entry", tone: "tone-patient" },
    "schedule-printed": { emoji: "🖨", label: "printed the schedule", tone: "tone-doc" },
    "schedule-requested": { emoji: "🗓", label: "requested a schedule change", tone: "tone-sched" },
    "schedule-request-withdrawn": { emoji: "↩️", label: "withdrew a schedule request", tone: "tone-sched" },
    "schedule-request-approved": { emoji: "✅", label: "approved a schedule request", tone: "tone-sched" },
    "schedule-request-declined": { emoji: "🚫", label: "declined a schedule request", tone: "tone-sched" },
    "ai-chart-review": { emoji: "✦", label: "ran an AI chart review", tone: "tone-ai" },
    "transcript-refined": { emoji: "✦", label: "cleaned up a transcript", tone: "tone-ai" },
    "insights-generated": { emoji: "✦", label: "generated insights", tone: "tone-ai" },
    "pdf-import-applied": { emoji: "📄", label: "applied a scanned import", tone: "tone-ai" },
    "assistant-query": { emoji: "💬", label: "asked the assistant", tone: "tone-ai" },
    "patient-created": { emoji: "🩺", label: "added a patient", tone: "tone-patient" },
    "patient-updated": { emoji: "🩺", label: "updated a patient", tone: "tone-patient" },
    "attachment-added": { emoji: "📎", label: "added an attachment", tone: "tone-patient" },
    "file-uploaded": { emoji: "📎", label: "uploaded a file", tone: "tone-patient" },
    "appointment-created": { emoji: "📅", label: "booked an appointment", tone: "tone-sched" },
    "appointment-cancelled": { emoji: "🚫", label: "cancelled an appointment", tone: "tone-sched" },
    "appointment-series": { emoji: "📅", label: "scheduled a series", tone: "tone-sched" },
    "reminder-sent": { emoji: "🔔", label: "sent a reminder", tone: "tone-sched" },
    "user-created": { emoji: "🪪", label: "created an account", tone: "tone-admin" },
    "user-updated": { emoji: "🪪", label: "updated an account", tone: "tone-admin" },
    "user-deleted": { emoji: "🪪", label: "removed an account", tone: "tone-admin" },
    "settings-updated": { emoji: "⚙️", label: "updated facility settings", tone: "tone-admin" },
    "access-requested": { emoji: "✋", label: "requested access", tone: "tone-admin" },
    "access-approved": { emoji: "✅", label: "approved an access request", tone: "tone-admin" },
    "access-declined": { emoji: "✖️", label: "declined an access request", tone: "tone-admin" },
    "data-exported": { emoji: "💾", label: "exported a backup", tone: "tone-security" },
    "audio-purged": { emoji: "🎤", label: "purged session audio", tone: "tone-security" },
    "audio-deleted": { emoji: "🎤", label: "deleted session audio", tone: "tone-security" },
    "audio-consent-granted": { emoji: "🎤", label: "recorded audio consent", tone: "tone-security" },
    "audio-consent-revoked": { emoji: "🎤", label: "revoked audio consent", tone: "tone-security" },
    "sync-conflict": { emoji: "🔀", label: "resolved a sync conflict", tone: "tone-security" },
  };
  const auditMeta = (a) => AUDIT_META[a] || { emoji: "•", label: String(a || "activity").replace(/-/g, " "), tone: "tone-default" };

  function auditDayLabel(key) {
    if (!key || key === "unknown") return "Earlier";
    const y = new Date(); y.setDate(y.getDate() - 1);
    if (key === todayIso()) return "Today";
    if (key === localIso(y)) return "Yesterday";
    return fmtDate(key);
  }

  // Each audit tone rolls up to a filterable category chip in the activity log.
  const TONE_CAT = {
    "tone-auth": "auth", "tone-doc": "doc", "tone-ai": "ai", "tone-patient": "patient",
    "tone-sched": "sched", "tone-admin": "admin", "tone-security": "security", "tone-danger": "security",
  };
  const AUDIT_CAT_FILTERS = [
    { key: "all", label: "All" },
    { key: "auth", label: "Sign-ins" },
    { key: "doc", label: "Documents" },
    { key: "ai", label: "AI" },
    { key: "patient", label: "Patients" },
    { key: "sched", label: "Scheduling" },
    { key: "admin", label: "Admin" },
    { key: "security", label: "Security" },
  ];

  // The collapsed "how it works" accordion: each protection topic behind its own
  // disclosure so the page leads with the activity log instead of a wall of text.
  //
  // This copy is a plain description of where the records go, not marketing and
  // not legal advice — the regulatory conversation is had with the clinic
  // directly rather than through this panel. What it owes the reader is an
  // accurate list of which processors touch their health
  // data and where. So it names them, and it names the regions, rather than
  // reaching for a comforting absolute.
  //
  // Two claims were removed rather than softened, because they were false:
  // "never a third-party cloud" (Google is a third party, and the whole stack
  // runs there) and "PHI kept in-region" (Gemini 3.x is served from Vertex's
  // GLOBAL endpoint, and Speech-to-Text and the database sit in a US region by
  // default). A prospect's IT person would have found both in an afternoon.
  //
  // The regions are read from /api/ai-status at runtime instead of written into
  // the copy, so redeploying to an Asia region updates the page rather than
  // making it lie. See server.js GEMINI_LOCATION / STT_LOCATION.
  function privacyInfoAccordion(geminiOn) {
    const ai = (window.TheraSync && window.TheraSync.ai) || {};
    const sttLoc = (ai.stt && ai.stt.location) || "us-central1";
    const geminiLoc = (String(ai.engine || "").match(/·\s*([^)]+)\)/) || [])[1] || "global";
    const where = (loc) => loc === "global"
      ? "Google's <b>global</b> Vertex endpoint (Google routes the request; it is not pinned to one country)"
      : `Google's <b>${esc(loc)}</b> region`;

    const items = [
      { emoji: "🔐", title: "Where your data lives & your controls", body: `
        <p>TheraChart runs on <b>Google Cloud under a data protection agreement we have signed and hold</b>, covering every service your records touch — Cloud Run, Cloud SQL, Speech-to-Text and Vertex AI. It binds Google as a processor: how your patients' data may be handled, and what it may never be used for. You are not asked to negotiate it, and it is in place before your first patient is entered.</p>
        <p>Your clinic's records are <b>not</b> in one pile with everyone else's. Every record carries the clinic it belongs to, and every read is filtered by the signed-in user's clinic <b>on the server</b> — not hidden in the screen, where a determined browser could go round it. No account can reach another clinic's charts, including ours.</p>
        <p>Records are kept in an <b>encrypted managed database</b> (Cloud SQL for PostgreSQL). Encrypted in transit and at rest, backed up by Google, and reachable only by this application — never over the open internet.</p>
        <p><b>Where, exactly.</b> Unless your clinic chose otherwise at setup, the application and database run in a <b>United States</b> region, which means your records leave the Philippines to be stored and processed. A closer region (Singapore or Jakarta) can be chosen at deployment — ask your administrator which one you are on.</p>
        <p><b>Whose records they are.</b> Your clinic's. We hold them for you and act on your instructions; Google holds them for us under the agreement above. No account outside your clinic can open them, including ours.</p>
        <p style="margin-bottom:0">You stay in control: <b>Export backup</b> takes the whole record set with you in an open format, and <b>Erase all data</b> removes it. Neither needs our permission — there is no lock-in.</p>` },
      ...(!dictationOn() ? [] : [{ emoji: "🎤", title: "Voice dictation", body: `
        <p>When you dictate, the audio streams to <b>Google Cloud Speech-to-Text</b> in ${where(sttLoc)}, which turns it into text and sends it straight back. It is a paid Google Cloud service under the agreement above — <b>not</b> a free consumer speech service, and not a phone's built-in dictation.</p>
        <p><b>By default the audio is held only in memory and discarded</b> the moment it is transcribed. Only the transcript is saved to the chart.</p>
        <p style="margin-bottom:0"><b>Optional session-audio review.</b> A clinic can turn on a feature — <b>off by default</b> — that briefly keeps dictation audio <b>for patients who have consented</b>, so a clinician can replay it to check the transcript. Kept audio is <b>deleted the moment the note is signed</b>, or after the clinic's retention window, whichever comes first. The patient's consent is recorded in their chart.</p>` }]),
      { emoji: "✦", title: `AI cleanup & insights${geminiOn ? " (Gemini)" : ""}`, body: geminiOn
        ? `<p>When you press <b>✦ Review &amp; clean up</b>, ask for <b>insights</b>, or use the <b>patient assistant</b>, the note's <b>text</b> — never the audio — is sent to <b>Google Gemini on Vertex AI</b>, served from ${where(geminiLoc)}. <b>Importing a scanned PDF</b> of past visits sends that document the same way.</p>
        <p>That text can include the patient's name and clinical detail, so treat it as what it is: <b>health information leaving your clinic's region for processing</b>. Google's Vertex AI service terms state that customer prompts and responses are <b>not used to train Google's models</b> and are not sold. Your administrator should keep a copy of those terms with your clinic's records of processing.</p>
        <p style="margin-bottom:0">The AI only ever suggests. Every result is shown for your review, and <b>nothing enters the chart until a licensed clinician approves and signs it</b>.</p>`
        /* This branch used to promise "a built-in reviewer right on this
           device", which was true when a keyword pass stood in for the model.
           It no longer does, and a privacy page that describes a feature the
           installation does not have is the worst place in the product to be
           out of date. The honest version is the short one: nothing is sent
           anywhere, because none of it runs. */
        : `<p>This installation has <b>no AI connected</b>, so <b>no clinical text leaves the clinic</b> for AI processing at all — there is nothing to send and nothing to disclose.</p>
        <p>It also means the AI features are switched off rather than approximated: <b>✦ Review &amp; clean up</b>, <b>insights</b>, the <b>patient assistant</b> and <b>scanned-PDF import</b> are unavailable. Dictation, the body map, measurements and signing all work normally, and the note is written the usual way.</p>
        <p style="margin-bottom:0">A clinic can connect <b>Google Gemini on Vertex AI</b> to turn those on. That would send note text out for processing, and this page would then say so, in detail. Either way, a licensed clinician reviews and signs everything.</p>` },
      { emoji: "🛡", title: "Who can see what", body: `
        <ul style="margin:0; padding-left:18px; line-height:1.9">
          <li>Everyone signs in with their own account and sees only what their role needs (therapist / front desk / admin)</li>
          <li>Expired licenses and voided accounts lose access automatically</li>
          <li>Signed documents lock — later changes need a signed, authorised amendment, and the original stays readable</li>
          <li>Every notable action is recorded in the activity log below, including who read what</li>
        </ul>` },
    ];
    return `<div class="info-acc">${items.map((it) => `
      <details class="info-acc-item">
        <summary><span class="info-acc-ico">${it.emoji}</span><span class="info-acc-title">${it.title}</span><span class="info-acc-chev">›</span></summary>
        <div class="info-acc-body">${it.body}</div>
      </details>`).join("")}</div>`;
  }

  // Activity-log date window: defaults to today, pageable by day / week / month.
  let auditRange = "day";
  let auditDate = todayIso();      // anchor day (YYYY-MM-DD) inside the window

  function auditWindow() {
    const anchor = new Date(auditDate + "T00:00:00");
    if (auditRange === "week") {
      const dow = (anchor.getDay() + 6) % 7;               // Monday = 0
      const s = new Date(anchor); s.setDate(s.getDate() - dow);
      const e = new Date(s); e.setDate(e.getDate() + 6);
      return { from: localIso(s), to: localIso(e), label: `Week of ${fmtDate(localIso(s) + "T12:00:00")}` };
    }
    if (auditRange === "month") {
      const s = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      const e = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
      return { from: localIso(s), to: localIso(e), label: anchor.toLocaleDateString([], { month: "long", year: "numeric" }) };
    }
    return { from: auditDate, to: auditDate, label: auditDayLabel(auditDate) };
  }

  function shiftAudit(dir) {
    const anchor = new Date(auditDate + "T00:00:00");
    if (auditRange === "week") anchor.setDate(anchor.getDate() + dir * 7);
    else if (auditRange === "month") anchor.setMonth(anchor.getMonth() + dir);
    else anchor.setDate(anchor.getDate() + dir);
    auditDate = localIso(anchor);
  }

  function privacyView(user) {
    const win = auditWindow();
    const log = S.auditLog().slice().reverse().filter((e) => {
      const d = e.time ? localIso(new Date(e.time)) : "unknown";
      return d >= win.from && d <= win.to;
    });
    const atToday = win.to >= todayIso();
    const geminiOn = window.TheraSync && window.TheraSync.refine === "gemini";

    // group the feed by calendar day (already newest-first)
    const groups = [];
    const byDay = new Map();
    for (const e of log) {
      const key = e.time ? localIso(new Date(e.time)) : "unknown";
      if (!byDay.has(key)) { const arr = []; byDay.set(key, arr); groups.push({ key, events: arr }); }
      byDay.get(key).push(e);
    }
    const feedRow = (e, dayLabel) => {
      const m = auditMeta(e.action);
      const actor = (S.getUser(e.userId) || {}).name || e.userId || "System";
      const cat = TONE_CAT[m.tone] || "other";
      // day label + full date fold into the search text so typing "today" or a
      // date filters just like the day-group headers read.
      const search = `${actor} ${m.label} ${e.action} ${e.detail || ""} ${dayLabel} ${e.time ? fmtDT(e.time) : ""}`.toLowerCase();
      return `<div class="feed-row" data-search="${esc(search)}" data-cat="${cat}">
        <div class="feed-ico ${m.tone}" title="${esc(e.action)}">${m.emoji}</div>
        <div class="feed-main">
          <div class="feed-line"><b>${esc(actor)}</b> <span class="feed-action">${esc(m.label)}</span></div>
          ${e.detail ? `<div class="feed-detail">${esc(e.detail)}</div>` : ""}
        </div>
        <div class="feed-time" title="${esc(fmtDT(e.time))}">${e.time ? esc(fmtTime(e.time)) : ""}</div>
      </div>`;
    };

    return `
<div class="page-head">
  <div><h1>Privacy &amp; Security</h1><div class="sub">Your clinic's activity log, plus how TheraChart keeps information safe</div></div>
  <div class="page-head-actions">
    ${user.role === "admin" ? `
    <button class="btn small" id="exportDataBtn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>Export backup</button>
    <button class="btn small danger" id="wipeBtn">Erase all data</button>` : ""}
  </div>
</div>

${privacyInfoAccordion(geminiOn)}

<div class="card activity-card">
  <div class="activity-head">
    <div><h2 style="margin:0">Activity log</h2><div class="activity-sub">Newest first · showing <b>${esc(win.label)}</b></div></div>
    <div class="activity-tools">
      <input id="logSearch" type="search" aria-label="Filter the activity log" placeholder="Filter within this range…" autocomplete="off" />
      <span class="chip muted" id="logCount">${log.length} events</span>
    </div>
  </div>
  <div class="activity-datenav">
    <div class="datenav-left">
      <button class="btn small dn-arrow" id="auditPrev" title="Previous ${auditRange}" aria-label="Previous ${auditRange}">‹</button>
      <button class="btn small dn-arrow" id="auditNext" title="Next ${auditRange}" aria-label="Next ${auditRange}" ${atToday ? "disabled" : ""}>›</button>
      <button class="btn small" id="auditToday" ${auditRange === "day" && auditDate === todayIso() ? "disabled" : ""}>Today</button>
      <span class="datenav-label">${esc(win.label)}</span>
    </div>
    <div class="rangeseg" id="auditRangeSeg">
      ${["day", "week", "month"].map((r) => `<button class="segbtn ${auditRange === r ? "on" : ""}" data-range="${r}">${r[0].toUpperCase() + r.slice(1)}</button>`).join("")}
    </div>
  </div>
  <div class="activity-catbar" id="activityCatbar">
    ${AUDIT_CAT_FILTERS.map((c) => `<button class="catchip ${c.key === "all" ? "on" : ""}" data-cat="${c.key}">${c.label}</button>`).join("")}
  </div>
  <div class="activity-feed" id="activityFeed">
    ${groups.map((g) => `
      <div class="feed-day">
        <div class="feed-day-label">${esc(auditDayLabel(g.key))}<span>${g.events.length}</span></div>
        <div class="feed-day-rows">${g.events.map((e) => feedRow(e, auditDayLabel(g.key))).join("")}</div>
      </div>`).join("") || `<div class="empty-state">No events recorded yet.</div>`}
    <div class="feed-empty" id="feedEmpty" hidden><div class="empty-state">No events match your filter.</div></div>
  </div>
</div>`;
  }

  function bindPrivacy(user) {
    // Export and Erase render for admins only, so every binding here has to
    // tolerate a missing element rather than throwing and taking the rest of
    // the page's handlers — audit paging, filtering — down with it.
    const onId = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
    onId("exportDataBtn", "click", () => {
      const blob = new Blob([S.exportAll()], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `therachart-backup-${todayIso()}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      S.audit(user.id, "data-exported", "full backup");
    });
    /* Erase is the most destructive control in the product and it used to sit
       one click from Export, available to every role, describing itself as a
       device-local action. It is not: S.wipeAll() reseeds the whole store and
       the next sync pushes that to the clinic server, so one front-desk click
       destroyed every clinic's records for everyone. Now: admin only (the
       button isn't rendered otherwise), honest about the blast radius, and it
       takes a typed confirmation rather than a second click in the same spot. */
    onId("wipeBtn", "click", () => {
      const m = showModal(`<h2>Erase all data?</h2>
        <p style="font-size:13.5px">This permanently deletes <b>every patient, document, and schedule</b> and restores the demo seed data.</p>
        <p style="font-size:13.5px; color:var(--danger)"><b>This is not limited to this device.</b> The change syncs to the clinic server, so it removes the records for everyone, on every device. It cannot be undone — export a backup first if you might want the data back.</p>
        <div class="field"><label>Type ERASE to confirm</label><input id="wConfirm" autocomplete="off" placeholder="ERASE" /></div>
        <div class="error" id="wErr" style="color:var(--danger); font-size:12.5px; min-height:16px"></div>
        <div class="modal-actions"><button class="btn" id="wCancel">Cancel</button>
        <button class="btn danger" id="wOk">Erase everything</button></div>`);
      m.querySelector("#wCancel").addEventListener("click", closeModal);
      m.querySelector("#wConfirm").focus();
      m.querySelector("#wOk").addEventListener("click", () => {
        if (m.querySelector("#wConfirm").value.trim().toUpperCase() !== "ERASE") {
          m.querySelector("#wErr").textContent = "Type ERASE in the box to confirm.";
          return;
        }
        S.audit(user.id, "data-erased", "all clinic data erased and reseeded");
        S.wipeAll();
        closeModal();
        location.hash = "#/dashboard";
        render();
      });
    });

    // date-window navigation (day / week / month), defaulting to today
    const rerenderPrivacy = () => renderShell(location.hash, privacyView(user), user, bindPrivacy);
    onId("auditPrev", "click", () => { shiftAudit(-1); rerenderPrivacy(); });
    onId("auditNext", "click", () => { shiftAudit(1); rerenderPrivacy(); });
    onId("auditToday", "click", () => { auditRange = "day"; auditDate = todayIso(); rerenderPrivacy(); });
    const seg = document.getElementById("auditRangeSeg");
    if (seg) seg.querySelectorAll("[data-range]").forEach((b) => b.addEventListener("click", () => {
      auditRange = b.dataset.range;
      if (auditDate > todayIso()) auditDate = todayIso();
      rerenderPrivacy();
    }));

    // live filter of the activity feed — combines the category chips with the
    // search box (AND), hides any day group that empties out, and updates the
    // count / "no matches" note.
    const search = document.getElementById("logSearch");
    const feed = document.getElementById("activityFeed");
    if (feed) {
      const emptyNote = document.getElementById("feedEmpty");
      const countChip = document.getElementById("logCount");
      const catbar = document.getElementById("activityCatbar");
      const total = feed.querySelectorAll(".feed-row").length;
      let activeCat = "all";
      const apply = () => {
        const q = (search ? search.value : "").trim().toLowerCase();
        let shown = 0;
        feed.querySelectorAll(".feed-row").forEach((row) => {
          const catHit = activeCat === "all" || row.dataset.cat === activeCat;
          const textHit = !q || (row.dataset.search || "").includes(q);
          const hit = catHit && textHit;
          row.hidden = !hit;
          if (hit) shown++;
        });
        feed.querySelectorAll(".feed-day").forEach((day) => {
          day.hidden = !day.querySelector(".feed-row:not([hidden])");
        });
        if (emptyNote) emptyNote.hidden = shown !== 0;
        if (countChip) countChip.textContent = (q || activeCat !== "all") ? `${shown} of ${total}` : `${total} events`;
      };
      if (search) search.addEventListener("input", apply);
      if (catbar) catbar.querySelectorAll(".catchip").forEach((chip) =>
        chip.addEventListener("click", () => {
          activeCat = chip.dataset.cat;
          catbar.querySelectorAll(".catchip").forEach((c) => c.classList.toggle("on", c === chip));
          apply();
        }));
    }
  }

  /* ================= FACILITY ADMIN ================= */

  /* The operator's approval queue.

     It lives here rather than in each clinic's Facility Admin because
     approving is not a clinic-level act any more: it decides WHICH clinic a
     real person joins, and every clinic has an admin. One person holds that,
     and it is the same person who creates the clinics — so the queue sits
     beside them.

     Requests arrive from three places and the row says which: someone asking
     for their own account, a denied Google sign-in, and a clinic admin asking
     for staff. The last already knows the clinic and the role, so those come
     pre-filled — the operator still decides, but does not retype what the
     clinic already said. */
  function accessRequestsCard() {
    return `
<div class="card access-card">
  <div class="access-head">
    <div><h2 style="margin:0">Access requests <span class="chip warn" id="ar-count" hidden></span></h2>
      <div class="access-sub">Everyone waiting to be let in, across every clinic. Approving decides which clinic they join.</div></div>
  </div>
  <div id="ar-list"><div class="empty-state">Loading…</div></div>
</div>`;
  }

  function accessRequestRow(q, clinics) {
    const roleWord = { therapist: "Therapist", frontdesk: "Front desk", admin: "Administrator" };
    const sel = (v, want) => (v === want ? " selected" : "");
    const want = q.wantRole || "therapist";
    return `
    <div class="access-req" data-ar="${esc(q.id)}">
      <div class="access-avatar">${esc(initials(q.name || q.email))}</div>
      <div class="access-info">
        <div class="access-name">${esc(q.name || "—")} <span class="chip muted">${esc(q.source || "google")}</span></div>
        <div class="access-email">${esc(q.email)}</div>
        ${q.source === "admin" ? `<div class="access-note">Asked for by ${esc(q.clinicName || "their clinic")}</div>` : ""}
        <div class="access-meta">Requested ${esc(fmtDT(q.createdAt))}${q.attempts > 1 ? ` · ${q.attempts} attempts` : ""}</div>
      </div>
      <div class="access-actions">
        <select class="access-role" aria-label="Role for ${esc(q.email)}">
          ${["therapist", "frontdesk", "admin"].map((rr) =>
            `<option value="${rr}"${sel(want, rr)}>${roleWord[rr]}</option>`).join("")}
        </select>
        <select class="access-clinic" aria-label="Clinic for ${esc(q.email)}">
          ${clinics.map((c) =>
            `<option value="${esc(c.id)}"${sel(q.clinicName, c.name)}>${esc(c.name)}</option>`).join("")}
          <option value="__new__">+ New clinic…</option>
        </select>
        <input class="access-newclinic" placeholder="New clinic name" hidden />
        <div style="display:flex; gap:6px">
          <button class="btn small primary" data-approve="${esc(q.id)}">Approve</button>
          <button class="btn small" data-decline="${esc(q.id)}">Decline</button>
        </div>
        <div class="access-msg" data-ar-msg="${esc(q.id)}"></div>
      </div>
    </div>`;
  }

  /* ---------- Visit time (manager) ----------

     Therapists log how long each visit took; this is where the manager reads
     it back and bills it. One row per documented visit in the period: who saw
     the patient, how long, whether the note is signed, and what it was billed.
     An administrator with billing access opens a row and enters the service
     codes there (store.setVisitCharges — kept beside the note, so a signed
     note is billed without being reopened). Prices come from the clinic's
     price list in Facility Admin and are stamped on each line as it is
     entered, so a later price change never rewrites a billed visit. */
  const visitTimeState = { range: "week", anchor: null, therapist: "all", show: "all", open: null };
  function visitTimeRange() {
    const st = visitTimeState;
    const a = new Date((st.anchor || todayIso()) + "T00:00:00");
    if (st.range === "all") return { from: "0000-01-01", to: "9999-12-31", label: "All dates" };
    if (st.range === "day") return { from: localIso(a), to: localIso(a), label: a.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" }) };
    if (st.range === "month") {
      const s0 = new Date(a.getFullYear(), a.getMonth(), 1), e0 = new Date(a.getFullYear(), a.getMonth() + 1, 0);
      return { from: localIso(s0), to: localIso(e0), label: a.toLocaleDateString([], { month: "long", year: "numeric" }) };
    }
    const s0 = new Date(a); s0.setDate(a.getDate() - ((a.getDay() + 6) % 7));
    const e0 = new Date(s0); e0.setDate(s0.getDate() + 6);
    return { from: localIso(s0), to: localIso(e0), label: `${fmtDate(localIso(s0))} – ${fmtDate(localIso(e0))}` };
  }
  const codesText = (charges) => charges.map((c) => `${c.code}${Number(c.units) > 1 ? ` ×${Number(c.units)}` : ""}`).join(", ");
  function visitTimeRows() {
    const { from, to } = visitTimeRange();
    const st = visitTimeState;
    const prices = S.settings().servicePrices || {};
    return S.documents()
      .map((d) => {
        // the clinic's own calendar day, not UTC's — an 8 a.m. Manila visit is
        // still "yesterday" in UTC
        const day = d.date ? String(d.date).slice(0, 10) : d.createdAt ? localIso(new Date(d.createdAt)) : "";
        const sig = d.signatures && d.signatures[0];
        const byId = (sig && sig.userId) || d.createdBy;
        const t = (d.data || {}).timeLog || {};
        const charges = S.visitCharges(d);
        const sum = CL.serviceSummary(charges, prices);
        return {
          doc: d, day, byId,
          therapist: (sig && sig.name) || (S.getUser(d.createdBy) || {}).name || "—",
          patient: S.getPatient(d.patientId) ? S.patientName(S.getPatient(d.patientId)) : "—",
          type: docMeta(d.type).label || d.type,
          minutes: Math.round(Number(t.minutes) || 0), start: t.start || "", end: t.end || "",
          signed: d.status === "signed", charges, sum, billed: charges.length > 0,
          // waiting on the manager: signed, with no codes yet (a draft isn't ready
          // to bill, and an imported paper record isn't a visit to bill at all)
          toBill: d.status === "signed" && !d.imported && charges.length === 0,
          billedBy: d.billing ? (S.getUser(d.billing.by) || {}).name || "" : "", billedAt: d.billing ? d.billing.at : "",
          codes: codesText(charges),
        };
      })
      .filter((r) => r.day >= from && r.day <= to)
      .filter((r) => st.therapist === "all" || r.byId === st.therapist)
      .sort((x, y) => (x.day === y.day ? x.therapist.localeCompare(y.therapist) : x.day < y.day ? 1 : -1));
  }
  const VT_SHOW = [["all", "All visits"], ["unbilled", "Signed, not billed"], ["untimed", "No time logged"]];
  function visitChargeEditor(r, canBill) {
    const lines = r.sum.rows;
    // a code from an older catalogue stays visible as itself, never silently
    // shown as the first code on today's list
    const codeOptions = (sel) => (CL.findService(sel) ? "" : `<option value="${esc(sel)}" selected>${esc(sel)} — not on the service list</option>`)
      + CL.serviceGroups().map((g) =>
      `<optgroup label="${esc(g.group)}">${g.codes.map((c) =>
        `<option value="${c.code}" ${c.code === sel ? "selected" : ""}>${c.code} — ${esc(c.desc)}</option>`).join("")}</optgroup>`).join("");
    const rows = lines.map((l, i) => canBill ? `
      <div class="vb-line">
        <select class="vb-code" data-vbcode="${i}" aria-label="Service code, line ${i + 1}">${codeOptions(l.code)}</select>
        <label class="vb-units"><span>Units</span><input type="number" inputmode="numeric" min="0" max="99" value="${l.units}" data-vbunits="${i}" aria-label="Units, line ${i + 1}"/></label>
        <span class="vb-amount">${l.price == null ? `<span class="charge-na" title="No example amount set for this code in Facility Admin">no amount</span>` : `${peso(l.price)} → <b>${peso(l.amount)}</b>`}</span>
        <button class="icon-btn vb-del" type="button" data-vbdel="${i}" aria-label="Remove line ${i + 1}">✕</button>
      </div>` : `
      <div class="vb-line ro"><b>${esc(l.code)}</b> <span>${esc(l.desc)}</span><span>×${l.units}</span><span class="vb-amount">${l.amount == null ? "—" : `<b>${hypoPeso(l.amount)}</b>`}</span></div>`).join("");
    return `<div class="vb-editor" id="vb-${esc(r.doc.id)}">
      <div class="vb-time">⏱ <b>${r.minutes ? fmtMinutes(r.minutes) : "No time logged"}</b>${r.start && r.end ? ` · ${esc(r.start)}–${esc(r.end)}` : ""} <span class="hint">as logged by ${esc(r.therapist)}</span></div>
      ${rows || `<div class="empty-state" style="padding:8px">No codes yet.${canBill ? " Add the services this visit is billed for." : ""}</div>`}
      <div class="vb-foot">
        ${canBill ? `<button class="btn small" type="button" data-vbadd>＋ Add code</button>` : ""}
        <span class="vb-sub">Hypothetical subtotal <b>${peso(r.sum.subtotal)}</b>${r.sum.unpriced ? ` <span class="hint">· ${r.sum.unpriced} with no amount — <a href="#/facility">set example amounts</a></span>` : ""}</span>
        <button class="btn small primary" type="button" data-vbclose>Done</button>
      </div>
      ${r.billedBy ? `<div class="hint">Billed by ${esc(r.billedBy)} · ${fmtDT(r.billedAt)}</div>` : r.billed ? `<div class="hint">Codes entered on the note before time logging.</div>` : ""}
      ${canBill ? "" : `<div class="hint">Only an administrator with billing access can change codes.</div>`}
    </div>`;
  }
  function visitTimeView(user) {
    const st = visitTimeState;
    const canBill = S.canSetPrices(user);
    const all = visitTimeRows();
    const rows = all.filter((r) => st.show === "unbilled" ? r.toBill : st.show === "untimed" ? !r.minutes : true);
    const range = visitTimeRange();
    const total = all.reduce((n, r) => n + r.minutes, 0);
    const missing = all.filter((r) => !r.minutes).length;
    const unbilled = all.filter((r) => r.toBill).length;
    const billedTotal = all.reduce((n, r) => n + (r.sum.subtotal || 0), 0);
    const byT = new Map();
    for (const r of all) {
      const t = byT.get(r.therapist) || { name: r.therapist, visits: 0, minutes: 0, missing: 0, amount: 0 };
      t.visits += 1; t.minutes += r.minutes; t.amount += r.sum.subtotal || 0; if (!r.minutes) t.missing += 1;
      byT.set(r.therapist, t);
    }
    const hours = (m) => (m / 60).toFixed(m % 60 ? 1 : 0);
    const clinicians = S.staff().filter((u) => u.active && u.role !== "frontdesk");
    const rangeBtn = (k, l) => `<button class="fchip ${st.range === k ? "on" : ""}" type="button" data-vtrange="${k}">${l}</button>`;
    const tile = (n, label, cls) => `<div class="stat-tile ${cls || ""}"><div class="stat-num">${n}</div><div class="stat-label">${label}</div></div>`;
    return `
<div class="page-head"><div><h1>Visit time</h1>
  <div class="sub">How long each visit took, as logged by the therapist — and the services it is billed for.</div></div>
  <div class="page-actions"><button class="btn" type="button" id="vtCsv"${rows.length ? "" : " disabled"}>Download CSV</button></div>
</div>
${hypoNotice}
<div class="card vt-bar">
  <div class="vt-period">
    <div class="fchips">${rangeBtn("day", "Day")}${rangeBtn("week", "Week")}${rangeBtn("month", "Month")}${rangeBtn("all", "All")}</div>
    <div class="vt-nav"${st.range === "all" ? " hidden" : ""}>
      <button class="btn small" type="button" data-vtstep="-1" aria-label="Previous period">‹</button>
      <b class="vt-label">${esc(range.label)}</b>
      <button class="btn small" type="button" data-vtstep="1" aria-label="Next period">›</button>
      <button class="btn small ghost" type="button" data-vtstep="0">Today</button>
    </div>
  </div>
  <div class="vt-filters">
    <label class="vt-who">Therapist
      <select id="vtTherapist"><option value="all">Everyone</option>
        ${clinicians.map((u) => `<option value="${esc(u.id)}" ${st.therapist === u.id ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select></label>
    <div class="fchips vt-show" role="group" aria-label="Show">${VT_SHOW.map(([k, l]) =>
      `<button class="fchip ${st.show === k ? "on" : ""}" type="button" data-vtshow="${k}" aria-pressed="${st.show === k}">${l}</button>`).join("")}</div>
  </div>
</div>
<div class="stat-tiles">
  ${tile(all.length, "Visits")}
  ${tile(hours(total), `Hours logged${all.length - missing ? ` · avg ${Math.round(total / (all.length - missing))} min` : ""}`, "accent")}
  ${tile(missing, "No time logged", missing ? "danger" : "")}
  ${tile(unbilled, `Signed, not billed${billedTotal ? ` · ${peso(billedTotal)} billed (hypothetical)` : ""}`, unbilled ? "danger" : "")}
</div>
${byT.size > 1 ? `<div class="card"><h2>By therapist</h2><div class="table-scroll"><table class="list vt-team">
  <thead><tr><th>Therapist</th><th class="num">Visits</th><th class="num">Hours</th><th class="num">No time logged</th><th class="num">Billed (hypothetical)</th></tr></thead>
  <tbody>${[...byT.values()].sort((a, b) => b.minutes - a.minutes).map((t) => `<tr><td><b>${esc(t.name)}</b></td><td class="num">${t.visits}</td><td class="num">${hours(t.minutes)}</td><td class="num">${t.missing ? `<span class="chip warn">${t.missing}</span>` : "0"}</td><td class="num">${peso(t.amount)}</td></tr>`).join("")}</tbody>
</table></div></div>` : ""}
<div class="card">
  <h2>Visits <span class="hint">${rows.length}</span></h2>
  ${rows.length ? `<div class="vt-list">${rows.map((r) => {
    const open = st.open === r.doc.id;
    return `<div class="vt-item${open ? " open" : ""}">
    <div class="vt-row">
      <span class="vt-date">${esc(fmtDate(r.day))}</span>
      <span class="vt-main"><a href="#/doc/${esc(r.doc.id)}"><b>${esc(r.patient)}</b></a><small>${esc(r.type)} · ${esc(r.therapist)}${r.signed ? "" : ` · <span class="chip warn">draft</span>`}</small></span>
      <span class="vt-mins ${r.minutes ? "" : "none"}">${r.minutes ? `<b>${fmtMinutes(r.minutes)}</b>${r.start && r.end ? `<small>${esc(r.start)}–${esc(r.end)}</small>` : ""}` : "Not logged"}</span>
      <button class="vt-bill ${r.billed ? "done" : ""}" type="button" data-vtopen="${esc(r.doc.id)}" aria-expanded="${open}" aria-controls="vb-${esc(r.doc.id)}">
        ${r.billed ? `<span class="vt-codes">${esc(r.codes)}</span>${r.sum.unpriced && !r.sum.subtotal ? `<b class="vt-noprice">no amount set</b>` : `<b>${hypoPeso(r.sum.subtotal)}</b>`}` : `<b>${canBill ? "＋ Bill" : "Not billed"}</b>`}</button>
    </div>
    ${open ? visitChargeEditor(r, canBill) : ""}
    </div>`;
  }).join("")}</div>`
    : `<div class="empty-state">${st.show !== "all" && all.length ? "Nothing in this period matches — every visit is covered." : "No visits documented in this period."}</div>`}
</div>`;
  }
  function bindVisitTime(user) {
    const st = visitTimeState;
    const rerender = () => renderShell(location.hash, visitTimeView(user), user, bindVisitTime);
    document.querySelectorAll("[data-vtrange]").forEach((b) => b.addEventListener("click", () => { st.range = b.dataset.vtrange; rerender(); }));
    document.querySelectorAll("[data-vtshow]").forEach((b) => b.addEventListener("click", () => { st.show = b.dataset.vtshow; rerender(); }));
    document.querySelectorAll("[data-vtstep]").forEach((b) => b.addEventListener("click", () => {
      const step = Number(b.dataset.vtstep);
      if (!step) { st.anchor = null; return rerender(); }
      const a = new Date((st.anchor || todayIso()) + "T00:00:00");
      if (st.range === "day") a.setDate(a.getDate() + step);
      else if (st.range === "month") a.setMonth(a.getMonth() + step, 1);
      else a.setDate(a.getDate() + 7 * step);
      st.anchor = localIso(a);
      rerender();
    }));
    const who = document.getElementById("vtTherapist");
    if (who) who.addEventListener("change", () => { st.therapist = who.value; rerender(); });

    // open / close a visit's codes; one at a time keeps a phone screen readable
    const focusRow = (id) => { const b = document.querySelector(`[data-vtopen="${CSS.escape(id)}"]`); if (b) b.focus(); };
    document.querySelectorAll("[data-vtopen]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.vtopen;
      st.open = st.open === id ? null : id;
      rerender(); focusRow(id);
    }));
    const ed = st.open && document.getElementById(`vb-${st.open}`);
    if (ed) {
      const id = st.open;
      const doc = S.getDoc(id);
      const prices = S.settings().servicePrices || {};
      const lines = () => S.visitCharges(doc).map((c) => ({ ...c }));
      const save = (next, focusSel) => {
        const r = S.setVisitCharges(id, next, user);
        if (r && r.error) return alertBanner(r.error);
        rerender();
        const f = focusSel && document.querySelector(focusSel);
        if (f) f.focus();
      };
      const add = ed.querySelector("[data-vbadd]");
      if (add) add.addEventListener("click", () => {
        /* basic PT therapy is the line on nearly every visit; the select
           holds the rest of the catalogue one pick away */
        const first = CL.findService("PT02") || CL.SERVICE_CODES[0];
        const next = lines();
        next.push({ code: first.code, desc: first.desc, units: 1, price: CL.priceFor(first.code, prices) });
        save(next, `[data-vbcode="${next.length - 1}"]`);
      });
      ed.querySelectorAll("[data-vbcode]").forEach((sel) => sel.addEventListener("change", () => {
        const next = lines(), i = Number(sel.dataset.vbcode);
        const known = CL.findService(sel.value);
        // a different service is a different price — re-stamp it
        next[i] = { ...next[i], code: sel.value, desc: known ? known.desc : "", price: CL.priceFor(sel.value, prices) };
        save(next, `[data-vbcode="${i}"]`);
      }));
      ed.querySelectorAll("[data-vbunits]").forEach((inp) => inp.addEventListener("change", () => {
        const next = lines(), i = Number(inp.dataset.vbunits);
        next[i] = { ...next[i], units: Math.max(0, Math.min(99, Math.round(Number(inp.value) || 0))) };
        save(next, `[data-vbunits="${i}"]`);
      }));
      ed.querySelectorAll("[data-vbdel]").forEach((b) => b.addEventListener("click", () => {
        const next = lines(); next.splice(Number(b.dataset.vbdel), 1);
        save(next, "[data-vbadd]");
      }));
      const close = ed.querySelector("[data-vbclose]");
      if (close) close.addEventListener("click", () => { st.open = null; rerender(); focusRow(id); });
    }

    const csv = document.getElementById("vtCsv");
    if (csv) csv.addEventListener("click", () => {
      const rows = visitTimeRows().filter((r) => st.show === "unbilled" ? r.toBill : st.show === "untimed" ? !r.minutes : true);
      const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
      const lines = [["Date", "Patient", "Note", "Therapist", "Minutes", "Started", "Finished", "Signed", "Codes", "Hypothetical subtotal (PHP, example only)"].map(q).join(",")]
        .concat(rows.map((r) => [r.day, r.patient, r.type, r.therapist, r.minutes || "", r.start, r.end, r.signed ? "yes" : "no", r.codes, r.billed ? r.sum.subtotal : ""].map(q).join(",")));
      const url = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/csv" }));
      const a = document.createElement("a");
      const { from, to } = visitTimeRange();
      a.href = url; a.download = `visit-time-${from}-to-${to}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      S.audit(user.id, "visit-time-export", `${rows.length} visits, ${from} to ${to}`);
    });
  }

  function facilityView(user) {
    const st = S.settings();
    // the operator creates accounts outright; a clinic admin asks for one
    const isOwner = !!(window.TheraSync && window.TheraSync.isOwner);
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return `
<div class="page-head"><div><h1>Facility Admin</h1><div class="sub">Approvals, settings and staff licenses</div></div></div>
${pricesCard(user)}
<div class="cards-2">
  <div class="card">
    <h2>Facility settings</h2>
    <div class="field"><label>Clinic name</label><input id="st-name" value="${esc(S.currentClinicName())}" /></div>
    <div class="field-row">
      <div class="field"><label>Progress report every N visits</label><input id="st-prog" type="number" min="1" max="30" value="${st.progressEvery}" /></div>
      <div class="field"><label>Slot length (minutes)</label><input id="st-slot" type="number" min="15" max="120" step="5" value="${st.slotMinutes}" /></div>
    </div>
    <div class="field">
      <label style="display:flex; gap:8px; align-items:center; font-size:13px">
        <input type="checkbox" id="st-progremind" ${st.progressReminder ? "checked" : ""}/>
        Chase a progress report once that many visits are documented</label>
      <div class="hint" style="margin:4px 0 0">Off by default. The chart always shows how many visits in you are; with this on it also raises the report as outstanding on the dashboard, the patient list and the chart until one is written. A progress report can be started at any time either way.</div>
    </div>
    <div class="field-row">
      <div class="field"><label>Day starts (hour)</label><input id="st-start" type="number" min="5" max="12" value="${st.dayStartHour}" /></div>
      <div class="field"><label>Day ends (hour)</label><input id="st-end" type="number" min="13" max="22" value="${st.dayEndHour}" /></div>
    </div>
    <div class="field"><label>Open days</label>
      <div style="display:flex; gap:10px; flex-wrap:wrap">${days.map((d, i) => `
        <label style="display:flex; gap:4px; align-items:center; font-size:13px">
        <input type="checkbox" class="st-day" value="${i}" ${st.workDays.includes(i) ? "checked" : ""}/>${d}</label>`).join("")}
      </div>
    </div>
    ${/* Service limits, not preferences: only the operator sees them. */
      isOwner && dictationOn() ? `
    <div class="field-row" style="border-top:1px solid var(--border); padding-top:12px">
      <div class="field"><label>Dictation pool rate (min per visit)</label><input id="st-fairuse" type="number" min="1" max="60" value="${st.fairUseMinutesPerVisit}" /></div>
      <div class="field"><label>Hard stop per visit (min)</label><input id="st-maxdict" type="number" min="5" max="180" value="${st.maxDictationMinutesPerVisit}" /></div>
    </div>
    <div class="hint" style="margin:-4px 0 8px">Operator only. The hard stop is a runaway-microphone backstop, not a limit; set it well above any real visit.</div>` : ""}
    ${dictationOn() ? `<div class="field" style="border-top:1px solid var(--border); padding-top:12px; max-width:320px">
      <label>Dictation language for this clinic</label>
      <select id="st-lang">
        <option value="fil-PH" ${(st.dictationLang || "fil-PH") === "fil-PH" ? "selected" : ""}>English &amp; Tagalog</option>
        <option value="ceb-PH" ${st.dictationLang === "ceb-PH" ? "selected" : ""}>English &amp; Cebuano</option>
      </select>
      <div class="hint" style="margin:4px 0 8px">What a device starts on when nobody has chosen — a new tablet, a cleared browser, a second staff login. A therapist can still change it on any note, and their choice sticks to that device. Set this to the language your clinic actually works in: dictation sends one pairing per recording, and the wrong one transcribes the other language measurably worse.</div>
    </div>
    <div class="field" style="border-top:1px solid var(--border); padding-top:12px">
      <label style="display:flex; gap:8px; align-items:center; font-size:13px">
        <input type="checkbox" id="st-audio" ${st.audioReview ? "checked" : ""}/>
        Allow temporary session-audio review</label>
      <div class="hint" style="margin:4px 0 8px">Off by default. Keeps dictation audio for <b>consenting patients only</b> so a clinician can re-check the transcript. Deleted when the note is signed, or after the window below — whichever is first.</div>
      <div class="field" style="max-width:220px"><label>Auto-delete kept audio after (days)</label><input id="st-audio-days" type="number" min="1" max="90" value="${st.audioReviewDays || 7}" /></div>
    </div>` : ""}
    <button class="btn primary" id="stSave">Save settings</button>
  </div>
  <div class="card">
    <h2>Staff &amp; licenses</h2>
    <p style="font-size:12.5px; color:var(--muted)">An expired license or voided access automatically blocks the EMR and document signing for that account. New employees get a temporary password and must set their own at first login.</p>
    <details style="margin:6px 0 14px">
      <summary style="cursor:pointer; font-weight:600; font-size:13px">${isOwner ? "+ Add employee" : "+ Request to add someone"}</summary>
      ${isOwner ? "" : `<div class="banner" style="margin-top:8px; font-size:12.5px">New accounts are approved by the operator, so this asks rather than creates. Give them a temporary password to hand over — the person is made to choose their own the first time they sign in. You can remove anyone from this clinic yourself, below.</div>`}
      <div style="border:1px solid var(--border); border-radius:10px; padding:12px; margin-top:8px">
        <div class="field-row">
          <div class="field"><label>Full name</label><input id="nu-name" placeholder="e.g. Ana Bautista, PT" /></div>
          <div class="field"><label>Role</label><select id="nu-role">
            <option value="therapist">Therapist</option><option value="admin">Administrator</option><option value="frontdesk">Front desk</option>
          </select></div>
        </div>
        <div class="field"><label>Email (this is their login)</label><input id="nu-email" type="email" autocapitalize="off" spellcheck="false" placeholder="ana@clinic.com" /></div>
        <div class="field-row" id="nu-license-row">
          <div class="field"><label>License number</label><input id="nu-lic-num" placeholder="PT-…" /></div>
          <div class="field"><label>License expires</label><input id="nu-lic-exp" type="date" /></div>
        </div>
        <div class="field"><label>Temporary password (min 8 — they'll change it at first login)</label>
          <div style="display:flex; gap:8px"><input id="nu-pw" type="text" autocomplete="off" aria-label="Temporary password" style="flex:1" /><button class="btn small" id="nu-gen" type="button">Generate</button></div></div>
        <button class="btn primary small" id="nu-add">${isOwner ? "Create employee" : "Send request"}</button>
        <div id="nu-msg" style="font-size:12.5px; min-height:18px; margin-top:6px"></div>
      </div>
    </details>
    ${S.staff().map((u) => `
      <div style="border:1px solid var(--border); border-radius:10px; padding:10px 12px; margin-bottom:10px">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap">
          <b>${esc(u.name)}</b> <span class="chip muted">${esc(roleLabel(u))}</span>
          ${!u.active ? '<span class="chip bad">voided</span>' : S.licenseExpired(u) ? '<span class="chip bad">expired</span>' : S.licenseExpiresSoon(u) ? '<span class="chip warn">expiring soon</span>' : u.license ? '<span class="chip good">active</span>' : ""}
          ${u.mustChangePassword ? '<span class="chip warn">must set password</span>' : ""}
          ${u.role === "admin" && S.canSetPrices(u) ? '<span class="chip muted">billing access</span>' : ""}
        </div>
        <div style="margin-top:6px"><div class="field" style="margin-bottom:4px"><label>Login email</label><input data-email="${u.id}" type="email" autocapitalize="off" spellcheck="false" value="${esc(u.email || "")}" /></div></div>
        ${u.role === "admin" ? `<label style="display:flex; gap:8px; align-items:center; font-size:13px; margin-top:6px">
          <input type="checkbox" data-billing="${u.id}" ${S.canSetPrices(u) ? "checked" : ""} ${S.canSetPrices(user) ? "" : "disabled"}/>
          Can do billing and set its example amounts</label>` : ""}
        ${u.role !== "frontdesk" ? `<div class="field-row" style="margin-top:8px">
          <div class="field" style="margin-bottom:4px"><label>License number</label><input data-lic-num="${u.id}" value="${esc((u.license && u.license.number) || "")}" placeholder="e.g. PT-0012345" /></div>
          <div class="field" style="margin-bottom:4px"><label>Expires</label><input data-lic-exp="${u.id}" type="date" value="${esc((u.license && u.license.expires) || "")}" /></div>
        </div>
        ${!u.license ? '<div class="banner warn" style="margin-top:6px">No license on file — this account can open charts but cannot create or sign clinical documents until one is added.</div>' : ""}` : ""}
        <div style="display:flex; gap:8px; margin-top:6px; flex-wrap:wrap">
          <button class="btn small" data-save-user="${u.id}">Save</button>
          <button class="btn small ${u.active ? "danger" : ""}" data-toggle-user="${u.id}">${u.active ? "Void access" : "Restore access"}</button>
          <button class="btn small" data-reset-user="${u.id}">Reset password</button>
          ${u.id !== user.id ? `<button class="btn small danger" data-delete-user="${u.id}">Delete</button>` : ""}
        </div>
        <div class="user-msg" data-msg="${u.id}" style="font-size:12px; min-height:16px; margin-top:4px"></div>
      </div>`).join("")}
  </div>
</div>`;
  }

  /* What the clinic charges. A commercial decision rather than a clinical
     one, so it is gated separately from documenting: a therapist puts a code
     on a note, an administrator decides what that code costs. Read-only for
     everyone else, because a therapist still needs to see what they are
     billing even when they cannot change it. */
  function pricesCard(user) {
    const prices = S.settings().servicePrices || {};
    const editable = S.canSetPrices(user);
    const groups = CL.serviceGroups().map((g) => `
      <div class="price-group">
        <h3>${esc(g.group)}</h3>
        <table class="list price-table"><tbody>
          ${g.codes.map((c) => {
            const v = CL.priceFor(c.code, prices);
            return `<tr>
              <td><b>${esc(c.code)}</b> ${esc(c.desc)}</td>
              <td class="num">${editable
                ? `<input type="number" min="0" step="0.01" class="charge-num" data-price="${c.code}" value="${v == null ? "" : v}" placeholder="—" aria-label="Hypothetical amount for ${esc(c.code)} ${esc(c.desc)}" />`
                : v == null ? `<span class="charge-na">no amount</span>` : hypoPeso(v)}</td>
            </tr>`;
          }).join("")}
        </tbody></table>
      </div>`).join("");

    return `
<div class="card">
  <div class="ins-head"><h2>Billing amounts</h2><span class="chip warn">Hypothetical</span></div>
  ${hypoNotice}
  <p style="font-size:12.5px; color:var(--muted); margin:0 0 10px">
    What each code adds to a visit's example subtotal, in pesos. A code left blank has no amount and is left out of the subtotal rather than counted as free.
    ${editable ? "Changing an amount here affects visits billed from now on — a visit already billed keeps the amount it was billed with." : "Only an administrator with billing access can change these."}
  </p>
  <div class="price-grid">${groups}</div>
  ${editable ? `<button class="btn primary" id="pricesSave" style="margin-top:10px">Save example amounts</button>
    <span id="pricesMsg" style="font-size:12.5px; margin-left:8px"></span>` : ""}
</div>`;
  }

  function bindFacility(user) {
    const ps = document.getElementById("pricesSave");
    if (ps) ps.addEventListener("click", () => {
      const next = {};
      document.querySelectorAll("[data-price]").forEach((el) => {
        const raw = el.value.trim();
        if (raw === "") return; // blank means "not priced", not zero
        const n = Number(raw);
        if (Number.isFinite(n) && n >= 0) next[el.dataset.price] = Math.round(n * 100) / 100;
      });
      S.updateSettings({ servicePrices: next }, user);
      const msg = document.getElementById("pricesMsg");
      if (msg) { msg.style.color = "var(--muted)"; msg.textContent = `Saved — ${Object.keys(next).length} of ${CL.SERVICE_CODES.length} codes have an example amount.`; }
    });

    document.getElementById("stSave").addEventListener("click", () => {
      S.renameClinic(document.getElementById("st-name").value.trim() || "TheraChart Clinic", user);
      const patch = {
        progressEvery: Math.max(1, Number(document.getElementById("st-prog").value) || 5),
        progressReminder: document.getElementById("st-progremind").checked,
        slotMinutes: Math.max(15, Number(document.getElementById("st-slot").value) || 45),
        dayStartHour: Number(document.getElementById("st-start").value) || 8,
        dayEndHour: Number(document.getElementById("st-end").value) || 17,
        workDays: [...document.querySelectorAll(".st-day:checked")].map((c) => Number(c.value)),
      };
      /* The dictation settings render only while dictation is on, so they are
         read only if they are on the page — saving opening hours with the mic
         paused must not reset a language or an audio choice nobody could see. */
      const langSel = document.getElementById("st-lang");
      if (langSel) {
        // guarded rather than trusted: only the two codes Chirp 2 is offered
        // are storable, so a stale or hand-edited value cannot become the
        // thing every new device in the clinic starts on.
        patch.dictationLang = langSel.value === "ceb-PH" ? "ceb-PH" : "fil-PH";
        patch.audioReview = document.getElementById("st-audio").checked;
        patch.audioReviewDays = Math.min(90, Math.max(1, Number(document.getElementById("st-audio-days").value) || 7));
      }
      /* The dictation limits render for the operator only, so read them only
         if they are on the page — a clinic admin saving their opening hours
         must not reset limits they can't see. */
      if (document.getElementById("st-fairuse")) {
        patch.fairUseMinutesPerVisit = Math.min(60, Math.max(1, Number(document.getElementById("st-fairuse").value) || 10));
        patch.maxDictationMinutesPerVisit = Math.min(180, Math.max(5, Number(document.getElementById("st-maxdict").value) || 30));
      }
      S.updateSettings(patch, user);
      render();
    });
    document.querySelectorAll("[data-save-user]").forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.dataset.saveUser;
        const num = document.querySelector(`[data-lic-num="${id}"]`);
        const exp = document.querySelector(`[data-lic-exp="${id}"]`);
        const emailEl = document.querySelector(`[data-email="${id}"]`);
        const patch = {};
        if (num && exp) patch.license = { number: num.value.trim(), expires: exp.value };
        if (emailEl) patch.email = emailEl.value.trim();
        /* Only somebody who holds the permission may hand it out — otherwise
           an admin without billing access grants it to themselves. */
        const bill = document.querySelector(`[data-billing="${id}"]`);
        if (bill && S.canSetPrices(user)) patch.billingAccess = bill.checked;
        const res = S.updateUser(id, patch, user);
        if (res && res.error) { const m = document.querySelector(`[data-msg="${id}"]`); if (m) { m.style.color = "var(--danger)"; m.textContent = res.error; } return; }
        render();
      })
    );
    document.querySelectorAll("[data-toggle-user]").forEach((b) =>
      b.addEventListener("click", () => {
        const u = S.getUser(b.dataset.toggleUser);
        const res = S.updateUser(u.id, { active: !u.active }, user);
        if (res && res.error) { const m = document.querySelector(`[data-msg="${u.id}"]`); if (m) { m.style.color = "var(--danger)"; m.textContent = res.error; } return; }
        render();
      })
    );

    // ---- employee management (create / reset password / delete) ----
    const genTempPw = genTempPassword;
    const T = window.TheraSync || {};
    const roleSel = document.getElementById("nu-role");
    if (roleSel) roleSel.addEventListener("change", () => {
      document.getElementById("nu-license-row").style.display = roleSel.value === "frontdesk" ? "none" : "";
    });
    const genBtn = document.getElementById("nu-gen");
    if (genBtn) genBtn.addEventListener("click", () => { document.getElementById("nu-pw").value = genTempPw(); });
    const addBtn = document.getElementById("nu-add");
    if (addBtn) addBtn.addEventListener("click", async () => {
      const msg = document.getElementById("nu-msg");
      const fail = (t) => { msg.style.color = "var(--danger)"; msg.textContent = t; };
      const role = document.getElementById("nu-role").value;
      const fields = {
        name: document.getElementById("nu-name").value.trim(),
        email: document.getElementById("nu-email").value.trim(),
        role,
        password: document.getElementById("nu-pw").value,
        license: role === "frontdesk" ? null : { number: document.getElementById("nu-lic-num").value.trim(), expires: document.getElementById("nu-lic-exp").value },
      };
      if (!fields.name) return fail("Enter a name.");
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fields.email)) return fail("Enter a valid login email.");
      if ((fields.password || "").length < 8) return fail("Temporary password must be at least 8 characters (use Generate).");
      /* An operator creates the account; a clinic admin asks for it. Same form
         either way — what differs is whether the result is an account or a
         request, and the button already says which. */
      const owner = !!(window.TheraSync && window.TheraSync.isOwner);
      msg.style.color = "var(--muted)";
      msg.textContent = owner ? "Creating…" : "Sending…";
      addBtn.disabled = true;
      const r = owner
        ? (T.addUser ? await T.addUser(fields) : S.addUser(fields, user))
        : await T.requestStaff(fields);
      addBtn.disabled = false;
      if (r.error) return fail(r.error);
      if (!owner) {
        msg.style.color = "var(--good)";
        msg.textContent = r.message || "Sent to the operator for approval.";
        ["nu-name", "nu-email", "nu-pw"].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ""; });
        return;
      }
      render();
    });

    const userMsg = (id, text, ok) => { const el = document.querySelector(`[data-msg="${id}"]`); if (el) { el.style.color = ok ? "var(--good)" : "var(--danger)"; el.textContent = text; } };
    document.querySelectorAll("[data-reset-user]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.dataset.resetUser;
        const temp = genTempPw();
        b.disabled = true; userMsg(id, "Resetting…", true);
        const err = T.resetPassword ? await T.resetPassword(id, temp) : (S.setPassword(id, temp, user, { mustChange: true }).error || null);
        b.disabled = false;
        if (err) return userMsg(id, err, false);
        userMsg(id, `Temporary password: ${temp} — share it securely; they'll be asked to change it at next login.`, true);
      })
    );
    document.querySelectorAll("[data-delete-user]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.dataset.deleteUser;
        const empName = S.getUser(id) ? S.getUser(id).name : "this employee";
        const ok = await confirmModal({
          title: `Delete ${empName}?`,
          body: "Their login is removed. Their signed documents and audit history stay intact.",
          confirmLabel: "Delete employee",
          cancelLabel: "Keep employee",
          danger: true,
        });
        if (!ok) return;
        b.disabled = true;
        const err = T.deleteUser ? await T.deleteUser(id) : (S.deleteUser(id, user).error || null);
        if (err) { b.disabled = false; return userMsg(id, err, false); }
        showToast(`${empName} removed.`);
        render();
      })
    );

  }

  /* Approve/decline, on the operator's screen. Rendered from the cross-clinic
     queue endpoint rather than from synced state, because synced state only
     ever holds this clinic's requests — and the operator is approving for
     clinics they are not a member of. */
  async function bindAccessRequests(user, onChanged) {
    const T = window.TheraSync || {};
    const list = document.getElementById("ar-list");
    const count = document.getElementById("ar-count");
    if (!list) return;
    const arMsg = (id, text) => {
      const el = document.querySelector(`[data-ar-msg="${id}"]`);
      if (el) { el.style.color = "var(--danger)"; el.textContent = text; }
    };

    const refresh = async () => {
      const q = await T.accessQueue();
      if (q.error) { list.innerHTML = `<div class="empty-state">${esc(q.error)}</div>`; return; }
      const rows = q.requests || [];
      if (count) { count.hidden = !rows.length; count.textContent = `${rows.length} waiting`; }
      list.innerHTML = rows.length
        ? `<div class="access-list">${rows.map((rq) => accessRequestRow(rq, q.clinics || [])).join("")}</div>`
        : `<div class="empty-state">No access requests waiting. New requests appear here when someone asks for an account, a clinic asks for staff, or a Google sign-in isn't authorized yet.</div>`;
      wire();
    };

    const wire = () => {
      // "+ New clinic…" reveals the name field rather than opening a dialog:
      // the decision and the name belong to the same glance at the row.
      document.querySelectorAll(".access-clinic").forEach((selEl) =>
        selEl.addEventListener("change", () => {
          const nameEl = selEl.closest(".access-actions").querySelector(".access-newclinic");
          nameEl.hidden = selEl.value !== "__new__";
          if (!nameEl.hidden) nameEl.focus();
        }));

      document.querySelectorAll("[data-approve]").forEach((b) =>
        b.addEventListener("click", async () => {
          const id = b.dataset.approve;
          const card = b.closest(".access-req");
          const role = card.querySelector(".access-role").value;
          const clinicSel = card.querySelector(".access-clinic").value;
          const newName = card.querySelector(".access-newclinic").value.trim();
          if (clinicSel === "__new__" && !newName) return arMsg(id, "Name the new clinic first.");
          b.disabled = true;
          const res = await Promise.resolve(S.approveAccessRequest(id, {
            role,
            clinicId: clinicSel === "__new__" ? null : clinicSel,
            newClinicName: clinicSel === "__new__" ? newName : null,
          }, user));
          if (res.error) { b.disabled = false; return arMsg(id, res.error); }
          await refresh();
          if (onChanged) await onChanged();
        }));

      document.querySelectorAll("[data-decline]").forEach((b) =>
        b.addEventListener("click", async () => {
          const id = b.dataset.decline;
          b.disabled = true;
          const res = await Promise.resolve(S.declineAccessRequest(id, user));
          if (res.error) { b.disabled = false; return arMsg(id, res.error); }
          await refresh();
          if (onChanged) await onChanged();
        }));
    };

    await refresh();
  }

  /* ================= CLINICS (platform operator only) =================

     Onboarding, which is a different job from Facility Admin. Facility Admin is
     a clinic running itself; this is the operator standing up a clinic they are
     not a member of. Note what is deliberately absent: no way to open a
     clinic's records, rename it, or reach its patients. The operator needs to
     know a clinic EXISTS and how big it is, and nothing here should quietly
     become a master key into everyone's charts. */

  function clinicsView(user) {
    return `
<div class="page-head"><div><h1>Clinics</h1><div class="sub">Approvals, onboarding, and every clinic on this server</div></div></div>
${accessRequestsCard()}
<div class="card">
  <h2>Onboard a clinic</h2>
  <p class="hint" style="max-width:640px">Creates the clinic and its first administrator. They sign in with the temporary password, are made to choose their own, and then add their own staff. Their records are separate from every other clinic — including yours.</p>
  <div style="max-width:560px">
    <div class="field"><label>Clinic name</label><input id="nc-clinic" placeholder="e.g. Bayanihan Physical Therapy" /></div>
    <div class="field-row">
      <div class="field"><label>First administrator's name</label><input id="nc-name" placeholder="e.g. Bea Navarro, PT" /></div>
      <div class="field"><label>Their email (this is their login)</label><input id="nc-email" type="email" autocapitalize="off" spellcheck="false" placeholder="bea@bayanihanpt.ph" /></div>
    </div>
    <div class="field"><label>Temporary password (min 8 — they'll change it at first login)</label>
      <div style="display:flex; gap:8px"><input id="nc-pw" type="text" autocomplete="off" style="flex:1" /><button class="btn small" id="nc-gen" type="button">Generate</button></div></div>
    <button class="btn primary" id="nc-create">Create clinic</button>
    <div id="nc-msg" style="font-size:12.5px; min-height:18px; margin-top:8px"></div>
    <div id="nc-handoff"></div>
  </div>
</div>
<div class="card">
  <h2>All clinics</h2>
  <p class="hint">Counts only. Opening another clinic's records isn't possible from here — each clinic's charts are visible only to its own staff.</p>
  <div id="nc-list"><div class="empty-state">Loading…</div></div>
</div>`;
  }

  function bindClinics(user) {
    const T = window.TheraSync || {};
    const msg = document.getElementById("nc-msg");
    const list = document.getElementById("nc-list");
    const say = (text, ok) => { msg.textContent = text; msg.style.color = ok ? "var(--good)" : "var(--danger)"; };

    const mineId = (user && user.clinicId) || "clinic-demo";

    const refresh = async () => {
      const r = await T.listClinics();
      if (r.error) { list.innerHTML = `<div class="empty-state">${esc(r.error)}</div>`; return; }
      const rows = r.clinics || [];
      if (!rows.length) { list.innerHTML = `<div class="empty-state">No clinics yet.</div>`; return; }
      list.innerHTML = `<div class="table-scroll"><table class="list">
        <thead><tr><th>Clinic</th><th>Status</th><th>Staff</th><th>Patients</th><th>Notes</th><th>Since</th><th></th></tr></thead><tbody>
        ${rows.map((c) => `<tr>
          <td><b>${esc(c.name)}</b>${c.admins === 0 ? ` <span class="chip bad">no active admin</span>` : ""}${c.id === mineId ? ` <span class="chip muted">yours</span>` : ""}</td>
          <td><span class="chip ${c.active ? "good" : "warn"}">${c.active ? "active" : "on hold"}</span></td>
          <td>${c.staff}</td><td>${c.patients}</td><td>${c.documents}</td>
          <td class="num">${c.createdAt ? fmtDate(c.createdAt) : "—"}</td>
          <td>${c.id === mineId ? '<span class="hint">—</span>' : `
            <div class="clinic-actions">
              <button class="btn small" data-hold="${esc(c.id)}" data-active="${c.active ? "1" : "0"}">${c.active ? "Put on hold" : "Reactivate"}</button>
              <button class="btn small danger" data-del-clinic="${esc(c.id)}" data-name="${esc(c.name)}" data-counts="${c.staff}|${c.patients}|${c.documents}">Delete…</button>
            </div>`}</td>
        </tr>`).join("")}
      </tbody></table></div>
      <div class="hint" style="margin-top:10px"><b>On hold</b> keeps every record and blocks sign-in until you switch it back on — the reversible option for a clinic that is pausing. <b>Delete</b> erases the clinic and its charts for good.</div>`;

      list.querySelectorAll("[data-hold]").forEach((b) => b.addEventListener("click", () => holdClinic(b)));
      list.querySelectorAll("[data-del-clinic]").forEach((b) => b.addEventListener("click", () => confirmDeleteClinic(b)));
    };

    /* Suspending is reversible and loses nothing, so it asks once and does it.
       Deleting is neither, so it gets the typed-name dialog below. */
    async function holdClinic(btn) {
      const wasActive = btn.dataset.active === "1";
      if (wasActive) {
        const ok = await confirmModal({
          title: "Put this clinic on hold?",
          body: "Every record stays exactly where it is. Nobody at the clinic can sign in until you reactivate it, and anyone signed in now is signed out.",
          confirmLabel: "Put on hold",
          cancelLabel: "Cancel",
          danger: true,
        });
        if (!ok) return;
      }
      btn.disabled = true;
      const r = await T.setClinicActive(btn.dataset.hold, !wasActive);
      if (r && r.error) { btn.disabled = false; alertBanner(r.error); return; }
      showToast(wasActive ? "Clinic put on hold." : "Clinic reactivated.", { tone: "good" });
      await refresh();
    }

    function confirmDeleteClinic(btn) {
      const name = btn.dataset.name;
      const [staff, patients, docs] = (btn.dataset.counts || "0|0|0").split("|");
      const m = showModal(`
<h2>Delete ${esc(name)}?</h2>
<div class="banner warn" style="margin-top:4px">
  <b>This cannot be undone.</b> Deleting removes the clinic and everything filed under it:
  <b>${esc(staff)}</b> staff account${staff === "1" ? "" : "s"}, <b>${esc(patients)}</b> patient chart${patients === "1" ? "" : "s"} and
  <b>${esc(docs)}</b> clinical document${docs === "1" ? "" : "s"}, along with its schedule and activity log. There is no backup on our side.
</div>
<p style="font-size:12.5px; color:var(--muted)">If the clinic is pausing rather than leaving, close this and use <b>Put on hold</b> instead — that keeps every record and simply blocks sign-in.</p>
<div class="field"><label>Type <b>${esc(name)}</b> to confirm</label>
  <input id="delClinicName" autocapitalize="off" spellcheck="false" placeholder="${esc(name)}" /></div>
<div class="error" id="delClinicErr" style="color:var(--danger); font-size:12.5px; min-height:16px"></div>
<div class="modal-actions">
  <button class="btn" id="delClinicCancel">Cancel</button>
  <button class="btn danger" id="delClinicGo" disabled>Delete permanently</button>
</div>`);
      const input = m.querySelector("#delClinicName");
      const go = m.querySelector("#delClinicGo");
      const matches = () => input.value.trim().toLowerCase() === name.trim().toLowerCase();
      input.addEventListener("input", () => { go.disabled = !matches(); });
      input.focus();
      m.querySelector("#delClinicCancel").addEventListener("click", closeModal);
      go.addEventListener("click", async () => {
        go.disabled = true; go.textContent = "Deleting…";
        const r = await T.deleteClinic(btn.dataset.delClinic, input.value.trim());
        if (r && r.error) {
          m.querySelector("#delClinicErr").textContent = r.error;
          go.disabled = false; go.textContent = "Delete permanently";
          return;
        }
        closeModal();
        alertBanner(`${name} and all of its records have been deleted.`);
        await refresh();
      });
    }

    /* Bound after `refresh` exists and handed it: approving into a new clinic
       creates one, and a clinics table that still shows the old list makes it
       look as though nothing happened. */
    bindAccessRequests(user, refresh);

    document.getElementById("nc-gen").addEventListener("click", () => {
      document.getElementById("nc-pw").value = genTempPassword();
    });

    document.getElementById("nc-create").addEventListener("click", async () => {
      const btn = document.getElementById("nc-create");
      const fields = {
        clinicName: document.getElementById("nc-clinic").value.trim(),
        ownerName: document.getElementById("nc-name").value.trim(),
        ownerEmail: document.getElementById("nc-email").value.trim(),
        password: document.getElementById("nc-pw").value,
      };
      say("", true);
      btn.disabled = true;
      try {
        const r = await T.createClinic(fields);
        if (r.error) { say(r.error, false); return; }
        say("", true);
        /* The password is shown ONCE, here. It is stored hashed and cannot be
           read back — a lost one is reset from the clinic's own Facility Admin,
           not recovered — so the handoff panel stays put until the operator
           navigates away, rather than clearing itself on a timer. */
        document.getElementById("nc-handoff").innerHTML = `
          <div class="banner good" style="margin-top:10px">
            <b>${esc(r.clinic.name)} is ready.</b>
            <div style="margin-top:8px; font-size:13px; line-height:1.7">
              Sign-in email: <b>${esc(r.admin.email)}</b><br/>
              Temporary password: <b id="nc-temp">${esc(r.temporaryPassword)}</b>
            </div>
            <div style="font-size:12px; color:var(--muted); margin-top:8px">Send these to ${esc(r.admin.name)}. This password is shown once and can't be looked up again — if it's lost, they reset it from their own Facility Admin.</div>
            <button class="btn small" id="nc-copy" type="button" style="margin-top:8px">Copy details</button>
          </div>`;
        const copy = document.getElementById("nc-copy");
        if (copy) copy.addEventListener("click", async () => {
          const text = `TheraChart — ${r.clinic.name}\nSign in at: ${location.origin}\nEmail: ${r.admin.email}\nTemporary password: ${r.temporaryPassword}\n\nYou'll be asked to choose your own password when you first sign in.`;
          try { await navigator.clipboard.writeText(text); copy.textContent = "Copied"; }
          catch { copy.textContent = "Press ⌘C to copy"; }
        });
        ["nc-clinic", "nc-name", "nc-email", "nc-pw"].forEach((id) => { document.getElementById(id).value = ""; });
        await refresh();
      } finally { btn.disabled = false; }
    });

    refresh();
  }

  /* ================= THEME (per device) ================= */
  const LS_THEME = "therachart.theme"; // "light" | "dark" | "system"
  function getThemePref() {
    try {
      const v = localStorage.getItem(LS_THEME);
      return v === "dark" || v === "system" ? v : "light";
    } catch (_) { return "light"; }
  }
  function applyTheme(pref) {
    const mode = pref === "dark" || pref === "system" ? pref : "light";
    const root = document.documentElement;
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (mode === "system") {
      root.removeAttribute("data-theme");
      if (meta) meta.setAttribute("content", "light dark");
    } else {
      root.setAttribute("data-theme", mode);
      if (meta) meta.setAttribute("content", mode);
    }
  }
  function setThemePref(pref) {
    const mode = pref === "dark" || pref === "system" ? pref : "light";
    try { localStorage.setItem(LS_THEME, mode); } catch (_) { }
    applyTheme(mode);
  }
  applyTheme(getThemePref());

  /* ================= GLOBAL QUICK-JUMP PALETTE (⌘K / Ctrl+K / /) ================= */
  function openQuickJump(user) {
    if (!user || !S.canAccessEmr(user)) return;
    if (modalRoot.querySelector(".modal")) return;
    const m = showModal(`
      <h2>Quick jump</h2>
      <div class="pat-search" style="margin-top:8px">
        <svg class="pat-search-ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="qjInput" type="search" autocomplete="off" spellcheck="false" placeholder="Jump to a patient, note text, or screen…" />
      </div>
      <div id="qjList" class="qj-list" role="listbox" aria-label="Quick jump results"></div>
      <div class="qj-foot"><span class="hint">↑↓ to move · Enter to open · Esc to close</span></div>
    `);
    const input = m.querySelector("#qjInput");
    const listEl = m.querySelector("#qjList");
    let active = 0;
    const getItems = () => [...listEl.querySelectorAll(".qj-item")];
    const screens = [
      { label: "Dashboard", sub: "Work queue & clinic overview", href: "#/dashboard" },
      { label: "Patients", sub: "Search or browse all patients", href: "#/patients" },
      { label: "Scan documents", sub: "Scan paper records or upload PDFs", href: "#/scan" },
      { label: "Calendar", sub: "Day & week clinic schedule", href: "#/calendar" },
      { label: "New patient intake", sub: "Register a new patient", href: "#/intake" },
      { label: "My Profile", sub: "Appearance, security & preferences", href: "#/profile" },
    ];
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      const rows = [];
      if (!q) {
        const recents = getRecentPatients().slice(0, 5);
        if (recents.length) {
          rows.push(`<div class="qj-group">Recent patients</div>`);
          recents.forEach((p) => rows.push(`<a class="qj-item" role="option" href="#/patient/${p.id}"><b>${esc(S.patientName(p))}</b><small>${esc([p.dob ? `${age(p.dob)} y` : "", p.phone].filter(Boolean).join(" · "))}</small></a>`));
        }
        rows.push(`<div class="qj-group">Screens</div>`);
        screens.forEach((s) => rows.push(`<a class="qj-item" role="option" href="${s.href}"><b>${esc(s.label)}</b><small>${esc(s.sub)}</small></a>`));
      } else {
        const pats = patMatches(q).slice(0, 6);
        if (pats.length) {
          rows.push(`<div class="qj-group">Patients</div>`);
          pats.forEach((p) => rows.push(`<a class="qj-item" role="option" href="#/patient/${p.id}"><b>${esc(S.patientName(p))}</b><small>${esc([p.dob ? `${age(p.dob)} y` : "", p.phone, p.referringPhysician].filter(Boolean).join(" · "))}</small></a>`));
        }
        const docHits = typeof searchDocsFullText === "function" ? searchDocsFullText(q, { limit: 5 }) : [];
        if (docHits.length) {
          rows.push(`<div class="qj-group">Notes &amp; findings</div>`);
          docHits.forEach((h) => rows.push(`<a class="qj-item" role="option" href="#/doc/${h.doc.id}"><b>${esc(S.patientName(h.patient))} · ${esc(h.doc.title)}</b><small>${esc(h.snippet)}</small></a>`));
        }
        const scrHits = screens.filter((s) => (s.label + " " + s.sub).toLowerCase().includes(q));
        if (scrHits.length) {
          rows.push(`<div class="qj-group">Screens</div>`);
          scrHits.forEach((s) => rows.push(`<a class="qj-item" role="option" href="${s.href}"><b>${esc(s.label)}</b><small>${esc(s.sub)}</small></a>`));
        }
        if (!rows.length) rows.push(`<div class="pat-hint">Nothing matches “${esc(input.value.trim())}”.</div>`);
      }
      listEl.innerHTML = rows.join("");
      active = 0;
      const items = getItems();
      items.forEach((el, i) => {
        el.classList.toggle("on", i === 0);
        el.addEventListener("click", () => closeModal());
      });
    };
    const paint = () => getItems().forEach((el, i) => el.classList.toggle("on", i === active));
    input.addEventListener("input", draw);
    input.addEventListener("keydown", (e) => {
      const items = getItems();
      if (!items.length) return;
      if (e.key === "ArrowDown") { e.preventDefault(); active = (active + 1) % items.length; paint(); items[active].scrollIntoView({ block: "nearest" }); }
      else if (e.key === "ArrowUp") { e.preventDefault(); active = (active - 1 + items.length) % items.length; paint(); items[active].scrollIntoView({ block: "nearest" }); }
      else if (e.key === "Enter") { e.preventDefault(); const href = items[active].getAttribute("href"); closeModal(); if (href) location.hash = href; }
    });
    draw();
    input.focus();
  }

  /* ================= PROFILE ================= */

  function profileView(user) {
    const theme = getThemePref();
    const idleMins = getIdleLockMins();
    return `
<div class="page-head"><div><h1>My Profile</h1></div></div>
<div class="cards-2">
  <div class="card">
    <h2>Therapist information</h2>
    <table class="list"><tbody>
      <tr><td style="color:var(--muted)">Name</td><td>${esc(user.name)}</td></tr>
      <tr><td style="color:var(--muted)">Role</td><td>${esc(roleLabel(user))}</td></tr>
      ${user.license ? `
      <tr><td style="color:var(--muted)">License number</td><td class="num">${esc(user.license.number)}</td></tr>
      <tr><td style="color:var(--muted)">License expires</td><td class="num">${fmtDate(user.license.expires)}
        ${S.licenseExpired(user) ? '<span class="chip bad">expired</span>' : S.licenseExpiresSoon(user) ? '<span class="chip warn">expiring soon</span>' : '<span class="chip good">valid</span>'}</td></tr>` : ""}
      <tr><td style="color:var(--muted)">Account status</td><td>${user.active ? '<span class="chip good">active</span>' : '<span class="chip bad">voided</span>'}</td></tr>
    </tbody></table>
    ${S.licenseExpired(user) ? `<div class="banner bad" style="margin-top:12px">Your license has expired — EMR access and document creation/editing are disabled until an administrator updates it.</div>` : ""}
  </div>
  <div class="card">
    <h2>Sign-in &amp; security</h2>
    <table class="list"><tbody>
      <tr><td style="color:var(--muted)">Login email</td><td>${esc(user.email || "—")}</td></tr>
      <tr><td style="color:var(--muted)">Sign-in method</td><td>${user.authProvider === "google" ? '<span class="chip muted">Google account</span>' : "Email &amp; password"}</td></tr>
      ${user.authProvider === "google" ? "" : `<tr><td style="color:var(--muted)">Password</td><td>••••••••</td></tr>`}
    </tbody></table>
    ${user.authProvider === "google"
      ? `<p style="font-size:12.5px; color:var(--muted); margin:12px 0 0">You sign in with your Google account, so there's no separate TheraChart password to manage here.</p>`
      : `<button class="btn" id="openPwBtn" style="margin-top:12px">Change password</button>`}
    <hr class="prof-sep" />
    <div class="field" style="margin-bottom:8px">
      <label for="idleLockSel">Auto-lock this device when idle</label>
      <select id="idleLockSel">
        <option value="0"${idleMins === 0 ? " selected" : ""}>Off</option>
        <option value="5"${idleMins === 5 ? " selected" : ""}>After 5 minutes</option>
        <option value="15"${idleMins === 15 ? " selected" : ""}>After 15 minutes</option>
        <option value="30"${idleMins === 30 ? " selected" : ""}>After 30 minutes</option>
      </select>
      <div class="hint">Helpful on shared clinic tablets or front-desk computers. Locking keeps open drafts untouched.</div>
    </div>
    <button class="btn small" id="lockNowBtn" type="button">Lock screen now</button>
  </div>
  <div class="card">
    <h2>Appearance, sound &amp; feel</h2>
    <div class="field" style="margin-bottom:14px">
      <label>Theme (this device)</label>
      <div class="seg-group" role="radiogroup" aria-label="Theme">
        <button class="seg-btn${theme === "light" ? " on" : ""}" type="button" data-theme-pick="light" aria-pressed="${theme === "light"}">Light</button>
        <button class="seg-btn${theme === "dark" ? " on" : ""}" type="button" data-theme-pick="dark" aria-pressed="${theme === "dark"}">Dark</button>
        <button class="seg-btn${theme === "system" ? " on" : ""}" type="button" data-theme-pick="system" aria-pressed="${theme === "system"}">System</button>
      </div>
      <div class="hint">Saved on this device only. Dark theme eases eye strain during late charting.</div>
    </div>
    <label class="feel-toggle"><input type="checkbox" id="feelSounds" ${window.TheraFeel && window.TheraFeel.soundsOn() ? "checked" : ""} />
      <span><b>Play a sound when a note is signed</b><small>A soft click on Sign &amp; lock. Saved on this device only — turn it off for quiet rooms.</small></span></label>
    <button class="btn small" id="feelTest" type="button" style="margin-top:10px">Play it</button>
  </div>
</div>`;
  }

  function bindProfile(user) {
    document.querySelectorAll("[data-theme-pick]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const pick = btn.dataset.themePick;
        setThemePref(pick);
        document.querySelectorAll("[data-theme-pick]").forEach((b) => {
          const on = b.dataset.themePick === pick;
          b.classList.toggle("on", on);
          b.setAttribute("aria-pressed", on ? "true" : "false");
        });
        showToast(`Theme set to ${cap(pick)}`);
      })
    );
    const idleSel = document.getElementById("idleLockSel");
    if (idleSel) idleSel.addEventListener("change", () => {
      const m = Number(idleSel.value) || 0;
      setIdleLockMins(m);
      showToast(m ? `Auto-lock set to ${m} minutes` : "Auto-lock turned off");
    });
    const lockBtn = document.getElementById("lockNowBtn");
    if (lockBtn) lockBtn.addEventListener("click", () => showIdleLock());

    const feelBox = document.getElementById("feelSounds");
    if (feelBox && window.TheraFeel) {
      feelBox.addEventListener("change", () => {
        window.TheraFeel.setSounds(feelBox.checked);
        if (feelBox.checked) window.TheraFeel.playPop();
      });
      document.getElementById("feelTest").addEventListener("click", () => window.TheraFeel.signed("Signed &amp; locked"));
    }
    const openBtn = document.getElementById("openPwBtn");
    if (!openBtn) return; // Google accounts have no local password to change
    openBtn.addEventListener("click", () => {
      const m = showModal(`
        <h2>Change password</h2>
        <div class="field"><label>Current password</label><input id="curPw" type="password" autocomplete="current-password" /></div>
        <div class="field"><label>New password (at least 8 characters)</label><input id="newPw" type="password" autocomplete="new-password" /></div>
        <div class="field"><label>Confirm new password</label><input id="confPw" type="password" autocomplete="new-password" /></div>
        <div id="pwMsg" style="font-size:12.5px; min-height:18px; margin:2px 0 4px"></div>
        <div class="modal-actions">
          <button class="btn" id="pwCancel">Cancel</button>
          <button class="btn primary" id="pwSave">Update password</button>
        </div>`);
      m.querySelector("#pwCancel").addEventListener("click", closeModal);
      const curEl = m.querySelector("#curPw");
      curEl.focus();
      const btn = m.querySelector("#pwSave");
      const submit = async () => {
        const cur = m.querySelector("#curPw").value;
        const nw = m.querySelector("#newPw").value;
        const cf = m.querySelector("#confPw").value;
        const msg = m.querySelector("#pwMsg");
        const fail = (t) => { msg.style.color = "var(--danger)"; msg.textContent = t; };
        if (nw.length < 8) return fail("New password must be at least 8 characters.");
        if (nw !== cf) return fail("New passwords don't match.");
        msg.style.color = "var(--muted)"; msg.textContent = "Updating…"; btn.disabled = true;
        const err = await window.TheraSync.changePassword({ currentPassword: cur, newPassword: nw });
        btn.disabled = false;
        if (err) return fail(err);
        msg.style.color = "var(--good)"; msg.textContent = "Password updated.";
        setTimeout(closeModal, 900);
      };
      btn.addEventListener("click", submit);
      m.querySelector("#confPw").addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
    });
  }

  /* ================= boot ================= */

  // Global keyboard shortcuts: ⌘K/Ctrl+K or '/' opens Quick Jump; ⌘S/Ctrl+S reassures autosave.
  // Capture on window so shortcuts work reliably across Chrome layouts before bubbling.
  window.addEventListener("keydown", (e) => {
    const user = S.currentUser();
    if (!user || idleLocked) return;
    const key = (e.key || "").toLowerCase();
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (key === "k" || e.code === "KeyK")) {
      e.preventDefault();
      e.stopPropagation();
      if (modalRoot.querySelector("#qjInput")) closeModal();
      else openQuickJump(user);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (key === "s" || e.code === "KeyS")) {
      e.preventDefault();
      e.stopPropagation();
      showToast("All changes are already autosaved.", { tone: "good", duration: 2200 });
      return;
    }
    if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && (e.key === "/" || e.code === "Slash")) {
      const t = e.target;
      const editing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (!editing && !modalRoot.querySelector(".modal")) {
        e.preventDefault();
        openQuickJump(user);
      }
    }
  }, true);

  // Hide the mobile bottom tab bar while the on-screen keyboard is open so
  // iOS Safari doesn't float/stick fixed bottom chrome above the keyboard on scroll.
  {
    const NON_TEXT_TYPES = new Set([
      "checkbox", "radio", "button", "submit", "reset", "file", "range", "color",
      "hidden", "image", "date", "time", "month", "week", "datetime-local",
    ]);
    const isTextControl = (el) => {
      if (!el || el.nodeType !== 1) return false;
      if (el.isContentEditable) return true;
      if (el.tagName === "TEXTAREA") return !el.readOnly && !el.disabled;
      if (el.tagName === "INPUT") {
        const t = (el.type || "text").toLowerCase();
        return !NON_TEXT_TYPES.has(t) && !el.readOnly && !el.disabled;
      }
      return false;
    };
    const isMobileKbEnv = () =>
      window.innerWidth <= 720 &&
      (window.matchMedia
        ? (window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(hover: none)").matches)
        : ("ontouchstart" in window));

    let kbBlurTimer = null;
    const setKbOpen = (on) => document.documentElement.classList.toggle("kb-open", !!on);
    const syncKbState = () => {
      if (window.innerWidth > 720) { setKbOpen(false); return; }
      const focused = isMobileKbEnv() && isTextControl(document.activeElement);
      const vv = window.visualViewport;
      const shrunk = !!(vv && (window.innerHeight - vv.height) > 150);
      setKbOpen(focused || shrunk);
    };

    document.addEventListener("focusin", (e) => {
      clearTimeout(kbBlurTimer);
      if (isMobileKbEnv() && isTextControl(e.target)) setKbOpen(true);
    });
    document.addEventListener("focusout", () => {
      clearTimeout(kbBlurTimer);
      kbBlurTimer = setTimeout(() => {
        if (!isTextControl(document.activeElement)) syncKbState();
      }, 120);
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", () => {
        // Never clear kb-open while a text control still has focus — iOS Safari
        // fires visualViewport resize during scroll/address-bar transitions.
        syncKbState();
      });
    }
    window.addEventListener("hashchange", () => {
      clearTimeout(kbBlurTimer);
      if (!isTextControl(document.activeElement)) setKbOpen(false);
    });
  }

  // Guard against closing the tab with unsynced changes or unfiled scanned pages.
  window.addEventListener("beforeunload", (e) => {
    const sy = window.TheraSync;
    const hasUnsynced = !!(sy && sy.mode !== "local" && sy.dirty > 0);
    const hasUnfiledScan = !!(scanJob && (scanJob.pages.length || scanJob.pdf));
    if (hasUnsynced || hasUnfiledScan) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  // Catch unexpected runtime errors outside render() so the user isn't left in silence.
  let lastErrorToastAt = 0;
  function noteGlobalError(err) {
    const now = Date.now();
    if (now - lastErrorToastAt < 4000) return;
    lastErrorToastAt = now;
    const msg = (err && err.message) ? String(err.message) : String(err || "Unexpected error");
    if (/AbortError|ResizeObserver/i.test(msg)) return;
    console.error("[app] uncaught:", err);
    showToast("Something went wrong — your saved records are safe.", {
      tone: "bad",
      actionLabel: "Reload",
      onAction: () => location.reload(),
      duration: 6000,
    });
  }
  window.addEventListener("error", (e) => noteGlobalError(e.error || e.message));
  window.addEventListener("unhandledrejection", (e) => noteGlobalError(e.reason));

  // Subscribe to sync status transitions once sync.js has loaded right after app.js.
  setTimeout(() => {
    if (window.TheraSync && window.TheraSync.onStatusChange) {
      window.TheraSync.onStatusChange((sy, ev) => {
        updateSysBanner();
        if (ev === "reconnected-synced") showToast("Back online — queued changes synced.", { tone: "good" });
        else if (ev === "recovered") showToast("Synced with clinic server.", { tone: "good" });
      });
    }
  }, 0);

  window.TheraRender = render; // the sync layer re-renders after remote pulls
  window.addEventListener("hashchange", (e) => {
    if (closeFocusOverlay) closeFocusOverlay();
    noteNavigation(e.oldURL ? (new URL(e.oldURL).hash || "") : "", location.hash || "");
    /* Logged out, the hash is the visitor's explicit choice, so it outranks the
       remembered showLogin. Without this, Back from #/signin to #/ left
       showLogin === true and render() drew the login card over the landing —
       the browser moved but the screen did not. */
    const h = location.hash || "";
    if (h === SIGNIN_ROUTE) showLogin = true;
    else if (h === "" || h === "#/") showLogin = false;
    const from = e.oldURL ? (new URL(e.oldURL).hash || "") : "";
    const seqAtChange = shellSeq;
    /* Only a navigation animates. The sync layer's re-renders (TheraRender) and
       a save's own render() go straight through, so data arriving never makes
       the page slide. The scroll is put back INSIDE the transition so the new
       page is captured where it will rest, not jumped afterwards. */
    const draw = () => {
      // already drawn for this hash since the event fired — don't draw it twice
      if (shellSeq !== seqAtChange && shellHash === (location.hash || "#/dashboard")) return;
      // finally: a screen whose binding throws part-way has still been drawn,
      // and its heading should still be announced
      try { render(); } finally { focusRouteHeading(); }
      window.scrollTo(0, scrollMem[location.hash || "#/dashboard"] || 0);
    };
    /* Already on screen (sign-in draws the dashboard itself, then sets the
       hash): nothing to animate, and a transition here would only snapshot the
       page while the user may already be tapping it. */
    const alreadyDrawn = shellHash === (h || "#/dashboard");
    if (window.TheraFeel && !alreadyDrawn) window.TheraFeel.navigate(from, h, draw); else draw();
  });
  // remember scroll position per screen so Back returns you where you were
  window.addEventListener("scroll", () => { scrollMem[location.hash || "#/dashboard"] = window.scrollY; }, { passive: true });
  render();
})();
