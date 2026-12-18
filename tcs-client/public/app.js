document.addEventListener("DOMContentLoaded", () => {
    const SESSION_KEY = "tcs_clean_session";
    const PROFILE_KEY = "tcsSavedLoginProfile";
    const FILES_STORAGE_KEY = "tcs_shared_files_v1";
    const MAIN_CHANNEL_ID = "glavni-kanal";
    const DEFAULT_LOCKED_CHANNEL_PIN = "1234";

    const ROLE_LABELS = {
        admin: "ADMINISTRATOR",
        commander: "ZAPOVJEDNIK",
        operator: "OPERATER"
    };

    const AVAILABILITY_META = {
        active: { label: "Aktivan", dotClass: "active" },
        duty: { label: "Dežurstvo", dotClass: "duty" },
        busy: { label: "Zauzet", dotClass: "busy" },
        away: { label: "Odsutan", dotClass: "away" }
    };
    const AVAILABILITY_ORDER = ["active", "duty", "busy", "away"];

    const RANK_ORDER = [
        "General zbora",
        "General pukovnik",
        "General bojnik",
        "Brigadni general",
        "Brigadir",
        "Pukovnik",
        "Bojnik",
        "Satnik",
        "Natporučnik",
        "Poručnik",
        "Časnički namjesnik",
        "Stožerni narednik",
        "Nadnarednik",
        "Narednik",
        "Desetnik",
        "Razvodnik",
        "Pozornik",
        "Vojnik",
        "Službenik"
    ];

    function normalizeRole(rawRole) {
        const val = String(rawRole || "").trim().toLowerCase();
        if (!val) return "operator";
        if (val === "admin" || val === "administrator" || val.includes("admin")) return "admin";
        if (
            val === "commander" ||
            val === "zapovjednik" ||
            val.includes("zapovjed") ||
            val.includes("command")
        ) {
            return "commander";
        }
        return "operator";
    }

    function normalizePin(rawPin, isPrivate) {
        if (!isPrivate) return "";
        const cleaned = String(rawPin ?? "").trim();
        return cleaned || DEFAULT_LOCKED_CHANNEL_PIN;
    }

    function extractChannelPayload(raw) {
        if (!raw || typeof raw !== "object") return null;
        return raw.channel && typeof raw.channel === "object" ? raw.channel : raw;
    }

    function getRankScore(rank) {
        const idx = RANK_ORDER.indexOf(rank);
        return idx === -1 ? RANK_ORDER.length + 1 : idx;
    }

    function sortUsersByRankDesc(users) {
        return [...users].sort((a, b) =>
            String(a.name || "").localeCompare(String(b.name || ""), "hr")
        );
    }

    let ipcRenderer = null;
    try {
        if (typeof window !== "undefined" && window.tcsDesktop) {
            ipcRenderer = window.tcsDesktop;
        } else if (typeof require === "function") {
            ipcRenderer = require("electron").ipcRenderer;
        }
    } catch (_) {}

    function normalizeServerUrl(raw) {
        const cleaned = String(raw || "").trim().replace(/\/+$/, "");
        if (!cleaned) return "";
        if (/^https?:\/\//i.test(cleaned)) return cleaned;
        if (/:\d+$/.test(cleaned)) return `https://${cleaned}`;
        return `https://${cleaned}:3000`;
    }

    let SOCKET_URL = (() => {
        try {
            const p = new URLSearchParams(window.location.search).get("server");
            if (p && /^https?:\/\//i.test(p)) return normalizeServerUrl(p);
        } catch (_) {}
        try {
            const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || "null");
            if (saved && saved.serverUrl) return normalizeServerUrl(saved.serverUrl);
        } catch (_) {}
        return "";
    })();

    function resolveFileUrl(rawUrl) {
        const val = String(rawUrl || "").trim();
        if (!val) return "";
        if (val.startsWith("/uploads/")) {
            return `${SOCKET_URL}${val}`;
        }
        return val;
    }

    function normalizeIncomingFile(fileMeta) {
        if (!fileMeta || typeof fileMeta !== "object") return null;
        return {
            ...fileMeta,
            url: resolveFileUrl(fileMeta.url)
        };
    }

    function getPeerKey(u) {
        if (!u) return "";
        return String(u.adAccount || u.username || u.name || u.id || "").trim().toLowerCase();
    }

    let activeDialogResolve = null;

    function openInAppDialog(message, { title = "Obavijest", isConfirm = false, okText = "U redu" } = {}) {
        const modal = document.getElementById("appDialogModal");
        const titleEl = document.getElementById("appDialogTitle");
        const msgEl = document.getElementById("appDialogMessage");
        const okBtn = document.getElementById("appDialogOkBtn");
        const cancelBtn = document.getElementById("appDialogCancelBtn");
        const closeBtn = document.getElementById("appDialogCloseBtn");

        if (!modal || !msgEl || !okBtn) {
            return Promise.resolve(true);
        }

        if (activeDialogResolve) {
            const prev = activeDialogResolve;
            activeDialogResolve = null;
            prev(false);
        }

        if (titleEl) titleEl.textContent = title;
        msgEl.textContent = String(message || "");
        okBtn.textContent = okText;
        if (cancelBtn) cancelBtn.style.display = isConfirm ? "inline-flex" : "none";
        modal.classList.add("active");

        return new Promise((resolve) => {
            activeDialogResolve = resolve;
            const finish = (val) => {
                modal.classList.remove("active");
                okBtn.onclick = null;
                if (cancelBtn) cancelBtn.onclick = null;
                if (closeBtn) closeBtn.onclick = null;
                activeDialogResolve = null;
                resolve(val);
            };
            okBtn.onclick = () => finish(true);
            if (cancelBtn) cancelBtn.onclick = () => finish(false);
            if (closeBtn) closeBtn.onclick = () => finish(false);
            setTimeout(() => okBtn.focus(), 10);
        });
    }

    function showAppAlert(message, title = "Obavijest") {
        return openInAppDialog(message, { title, isConfirm: false, okText: "U redu" });
    }

    function showAppConfirm(message, title = "Potvrda") {
        return openInAppDialog(message, { title, isConfirm: true, okText: "Potvrdi" });
    }

    function resolveIoClient() {
        if (typeof io === "function") return io;
        if (typeof window !== "undefined" && typeof window.io === "function") return window.io;
        if (typeof require === "function") {
            try {
                const sio = require("socket.io-client");
                return sio.io || sio;
            } catch (_) {}
        }
        return null;
    }

    let socket = null;
    let tacticalMapCtrl = null;

    function loadPersistedFiles() {
        try {
            const raw = localStorage.getItem(FILES_STORAGE_KEY);
            const parsed = JSON.parse(raw || "[]");
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    function savePersistedFiles(filesList) {
        try {
            const trimmed = Array.isArray(filesList) ? filesList.slice(0, 100) : [];
            localStorage.setItem(FILES_STORAGE_KEY, JSON.stringify(trimmed));
        } catch (_) {}
    }

    function registerSharedFile(fileMeta) {
        if (!fileMeta || !fileMeta.name) return;
        const normalized = normalizeIncomingFile(fileMeta);
        const exists = state.files.some(
            (item) =>
                item.name === normalized.name &&
                item.sender === normalized.sender &&
                item.time === normalized.time &&
                (item.channelName || "") === (normalized.channelName || "")
        );
        if (!exists) {
            state.files.unshift(normalized);
            savePersistedFiles(state.files);
        }
        renderFilesView();
    }

    const state = {
        operator: null,
        activeUsername: "",
        activePassword: "",
        sessionToken: "",
        pendingUsersUpdate: null,
        activeChannelId: null,
        targetChannelId: null,
        pendingChannelId: null,
        pendingPinCallback: null,
        activeDmUserId: null,
        peekMainChannel: false,
        unlockedChannels: new Set(),
        directMessages: {},
        dmHistoryByPeerKey: {},
        unreadDms: {},
        channelGroups: [],
        collapsedGroups: (() => {
            try {
                const raw = localStorage.getItem("tcs_collapsed_groups_v1");
                const arr = raw ? JSON.parse(raw) : [];
                return new Set(Array.isArray(arr) ? arr : []);
            } catch (_) {
                return new Set();
            }
        })(),
        channels: {
            [MAIN_CHANNEL_ID]: {
                id: MAIN_CHANNEL_ID,
                name: "Glavni operativni kanal",
                description: "Zajednički kanal • Tactical Chat System • AES-256-GCM",
                isPrivate: false,
                pin: "",
                isDefault: true,
                createdBy: null,
                unread: 0,
                messages: []
            }
        },
        onlineUsers: [],
        orders: [],
        boardTasks: [],
        sitreps: [],
        unreadSitreps: 0,
        activeBoardTab: "tasks",
        activeReportFilter: "all",
        activeReportFormType: "sitrep",
        tacticalMap: { items: [], allowAllEdit: true, updatedAt: null },
        unreadMapChanges: 0,
        ignoreNextMapUnread: false,
        availability: "active",
        lastPingMs: null,
        serverHealth: null,
        logs: [],
        files: loadPersistedFiles(),
        settings: {
            showTimestamps: true,
            compactMessages: false,
            autoScroll: true,
            readReceipts: true,
            soundNotif: true,
            requirePinOnEveryEntry: true
        }
    };

    function lockChannelOnLeave(channelId) {
        if (!channelId || channelId === MAIN_CHANNEL_ID) return;
        if (!state.settings.requirePinOnEveryEntry) return;
        const ch = state.channels[channelId];
        if (ch && ch.isPrivate) {
            state.unlockedChannels.delete(channelId);
        }
    }

    function lockAllPrivateChannelsExcept(keepChannelId = null) {
        if (!state.settings.requirePinOnEveryEntry) return;
        Array.from(state.unlockedChannels).forEach((chId) => {
            if (chId !== keepChannelId) {
                state.unlockedChannels.delete(chId);
            }
        });
    }

    function syncSidebarToggleButtons(isHidden) {
        const compactBtn = document.getElementById("toggleCompactSidebarBtn");
        const headerBtn = document.getElementById("headerSidebarToggleBtn");

        if (compactBtn) {
            compactBtn.classList.toggle("is-active", isHidden);
            compactBtn.title = isHidden ? "Prikaži lijevi izbornik" : "Sakrij lijevi izbornik";
        }
        if (headerBtn) {
            headerBtn.classList.toggle("is-active", isHidden);
            headerBtn.title = isHidden ? "Prikaži lijevi izbornik" : "Sakrij lijevi izbornik";
        }
    }

    function notifyWorkspaceLayoutChanged() {
        if (tacticalMapCtrl && typeof tacticalMapCtrl.resize === "function") {
            tacticalMapCtrl.resize();
        }
        window.dispatchEvent(new Event("resize"));
    }

    function toggleLeftSidebar() {
        const shell = document.getElementById("tccShell");
        if (!shell) return;
        shell.classList.remove("sidebar-compact");
        const isNowHidden = shell.classList.toggle("sidebar-hidden");
        syncSidebarToggleButtons(isNowHidden);

        const sidebar = shell.querySelector(".tcc-sidebar");
        if (sidebar) {
            const onEnd = (ev) => {
                if (ev.propertyName === "width") {
                    sidebar.removeEventListener("transitionend", onEnd);
                    notifyWorkspaceLayoutChanged();
                }
            };
            sidebar.addEventListener("transitionend", onEnd);
        }
        requestAnimationFrame(notifyWorkspaceLayoutChanged);
        setTimeout(notifyWorkspaceLayoutChanged, 210);
    }

    function isAdmin() {
        return state.operator?.role === "admin";
    }

    function isCommanderOrAdmin() {
        return state.operator?.role === "admin" || state.operator?.role === "commander";
    }

    function hasChannelAccessByHierarchy(ch) {
        if (!ch || !state.operator) return false;
        const role = normalizeRole(state.operator.role);
        return role === "admin" || role === "commander" || role === "operator";
    }

    function canManageChannel(ch) {
        if (!ch || ch.isDefault || !state.operator) return false;
        if (isAdmin()) return true;
        if (state.operator.role === "commander") {
            return !ch.createdBy || ch.createdBy === state.operator.id;
        }
        return false;
    }

    function canEditChannelPin(ch) {
        return canManageChannel(ch);
    }

    function canEnterChannel(ch) {
        if (!ch || !hasChannelAccessByHierarchy(ch)) return false;
        if (!ch.isPrivate) return true;
        if (state.operator && state.operator.joinedChannelId === ch.id) return true;
        return state.unlockedChannels.has(ch.id);
    }

    function ensurePinInputField(formEl) {
        if (!formEl) return null;
        let pinInput = document.getElementById("newChannelPin");
        if (pinInput) return pinInput;

        const privateCheckbox = document.getElementById("newChannelPrivate");
        const wrap = document.createElement("div");
        wrap.id = "newChannelPinGroup";
        wrap.style.display = "none";
        wrap.style.flexDirection = "column";
        wrap.style.gap = "6px";

        const label = document.createElement("label");
        label.className = "modal-field-label";
        label.htmlFor = "newChannelPin";
        label.textContent = "PIN za zaključani kanal (zadano 1234)";

        pinInput = document.createElement("input");
        pinInput.type = "text";
        pinInput.id = "newChannelPin";
        pinInput.placeholder = DEFAULT_LOCKED_CHANNEL_PIN;
        pinInput.maxLength = 16;
        pinInput.autocomplete = "off";

        wrap.appendChild(label);
        wrap.appendChild(pinInput);

        if (privateCheckbox) {
            const checkboxRow = privateCheckbox.closest("label") || privateCheckbox.parentElement;
            if (checkboxRow && checkboxRow.parentElement) {
                checkboxRow.parentElement.insertBefore(wrap, checkboxRow.nextSibling);
            } else {
                formEl.appendChild(wrap);
            }
            privateCheckbox.addEventListener("change", () => {
                syncChannelPinFieldVisibility();
            });
        } else {
            formEl.appendChild(wrap);
        }

        return pinInput;
    }

    function syncChannelPinFieldVisibility() {
        const formEl = document.getElementById("createChannelForm");
        const pinInput = ensurePinInputField(formEl);
        const pinGroup = document.getElementById("newChannelPinGroup");
        const isPrivate = Boolean(document.getElementById("newChannelPrivate")?.checked);
        const editId = document.getElementById("editingChannelId")?.value || "";
        const ch = editId ? state.channels[editId] : null;
        const allowedToChangePin = !ch || canEditChannelPin(ch);

        if (pinGroup) {
            pinGroup.style.display = isPrivate && allowedToChangePin ? "flex" : "none";
        }
        if (pinInput) {
            pinInput.disabled = !allowedToChangePin;
            if (isPrivate && !pinInput.value.trim()) {
                pinInput.value = ch ? normalizePin(ch.pin, true) : DEFAULT_LOCKED_CHANNEL_PIN;
            }
        }
    }

    function showPinModalError(message) {
        const modal = document.getElementById("channelPinModal");
        const errorEl = document.getElementById("channelPinError");
        const inputEl = document.getElementById("channelPinInput");
        if (state.pendingChannelId && modal) {
            modal.classList.add("active");
            if (errorEl) errorEl.textContent = message;
            if (inputEl) {
                inputEl.value = "";
                inputEl.focus();
            }
        }
    }

    function closePinModalAndClearPending() {
        const modal = document.getElementById("channelPinModal");
        const formEl = document.getElementById("channelPinForm");
        const closeBtn = document.getElementById("closeChannelPinModal");
        const cancelBtn = document.getElementById("cancelChannelPinBtn");

        state.pendingChannelId = null;
        state.pendingPinCallback = null;
        if (modal) modal.classList.remove("active");
        if (formEl) formEl.onsubmit = null;
        if (closeBtn) closeBtn.onclick = null;
        if (cancelBtn) cancelBtn.onclick = null;
    }

    function openChannelPinModal(ch, onSuccess) {
        if (!ch || !hasChannelAccessByHierarchy(ch)) return;
        if (!ch.isPrivate) {
            if (typeof onSuccess === "function") onSuccess("");
            return;
        }
        if (state.operator && state.operator.joinedChannelId === ch.id) {
            state.unlockedChannels.add(ch.id);
            if (typeof onSuccess === "function") onSuccess(normalizePin(ch.pin, true));
            return;
        }
        if (!state.settings.requirePinOnEveryEntry && state.unlockedChannels.has(ch.id)) {
            if (typeof onSuccess === "function") onSuccess(normalizePin(ch.pin, true));
            return;
        }

        state.pendingChannelId = ch.id;
        state.pendingPinCallback = typeof onSuccess === "function" ? onSuccess : null;

        let modal = document.getElementById("channelPinModal");
        if (!modal) {
            modal = document.createElement("div");
            modal.id = "channelPinModal";
            modal.className = "modal";
            modal.innerHTML = `
                <div class="modal-box">
                    <div class="modal-header">
                        <div>
                            <span class="modal-badge">TCS • ZAKLJUČANI KANAL (PRIVATE)</span>
                            <h3 id="channelPinModalTitle">Unesite PIN</h3>
                        </div>
                        <button type="button" id="closeChannelPinModal" class="modal-close">✕</button>
                    </div>
                    <form id="channelPinForm" class="modal-body-form">
                        <label class="modal-field-label" id="channelPinPromptText">Unesite PIN za pristup kanalu:</label>
                        <input type="password" id="channelPinInput" placeholder="PIN" autocomplete="off" required>
                        <div id="channelPinError" class="login-error-msg"></div>
                        <div class="modal-actions-row">
                            <button type="button" id="cancelChannelPinBtn" class="modal-btn-secondary">Odustani</button>
                            <button type="submit" class="modal-btn">Otključaj kanal</button>
                        </div>
                    </form>
                </div>
            `;
            document.body.appendChild(modal);
        }

        const titleEl = document.getElementById("channelPinModalTitle");
        const promptEl = document.getElementById("channelPinPromptText");
        const inputEl = document.getElementById("channelPinInput");
        const errorEl = document.getElementById("channelPinError");
        const formEl = document.getElementById("channelPinForm");
        const closeBtn = document.getElementById("closeChannelPinModal");
        const cancelBtn = document.getElementById("cancelChannelPinBtn");

        if (titleEl) titleEl.textContent = `Zaključan kanal: ${ch.name}`;
        if (promptEl) promptEl.textContent = `Kanal "${ch.name}" je zaključan (PRIVATE). Unesite PIN za ulazak:`;
        if (errorEl) errorEl.textContent = "";
        if (inputEl) inputEl.value = "";

        if (closeBtn) closeBtn.onclick = closePinModalAndClearPending;
        if (cancelBtn) cancelBtn.onclick = closePinModalAndClearPending;

        if (formEl) {
            formEl.onsubmit = (e) => {
                e.preventDefault();
                const targetId = state.pendingChannelId || ch.id;
                const currentCh = state.channels[targetId] || ch;
                const expectedPin = normalizePin(currentCh.pin, true);
                const entered = String(inputEl?.value || "").trim();

                if (entered === expectedPin) {
                    state.unlockedChannels.add(currentCh.id);
                    addSystemLog(`[TCS] Otključan kanal "${currentCh.name}" ispravnim PIN-om.`);
                    const cb = state.pendingPinCallback;
                    closePinModalAndClearPending();
                    if (typeof cb === "function") cb(entered);
                } else {
                    state.unlockedChannels.delete(currentCh.id);
                    addSystemLog(`[PIN] Pogrešan PIN za zaključani kanal "${currentCh.name}".`);
                    if (errorEl) errorEl.textContent = "Pogrešan PIN. Pokušajte ponovno.";
                    if (inputEl) {
                        inputEl.value = "";
                        inputEl.focus();
                    }
                }
            };
        }

        modal.classList.add("active");
        setTimeout(() => inputEl?.focus(), 20);
    }

    function applyRolePermissionsToUI() {
        const headerActions = document.getElementById("channelHeaderActions");
        const createGroupBtn = document.getElementById("openCreateGroupBtn");
        const createBtn = document.getElementById("openCreateChannelBtn");
        const clearBtn = document.getElementById("clearChannelBtn");
        const railMapBtn = document.getElementById("railMapBtn");

        if (headerActions) {
            headerActions.style.display = isCommanderOrAdmin() ? "inline-flex" : "none";
        }
        if (createGroupBtn) {
            createGroupBtn.style.display = isCommanderOrAdmin() ? "inline-flex" : "none";
        }
        if (createBtn) {
            createBtn.style.display = isCommanderOrAdmin() ? "inline-flex" : "none";
        }
        if (clearBtn) {
            clearBtn.style.display = (isCommanderOrAdmin() || Boolean(state.activeDmUserId))
                ? "inline-flex"
                : "none";
        }
        if (railMapBtn) {
            railMapBtn.style.display = isAdmin() ? "inline-flex" : "none";
        }
        if (!isAdmin() && document.getElementById("viewMap")?.classList.contains("active")) {
            switchCenterView("channels");
        }
    }

    function nowTimeFull() {
        const d = new Date();
        return [d.getHours(), d.getMinutes(), d.getSeconds()]
            .map((n) => String(n).padStart(2, "0"))
            .join(":");
    }

    function nowTimeShort() {
        const d = new Date();
        return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    }

    function computeInitials(fullName) {
        const parts = (fullName || "").trim().split(/\s+/).filter(Boolean);
        if (!parts.length) return "OP";
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }

    function escapeHtml(str) {
        return String(str || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function playBeepIfEnabled() {
        if (!state.settings.soundNotif) return;
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "sine";
            osc.frequency.value = 880;
            gain.gain.value = 0.04;
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.08);
        } catch (_) {}
    }

    function addSystemLog(text) {
        state.logs.unshift({
            time: nowTimeFull(),
            text
        });
        renderLogView();
    }

    function moveUserExclusivelyToChannel(userId, channelId) {
        if (!userId || !state.channels[channelId]) return;

        const prevJoined = state.operator && state.operator.id === userId
            ? state.operator.joinedChannelId
            : null;

        if (prevJoined && prevJoined !== channelId) {
            lockChannelOnLeave(prevJoined);
        }

        if (state.operator && state.operator.id === userId) {
            state.operator.joinedChannelId = channelId;
        }

        state.onlineUsers = state.onlineUsers.map((u) =>
            u.id === userId ? { ...u, joinedChannelId: channelId } : u
        );
    }

    function getParticipantsForChannel(ch) {
        if (!ch || ch.id === MAIN_CHANNEL_ID) return [];
        const list = state.onlineUsers.filter((u) => u && u.joinedChannelId === ch.id);

        if (
            state.operator &&
            state.operator.joinedChannelId === ch.id &&
            !list.some((u) => u.id === state.operator.id)
        ) {
            list.push({ ...state.operator });
        }

        return list;
    }

    function getAllNetworkUsers() {
        const map = new Map();

        state.onlineUsers.forEach((u) => {
            if (u && u.id) {
                map.set(u.id, { ...u });
            }
        });

        if (state.operator && state.operator.id) {
            const existing = map.get(state.operator.id) || {};
            map.set(state.operator.id, {
                ...existing,
                ...state.operator,
                online: true
            });
        }

        return Array.from(map.values());
    }

    function getDmUserById(userId) {
        return getAllNetworkUsers().find((u) => u.id === userId) || null;
    }

    function openDirectMessage(userId) {
        if (!state.operator || !userId || userId === state.operator.id) return;
        if (!state.directMessages[userId]) {
            state.directMessages[userId] = [];
        }
        lockAllPrivateChannelsExcept(state.operator.joinedChannelId || null);
        state.peekMainChannel = false;
        state.activeDmUserId = userId;
        state.unreadDms[userId] = 0;

        switchCenterView("channels");
        applyRolePermissionsToUI();
        renderChannelsSidebar();
        renderActiveChannel();
        renderInspectorRoster();
        updateRailBadges();
        document.getElementById("messageInput")?.focus();
    }

    function closeDirectMessage() {
        if (!state.activeDmUserId) return;
        state.activeDmUserId = null;
        applyRolePermissionsToUI();
        renderChannelsSidebar();
        renderActiveChannel();
        renderInspectorRoster();
    }

    function leaveCurrentChannel() {
        if (!state.operator || !state.operator.joinedChannelId) return;
        const prevChId = state.operator.joinedChannelId;
        const prevChName = state.channels[prevChId]?.name || prevChId;

        lockChannelOnLeave(prevChId);
        state.operator.joinedChannelId = null;
        state.operator.joinedChannelName = null;
        if (state.activeChannelId === prevChId) state.activeChannelId = null;
        if (state.targetChannelId === prevChId) state.targetChannelId = null;

        state.onlineUsers = state.onlineUsers.map((u) =>
            u.id === state.operator.id
                ? { ...u, joinedChannelId: null, joinedChannelName: null }
                : u
        );

        if (socket && socket.connected) {
            socket.emit("leave-channel");
        }

        addSystemLog(`[TCS] Napustili ste kanal "${prevChName}".`);
        renderAll();
    }

    function showMainChannelCenter() {
        if (!state.operator) return;
        const mainCh = state.channels[MAIN_CHANNEL_ID];
        if (mainCh) {
            mainCh.unread = 0;
        }
        lockAllPrivateChannelsExcept(state.operator.joinedChannelId || null);
        state.peekMainChannel = true;
        state.activeDmUserId = null;
        switchCenterView("channels");
        applyRolePermissionsToUI();
        renderChannelsSidebar();
        renderActiveChannel();
        renderInspectorRoster();
        document.getElementById("messageInput")?.focus();
    }

    function returnToJoinedChannelCenter() {
        state.peekMainChannel = false;
        state.activeDmUserId = null;
        const joinedId = state.operator?.joinedChannelId || null;
        if (joinedId && state.channels[joinedId]) {
            const ch = state.channels[joinedId];
            if (!hasChannelAccessByHierarchy(ch)) return;
            if (ch.isPrivate) {
                state.unlockedChannels.add(ch.id);
            }
            state.activeChannelId = joinedId;
            state.targetChannelId = joinedId;
            state.channels[joinedId].unread = 0;
        }
        switchCenterView("channels");
        applyRolePermissionsToUI();
        renderChannelsSidebar();
        renderActiveChannel();
        renderInspectorRoster();
        document.getElementById("messageInput")?.focus();
    }

    setInterval(() => {
        const el = document.getElementById("liveClockDisplay");
        if (el) el.textContent = nowTimeFull();
    }, 1000);

    try {
        const serverUrlEl = document.getElementById("serverUrlInput");
        if (serverUrlEl) {
            serverUrlEl.value = SOCKET_URL ? SOCKET_URL.replace(/^https?:\/\//i, "") : "";
        }
        const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || "null");
        if (saved) {
            const nameEl = document.getElementById("nameInput");
            const adUserEl = document.getElementById("adUsernameInput");
            const rankEl = document.getElementById("rankSelect");
            const unitEl = document.getElementById("unitInput");
            const rememberEl = document.getElementById("rememberCredentialsCheck");
            if (saved.name && nameEl) nameEl.value = saved.name;
            if (saved.adUsername && adUserEl) {
                adUserEl.value = saved.adUsername;
                const grp = document.getElementById("adUsernameGroup");
                if (grp) grp.style.display = "";
            }
            if (saved.rank && rankEl) rankEl.value = saved.rank;
            if (saved.unit && unitEl) unitEl.value = saved.unit;
            if (saved.serverUrl && serverUrlEl && !new URLSearchParams(window.location.search).get("server")) {
                serverUrlEl.value = String(saved.serverUrl).replace(/^https?:\/\//i, "");
            }
            if (rememberEl) rememberEl.checked = true;
        }
    } catch (_) {}

    // ==================== MODERN TACTICAL RANK PICKER (LOGIN) ====================
    const TCS_RANK_CATALOG = [
        {
            tier: "enlisted",
            groupHr: "VOJNICI",
            groupEn: "ENLISTED",
            range: "OR-1 – OR-3",
            items: [
                { value: "Vojnik", code: "OR-1" },
                { value: "Pozornik", code: "OR-2" },
                { value: "Razvodnik", code: "OR-3" }
            ]
        },
        {
            tier: "nco",
            groupHr: "DOČASNICI",
            groupEn: "NON-COMMISSIONED OFFICERS",
            range: "OR-4 – OR-9",
            items: [
                { value: "Desetnik", code: "OR-4" },
                { value: "Narednik", code: "OR-5" },
                { value: "Nadnarednik", code: "OR-6" },
                { value: "Stožerni narednik", code: "OR-7" },
                { value: "Časnički namjesnik", code: "OR-9" }
            ]
        },
        {
            tier: "officer",
            groupHr: "ČASNICI",
            groupEn: "COMMISSIONED OFFICERS",
            range: "OF-1 – OF-5",
            items: [
                { value: "Poručnik", code: "OF-1" },
                { value: "Natporučnik", code: "OF-1" },
                { value: "Satnik", code: "OF-2" },
                { value: "Bojnik", code: "OF-3" },
                { value: "Pukovnik", code: "OF-4" },
                { value: "Brigadir", code: "OF-5" }
            ]
        },
        {
            tier: "general",
            groupHr: "GENERALI",
            groupEn: "GENERAL OFFICERS",
            range: "OF-6 – OF-9",
            items: [
                { value: "Brigadni general", code: "OF-6" },
                { value: "General bojnik", code: "OF-7" },
                { value: "General pukovnik", code: "OF-8" },
                { value: "General zbora", code: "OF-9" }
            ]
        },
        {
            tier: "civil",
            groupHr: "DRŽAVNI SLUŽBENICI",
            groupEn: "CIVILIAN STAFF",
            range: "CIV",
            items: [
                { value: "Službenik", code: "CIV" }
            ]
        }
    ];

    (function initTacticalRankPicker() {
        const groupEl = document.getElementById("rankPickerGroup");
        const triggerBtn = document.getElementById("rankPickerBtn");
        const labelEl = document.getElementById("rankPickerLabel");
        const codeEl = document.getElementById("rankPickerCode");
        const searchEl = document.getElementById("rankPickerSearch");
        const listEl = document.getElementById("rankPickerList");
        const nativeSel = document.getElementById("rankSelect");
        if (!groupEl || !triggerBtn || !labelEl || !codeEl || !searchEl || !listEl || !nativeSel) return;

        let focusedIdx = -1;

        function isEn() {
            return window.TCS_I18N?.getLang?.() === "en";
        }

        function getRankDisplayLabel(rankValue) {
            if (!rankValue) return isEn() ? "Select rank or duty..." : "Odaberi čin ili dužnost...";
            if (window.TCS_I18N && typeof window.TCS_I18N.translateRank === "function") {
                const tr = window.TCS_I18N.translateRank(rankValue);
                if (tr) return tr.replace(/\s*\((?:OR|OF)-\d+\)\s*$/i, "").trim();
            }
            if (rankValue === "Službenik") return isEn() ? "Civilian Staff / Official" : "Državni službenik / Namještenik";
            return rankValue;
        }

        function findRankMeta(rankValue) {
            for (const grp of TCS_RANK_CATALOG) {
                for (const item of grp.items) {
                    if (item.value === rankValue) return { ...item, tier: grp.tier };
                }
            }
            return null;
        }

        function syncDisplay() {
            const val = nativeSel.value || "";
            const meta = findRankMeta(val);
            if (!val || !meta) {
                labelEl.textContent = isEn() ? "Select rank or duty..." : "Odaberi čin ili dužnost...";
                labelEl.classList.add("is-placeholder");
                codeEl.style.display = "none";
                codeEl.className = "tcs-rank-code-pill";
            } else {
                labelEl.textContent = getRankDisplayLabel(val);
                labelEl.classList.remove("is-placeholder");
                codeEl.textContent = meta.code;
                codeEl.className = `tcs-rank-code-pill tier-${meta.tier}`;
                codeEl.style.display = "";
            }
            searchEl.placeholder = isEn()
                ? "Search rank or NATO code (e.g. captain, OF-2)..."
                : "Pretraži čin ili NATO kod (npr. satnik, OF-2)...";
        }

        function closeMenu(restoreFocus = false) {
            groupEl.classList.remove("is-open");
            triggerBtn.setAttribute("aria-expanded", "false");
            focusedIdx = -1;
            if (restoreFocus) triggerBtn.focus();
        }

        function selectRank(val) {
            nativeSel.value = val;
            nativeSel.dispatchEvent(new Event("change", { bubbles: true }));
            groupEl.classList.remove("tcs-field-error");
            syncDisplay();
            closeMenu(false);
        }

        function renderList(filterText = "") {
            const q = String(filterText || "").trim().toLowerCase();
            const currentVal = nativeSel.value || "";
            listEl.innerHTML = "";
            focusedIdx = -1;
            let totalVisible = 0;

            TCS_RANK_CATALOG.forEach((grp) => {
                const matched = grp.items.filter((item) => {
                    if (!q) return true;
                    const disp = getRankDisplayLabel(item.value).toLowerCase();
                    const hrName = item.value.toLowerCase();
                    const code = item.code.toLowerCase();
                    return disp.includes(q) || hrName.includes(q) || code.includes(q);
                });
                if (matched.length === 0) return;

                const hdr = document.createElement("div");
                hdr.className = "tcs-rank-group-label";
                hdr.innerHTML = `<span>${escapeHtml(isEn() ? grp.groupEn : grp.groupHr)}</span><span>${escapeHtml(grp.range)}</span>`;
                listEl.appendChild(hdr);

                matched.forEach((item) => {
                    totalVisible += 1;
                    const isSel = item.value === currentVal;
                    const opt = document.createElement("button");
                    opt.type = "button";
                    opt.role = "option";
                    opt.className = `tcs-rank-option ${isSel ? "is-selected" : ""}`;
                    opt.dataset.rankValue = item.value;
                    opt.setAttribute("aria-selected", isSel ? "true" : "false");
                    opt.innerHTML = `
                        <span class="tcs-rank-option-left">
                            <span class="tcs-rank-option-check">${isSel ? "✓" : ""}</span>
                            <span class="tcs-rank-option-name">${escapeHtml(getRankDisplayLabel(item.value))}</span>
                        </span>
                        <span class="tcs-rank-code-pill tier-${escapeHtml(grp.tier)}">${escapeHtml(item.code)}</span>
                    `;
                    opt.addEventListener("click", () => selectRank(item.value));
                    listEl.appendChild(opt);
                });
            });

            if (totalVisible === 0) {
                listEl.innerHTML = `<div class="tcs-rank-empty">${isEn() ? "No matching rank found." : "Nema pronađenog čina."}</div>`;
            }
        }

        function openMenu() {
            searchEl.value = "";
            renderList("");
            groupEl.classList.add("is-open");
            triggerBtn.setAttribute("aria-expanded", "true");
            const selEl = listEl.querySelector(".tcs-rank-option.is-selected");
            if (selEl) selEl.scrollIntoView({ block: "nearest" });
            setTimeout(() => searchEl.focus(), 20);
        }

        function moveFocus(delta) {
            const opts = Array.from(listEl.querySelectorAll(".tcs-rank-option"));
            if (opts.length === 0) return;
            opts.forEach((o) => o.classList.remove("is-focused"));
            focusedIdx = (focusedIdx + delta + opts.length) % opts.length;
            const target = opts[focusedIdx];
            target.classList.add("is-focused");
            target.scrollIntoView({ block: "nearest" });
        }

        triggerBtn.addEventListener("click", () => {
            if (groupEl.classList.contains("is-open")) closeMenu(false);
            else openMenu();
        });

        triggerBtn.addEventListener("keydown", (e) => {
            if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openMenu();
            }
        });

        searchEl.addEventListener("input", () => renderList(searchEl.value));
        searchEl.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                e.preventDefault();
                closeMenu(true);
            } else if (e.key === "ArrowDown") {
                e.preventDefault();
                moveFocus(1);
            } else if (e.key === "ArrowUp") {
                e.preventDefault();
                moveFocus(-1);
            } else if (e.key === "Enter") {
                e.preventDefault();
                const opts = Array.from(listEl.querySelectorAll(".tcs-rank-option"));
                const pick = (focusedIdx >= 0 && opts[focusedIdx]) ? opts[focusedIdx] : opts[0];
                if (pick && pick.dataset.rankValue) selectRank(pick.dataset.rankValue);
            }
        });

        document.addEventListener("click", (e) => {
            if (groupEl.classList.contains("is-open") && !groupEl.contains(e.target)) {
                closeMenu(false);
            }
        });

        if (window.TCS_I18N && typeof window.TCS_I18N.onChange === "function") {
            window.TCS_I18N.onChange(() => {
                syncDisplay();
                if (groupEl.classList.contains("is-open")) {
                    renderList(searchEl.value);
                }
            });
        }

        syncDisplay();
    })();

    function syncHeaderUserBadge() {
        if (!state.operator) return;
        const avatarEl = document.getElementById("headerUserAvatar");
        const titleEl = document.getElementById("headerUserTitle");
        const roleTag = window.TCS_I18N
            ? window.TCS_I18N.t(`role.${state.operator.role}`)
            : (ROLE_LABELS[state.operator.role] || "OPERATER");
        if (avatarEl) avatarEl.textContent = state.operator.initials;
        if (titleEl) {
            titleEl.textContent = `${state.operator.name.toUpperCase()} • ${roleTag} • TCS`;
        }
    }

    function applyAnimationsPreference(enabled) {
        const isEnabled = enabled !== false;
        document.body.classList.toggle("tcc-no-anim", !isEnabled);
        try {
            localStorage.setItem("tcsAnimations", isEnabled ? "true" : "false");
        } catch (_) {}
        const optEl = document.getElementById("optAnimations");
        if (optEl) optEl.checked = isEnabled;
    }

    try {
        applyAnimationsPreference(localStorage.getItem("tcsAnimations") !== "false");
    } catch (_) {}

    const TCS_ICONS = {
        hash: `<svg class="tcs-ico tcs-ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/></svg>`,
        lock: `<svg class="tcs-ico tcs-ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
        folder: `<svg class="tcs-ico tcs-ico-sm tcs-ico-gold" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`,
        chevDown: `<svg class="tcs-ico tcs-ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
        chevRight: `<svg class="tcs-ico tcs-ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`,
        edit: `<svg class="tcs-ico tcs-ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`,
        plus: `<svg class="tcs-ico tcs-ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
        close: `<svg class="tcs-ico tcs-ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
        zap: `<svg class="tcs-ico tcs-ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
        info: `<svg class="tcs-ico tcs-ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,
        checkCircle: `<svg class="tcs-ico tcs-ico-md tcs-ico-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`,
        alertTri: `<svg class="tcs-ico tcs-ico-md" style="color:var(--tcc-danger);" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
        download: `<svg class="tcs-ico tcs-ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`
    };

    function showTcsToast(title, message, variant = "success") {
        const stack = document.getElementById("tcsToastStack");
        if (!stack) return;
        const icons = {
            success: TCS_ICONS.checkCircle,
            info: `<span style="color:var(--tcc-info);display:inline-flex;">${TCS_ICONS.info}</span>`,
            warn: `<span style="color:var(--tcc-warn);display:inline-flex;">${TCS_ICONS.zap}</span>`,
            danger: TCS_ICONS.alertTri
        };
        const el = document.createElement("div");
        el.className = `tcs-toast toast-${variant}`;
        el.innerHTML = `
            <span class="tcs-toast-icon">${icons[variant] || TCS_ICONS.checkCircle}</span>
            <div class="tcs-toast-body">
                <strong>${escapeHtml(title)}</strong>
                ${message ? `<span>${escapeHtml(message)}</span>` : ""}
            </div>
        `;
        stack.appendChild(el);
        while (stack.children.length > 3) {
            stack.firstElementChild?.remove();
        }
        setTimeout(() => {
            el.classList.add("is-leaving");
            setTimeout(() => el.remove(), 220);
        }, 3200);
    }

    function triggerLoginShake(fieldEl = null) {
        const target = fieldEl ? (fieldEl.closest(".pill-field-group") || fieldEl) : document.getElementById("loginForm");
        if (!target) return;
        target.classList.remove("tcs-shake", "tcs-field-error");
        void target.offsetWidth;
        target.classList.add("tcs-shake");
        if (target.classList.contains("pill-field-group")) {
            target.classList.add("tcs-field-error");
            setTimeout(() => target.classList.remove("tcs-field-error"), 1400);
        }
        setTimeout(() => target.classList.remove("tcs-shake"), 380);
    }

    const typingPeers = new Map();
    let localTypingStopTimer = null;
    let lastTypingEmitAt = 0;

    function getCurrentTypingTarget() {
        if (!state.operator) return null;
        if (state.activeDmUserId) {
            return { isPrivateDm: true, toUserId: state.activeDmUserId, channelId: null };
        }
        if (state.peekMainChannel) {
            return { isPrivateDm: false, toUserId: null, channelId: MAIN_CHANNEL_ID };
        }
        const joinedId = state.operator.joinedChannelId;
        if (joinedId && state.channels[joinedId]) {
            return { isPrivateDm: false, toUserId: null, channelId: joinedId };
        }
        return null;
    }

    function emitTypingState(isTyping) {
        if (!socket || !socket.connected || !state.operator) return;
        const target = getCurrentTypingTarget();
        if (!target) return;
        socket.emit("typing-status", { ...target, isTyping: Boolean(isTyping) });
        if (!isTyping) {
            lastTypingEmitAt = 0;
            clearTimeout(localTypingStopTimer);
            localTypingStopTimer = null;
        }
    }

    function renderTypingIndicator() {
        const bar = document.getElementById("typingIndicatorBar");
        const txt = document.getElementById("typingIndicatorText");
        if (!bar || !txt) return;
        if (!state.operator) {
            bar.classList.remove("visible");
            return;
        }
        const now = Date.now();
        const activeNames = [];
        for (const [sid, info] of typingPeers.entries()) {
            if (!info || now > info.expiresAt) {
                typingPeers.delete(sid);
                continue;
            }
            const matchesDm = Boolean(state.activeDmUserId && info.isPrivateDm && sid === state.activeDmUserId);
            const activeChId = state.peekMainChannel
                ? MAIN_CHANNEL_ID
                : (state.operator.joinedChannelId || null);
            const matchesCh = Boolean(!state.activeDmUserId && !info.isPrivateDm && activeChId && info.channelId === activeChId);
            if (matchesDm || matchesCh) {
                activeNames.push(`${info.rank || ""} ${info.name || "Operater"}`.trim());
            }
        }
        if (activeNames.length === 0) {
            bar.classList.remove("visible");
            return;
        }
        const tFn = (k, v) => (window.TCS_I18N ? window.TCS_I18N.t(k, v) : k);
        txt.textContent = activeNames.length === 1
            ? tFn("chat.typingOne", { name: activeNames[0] })
            : tFn("chat.typingMany", { names: activeNames.slice(0, 2).join(", ") });
        bar.classList.add("visible");
    }

    function setLoginSubmitting(isBusy) {
        const btn = document.getElementById("loginBtn");
        if (btn) {
            btn.disabled = isBusy;
            btn.style.opacity = isBusy ? "0.78" : "1";
            if (!isBusy) {
                btn.classList.remove("is-success");
                const lbl = btn.querySelector("span");
                if (lbl) lbl.textContent = window.TCS_I18N ? window.TCS_I18N.t("login.submit") : "PRIJAVA";
            }
        }
    }

    const isLinuxClient = Boolean(
        (typeof window !== "undefined" && window.tcsDesktop && window.tcsDesktop.platform === "linux") ||
        (typeof navigator !== "undefined" && /linux/i.test(navigator.platform || navigator.userAgent || "") && !/android/i.test(navigator.userAgent || ""))
    );
    const toggleAdUserBtnEl = document.getElementById("toggleAdUserBtn");
    if (toggleAdUserBtnEl) {
        toggleAdUserBtnEl.style.display = "none";
    }

    let detectedServerAuthMode = isLinuxClient ? "ldap" : "local";
    let detectedServerDirType = "samba";
    let detectedServerOnline = false;
    let detectedServerState = "scanning"; // scanning | empty | online | offline
    let authProbeTimer = null;
    let userEditedServerInput = false;
    let autoDiscoverInterval = null;

    function isUsernameMode() {
        return isLinuxClient || detectedServerAuthMode === "ldap";
    }

    function updateLoginAuthModeUI(mode, dirType, serverState) {
        const badgeEl = document.getElementById("loginAuthModeBadge");
        const adGroupEl = document.getElementById("adUsernameGroup");
        const adInputEl = document.getElementById("adUsernameInput");
        const nameGroupEl = document.getElementById("nameFieldGroup");
        const nameInputEl = document.getElementById("nameInput");
        const subtitleEl = document.getElementById("loginSubtitle");
        const passEl = document.getElementById("passwordInput");
        const isEn = window.TCS_I18N && window.TCS_I18N.getLang && window.TCS_I18N.getLang() === "en";

        const normalizedState = serverState === true ? "online" : (serverState === false ? "offline" : (serverState || "empty"));
        detectedServerState = normalizedState;
        detectedServerOnline = normalizedState === "online";

        if (detectedServerOnline) {
            detectedServerAuthMode = mode === "ldap" ? "ldap" : "local";
            detectedServerDirType = dirType === "openldap" ? "openldap" : "samba";
        } else {
            detectedServerAuthMode = isLinuxClient ? "ldap" : "local";
        }

        const useUsername = isUsernameMode();
        if (adGroupEl) adGroupEl.style.display = useUsername ? "" : "none";
        if (nameGroupEl) nameGroupEl.style.display = useUsername ? "none" : "";

        if (adInputEl) {
            adInputEl.setAttribute("data-i18n-placeholder", "login.userPh");
            adInputEl.placeholder = window.TCS_I18N
                ? window.TCS_I18N.t("login.userPh")
                : "Unesite svoje korisničko ime (npr. ihorvat)";
        }
        if (nameInputEl) {
            nameInputEl.setAttribute("data-i18n-placeholder", "login.namePh");
            nameInputEl.placeholder = window.TCS_I18N
                ? window.TCS_I18N.t("login.namePh")
                : "Unesite svoje ime i prezime (npr. Ivan Horvat)";
        }

        if (subtitleEl) {
            const subKey = useUsername ? "login.subtitleLinux" : "login.subtitle";
            subtitleEl.setAttribute("data-i18n", subKey);
            subtitleEl.textContent = window.TCS_I18N
                ? window.TCS_I18N.t(subKey)
                : (useUsername
                    ? "Unesite svoje korisničko ime i lozinku za prijavu u sustav."
                    : "Unesite svoje ime i prezime te pristupnu lozinku za prijavu u sustav.");
        }

        if (passEl) {
            const passKey = useUsername ? "login.passLinuxPh" : "login.passPh";
            passEl.setAttribute("data-i18n-placeholder", passKey);
            passEl.placeholder = window.TCS_I18N
                ? window.TCS_I18N.t(passKey)
                : (useUsername ? "Unesite lozinku" : "Unesite pristupnu lozinku");
        }

        if (badgeEl) {
            if (detectedServerOnline) {
                badgeEl.className = "login-auth-mode-badge is-local";
                badgeEl.textContent = `● ${isEn ? "Server online" : "Poslužitelj aktivan"}`;
                badgeEl.style.display = "inline-flex";
            } else if (normalizedState === "scanning") {
                badgeEl.className = "login-auth-mode-badge is-ldap";
                badgeEl.textContent = `● ${isEn ? "Searching for server..." : "Tražim poslužitelj u mreži..."}`;
                badgeEl.style.display = "inline-flex";
            } else if (normalizedState === "offline") {
                badgeEl.className = "login-auth-mode-badge is-offline";
                badgeEl.textContent = `● ${isEn ? "Server unreachable" : "Poslužitelj nedostupan"}`;
                badgeEl.style.display = "inline-flex";
            } else {
                badgeEl.style.display = "none";
            }
        }
    }

    updateLoginAuthModeUI(detectedServerAuthMode, detectedServerDirType, "scanning");
    document.getElementById("loginLangToggleBtn")?.addEventListener("click", () => {
        setTimeout(() => updateLoginAuthModeUI(detectedServerAuthMode, detectedServerDirType, detectedServerState), 20);
    });

    async function probeServerAuthMode(rawUrl) {
        const typed = String(rawUrl !== undefined ? rawUrl : (document.getElementById("serverUrlInput")?.value || "")).trim();
        if (!typed) {
            updateLoginAuthModeUI(isLinuxClient ? "ldap" : "local", "samba", "empty");
            return false;
        }
        const target = normalizeServerUrl(typed);
        if (!target) {
            updateLoginAuthModeUI(isLinuxClient ? "ldap" : "local", "samba", "empty");
            return false;
        }
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const tid = setTimeout(() => { try { controller?.abort(); } catch (_) {} }, 1800);
        try {
            const resp = await fetch(`${target}/api/health`, {
                method: "GET",
                cache: "no-store",
                signal: controller ? controller.signal : undefined
            });
            clearTimeout(tid);
            if (!resp.ok) {
                updateLoginAuthModeUI(isLinuxClient ? "ldap" : "local", "samba", "offline");
                return false;
            }
            const data = await resp.json();
            updateLoginAuthModeUI(data?.authMode || "local", data?.directoryType || "samba", "online");
            return true;
        } catch (_) {
            clearTimeout(tid);
            updateLoginAuthModeUI(isLinuxClient ? "ldap" : "local", "samba", "offline");
            return false;
        }
    }

    async function autoDiscoverLanServer(forceFill = false) {
        const serverEl = document.getElementById("serverUrlInput");
        if (!serverEl) return false;
        const queryServer = new URLSearchParams(window.location.search).get("server");
        if (queryServer) return probeServerAuthMode(queryServer);

        const currentTyped = (serverEl.value || "").trim();
        if (currentTyped && !forceFill) {
            const ok = await probeServerAuthMode(currentTyped);
            if (ok) return true;
        }

        if (ipcRenderer && typeof ipcRenderer.invoke === "function") {
            if (!currentTyped) {
                updateLoginAuthModeUI(detectedServerAuthMode, detectedServerDirType, "scanning");
            }
            try {
                const res = await ipcRenderer.invoke("discover-lan-server");
                if (res && res.found && res.display) {
                    if (!userEditedServerInput || !currentTyped || forceFill) {
                        serverEl.value = res.display;
                        SOCKET_URL = normalizeServerUrl(res.url || res.display);
                        if (tacticalMapCtrl && typeof tacticalMapCtrl.setTileBaseUrl === "function") {
                            tacticalMapCtrl.setTileBaseUrl(SOCKET_URL);
                        }
                    }
                    return await probeServerAuthMode(serverEl.value);
                }
            } catch (_) {}
        }

        if (currentTyped) {
            return await probeServerAuthMode(currentTyped);
        }
        updateLoginAuthModeUI(isLinuxClient ? "ldap" : "local", "samba", "offline");
        return false;
    }

    const loginServerUrlEl = document.getElementById("serverUrlInput");
    if (loginServerUrlEl) {
        const scheduleProbe = () => {
            userEditedServerInput = true;
            clearTimeout(authProbeTimer);
            authProbeTimer = setTimeout(() => probeServerAuthMode(loginServerUrlEl.value), 350);
        };
        loginServerUrlEl.addEventListener("input", scheduleProbe);
        loginServerUrlEl.addEventListener("blur", () => probeServerAuthMode(loginServerUrlEl.value));
    }

    setTimeout(() => autoDiscoverLanServer(false), 180);
    autoDiscoverInterval = setInterval(() => {
        const loginScreenEl = document.getElementById("loginScreen");
        const onLogin = loginScreenEl && getComputedStyle(loginScreenEl).display !== "none";
        if (!onLogin) return;
        if (!detectedServerOnline && !userEditedServerInput) {
            autoDiscoverLanServer(false);
        }
    }, 3500);

    const loginForm = document.getElementById("loginForm");
    if (loginForm) {
        loginForm.addEventListener("submit", (e) => {
            e.preventDefault();

            const nameEl = document.getElementById("nameInput");
            const adUserEl = document.getElementById("adUsernameInput");
            const passEl = document.getElementById("passwordInput");
            const serverUrlEl = document.getElementById("serverUrlInput");
            const errorEl = document.getElementById("loginErrorMsg");

            const useUsername = isUsernameMode();
            const name = useUsername ? "" : (nameEl?.value || "").trim();
            const adUsername = useUsername ? (adUserEl?.value || "").trim() : "";
            const username = adUsername || name.toLowerCase().replace(/\s+/g, ".");
            const rank = "";
            const unit = "";
            const password = passEl?.value || "";
            const rawServer = (serverUrlEl?.value || "").trim();
            const queryServer = new URLSearchParams(window.location.search).get("server");

            if (!rawServer && !queryServer) {
                if (errorEl) errorEl.textContent = window.TCS_I18N ? window.TCS_I18N.t("login.errMissingServer") : "Poslužitelj nije pronađen — unesite točnu IP adresu poslužitelja (npr. 192.168.100.10:3000).";
                triggerLoginShake(serverUrlEl);
                serverUrlEl?.focus();
                return;
            }
            if (useUsername) {
                if (!adUsername || !password.trim()) {
                    if (errorEl) errorEl.textContent = window.TCS_I18N ? window.TCS_I18N.t("login.errMissingLinux") : "Unesite korisničko ime, lozinku i adresu poslužitelja.";
                    const missingEl = !adUsername ? adUserEl : passEl;
                    triggerLoginShake(missingEl);
                    missingEl?.focus();
                    return;
                }
            } else {
                if (!name || !password.trim()) {
                    if (errorEl) errorEl.textContent = window.TCS_I18N ? window.TCS_I18N.t("login.errMissing") : "Unesite ime i prezime, pristupnu lozinku i adresu poslužitelja.";
                    const missingEl = !name ? nameEl : passEl;
                    triggerLoginShake(missingEl);
                    missingEl?.focus();
                    return;
                }
            }

            if (errorEl) errorEl.textContent = "";

            if (!queryServer) {
                SOCKET_URL = normalizeServerUrl(rawServer);
                if (tacticalMapCtrl && typeof tacticalMapCtrl.setTileBaseUrl === "function") {
                    tacticalMapCtrl.setTileBaseUrl(SOCKET_URL);
                }
            }

            const remember = document.getElementById("rememberCredentialsCheck")?.checked;
            try {
                if (remember) {
                    localStorage.setItem(PROFILE_KEY, JSON.stringify({ name, adUsername, rank, unit, serverUrl: SOCKET_URL }));
                } else {
                    localStorage.removeItem(PROFILE_KEY);
                }
            } catch (_) {}

            state.activeUsername = username;
            state.activePassword = password;

            const displayName = name || adUsername;
            const op = {
                id: "self-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
                username,
                name: displayName,
                rank,
                unit,
                role: "operator",
                roleLabel: ROLE_LABELS.operator,
                initials: computeInitials(displayName),
                email: username.includes("@") ? username : `${username}@tcs.local`,
                online: true,
                joinedChannelId: null
            };

            if (passEl) passEl.value = "";
            setLoginSubmitting(true);
            authenticateAndEnterWorkspace(op);
        });
    }

    function authenticateAndEnterWorkspace(op) {
        const errorEl = document.getElementById("loginErrorMsg");
        const ioClient = resolveIoClient();

        if (typeof ioClient !== "function") {
            setLoginSubmitting(false);
            if (errorEl) {
                errorEl.textContent = "Socket.IO klijent nije dostupan. Provjeri je li server pokrenut na portu 3000.";
            }
            return;
        }

        if (socket) {
            try {
                socket.removeAllListeners();
                socket.disconnect();
            } catch (_) {}
        }

        socket = ioClient(SOCKET_URL, {
            forceNew: true,
            transports: ["websocket", "polling"],
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            timeout: 4500
        });

        let settled = false;
        let authenticated = false;

        const failLogin = (message) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            setLoginSubmitting(false);
            if (errorEl) errorEl.textContent = message;
            triggerLoginShake(document.getElementById("passwordInput"));
            try {
                socket.removeAllListeners();
                socket.disconnect();
            } catch (_) {}
        };

        const timer = setTimeout(() => {
            failLogin(`Server na ${SOCKET_URL} ne odgovara (timeout).`);
        }, 5000);

        attachActiveSocketListeners();

        socket.on("connect", () => {
            if (tacticalMapCtrl && typeof tacticalMapCtrl.setTileBaseUrl === "function") {
                tacticalMapCtrl.setTileBaseUrl(SOCKET_URL);
            }
            if (!authenticated) {
                socket.emit("register", {
                    id: op.id,
                    username: state.activeUsername,
                    name: op.name,
                    rank: op.rank,
                    unit: op.unit,
                    password: state.activePassword,
                    joinedChannelId: null
                });
            } else if (state.operator && state.sessionToken) {
                socket.emit("resume-session", {
                    sessionToken: state.sessionToken,
                    name: state.operator.name,
                    rank: state.operator.rank,
                    unit: state.operator.unit,
                    availability: state.availability || "active",
                    joinedChannelId: state.operator.joinedChannelId || null
                });
            }
        });

        socket.on("connect_error", (err) => {
            if (!authenticated) {
                failLogin(`Greška spajanja na server: ${err?.message || "nedostupan"}`);
            }
        });

        socket.on("auth-error", (payload) => {
            if (!authenticated) {
                failLogin(payload?.message || "Pogrešni podaci ili lozinka.");
            }
        });

        socket.on("auth-success", (payload) => {
            if (settled) return;
            settled = true;
            authenticated = true;
            clearTimeout(timer);
            setLoginSubmitting(false);
            if (errorEl) errorEl.textContent = "";

            const rawRole = payload?.role || payload?.roleLabel || payload?.user?.role || "";
            const normalizedRole = normalizeRole(rawRole);
            const resolvedName = payload?.name || op.name;
            const resolvedUnit = payload?.unit || op.unit;
            const verifiedOp = {
                ...op,
                name: resolvedName,
                unit: resolvedUnit,
                initials: computeInitials(resolvedName),
                role: normalizedRole,
                roleLabel: payload?.roleLabel || ROLE_LABELS[normalizedRole],
                adAccount: payload?.adAccount || payload?.user?.username || op.username
            };

            state.sessionToken = payload?.sessionToken || "";
            state.activePassword = "";
            const loginBtnEl = document.getElementById("loginBtn");
            if (loginBtnEl && !document.body.classList.contains("tcc-no-anim")) {
                loginBtnEl.classList.add("is-success");
                const lbl = loginBtnEl.querySelector("span");
                if (lbl) lbl.textContent = window.TCS_I18N ? window.TCS_I18N.t("login.connected") : "✓ POVEZANO";
                setTimeout(() => {
                    loginBtnEl.classList.remove("is-success");
                    if (lbl) lbl.textContent = window.TCS_I18N ? window.TCS_I18N.t("login.submit") : "PRIJAVA";
                    enterWorkspace(verifiedOp, payload);
                }, 170);
            } else {
                enterWorkspace(verifiedOp, payload);
            }
        });
    }

    function upsertServerChannel(rawData) {
        const chData = extractChannelPayload(rawData);
        if (!chData || !chData.id) return false;
        const isPrivate = Boolean(chData.isPrivate);
        const resolvedPin = normalizePin(chData.pin, isPrivate);
        const resolvedGroupId = chData.groupId ? String(chData.groupId) : null;

        let changed = false;
        if (!state.channels[chData.id]) {
            state.channels[chData.id] = {
                id: chData.id,
                name: chData.name,
                description: chData.description || "Operativni kanal • AES-256-GCM",
                groupId: resolvedGroupId,
                isPrivate,
                pin: resolvedPin,
                isDefault: false,
                createdBy: chData.createdBy || null,
                unread: 0,
                messages: []
            };
            changed = true;
        } else {
            const existing = state.channels[chData.id];
            const nextName = chData.name || existing.name;
            const nextDesc = chData.description || existing.description;
            const nextGroupId = chData.groupId !== undefined ? resolvedGroupId : (existing.groupId || null);
            if (
                existing.name !== nextName ||
                existing.description !== nextDesc ||
                (existing.groupId || null) !== nextGroupId ||
                existing.isPrivate !== isPrivate ||
                existing.pin !== resolvedPin
            ) {
                existing.name = nextName;
                existing.description = nextDesc;
                existing.groupId = nextGroupId;
                existing.isPrivate = isPrivate;
                existing.pin = resolvedPin;
                changed = true;
            }
        }

        if (changed && isPrivate && state.settings.requirePinOnEveryEntry) {
            state.unlockedChannels.delete(chData.id);
        }
        return changed;
    }

    function mergeChannelHistory(channelId, messages) {
        if (!channelId || !Array.isArray(messages)) return false;
        const ch = state.channels[channelId];
        if (!ch) return false;

        const existingKeys = new Set(
            (ch.messages || []).map((m) => `${m.author}|${m.time}|${m.text}`)
        );

        const normalizedHistory = messages
            .filter((m) => m && (m.text || m.file))
            .map((m) => {
                const author = m.author || "Operater";
                const cleanName = author.split(" ").slice(1).join(" ") || author;
                const isOwn = Boolean(
                    state.operator &&
                    author === `${state.operator.rank} ${state.operator.name}`.trim()
                );
                const normalizedFile = normalizeIncomingFile(m.file);
                if (normalizedFile) {
                    registerSharedFile({
                        ...normalizedFile,
                        sender: normalizedFile.sender || author,
                        time: normalizedFile.time || m.time || nowTimeShort(),
                        channelName: normalizedFile.channelName || ch.name
                    });
                }
                return {
                    author,
                    initials: computeInitials(cleanName),
                    time: m.time || nowTimeShort(),
                    own: isOwn,
                    text: m.text || "",
                    file: normalizedFile
                };
            })
            .filter((m) => !existingKeys.has(`${m.author}|${m.time}|${m.text}`));

        if (normalizedHistory.length > 0) {
            ch.messages = [...normalizedHistory, ...(ch.messages || [])];
            return true;
        }
        return false;
    }

    function buildUsersSignature(usersList) {
        return (usersList || [])
            .map((u) => `${u.id}|${u.name}|${u.rank}|${u.unit}|${u.role}|${u.availability || "active"}|${u.joinedChannelId || ""}`)
            .sort()
            .join(";");
    }

    function applyUsersUpdate(users, forceRender = false) {
        if (!Array.isArray(users)) return false;
        if (!state.operator) {
            state.pendingUsersUpdate = users;
            return false;
        }

        const existingById = new Map(state.onlineUsers.map((u) => [u.id, u]));
        const mapped = users.map((u, idx) => {
            const id = u.id || `usr-${idx}`;
            const prev = existingById.get(id);
            const role = normalizeRole(u.role || u.roleLabel || prev?.role);
            const incomingChannelId =
                u.joinedChannelId !== undefined ? u.joinedChannelId : u.channelId;

            let joinedChannelId = null;
            if (incomingChannelId !== undefined) {
                joinedChannelId = incomingChannelId;
            } else if (prev && prev.joinedChannelId !== undefined) {
                joinedChannelId = prev.joinedChannelId;
            }

            if (id === state.operator.id && incomingChannelId !== undefined) {
                state.operator.joinedChannelId = joinedChannelId;
            }

            return {
                id,
                username: u.username || prev?.username || "",
                adAccount: u.adAccount || prev?.adAccount || "",
                name: u.name || "Operater",
                rank: u.rank || "",
                unit: u.unit || "TCS",
                role,
                roleLabel: u.roleLabel || ROLE_LABELS[role],
                availability: u.availability || prev?.availability || "active",
                initials: computeInitials(u.name || "OP"),
                email: `${(u.name || "operater").toLowerCase().replace(/\s+/g, ".")}@tcs.local`,
                online: true,
                joinedChannelId,
                joinedChannelName: u.joinedChannelName || (joinedChannelId ? state.channels[joinedChannelId]?.name || prev?.joinedChannelName || null : null)
            };
        });

        if (mapped.length === 0) return false;

        const prevSig = buildUsersSignature(state.onlineUsers);
        const nextSig = buildUsersSignature(mapped);
        state.onlineUsers = mapped;
        hydrateDmHistoryForPeers();

        if (forceRender || prevSig !== nextSig) {
            renderAll();
            return true;
        }
        return false;
    }

    function mergeSharedFilesFromServer(filesList) {
        if (!Array.isArray(filesList) || filesList.length === 0) return false;
        let added = false;
        filesList.forEach((raw) => {
            if (!raw || !raw.name) return;
            const normalized = normalizeIncomingFile(raw);
            const exists = state.files.some(
                (item) =>
                    item.name === normalized.name &&
                    item.sender === normalized.sender &&
                    item.time === normalized.time &&
                    (item.channelName || "") === (normalized.channelName || "")
            );
            if (!exists) {
                state.files.push(normalized);
                added = true;
            }
        });
        if (added) {
            state.files = state.files.slice(0, 200);
            savePersistedFiles(state.files);
        }
        return added;
    }

    function hydrateDmHistoryForPeers() {
        if (!state.operator || !state.dmHistoryByPeerKey) return false;
        let changed = false;
        const myFullAuthor = `${state.operator.rank} ${state.operator.name}`.trim();

        state.onlineUsers.forEach((peer) => {
            if (!peer || peer.id === state.operator.id) return;
            const candidateKeys = [
                getPeerKey(peer),
                String(peer.name || "").trim().toLowerCase(),
                String(peer.username || "").trim().toLowerCase()
            ].filter(Boolean);

            const matchedKey = candidateKeys.find((k) => Array.isArray(state.dmHistoryByPeerKey[k]));
            if (!matchedKey) return;

            const serverList = state.dmHistoryByPeerKey[matchedKey] || [];
            if (!state.directMessages[peer.id]) state.directMessages[peer.id] = [];
            const existingKeys = new Set(
                state.directMessages[peer.id].map((m) => `${m.author}|${m.time}|${m.text}`)
            );

            const missing = serverList
                .filter((m) => m && (m.text || m.file))
                .map((m) => {
                    const author = m.author || "Operater";
                    const cleanName = author.split(" ").slice(1).join(" ") || author;
                    const normalizedFile = normalizeIncomingFile(m.file);
                    return {
                        author,
                        initials: computeInitials(cleanName),
                        time: m.time || nowTimeShort(),
                        own: author === myFullAuthor,
                        text: m.text || "",
                        file: normalizedFile
                    };
                })
                .filter((m) => !existingKeys.has(`${m.author}|${m.time}|${m.text}`));

            if (missing.length > 0) {
                state.directMessages[peer.id] = [...missing, ...state.directMessages[peer.id]];
                changed = true;
            }
        });
        return changed;
    }

    function applyFullSyncSnapshot(snapshot, forceRender = false) {
        if (!snapshot || typeof snapshot !== "object") return;
        let changed = false;

        if (Array.isArray(snapshot.channelGroups)) {
            const prevGrpSig = JSON.stringify(state.channelGroups);
            const nextGrpSig = JSON.stringify(snapshot.channelGroups);
            if (prevGrpSig !== nextGrpSig) {
                state.channelGroups = snapshot.channelGroups;
                changed = true;
            }
        }

        if (Array.isArray(snapshot.channels)) {
            const incomingIds = new Set(snapshot.channels.map((c) => c?.id).filter(Boolean));
            Object.keys(state.channels).forEach((chId) => {
                if (chId !== MAIN_CHANNEL_ID && !incomingIds.has(chId)) {
                    delete state.channels[chId];
                    changed = true;
                }
            });
            snapshot.channels.forEach((ch) => {
                if (upsertServerChannel(ch)) changed = true;
            });
        }

        if (Array.isArray(snapshot.mainMessages)) {
            if (snapshot.mainMessages.length === 0 && (state.channels[MAIN_CHANNEL_ID]?.messages?.length || 0) > 0) {
                state.channels[MAIN_CHANNEL_ID].messages = [];
                changed = true;
            } else if (mergeChannelHistory(MAIN_CHANNEL_ID, snapshot.mainMessages)) {
                changed = true;
            }
        }

        if (Array.isArray(snapshot.sharedFiles)) {
            const normalizedServerFiles = snapshot.sharedFiles
                .filter((raw) => raw && raw.name)
                .map((raw) => normalizeIncomingFile(raw));
            const prevFilesSig = JSON.stringify(state.files);
            const nextFilesSig = JSON.stringify(normalizedServerFiles);
            if (prevFilesSig !== nextFilesSig) {
                state.files = normalizedServerFiles;
                savePersistedFiles(state.files);
                changed = true;
            }
        }

        if (Array.isArray(snapshot.orders)) {
            const prevOrdSig = JSON.stringify(state.orders);
            const nextOrdSig = JSON.stringify(snapshot.orders);
            if (prevOrdSig !== nextOrdSig) {
                state.orders = snapshot.orders;
                changed = true;
            }
        }

        if (Array.isArray(snapshot.boardTasks)) {
            const prevTaskSig = JSON.stringify(state.boardTasks);
            const nextTaskSig = JSON.stringify(snapshot.boardTasks);
            if (prevTaskSig !== nextTaskSig) {
                state.boardTasks = snapshot.boardTasks;
                changed = true;
            }
        }

        if (Array.isArray(snapshot.sitreps)) {
            const prevSitSig = JSON.stringify(state.sitreps);
            const nextSitSig = JSON.stringify(snapshot.sitreps);
            if (prevSitSig !== nextSitSig) {
                state.sitreps = snapshot.sitreps;
                changed = true;
            }
        }

        if (snapshot.tacticalMap && typeof snapshot.tacticalMap === "object") {
            const prevMapSig = JSON.stringify(state.tacticalMap);
            const nextMapSig = JSON.stringify(snapshot.tacticalMap);
            if (prevMapSig !== nextMapSig) {
                state.tacticalMap = {
                    items: Array.isArray(snapshot.tacticalMap.items) ? snapshot.tacticalMap.items : [],
                    allowAllEdit: snapshot.tacticalMap.allowAllEdit !== false,
                    updatedAt: snapshot.tacticalMap.updatedAt || null
                };
                if (tacticalMapCtrl) tacticalMapCtrl.setServerState(state.tacticalMap);
                syncMapToPopout();
                changed = true;
            }
        }

        if (snapshot.directMessagesByPeerKey && typeof snapshot.directMessagesByPeerKey === "object") {
            state.dmHistoryByPeerKey = {
                ...state.dmHistoryByPeerKey,
                ...snapshot.directMessagesByPeerKey
            };
            if (hydrateDmHistoryForPeers()) {
                changed = true;
            }
        }

        if (Array.isArray(snapshot.users)) {
            const usersRendered = applyUsersUpdate(snapshot.users, false);
            if (usersRendered) {
                changed = false; // applyUsersUpdate already called renderAll()
            }
        }

        if (forceRender || changed) {
            renderAll();
        }
    }

    function enterWorkspace(op, initialPayload = null) {
        state.operator = { ...op, joinedChannelId: null };
        state.onlineUsers = [state.operator];
        state.activeChannelId = null;
        state.targetChannelId = null;
        state.pendingChannelId = null;
        state.pendingPinCallback = null;
        state.activeDmUserId = null;
        state.peekMainChannel = false;
        state.unlockedChannels.clear();
        state.files = [];
        state.channels[MAIN_CHANNEL_ID].messages = [];
        Object.keys(state.channels).forEach((chId) => {
            if (chId !== MAIN_CHANNEL_ID) delete state.channels[chId];
        });
        state.directMessages = {};
        state.dmHistoryByPeerKey = {};
        state.orders = [];
        state.boardTasks = [];
        state.sitreps = [];
        state.channelGroups = [];
        state.unreadSitreps = 0;
        state.activeBoardTab = "tasks";
        state.tacticalMap = { items: [], allowAllEdit: true, updatedAt: null };
        state.unreadMapChanges = 0;
        state.ignoreNextMapUnread = false;
        state.availability = "active";

        if (initialPayload && typeof initialPayload === "object") {
            if (Array.isArray(initialPayload.channelGroups)) {
                state.channelGroups = initialPayload.channelGroups;
            }
            if (Array.isArray(initialPayload.channels)) {
                initialPayload.channels.forEach((ch) => upsertServerChannel(ch));
            }
            if (Array.isArray(initialPayload.mainMessages)) {
                mergeChannelHistory(MAIN_CHANNEL_ID, initialPayload.mainMessages);
            }
            if (Array.isArray(initialPayload.sharedFiles)) {
                state.files = initialPayload.sharedFiles
                    .filter((raw) => raw && raw.name)
                    .map((raw) => normalizeIncomingFile(raw));
                savePersistedFiles(state.files);
            }
            if (Array.isArray(initialPayload.orders)) {
                state.orders = initialPayload.orders;
            }
            if (Array.isArray(initialPayload.boardTasks)) {
                state.boardTasks = initialPayload.boardTasks;
            }
            if (Array.isArray(initialPayload.sitreps)) {
                state.sitreps = initialPayload.sitreps;
            }
            if (initialPayload.tacticalMap && typeof initialPayload.tacticalMap === "object") {
                state.tacticalMap = {
                    items: Array.isArray(initialPayload.tacticalMap.items) ? initialPayload.tacticalMap.items : [],
                    allowAllEdit: initialPayload.tacticalMap.allowAllEdit !== false,
                    updatedAt: initialPayload.tacticalMap.updatedAt || null
                };
            }
            if (tacticalMapCtrl) tacticalMapCtrl.setServerState(state.tacticalMap);
            syncMapToPopout();
            if (initialPayload.directMessagesByPeerKey && typeof initialPayload.directMessagesByPeerKey === "object") {
                state.dmHistoryByPeerKey = { ...initialPayload.directMessagesByPeerKey };
            }
            if (Array.isArray(initialPayload.users) && initialPayload.users.length > 0) {
                applyUsersUpdate(initialPayload.users, false);
            } else if (Array.isArray(state.pendingUsersUpdate) && state.pendingUsersUpdate.length > 0) {
                applyUsersUpdate(state.pendingUsersUpdate, false);
            }
            hydrateDmHistoryForPeers();
        } else if (Array.isArray(state.pendingUsersUpdate) && state.pendingUsersUpdate.length > 0) {
            applyUsersUpdate(state.pendingUsersUpdate, false);
        }
        state.pendingUsersUpdate = null;

        try {
            sessionStorage.setItem(SESSION_KEY, JSON.stringify(state.operator));
        } catch (_) {}

        syncHeaderUserBadge();
        applyRolePermissionsToUI();
        document.getElementById("loginScreen")?.classList.remove("active");
        document.getElementById("chatScreen")?.classList.add("active");

        if (ipcRenderer) {
            ipcRenderer.send("win-enter-chat");
        }

        addSystemLog(`[TCS] Korisnik ${op.name}${op.unit && op.unit !== "TCS" ? ` (${op.unit})` : ""} prijavljen [${op.roleLabel}].`);
        renderAll();

        if (socket && socket.connected) {
            socket.emit("request-sync");
        }
    }

    function performLogout(reasonMsg = "") {
        savePersistedFiles(state.files);
        try {
            sessionStorage.removeItem(SESSION_KEY);
        } catch (_) {}

        if (socket) {
            try {
                socket.removeAllListeners();
                socket.disconnect();
            } catch (_) {}
        }

        state.operator = null;
        state.activeUsername = "";
        state.activePassword = "";
        state.sessionToken = "";
        state.pendingUsersUpdate = null;
        state.onlineUsers = [];
        state.activeChannelId = null;
        state.targetChannelId = null;
        state.pendingChannelId = null;
        state.pendingPinCallback = null;
        state.activeDmUserId = null;
        state.peekMainChannel = false;
        state.unlockedChannels.clear();
        typingPeers.forEach((p) => { if (p?.timer) clearTimeout(p.timer); });
        typingPeers.clear();
        renderTypingIndicator();
        setLoginSubmitting(false);

        document.getElementById("chatScreen")?.classList.remove("active");
        document.getElementById("loginScreen")?.classList.add("active");

        if (reasonMsg) {
            const errorEl = document.getElementById("loginErrorMsg");
            if (errorEl) errorEl.textContent = reasonMsg;
        }

        if (ipcRenderer) {
            ipcRenderer.send("close-map-popout");
            ipcRenderer.send("win-back-to-login");
        }
    }

    document.getElementById("logoutBtn")?.addEventListener("click", () => {
        performLogout();
    });

    function attachActiveSocketListeners() {
        if (!socket) return;

        socket.off("permission-denied");
        socket.off("kicked");
        socket.off("users-update");
        socket.off("sync-state");
        socket.off("session-resumed");
        socket.off("session-expired");
        socket.off("orders-update");
        socket.off("tasks-update");
        socket.off("sitreps-update");
        socket.off("map-update");
        socket.off("chat-message");
        socket.off("channel-member-joined");
        socket.off("channel-created");
        socket.off("channel-updated");
        socket.off("channel-deleted");
        socket.off("history-sync");
        socket.off("typing-status");

        socket.on("typing-status", (payload) => {
            if (!payload || !payload.senderId || !state.operator) return;
            if (payload.senderId === state.operator.id) return;
            if (payload.clearAll || !payload.isTyping) {
                const prev = typingPeers.get(payload.senderId);
                if (prev?.timer) clearTimeout(prev.timer);
                typingPeers.delete(payload.senderId);
                renderTypingIndicator();
                return;
            }
            const prev = typingPeers.get(payload.senderId);
            if (prev?.timer) clearTimeout(prev.timer);
            const timer = setTimeout(() => {
                typingPeers.delete(payload.senderId);
                renderTypingIndicator();
            }, 3800);
            typingPeers.set(payload.senderId, {
                name: payload.name || "Operater",
                rank: payload.rank || "",
                isPrivateDm: Boolean(payload.isPrivateDm),
                channelId: payload.channelId || null,
                expiresAt: Date.now() + 3800,
                timer
            });
            renderTypingIndicator();
        });

        socket.on("permission-denied", (payload) => {
            const msg = payload?.message || "Nemate ovlasti za ovu radnju.";
            const lower = String(msg).toLowerCase();
            if (lower.includes("pin") || lower.includes("zaklju") || lower.includes("kanal")) {
                const blockedId = state.pendingChannelId || state.activeChannelId || state.targetChannelId;
                if (blockedId) {
                    state.unlockedChannels.delete(blockedId);
                    if (state.operator?.joinedChannelId === blockedId) {
                        state.operator.joinedChannelId = null;
                    }
                    if (state.activeChannelId === blockedId) state.activeChannelId = null;
                    if (state.targetChannelId === blockedId) state.targetChannelId = null;
                }
                if (lower.includes("pin") && state.pendingChannelId) {
                    showPinModalError(msg);
                } else {
                    closePinModalAndClearPending();
                }
                addSystemLog(`[PIN] ${msg}`);
                renderAll();
                return;
            }
            addSystemLog(`[OVLASTI] ${msg}`);
            showAppAlert(msg, "Ovlasti");
        });

        socket.on("kicked", (payload) => {
            performLogout(payload?.reason || "Odspojeni ste od strane administratora.");
        });

        socket.on("users-update", (users) => {
            applyUsersUpdate(users, false);
        });

        socket.on("sync-state", (snapshot) => {
            applyFullSyncSnapshot(snapshot, false);
        });

        socket.on("session-resumed", (payload) => {
            if (state.operator && payload && payload.joinedChannelId !== undefined) {
                state.operator.joinedChannelId = payload.joinedChannelId;
                if (payload.joinedChannelId) {
                    state.unlockedChannels.add(payload.joinedChannelId);
                }
            }
            applyFullSyncSnapshot(payload, true);
        });

        socket.on("session-expired", (payload) => {
            performLogout(payload?.message || "Sesija je istekla. Molimo ponovno se prijavite.");
        });

        socket.on("orders-update", (list) => {
            const prevIds = new Set((state.orders || []).map((o) => o.id));
            state.orders = Array.isArray(list) ? list : [];
            const added = state.orders.filter((o) => o && !prevIds.has(o.id));
            if (added.length > 0) {
                playBeepIfEnabled();
                const latest = added[0];
                const isUrgent = latest.priority === "hitno";
                showTcsToast(
                    isUrgent ? "⚡ HITNA ZAPOVIJED" : "Nova zapovijed",
                    latest.title || "Provjerite sekciju Zapovijedi.",
                    isUrgent ? "danger" : "warn"
                );
            }
            updateRailBadges();
            renderOrdersView();
        });

        socket.on("tasks-update", (list) => {
            state.boardTasks = Array.isArray(list) ? list : [];
            updateRailBadges();
            renderBoardView();
        });

        socket.on("sitreps-update", (list) => {
            const prevIds = new Set((state.sitreps || []).map((s) => s.id));
            const nextList = Array.isArray(list) ? list : [];
            const myKey = state.operator ? getPeerKey(state.operator) : "";
            const newIncoming = nextList.filter((s) => s && !prevIds.has(s.id) && s.authorKey !== myKey);

            state.sitreps = nextList;
            const viewingSitreps =
                document.getElementById("viewBoard")?.classList.contains("active") &&
                state.activeBoardTab === "sitreps";

            if (newIncoming.length > 0 && !viewingSitreps) {
                state.unreadSitreps = (state.unreadSitreps || 0) + newIncoming.length;
                playBeepIfEnabled();
                const latest = newIncoming[0];
                const rType = String(latest.reportType || "sitrep").toLowerCase();
                const isEn = window.TCS_I18N?.getLang?.() === "en";
                const toastMeta = {
                    medevac: {
                        title: isEn ? "✚ URGENT MEDEVAC (9-Line)" : "✚ HITAN MEDEVAC (9-Line)",
                        variant: "danger"
                    },
                    uxo: {
                        title: isEn ? "⚠ New UXO / EOD ID REPORT" : "⚠ Novi UXO / EOD ID REPORT",
                        variant: "warn"
                    },
                    salute: {
                        title: isEn ? "◎ New SALUTE / CONTACT Report" : "◎ Novo SALUTE / KONTAKT izvješće",
                        variant: "warn"
                    },
                    logreq: {
                        title: isEn ? "▣ New LOGREQ Report" : "▣ Novi LOGREQ zahtjev",
                        variant: "info"
                    },
                    sitrep: {
                        title: isEn ? "📋 New SITREP Report" : "📋 Novo SITREP izvješće",
                        variant: "info"
                    }
                }[rType] || {
                    title: isEn ? "📋 New Tactical Report" : "📋 Novo taktičko izvješće",
                    variant: "info"
                };
                showTcsToast(
                    toastMeta.title,
                    `${latest.author || (isEn ? "Operator" : "Operater")} → ${latest.targetLabel || ""}`,
                    toastMeta.variant
                );
            }
            updateRailBadges();
            renderSitrepsView();
        });

        socket.on("map-update", (mapPayload) => {
            if (!mapPayload || typeof mapPayload !== "object") return;
            const prevSig = JSON.stringify(state.tacticalMap?.items || []);
            const nextItems = Array.isArray(mapPayload.items) ? mapPayload.items : [];
            const nextSig = JSON.stringify(nextItems);
            const mapChanged = prevSig !== nextSig;

            state.tacticalMap = {
                items: nextItems,
                allowAllEdit: mapPayload.allowAllEdit !== false,
                updatedAt: mapPayload.updatedAt || null
            };
            if (tacticalMapCtrl) tacticalMapCtrl.setServerState(state.tacticalMap);
            syncMapToPopout();

            const isViewingMap = document.getElementById("viewMap")?.classList.contains("active");
            if (state.ignoreNextMapUnread) {
                state.ignoreNextMapUnread = false;
            } else if (mapChanged && isAdmin() && !isViewingMap) {
                state.unreadMapChanges = (state.unreadMapChanges || 0) + 1;
            }
            updateRailBadges();
        });

        socket.on("channel-member-joined", (payload) => {
            const targetChannelId = payload?.channelId || payload?.joinedChannelId;
            if (!payload || !targetChannelId || !payload.user?.id) return;
            if (!state.channels[targetChannelId]) return;

            const u = payload.user;
            const role = normalizeRole(u.role || u.roleLabel);
            const idx = state.onlineUsers.findIndex((item) => item.id === u.id);
            const existingUser = idx !== -1 ? state.onlineUsers[idx] : null;
            const normalized = {
                id: u.id,
                name: u.name || "Operater",
                rank: u.rank || "",
                unit: u.unit || "TCS",
                role,
                roleLabel: u.roleLabel || ROLE_LABELS[role],
                availability: u.availability || existingUser?.availability || "active",
                initials: computeInitials(u.name || "OP"),
                email: `${(u.name || "operater").toLowerCase().replace(/\s+/g, ".")}@tcs.local`,
                online: true,
                joinedChannelId: targetChannelId
            };

            if (idx === -1) {
                state.onlineUsers.push(normalized);
            } else {
                state.onlineUsers[idx] = { ...state.onlineUsers[idx], ...normalized };
            }

            if (state.operator && u.id === state.operator.id) {
                state.operator.joinedChannelId = targetChannelId;
            }

            renderAll();
        });

        socket.on("channel-groups-update", (groupsList) => {
            state.channelGroups = Array.isArray(groupsList) ? groupsList : [];
            const validIds = new Set(state.channelGroups.map((g) => g.id));
            Object.values(state.channels).forEach((ch) => {
                if (ch && ch.groupId && !validIds.has(ch.groupId)) {
                    ch.groupId = null;
                }
            });
            renderChannelsSidebar();
        });

        socket.on("channel-created", (rawData) => {
            if (upsertServerChannel(rawData)) {
                renderChannelsSidebar();
            }
        });

        socket.on("channel-updated", (rawData) => {
            const chData = extractChannelPayload(rawData);
            if (!chData || !chData.id) return;

            if (!state.channels[chData.id]) {
                const isPriv = Boolean(chData.isPrivate);
                state.channels[chData.id] = {
                    id: chData.id,
                    name: chData.name || "Operativni kanal",
                    description: chData.description || "Operativni kanal • AES-256-GCM",
                    groupId: chData.groupId ? String(chData.groupId) : null,
                    isPrivate: isPriv,
                    pin: normalizePin(chData.pin, isPriv),
                    isDefault: false,
                    createdBy: chData.createdBy || null,
                    unread: 0,
                    messages: []
                };
            }

            const ch = state.channels[chData.id];
            const prevPin = normalizePin(ch.pin, ch.isPrivate);
            const nextPrivate = Boolean(chData.isPrivate);
            const incomingPin = chData.pin !== undefined && chData.pin !== null && String(chData.pin).trim() !== ""
                ? chData.pin
                : prevPin;
            const nextPin = normalizePin(incomingPin, nextPrivate);

            ch.name = chData.name || ch.name;
            ch.description = chData.description || ch.description;
            if (chData.groupId !== undefined) {
                ch.groupId = chData.groupId ? String(chData.groupId) : null;
            }
            ch.isPrivate = nextPrivate;
            ch.pin = nextPin;

            const pinChanged = nextPrivate && prevPin !== nextPin;
            const isCurrentlyJoinedHere = Boolean(state.operator && state.operator.joinedChannelId === ch.id);
            if (!nextPrivate || pinChanged || (state.settings.requirePinOnEveryEntry && !isCurrentlyJoinedHere)) {
                state.unlockedChannels.delete(ch.id);
            }

            if (ch.isPrivate && pinChanged) {
                if (isCurrentlyJoinedHere && ch.createdBy !== state.operator.id) {
                    state.operator.joinedChannelId = null;
                    if (state.activeChannelId === ch.id) state.activeChannelId = null;
                    if (state.targetChannelId === ch.id) state.targetChannelId = null;
                }
            }

            renderAll();
        });

        socket.on("channel-deleted", (payload) => {
            const chId = payload?.channelId || payload?.id;
            if (!chId || !state.channels[chId] || state.channels[chId].isDefault) return;
            delete state.channels[chId];
            state.unlockedChannels.delete(chId);

            if (state.activeChannelId === chId) state.activeChannelId = null;
            if (state.targetChannelId === chId) state.targetChannelId = null;
            if (state.operator && state.operator.joinedChannelId === chId) {
                state.operator.joinedChannelId = null;
            }
            renderAll();
        });

        socket.on("history-sync", (payload) => {
            if (!payload || !payload.channelId || !Array.isArray(payload.messages)) return;
            if (mergeChannelHistory(payload.channelId, payload.messages)) {
                renderActiveChannel();
            }
        });

        socket.on("chat-message", (msg) => {
            if (!msg || !state.operator) return;
            if (msg.senderId === state.operator.id) return;

            if (msg.isPrivateDm) {
                if (msg.toUserId !== state.operator.id) return;
                const peerId = msg.senderId;
                if (!peerId) return;

                if (!state.directMessages[peerId]) {
                    state.directMessages[peerId] = [];
                }

                const incomingFile = normalizeIncomingFile(msg.file);
                state.directMessages[peerId].push({
                    author: `${msg.rank || ""} ${msg.name || "Operater"}`.trim(),
                    initials: computeInitials(msg.name || "OP"),
                    time: msg.time || nowTimeShort(),
                    own: false,
                    text: msg.text || "",
                    file: incomingFile,
                    _isFresh: true
                });
                typingPeers.delete(peerId);
                renderTypingIndicator();

                if (incomingFile) {
                    registerSharedFile({
                        ...incomingFile,
                        sender: `${msg.rank || ""} ${msg.name || "Operater"}`.trim(),
                        time: msg.time || nowTimeShort(),
                        channelName: `Privatno (${msg.name || "Operater"})`
                    });
                }

                if (state.activeDmUserId !== peerId) {
                    state.unreadDms[peerId] = (state.unreadDms[peerId] || 0) + 1;
                    showTcsToast(
                        `Privatna poruka • ${msg.rank || ""} ${msg.name || "Operater"}`.trim(),
                        String(msg.text || "").slice(0, 70),
                        "info"
                    );
                }

                playBeepIfEnabled();
                renderChannelsSidebar();
                renderInspectorRoster();
                updateRailBadges();
                renderActiveChannel();
                return;
            }

            const chId = msg.channelId || MAIN_CHANNEL_ID;
            if (!state.channels[chId]) return;

            const incomingChFile = normalizeIncomingFile(msg.file);
            state.channels[chId].messages.push({
                author: `${msg.rank || ""} ${msg.name || "Operater"}`.trim(),
                initials: computeInitials(msg.name || "OP"),
                time: msg.time || nowTimeShort(),
                own: false,
                text: msg.text || "",
                file: incomingChFile,
                _isFresh: true
            });
            if (msg.senderId) {
                typingPeers.delete(msg.senderId);
                renderTypingIndicator();
            }

            if (incomingChFile) {
                registerSharedFile({
                    ...incomingChFile,
                    sender: `${msg.rank || ""} ${msg.name || "Operater"}`.trim(),
                    time: msg.time || nowTimeShort(),
                    channelName: incomingChFile.channelName || state.channels[chId].name
                });
            }

            const isCurrentlyInsideChannel =
                !state.activeDmUserId &&
                ((chId === MAIN_CHANNEL_ID && state.peekMainChannel) ||
                    (!state.peekMainChannel &&
                        state.operator.joinedChannelId === chId &&
                        state.activeChannelId === chId));

            if (!isCurrentlyInsideChannel) {
                state.channels[chId].unread += 1;
            }
            playBeepIfEnabled();
            renderChannelsSidebar();
            renderActiveChannel();
        });
    }

    function completeChannelEntry(ch, enteredPin = "") {
        if (!ch || !state.operator || !hasChannelAccessByHierarchy(ch)) return;
        if (ch.isPrivate && !state.unlockedChannels.has(ch.id)) return;

        lockAllPrivateChannelsExcept(ch.isPrivate ? ch.id : null);
        state.peekMainChannel = false;
        state.activeDmUserId = null;
        state.activeChannelId = ch.id;
        state.targetChannelId = ch.id;
        ch.unread = 0;

        moveUserExclusivelyToChannel(state.operator.id, ch.id);

        if (socket && socket.connected) {
            socket.emit("join-channel", {
                channelId: ch.id,
                pin: ch.isPrivate ? (enteredPin || normalizePin(ch.pin, true)) : "",
                user: {
                    id: state.operator.id,
                    name: state.operator.name,
                    rank: state.operator.rank,
                    unit: state.operator.unit,
                    joinedChannelId: ch.id
                }
            });
        }

        addSystemLog(`[TCS] Dvoklikom ušao u kanal "${ch.name}".`);
        switchCenterView("channels");
        applyRolePermissionsToUI();
        renderAll();
        document.getElementById("messageInput")?.focus();
    }

    function enterAndTargetChannel(chId) {
        if (chId === MAIN_CHANNEL_ID) {
            showMainChannelCenter();
            return;
        }

        const ch = state.channels[chId];
        if (!ch || !state.operator || !hasChannelAccessByHierarchy(ch)) return;

        if (state.operator.joinedChannelId === ch.id) {
            if (ch.isPrivate) state.unlockedChannels.add(ch.id);
            state.peekMainChannel = false;
            state.activeDmUserId = null;
            state.activeChannelId = ch.id;
            state.targetChannelId = ch.id;
            ch.unread = 0;
            switchCenterView("channels");
            applyRolePermissionsToUI();
            renderChannelsSidebar();
            renderActiveChannel();
            renderInspectorRoster();
            document.getElementById("messageInput")?.focus();
            return;
        }

        if (ch.isPrivate) {
            if (state.settings.requirePinOnEveryEntry) {
                state.unlockedChannels.delete(ch.id);
            }
            if (!canEnterChannel(ch)) {
                openChannelPinModal(ch, (enteredPin) => {
                    completeChannelEntry(ch, enteredPin);
                });
                return;
            }
        }

        completeChannelEntry(ch);
    }

    function saveCollapsedGroups() {
        try {
            localStorage.setItem("tcs_collapsed_groups_v1", JSON.stringify(Array.from(state.collapsedGroups)));
        } catch (_) {}
    }

    function buildChannelBlock(ch) {
        const isMainChannel = ch.id === MAIN_CHANNEL_ID;
        const isJoined = !isMainChannel && state.operator && state.operator.joinedChannelId === ch.id;
        const isActive = isMainChannel
            ? Boolean(state.peekMainChannel)
            : (!state.peekMainChannel && !state.activeDmUserId && isJoined && ch.id === state.activeChannelId);
        const isTargeted = !isMainChannel && !state.peekMainChannel && !state.activeDmUserId && isJoined && ch.id === state.targetChannelId;
        const canManage = canManageChannel(ch);

        const block = document.createElement("div");
        block.className = "tcc-channel-block";

        const row = document.createElement("div");
        row.className = `tcc-nav-row ${isMainChannel ? "main-chat-row" : ""} ${isActive ? "active" : ""} ${isTargeted ? "targeted" : ""}`;
        row.title = isMainChannel
            ? "Glavni operativni kanal — jedan klik za prikaz poruka u sredini (bez prebacivanja korisnika)"
            : (ch.isPrivate && (!canEnterChannel(ch) || state.settings.requirePinOnEveryEntry)
                ? "Zaključan kanal — potreban PIN pri svakom ulasku"
                : "Dvoklik na kanal za ulazak i pregled razgovora");

        const actionsHtml = ch.isDefault
            ? (ch.unread > 0 ? `<span class="tcc-row-pill">${ch.unread}</span>` : "")
            : (canManage
                ? `<div class="tcc-ch-actions" onclick="event.stopPropagation()">
                       <button type="button" class="tcc-ch-mini-btn edit-ch" title="Uredi kanal / dodijeli grupi">${TCS_ICONS.edit}</button>
                       <button type="button" class="tcc-ch-mini-btn del del-ch" title="Obriši kanal">${TCS_ICONS.close}</button>
                   </div>`
                : (ch.unread > 0 ? `<span class="tcc-row-pill">${ch.unread}</span>` : ""));

        const displayChName = ch.isDefault && window.TCS_I18N ? window.TCS_I18N.t("nav.mainChannel") : ch.name;
        row.innerHTML = `
            <div class="tcc-nav-row-left">
                <span class="tcc-nav-row-ico ${ch.isPrivate ? "is-private" : ""}">${ch.isPrivate ? TCS_ICONS.lock : TCS_ICONS.hash}</span>
                <span class="tcc-nav-row-name">${escapeHtml(displayChName)}</span>
                ${ch.isPrivate ? `<span class="tcc-lock-tag">PRIVATE</span>` : ""}
            </div>
            ${actionsHtml}
        `;

        if (isMainChannel) {
            row.addEventListener("click", (e) => {
                e.stopPropagation();
                showMainChannelCenter();
            });
            row.addEventListener("dblclick", (e) => {
                e.preventDefault();
                e.stopPropagation();
                showMainChannelCenter();
            });
        } else {
            row.addEventListener("click", () => {
                if (!hasChannelAccessByHierarchy(ch)) return;

                const alreadyJoinedThisChannel = Boolean(
                    state.operator && state.operator.joinedChannelId === ch.id
                );

                if (alreadyJoinedThisChannel) {
                    if (ch.isPrivate) {
                        state.unlockedChannels.add(ch.id);
                    }
                    state.peekMainChannel = false;
                    state.activeDmUserId = null;
                    state.activeChannelId = ch.id;
                    state.targetChannelId = ch.id;
                    ch.unread = 0;
                    switchCenterView("channels");
                    applyRolePermissionsToUI();
                    renderChannelsSidebar();
                    renderActiveChannel();
                    renderInspectorRoster();
                    document.getElementById("messageInput")?.focus();
                    return;
                }

                if (ch.isPrivate) {
                    if (state.settings.requirePinOnEveryEntry) {
                        state.unlockedChannels.delete(ch.id);
                    }
                    if (!canEnterChannel(ch)) {
                        openChannelPinModal(ch, (enteredPin) => {
                            completeChannelEntry(ch, enteredPin);
                        });
                        return;
                    }
                }
                if (state.peekMainChannel) {
                    state.peekMainChannel = false;
                    switchCenterView("channels");
                    applyRolePermissionsToUI();
                    renderChannelsSidebar();
                    renderActiveChannel();
                    renderInspectorRoster();
                    return;
                }
            });

            row.addEventListener("dblclick", (e) => {
                e.preventDefault();
                e.stopPropagation();
                enterAndTargetChannel(ch.id);
            });
        }

        if (canManage) {
            row.querySelector(".edit-ch")?.addEventListener("click", (e) => {
                e.stopPropagation();
                openEditChannelModal(ch);
            });
            row.querySelector(".del-ch")?.addEventListener("click", (e) => {
                e.stopPropagation();
                deleteCustomChannel(ch.id);
            });
        }

        block.appendChild(row);

        if (!isMainChannel) {
            const members = sortUsersByRankDesc(getParticipantsForChannel(ch));
            if (members.length > 0) {
                const tree = document.createElement("div");
                tree.className = "tcc-channel-members-tree";

                members.forEach((m) => {
                    const isSelf = state.operator && m.id === state.operator.id;
                    const isDmActive = !isSelf && state.activeDmUserId === m.id;
                    const unreadDm = !isSelf ? (state.unreadDms[m.id] || 0) : 0;

                    const item = document.createElement("div");
                    item.className = `tcc-channel-member-item ${isSelf ? "" : "clickable"} ${isDmActive ? "active-dm" : ""}`;
                    item.title = isSelf
                        ? "Vaš profil"
                        : `Dvoklik za privatni razgovor (${m.name})`;

                    item.innerHTML = `
                        <span class="tcc-member-dot"></span>
                        <span class="tcc-member-name">${escapeHtml(m.name)}${isSelf ? " (vi)" : ""}</span>
                        ${unreadDm > 0
                            ? `<span class="tcc-dm-unread-pill">${unreadDm}</span>`
                            : ``
                        }
                        ${isSelf ? `<button type="button" class="tcc-leave-ch-x-btn" title="Izađi iz kanala" aria-label="Izađi iz kanala">✕</button>` : ""}
                    `;

                    if (isSelf) {
                        item.querySelector(".tcc-leave-ch-x-btn")?.addEventListener("click", (e) => {
                            e.stopPropagation();
                            leaveCurrentChannel();
                        });
                    } else {
                        item.addEventListener("dblclick", (e) => {
                            e.stopPropagation();
                            openDirectMessage(m.id);
                        });
                    }

                    tree.appendChild(item);
                });

                block.appendChild(tree);
            }
        }

        return block;
    }

    function renderChannelsSidebar() {
        const query = (document.getElementById("sidebarSearchInput")?.value || "").trim().toLowerCase();
        const channelsEl = document.getElementById("channelsList");
        if (!channelsEl) return;

        channelsEl.innerHTML = "";
        let totalUnread = 0;

        const allVisibleChannels = Object.values(state.channels).filter(
            (c) => c && (c.id === MAIN_CHANNEL_ID || hasChannelAccessByHierarchy(c))
        );
        allVisibleChannels.forEach((c) => {
            totalUnread += c.unread || 0;
        });

        const matchesQuery = (c) => !query || String(c.name || "").toLowerCase().includes(query);

        // 1. Always render Glavni operativni kanal at top
        const mainCh = state.channels[MAIN_CHANNEL_ID];
        if (mainCh && matchesQuery(mainCh)) {
            channelsEl.appendChild(buildChannelBlock(mainCh));
        }

        const groups = Array.isArray(state.channelGroups) ? state.channelGroups : [];
        const validGroupIds = new Set(groups.map((g) => g.id));
        const customVisible = allVisibleChannels.filter((c) => c.id !== MAIN_CHANNEL_ID);
        const canManageGroups = isCommanderOrAdmin();

        // 2. Render each channel group with its assigned channels
        groups.forEach((grp) => {
            const grpNameMatches = query && String(grp.name || "").toLowerCase().includes(query);
            const grpAllChannels = customVisible.filter((c) => c.groupId === grp.id);
            const grpChannels = grpNameMatches ? grpAllChannels : grpAllChannels.filter(matchesQuery);

            if (query && !grpNameMatches && grpChannels.length === 0) return;

            const isCollapsed = !query && state.collapsedGroups.has(grp.id);
            const section = document.createElement("div");
            section.className = `tcc-ch-group-section ${isCollapsed ? "is-collapsed" : ""}`;

            const header = document.createElement("div");
            header.className = "tcc-ch-group-header";
            header.title = isCollapsed ? `Proširi grupu "${grp.name}"` : `Sažmi grupu "${grp.name}"`;

            const groupActionsHtml = canManageGroups
                ? `<div class="tcc-ch-group-actions" onclick="event.stopPropagation()">
                       <button type="button" class="tcc-ch-mini-btn add-ch-to-grp" title="Novi kanal u ovoj grupi">${TCS_ICONS.plus}</button>
                       <button type="button" class="tcc-ch-mini-btn edit-grp" title="Uredi grupu i dodijeli kanale">${TCS_ICONS.edit}</button>
                       <button type="button" class="tcc-ch-mini-btn del del-grp" title="Obriši grupu (kanali ostaju)">${TCS_ICONS.close}</button>
                   </div>`
                : "";

            header.innerHTML = `
                <div class="tcc-ch-group-left">
                    <span class="tcc-ch-group-chevron">${isCollapsed ? TCS_ICONS.chevRight : TCS_ICONS.chevDown}</span>
                    ${TCS_ICONS.folder}
                    <span class="tcc-ch-group-title">${escapeHtml(grp.name)}</span>
                    <span class="tcc-ch-group-count">${grpAllChannels.length}</span>
                </div>
                ${groupActionsHtml}
            `;

            header.addEventListener("click", () => {
                if (state.collapsedGroups.has(grp.id)) {
                    state.collapsedGroups.delete(grp.id);
                } else {
                    state.collapsedGroups.add(grp.id);
                }
                saveCollapsedGroups();
                renderChannelsSidebar();
            });

            if (canManageGroups) {
                header.querySelector(".add-ch-to-grp")?.addEventListener("click", (e) => {
                    e.stopPropagation();
                    openCreateChannelModal(grp.id);
                });
                header.querySelector(".edit-grp")?.addEventListener("click", (e) => {
                    e.stopPropagation();
                    openEditGroupModal(grp);
                });
                header.querySelector(".del-grp")?.addEventListener("click", (e) => {
                    e.stopPropagation();
                    deleteChannelGroup(grp);
                });
            }

            section.appendChild(header);

            if (!isCollapsed) {
                const body = document.createElement("div");
                body.className = "tcc-ch-group-body";
                if (grpChannels.length === 0) {
                    body.innerHTML = `<div class="tcc-ch-group-empty">${window.TCS_I18N?.getLang?.() === "en" ? "No assigned channels" : "Nema dodijeljenih kanala"}</div>`;
                } else {
                    grpChannels.forEach((ch) => body.appendChild(buildChannelBlock(ch)));
                }
                section.appendChild(body);
            }

            channelsEl.appendChild(section);
        });

        // 3. Render ungrouped custom channels below groups
        const ungroupedChannels = customVisible.filter(
            (c) => (!c.groupId || !validGroupIds.has(c.groupId)) && matchesQuery(c)
        );
        if (ungroupedChannels.length > 0) {
            if (groups.length > 0) {
                const lbl = document.createElement("div");
                lbl.className = "tcc-ch-ungrouped-label";
                lbl.textContent = "OSTALI KANALI";
                channelsEl.appendChild(lbl);
            }
            ungroupedChannels.forEach((ch) => channelsEl.appendChild(buildChannelBlock(ch)));
        }

        const unreadBadge = document.getElementById("unreadTotalBadge");
        if (unreadBadge) {
            unreadBadge.style.display = totalUnread > 0 ? "inline-block" : "none";
            unreadBadge.textContent = String(totalUnread);
        }
    }

    function renderActiveChannel() {
        const isDmMode = Boolean(state.activeDmUserId);
        const dmUser = isDmMode ? getDmUserById(state.activeDmUserId) : null;
        const joinedId = state.operator?.joinedChannelId || null;
        const isPeekingMain = !isDmMode && Boolean(state.peekMainChannel) && joinedId !== MAIN_CHANNEL_ID;
        const ch = isPeekingMain
            ? state.channels[MAIN_CHANNEL_ID]
            : (joinedId && state.channels[joinedId] ? state.channels[joinedId] : null);

        const targetBadge = document.getElementById("targetChannelBadge");
        const closeDmBtn = document.getElementById("closeDmBtn");
        const leaveChannelBtn = document.getElementById("leaveChannelBtn");
        const returnMainBtn = document.getElementById("returnToMainChannelBtn");
        const composerForm = document.getElementById("composerForm");
        const container = document.getElementById("messagesContainer");
        if (!container) return;

        let messagesSource = [];

        if (closeDmBtn) {
            closeDmBtn.style.display = isDmMode && dmUser ? "inline-flex" : "none";
        }

        if (leaveChannelBtn) {
            const hasJoinedChannel = Boolean(joinedId && state.channels[joinedId]);
            leaveChannelBtn.style.display = !isDmMode && hasJoinedChannel ? "inline-flex" : "none";
        }

        if (returnMainBtn) {
            if (isPeekingMain) {
                returnMainBtn.textContent = "← Natrag na kanal";
                returnMainBtn.style.display = "inline-flex";
            } else {
                returnMainBtn.textContent = "Glavni kanal";
                returnMainBtn.style.display = "inline-flex";
            }
        }

        if (composerForm) {
            composerForm.style.display = "flex";
        }

        const isEn = window.TCS_I18N?.getLang?.() === "en";
        const mainTitleDisp = isEn ? "MAIN OPERATIONAL CHANNEL" : "GLAVNI OPERATIVNI KANAL";

        if (isDmMode && dmUser) {
            const unitPart = dmUser.unit && dmUser.unit !== "TCS" ? ` • ${dmUser.unit}` : "";
            document.getElementById("channelHeading").textContent = `${isEn ? "PRIVATE" : "PRIVATNO"}: ${dmUser.name.toUpperCase()}`;
            document.getElementById("channelSubheading").textContent = isEn
                ? `TACTICAL CHAT SYSTEM • Direct message${unitPart} • AES-256-GCM`
                : `TACTICAL CHAT SYSTEM • Izravna poruka${unitPart} • AES-256-GCM`;
            if (targetBadge) {
                targetBadge.className = "tcc-target-pill dm-target";
                targetBadge.textContent = `${isEn ? "TCS • PRIVATE MESSAGE" : "TCS • PRIVATNA PORUKA"}: ${dmUser.name.toUpperCase()}`;
            }
            messagesSource = state.directMessages[dmUser.id] || [];
        } else if (isPeekingMain && ch) {
            const currentCh = joinedId && state.channels[joinedId] ? state.channels[joinedId] : null;
            document.getElementById("channelHeading").textContent = ch.id === MAIN_CHANNEL_ID ? mainTitleDisp : ch.name.toUpperCase();
            document.getElementById("channelSubheading").textContent = currentCh
                ? (isEn
                    ? `TACTICAL CHAT SYSTEM • SHARED CHANNEL (staying in "${currentCh.name}")`
                    : `TACTICAL CHAT SYSTEM • ZAJEDNIČKI KANAL (ostajete u kanalu "${currentCh.name}")`)
                : (isEn
                    ? "TACTICAL CHAT SYSTEM • SHARED CHANNEL • Open to all operators"
                    : `TACTICAL CHAT SYSTEM • ZAJEDNIČKI KANAL • ${ch.description}`);
            if (targetBadge) {
                targetBadge.className = "tcc-target-pill";
                targetBadge.textContent = isEn
                    ? "TCS • ACTIVE CHANNEL: MAIN OPERATIONAL CHANNEL"
                    : "TCS • AKTIVNI KANAL: GLAVNI OPERATIVNI KANAL";
            }
            messagesSource = ch.messages || [];
        } else if (ch) {
            const participants = getParticipantsForChannel(ch);
            const chTitle = ch.id === MAIN_CHANNEL_ID ? mainTitleDisp : ch.name.toUpperCase();
            const chDesc = (ch.id === MAIN_CHANNEL_ID && isEn) ? "Shared operational channel for all stations" : ch.description;
            document.getElementById("channelHeading").textContent = chTitle;
            document.getElementById("channelSubheading").textContent = isEn
                ? `TACTICAL CHAT SYSTEM • ${ch.isDefault ? "SHARED CHANNEL • " : ""}${ch.isPrivate ? "LOCKED (PRIVATE) • " : ""}${chDesc} • ${participants.length} in channel`
                : `TACTICAL CHAT SYSTEM • ${ch.isDefault ? "ZAJEDNIČKI KANAL • " : ""}${ch.isPrivate ? "ZAKLJUČAN (PRIVATE) • " : ""}${chDesc} • ${participants.length} u kanalu`;

            if (targetBadge) {
                const isMainTarget = ch.id === MAIN_CHANNEL_ID;
                targetBadge.className = `tcc-target-pill ${isMainTarget ? "" : "custom-target"}`;
                targetBadge.textContent = isMainTarget
                    ? (isEn ? "TCS • ACTIVE CHANNEL: MAIN OPERATIONAL CHANNEL" : "TCS • AKTIVNI KANAL: GLAVNI OPERATIVNI KANAL")
                    : `${isEn ? "TCS • ACTIVE CHANNEL" : "TCS • AKTIVNI KANAL"}: ${ch.name.toUpperCase()}`;
            }
            messagesSource = ch.messages || [];
        } else {
            document.getElementById("channelHeading").textContent = isEn
                ? "NOT IN A CHANNEL • TACTICAL CHAT SYSTEM"
                : "NISTE U KANALU • TACTICAL CHAT SYSTEM";
            document.getElementById("channelSubheading").textContent = isEn
                ? "Double-click a channel on the left to join and view messages."
                : "Dvokliknite kanal na lijevoj strani za ulazak i pregled razgovora.";
            if (targetBadge) {
                targetBadge.className = "tcc-target-pill";
                targetBadge.textContent = isEn
                    ? "TCS • NOT IN A CHANNEL — DOUBLE-CLICK A CHANNEL ON THE LEFT"
                    : "TCS • NISTE U KANALU — DVOKLIKNITE KANAL LIJEVO";
            }
            container.innerHTML = isEn
                ? `<div class="tcc-empty-state">
                    You have not joined any channel in <strong>TACTICAL CHAT SYSTEM</strong> yet.<br>
                    <strong>Double-click a channel on the left</strong> to join and view chat (or click <strong>Main Operational Channel</strong> to view the main chat).
                  </div>`
                : `<div class="tcc-empty-state">
                    Trenutno niste ušli ni u jedan kanal unutar <strong>TACTICAL CHAT SYSTEMA</strong>.<br>
                    <strong>Dvokliknite željeni kanal na lijevoj strani</strong> za ulazak i prikaz razgovora (ili kliknite <strong>Glavni operativni kanal</strong> za pregled glavnog chata).
                  </div>`;
            return;
        }

        const sidebarQ = (document.getElementById("sidebarSearchInput")?.value || "").trim().toLowerCase();
        const localQ = (document.getElementById("messageSearchInput")?.value || "").trim().toLowerCase();
        const filterQ = localQ || sidebarQ;

        container.innerHTML = "";

        const visibleMessages = messagesSource.filter(
            (m) => !filterQ || m.text.toLowerCase().includes(filterQ) || m.author.toLowerCase().includes(filterQ)
        );

        if (visibleMessages.length === 0) {
            const dispChName = ch?.id === MAIN_CHANNEL_ID && isEn ? "Main Operational Channel" : (ch?.name || "");
            const dmDispRank = dmUser ? (window.TCS_I18N ? window.TCS_I18N.translateRank(dmUser.rank) : dmUser.rank) : "";
            container.innerHTML = `
                <div class="tcc-empty-state">
                    ${filterQ
                        ? (isEn
                            ? `No search results for "<strong>${escapeHtml(filterQ)}</strong>".`
                            : `Nema rezultata pretrage za "<strong>${escapeHtml(filterQ)}</strong>".`)
                        : (isDmMode && dmUser
                            ? (isEn
                                ? `Start a private conversation with <strong>${escapeHtml(dmUser.name)}</strong>.`
                                : `Započnite privatni razgovor s korisnikom <strong>${escapeHtml(dmUser.name)}</strong>.`)
                            : (isEn
                                ? `No messages in channel <strong>${escapeHtml(dispChName)}</strong>.`
                                : `Nema poruka u kanalu <strong>${escapeHtml(dispChName)}</strong>.`))
                    }
                </div>
            `;
            return;
        }

        visibleMessages.forEach((m) => {
            const row = document.createElement("div");
            const freshCls = m._isFresh ? " tcs-msg-fresh" : "";
            if (m._isFresh) m._isFresh = false;
            row.className = `tcc-msg-row ${m.own ? "own" : ""}${freshCls}`;

            const attachmentHtml = m.file && m.file.url
                ? `<div class="tcc-attachment-card">
                       <div class="tcc-att-info">
                           <strong>${escapeHtml(m.file.name)}</strong>
                           <span>${escapeHtml(m.file.sizeLabel)}</span>
                       </div>
                       <a class="tcc-att-dl" href="${escapeHtml(m.file.url)}" download="${escapeHtml(m.file.name)}" style="display:inline-flex;align-items:center;gap:4px;">${TCS_ICONS.download} Preuzmi</a>
                   </div>`
                : "";

            const receiptText = m.own && state.settings.readReceipts ? " ✓✓" : "";
            const timeHtml = state.settings.showTimestamps
                ? `<span class="tcc-msg-time">${escapeHtml(m.time)}${receiptText}</span>`
                : "";

            row.innerHTML = `
                <div class="tcc-msg-avatar">${escapeHtml(m.initials)}</div>
                <div class="tcc-msg-body">
                    <div class="tcc-msg-meta">
                        <span class="tcc-msg-author">${escapeHtml(m.author)}</span>
                        ${timeHtml}
                    </div>
                    <div class="tcc-msg-bubble" style="${state.settings.compactMessages ? "padding:6px 10px;" : ""}">
                        ${escapeHtml(m.text)}
                        ${attachmentHtml}
                    </div>
                </div>
            `;
            container.appendChild(row);
        });

        if (state.settings.autoScroll) {
            container.scrollTop = container.scrollHeight;
        }
        renderTypingIndicator();
    }

    document.getElementById("closeDmBtn")?.addEventListener("click", () => {
        closeDirectMessage();
    });

    document.getElementById("leaveChannelBtn")?.addEventListener("click", () => {
        leaveCurrentChannel();
    });

    document.getElementById("returnToMainChannelBtn")?.addEventListener("click", () => {
        if (state.peekMainChannel && state.operator?.joinedChannelId !== MAIN_CHANNEL_ID) {
            returnToJoinedChannelCenter();
        } else {
            showMainChannelCenter();
        }
    });

    function renderInspectorRoster() {
        const networkUsers = getAllNetworkUsers();
        const sorted = sortUsersByRankDesc(networkUsers);

        const countEl = document.getElementById("inspRosterCount");
        if (countEl) countEl.textContent = String(sorted.length);

        const rosterEl = document.getElementById("inspRosterList");
        if (!rosterEl) return;
        rosterEl.innerHTML = "";

        const isEn = Boolean(window.TCS_I18N && window.TCS_I18N.getLang() === "en");
        sorted.forEach((u) => {
            const isSelf = state.operator && u.id === state.operator.id;
            const isDmActive = !isSelf && state.activeDmUserId === u.id;
            const unreadDmCount = !isSelf ? (state.unreadDms[u.id] || 0) : 0;
            const userChannel = u.joinedChannelId ? state.channels[u.joinedChannelId] : null;
            const rawChName = userChannel?.name || (u.joinedChannelId ? u.joinedChannelName : null);
            const userChannelName = (userChannel?.isDefault && isEn) ? "Main Operational Channel" : rawChName;
            const isInChannel = Boolean(u.joinedChannelId && (userChannel || userChannelName));
            const statusLabel = isInChannel
                ? (userChannelName ? `${isEn ? "In channel" : "U kanalu"} • ${userChannelName}` : (isEn ? "In channel" : "U kanalu"))
                : (isEn ? "Not in channel" : "Nije u kanalu");
            const statusClass = isInChannel ? "tcc-roster-status in-channel" : "tcc-roster-status";
            const roleShort = u.role === "admin" ? "ADM" : (u.role === "commander" ? (isEn ? "CMD" : "ZAP") : "");
            const availKey = AVAILABILITY_META[u.availability] ? u.availability : "active";
            const availInfo = AVAILABILITY_META[availKey];
            const availLabelEn = availKey === "active" ? "Active" : (availKey === "duty" ? "On duty" : (availKey === "busy" ? "Busy" : "Away"));
            const availLabelDisp = isEn ? availLabelEn : availInfo.label;
            const availSuffix = availKey !== "active" ? ` • ${availLabelDisp}` : "";
            const unitDisplay = u.unit && u.unit !== "TCS" ? `${u.unit} • ` : "";
            const youTag = isSelf ? (isEn ? " (you)" : " (vi)") : "";

            const row = document.createElement("div");
            row.className = `tcc-roster-row ${isSelf ? "is-self" : "clickable"} ${isDmActive ? "active-dm" : ""}`;
            row.title = isSelf
                ? `${isEn ? "Right-click to edit your profile" : "Desni klik za uređivanje vlastitog profila"} • ${availLabelDisp} • ${statusLabel}`
                : (isAdmin()
                    ? `${isEn ? "Double-click to message • Right-click to kick" : "Dvoklik za slanje poruke • Desni klik za izbacivanje"} (${u.name}) • ${availLabelDisp} • ${statusLabel}`
                    : `${isEn ? "Double-click to send a private message" : "Dvoklik za slanje privatne poruke"} (${u.name}) • ${availLabelDisp} • ${statusLabel}`);

            row.innerHTML = `
                <i class="tcc-online-dot status-${availInfo.dotClass}" title="${escapeHtml(availLabelDisp)}"></i>
                <div class="tcc-roster-info">
                    <span class="tcc-roster-name">${escapeHtml(u.name)}${youTag}${roleShort ? ` [${roleShort}]` : ""}</span>
                    <span class="tcc-roster-rank">${escapeHtml(unitDisplay)}${escapeHtml(availLabelDisp)}</span>
                </div>
                ${unreadDmCount > 0 ? `<span class="tcc-dm-unread-pill">${unreadDmCount}</span>` : `<span class="${statusClass}" title="${escapeHtml(statusLabel)}">${escapeHtml(statusLabel)}</span>`}
            `;

            if (isSelf) {
                row.addEventListener("contextmenu", (e) => {
                    e.preventDefault();
                    openEditProfileModal();
                });
            } else {
                let lastTapAt = 0;
                const triggerDm = () => {
                    openDirectMessage(u.id);
                    document.querySelector(".tcs-mobile-drawer-backdrop.open")?.click();
                };
                row.addEventListener("dblclick", (e) => {
                    e.preventDefault();
                    triggerDm();
                });
                row.addEventListener("touchend", () => {
                    const now = Date.now();
                    if (now - lastTapAt < 380) {
                        lastTapAt = 0;
                        triggerDm();
                    } else {
                        lastTapAt = now;
                    }
                }, { passive: true });

                if (isAdmin()) {
                    row.addEventListener("contextmenu", async (e) => {
                        e.preventDefault();
                        const ok = await showAppConfirm(`Želite li izbaciti korisnika ${u.name} iz mreže?`, "Izbacivanje korisnika");
                        if (ok) {
                            if (socket && socket.connected) {
                                socket.emit("kick-user", { targetUserId: u.id });
                            }
                        }
                    });
                }
            }

            rosterEl.appendChild(row);
        });
    }

    function renderFilesView() {
        const el = document.getElementById("filesRepositoryList");
        if (!el) return;
        const isEn = window.TCS_I18N?.getLang?.() === "en";
        if (!Array.isArray(state.files) || state.files.length === 0) {
            el.innerHTML = `<div class="tcc-empty-state">${isEn ? "No shared files in TACTICAL CHAT SYSTEM channels." : "Nema razmijenjenih datoteka u TACTICAL CHAT SYSTEM kanalima."}</div>`;
            return;
        }
        el.innerHTML = state.files
            .map(
                (f) => `
                <div class="tcc-list-card">
                    <div>
                        <strong>${escapeHtml(f.name)}</strong>
                        <div style="font-size:0.72rem;color:var(--tcc-text-muted);">${escapeHtml(f.sizeLabel)} • ${isEn ? "Channel" : "Kanal"}: ${escapeHtml(f.channelName || (isEn ? "Main Operational Channel" : "Glavni operativni kanal"))} • ${isEn ? "Sent by" : "Poslao"}: ${escapeHtml(f.sender)} (${escapeHtml(f.time)})</div>
                    </div>
                    ${f.url ? `<a class="tcc-att-dl" href="${escapeHtml(f.url)}" download="${escapeHtml(f.name)}">⬇ ${isEn ? "Download" : "Preuzmi"}</a>` : `<span style="font-size:0.7rem;color:var(--tcc-text-muted);">${isEn ? "Archived" : "Arhivirano"}</span>`}
                </div>
            `
            )
            .join("");
    }

    function renderLogView() {
        const el = document.getElementById("tacticalLogList");
        if (!el) return;
        const isEn = window.TCS_I18N?.getLang?.() === "en";
        if (state.logs.length === 0) {
            el.innerHTML = `<div class="tcc-empty-state">${isEn ? "TCS activity log is empty." : "TCS zapisnik događaja je prazan."}</div>`;
            return;
        }
        el.innerHTML = state.logs
            .map(
                (l) => `
                <div class="tcc-list-card">
                    <span>${escapeHtml(l.text)}</span>
                    <small style="font-family:Consolas,monospace;color:var(--tcc-text-muted);">${escapeHtml(l.time)}</small>
                </div>
            `
            )
            .join("");
    }

    function isOrderAddressedToMe(order, myKey) {
        if (!order || !myKey) return false;
        if (order.authorKey && order.authorKey === myKey) return false;
        const targetKey = String(order.targetUserKey || "all").toLowerCase();
        return targetKey === "all" || targetKey === myKey;
    }

    function updateRailBadges() {
        const myKey = state.operator ? getPeerKey(state.operator) : "";
        const unackedCount = (state.orders || []).filter(
            (o) => isOrderAddressedToMe(o, myKey) && !(o.acks || []).some((a) => a.userKey === myKey)
        ).length;
        const ordersBadge = document.getElementById("unreadOrdersBadge");
        if (ordersBadge) {
            ordersBadge.style.display = unackedCount > 0 ? "inline-block" : "none";
            ordersBadge.textContent = String(unackedCount);
        }

        const openTasksCount = (state.boardTasks || []).filter((t) => !t.done).length;
        const unreadSitCount = state.unreadSitreps || 0;
        const totalBoardBadge = openTasksCount + unreadSitCount;
        const tasksBadge = document.getElementById("openTasksBadge");
        if (tasksBadge) {
            tasksBadge.style.display = totalBoardBadge > 0 ? "inline-block" : "none";
            tasksBadge.textContent = String(totalBoardBadge);
        }

        const sitTabBadge = document.getElementById("sitrepTabCountBadge");
        if (sitTabBadge) {
            const showCount = unreadSitCount > 0 ? unreadSitCount : (state.sitreps || []).length;
            sitTabBadge.style.display = showCount > 0 ? "inline-flex" : "none";
            sitTabBadge.textContent = unreadSitCount > 0 ? `+${unreadSitCount}` : String(showCount);
        }

        const unreadMapCount = isAdmin() ? (state.unreadMapChanges || 0) : 0;
        const mapBadge = document.getElementById("mapItemsRailBadge");
        if (mapBadge) {
            mapBadge.style.display = unreadMapCount > 0 ? "inline-block" : "none";
            mapBadge.textContent = String(unreadMapCount);
        }

        syncQuickRailControls();
    }

    function syncQuickRailControls() {
        const dot = document.getElementById("quickStatusDot");
        const statusBtn = document.getElementById("quickStatusBtn");
        const availInfo = AVAILABILITY_META[state.availability] || AVAILABILITY_META.active;
        if (dot) {
            dot.className = `tcc-status-indicator ${availInfo.dotClass}`;
        }
        if (statusBtn) {
            statusBtn.title = `Status dostupnosti: ${availInfo.label} (klik za promjenu)`;
        }

        const muteBtn = document.getElementById("quickMuteBtn");
        const iconOn = document.getElementById("muteIconOn");
        const iconOff = document.getElementById("muteIconOff");
        const isMuted = !state.settings.soundNotif;
        if (muteBtn) {
            muteBtn.classList.toggle("is-muted", isMuted);
            muteBtn.title = isMuted
                ? "Zvučne obavijesti: Utišane (klik za uključivanje)"
                : "Zvučne obavijesti: Uključene (klik za utišavanje)";
        }
        if (iconOn) iconOn.style.display = isMuted ? "none" : "block";
        if (iconOff) iconOff.style.display = isMuted ? "block" : "none";
    }

    function syncOrderTargetSelect() {
        const selectEl = document.getElementById("orderTargetSelect");
        if (!selectEl) return;
        const prevVal = selectEl.value || "all";
        const myKey = state.operator ? getPeerKey(state.operator) : "";
        const peers = sortUsersByRankDesc(
            getAllNetworkUsers().filter((u) => getPeerKey(u) && getPeerKey(u) !== myKey)
        );

        selectEl.innerHTML = `<option value="all">Upućeno: Svi operateri</option>`;
        peers.forEach((u) => {
            const key = getPeerKey(u);
            const label = `${u.rank} ${u.name}${u.unit ? ` (${u.unit})` : ""}`.trim();
            const opt = document.createElement("option");
            opt.value = key;
            opt.dataset.label = `${u.rank} ${u.name}`.trim();
            opt.textContent = `Upućeno: ${label}`;
            selectEl.appendChild(opt);
        });

        if (Array.from(selectEl.options).some((o) => o.value === prevVal)) {
            selectEl.value = prevVal;
        } else {
            selectEl.value = "all";
        }
    }

    function renderOrdersView() {
        const formEl = document.getElementById("createOrderForm");
        if (formEl) {
            formEl.style.display = isCommanderOrAdmin() ? "flex" : "none";
        }
        syncOrderTargetSelect();

        const el = document.getElementById("ordersList");
        if (!el) return;

        if (!Array.isArray(state.orders) || state.orders.length === 0) {
            el.innerHTML = `<div class="tcc-empty-state">Nema aktivnih zapovijedi ni hitnih obavijesti.${isCommanderOrAdmin() ? " Koristite gornji obrazac za objavu nove zapovijedi." : ""}</div>`;
            return;
        }

        const myKey = state.operator ? getPeerKey(state.operator) : "";

        el.innerHTML = "";
        state.orders.forEach((order) => {
            const acks = Array.isArray(order.acks) ? order.acks : [];
            const ackedKeys = new Set(acks.map((a) => String(a.userKey || "").toLowerCase()));
            const targetKey = String(order.targetUserKey || "all").toLowerCase();
            const isTargeted = targetKey !== "all";
            const targetLabel = order.targetLabel || (isTargeted ? targetKey : "Svi operateri");
            const iAcked = Boolean(myKey && ackedKeys.has(myKey));

            const prio = order.priority || "operativno";
            const prioLabel = prio === "hitno"
                ? `${TCS_ICONS.zap} <span>HITNO</span>`
                : (prio === "info" ? `${TCS_ICONS.info} <span>INFO</span>` : `<span>● OPERATIVNO</span>`);

            const statusSummary = acks.length > 0
                ? `Upoznati sa zapovijedi (<strong>${acks.length}</strong>):`
                : `Nitko još nije označio da je upoznat sa zapovijedi.`;

            const chipsHtml = acks
                .map((a) => `<span class="tcc-ack-chip done">✓ ${escapeHtml(a.rank || "")} ${escapeHtml(a.name || "")} (${escapeHtml(a.time || "")})</span>`)
                .join("");

            const card = document.createElement("div");
            card.className = `tcc-order-card priority-${prio}${prio === "hitno" && !iAcked ? " is-unacked" : ""}`;
            card.innerHTML = `
                <div class="tcc-order-head">
                    <div class="tcc-order-title-wrap">
                        <span class="tcc-order-pill ${prio}">${prioLabel}</span>
                        <strong>${escapeHtml(order.title)}</strong>
                        <span class="tcc-order-target-tag">Upućeno: ${escapeHtml(targetLabel)}</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:8px;">
                        <span class="tcc-order-meta">${escapeHtml(order.author)} • ${escapeHtml(order.time || "")}</span>
                        ${isCommanderOrAdmin() ? `<button type="button" class="tcc-leave-ch-x-btn del-order-btn" title="Ukloni zapovijed">✕</button>` : ""}
                    </div>
                </div>
                <div class="tcc-order-body">${escapeHtml(order.text)}</div>
                <div class="tcc-order-footer">
                    <div style="font-size:0.74rem;color:var(--tcc-text-muted);">${statusSummary}</div>
                    <label class="tcc-ack-checkbox-label ${iAcked ? "checked" : ""}">
                        <input type="checkbox" class="tcc-ack-checkbox" ${iAcked ? "checked" : ""}>
                        <span>${iAcked ? "Upoznat/a sam" : "Označi da si upoznat/a"}</span>
                    </label>
                </div>
                ${chipsHtml ? `<div class="tcc-ack-chips">${chipsHtml}</div>` : ""}
            `;

            card.querySelector(".tcc-ack-checkbox")?.addEventListener("change", (e) => {
                if (socket && socket.connected) {
                    socket.emit("ack-order", { orderId: order.id, checked: Boolean(e.target.checked) });
                }
            });
            if (isCommanderOrAdmin()) {
                card.querySelector(".del-order-btn")?.addEventListener("click", async () => {
                    const ok = await showAppConfirm(`Ukloniti zapovijed "${order.title}"?`, "Uklanjanje zapovijedi");
                    if (ok && socket && socket.connected) {
                        socket.emit("delete-order", { orderId: order.id });
                    }
                });
            }
            el.appendChild(card);
        });
    }

    function renderBoardView() {
        const el = document.getElementById("boardTasksList");
        if (!el) return;

        if (!Array.isArray(state.boardTasks) || state.boardTasks.length === 0) {
            el.innerHTML = `<div class="tcc-empty-state">Operativna ploča je prazna. Dodajte prvu zadaću, smjenu ili bilješku iznad.</div>`;
            return;
        }

        const myKey = state.operator ? getPeerKey(state.operator) : "";
        el.innerHTML = "";

        state.boardTasks.forEach((task) => {
            const canDel = isCommanderOrAdmin() || (myKey && task.authorKey === myKey);
            const prioTag = task.priority === "high"
                ? `<span class="tcc-order-pill hitno">VISOK</span>`
                : (task.priority === "low" ? `<span class="tcc-order-pill info">INFO</span>` : `<span class="tcc-order-pill">REDOVNO</span>`);

            const card = document.createElement("div");
            card.className = `tcc-task-card ${task.done ? "is-done" : ""}`;
            card.innerHTML = `
                <div class="tcc-task-left">
                    <input type="checkbox" class="tcc-task-check" ${task.done ? "checked" : ""}>
                    <div style="min-width:0;flex:1;">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                            ${prioTag}
                            <span class="tcc-task-title">${escapeHtml(task.title)}</span>
                        </div>
                        <div class="tcc-task-meta">
                            Dodao: ${escapeHtml(task.author || "")} (${escapeHtml(task.createdAt || "")})${task.assignee ? ` • Nositelj: <strong>${escapeHtml(task.assignee)}</strong>` : ""}${task.done && task.doneBy ? ` • ✓ Dovršio: ${escapeHtml(task.doneBy)} (${escapeHtml(task.doneAt || "")})` : ""}
                        </div>
                    </div>
                </div>
                ${canDel ? `<button type="button" class="tcc-leave-ch-x-btn del-task-btn" title="Obriši zadaću">✕</button>` : ""}
            `;

            card.querySelector(".tcc-task-check")?.addEventListener("change", () => {
                if (socket && socket.connected) {
                    socket.emit("toggle-task", { taskId: task.id });
                }
            });
            if (canDel) {
                card.querySelector(".del-task-btn")?.addEventListener("click", () => {
                    if (socket && socket.connected) {
                        socket.emit("delete-task", { taskId: task.id });
                    }
                });
            }
            el.appendChild(card);
        });
    }

    const TACTICAL_REPORT_SCHEMAS = {
        sitrep: {
            code: "SITREP",
            icon: "📋",
            defaultPriority: "normal",
            badge: { hr: "SITREP", en: "SITREP" },
            title: { hr: "Strukturirano SITREP izvješće", en: "Structured SITREP Report" },
            submitLabel: { hr: "Pošalji SITREP →", en: "Send SITREP →" },
            fields: [
                {
                    key: "comms",
                    id: "sitrepComms",
                    required: true,
                    maxLength: 200,
                    label: { hr: "Stanje veze", en: "Comms Status" },
                    placeholder: { hr: "Npr. Veza stabilna (LAN / AES-256)", en: "e.g. Comms stable (LAN / AES-256)" }
                },
                {
                    key: "personnel",
                    id: "sitrepPersonnel",
                    required: true,
                    maxLength: 250,
                    label: { hr: "Ljudstvo i pozicija", en: "Personnel & Position" },
                    placeholder: { hr: "Npr. Ljudstvo na poziciji, u punom sastavu", en: "e.g. Personnel on position, full strength" }
                },
                {
                    key: "gear",
                    id: "sitrepGear",
                    required: false,
                    maxLength: 250,
                    label: { hr: "Tehnika i oprema", en: "Equipment & Gear" },
                    placeholder: { hr: "Npr. Ispravno, spremno za uporabu", en: "e.g. Operational, ready for deployment" }
                },
                {
                    key: "notes",
                    id: "sitrepNotes",
                    required: false,
                    maxLength: 400,
                    fullWidth: true,
                    label: { hr: "Izvanredni događaji / Napomena", en: "Incidents / Notes" },
                    placeholder: { hr: "Npr. Bez izvanrednih događaja", en: "e.g. No incidents to report" }
                }
            ]
        },
        medevac: {
            code: "MEDEVAC",
            icon: "✚",
            defaultPriority: "urgent",
            badge: { hr: "MEDEVAC (9-LINE)", en: "MEDEVAC (9-LINE)" },
            title: { hr: "MEDEVAC — NATO 9-Line zahtjev (STANAG 2087)", en: "MEDEVAC — NATO 9-Line Request (STANAG 2087)" },
            submitLabel: { hr: "Pošalji MEDEVAC (9-Line) →", en: "Send MEDEVAC (9-Line) →" },
            fields: [
                {
                    key: "line1",
                    required: true,
                    maxLength: 160,
                    label: { hr: "L1: Lokacija preuzimanja / PZ (MGRS)", en: "L1: Pickup Site Location (MGRS)" },
                    placeholder: { hr: "Npr. 33T WL 7245 6812 (opis terena)", en: "e.g. 33T WL 7245 6812 (site description)" }
                },
                {
                    key: "line2",
                    required: true,
                    maxLength: 160,
                    label: { hr: "L2: Frekvencija / Pozivni znak i kanal", en: "L2: Radio Frequency / Callsign & Suffix" },
                    placeholder: { hr: "Npr. 45.250 MHz / SOKOL-2 / Glavni kanal", en: "e.g. 45.250 MHz / FALCON-2 / Main channel" }
                },
                {
                    key: "line3",
                    required: true,
                    maxLength: 200,
                    label: { hr: "L3: Broj ozlijeđenih po hitnosti", en: "L3: Patients by Precedence" },
                    placeholder: { hr: "A-Hitno (1), B-Hitno kirurški, C-Prioritetno, D-Rutinsko", en: "A-Urgent (1), B-Urgent Surg, C-Priority, D-Routine" }
                },
                {
                    key: "line4",
                    required: false,
                    maxLength: 200,
                    label: { hr: "L4: Potrebna posebna oprema", en: "L4: Special Equipment Required" },
                    placeholder: { hr: "A-Nema, B-Vitlo, C-Oprema za izvlačenje, D-Ventilator", en: "A-None, B-Hoist, C-Extraction, D-Ventilator" }
                },
                {
                    key: "line5",
                    required: false,
                    maxLength: 160,
                    label: { hr: "L5: Broj pacijenata po tipu (L / A)", en: "L5: Patients by Type (Litter / Ambulatory)" },
                    placeholder: { hr: "Npr. 1 Ležeći (L), 1 Pokretni (A)", en: "e.g. 1 Litter (L), 1 Ambulatory (A)" }
                },
                {
                    key: "line6",
                    required: false,
                    maxLength: 200,
                    label: { hr: "L6: Sigurnost zone preuzimanja (PZ)", en: "L6: Security at Pickup Site" },
                    placeholder: { hr: "N-Nema protivnika, P-Moguće, E-Protivnik, X-Potrebna pratnja", en: "N-No enemy, P-Possible, E-Enemy, X-Armed escort req." }
                },
                {
                    key: "line7",
                    required: false,
                    maxLength: 180,
                    label: { hr: "L7: Metoda označavanja PZ-a", en: "L7: Method of Marking Pickup Site" },
                    placeholder: { hr: "A-Paneli, B-Pirotehnika, C-Dim (boja), D-Nema", en: "A-Panels, B-Pyro, C-Smoke (color), D-None" }
                },
                {
                    key: "line8",
                    required: false,
                    maxLength: 180,
                    label: { hr: "L8: Državljanstvo i status pacijenata", en: "L8: Patient Nationality & Status" },
                    placeholder: { hr: "A-Prijateljske snage (HV/NATO), B-Civil, C-Protivnik", en: "A-Friendly Mil (NATO), B-Civilian, C-EPW" }
                },
                {
                    key: "line9",
                    required: false,
                    maxLength: 300,
                    fullWidth: true,
                    label: { hr: "L9: NBK kontaminacija / Teren za slijetanje (HLZ)", en: "L9: NBC Contamination / Terrain Description (HLZ)" },
                    placeholder: { hr: "Nema NBK / Ravan teren, prepreke (dalekovod sjeverno 200 m)...", en: "No NBC / Flat open ground, obstacles (powerlines N 200m)..." }
                }
            ]
        },
        uxo: {
            code: "UXO ID",
            icon: "⚠",
            defaultPriority: "urgent",
            badge: { hr: "UXO / EOD ID (9-LINE)", en: "UXO / EOD ID (9-LINE)" },
            title: { hr: "UXO / EOD ID REPORT — NATO 9-Line izvješće", en: "UXO / EOD ID REPORT — NATO 9-Line Report" },
            submitLabel: { hr: "Pošalji UXO ID REPORT →", en: "Send UXO ID REPORT →" },
            fields: [
                {
                    key: "line1",
                    required: true,
                    maxLength: 120,
                    autoDtg: true,
                    label: { hr: "L1: Datum i vrijeme uočavanja (DTG)", en: "L1: Date-Time Group Discovered (DTG)" },
                    placeholder: { hr: "DDHHMMZ MMM YY", en: "DDHHMMZ MMM YY" }
                },
                {
                    key: "line2",
                    required: true,
                    maxLength: 180,
                    label: { hr: "L2: Lokacija / MGRS koordinate", en: "L2: Reporting Activity & Location (MGRS)" },
                    placeholder: { hr: "Npr. 33T WL 7105 6490 (uz cestu / poligon)", en: "e.g. 33T WL 7105 6490 (roadside / range)" }
                },
                {
                    key: "line3",
                    required: false,
                    maxLength: 160,
                    label: { hr: "L3: Način kontakta / Pozivni znak", en: "L3: Contact Method / Callsign & Freq" },
                    placeholder: { hr: "Pozivni znak, kanal ili TCS kontakt...", en: "Callsign, channel or TCS contact..." }
                },
                {
                    key: "line4",
                    required: true,
                    maxLength: 240,
                    label: { hr: "L4: Vrsta ubojnog sredstva (UXO / IED)", en: "L4: Type of Ordnance (UXO / IED)" },
                    placeholder: { hr: "Bačeno, Ispaljeno, Postavljeno, Granata 122mm, Mina, IED...", en: "Dropped, Projected, Placed, 122mm shell, Mine, IED..." }
                },
                {
                    key: "line5",
                    required: false,
                    maxLength: 180,
                    label: { hr: "L5: NBK / Kemijska kontaminacija", en: "L5: NBC Contamination" },
                    placeholder: { hr: "Nema / Sumnja na kemijsko / Curenje...", en: "None / Suspected chemical / Leaking..." }
                },
                {
                    key: "line6",
                    required: false,
                    maxLength: 200,
                    label: { hr: "L6: Ugroženi resursi", en: "L6: Resources Threatened" },
                    placeholder: { hr: "Ljudstvo, glavna prometnica, skladište, vozila...", en: "Personnel, MSR road, depot, vehicles..." }
                },
                {
                    key: "line7",
                    required: false,
                    maxLength: 200,
                    label: { hr: "L7: Utjecaj na provedbu zadaće", en: "L7: Impact on Mission" },
                    placeholder: { hr: "Nema / Otežan prolaz / Potpuna blokada pravca", en: "None / Delayed movement / Route blocked" }
                },
                {
                    key: "line8",
                    required: false,
                    maxLength: 220,
                    label: { hr: "L8: Poduzete zaštitne mjere", en: "L8: Protective Measures Taken" },
                    placeholder: { hr: "Označeno, ograđeno 300 m, osigurana straža, evakuirano", en: "Marked, 300m cordon, sentry posted, evacuated" }
                },
                {
                    key: "line9",
                    required: false,
                    maxLength: 200,
                    fullWidth: true,
                    label: { hr: "L9: Preporučeni prioritet uklanjanja (EOD)", en: "L9: Recommended Priority (EOD)" },
                    placeholder: { hr: "Neposredan (Immediate) / Neizravan (Indirect) / Sporedan / Bez prijetnje", en: "Immediate / Indirect / Minor / No Threat" }
                }
            ]
        },
        salute: {
            code: "SALUTE",
            icon: "◎",
            defaultPriority: "priority",
            badge: { hr: "SALUTE / KONTAKT", en: "SALUTE / CONTACT" },
            title: { hr: "SALUTE / CONTACT — Izvidničko izvješće", en: "SALUTE / CONTACT — Intelligence Report" },
            submitLabel: { hr: "Pošalji SALUTE izvješće →", en: "Send SALUTE Report →" },
            fields: [
                {
                    key: "size",
                    required: true,
                    maxLength: 200,
                    label: { hr: "S – Veličina (Size)", en: "S – Size" },
                    placeholder: { hr: "Npr. 1 vod (~25 vojnika), 2 oklopna vozila...", en: "e.g. 1 platoon (~25 pers), 2 APCs..." }
                },
                {
                    key: "activity",
                    required: true,
                    maxLength: 240,
                    label: { hr: "A – Aktivnost (Activity)", en: "A – Activity" },
                    placeholder: { hr: "Kretanje prema sjeveru, ukopavanje, osmatranje...", en: "Moving north, digging in, conducting recon..." }
                },
                {
                    key: "location",
                    required: true,
                    maxLength: 180,
                    label: { hr: "L – Lokacija (Location / MGRS)", en: "L – Location (MGRS)" },
                    placeholder: { hr: "Npr. 33T WL 7520 6940 (kota 245)", en: "e.g. 33T WL 7520 6940 (Hill 245)" }
                },
                {
                    key: "unit",
                    required: false,
                    maxLength: 200,
                    label: { hr: "U – Postrojba / Oznake (Unit / ID)", en: "U – Unit / Uniform / Markings" },
                    placeholder: { hr: "Odore, taktičke oznake na vozilima, identifikacija...", en: "Uniforms, vehicle tactical markings, ID..." }
                },
                {
                    key: "time",
                    required: false,
                    maxLength: 120,
                    autoDtg: true,
                    label: { hr: "T – Vrijeme uočavanja (DTG)", en: "T – Time Observed (DTG)" },
                    placeholder: { hr: "DDHHMMZ MMM YY", en: "DDHHMMZ MMM YY" }
                },
                {
                    key: "equipment",
                    required: false,
                    maxLength: 260,
                    label: { hr: "E – Oprema i naoružanje (Equipment)", en: "E – Equipment & Weapons" },
                    placeholder: { hr: "Pješačko naoružanje, PO sustavi, dronovi, radio...", en: "Small arms, ATGM, UAVs, comms gear..." }
                }
            ]
        },
        logreq: {
            code: "LOGREQ",
            icon: "▣",
            defaultPriority: "normal",
            badge: { hr: "LOGREQ", en: "LOGREQ" },
            title: { hr: "LOGREQ — Logistički zahtjev / Opskrba", en: "LOGREQ — Logistics & Resupply Request" },
            submitLabel: { hr: "Pošalji LOGREQ zahtjev →", en: "Send LOGREQ Request →" },
            fields: [
                {
                    key: "category",
                    required: true,
                    maxLength: 200,
                    label: { hr: "Klasa / Vrsta opskrbe", en: "Supply Class / Category" },
                    placeholder: { hr: "Kl. I (Hrana/Voda), Kl. III (Gorivo), Kl. V (Streljivo), Kl. VIII (Sanitet)...", en: "Class I (Rations/Water), Class III (Fuel), Class V (Ammo), Class VIII (Medical)..." }
                },
                {
                    key: "items",
                    required: true,
                    maxLength: 300,
                    label: { hr: "Tražena količina i specifikacija", en: "Quantity & Specification" },
                    placeholder: { hr: "Npr. 200 L dizela, 50 SDO paketa, 2 sanduka 5.56mm...", en: "e.g. 200L diesel, 50 MREs, 2 crates 5.56mm..." }
                },
                {
                    key: "location",
                    required: true,
                    maxLength: 180,
                    label: { hr: "Lokacija isporuke / LRP (MGRS)", en: "Delivery Location / LRP (MGRS)" },
                    placeholder: { hr: "Npr. 33T WL 7012 6315 (Logistička točka ALPHA)", en: "e.g. 33T WL 7012 6315 (LRP ALPHA)" }
                },
                {
                    key: "deadline",
                    required: false,
                    maxLength: 140,
                    label: { hr: "Željeni rok isporuke (DTG)", en: "Required Delivery Time (DTG)" },
                    placeholder: { hr: "Npr. Najkasnije do 22:00 / Hitno", en: "e.g. NLT 22:00 / ASAP" }
                },
                {
                    key: "notes",
                    required: false,
                    maxLength: 350,
                    fullWidth: true,
                    label: { hr: "Način dostave / Kontakt i napomena", en: "Delivery Method / POC & Notes" },
                    placeholder: { hr: "Pristupna cesta, kontakt osoba na točki preuzimanja...", en: "Access route, point of contact at LRP..." }
                }
            ]
        }
    };

    function getReportLang() {
        return window.TCS_I18N?.getLang?.() === "en" ? "en" : "hr";
    }

    function formatNatoDtg() {
        const now = new Date();
        const dd = String(now.getUTCDate()).padStart(2, "0");
        const hh = String(now.getUTCHours()).padStart(2, "0");
        const mm = String(now.getUTCMinutes()).padStart(2, "0");
        const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
        const mon = months[now.getUTCMonth()];
        const yy = String(now.getUTCFullYear()).slice(-2);
        return `${dd}${hh}${mm}Z ${mon} ${yy}`;
    }

    function getReportSchema(type) {
        const key = String(type || "sitrep").toLowerCase();
        return TACTICAL_REPORT_SCHEMAS[key] || TACTICAL_REPORT_SCHEMAS.sitrep;
    }

    function getReportDisplayFields(report) {
        if (Array.isArray(report?.fields) && report.fields.length > 0) {
            return report.fields;
        }
        // Legacy SITREP compatibility
        const lang = getReportLang();
        const sitSchema = TACTICAL_REPORT_SCHEMAS.sitrep;
        const rows = [];
        const legacyMap = [
            ["comms", report?.comms],
            ["personnel", report?.personnel],
            ["gear", report?.gear],
            ["notes", report?.notes]
        ];
        legacyMap.forEach(([k, val]) => {
            const def = sitSchema.fields.find((f) => f.key === k);
            rows.push({
                key: k,
                label: def ? def.label[lang] : k,
                value: val || "—"
            });
        });
        return rows;
    }

    function formatReportAsPlainText(report) {
        const lang = getReportLang();
        const rType = String(report?.reportType || "sitrep").toLowerCase();
        const schema = getReportSchema(rType);
        const prio = String(report?.priority || schema.defaultPriority || "normal").toUpperCase();
        const lines = [
            `=== ${schema.badge[lang]} [${prio}] ===`,
            `${lang === "en" ? "From" : "Pošiljatelj"}: ${report.author || ""}${report.authorUnit ? ` (${report.authorUnit})` : ""}`,
            `${lang === "en" ? "To" : "Primatelj"}: ${report.targetLabel || ""}`,
            `${lang === "en" ? "Time" : "Vrijeme"}: ${report.date || ""} ${report.time || ""}`,
            "----------------------------------------"
        ];
        getReportDisplayFields(report).forEach((f) => {
            lines.push(`${f.label}: ${f.value}`);
        });
        return lines.join("\n");
    }

    function switchBoardTab(tabKey) {
        state.activeBoardTab = tabKey === "sitreps" ? "sitreps" : "tasks";
        document.querySelectorAll("[data-board-tab]").forEach((btn) => {
            btn.classList.toggle("active", btn.dataset.boardTab === state.activeBoardTab);
        });
        document.getElementById("boardTasksPane")?.classList.toggle("active", state.activeBoardTab === "tasks");
        document.getElementById("boardSitrepsPane")?.classList.toggle("active", state.activeBoardTab === "sitreps");
        if (state.activeBoardTab === "sitreps") {
            state.unreadSitreps = 0;
            updateRailBadges();
            renderSitrepsView();
        }
    }

    document.querySelectorAll("[data-board-tab]").forEach((btn) => {
        btn.addEventListener("click", () => switchBoardTab(btn.dataset.boardTab));
    });

    function renderReportFilterBar() {
        const bar = document.getElementById("reportTypeFilterBar");
        if (!bar) return;
        const lang = getReportLang();
        const allItems = Array.isArray(state.sitreps) ? state.sitreps : [];
        const counts = { all: allItems.length, sitrep: 0, medevac: 0, uxo: 0, salute: 0, logreq: 0 };
        allItems.forEach((s) => {
            const t = String(s?.reportType || "sitrep").toLowerCase();
            if (counts[t] !== undefined) counts[t] += 1;
            else counts.sitrep += 1;
        });

        const filters = [
            { key: "all", label: lang === "en" ? "All" : "Sva" },
            { key: "sitrep", label: "SITREP" },
            { key: "medevac", label: "MEDEVAC" },
            { key: "uxo", label: "UXO ID" },
            { key: "salute", label: "SALUTE" },
            { key: "logreq", label: "LOGREQ" }
        ];

        bar.innerHTML = "";
        filters.forEach((f) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `tcc-report-filter-pill is-type-${f.key} ${state.activeReportFilter === f.key ? "active" : ""}`;
            btn.dataset.reportFilter = f.key;
            btn.innerHTML = `<span>${escapeHtml(f.label)}</span><span class="tcc-report-filter-count">${counts[f.key] || 0}</span>`;
            btn.addEventListener("click", () => {
                state.activeReportFilter = f.key;
                renderSitrepsView();
            });
            bar.appendChild(btn);
        });
    }

    function renderSitrepsView() {
        renderReportFilterBar();
        const el = document.getElementById("boardSitrepsList");
        if (!el) return;

        const lang = getReportLang();
        const allItems = Array.isArray(state.sitreps) ? state.sitreps : [];
        const activeFilter = state.activeReportFilter || "all";
        const filtered = activeFilter === "all"
            ? allItems
            : allItems.filter((s) => String(s?.reportType || "sitrep").toLowerCase() === activeFilter);

        if (allItems.length === 0) {
            el.innerHTML = lang === "en"
                ? `<div class="tcc-empty-state">No private or addressed tactical reports for you.<br>Select <strong>SITREP</strong>, <strong>MEDEVAC</strong>, <strong>UXO ID</strong>, <strong>SALUTE</strong> or <strong>LOGREQ</strong> above to send a structured NATO report.</div>`
                : `<div class="tcc-empty-state">Nema privatnih ni upućenih taktičkih izvješća za vas.<br>Odaberite <strong>SITREP</strong>, <strong>MEDEVAC</strong>, <strong>UXO ID</strong>, <strong>SALUTE</strong> ili <strong>LOGREQ</strong> iznad za slanje strukturiranog izvješća.</div>`;
            return;
        }

        if (filtered.length === 0) {
            el.innerHTML = lang === "en"
                ? `<div class="tcc-empty-state">No reports matching the selected filter (<strong>${escapeHtml(activeFilter.toUpperCase())}</strong>).</div>`
                : `<div class="tcc-empty-state">Nema izvješća za odabrani filtar (<strong>${escapeHtml(activeFilter.toUpperCase())}</strong>).</div>`;
            return;
        }

        const myKey = state.operator ? getPeerKey(state.operator) : "";
        el.innerHTML = "";

        filtered.forEach((s) => {
            const isOwn = Boolean(myKey && s.authorKey === myKey);
            const canDel = isOwn;
            const rType = String(s.reportType || "sitrep").toLowerCase();
            const schema = getReportSchema(rType);
            const prio = String(s.priority || schema.defaultPriority || "normal").toLowerCase();
            const prioLabel = prio === "urgent"
                ? (lang === "en" ? "⚡ URGENT" : "⚡ HITNO")
                : (prio === "priority"
                    ? (lang === "en" ? "▲ PRIORITY" : "▲ PRIORITETNO")
                    : (lang === "en" ? "● ROUTINE" : "● REDOVNO"));

            const fields = getReportDisplayFields(s);
            const fieldsHtml = fields.map((f) => `
                <div class="tcc-sitrep-field ${fields.length % 2 === 1 && f === fields[fields.length - 1] ? "is-full" : ""}">
                    <span>${escapeHtml(f.label || f.key || "")}</span>
                    <strong>${escapeHtml(f.value || "—")}</strong>
                </div>
            `).join("");

            const card = document.createElement("div");
            card.className = `tcc-sitrep-card is-type-${rType} ${isOwn ? "is-own" : ""} ${prio === "urgent" ? "is-urgent" : ""}`;
            card.innerHTML = `
                <div class="tcc-sitrep-head">
                    <div class="tcc-sitrep-badges">
                        <span class="tcc-report-type-badge is-type-${rType}">${escapeHtml(schema.icon)} ${escapeHtml(schema.badge[lang])}</span>
                        <span class="tcc-report-prio-pill is-prio-${prio}">${escapeHtml(prioLabel)}</span>
                        <span class="tcc-sitrep-dir-pill ${isOwn ? "sent" : ""}">${isOwn ? (lang === "en" ? "SENT" : "POSLANO") : (lang === "en" ? "RECEIVED" : "PRIMLJENO")}</span>
                        <span class="tcc-sitrep-target-pill">${TCS_ICONS.lock} <span>${escapeHtml(s.targetLabel || (lang === "en" ? "Private" : "Privatno"))}</span></span>
                        <strong style="font-size:0.8rem;">${escapeHtml(s.author || "")}${s.authorUnit ? ` (${escapeHtml(s.authorUnit)})` : ""}</strong>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;">
                        <span class="tcc-order-meta">${escapeHtml(s.date || "")} ${escapeHtml(s.time || "")}</span>
                        <button type="button" class="tcc-report-copy-btn" title="${lang === "en" ? "Copy formatted report" : "Kopiraj formatirano izvješće"}">📋</button>
                        ${canDel ? `<button type="button" class="tcc-leave-ch-x-btn del-sitrep-btn" title="${lang === "en" ? "Delete report" : "Obriši izvješće"}">✕</button>` : ""}
                    </div>
                </div>
                <div class="tcc-sitrep-grid ${fields.length > 6 ? "is-dense" : ""}">
                    ${fieldsHtml}
                </div>
            `;

            card.querySelector(".tcc-report-copy-btn")?.addEventListener("click", async () => {
                const txt = formatReportAsPlainText(s);
                try {
                    await navigator.clipboard.writeText(txt);
                    showTcsToast(
                        lang === "en" ? "Report copied" : "Izvješće kopirano",
                        `${schema.badge[lang]} ${lang === "en" ? "copied to clipboard." : "kopirano u međuspremnik."}`,
                        "success"
                    );
                } catch (_) {
                    showTcsToast(
                        lang === "en" ? "Copy failed" : "Kopiranje nije uspjelo",
                        "",
                        "warn"
                    );
                }
            });

            if (canDel) {
                card.querySelector(".del-sitrep-btn")?.addEventListener("click", async () => {
                    const ok = await showAppConfirm(
                        lang === "en" ? `Delete this ${schema.code} report?` : `Ukloniti ovo ${schema.code} izvješće?`,
                        lang === "en" ? "Delete Tactical Report" : "Brisanje taktičkog izvješća"
                    );
                    if (ok && socket && socket.connected) {
                        socket.emit("delete-sitrep", { sitrepId: s.id });
                    }
                });
            }
            el.appendChild(card);
        });
    }

    async function refreshNetworkStatus() {
        const started = performance.now();
        try {
            const resp = await fetch(`${SOCKET_URL}/api/health`, { cache: "no-store" });
            const rtt = Math.max(1, Math.round(performance.now() - started));
            if (resp.ok) {
                state.serverHealth = await resp.json();
                state.lastPingMs = rtt;
            }
        } catch (_) {
            state.lastPingMs = null;
        }
        renderNetworkView();
    }

    function renderNetworkView() {
        const el = document.getElementById("networkStatusContainer");
        if (!el) return;
        const isEn = window.TCS_I18N?.getLang?.() === "en";
        const h = state.serverHealth;
        const isConn = Boolean(socket && socket.connected);
        const uptimeMin = h && typeof h.uptimeSec === "number" ? `${Math.floor(h.uptimeSec / 60)} min ${h.uptimeSec % 60} s` : "—";

        el.innerHTML = `
            <div class="tcc-net-grid">
                <div class="tcc-net-card">
                    <span>${isEn ? "Server connection" : "Veza prema serveru"}</span>
                    <strong style="color:${isConn ? "var(--tcc-accent)" : "#dc2626"};">${isConn ? (isEn ? "CONNECTED (WebSocket)" : "SPOJENO (WebSocket)") : (isEn ? "DISCONNECTED" : "ODSPOJENO")}</strong>
                    <small>${escapeHtml(SOCKET_URL)}</small>
                </div>
                <div class="tcc-net-card">
                    <span>${isEn ? "Latency (Ping)" : "Odziv (Ping)"}</span>
                    <strong>${state.lastPingMs !== null ? `${state.lastPingMs} ms` : "—"}</strong>
                    <small>${isEn ? "Measured via /api/health" : "Mjerenje preko /api/health"}</small>
                </div>
                <div class="tcc-net-card">
                    <span>${isEn ? "Online stations" : "Online stanice"}</span>
                    <strong>${h ? h.onlineCount : getAllNetworkUsers().length}</strong>
                    <small>${isEn ? "Active users on LAN" : "Aktivnih korisnika u LAN mreži"}</small>
                </div>
                <div class="tcc-net-card">
                    <span>${isEn ? "Channels & messages" : "Kanali i poruke"}</span>
                    <strong>${h ? `${h.channelsCount} / ${h.messagesCount}` : `${Object.keys(state.channels).length}`}</strong>
                    <small>${isEn ? "Total channels / exchanged messages" : "Ukupno kanala / razmijenjenih poruka"}</small>
                </div>
                <div class="tcc-net-card">
                    <span>${isEn ? "Backup snapshots" : "Backup snapshotovi"}</span>
                    <strong>${h && h.snapshotsCount !== undefined ? h.snapshotsCount : "—"}</strong>
                    <small>${isEn ? "Automatic every 5 min + WAL recovery" : "Automatski svakih 5 min + WAL oporavak"}</small>
                </div>
                <div class="tcc-net-card">
                    <span>${isEn ? "Stored files" : "Pohranjene datoteke"}</span>
                    <strong>${h && h.uploadsCount !== undefined ? h.uploadsCount : state.files.length}</strong>
                    <small>${isEn ? "Persistent storage in data/uploads (up to 50 MB)" : "Trajna pohrana u data/uploads (do 50 MB)"}</small>
                </div>
                <div class="tcc-net-card">
                    <span>${isEn ? "Orders / Tasks" : "Zapovijedi / Zadaće"}</span>
                    <strong>${state.orders.length} / ${state.boardTasks.length}</strong>
                    <small>${isEn ? "Active ACK notices and tasks" : "Aktivnih ACK obavijesti i zadaća"}</small>
                </div>
                <div class="tcc-net-card">
                    <span>${isEn ? "Server & Uptime" : "Poslužitelj & Uptime"}</span>
                    <strong>${h ? escapeHtml(`${h.lanIp || "LAN"}:${h.port || 3000}`) : "—"}</strong>
                    <small>Uptime: ${escapeHtml(uptimeMin)} • Auth: ${h ? escapeHtml(String(h.authMode || "local").toUpperCase()) : "—"}</small>
                </div>
            </div>
        `;
    }

    function downloadTextFile(filename, content, mime = "text/plain;charset=utf-8") {
        const blob = new Blob([content], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function renderAll() {
        applyRolePermissionsToUI();
        renderChannelsSidebar();
        renderActiveChannel();
        renderInspectorRoster();
        renderOrdersView();
        renderBoardView();
        renderSitrepsView();
        renderFilesView();
        renderLogView();
        renderNetworkView();
        updateRailBadges();
    }

    function switchCenterView(viewKey) {
        if (viewKey === "map" && !isAdmin()) {
            viewKey = "channels";
        }
        document.querySelectorAll(".tcc-rail-item[data-rail-view]").forEach((btn) => {
            btn.classList.toggle("active", btn.dataset.railView === viewKey);
        });

        if (viewKey === "channels") {
            const joinedId = state.operator?.joinedChannelId;
            if (!state.activeDmUserId && joinedId && state.channels[joinedId]) {
                state.channels[joinedId].unread = 0;
            }
            renderChannelsSidebar();
            renderActiveChannel();
            renderInspectorRoster();
        } else if (viewKey === "orders") {
            renderOrdersView();
        } else if (viewKey === "board") {
            renderBoardView();
            renderSitrepsView();
            if (state.activeBoardTab === "sitreps") {
                state.unreadSitreps = 0;
                updateRailBadges();
            }
        } else if (viewKey === "files") {
            renderFilesView();
        } else if (viewKey === "log") {
            renderLogView();
        } else if (viewKey === "network") {
            renderNetworkView();
            refreshNetworkStatus();
        }

        const map = {
            channels: "viewChannels",
            orders: "viewOrders",
            board: "viewBoard",
            map: "viewMap",
            files: "viewFiles",
            log: "viewLog",
            network: "viewNetwork"
        };

        document.getElementById("tccShell")?.classList.toggle("map-view-active", viewKey === "map");

        document.querySelectorAll(".tcc-view").forEach((v) => v.classList.remove("active"));
        const target = document.getElementById(map[viewKey] || "viewChannels");
        if (target) target.classList.add("active");

        if (viewKey === "map") {
            state.unreadMapChanges = 0;
            updateRailBadges();
            if (tacticalMapCtrl) {
                setTimeout(() => tacticalMapCtrl.resize(), 30);
            }
        }
    }

    document.querySelectorAll(".tcc-rail-item[data-rail-view]").forEach((btn) => {
        btn.addEventListener("click", () => {
            switchCenterView(btn.dataset.railView);
        });
    });

    document.getElementById("toggleCompactSidebarBtn")?.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleLeftSidebar();
    });

    document.getElementById("headerSidebarToggleBtn")?.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleLeftSidebar();
    });

    const searchBtn = document.getElementById("toggleSidebarSearchBtn");
    const searchBox = document.getElementById("sidebarSearchBox");
    const searchInput = document.getElementById("sidebarSearchInput");

    searchBtn?.addEventListener("click", () => {
        if (!searchBox) return;
        const isHidden = searchBox.style.display === "none";
        searchBox.style.display = isHidden ? "flex" : "none";
        searchBtn.classList.toggle("active", isHidden);
        if (isHidden) {
            searchInput?.focus();
        } else if (searchInput) {
            searchInput.value = "";
            renderChannelsSidebar();
            renderActiveChannel();
        }
    });

    searchInput?.addEventListener("input", () => {
        renderChannelsSidebar();
        renderActiveChannel();
    });

    document.getElementById("clearSidebarSearchBtn")?.addEventListener("click", () => {
        if (searchInput) {
            searchInput.value = "";
            searchInput.focus();
        }
        renderChannelsSidebar();
        renderActiveChannel();
    });

    const createChannelModal = document.getElementById("createChannelModal");
    const createChannelForm = document.getElementById("createChannelForm");
    ensurePinInputField(createChannelForm);

    function populateChannelGroupSelect(selectedGroupId = "") {
        const sel = document.getElementById("newChannelGroup");
        if (!sel) return;
        sel.innerHTML = `<option value="">— Bez grupe (samostalni kanal) —</option>`;
        (state.channelGroups || []).forEach((g) => {
            const opt = document.createElement("option");
            opt.value = g.id;
            opt.textContent = `📁 ${g.name}`;
            sel.appendChild(opt);
        });
        sel.value = selectedGroupId && Array.from(sel.options).some((o) => o.value === selectedGroupId)
            ? selectedGroupId
            : "";
    }

    function openCreateChannelModal(presetGroupId = "") {
        if (!isCommanderOrAdmin()) {
            showAppAlert("Nemate ovlasti za kreiranje novih kanala.", "Ovlasti");
            return;
        }
        document.getElementById("editingChannelId").value = "";
        document.getElementById("channelModalTitle").textContent = "Novi operativni kanal";
        document.getElementById("channelModalSubmitBtn").textContent = "Otvori kanal";
        createChannelForm?.reset();
        populateChannelGroupSelect(presetGroupId);
        const pinInput = ensurePinInputField(createChannelForm);
        if (pinInput) pinInput.value = DEFAULT_LOCKED_CHANNEL_PIN;
        syncChannelPinFieldVisibility();
        createChannelModal?.classList.add("active");
        document.getElementById("newChannelName")?.focus();
    }

    document.getElementById("openCreateChannelBtn")?.addEventListener("click", () => {
        openCreateChannelModal("");
    });

    function openEditChannelModal(ch) {
        if (!canManageChannel(ch)) {
            showAppAlert("Nemate ovlasti za uređivanje ovog kanala.", "Ovlasti");
            return;
        }
        document.getElementById("editingChannelId").value = ch.id;
        document.getElementById("channelModalTitle").textContent = "Uredi kanal";
        document.getElementById("channelModalSubmitBtn").textContent = "Spremi promjene";
        document.getElementById("newChannelName").value = ch.name;
        document.getElementById("newChannelDesc").value = ch.description;
        populateChannelGroupSelect(ch.groupId || "");
        document.getElementById("newChannelPrivate").checked = Boolean(ch.isPrivate);

        const pinInput = ensurePinInputField(createChannelForm);
        if (pinInput) {
            pinInput.value = ch.isPrivate ? normalizePin(ch.pin, true) : DEFAULT_LOCKED_CHANNEL_PIN;
        }
        syncChannelPinFieldVisibility();
        createChannelModal?.classList.add("active");
    }

    // ==================== MODAL: GRUPE KANALA I DODJELA ====================
    const channelGroupModal = document.getElementById("channelGroupModal");
    const channelGroupForm = document.getElementById("channelGroupForm");

    function renderGroupMembersChecklist(editingGroupId = "") {
        const listEl = document.getElementById("channelGroupMembersList");
        if (!listEl) return;
        listEl.innerHTML = "";

        const customChs = Object.values(state.channels || {}).filter((c) => c && !c.isDefault);
        if (customChs.length === 0) {
            listEl.innerHTML = `<div class="tcc-group-assign-empty">Još nema kreiranih kanala. Možete ih dodijeliti naknadno pri kreiranju ili uređivanju kanala.</div>`;
            return;
        }

        const groupNameById = new Map((state.channelGroups || []).map((g) => [g.id, g.name]));
        customChs.forEach((ch) => {
            const isInThisGroup = Boolean(editingGroupId && ch.groupId === editingGroupId);
            const otherGroupName = ch.groupId && ch.groupId !== editingGroupId ? groupNameById.get(ch.groupId) : "";

            const row = document.createElement("label");
            row.className = `tcc-group-assign-row ${isInThisGroup ? "is-checked" : ""}`;

            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.value = ch.id;
            cb.checked = isInThisGroup;
            cb.addEventListener("change", () => {
                row.classList.toggle("is-checked", cb.checked);
            });

            const nameSpan = document.createElement("span");
            nameSpan.textContent = `${ch.isPrivate ? "🔒" : "#"} ${ch.name}`;

            const tagSpan = document.createElement("span");
            tagSpan.className = "tcc-group-assign-tag";
            tagSpan.textContent = otherGroupName ? `trenutno u: ${otherGroupName}` : (isInThisGroup ? "u ovoj grupi" : "bez grupe");

            row.appendChild(cb);
            row.appendChild(nameSpan);
            row.appendChild(tagSpan);
            listEl.appendChild(row);
        });
    }

    function openCreateGroupModal() {
        if (!isCommanderOrAdmin()) {
            showAppAlert("Nemate ovlasti za kreiranje grupa kanala.", "Ovlasti");
            return;
        }
        document.getElementById("editingGroupId").value = "";
        document.getElementById("channelGroupModalTitle").textContent = "Nova grupa kanala";
        document.getElementById("channelGroupSubmitBtn").textContent = "Kreiraj grupu";
        const nameEl = document.getElementById("channelGroupNameInput");
        if (nameEl) nameEl.value = "";
        renderGroupMembersChecklist("");
        channelGroupModal?.classList.add("active");
        nameEl?.focus();
    }

    function openEditGroupModal(grp) {
        if (!isCommanderOrAdmin() || !grp) {
            showAppAlert("Nemate ovlasti za uređivanje grupa kanala.", "Ovlasti");
            return;
        }
        document.getElementById("editingGroupId").value = grp.id;
        document.getElementById("channelGroupModalTitle").textContent = "Uredi grupu i dodijeli kanale";
        document.getElementById("channelGroupSubmitBtn").textContent = "Spremi promjene";
        const nameEl = document.getElementById("channelGroupNameInput");
        if (nameEl) nameEl.value = grp.name || "";
        renderGroupMembersChecklist(grp.id);
        channelGroupModal?.classList.add("active");
        nameEl?.focus();
    }

    async function deleteChannelGroup(grp) {
        if (!isCommanderOrAdmin() || !grp) return;
        const ok = await showAppConfirm(
            `Obrisati grupu "${grp.name}"? Svi kanali unutar nje ostaju sačuvani kao samostalni kanali.`,
            "Brisanje grupe kanala"
        );
        if (!ok) return;

        state.channelGroups = state.channelGroups.filter((g) => g.id !== grp.id);
        Object.values(state.channels).forEach((ch) => {
            if (ch && ch.groupId === grp.id) ch.groupId = null;
        });
        state.collapsedGroups.delete(grp.id);
        saveCollapsedGroups();

        if (socket && socket.connected) {
            socket.emit("delete-channel-group", { groupId: grp.id });
        }
        addSystemLog(`[TCS] Obrisana grupa kanala "${grp.name}".`);
        renderChannelsSidebar();
    }

    document.getElementById("openCreateGroupBtn")?.addEventListener("click", openCreateGroupModal);
    document.getElementById("closeChannelGroupModal")?.addEventListener("click", () => channelGroupModal?.classList.remove("active"));
    document.getElementById("cancelChannelGroupBtn")?.addEventListener("click", () => channelGroupModal?.classList.remove("active"));

    channelGroupForm?.addEventListener("submit", (e) => {
        e.preventDefault();
        if (!isCommanderOrAdmin()) return;

        const name = (document.getElementById("channelGroupNameInput")?.value || "").trim();
        if (!name) return;

        const editId = (document.getElementById("editingGroupId")?.value || "").trim();
        const checkedChannelIds = new Set(
            Array.from(document.querySelectorAll('#channelGroupMembersList input[type="checkbox"]:checked')).map((cb) => cb.value)
        );

        let targetGroupId = editId;
        if (editId) {
            const existing = state.channelGroups.find((g) => g.id === editId);
            if (existing) existing.name = name;
            if (socket && socket.connected) {
                socket.emit("update-channel-group", { groupId: editId, name });
            }
            addSystemLog(`[TCS] Ažurirana grupa kanala "${name}".`);
        } else {
            targetGroupId = "grp-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
            state.channelGroups.push({
                id: targetGroupId,
                name,
                order: state.channelGroups.length,
                createdBy: state.operator?.id || null
            });
            if (socket && socket.connected) {
                socket.emit("create-channel-group", { id: targetGroupId, name });
            }
            addSystemLog(`[TCS] Kreirana nova grupa kanala "${name}".`);
        }

        // Apply channel-to-group assignments for checked / unchecked channels
        Object.values(state.channels).forEach((ch) => {
            if (!ch || ch.isDefault) return;
            const shouldBeInGroup = checkedChannelIds.has(ch.id);
            const wasInGroup = ch.groupId === targetGroupId;
            if (shouldBeInGroup && !wasInGroup) {
                ch.groupId = targetGroupId;
                if (socket && socket.connected) {
                    socket.emit("assign-channel-group", { channelId: ch.id, groupId: targetGroupId });
                }
            } else if (!shouldBeInGroup && wasInGroup) {
                ch.groupId = null;
                if (socket && socket.connected) {
                    socket.emit("assign-channel-group", { channelId: ch.id, groupId: null });
                }
            }
        });

        state.collapsedGroups.delete(targetGroupId);
        saveCollapsedGroups();
        channelGroupModal?.classList.remove("active");
        renderChannelsSidebar();
    });

    function deleteCustomChannel(chId) {
        const ch = state.channels[chId];
        if (!ch || ch.isDefault || !canManageChannel(ch)) {
            showAppAlert("Nemate ovlasti za brisanje ovog kanala.", "Ovlasti");
            return;
        }
        delete state.channels[chId];
        state.unlockedChannels.delete(chId);

        if (socket && socket.connected) {
            socket.emit("delete-channel", { channelId: chId });
        }

        if (state.activeChannelId === chId) {
            state.activeChannelId = null;
        }
        if (state.targetChannelId === chId) {
            state.targetChannelId = null;
        }
        if (state.operator && state.operator.joinedChannelId === chId) {
            state.operator.joinedChannelId = null;
            state.onlineUsers = state.onlineUsers.map((u) =>
                u.id === state.operator.id ? { ...u, joinedChannelId: null } : u
            );
        }

        addSystemLog(`[TCS] Obrisan kanal "${ch.name}".`);
        renderAll();
    }

    document.getElementById("closeCreateChannelModal")?.addEventListener("click", () => {
        createChannelModal?.classList.remove("active");
    });

    document.getElementById("cancelChannelModalBtn")?.addEventListener("click", () => {
        createChannelModal?.classList.remove("active");
    });

    createChannelForm?.addEventListener("submit", (e) => {
        e.preventDefault();
        if (!isCommanderOrAdmin()) return;

        const rawName = document.getElementById("newChannelName").value.trim();
        if (!rawName) return;

        const editId = document.getElementById("editingChannelId").value;
        const desc = document.getElementById("newChannelDesc").value.trim() || "Operativni kanal • AES-256-GCM";
        const selectedGroupId = (document.getElementById("newChannelGroup")?.value || "").trim() || null;
        const isPrivate = Boolean(document.getElementById("newChannelPrivate").checked);
        const pinInput = ensurePinInputField(createChannelForm);
        const requestedPin = isPrivate ? normalizePin(pinInput?.value, true) : "";

        if (editId && state.channels[editId]) {
            const existingCh = state.channels[editId];
            if (!canManageChannel(existingCh)) {
                showAppAlert("Nemate ovlasti za uređivanje ovog kanala.", "Ovlasti");
                return;
            }

            const prevPin = normalizePin(existingCh.pin, existingCh.isPrivate);
            const nextPin = isPrivate
                ? (canEditChannelPin(existingCh) ? requestedPin : prevPin)
                : "";

            existingCh.name = rawName;
            existingCh.description = desc;
            existingCh.groupId = selectedGroupId;
            existingCh.isPrivate = isPrivate;
            existingCh.pin = nextPin;

            if (!isPrivate || (canEditChannelPin(existingCh) && prevPin !== nextPin) || state.settings.requirePinOnEveryEntry) {
                state.unlockedChannels.delete(editId);
                if (isPrivate && !state.settings.requirePinOnEveryEntry && canEditChannelPin(existingCh)) {
                    state.unlockedChannels.add(editId);
                }
            }

            if (socket && socket.connected) {
                socket.emit("update-channel", {
                    id: editId,
                    channelId: editId,
                    name: rawName,
                    description: desc,
                    groupId: selectedGroupId,
                    isPrivate,
                    pin: nextPin
                });
            }

            addSystemLog(
                `[TCS] Ažuriran kanal "${rawName}" (${isPrivate ? `PRIVATE, PIN ažuriran` : "JAVNI"}).`
            );
        } else {
            const id = "ch-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
            state.channels[id] = {
                id,
                name: rawName,
                description: desc,
                groupId: selectedGroupId,
                isPrivate,
                pin: requestedPin,
                isDefault: false,
                createdBy: state.operator?.id || null,
                unread: 0,
                messages: []
            };
            if (isPrivate && !state.settings.requirePinOnEveryEntry) {
                state.unlockedChannels.add(id);
            }
            if (socket && socket.connected) {
                socket.emit("create-channel", {
                    id,
                    name: rawName,
                    description: desc,
                    groupId: selectedGroupId,
                    isPrivate,
                    pin: requestedPin
                });
            }
            addSystemLog(`[TCS] Kreiran kanal "${rawName}"${isPrivate ? ` (zaključan kao PRIVATE, PIN ${requestedPin})` : ""}.`);
        }

        createChannelModal?.classList.remove("active");
        renderAll();
    });

    const editProfileModal = document.getElementById("editProfileModal");

    function openEditProfileModal() {
        if (!state.operator) return;
        const nameEl = document.getElementById("editProfileName");
        if (nameEl) nameEl.value = state.operator.name;
        editProfileModal?.classList.add("active");
    }

    document.getElementById("closeEditProfileModal")?.addEventListener("click", () => {
        editProfileModal?.classList.remove("active");
    });

    document.getElementById("cancelEditProfileBtn")?.addEventListener("click", () => {
        editProfileModal?.classList.remove("active");
    });

    document.getElementById("editProfileForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        if (!state.operator) return;

        const name = (document.getElementById("editProfileName")?.value || "").trim();
        if (!name) return;

        state.operator.name = name;
        state.operator.rank = "";
        state.operator.initials = computeInitials(name);
        state.operator.email = `${name.toLowerCase().replace(/\s+/g, ".")}@tcs.local`;

        state.onlineUsers = state.onlineUsers.map((u) =>
            u.id === state.operator.id ? { ...state.operator } : u
        );

        if (socket && socket.connected) {
            socket.emit("update-profile", { name, rank: "", unit: state.operator.unit || "" });
        }

        syncHeaderUserBadge();
        editProfileModal?.classList.remove("active");
        addSystemLog(`[TCS] Ažuriran profil korisnika: ${name}.`);
        renderAll();
    });

    const messageInput = document.getElementById("messageInput");
    const charCountLabel = document.getElementById("charCountLabel");

    messageInput?.addEventListener("input", () => {
        if (charCountLabel) charCountLabel.textContent = `${messageInput.value.length}/1000`;
        const hasText = messageInput.value.trim().length > 0;
        if (!hasText) {
            emitTypingState(false);
            return;
        }
        const now = Date.now();
        if (now - lastTypingEmitAt > 1700) {
            lastTypingEmitAt = now;
            emitTypingState(true);
        }
        clearTimeout(localTypingStopTimer);
        localTypingStopTimer = setTimeout(() => {
            emitTypingState(false);
        }, 2400);
    });

    document.getElementById("composerForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const text = messageInput?.value.trim();
        if (!text || !state.operator) return;
        emitTypingState(false);

        const msgObj = {
            author: `${state.operator.rank} ${state.operator.name}`.trim(),
            initials: state.operator.initials,
            time: nowTimeShort(),
            own: true,
            text,
            _isFresh: true
        };

        if (state.activeDmUserId) {
            const peerId = state.activeDmUserId;
            const dmUser = getDmUserById(peerId);
            if (!state.directMessages[peerId]) state.directMessages[peerId] = [];
            state.directMessages[peerId].push(msgObj);

            if (socket && socket.connected) {
                socket.emit("chat-message", {
                    isPrivateDm: true,
                    toUserId: peerId,
                    toUserName: dmUser ? getPeerKey(dmUser) : "",
                    senderId: state.operator.id,
                    name: state.operator.name,
                    rank: state.operator.rank,
                    text,
                    time: msgObj.time
                });
            }
        } else if (state.peekMainChannel) {
            const mainCh = state.channels[MAIN_CHANNEL_ID];
            if (!mainCh) return;
            mainCh.messages.push(msgObj);

            if (socket && socket.connected) {
                socket.emit("chat-message", {
                    channelId: MAIN_CHANNEL_ID,
                    senderId: state.operator.id,
                    name: state.operator.name,
                    rank: state.operator.rank,
                    text,
                    time: msgObj.time
                });
            }
        } else {
            const joinedId = state.operator.joinedChannelId;
            const ch = joinedId ? state.channels[joinedId] : null;
            if (!ch) {
                showAppAlert("Prvo dvoklikom uđite u kanal da biste poslali poruku.", "Kanal");
                return;
            }
            state.activeChannelId = ch.id;
            state.targetChannelId = ch.id;
            ch.messages.push(msgObj);

            if (socket && socket.connected) {
                socket.emit("chat-message", {
                    channelId: ch.id,
                    senderId: state.operator.id,
                    name: state.operator.name,
                    rank: state.operator.rank,
                    text,
                    time: msgObj.time
                });
            }
        }

        if (messageInput) messageInput.value = "";
        if (charCountLabel) charCountLabel.textContent = "0/1000";

        renderChannelsSidebar();
        renderActiveChannel();
    });

    const hiddenFileInput = document.getElementById("hiddenFileInput");
    document.getElementById("attachFileBtn")?.addEventListener("click", () => {
        if (!state.activeDmUserId && !state.peekMainChannel && !state.operator?.joinedChannelId) {
            showAppAlert("Prvo kliknite Glavni operativni kanal ili dvoklikom uđite u kanal da biste priložili datoteku.", "Datoteka");
            return;
        }
        hiddenFileInput?.click();
    });

    function readFileAsDataUrl(file) {
        return new Promise((resolve) => {
            if (!file || file.size > 5 * 1024 * 1024) {
                resolve("");
                return;
            }
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
            reader.onerror = () => resolve("");
            reader.readAsDataURL(file);
        });
    }

    async function uploadFileToServer(file) {
        const MAX_SIZE = 50 * 1024 * 1024;
        if (!file) return "";
        if (file.size > MAX_SIZE) {
            showAppAlert("Datoteka je prevelika (maksimalno 50 MB).", "Datoteka");
            return "";
        }
        try {
            const resp = await fetch(`${SOCKET_URL}/api/upload`, {
                method: "POST",
                headers: {
                    "Content-Type": file.type || "application/octet-stream",
                    "x-file-name": encodeURIComponent(file.name)
                },
                body: file
            });
            if (resp.ok) {
                const data = await resp.json();
                if (data && data.ok && data.url) {
                    return resolveFileUrl(data.url);
                }
            }
        } catch (err) {
            console.warn("[TCS] Server /api/upload nije dostupan, fallback na base64:", err);
        }

        if (file.size <= 5 * 1024 * 1024) {
            return await readFileAsDataUrl(file);
        }
        showAppAlert("Slanje datoteke veće od 5 MB nije uspjelo. Provjerite je li poslužitelj ažuriran i aktivan.", "Datoteka");
        return "";
    }

    hiddenFileInput?.addEventListener("change", async () => {
        const file = hiddenFileInput.files?.[0];
        if (!file || !state.operator) return;

        const url = await uploadFileToServer(file);
        if (!url) {
            hiddenFileInput.value = "";
            return;
        }
        const sizeKb = Math.max(1, Math.round(file.size / 1024));
        const sizeLabel = sizeKb > 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`;
        const sender = `${state.operator.rank} ${state.operator.name}`.trim();
        const time = nowTimeShort();

        if (state.activeDmUserId) {
            const peerId = state.activeDmUserId;
            const dmUser = getDmUserById(peerId);
            const fileMeta = {
                name: file.name,
                sizeLabel: `${sizeLabel} • Pohranjeno na serveru`,
                url,
                sender,
                time,
                channelName: `Privatno (${dmUser ? dmUser.name : "Operater"})`
            };

            registerSharedFile(fileMeta);

            if (!state.directMessages[peerId]) state.directMessages[peerId] = [];
            state.directMessages[peerId].push({
                author: sender,
                initials: state.operator.initials,
                time,
                own: true,
                text: `Priložen dokument: ${file.name}`,
                file: fileMeta
            });

            if (socket && socket.connected) {
                socket.emit("chat-message", {
                    isPrivateDm: true,
                    toUserId: peerId,
                    toUserName: dmUser ? getPeerKey(dmUser) : "",
                    senderId: state.operator.id,
                    name: state.operator.name,
                    rank: state.operator.rank,
                    text: `Priložen dokument: ${file.name}`,
                    file: fileMeta,
                    time
                });
            }

            addSystemLog(`[TCS] Priložena datoteka "${file.name}" (${sizeLabel}) u privatni razgovor.`);
        } else {
            const targetId = state.peekMainChannel ? MAIN_CHANNEL_ID : state.operator.joinedChannelId;
            const ch = targetId ? state.channels[targetId] : null;
            if (!ch) return;

            if (!state.peekMainChannel) {
                state.activeChannelId = ch.id;
                state.targetChannelId = ch.id;
            }

            const fileMeta = {
                name: file.name,
                sizeLabel: `${sizeLabel} • Pohranjeno na serveru`,
                url,
                sender,
                time,
                channelName: ch.name
            };

            registerSharedFile(fileMeta);

            ch.messages.push({
                author: sender,
                initials: state.operator.initials,
                time,
                own: true,
                text: `Priložen dokument: ${file.name}`,
                file: fileMeta
            });

            if (socket && socket.connected) {
                socket.emit("chat-message", {
                    channelId: ch.id,
                    senderId: state.operator.id,
                    name: state.operator.name,
                    rank: state.operator.rank,
                    text: `Priložen dokument: ${file.name}`,
                    file: fileMeta,
                    time
                });
            }

            addSystemLog(`[TCS] Priložena datoteka "${file.name}" (${sizeLabel}) u kanal "${ch.name}".`);
        }

        hiddenFileInput.value = "";
        renderActiveChannel();
    });

    document.getElementById("insertFlashTagBtn")?.addEventListener("click", () => {
        if (!messageInput) return;
        const tag = window.TCS_I18N?.getLang?.() === "en" ? "[URGENT]" : "[HITNO]";
        messageInput.value = `${tag} ${messageInput.value}`.trim();
        if (charCountLabel) charCountLabel.textContent = `${messageInput.value.length}/1000`;
        messageInput.focus();
    });

    // ==================== EMOJI & TACTICAL ICON PICKER ====================
    (function initChatEmojiPicker() {
        const btn = document.getElementById("emojiPickerBtn");
        const pop = document.getElementById("emojiPickerPopover");
        const tabsEl = document.getElementById("emojiCategoryTabs");
        const gridEl = document.getElementById("emojiPickerGrid");
        if (!btn || !pop || !tabsEl || !gridEl) return;

        const RECENT_KEY = "tcs_recent_emojis_v1";
        const CATEGORIES = [
            {
                id: "recent",
                icon: "⏱️",
                hr: "Nedavno",
                en: "Recent",
                items: []
            },
            {
                id: "tactical",
                icon: "🎯",
                hr: "Taktički",
                en: "Tactical",
                items: ["✅", "❌", "⚠️", "🚨", "🛑", "🟢", "🟡", "🔴", "🔵", "📍", "🗺️", "🧭", "📡", "📻", "🚁", "🚑", "💣", "🛡️", "🎖️", "⭐", "🔒", "🔓", "📋", "📦", "⏱️", "⚡", "🔥", "🚩", "🔦", "🎯"]
            },
            {
                id: "smileys",
                icon: "😀",
                hr: "Smajlići",
                en: "Smileys",
                items: ["😀", "😃", "😄", "😁", "😆", "😅", "😂", "🤣", "😊", "😇", "🙂", "😉", "😌", "😍", "😎", "🤓", "🧐", "🤨", "😐", "😑", "😶", "😏", "😒", "🙄", "😬", "😮", "😲", "😴", "😷", "😤", "😠", "😡", "🤯", "😱", "😥", "😢", "🤔", "🫡"]
            },
            {
                id: "gestures",
                icon: "👍",
                hr: "Geste",
                en: "Gestures",
                items: ["👍", "👎", "👌", "✌️", "🤞", "🤙", "👈", "👉", "👆", "👇", "☝️", "✋", "🤚", "🖐️", "👋", "👏", "🙌", "🤝", "🙏", "💪", "✍️", "👀", "👂", "🧠"]
            },
            {
                id: "ops",
                icon: "⛅",
                hr: "Teren",
                en: "Field",
                items: ["☀️", "🌤️", "⛅", "🌧️", "⛈️", "🌩️", "🌨️", "🌫️", "🌬️", "🌙", "🌡️", "⛰️", "🌲", "🌊", "🚗", "🚙", "🚐", "🚚", "🚛", "🚤", "✈️", "⛽", "🔋", "🔧", "🧰"]
            }
        ];

        function loadRecent() {
            try {
                const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
                return Array.isArray(arr) ? arr.slice(0, 24) : [];
            } catch (_) {
                return [];
            }
        }

        function saveRecent(emoji) {
            const list = [emoji, ...loadRecent().filter((e) => e !== emoji)].slice(0, 24);
            try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch (_) {}
        }

        let activeCat = loadRecent().length > 0 ? "recent" : "tactical";

        function insertAtCursor(emoji) {
            if (!messageInput) return;
            const start = typeof messageInput.selectionStart === "number" ? messageInput.selectionStart : messageInput.value.length;
            const end = typeof messageInput.selectionEnd === "number" ? messageInput.selectionEnd : messageInput.value.length;
            const nextVal = messageInput.value.slice(0, start) + emoji + messageInput.value.slice(end);
            if (nextVal.length <= 1000) {
                messageInput.value = nextVal;
                const pos = start + emoji.length;
                try { messageInput.setSelectionRange(pos, pos); } catch (_) {}
                if (charCountLabel) charCountLabel.textContent = `${messageInput.value.length}/1000`;
            }
            saveRecent(emoji);
            messageInput.focus();
        }

        function renderEmojiPicker() {
            const en = window.TCS_I18N?.getLang?.() === "en";
            const recent = loadRecent();
            tabsEl.innerHTML = "";
            CATEGORIES.forEach((cat) => {
                if (cat.id === "recent" && recent.length === 0) return;
                const tBtn = document.createElement("button");
                tBtn.type = "button";
                tBtn.className = `tcc-emoji-tab ${activeCat === cat.id ? "active" : ""}`;
                tBtn.title = en ? cat.en : cat.hr;
                tBtn.innerHTML = `<span>${cat.icon}</span><small>${escapeHtml(en ? cat.en : cat.hr)}</small>`;
                tBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    activeCat = cat.id;
                    renderEmojiPicker();
                });
                tabsEl.appendChild(tBtn);
            });

            const list = activeCat === "recent"
                ? recent
                : (CATEGORIES.find((c) => c.id === activeCat)?.items || CATEGORIES[1].items);

            gridEl.innerHTML = "";
            list.forEach((em) => {
                const eBtn = document.createElement("button");
                eBtn.type = "button";
                eBtn.className = "tcc-emoji-item";
                eBtn.textContent = em;
                eBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    insertAtCursor(em);
                });
                gridEl.appendChild(eBtn);
            });
        }

        function closeEmojiPop() {
            pop.classList.remove("open");
            btn.setAttribute("aria-expanded", "false");
        }

        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const willOpen = !pop.classList.contains("open");
            if (willOpen) {
                if (activeCat === "recent" && loadRecent().length === 0) activeCat = "tactical";
                renderEmojiPicker();
                pop.classList.add("open");
                btn.setAttribute("aria-expanded", "true");
            } else {
                closeEmojiPop();
            }
        });

        document.addEventListener("click", (e) => {
            if (pop.classList.contains("open") && !pop.contains(e.target) && !btn.contains(e.target)) {
                closeEmojiPop();
            }
        });

        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && pop.classList.contains("open")) {
                closeEmojiPop();
                messageInput?.focus();
            }
        });

        if (window.TCS_I18N && typeof window.TCS_I18N.onChange === "function") {
            window.TCS_I18N.onChange(() => {
                if (pop.classList.contains("open")) renderEmojiPicker();
            });
        }
    })();

    const sitrepModal = document.getElementById("sitrepModal");

    function populateSitrepTargets() {
        const sel = document.getElementById("sitrepTargetSelect");
        if (!sel) return;
        const myKey = state.operator ? getPeerKey(state.operator) : "";
        const prevVal = sel.value;
        sel.innerHTML = "";

        // 1. Individual online users (private!)
        const others = sortUsersByRankDesc(state.onlineUsers || []).filter((u) => u && getPeerKey(u) !== myKey);
        if (others.length > 0) {
            const grpUsers = document.createElement("optgroup");
            grpUsers.label = "Privatno — pojedini korisnik";
            others.forEach((u) => {
                const key = getPeerKey(u);
                const opt = document.createElement("option");
                opt.value = `user::${key}`;
                opt.dataset.userId = u.id || "";
                opt.dataset.label = `${u.rank} ${u.name}`.trim();
                opt.textContent = `👤 ${u.rank} ${u.name}${u.unit ? ` (${u.unit})` : ""}${u.role === "admin" ? " [ADM]" : (u.role === "commander" ? " [ZAP]" : "")}`;
                grpUsers.appendChild(opt);
            });
            sel.appendChild(grpUsers);
        }

        // 2. Channels (custom channels only — never accidentally Glavni kanal!)
        const customChs = Object.values(state.channels || []).filter((ch) => ch && !ch.isDefault);
        const allowedChs = customChs.filter((ch) => !ch.isPrivate || state.operator?.joinedChannelId === ch.id || isCommanderOrAdmin());
        if (allowedChs.length > 0) {
            const grpCh = document.createElement("optgroup");
            grpCh.label = "Operativni kanal (samo članovi kanala)";
            allowedChs.forEach((ch) => {
                const opt = document.createElement("option");
                opt.value = `channel::${ch.id}`;
                opt.dataset.label = `Kanal: ${ch.name}`;
                opt.textContent = `${ch.isPrivate ? "🔒" : "#"} Kanal: ${ch.name}${ch.isPrivate ? " (PRIVATE)" : ""}`;
                grpCh.appendChild(opt);
            });
            sel.appendChild(grpCh);
        }

        // 3. Command chain only (ZAP / ADM)
        const grpCmd = document.createElement("optgroup");
        grpCmd.label = "Zapovjedni lanac";
        const cmdOpt = document.createElement("option");
        cmdOpt.value = "commanders";
        cmdOpt.dataset.label = "Zapovjednici i Administratori (ZAP / ADM)";
        cmdOpt.textContent = "⭐ Samo Zapovjednici i Administratori (ZAP / ADM)";
        grpCmd.appendChild(cmdOpt);
        sel.appendChild(grpCmd);

        // Smart default: active DM user > joined private/custom channel > previous > first option
        if (state.activeDmUserId) {
            const dmUser = getDmUserById(state.activeDmUserId);
            const dmVal = dmUser ? `user::${getPeerKey(dmUser)}` : "";
            if (dmVal && Array.from(sel.options).some((o) => o.value === dmVal)) {
                sel.value = dmVal;
                return;
            }
        }
        if (state.operator?.joinedChannelId && state.operator.joinedChannelId !== MAIN_CHANNEL_ID) {
            const chVal = `channel::${state.operator.joinedChannelId}`;
            if (Array.from(sel.options).some((o) => o.value === chVal)) {
                sel.value = chVal;
                return;
            }
        }
        if (prevVal && Array.from(sel.options).some((o) => o.value === prevVal)) {
            sel.value = prevVal;
        }
    }

    function renderReportModalFields(reportType) {
        const key = TACTICAL_REPORT_SCHEMAS[reportType] ? reportType : "sitrep";
        state.activeReportFormType = key;
        const schema = TACTICAL_REPORT_SCHEMAS[key];
        const lang = getReportLang();

        document.querySelectorAll("#reportTypeSwitcher [data-report-type]").forEach((btn) => {
            btn.classList.toggle("active", btn.dataset.reportType === key);
        });

        const titleEl = document.getElementById("sitrepModalTitle");
        if (titleEl) titleEl.textContent = schema.title[lang];

        const submitBtn = document.getElementById("sitrepSubmitBtn");
        if (submitBtn) submitBtn.textContent = schema.submitLabel[lang];

        const prioSel = document.getElementById("sitrepPrioritySelect");
        if (prioSel) prioSel.value = schema.defaultPriority;

        const container = document.getElementById("reportDynamicFields");
        if (!container) return;
        container.innerHTML = "";

        schema.fields.forEach((f) => {
            const wrap = document.createElement("div");
            wrap.className = `tcc-report-field-item ${f.fullWidth ? "is-full" : ""}`;
            const inputId = f.id || `reportField_${key}_${f.key}`;

            const lbl = document.createElement("label");
            lbl.className = "modal-field-label";
            lbl.setAttribute("for", inputId);
            lbl.textContent = f.label[lang] + (f.required ? " *" : "");

            const inp = document.createElement("input");
            inp.type = "text";
            inp.id = inputId;
            inp.dataset.reportFieldKey = f.key;
            inp.dataset.reportFieldLabel = f.label[lang];
            inp.maxLength = f.maxLength || 250;
            if (f.required) inp.required = true;
            if (f.placeholder) inp.placeholder = f.placeholder[lang];
            if (f.defaultValue) {
                inp.value = f.defaultValue[lang];
            } else if (f.autoDtg) {
                inp.value = formatNatoDtg();
            }

            wrap.appendChild(lbl);
            wrap.appendChild(inp);
            container.appendChild(wrap);
        });
    }

    function openSitrepModal(reportType) {
        const type = typeof reportType === "string" && TACTICAL_REPORT_SCHEMAS[reportType]
            ? reportType
            : (state.activeReportFormType || "sitrep");
        populateSitrepTargets();
        renderReportModalFields(type);
        sitrepModal?.classList.add("active");
        const firstField = document.querySelector("#reportDynamicFields input");
        if (firstField && type !== "sitrep") {
            firstField.focus();
        } else {
            document.getElementById("sitrepTargetSelect")?.focus();
        }
    }

    document.getElementById("insertSitrepBtn")?.addEventListener("click", () => openSitrepModal("sitrep"));
    document.getElementById("openSitrepFromBoardBtn")?.addEventListener("click", () => openSitrepModal(state.activeReportFormType || "sitrep"));
    document.querySelectorAll("[data-quick-report]").forEach((btn) => {
        btn.addEventListener("click", () => openSitrepModal(btn.dataset.quickReport));
    });
    document.querySelectorAll("#reportTypeSwitcher [data-report-type]").forEach((btn) => {
        btn.addEventListener("click", () => renderReportModalFields(btn.dataset.reportType));
    });
    document.getElementById("closeSitrepModal")?.addEventListener("click", () => sitrepModal?.classList.remove("active"));
    document.getElementById("cancelSitrepBtn")?.addEventListener("click", () => sitrepModal?.classList.remove("active"));

    if (window.TCS_I18N && typeof window.TCS_I18N.onChange === "function") {
        window.TCS_I18N.onChange(() => {
            renderSitrepsView();
            if (sitrepModal?.classList.contains("active")) {
                renderReportModalFields(state.activeReportFormType || "sitrep");
            }
        });
    }

    document.getElementById("sitrepForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        if (!state.operator) return;

        const lang = getReportLang();
        const reportType = state.activeReportFormType || "sitrep";
        const schema = getReportSchema(reportType);
        const targetSel = document.getElementById("sitrepTargetSelect");
        const rawTarget = String(targetSel?.value || "").trim();
        const selOpt = targetSel?.selectedOptions?.[0];
        if (!rawTarget) {
            showAppAlert(
                lang === "en" ? "Select a recipient for this tactical report." : "Odaberite kome šaljete taktičko izvješće.",
                lang === "en" ? "Report Recipient" : "Primatelj izvješća"
            );
            return;
        }

        const priority = String(document.getElementById("sitrepPrioritySelect")?.value || schema.defaultPriority || "normal").toLowerCase();
        const alsoChat = Boolean(document.getElementById("sitrepAlsoChatCheck")?.checked);

        const fields = [];
        const fieldMap = {};
        document.querySelectorAll("#reportDynamicFields input[data-report-field-key]").forEach((inp) => {
            const key = inp.dataset.reportFieldKey || "";
            const label = inp.dataset.reportFieldLabel || key;
            const value = String(inp.value || "").trim();
            fieldMap[key] = value;
            if (value) {
                fields.push({ key, label, value });
            }
        });

        if (fields.length === 0) {
            showAppAlert(
                lang === "en" ? "Fill in at least one report field." : "Ispunite barem jedno polje izvješća.",
                schema.badge[lang]
            );
            return;
        }

        let targetType = "commanders";
        let targetKey = "";
        let targetChannelId = "";
        let targetLabel = selOpt?.dataset?.label || "Zapovjednici i Administratori (ZAP / ADM)";

        if (rawTarget.startsWith("user::")) {
            targetType = "user";
            targetKey = rawTarget.slice("user::".length);
        } else if (rawTarget.startsWith("channel::")) {
            targetType = "channel";
            targetChannelId = rawTarget.slice("channel::".length);
        }

        if (socket && socket.connected) {
            socket.emit("create-sitrep", {
                reportType,
                priority,
                targetType,
                targetKey,
                targetChannelId,
                targetLabel,
                fields,
                comms: reportType === "sitrep" ? (fieldMap.comms || "") : "",
                personnel: reportType === "sitrep" ? (fieldMap.personnel || "") : "",
                gear: reportType === "sitrep" ? (fieldMap.gear || "") : "",
                notes: reportType === "sitrep" ? (fieldMap.notes || "") : ""
            });
        }

        // Optional private chat copy (ONLY to selected user DM or selected custom channel — never broadcast!)
        if (alsoChat && (targetType === "user" || targetType === "channel")) {
            const prioTag = priority === "urgent" ? " [HITNO]" : (priority === "priority" ? " [PRIORITETNO]" : "");
            const parts = [`[${schema.code}${prioTag} ${nowTimeShort()}]`];
            fields.forEach((f) => {
                parts.push(`${f.label}: ${f.value}`);
            });
            const formatted = parts.join(" • ").slice(0, 1200);
            const author = `${state.operator.rank} ${state.operator.name}`.trim();
            const time = nowTimeShort();

            if (targetType === "user") {
                const peerId = selOpt?.dataset?.userId || "";
                const dmUser = peerId ? getDmUserById(peerId) : null;
                if (dmUser) {
                    if (!state.directMessages[dmUser.id]) state.directMessages[dmUser.id] = [];
                    state.directMessages[dmUser.id].push({
                        author,
                        initials: state.operator.initials,
                        time,
                        own: true,
                        text: formatted
                    });
                    if (socket && socket.connected) {
                        socket.emit("chat-message", {
                            isPrivateDm: true,
                            toUserId: dmUser.id,
                            toUserName: targetKey,
                            senderId: state.operator.id,
                            name: state.operator.name,
                            rank: state.operator.rank,
                            text: formatted,
                            time
                        });
                    }
                }
            } else if (targetType === "channel" && state.channels[targetChannelId]) {
                state.channels[targetChannelId].messages.push({
                    author,
                    initials: state.operator.initials,
                    time,
                    own: true,
                    text: formatted
                });
                if (socket && socket.connected) {
                    socket.emit("chat-message", {
                        channelId: targetChannelId,
                        senderId: state.operator.id,
                        name: state.operator.name,
                        rank: state.operator.rank,
                        text: formatted,
                        time
                    });
                }
            }
        }

        addSystemLog(`[${schema.code}] Poslano zaštićeno ${schema.code} izvješće → ${targetLabel}.`);
        sitrepModal?.classList.remove("active");
        switchCenterView("board");
        switchBoardTab("sitreps");
    });

    document.getElementById("createOrderForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        if (!isCommanderOrAdmin()) return;
        const titleEl = document.getElementById("orderTitleInput");
        const targetEl = document.getElementById("orderTargetSelect");
        const prioEl = document.getElementById("orderPrioritySelect");
        const textEl = document.getElementById("orderTextInput");
        const title = (titleEl?.value || "").trim();
        const text = (textEl?.value || "").trim();
        if (!title || !text) return;

        const targetUserKey = targetEl?.value || "all";
        const selectedOpt = targetEl?.selectedOptions?.[0];
        const targetLabel =
            targetUserKey === "all"
                ? "Svi operateri"
                : (selectedOpt?.dataset?.label || selectedOpt?.textContent?.replace(/^Upućeno:\s*/, "") || targetUserKey);

        if (socket && socket.connected) {
            socket.emit("create-order", {
                title,
                targetUserKey,
                targetLabel,
                priority: prioEl?.value || "operativno",
                text
            });
        }
        if (titleEl) titleEl.value = "";
        if (textEl) textEl.value = "";
    });

    document.getElementById("createTaskForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const titleEl = document.getElementById("taskTitleInput");
        const assigneeEl = document.getElementById("taskAssigneeInput");
        const prioEl = document.getElementById("taskPrioritySelect");
        const title = (titleEl?.value || "").trim();
        if (!title) return;

        if (socket && socket.connected) {
            socket.emit("create-task", {
                title,
                assignee: (assigneeEl?.value || "").trim(),
                priority: prioEl?.value || "normal"
            });
        }
        if (titleEl) titleEl.value = "";
        if (assigneeEl) assigneeEl.value = "";
    });

    document.getElementById("quickStatusBtn")?.addEventListener("click", () => {
        if (!state.operator) return;
        const idx = AVAILABILITY_ORDER.indexOf(state.availability);
        const nextStatus = AVAILABILITY_ORDER[(idx + 1) % AVAILABILITY_ORDER.length];
        state.availability = nextStatus;
        state.operator.availability = nextStatus;
        state.onlineUsers = state.onlineUsers.map((u) =>
            u.id === state.operator.id ? { ...u, availability: nextStatus } : u
        );
        syncQuickRailControls();
        renderInspectorRoster();
        if (socket && socket.connected) {
            socket.emit("update-status", { availability: nextStatus });
        }
        addSystemLog(`[TCS] Promijenjen status dostupnosti u: ${AVAILABILITY_META[nextStatus].label}.`);
    });

    document.getElementById("quickMuteBtn")?.addEventListener("click", () => {
        state.settings.soundNotif = !state.settings.soundNotif;
        syncQuickRailControls();
        const optSound = document.getElementById("optSoundNotif");
        if (optSound) optSound.checked = Boolean(state.settings.soundNotif);
        addSystemLog(`[TCS] Zvučne obavijesti: ${state.settings.soundNotif ? "uključene" : "utišane"}.`);
    });

    document.getElementById("refreshNetworkStatusBtn")?.addEventListener("click", refreshNetworkStatus);

    document.getElementById("exportLogTxtBtn")?.addEventListener("click", () => {
        const stamp = new Date().toISOString().slice(0, 10);
        const lines = state.logs.map((l) => `[${l.time}] ${l.text}`);
        downloadTextFile(`tcs-zapisnik-${stamp}.txt`, lines.join("\r\n") || "Zapisnik je prazan.");
    });

    document.getElementById("exportChatTxtBtn")?.addEventListener("click", () => {
        const stamp = new Date().toISOString().slice(0, 10);
        const out = [];
        Object.values(state.channels).forEach((ch) => {
            out.push(`=== ${ch.name} (${(ch.messages || []).length} poruka) ===`);
            (ch.messages || []).forEach((m) => {
                const fileNote = m.file?.name ? ` [DATOTEKA: ${m.file.name}]` : "";
                out.push(`[${m.time}] ${m.author}: ${m.text}${fileNote}`);
            });
            out.push("");
        });
        downloadTextFile(`tcs-poruke-${stamp}.txt`, out.join("\r\n"));
    });

    document.getElementById("exportChatCsvBtn")?.addEventListener("click", () => {
        const stamp = new Date().toISOString().slice(0, 10);
        const csvEscape = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
        const rows = [["Kanal", "Vrijeme", "Autor", "Poruka", "Datoteka"].map(csvEscape).join(",")];
        Object.values(state.channels).forEach((ch) => {
            (ch.messages || []).forEach((m) => {
                rows.push([ch.name, m.time, m.author, m.text, m.file?.name || ""].map(csvEscape).join(","));
            });
        });
        downloadTextFile(`tcs-poruke-${stamp}.csv`, "\uFEFF" + rows.join("\r\n"), "text/csv;charset=utf-8");
    });

    document.getElementById("messageSearchInput")?.addEventListener("input", renderActiveChannel);

    document.getElementById("clearChannelBtn")?.addEventListener("click", () => {
        if (state.activeDmUserId) {
            state.directMessages[state.activeDmUserId] = [];
            addSystemLog("[TCS] Očišćena povijest privatnog razgovora.");
            renderActiveChannel();
            return;
        }
        if (!isCommanderOrAdmin()) {
            showAppAlert("Nemate ovlasti za čišćenje poruka kanala.", "Ovlasti");
            return;
        }
        const targetId = state.peekMainChannel ? MAIN_CHANNEL_ID : state.operator?.joinedChannelId;
        const ch = targetId ? state.channels[targetId] : null;
        if (!ch) return;
        ch.messages = [];
        addSystemLog(`[TCS] Očišćena povijest poruka kanala "${ch.name}".`);
        renderActiveChannel();
    });

    const settingsModal = document.getElementById("settingsModal");

    function ensurePinEveryEntrySettingTile() {
        let checkbox = document.getElementById("optRequirePinEveryEntry");
        if (checkbox) return checkbox;

        const grid = settingsModal?.querySelector(".settings-cards-grid");
        if (!grid) return null;

        const label = document.createElement("label");
        label.className = "setting-tile";
        label.innerHTML = `
            <div class="setting-tile-text">
                <strong>PIN pri svakom ulasku</strong>
                <span>Traži šifru svaki put pri ulasku u zaključani kanal</span>
            </div>
            <input type="checkbox" id="optRequirePinEveryEntry" checked>
        `;
        grid.appendChild(label);
        checkbox = document.getElementById("optRequirePinEveryEntry");
        return checkbox;
    }

    function syncSettingsInputs() {
        document.getElementById("optShowTimestamps").checked = Boolean(state.settings.showTimestamps);
        document.getElementById("optCompactMessages").checked = Boolean(state.settings.compactMessages);
        document.getElementById("optAutoScroll").checked = Boolean(state.settings.autoScroll);
        document.getElementById("optReadReceipts").checked = Boolean(state.settings.readReceipts);
        document.getElementById("optSoundNotif").checked = Boolean(state.settings.soundNotif);
        document.getElementById("optDarkTheme").checked = document.body.classList.contains("tcc-dark");
        const optAnim = document.getElementById("optAnimations");
        if (optAnim) optAnim.checked = !document.body.classList.contains("tcc-no-anim");
        const optLang = document.getElementById("optLanguage");
        if (optLang && window.TCS_I18N) optLang.value = window.TCS_I18N.getLang();
        const pinEveryTile = ensurePinEveryEntrySettingTile();
        if (pinEveryTile) {
            pinEveryTile.checked = Boolean(state.settings.requirePinOnEveryEntry);
        }
    }

    document.getElementById("openSettingsModalBtn")?.addEventListener("click", () => {
        syncSettingsInputs();
        settingsModal?.classList.add("active");
    });

    document.getElementById("closeSettingsModal")?.addEventListener("click", () => {
        settingsModal?.classList.remove("active");
    });

    document.getElementById("resetSettingsBtn")?.addEventListener("click", () => {
        state.settings = {
            showTimestamps: true,
            compactMessages: false,
            autoScroll: true,
            readReceipts: true,
            soundNotif: true,
            requirePinOnEveryEntry: true
        };
        localStorage.setItem("tocTheme", "light");
        if (typeof window.__tcsApplyTheme === "function") {
            window.__tcsApplyTheme(false);
        } else {
            document.body.classList.remove("tcc-dark");
            document.getElementById("loginScreen")?.classList.remove("dark-theme");
        }
        applyAnimationsPreference(true);
        syncSettingsInputs();
        renderActiveChannel();
        showTcsToast("Postavke vraćene", "Vraćene su zadane postavke i animacije.", "info");
    });

    document.getElementById("saveSettingsBtn")?.addEventListener("click", () => {
        const prevRequirePin = Boolean(state.settings.requirePinOnEveryEntry);
        const nextRequirePin = Boolean(document.getElementById("optRequirePinEveryEntry")?.checked ?? true);

        state.settings.showTimestamps = Boolean(document.getElementById("optShowTimestamps")?.checked);
        state.settings.compactMessages = Boolean(document.getElementById("optCompactMessages")?.checked);
        state.settings.autoScroll = Boolean(document.getElementById("optAutoScroll")?.checked);
        state.settings.readReceipts = Boolean(document.getElementById("optReadReceipts")?.checked);
        state.settings.soundNotif = Boolean(document.getElementById("optSoundNotif")?.checked);
        state.settings.requirePinOnEveryEntry = nextRequirePin;

        if (nextRequirePin && !prevRequirePin) {
            const currentJoinedId = state.operator?.joinedChannelId || null;
            lockAllPrivateChannelsExcept(currentJoinedId);
        }

        const wantsDark = Boolean(document.getElementById("optDarkTheme")?.checked);
        localStorage.setItem("tocTheme", wantsDark ? "dark" : "light");
        if (typeof window.__tcsApplyTheme === "function") {
            window.__tcsApplyTheme(wantsDark);
        } else {
            document.body.classList.toggle("tcc-dark", wantsDark);
            document.getElementById("loginScreen")?.classList.toggle("dark-theme", wantsDark);
        }

        const wantsAnim = document.getElementById("optAnimations")?.checked !== false;
        applyAnimationsPreference(wantsAnim);

        const nextLang = document.getElementById("optLanguage")?.value;
        if (nextLang && window.TCS_I18N) {
            window.TCS_I18N.setLang(nextLang);
        }

        settingsModal?.classList.remove("active");
        syncQuickRailControls();
        addSystemLog("[TCS] Spremljene postavke klijenta.");
        showTcsToast("Postavke spremljene", wantsAnim ? "Animacije sučelja su aktivne." : "Animacije sučelja su isključene.", "success");
        renderActiveChannel();
    });

    if (window.TCS_I18N) {
        window.TCS_I18N.onChange(() => {
            if (state.operator) {
                syncHeaderUserBadge();
                renderAll();
                if (tacticalMapCtrl && typeof tacticalMapCtrl.refreshLanguage === "function") {
                    tacticalMapCtrl.refreshLanguage();
                }
                syncMapToPopout();
            }
            renderTypingIndicator();
        });
    }

    // ==================== TAKTIČKA KARTA RH (ISKLJUČIVO GLAVNI ADMIN + POP-OUT SYNC) ====================
    function syncMapToPopout(extra = {}) {
        if (!ipcRenderer || !isAdmin()) return;
        ipcRenderer.send("map-sync-to-popout", {
            type: "state",
            tacticalMap: state.tacticalMap,
            isDark: document.body.classList.contains("tcc-dark"),
            lang: window.TCS_I18N ? window.TCS_I18N.getLang() : "hr",
            ...extra
        });
    }

    async function shareMapPngBlobToChat(pngBlob) {
        if (!state.operator || !pngBlob) return;
        const targetId = state.operator.joinedChannelId && state.channels[state.operator.joinedChannelId]
            ? state.operator.joinedChannelId
            : MAIN_CHANNEL_ID;
        const ch = state.channels[targetId] || state.channels[MAIN_CHANNEL_ID];
        if (!ch) return;

        const fileName = `Takticka-Karta-RH-${nowTimeFull().replace(/:/g, "-")}.png`;
        const sender = `${state.operator.rank} ${state.operator.name}`.trim();
        const time = nowTimeShort();
        let url = "";
        try {
            const resp = await fetch(`${SOCKET_URL}/api/upload`, {
                method: "POST",
                headers: {
                    "Content-Type": "image/png",
                    "x-file-name": encodeURIComponent(fileName)
                },
                body: pngBlob
            });
            const uploaded = await resp.json();
            if (resp.ok && uploaded?.ok && uploaded.url) {
                url = resolveFileUrl(uploaded.url);
            }
        } catch (_) {}

        if (!url) {
            await showAppAlert("Nije moguće prenijeti sliku karte na poslužitelj.", "Greška prijenosa");
            return;
        }

        const sizeKb = Math.max(1, Math.round(pngBlob.size / 1024));
        const fileMeta = {
            name: fileName,
            sizeLabel: `${sizeKb} KB • Pohranjeno na serveru`,
            url,
            sender,
            time,
            channelName: ch.name
        };
        registerSharedFile(fileMeta);
        ch.messages.push({
            author: sender,
            initials: state.operator.initials,
            time,
            own: true,
            text: `Snimka taktičke karte RH (${(state.tacticalMap.items || []).length} oznaka)`,
            file: fileMeta
        });
        if (socket && socket.connected) {
            socket.emit("chat-message", {
                channelId: ch.id,
                senderId: state.operator.id,
                name: state.operator.name,
                rank: state.operator.rank,
                text: `Snimka taktičke karte RH (${(state.tacticalMap.items || []).length} oznaka)`,
                file: fileMeta,
                time
            });
        }
        renderActiveChannel();
        addSystemLog(`[KARTA] Poslana snimka taktičke karte u kanal "${ch.name}".`);
        await showAppAlert(`Snimka taktičke karte poslana je u kanal "${ch.name}".`, "Taktička karta");
    }

    function applyLocalMapUpsert(item, notifyPopout = true) {
        if (!isAdmin() || !item || !item.id) return;
        const list = state.tacticalMap.items || [];
        const idx = list.findIndex((x) => x.id === item.id);
        if (idx === -1) list.push(item);
        else list[idx] = item;
        state.tacticalMap.items = list;
        state.tacticalMap.updatedAt = new Date().toISOString();
        state.ignoreNextMapUnread = true;
        if (tacticalMapCtrl) tacticalMapCtrl.setServerState(state.tacticalMap);
        if (notifyPopout) syncMapToPopout();
        updateRailBadges();
        if (socket && socket.connected) {
            socket.emit("map-item-upsert", item);
        }
    }

    function applyLocalMapDelete(itemId, notifyPopout = true) {
        if (!isAdmin() || !itemId) return;
        state.tacticalMap.items = (state.tacticalMap.items || []).filter((x) => x.id !== itemId);
        state.tacticalMap.updatedAt = new Date().toISOString();
        state.ignoreNextMapUnread = true;
        if (tacticalMapCtrl) tacticalMapCtrl.setServerState(state.tacticalMap);
        if (notifyPopout) syncMapToPopout();
        updateRailBadges();
        if (socket && socket.connected) {
            socket.emit("map-item-delete", { id: itemId });
        }
    }

    function applyLocalMapClear(notifyPopout = true) {
        if (!isAdmin()) return;
        state.tacticalMap.items = [];
        state.tacticalMap.updatedAt = new Date().toISOString();
        state.ignoreNextMapUnread = true;
        if (tacticalMapCtrl) tacticalMapCtrl.setServerState(state.tacticalMap);
        if (notifyPopout) syncMapToPopout();
        updateRailBadges();
        if (socket && socket.connected) {
            socket.emit("map-clear");
        }
    }

    tacticalMapCtrl = typeof window.createTacticalMapController === "function"
        ? window.createTacticalMapController({
            tileBaseUrl: SOCKET_URL,
            getPermissions: () => ({
                isCommanderOrAdmin: isAdmin(),
                canEdit: isAdmin()
            }),
            onUpsertItem: (item) => applyLocalMapUpsert(item, true),
            onDeleteItem: (itemId) => applyLocalMapDelete(itemId, true),
            onClearMap: () => applyLocalMapClear(true),
            onTogglePermissions: () => {},
            onSharePngToChat: shareMapPngBlobToChat,
            onViewStateChange: (viewState) => {
                syncMapToPopout({ type: "view", viewState });
            },
            onConfirm: showAppConfirm,
            onAlert: showAppAlert
        })
        : null;
    window.__tcsMapCtrl = tacticalMapCtrl;

    function openTacticalMapPopout() {
        if (!isAdmin()) return;
        if (!ipcRenderer) {
            showAppAlert("Izdvojeni prozor karte dostupan je u desktop aplikaciji (TCS Klijent).", "Taktička karta");
            return;
        }
        ipcRenderer.send("open-map-popout", {
            tileBaseUrl: SOCKET_URL,
            tacticalMap: state.tacticalMap,
            isDark: document.body.classList.contains("tcc-dark"),
            lang: window.TCS_I18N ? window.TCS_I18N.getLang() : "hr",
            viewState: tacticalMapCtrl && typeof tacticalMapCtrl.getViewState === "function"
                ? tacticalMapCtrl.getViewState()
                : null
        });
    }

    document.getElementById("mapPopoutBtn")?.addEventListener("click", openTacticalMapPopout);
    document.getElementById("mapPopoutOverlayBtn")?.addEventListener("click", openTacticalMapPopout);

    if (ipcRenderer) {
        ipcRenderer.on("map-popout-state", (_e, info) => {
            const isOpen = Boolean(info && info.open);
            const btn = document.getElementById("mapPopoutBtn");
            if (btn) {
                btn.classList.toggle("is-open", isOpen);
                const lbl = btn.querySelector("span");
                if (lbl) lbl.textContent = isOpen ? "Prozor aktivan" : "Otvori u prozoru";
            }
            const floatBtn = document.getElementById("mapPopoutOverlayBtn");
            if (floatBtn) {
                floatBtn.classList.toggle("is-open", isOpen);
                const lbl = floatBtn.querySelector("span");
                if (lbl) lbl.textContent = isOpen ? "Pop-out aktivan (fokus)" : "Izdvoji kartu (Pop-out)";
            }
        });

        ipcRenderer.on("map-popout-request-sync", () => {
            if (!isAdmin()) return;
            syncMapToPopout({
                type: "init",
                viewState: tacticalMapCtrl && typeof tacticalMapCtrl.getViewState === "function"
                    ? tacticalMapCtrl.getViewState()
                    : null
            });
        });

        ipcRenderer.on("map-action-from-popout", async (_e, action) => {
            if (!isAdmin() || !action || typeof action !== "object") return;
            if (action.type === "upsert" && action.item) {
                applyLocalMapUpsert(action.item, false);
            } else if (action.type === "delete" && action.id) {
                applyLocalMapDelete(action.id, false);
            } else if (action.type === "clear") {
                applyLocalMapClear(false);
            } else if (action.type === "sharePng" && action.dataUrl) {
                try {
                    const res = await fetch(action.dataUrl);
                    const blob = await res.blob();
                    await shareMapPngBlobToChat(blob);
                } catch (_) {}
            }
        });
    }

    if (tacticalMapCtrl && typeof MutationObserver === "function") {
        const themeObserver = new MutationObserver(() => {
            tacticalMapCtrl.onThemeChange();
            syncMapToPopout();
        });
        themeObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    }

    function requestFreshSync() {
        if (socket && socket.connected && state.operator) {
            socket.emit("request-sync");
        }
    }

    window.addEventListener("focus", requestFreshSync);
    window.addEventListener("online", requestFreshSync);
    setInterval(requestFreshSync, 10000);
});