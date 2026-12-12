document.addEventListener("DOMContentLoaded", () => {
    let ipcRenderer = null;
    try {
        if (typeof window !== "undefined" && window.tcsDesktop) {
            ipcRenderer = window.tcsDesktop;
        } else if (typeof require === "function") {
            ipcRenderer = require("electron").ipcRenderer;
        }
    } catch (_) {}

    let activeDialogResolve = null;
    function openInAppDialog(message, { title = "Obavijest", isConfirm = false, okText = "U redu" } = {}) {
        const modal = document.getElementById("appDialogModal");
        const titleEl = document.getElementById("appDialogTitle");
        const msgEl = document.getElementById("appDialogMessage");
        const okBtn = document.getElementById("appDialogOkBtn");
        const cancelBtn = document.getElementById("appDialogCancelBtn");
        if (!modal || !titleEl || !msgEl || !okBtn) {
            return Promise.resolve(true);
        }
        titleEl.textContent = title;
        msgEl.textContent = String(message || "");
        okBtn.textContent = okText;
        if (cancelBtn) cancelBtn.style.display = isConfirm ? "inline-flex" : "none";
        modal.classList.add("active");
        return new Promise((resolve) => {
            activeDialogResolve = resolve;
            setTimeout(() => okBtn.focus(), 20);
        });
    }

    function closeInAppDialog(result) {
        document.getElementById("appDialogModal")?.classList.remove("active");
        if (typeof activeDialogResolve === "function") {
            const fn = activeDialogResolve;
            activeDialogResolve = null;
            fn(result);
        }
    }

    document.getElementById("appDialogOkBtn")?.addEventListener("click", () => closeInAppDialog(true));
    document.getElementById("appDialogCancelBtn")?.addEventListener("click", () => closeInAppDialog(false));
    document.getElementById("appDialogCloseBtn")?.addEventListener("click", () => closeInAppDialog(false));

    const showAppAlert = (msg, title = "Obavijest") => openInAppDialog(msg, { title, isConfirm: false, okText: "U redu" });
    const showAppConfirm = (msg, title = "Potvrda") => openInAppDialog(msg, { title, isConfirm: true, okText: "Potvrdi" });

    let tileBaseUrl = (() => {
        try {
            const p = new URLSearchParams(window.location.search).get("server");
            if (p && /^https?:\/\//i.test(p)) return p.replace(/\/+$/, "");
        } catch (_) {}
        return "https://localhost:3000";
    })();
    const popoutState = {
        items: [],
        allowAllEdit: false,
        updatedAt: null
    };

    const mapCtrl = typeof window.createTacticalMapController === "function"
        ? window.createTacticalMapController({
            tileBaseUrl,
            getPermissions: () => ({
                isCommanderOrAdmin: true,
                canEdit: true
            }),
            onUpsertItem: (item) => {
                if (!item || !item.id) return;
                const list = popoutState.items || [];
                const idx = list.findIndex((x) => x.id === item.id);
                if (idx === -1) list.push(item);
                else list[idx] = item;
                popoutState.items = list;
                mapCtrl.setServerState(popoutState);
                if (ipcRenderer) {
                    ipcRenderer.send("map-sync-from-popout", { type: "upsert", item });
                }
            },
            onDeleteItem: (itemId) => {
                popoutState.items = (popoutState.items || []).filter((x) => x.id !== itemId);
                mapCtrl.setServerState(popoutState);
                if (ipcRenderer) {
                    ipcRenderer.send("map-sync-from-popout", { type: "delete", id: itemId });
                }
            },
            onClearMap: () => {
                popoutState.items = [];
                mapCtrl.setServerState(popoutState);
                if (ipcRenderer) {
                    ipcRenderer.send("map-sync-from-popout", { type: "clear" });
                }
            },
            onSharePngToChat: async (pngBlob) => {
                if (!pngBlob || !ipcRenderer) return;
                const dataUrl = await new Promise((resolve) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
                    reader.onerror = () => resolve("");
                    reader.readAsDataURL(pngBlob);
                });
                if (dataUrl) {
                    ipcRenderer.send("map-sync-from-popout", { type: "sharePng", dataUrl });
                    await showAppAlert("Snimka taktičke karte proslijeđena je u aktivni chat kanal.", "Taktička karta");
                }
            },
            onConfirm: showAppConfirm,
            onAlert: showAppAlert
        })
        : null;

    const popoutShell = document.querySelector(".tcc-popout-shell");
    const followViewChk = document.getElementById("popoutFollowViewChk");
    const toggleSidebarBtn = document.getElementById("popoutToggleSidebarBtn");
    const sidebarEdgeBtn = document.getElementById("popoutSidebarEdgeBtn");
    const fsBtn = document.getElementById("mapFullscreenBtn");
    let isSidebarHidden = false;

    function updateFullscreenBtn(isFs) {
        if (!fsBtn) return;
        fsBtn.textContent = isFs ? "⤢ Izađi (F11)" : "⛶ Puni zaslon";
        fsBtn.classList.toggle("is-open", Boolean(isFs));
    }

    function setSidebarHidden(hidden) {
        isSidebarHidden = Boolean(hidden);
        if (popoutShell) {
            popoutShell.classList.toggle("sidebar-hidden-mode", isSidebarHidden);
        }
        if (toggleSidebarBtn) {
            toggleSidebarBtn.textContent = isSidebarHidden ? "◨ Prikaži bočni" : "◧ Sakrij bočni";
            toggleSidebarBtn.classList.toggle("tcc-map-popout-btn", isSidebarHidden);
        }
        if (sidebarEdgeBtn) {
            sidebarEdgeBtn.textContent = isSidebarHidden ? "‹" : "›";
            sidebarEdgeBtn.title = isSidebarHidden ? "Prikaži bočni prozor" : "Sakrij bočni prozor";
        }
        if (mapCtrl) {
            mapCtrl.resize();
            setTimeout(() => mapCtrl.resize(), 120);
        }
    }

    function setCleanMode(enabled) {
        if (!popoutShell) return;
        popoutShell.classList.toggle("clean-map-mode", Boolean(enabled));
        if (mapCtrl) {
            mapCtrl.resize();
            setTimeout(() => mapCtrl.resize(), 120);
        }
    }

    toggleSidebarBtn?.addEventListener("click", () => setSidebarHidden(!isSidebarHidden));
    sidebarEdgeBtn?.addEventListener("click", () => setSidebarHidden(!isSidebarHidden));
    document.getElementById("popoutCleanModeBtn")?.addEventListener("click", () => setCleanMode(true));
    document.getElementById("popoutExitCleanBtn")?.addEventListener("click", () => setCleanMode(false));

    fsBtn?.addEventListener("click", () => {
        if (ipcRenderer) ipcRenderer.send("map-popout-toggle-fullscreen");
    });

    window.addEventListener("keydown", (e) => {
        if (e.key === "F11") {
            e.preventDefault();
            if (ipcRenderer) ipcRenderer.send("map-popout-toggle-fullscreen");
        } else if (e.key === "Escape" && popoutShell?.classList.contains("clean-map-mode")) {
            setCleanMode(false);
        }
    });

    document.getElementById("popoutThemeBtn")?.addEventListener("click", () => {
        document.body.classList.toggle("tcc-dark");
        if (mapCtrl) mapCtrl.onThemeChange();
    });

    window.addEventListener("resize", () => {
        if (mapCtrl) mapCtrl.resize();
    });

    if (ipcRenderer) {
        ipcRenderer.on("map-popout-fullscreen-state", (_e, isFs) => {
            updateFullscreenBtn(Boolean(isFs));
            if (mapCtrl) mapCtrl.resize();
        });

        ipcRenderer.on("map-sync-from-main", (_e, msg) => {
            if (!msg || typeof msg !== "object") return;
            if (typeof msg.isDark === "boolean") {
                document.body.classList.toggle("tcc-dark", msg.isDark);
                if (mapCtrl) mapCtrl.onThemeChange();
            }
            if ((msg.lang === "en" || msg.lang === "hr") && window.TCS_I18N && window.TCS_I18N.getLang() !== msg.lang) {
                window.TCS_I18N.setLang(msg.lang, { persist: false });
            }
            if (msg.tacticalMap && typeof msg.tacticalMap === "object") {
                popoutState.items = Array.isArray(msg.tacticalMap.items) ? msg.tacticalMap.items.map((x) => ({ ...x })) : [];
                popoutState.allowAllEdit = false;
                popoutState.updatedAt = msg.tacticalMap.updatedAt || null;
                if (mapCtrl) mapCtrl.setServerState(popoutState);
            }
            if (msg.viewState && mapCtrl && typeof mapCtrl.applyViewState === "function") {
                const shouldFollow = msg.type === "init" || Boolean(followViewChk?.checked);
                mapCtrl.applyViewState(msg.viewState, { followCamera: shouldFollow });
            }
        });

        ipcRenderer.send("map-popout-ready");
    }

    window.__TCS_POPOUT_STATE__ = popoutState;
    window.__TCS_POPOUT_CTRL__ = mapCtrl;
});
