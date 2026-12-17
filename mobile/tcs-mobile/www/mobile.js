/* ==========================================================================
   TCS MOBILE v1.1 — Mobile Navigation, Left/Right Drawers, Touch & GPS MGRS
   ========================================================================== */
(function () {
  "use strict";

  const MOBILE_BP = 920;
  const TCS_MOBILE_VERSION = "2.42";
  const TCS_MOBILE_VERSION_CODE = 242;
  const GITHUB_VERSION_JSON_URL = "https://raw.githubusercontent.com/s5g0102zone1/tcs/main/mobile/builds/android/version.json";
  const isMobileViewport = () => window.innerWidth <= MOBILE_BP;

  function showToast(msg) {
    let el = document.getElementById("tcsMobileToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "tcsMobileToast";
      el.className = "tcs-mobile-toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("is-visible");
    clearTimeout(el._tid);
    el._tid = setTimeout(() => el.classList.remove("is-visible"), 3200);
  }

  function setDrawerOpen(open) {
    if (open) document.body.classList.remove("tcs-mobile-roster-open");
    document.body.classList.toggle("tcs-mobile-drawer-open", Boolean(open));
  }

  function setRosterOpen(open) {
    if (open) document.body.classList.remove("tcs-mobile-drawer-open");
    document.body.classList.toggle("tcs-mobile-roster-open", Boolean(open));
  }

  function closeAllDrawers() {
    document.body.classList.remove("tcs-mobile-drawer-open", "tcs-mobile-roster-open");
  }

  function syncLoginBodyClass() {
    const loginScreen = document.getElementById("loginScreen");
    const isLogin = Boolean(loginScreen && loginScreen.classList.contains("active"));
    document.body.classList.toggle("tcs-login-active", isLogin);
    if (isLogin) closeAllDrawers();
  }

  function initServiceWorker() {
    if (window.__TCS_IS_NATIVE_MOBILE) return;
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  function initKeyboardViewportFix() {
    const vv = window.visualViewport;
    const baseHeight = window.innerHeight;
    const updateKb = () => {
      if (!isMobileViewport()) {
        document.body.classList.remove("tcs-keyboard-open");
        return;
      }
      const curH = vv ? vv.height : window.innerHeight;
      const focusedInput = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/i.test(document.activeElement.tagName);
      const isKb = Boolean(focusedInput && curH < baseHeight - 130);
      document.body.classList.toggle("tcs-keyboard-open", isKb);
      if (isKb) {
        const msgs = document.getElementById("messagesContainer");
        if (msgs) msgs.scrollTop = msgs.scrollHeight;
      }
    };
    if (vv) {
      vv.addEventListener("resize", updateKb);
    }
    window.addEventListener("resize", updateKb);
    document.addEventListener("focusin", () => setTimeout(updateKb, 120));
    document.addEventListener("focusout", () => setTimeout(updateKb, 120));
  }

  function initLoginTopbarPlacement() {
    const leftContent = document.querySelector(".login-left-content");
    const leftFooter = leftContent?.querySelector(".login-left-footer");
    const lanPill = leftFooter?.querySelector(".lan-security-pill");
    const toolbar = document.querySelector(".login-right-panel .card-window-toolbar");
    if (!leftContent || !toolbar) return;

    const placeToolbar = () => {
      if (isMobileViewport()) {
        let utilBar = leftContent.querySelector(".tcs-mobile-login-utilbar");
        if (!utilBar) {
          utilBar = document.createElement("div");
          utilBar.className = "tcs-mobile-login-utilbar";
          leftContent.insertBefore(utilBar, leftContent.firstChild);
        }
        if (lanPill && lanPill.parentNode !== utilBar) {
          utilBar.appendChild(lanPill);
        }
        if (toolbar.parentNode !== utilBar) {
          utilBar.appendChild(toolbar);
        }
      } else {
        const rightPanel = document.querySelector(".login-right-panel");
        if (rightPanel && toolbar.parentNode !== rightPanel) {
          rightPanel.insertBefore(toolbar, rightPanel.firstChild);
        }
        if (leftFooter && lanPill && lanPill.parentNode !== leftFooter) {
          leftFooter.insertBefore(lanPill, leftFooter.firstChild);
        }
      }
    };
    placeToolbar();
    window.addEventListener("resize", placeToolbar);
  }

  function initLanProbeWidget() {
    const serverInput = document.getElementById("serverUrlInput");
    const loginErr = document.getElementById("loginErrorMsg");
    if (!serverInput || document.getElementById("tcsMobileLanProbe")) return;

    const bar = document.createElement("div");
    bar.id = "tcsMobileLanProbe";
    bar.className = "tcs-mobile-lan-probe";
    bar.innerHTML =
      '<span id="tcsMobileLanProbeText">Tražim TCS poslužitelj na Wi-Fi mreži...</span>' +
      '<div class="tcs-mobile-lan-probe-actions">' +
      '<button type="button" id="tcsMobileScanWifiBtn" class="tcs-mobile-lan-probe-btn is-scan" title="Automatski pronađi TCS poslužitelj na Wi-Fi mreži">🔍 Traži</button>' +
      '<button type="button" id="tcsMobileLanProbeBtn" class="tcs-mobile-lan-probe-btn" title="Provjeri vezu">↻</button>' +
      "</div>";

    const anchor = serverInput.closest(".pill-field-group");
    if (anchor && anchor.parentNode) {
      anchor.parentNode.insertBefore(bar, loginErr || anchor.nextSibling);
    }

    const txt = document.getElementById("tcsMobileLanProbeText");
    const btn = document.getElementById("tcsMobileLanProbeBtn");
    const scanBtn = document.getElementById("tcsMobileScanWifiBtn");

    function buildTarget(raw) {
      const cleaned = String(raw || "").trim().replace(/\/+$/, "");
      if (!cleaned) return "";
      if (/^https?:\/\//i.test(cleaned)) return cleaned;
      const proto = (!window.__TCS_IS_NATIVE_MOBILE && /^https?:$/i.test(location.protocol)) ? location.protocol : "https:";
      return /:\d+$/.test(cleaned) ? `${proto}//${cleaned}` : `${proto}//${cleaned}:3000`;
    }

    function applyDiscoveredServer(info) {
      if (!info || !info.found || !info.ip) {
        bar.className = "tcs-mobile-lan-probe is-offline";
        const subHint = info && info.subnet ? ` (${info.subnet})` : "";
        if (txt) txt.textContent = `○ Poslužitelj nije pronađen na Wi-Fi${subHint}`;
        return;
      }
      const hostPort = `${info.ip}:${info.port || 3000}`;
      const fullUrl = `${info.protocol || "https"}://${hostPort}`;
      serverInput.value = hostPort;
      try {
        localStorage.setItem("tcsMobileLastServerUrl", fullUrl);
      } catch (_) {}
      bar.className = "tcs-mobile-lan-probe is-online";
      const hName = info.hostname ? `${info.hostname} • ` : "";
      const onlineStr = typeof info.onlineCount === "number" ? ` • ${info.onlineCount} online` : "";
      if (txt) txt.textContent = `● ${hName}${hostPort}${onlineStr}`;
      try {
        if (window.__tcsMapCtrl && typeof window.__tcsMapCtrl.setTileBaseUrl === "function") {
          window.__tcsMapCtrl.setTileBaseUrl(fullUrl);
        }
      } catch (_) {}
      showToast(`Pronađen TCS poslužitelj: ${hostPort}`);
    }

    window.__tcsOnServerDiscovered = applyDiscoveredServer;

    function triggerWifiDiscovery() {
      if (window.TcsNetwork && typeof window.TcsNetwork.discoverServer === "function") {
        bar.className = "tcs-mobile-lan-probe";
        if (txt) txt.textContent = "🔍 Skeniram Wi-Fi mrežu za TCS poslužitelj...";
        const curVal = (serverInput.value || "").trim();
        try {
          window.TcsNetwork.discoverServer(curVal, 3000);
        } catch (_) {
          runProbe(false);
        }
        return;
      }
      // Web/PWA fallback: fetch server LAN IP from /mobile-status or probe current origin
      runProbe(false);
    }

    async function runProbe(autoDiscoverOnFail) {
      const url = buildTarget(serverInput.value);
      if (!url) {
        if (autoDiscoverOnFail && window.TcsNetwork && typeof window.TcsNetwork.discoverServer === "function") {
          triggerWifiDiscovery();
          return;
        }
        bar.className = "tcs-mobile-lan-probe is-offline";
        if (txt) txt.textContent = "○ Spoji se na Wi-Fi i klikni 🔍 Traži";
        return;
      }
      if (txt) txt.textContent = "Provjeravam vezu...";
      const t0 = performance.now();
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const tid = setTimeout(() => { try { ctrl?.abort(); } catch (_) {} }, 2200);
      try {
        const r = await fetch(`${url}/api/health`, { cache: "no-store", signal: ctrl ? ctrl.signal : undefined });
        clearTimeout(tid);
        if (!r.ok) throw new Error("HTTP " + r.status);
        const data = await r.json();
        const ms = Math.max(1, Math.round(performance.now() - t0));
        // If native APK connected to a LAN server that reports its own lanIp/port, remember it
        if (window.__TCS_IS_NATIVE_MOBILE) {
          try { localStorage.setItem("tcsMobileLastServerUrl", url); } catch (_) {}
        }
        const onlineCnt = typeof data?.onlineCount === "number" ? ` • ${data.onlineCount} online` : "";
        const hostLbl = data?.hostname ? `${data.hostname} • ` : "";
        bar.className = "tcs-mobile-lan-probe is-online";
        if (txt) txt.textContent = `● ${hostLbl}${data?.tls ? "TLS" : "LAN"} • ${ms} ms${onlineCnt}`;
      } catch (_) {
        clearTimeout(tid);
        if (autoDiscoverOnFail && window.TcsNetwork && typeof window.TcsNetwork.discoverServer === "function") {
          triggerWifiDiscovery();
          return;
        }
        bar.className = "tcs-mobile-lan-probe is-offline";
        if (txt) txt.textContent = "○ Poslužitelj nedostupan — klikni 🔍 Traži";
      }
    }

    btn?.addEventListener("click", () => runProbe(false));
    scanBtn?.addEventListener("click", triggerWifiDiscovery);
    window.__tcsRescanWifiServer = () => runProbe(true);

    let deb = null;
    serverInput.addEventListener("input", () => {
      clearTimeout(deb);
      deb = setTimeout(() => runProbe(false), 450);
    });
    setTimeout(() => runProbe(true), 300);
  }

  function initWakeAndHaptics() {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        window.dispatchEvent(new Event("resize"));
      }
    });
    window.addEventListener("online", () => {
      showToast("Wi-Fi veza obnovljena — provjeravam poslužitelj...");
      if (document.body.classList.contains("tcs-login-active") && typeof window.__tcsRescanWifiServer === "function") {
        setTimeout(() => window.__tcsRescanWifiServer(), 500);
      }
    });
    window.addEventListener("offline", () => {
      showToast("Wi-Fi veza prekinuta — čekam ponovno spajanje...");
    });
    // Subtle haptic vibration on Android when toast notifications arrive (urgent / ACK / MEDEVAC)
    const toastStack = document.getElementById("tcsToastStack");
    if (toastStack && typeof navigator.vibrate === "function") {
      new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.addedNodes && m.addedNodes.length > 0) {
            try { navigator.vibrate(35); } catch (_) {}
            break;
          }
        }
      }).observe(toastStack, { childList: true });
    }
  }

  function initDrawersAndGestures() {
    const shell = document.getElementById("tccShell") || document.body;

    const backdrop = document.createElement("div");
    backdrop.id = "tcsMobileDrawerBackdrop";
    backdrop.className = "tcs-mobile-drawer-backdrop";
    backdrop.addEventListener("click", closeAllDrawers);
    shell.appendChild(backdrop);

    // Header hamburger opens LEFT sidebar drawer
    const headerBtn = document.getElementById("headerSidebarToggleBtn");
    if (headerBtn) {
      headerBtn.addEventListener(
        "click",
        (e) => {
          if (!isMobileViewport()) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          setDrawerOpen(!document.body.classList.contains("tcs-mobile-drawer-open"));
        },
        true
      );
    }

    // Sidebar internal hamburger closes LEFT sidebar drawer on mobile
    const compactBtn = document.getElementById("toggleCompactSidebarBtn");
    if (compactBtn) {
      compactBtn.addEventListener(
        "click",
        (e) => {
          if (!isMobileViewport()) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          setDrawerOpen(false);
        },
        true
      );
    }

    // Header right: add Online Users (Roster/DM) drawer toggle button
    const headerRight = document.querySelector(".tcc-header-right");
    if (headerRight && !document.getElementById("tcsMobileRosterBtn")) {
      const rosterBtn = document.createElement("button");
      rosterBtn.type = "button";
      rosterBtn.id = "tcsMobileRosterBtn";
      rosterBtn.className = "tcs-mobile-roster-btn";
      rosterBtn.title = "Korisnici u mreži / Privatne poruke (DM)";
      rosterBtn.innerHTML =
        '<span class="dot"></span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg><span id="tcsMobileRosterCount">0</span>';
      rosterBtn.addEventListener("click", () => {
        setRosterOpen(!document.body.classList.contains("tcs-mobile-roster-open"));
      });
      headerRight.insertBefore(rosterBtn, headerRight.firstChild);

      const syncCount = () => {
        const src = document.getElementById("inspRosterCount");
        const dst = document.getElementById("tcsMobileRosterCount");
        if (src && dst) dst.textContent = (src.textContent || "0").trim();
      };
      const srcEl = document.getElementById("inspRosterCount");
      if (srcEl) {
        new MutationObserver(syncCount).observe(srcEl, { childList: true, characterData: true, subtree: true });
      }
      syncCount();
    }

    // Add close (✕) button inside right roster header
    const inspHeader = document.querySelector(".tcc-insp-header");
    if (inspHeader && !document.getElementById("tcsMobileRosterCloseBtn")) {
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.id = "tcsMobileRosterCloseBtn";
      closeBtn.className = "tcs-mobile-roster-close";
      closeBtn.setAttribute("aria-label", "Zatvori popis korisnika");
      closeBtn.textContent = "✕";
      closeBtn.addEventListener("click", () => setRosterOpen(false));
      inspHeader.appendChild(closeBtn);
    }

    // Update hint text for mobile touch clarity
    if (isMobileViewport()) {
      const chHint = document.querySelector(".tcc-channel-hint");
      if (chHint) chHint.textContent = "Dodir na kanal za ulazak • Dodir na korisnika za privatni DM";
      const inspHint = document.querySelector(".tcc-insp-hint");
      if (inspHint) inspHint.textContent = "Dodir na korisnika za privatni DM • Dodir na sebe za profil";
    }

    // Tap own avatar to edit profile on mobile
    const avatarEl = document.getElementById("headerUserAvatar");
    if (avatarEl) {
      avatarEl.addEventListener("click", () => {
        if (!isMobileViewport()) return;
        const selfRow = document.querySelector("#inspRosterList .tcc-roster-item.is-self");
        if (selfRow) selfRow.click();
      });
    }

    // Close LEFT drawer automatically when selecting a channel, DM, rail view, modal button, or logout
    const sidebar = document.querySelector(".tcc-sidebar");
    if (sidebar) {
      sidebar.addEventListener("click", (e) => {
        if (!isMobileViewport()) return;
        const hit = e.target.closest(
          ".tcc-rail-item[data-rail-view], .tcc-channel-item, .tcc-channel-member-item, #logoutBtn, #openSettingsModalBtn, #openCreateGroupBtn, #openCreateChannelBtn"
        );
        if (hit && !e.target.closest(".tcc-leave-ch-x-btn")) {
          setTimeout(() => {
            setDrawerOpen(false);
            if (hit.getAttribute("data-rail-view") === "map") {
              setTimeout(() => window.dispatchEvent(new Event("resize")), 180);
              setTimeout(() => window.dispatchEvent(new Event("resize")), 420);
            }
          }, 110);
        }
      });
    }

    // Close RIGHT roster drawer automatically when tapping a user for DM or profile
    const roster = document.getElementById("inspRosterList");
    if (roster) {
      roster.addEventListener("click", (e) => {
        if (!isMobileViewport()) return;
        if (e.target.closest(".tcc-roster-item")) {
          setTimeout(() => setRosterOpen(false), 110);
        }
      });
    }

    // Edge swipe gestures: ignore horizontal scrolls inside map, toolbars, and quickbars
    let sx = 0;
    let sy = 0;
    let swipeIgnored = false;
    document.addEventListener(
      "touchstart",
      (e) => {
        swipeIgnored = false;
        if (!isMobileViewport() || document.body.classList.contains("tcs-login-active")) return;
        if (
          e.target &&
          e.target.closest(
            "#tacticalMapContainer, .tcc-map-toolbar, .tcc-map-header, .tcc-map-symbol-palette, .tcc-map-layers-bar, .tcc-channel-header-tools, .tcc-report-quickbar, .tcc-report-filter-bar, .tcc-report-type-switcher"
          )
        ) {
          swipeIgnored = true;
          return;
        }
        const t = e.touches[0];
        if (!t) return;
        sx = t.clientX;
        sy = t.clientY;
      },
      { passive: true }
    );
    document.addEventListener(
      "touchend",
      (e) => {
        if (swipeIgnored || !isMobileViewport() || document.body.classList.contains("tcs-login-active")) return;
        const t = e.changedTouches[0];
        if (!t) return;
        const dx = t.clientX - sx;
        const dy = Math.abs(t.clientY - sy);
        if (dy > 55) return;
        if (document.body.classList.contains("tcs-mobile-drawer-open") && dx < -65) {
          setDrawerOpen(false);
        } else if (document.body.classList.contains("tcs-mobile-roster-open") && dx > 65) {
          setRosterOpen(false);
        } else if (sx < 26 && dx > 65) {
          setDrawerOpen(true);
        } else if (sx > window.innerWidth - 26 && dx < -65) {
          setRosterOpen(true);
        }
      },
      { passive: true }
    );
  }

  function initBottomNav() {
    const shell = document.getElementById("tccShell") || document.body;
    const nav = document.createElement("nav");
    nav.id = "tcsMobileBottomNav";
    nav.className = "tcs-mobile-bottom-nav";
    nav.setAttribute("aria-label", "Mobilna navigacija");

    const tabs = [
      {
        key: "channels",
        railId: "railHomeChannelsBtn",
        badgeSrc: "unreadTotalBadge",
        label: "Kanali",
        svg: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>'
      },
      {
        key: "orders",
        railId: "railOrdersBtn",
        badgeSrc: "unreadOrdersBadge",
        label: "Zapovijedi",
        svg: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>'
      },
      {
        key: "board",
        railId: "railBoardBtn",
        badgeSrc: "openTasksBadge",
        info: true,
        label: "Ploča",
        svg: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>'
      },
      {
        key: "map",
        railId: "railMapBtn",
        badgeSrc: "mapItemsRailBadge",
        label: "Karta RH",
        svg: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>'
      }
    ];

    tabs.forEach((t) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tcs-mnav-btn" + (t.key === "channels" ? " is-active" : "");
      btn.dataset.mnavKey = t.key;
      btn.innerHTML = `${t.svg}<span>${t.label}</span><span class="tcs-mnav-badge${t.info ? " is-info" : ""}" data-mnav-badge="${t.key}">0</span>`;
      btn.addEventListener("click", () => {
        closeAllDrawers();
        const railBtn = document.getElementById(t.railId);
        if (railBtn) railBtn.click();
        syncNavState();
        if (t.key === "map") {
          const triggerMapFix = () => {
            window.dispatchEvent(new Event("resize"));
            try { window.__tcsMapCtrl && window.__tcsMapCtrl.resize(); } catch (_) {}
          };
          setTimeout(triggerMapFix, 60);
          setTimeout(triggerMapFix, 240);
          setTimeout(triggerMapFix, 520);
        }
      });
      nav.appendChild(btn);
    });

    shell.appendChild(nav);

    function syncNavState() {
      tabs.forEach((t) => {
        const railBtn = document.getElementById(t.railId);
        const mBtn = nav.querySelector(`[data-mnav-key="${t.key}"]`);
        if (mBtn && railBtn) {
          mBtn.classList.toggle("is-active", railBtn.classList.contains("active"));
        }
        const srcBadge = document.getElementById(t.badgeSrc);
        const dstBadge = nav.querySelector(`[data-mnav-badge="${t.key}"]`);
        if (srcBadge && dstBadge) {
          const val = (srcBadge.textContent || "").trim();
          const vis = srcBadge.style.display !== "none" && val !== "" && val !== "0";
          dstBadge.textContent = val;
          dstBadge.classList.toggle("is-visible", vis);
        }
      });
    }

    const rail = document.querySelector(".tcc-rail");
    if (rail) {
      new MutationObserver(syncNavState).observe(rail, {
        attributes: true,
        childList: true,
        subtree: true,
        characterData: true
      });
    }
    syncNavState();
  }

  function initGpsMgrsLocator() {
    const zoomControls = document.querySelector(".tcc-map-zoom-controls");
    if (!zoomControls || document.getElementById("tcsMobileGpsBtn")) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "tcsMobileGpsBtn";
    btn.className = "tcs-mobile-gps-btn";
    btn.title = "Moja GPS lokacija (MGRS)";
    btn.setAttribute("aria-label", "Moja GPS lokacija");
    btn.innerHTML =
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="8"/></svg>';

    btn.addEventListener("click", () => {
      if (!navigator.geolocation) {
        showToast("GPS nije dostupan u ovom pregledniku.");
        return;
      }
      if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
        showToast("Za GPS otvori HTTPS adresu (https://...:3006)");
        return;
      }
      btn.classList.add("is-loading");
      showToast("Tražim GPS signal...");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          btn.classList.remove("is-loading");
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          const acc = Math.round(pos.coords.accuracy || 0);
          let mgrsText = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
          try {
            if (window.TCS_MGRS && typeof window.TCS_MGRS.latLonToMgrs === "function") {
              mgrsText = window.TCS_MGRS.latLonToMgrs(lat, lon, 4);
            } else if (typeof window.latLonToMgrs === "function") {
              mgrsText = window.latLonToMgrs(lat, lon, 4);
            }
          } catch (_) {}

          const jumpInput = document.getElementById("mapMgrsJumpInput");
          const jumpForm = document.getElementById("mapMgrsJumpForm");
          if (jumpInput && jumpForm) {
            jumpInput.value = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
            jumpForm.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
          }
          showToast(`GPS (±${acc} m): ${mgrsText}`);
        },
        (err) => {
          btn.classList.remove("is-loading");
          const msg =
            err && err.code === 1
              ? "Dopusti pristup lokaciji (GPS) u pregledniku."
              : "GPS signal trenutno nije dostupan.";
          showToast(msg);
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
      );
    });

    zoomControls.appendChild(btn);
  }

  function initCollapsibleMapTools() {
    const viewMap = document.getElementById("viewMap");
    const mapHeader = viewMap?.querySelector(".tcc-map-header");
    if (!viewMap || !mapHeader || document.getElementById("tcsMobileMapToolsBtn")) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "tcsMobileMapToolsBtn";
    btn.className = "tcs-mobile-map-tools-btn";
    btn.innerHTML = "🛠 Alati";

    const setOpen = (open) => {
      viewMap.classList.toggle("tcs-map-tools-open", Boolean(open));
      btn.innerHTML = open ? "✕ Zatvori" : "🛠 Alati";
      const triggerMapFix = () => {
        window.dispatchEvent(new Event("resize"));
        try { window.__tcsMapCtrl && window.__tcsMapCtrl.resize(); } catch (_) {}
      };
      setTimeout(triggerMapFix, 60);
      setTimeout(triggerMapFix, 260);
    };

    btn.addEventListener("click", () => {
      setOpen(!viewMap.classList.contains("tcs-map-tools-open"));
    });

    // Place toggle button right next to the map title in the single compact top bar
    const toolsRow = mapHeader.querySelector(".tcc-channel-header-tools");
    if (toolsRow) {
      mapHeader.insertBefore(btn, toolsRow);
    } else {
      mapHeader.appendChild(btn);
    }

    // Auto-collapse tools drawer when user picks a base map style or submits MGRS jump so map opens full-screen
    mapHeader.querySelectorAll(".tcc-map-style-btn").forEach((b) => {
      b.addEventListener("click", () => {
        if (isMobileViewport()) setTimeout(() => setOpen(false), 180);
      });
    });
    const mgrsForm = document.getElementById("mapMgrsJumpForm");
    if (mgrsForm) {
      mgrsForm.addEventListener("submit", () => {
        if (isMobileViewport()) setTimeout(() => setOpen(false), 160);
      });
    }
    const jumpSel = document.getElementById("mapJumpSelect");
    if (jumpSel) {
      jumpSel.addEventListener("change", () => {
        if (isMobileViewport()) setTimeout(() => setOpen(false), 160);
      });
    }
  }

  function getInstalledVersionInfo() {
    let ver = TCS_MOBILE_VERSION;
    let code = TCS_MOBILE_VERSION_CODE;
    try {
      if (window.TcsUpdater) {
        if (typeof window.TcsUpdater.getVersionName === "function") {
          ver = String(window.TcsUpdater.getVersionName() || ver);
        }
        if (typeof window.TcsUpdater.getVersionCode === "function") {
          const n = Number(window.TcsUpdater.getVersionCode());
          if (Number.isFinite(n) && n > 0) code = n;
        }
      }
    } catch (_) {}
    return { version: ver, versionCode: code };
  }

  async function fetchRemoteVersionInfo() {
    const candidates = [];
    // 1) Local LAN update endpoint (when connected via Pokreni-TCS-Mobile.bat on closed Wi-Fi)
    if (!window.__TCS_IS_NATIVE_MOBILE && /^https?:$/i.test(location.protocol)) {
      candidates.push(`${location.origin}/mobile-update/version.json?t=${Date.now()}`);
    }
    // 2) Official GitHub repository version manifest (works anywhere with internet)
    candidates.push(`${GITHUB_VERSION_JSON_URL}?t=${Date.now()}`);

    for (const url of candidates) {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const tid = setTimeout(() => { try { ctrl?.abort(); } catch (_) {} }, 4500);
      try {
        const resp = await fetch(url, { cache: "no-store", signal: ctrl ? ctrl.signal : undefined });
        clearTimeout(tid);
        if (!resp.ok) continue;
        const data = await resp.json();
        if (data && data.version && data.apkUrl) {
          return { ...data, sourceUrl: url };
        }
      } catch (_) {
        clearTimeout(tid);
      }
    }
    return null;
  }

  function initInAppUpdater() {
    const settingsBody = document.querySelector("#settingsModal .settings-modern-body");
    if (!settingsBody || document.getElementById("tcsMobileUpdateCard")) return;

    const current = getInstalledVersionInfo();
    const card = document.createElement("div");
    card.id = "tcsMobileUpdateCard";
    card.className = "tcs-update-card";
    card.innerHTML = `
      <div class="tcs-update-row">
        <div class="tcs-update-meta">
          <strong>TCS Mobile Ažuriranje (v${current.version})</strong>
          <span id="tcsUpdateStatusText">Provjeri postoji li novija verzija Android aplikacije.</span>
        </div>
        <button type="button" id="tcsCheckUpdateBtn" class="tcs-update-btn secondary">↻ Provjeri</button>
      </div>
      <div id="tcsUpdateActionRow" class="tcs-update-row" style="display:none;">
        <div class="tcs-update-meta">
          <strong id="tcsUpdateNewTitle">Dostupna nova verzija</strong>
          <span id="tcsUpdateNewNotes"></span>
        </div>
        <button type="button" id="tcsInstallUpdateBtn" class="tcs-update-btn">⬇ Ažuriraj</button>
      </div>
    `;

    const actionsRow = settingsBody.querySelector(".modal-actions-row");
    if (actionsRow) settingsBody.insertBefore(card, actionsRow);
    else settingsBody.appendChild(card);

    const statusEl = document.getElementById("tcsUpdateStatusText");
    const checkBtn = document.getElementById("tcsCheckUpdateBtn");
    const actionRow = document.getElementById("tcsUpdateActionRow");
    const newTitle = document.getElementById("tcsUpdateNewTitle");
    const newNotes = document.getElementById("tcsUpdateNewNotes");
    const installBtn = document.getElementById("tcsInstallUpdateBtn");

    let latestRemote = null;

    async function checkNow(silent) {
      if (!silent && statusEl) statusEl.textContent = "Provjeravam dostupnost ažuriranja...";
      const remote = await fetchRemoteVersionInfo();
      if (!remote) {
        if (!silent && statusEl) statusEl.textContent = "Nema veze za provjeru ažuriranja (zatvoreni LAN bez interneta).";
        return;
      }
      latestRemote = remote;
      const remoteCode = Number(remote.versionCode || 0);
      const hasNewer = remoteCode > current.versionCode || (remote.version && remote.version !== current.version && remoteCode >= current.versionCode);

      if (hasNewer) {
        if (statusEl) statusEl.textContent = `Trenutno: v${current.version} → Novo: v${remote.version}`;
        if (newTitle) newTitle.textContent = `Nova verzija v${remote.version} spremna`;
        if (newNotes) newNotes.textContent = remote.notes || "Poboljšanja i ispravke za TCS Mobile.";
        if (actionRow) actionRow.style.display = "flex";
        showToast(`Dostupno ažuriranje TCS Mobile v${remote.version} (Postavke)`);
      } else {
        if (actionRow) actionRow.style.display = "none";
        if (!silent && statusEl) statusEl.textContent = `✓ Imate najnoviju verziju (v${current.version}).`;
      }
    }

    checkBtn?.addEventListener("click", () => checkNow(false));

    installBtn?.addEventListener("click", () => {
      if (!latestRemote) return;
      const apkUrl = latestRemote.apkUrl || latestRemote.rawApkUrl;
      if (!apkUrl) return;
      if (window.TcsUpdater && typeof window.TcsUpdater.downloadAndInstall === "function") {
        showToast(`Preuzimam TCS Mobile v${latestRemote.version}...`);
        if (statusEl) statusEl.textContent = "Preuzimanje APK-a u tijeku (provjeri traku obavijesti)...";
        try {
          window.TcsUpdater.downloadAndInstall(apkUrl, String(latestRemote.version || "latest"));
        } catch (e) {
          window.open(apkUrl, "_blank");
        }
      } else {
        showToast("Otvaram preuzimanje novog APK-a...");
        window.open(apkUrl, "_blank");
      }
    });

    // Silent background check 4 seconds after launch
    setTimeout(() => checkNow(true), 4000);
  }

  document.addEventListener("DOMContentLoaded", () => {
    initServiceWorker();
    initKeyboardViewportFix();
    initLoginTopbarPlacement();
    initLanProbeWidget();
    initWakeAndHaptics();
    initDrawersAndGestures();
    initBottomNav();
    initGpsMgrsLocator();
    initCollapsibleMapTools();
    initInAppUpdater();
    syncLoginBodyClass();

    const loginScreen = document.getElementById("loginScreen");
    if (loginScreen) {
      new MutationObserver(syncLoginBodyClass).observe(loginScreen, {
        attributes: true,
        attributeFilter: ["class"]
      });
    }
  });
})();
