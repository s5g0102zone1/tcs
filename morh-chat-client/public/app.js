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
            val === "morh" ||
            val.includes("zapovjed") ||
            val.includes("morh") ||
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
        return [...users].sort((a, b) => {
            const diff = getRankScore(a.rank) - getRankScore(b.rank);
            if (diff !== 0) return diff;
            return String(a.name || "").localeCompare(String(b.name || ""), "hr");
        });
    }

    let ipcRenderer = null;
    try {
        if (typeof require === "function") {
            ipcRenderer = require("electron").ipcRenderer;
        }
    } catch (_) {}

    const SOCKET_URL = "http://localhost:3000";

    let ioClient = typeof io === "function" ? io : null;
    if (!ioClient && typeof require === "function") {
        try {
            const sio = require("socket.io-client");
            ioClient = sio.io || sio;
        } catch (err) {
            console.error("[TCS] Greška pri učitavanju socket.io-client:", err);
        }
    }

    let socket = null;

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
        const exists = state.files.some(
            (item) =>
                item.name === fileMeta.name &&
                item.sender === fileMeta.sender &&
                item.time === fileMeta.time &&
                (item.channelName || "") === (fileMeta.channelName || "")
        );
        if (!exists) {
            state.files.unshift(fileMeta);
            savePersistedFiles(state.files);
        }
        renderFilesView();
    }

    const state = {
        operator: null,
        activeUsername: "",
        activePassword: "",
        activeChannelId: null,
        targetChannelId: null,
        pendingChannelId: null,
        pendingPinCallback: null,
        activeDmUserId: null,
        peekMainChannel: false,
        unlockedChannels: new Set(),
        directMessages: {},
        unreadDms: {},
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

    function toggleLeftSidebar() {
        const shell = document.getElementById("tccShell");
        if (!shell) return;
        shell.classList.remove("sidebar-compact");
        const isNowHidden = shell.classList.toggle("sidebar-hidden");
        syncSidebarToggleButtons(isNowHidden);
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
        const createBtn = document.getElementById("openCreateChannelBtn");
        const clearBtn = document.getElementById("clearChannelBtn");

        if (createBtn) {
            createBtn.style.display = isCommanderOrAdmin() ? "inline-flex" : "none";
        }
        if (clearBtn) {
            const hideForMainPeek = state.peekMainChannel && state.operator?.joinedChannelId !== MAIN_CHANNEL_ID;
            clearBtn.style.display = !hideForMainPeek && (isCommanderOrAdmin() || Boolean(state.activeDmUserId))
                ? "inline-flex"
                : "none";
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
        lockAllPrivateChannelsExcept(null);
        state.peekMainChannel = false;
        state.activeDmUserId = userId;
        state.unreadDms[userId] = 0;

        switchCenterView("channels");
        applyRolePermissionsToUI();
        renderChannelsSidebar();
        renderActiveChannel();
        renderInspectorRoster();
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

    function showMainChannelCenter() {
        if (!state.operator) return;
        const mainCh = state.channels[MAIN_CHANNEL_ID];
        if (mainCh) {
            mainCh.unread = 0;
        }
        lockAllPrivateChannelsExcept(null);
        state.peekMainChannel = true;
        state.activeDmUserId = null;
        switchCenterView("channels");
        applyRolePermissionsToUI();
        renderChannelsSidebar();
        renderActiveChannel();
        renderInspectorRoster();
    }

    function returnToJoinedChannelCenter() {
        state.peekMainChannel = false;
        const joinedId = state.operator?.joinedChannelId || null;
        if (joinedId && state.channels[joinedId]) {
            const ch = state.channels[joinedId];
            if (!hasChannelAccessByHierarchy(ch)) return;
            if (ch.isPrivate && state.settings.requirePinOnEveryEntry) {
                state.unlockedChannels.delete(ch.id);
                openChannelPinModal(ch, (enteredPin) => {
                    state.activeChannelId = ch.id;
                    state.targetChannelId = ch.id;
                    ch.unread = 0;
                    if (socket && socket.connected) {
                        socket.emit("join-channel", {
                            channelId: ch.id,
                            pin: enteredPin,
                            user: {
                                id: state.operator.id,
                                name: state.operator.name,
                                rank: state.operator.rank,
                                unit: state.operator.unit,
                                joinedChannelId: ch.id
                            }
                        });
                    }
                    switchCenterView("channels");
                    applyRolePermissionsToUI();
                    renderChannelsSidebar();
                    renderActiveChannel();
                    renderInspectorRoster();
                });
                return;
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
    }

    setInterval(() => {
        const el = document.getElementById("liveClockDisplay");
        if (el) el.textContent = nowTimeFull();
    }, 1000);

    try {
        const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || "null");
        if (saved) {
            const nameEl = document.getElementById("nameInput");
            const rankEl = document.getElementById("rankSelect");
            const unitEl = document.getElementById("unitInput");
            if (saved.name && nameEl) nameEl.value = saved.name;
            if (saved.rank && rankEl) rankEl.value = saved.rank;
            if (saved.unit && unitEl) unitEl.value = saved.unit;
        }
    } catch (_) {}

    function syncHeaderUserBadge() {
        if (!state.operator) return;
        const avatarEl = document.getElementById("headerUserAvatar");
        const titleEl = document.getElementById("headerUserTitle");
        const roleTag = ROLE_LABELS[state.operator.role] || "OPERATER";
        if (avatarEl) avatarEl.textContent = state.operator.initials;
        if (titleEl) {
            titleEl.textContent = `${state.operator.rank.toUpperCase()} ${state.operator.name.toUpperCase()} • ${roleTag} • TCS`;
        }
    }

    function setLoginSubmitting(isBusy) {
        const btn = document.getElementById("loginBtn");
        if (btn) {
            btn.disabled = isBusy;
            btn.style.opacity = isBusy ? "0.7" : "1";
        }
    }

    const loginForm = document.getElementById("loginForm");
    if (loginForm) {
        loginForm.addEventListener("submit", (e) => {
            e.preventDefault();

            const nameEl = document.getElementById("nameInput");
            const rankEl = document.getElementById("rankSelect");
            const unitEl = document.getElementById("unitInput");
            const passEl = document.getElementById("passwordInput");
            const errorEl = document.getElementById("loginErrorMsg");

            const name = (nameEl?.value || "").trim();
            const username = name.toLowerCase().replace(/\s+/g, ".");
            const rank = rankEl?.value || "";
            const unit = (unitEl?.value || "").trim();
            const password = passEl?.value || "";

            if (!name || !rank || !unit || !password.trim()) {
                if (errorEl) errorEl.textContent = "Unesite ime i prezime, čin, postrojbu i lozinku.";
                return;
            }

            if (errorEl) errorEl.textContent = "";

            const remember = document.getElementById("rememberCredentialsCheck")?.checked;
            try {
                if (remember) {
                    localStorage.setItem(PROFILE_KEY, JSON.stringify({ name, rank, unit }));
                } else {
                    localStorage.removeItem(PROFILE_KEY);
                }
            } catch (_) {}

            state.activeUsername = username;
            state.activePassword = password;

            const op = {
                id: "self-" + Date.now(),
                username,
                name,
                rank,
                unit,
                role: "operator",
                roleLabel: ROLE_LABELS.operator,
                initials: computeInitials(name),
                email: `${username}@tcs.local`,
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

        if (typeof ioClient !== "function") {
            setLoginSubmitting(false);
            if (errorEl) {
                errorEl.textContent = "Socket.IO klijent nije učitan. Provjeri npm install i index.html.";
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
            reconnectionAttempts: 1,
            timeout: 4000
        });

        let settled = false;

        const failLogin = (message) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            setLoginSubmitting(false);
            if (errorEl) errorEl.textContent = message;
            try {
                socket.disconnect();
            } catch (_) {}
        };

        const timer = setTimeout(() => {
            failLogin("Server na http://localhost:3000 ne odgovara (timeout).");
        }, 4500);

        socket.on("connect", () => {
            socket.emit("register", {
                id: op.id,
                username: state.activeUsername,
                name: op.name,
                rank: op.rank,
                unit: op.unit,
                password: state.activePassword,
                joinedChannelId: null
            });
        });

        socket.on("connect_error", (err) => {
            failLogin(`Greška spajanja na server: ${err?.message || "nedostupan"}`);
        });

        socket.on("auth-error", (payload) => {
            failLogin(payload?.message || "Pogrešni podaci ili lozinka.");
        });

        socket.on("auth-success", (payload) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            setLoginSubmitting(false);
            if (errorEl) errorEl.textContent = "";

            const rawRole = payload?.role || payload?.roleLabel || payload?.user?.role || "";
            const normalizedRole = normalizeRole(rawRole);
            const verifiedOp = {
                ...op,
                role: normalizedRole,
                roleLabel: payload?.roleLabel || ROLE_LABELS[normalizedRole],
                adAccount: payload?.adAccount || payload?.user?.username || op.username
            };

            state.activePassword = "";
            attachActiveSocketListeners();
            enterWorkspace(verifiedOp);
        });
    }

    function enterWorkspace(op) {
        state.operator = { ...op, joinedChannelId: null };
        state.onlineUsers = [state.operator];
        state.activeChannelId = null;
        state.targetChannelId = null;
        state.pendingChannelId = null;
        state.pendingPinCallback = null;
        state.activeDmUserId = null;
        state.peekMainChannel = false;
        state.unlockedChannels.clear();
        state.files = loadPersistedFiles();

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

        addSystemLog(`[TCS] Operater ${op.rank} ${op.name} (${op.unit}) prijavljen [${op.roleLabel}].`);
        renderAll();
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
        state.onlineUsers = [];
        state.activeChannelId = null;
        state.targetChannelId = null;
        state.pendingChannelId = null;
        state.pendingPinCallback = null;
        state.activeDmUserId = null;
        state.peekMainChannel = false;
        state.unlockedChannels.clear();
        setLoginSubmitting(false);

        document.getElementById("chatScreen")?.classList.remove("active");
        document.getElementById("loginScreen")?.classList.add("active");

        if (reasonMsg) {
            const errorEl = document.getElementById("loginErrorMsg");
            if (errorEl) errorEl.textContent = reasonMsg;
        }

        if (ipcRenderer) {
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
        socket.off("chat-message");
        socket.off("channel-member-joined");
        socket.off("channel-created");
        socket.off("channel-updated");
        socket.off("channel-deleted");
        socket.off("history-sync");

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
            alert(msg);
        });

        socket.on("kicked", (payload) => {
            performLogout(payload?.reason || "Odspojeni ste od strane administratora.");
        });

        socket.on("users-update", (users) => {
            if (!Array.isArray(users) || !state.operator) return;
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
                    name: u.name || "Operater",
                    rank: u.rank || "Vojnik",
                    unit: u.unit || "TCS",
                    role,
                    roleLabel: u.roleLabel || ROLE_LABELS[role],
                    initials: computeInitials(u.name || "OP"),
                    email: `${(u.name || "operater").toLowerCase().replace(/\s+/g, ".")}@tcs.local`,
                    online: true,
                    joinedChannelId
                };
            });

            if (mapped.length > 0) {
                state.onlineUsers = mapped;
                renderAll();
            }
        });

        socket.on("channel-member-joined", (payload) => {
            const targetChannelId = payload?.channelId || payload?.joinedChannelId;
            if (!payload || !targetChannelId || !payload.user?.id) return;
            if (!state.channels[targetChannelId]) return;

            const u = payload.user;
            const role = normalizeRole(u.role || u.roleLabel);
            const idx = state.onlineUsers.findIndex((item) => item.id === u.id);
            const normalized = {
                id: u.id,
                name: u.name || "Operater",
                rank: u.rank || "Vojnik",
                unit: u.unit || "TCS",
                role,
                roleLabel: u.roleLabel || ROLE_LABELS[role],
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

        socket.on("channel-created", (rawData) => {
            const chData = extractChannelPayload(rawData);
            if (!chData || !chData.id) return;
            const isPrivate = Boolean(chData.isPrivate);
            const resolvedPin = normalizePin(chData.pin, isPrivate);

            if (!state.channels[chData.id]) {
                state.channels[chData.id] = {
                    id: chData.id,
                    name: chData.name,
                    description: chData.description || "Operativni kanal • AES-256-GCM",
                    isPrivate,
                    pin: resolvedPin,
                    isDefault: false,
                    createdBy: chData.createdBy || null,
                    unread: 0,
                    messages: []
                };
            } else {
                state.channels[chData.id].name = chData.name || state.channels[chData.id].name;
                state.channels[chData.id].description = chData.description || state.channels[chData.id].description;
                state.channels[chData.id].isPrivate = isPrivate;
                state.channels[chData.id].pin = resolvedPin;
            }

            if (isPrivate && state.settings.requirePinOnEveryEntry) {
                state.unlockedChannels.delete(chData.id);
            }
            renderChannelsSidebar();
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
            ch.isPrivate = nextPrivate;
            ch.pin = nextPin;

            const pinChanged = nextPrivate && prevPin !== nextPin;
            if (!nextPrivate || pinChanged || state.settings.requirePinOnEveryEntry) {
                state.unlockedChannels.delete(ch.id);
            }

            if (ch.isPrivate && (pinChanged || state.settings.requirePinOnEveryEntry)) {
                if (state.operator && state.operator.joinedChannelId === ch.id && ch.createdBy !== state.operator.id) {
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
            const ch = state.channels[payload.channelId];
            if (!ch) return;

            const existingKeys = new Set(
                (ch.messages || []).map((m) => `${m.author}|${m.time}|${m.text}`)
            );

            const normalizedHistory = payload.messages
                .filter((m) => m && (m.text || m.file))
                .map((m) => {
                    const author = m.author || "Operater";
                    const cleanName = author.split(" ").slice(1).join(" ") || author;
                    const isOwn = Boolean(
                        state.operator &&
                        author === `${state.operator.rank} ${state.operator.name}`.trim()
                    );
                    if (m.file) {
                        registerSharedFile({
                            ...m.file,
                            sender: m.file.sender || author,
                            time: m.file.time || m.time || nowTimeShort(),
                            channelName: m.file.channelName || ch.name
                        });
                    }
                    return {
                        author,
                        initials: computeInitials(cleanName),
                        time: m.time || nowTimeShort(),
                        own: isOwn,
                        text: m.text || "",
                        file: m.file || null
                    };
                })
                .filter((m) => !existingKeys.has(`${m.author}|${m.time}|${m.text}`));

            if (normalizedHistory.length > 0) {
                ch.messages = [...normalizedHistory, ...(ch.messages || [])];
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

                state.directMessages[peerId].push({
                    author: `${msg.rank || ""} ${msg.name || "Operater"}`.trim(),
                    initials: computeInitials(msg.name || "OP"),
                    time: msg.time || nowTimeShort(),
                    own: false,
                    text: msg.text || "",
                    file: msg.file || null
                });

                if (msg.file) {
                    registerSharedFile({
                        ...msg.file,
                        sender: `${msg.rank || ""} ${msg.name || "Operater"}`.trim(),
                        time: msg.time || nowTimeShort(),
                        channelName: `Privatno (${msg.name || "Operater"})`
                    });
                }

                if (state.activeDmUserId !== peerId) {
                    state.unreadDms[peerId] = (state.unreadDms[peerId] || 0) + 1;
                }

                playBeepIfEnabled();
                renderChannelsSidebar();
                renderInspectorRoster();
                renderActiveChannel();
                return;
            }

            const chId = msg.channelId || MAIN_CHANNEL_ID;
            if (!state.channels[chId]) return;

            state.channels[chId].messages.push({
                author: `${msg.rank || ""} ${msg.name || "Operater"}`.trim(),
                initials: computeInitials(msg.name || "OP"),
                time: msg.time || nowTimeShort(),
                own: false,
                text: msg.text || "",
                file: msg.file || null
            });

            if (msg.file) {
                registerSharedFile({
                    ...msg.file,
                    sender: `${msg.rank || ""} ${msg.name || "Operater"}`.trim(),
                    time: msg.time || nowTimeShort(),
                    channelName: msg.file.channelName || state.channels[chId].name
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

    function renderChannelsSidebar() {
        const query = (document.getElementById("sidebarSearchInput")?.value || "").trim().toLowerCase();
        const channelsEl = document.getElementById("channelsList");
        if (!channelsEl) return;

        channelsEl.innerHTML = "";
        let totalUnread = 0;

        Object.values(state.channels)
            .filter((c) => (!query || c.name.toLowerCase().includes(query)) && (c.id === MAIN_CHANNEL_ID || hasChannelAccessByHierarchy(c)))
            .forEach((ch) => {
                totalUnread += ch.unread || 0;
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
                               <button type="button" class="tcc-ch-mini-btn edit-ch" title="Uredi / zaključaj kanal">✎</button>
                               <button type="button" class="tcc-ch-mini-btn del del-ch" title="Obriši kanal">✕</button>
                           </div>`
                        : (ch.unread > 0 ? `<span class="tcc-row-pill">${ch.unread}</span>` : ""));

                row.innerHTML = `
                    <div class="tcc-nav-row-left">
                        <span>${ch.isPrivate ? "🔒" : "#"}</span>
                        <span class="tcc-nav-row-name">${escapeHtml(ch.name)}</span>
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
                        if (!state.operator || state.operator.joinedChannelId !== ch.id) {
                            return;
                        }
                        state.activeDmUserId = null;
                        state.activeChannelId = ch.id;
                        state.targetChannelId = ch.id;
                        ch.unread = 0;
                        switchCenterView("channels");
                        applyRolePermissionsToUI();
                        renderChannelsSidebar();
                        renderActiveChannel();
                        renderInspectorRoster();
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
                                : `Dvoklik za privatni razgovor (${m.rank} ${m.name})`;

                            item.innerHTML = `
                                <span class="tcc-member-dot"></span>
                                <span class="tcc-member-name">${escapeHtml(m.name)}${isSelf ? " (vi)" : ""}</span>
                                ${unreadDm > 0
                                    ? `<span class="tcc-dm-unread-pill">${unreadDm}</span>`
                                    : `<span class="tcc-member-rank">${escapeHtml(m.rank)}</span>`
                                }
                            `;

                            if (!isSelf) {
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

                channelsEl.appendChild(block);
            });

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
        const returnMainBtn = document.getElementById("returnToMainChannelBtn");
        const composerForm = document.getElementById("composerForm");
        const container = document.getElementById("messagesContainer");
        if (!container) return;

        let messagesSource = [];

        if (closeDmBtn) {
            closeDmBtn.style.display = isDmMode && dmUser ? "inline-flex" : "none";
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
            composerForm.style.display = isPeekingMain ? "none" : "flex";
        }

        if (isDmMode && dmUser) {
            document.getElementById("channelHeading").textContent = `PRIVATNO: ${dmUser.rank.toUpperCase()} ${dmUser.name.toUpperCase()}`;
            document.getElementById("channelSubheading").textContent = `TACTICAL CHAT SYSTEM • Izravna poruka • ${dmUser.unit} • AES-256-GCM`;
            if (targetBadge) {
                targetBadge.className = "tcc-target-pill dm-target";
                targetBadge.textContent = `TCS • PRIVATNA PORUKA: ${dmUser.rank.toUpperCase()} ${dmUser.name.toUpperCase()}`;
            }
            messagesSource = state.directMessages[dmUser.id] || [];
        } else if (isPeekingMain && ch) {
            const currentCh = joinedId && state.channels[joinedId] ? state.channels[joinedId] : null;
            document.getElementById("channelHeading").textContent = `${ch.name.toUpperCase()} • PREGLED`;
            document.getElementById("channelSubheading").textContent = currentCh
                ? `Pregled glavnog chata (ostajete u kanalu "${currentCh.name}")`
                : "Pregled glavnog chata (bez ulaska u kanal)";
            if (targetBadge) {
                targetBadge.className = "tcc-target-pill";
                targetBadge.textContent = "TCS • PREGLED GLAVNOG OPERATIVNOG KANALA";
            }
            messagesSource = ch.messages || [];
        } else if (ch) {
            const participants = getParticipantsForChannel(ch);
            document.getElementById("channelHeading").textContent = ch.name.toUpperCase();
            document.getElementById("channelSubheading").textContent =
                `TACTICAL CHAT SYSTEM • ${ch.isDefault ? "ZAJEDNIČKI KANAL • " : ""}${ch.isPrivate ? "ZAKLJUČAN (PRIVATE) • " : ""}${ch.description} • ${participants.length} u kanalu`;

            if (targetBadge) {
                const isMainTarget = ch.id === MAIN_CHANNEL_ID;
                targetBadge.className = `tcc-target-pill ${isMainTarget ? "" : "custom-target"}`;
                targetBadge.textContent = isMainTarget
                    ? "TCS • AKTIVNI KANAL: GLAVNI OPERATIVNI KANAL"
                    : `TCS • AKTIVNI KANAL: ${ch.name.toUpperCase()}`;
            }
            messagesSource = ch.messages || [];
        } else {
            document.getElementById("channelHeading").textContent = "NISTE U KANALU • TACTICAL CHAT SYSTEM";
            document.getElementById("channelSubheading").textContent = "Dvokliknite kanal na lijevoj strani za ulazak i pregled razgovora.";
            if (targetBadge) {
                targetBadge.className = "tcc-target-pill";
                targetBadge.textContent = "TCS • NISTE U KANALU — DVOKLIKNITE KANAL LIJEVO";
            }
            container.innerHTML = `
                <div class="tcc-empty-state">
                    Trenutno niste ušli ni u jedan kanal unutar <strong>TACTICAL CHAT SYSTEMA</strong>.<br>
                    <strong>Dvokliknite željeni kanal na lijevoj strani</strong> za ulazak i prikaz razgovora (ili kliknite <strong>Glavni operativni kanal</strong> za pregled glavnog chata).
                </div>
            `;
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
            container.innerHTML = `
                <div class="tcc-empty-state">
                    ${filterQ
                        ? `Nema rezultata pretrage za "<strong>${escapeHtml(filterQ)}</strong>".`
                        : (isDmMode && dmUser
                            ? `Započnite privatni razgovor s operaterom <strong>${escapeHtml(dmUser.rank)} ${escapeHtml(dmUser.name)}</strong>.`
                            : `Nema poruka u kanalu <strong>${escapeHtml(ch?.name || "")}</strong>.`)
                    }
                </div>
            `;
            return;
        }

        visibleMessages.forEach((m) => {
            const row = document.createElement("div");
            row.className = `tcc-msg-row ${m.own ? "own" : ""}`;

            const attachmentHtml = m.file && m.file.url
                ? `<div class="tcc-attachment-card">
                       <div class="tcc-att-info">
                           <strong>${escapeHtml(m.file.name)}</strong>
                           <span>${escapeHtml(m.file.sizeLabel)}</span>
                       </div>
                       <a class="tcc-att-dl" href="${escapeHtml(m.file.url)}" download="${escapeHtml(m.file.name)}">⬇ Preuzmi</a>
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
    }

    document.getElementById("closeDmBtn")?.addEventListener("click", () => {
        closeDirectMessage();
    });

    document.getElementById("returnToMainChannelBtn")?.addEventListener("click", () => {
        if (state.peekMainChannel && state.operator?.joinedChannelId !== MAIN_CHANNEL_ID) {
            returnToJoinedChannelCenter();
        } else {
            showMainChannelCenter();
        }
    });

    function renderInspectorRoster() {
        const joinedId = state.operator?.joinedChannelId || null;
        const ch = joinedId ? state.channels[joinedId] : null;
        const networkUsers = getAllNetworkUsers();
        const sorted = sortUsersByRankDesc(networkUsers);

        const countEl = document.getElementById("inspRosterCount");
        if (countEl) countEl.textContent = String(sorted.length);

        const rosterEl = document.getElementById("inspRosterList");
        if (!rosterEl) return;
        rosterEl.innerHTML = "";

        sorted.forEach((u) => {
            const isSelf = state.operator && u.id === state.operator.id;
            const isDmActive = !isSelf && state.activeDmUserId === u.id;
            const unreadDmCount = !isSelf ? (state.unreadDms[u.id] || 0) : 0;
            const isInCurrentChannel = ch && u.joinedChannelId === ch.id;
            const statusLabel = isInCurrentChannel ? "U kanalu" : "Online";
            const statusClass = isInCurrentChannel ? "tcc-roster-status in-channel" : "tcc-roster-status";
            const roleShort = u.role === "admin" ? "ADM" : (u.role === "commander" ? "ZAP" : "");

            const row = document.createElement("div");
            row.className = `tcc-roster-row ${isSelf ? "is-self" : "clickable"} ${isDmActive ? "active-dm" : ""}`;
            row.title = isSelf
                ? "Desni klik za uređivanje vlastitog profila"
                : (isAdmin()
                    ? `Dvoklik za privatni razgovor • Desni klik za izbacivanje (${u.rank} ${u.name})`
                    : `Dvoklik za privatni razgovor (${u.rank} ${u.name})`);

            row.innerHTML = `
                <i class="tcc-online-dot"></i>
                <div class="tcc-roster-info">
                    <span class="tcc-roster-name">${escapeHtml(u.name)}${isSelf ? " (vi)" : ""}${roleShort ? ` [${roleShort}]` : ""}</span>
                    <span class="tcc-roster-rank">${escapeHtml(u.rank)} • ${escapeHtml(u.unit)}</span>
                </div>
                ${unreadDmCount > 0 ? `<span class="tcc-dm-unread-pill">${unreadDmCount}</span>` : `<span class="${statusClass}">${statusLabel}</span>`}
            `;

            if (isSelf) {
                row.addEventListener("contextmenu", (e) => {
                    e.preventDefault();
                    openEditProfileModal();
                });
            } else {
                row.addEventListener("dblclick", () => {
                    openDirectMessage(u.id);
                });

                if (isAdmin()) {
                    row.addEventListener("contextmenu", (e) => {
                        e.preventDefault();
                        if (confirm(`Želite li izbaciti korisnika ${u.rank} ${u.name} iz mreže?`)) {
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
        if (!Array.isArray(state.files) || state.files.length === 0) {
            el.innerHTML = `<div class="tcc-empty-state">Nema razmijenjenih datoteka u TACTICAL CHAT SYSTEM kanalima.</div>`;
            return;
        }
        el.innerHTML = state.files
            .map(
                (f) => `
                <div class="tcc-list-card">
                    <div>
                        <strong>${escapeHtml(f.name)}</strong>
                        <div style="font-size:0.72rem;color:var(--tcc-text-muted);">${escapeHtml(f.sizeLabel)} • Kanal: ${escapeHtml(f.channelName || "Glavni operativni kanal")} • Poslao: ${escapeHtml(f.sender)} (${escapeHtml(f.time)})</div>
                    </div>
                    ${f.url ? `<a class="tcc-att-dl" href="${escapeHtml(f.url)}" download="${escapeHtml(f.name)}">⬇ Preuzmi</a>` : `<span style="font-size:0.7rem;color:var(--tcc-text-muted);">Arhivirano</span>`}
                </div>
            `
            )
            .join("");
    }

    function renderLogView() {
        const el = document.getElementById("tacticalLogList");
        if (!el) return;
        if (state.logs.length === 0) {
            el.innerHTML = `<div class="tcc-empty-state">TCS zapisnik događaja je prazan.</div>`;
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

    function renderAll() {
        applyRolePermissionsToUI();
        renderChannelsSidebar();
        renderActiveChannel();
        renderInspectorRoster();
        renderFilesView();
        renderLogView();
    }

    function switchCenterView(viewKey) {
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
        } else if (viewKey === "files") {
            renderFilesView();
        } else if (viewKey === "log") {
            renderLogView();
        }

        const map = {
            channels: "viewChannels",
            files: "viewFiles",
            log: "viewLog"
        };

        document.querySelectorAll(".tcc-view").forEach((v) => v.classList.remove("active"));
        const target = document.getElementById(map[viewKey] || "viewChannels");
        if (target) target.classList.add("active");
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

    document.getElementById("openCreateChannelBtn")?.addEventListener("click", () => {
        if (!isCommanderOrAdmin()) {
            alert("Nemate ovlasti za kreiranje novih kanala.");
            return;
        }
        document.getElementById("editingChannelId").value = "";
        document.getElementById("channelModalTitle").textContent = "Novi operativni kanal";
        document.getElementById("channelModalSubmitBtn").textContent = "Otvori kanal";
        createChannelForm?.reset();
        const pinInput = ensurePinInputField(createChannelForm);
        if (pinInput) pinInput.value = DEFAULT_LOCKED_CHANNEL_PIN;
        syncChannelPinFieldVisibility();
        createChannelModal?.classList.add("active");
        document.getElementById("newChannelName")?.focus();
    });

    function openEditChannelModal(ch) {
        if (!canManageChannel(ch)) {
            alert("Nemate ovlasti za uređivanje ovog kanala.");
            return;
        }
        document.getElementById("editingChannelId").value = ch.id;
        document.getElementById("channelModalTitle").textContent = "Uredi kanal";
        document.getElementById("channelModalSubmitBtn").textContent = "Spremi promjene";
        document.getElementById("newChannelName").value = ch.name;
        document.getElementById("newChannelDesc").value = ch.description;
        document.getElementById("newChannelPrivate").checked = Boolean(ch.isPrivate);

        const pinInput = ensurePinInputField(createChannelForm);
        if (pinInput) {
            pinInput.value = ch.isPrivate ? normalizePin(ch.pin, true) : DEFAULT_LOCKED_CHANNEL_PIN;
        }
        syncChannelPinFieldVisibility();
        createChannelModal?.classList.add("active");
    }

    function deleteCustomChannel(chId) {
        const ch = state.channels[chId];
        if (!ch || ch.isDefault || !canManageChannel(ch)) {
            alert("Nemate ovlasti za brisanje ovog kanala.");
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
        const isPrivate = Boolean(document.getElementById("newChannelPrivate").checked);
        const pinInput = ensurePinInputField(createChannelForm);
        const requestedPin = isPrivate ? normalizePin(pinInput?.value, true) : "";

        if (editId && state.channels[editId]) {
            const existingCh = state.channels[editId];
            if (!canManageChannel(existingCh)) {
                alert("Nemate ovlasti za uređivanje ovog kanala.");
                return;
            }

            const prevPin = normalizePin(existingCh.pin, existingCh.isPrivate);
            const nextPin = isPrivate
                ? (canEditChannelPin(existingCh) ? requestedPin : prevPin)
                : "";

            existingCh.name = rawName;
            existingCh.description = desc;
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
                    isPrivate,
                    pin: nextPin
                });
            }

            addSystemLog(
                `[TCS] Ažuriran kanal "${rawName}" (${isPrivate ? `PRIVATE, PIN ažuriran` : "JAVNI"}).`
            );
        } else {
            const id = "ch-" + Date.now();
            state.channels[id] = {
                id,
                name: rawName,
                description: desc,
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
        document.getElementById("editProfileName").value = state.operator.name;
        document.getElementById("editProfileRank").value = state.operator.rank;
        document.getElementById("editProfileUnit").value = state.operator.unit;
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

        const name = document.getElementById("editProfileName").value.trim();
        const rank = document.getElementById("editProfileRank").value;
        const unit = document.getElementById("editProfileUnit").value.trim();
        if (!name || !rank || !unit) return;

        state.operator.name = name;
        state.operator.rank = rank;
        state.operator.unit = unit;
        state.operator.initials = computeInitials(name);
        state.operator.email = `${name.toLowerCase().replace(/\s+/g, ".")}@tcs.local`;

        state.onlineUsers = state.onlineUsers.map((u) =>
            u.id === state.operator.id ? { ...state.operator } : u
        );

        syncHeaderUserBadge();
        editProfileModal?.classList.remove("active");
        addSystemLog(`[TCS] Ažuriran profil operatera: ${rank} ${name} (${unit}).`);
        renderAll();
    });

    const messageInput = document.getElementById("messageInput");
    const charCountLabel = document.getElementById("charCountLabel");

    messageInput?.addEventListener("input", () => {
        if (charCountLabel) charCountLabel.textContent = `${messageInput.value.length}/1000`;
    });

    document.getElementById("composerForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const text = messageInput?.value.trim();
        if (!text || !state.operator) return;

        const msgObj = {
            author: `${state.operator.rank} ${state.operator.name}`.trim(),
            initials: state.operator.initials,
            time: nowTimeShort(),
            own: true,
            text
        };

        if (state.activeDmUserId) {
            const peerId = state.activeDmUserId;
            if (!state.directMessages[peerId]) state.directMessages[peerId] = [];
            state.directMessages[peerId].push(msgObj);

            if (socket && socket.connected) {
                socket.emit("chat-message", {
                    isPrivateDm: true,
                    toUserId: peerId,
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
                alert("Prvo dvoklikom uđite u kanal da biste poslali poruku.");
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
        if (!state.activeDmUserId && !state.operator?.joinedChannelId) {
            alert("Prvo dvoklikom uđite u kanal da biste priložili datoteku.");
            return;
        }
        hiddenFileInput?.click();
    });

    function readFileAsDataUrl(file) {
        return new Promise((resolve) => {
            if (!file || file.size > 5 * 1024 * 1024) {
                resolve(file ? URL.createObjectURL(file) : "");
                return;
            }
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : URL.createObjectURL(file));
            reader.onerror = () => resolve(URL.createObjectURL(file));
            reader.readAsDataURL(file);
        });
    }

    hiddenFileInput?.addEventListener("change", async () => {
        const file = hiddenFileInput.files?.[0];
        if (!file || !state.operator) return;

        const url = await readFileAsDataUrl(file);
        const sizeKb = Math.max(1, Math.round(file.size / 1024));
        const sizeLabel = sizeKb > 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`;
        const sender = `${state.operator.rank} ${state.operator.name}`.trim();
        const time = nowTimeShort();

        if (state.activeDmUserId) {
            const peerId = state.activeDmUserId;
            const dmUser = getDmUserById(peerId);
            const fileMeta = {
                name: file.name,
                sizeLabel: `${sizeLabel} • Kriptirano`,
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
            const joinedId = state.operator.joinedChannelId;
            const ch = joinedId ? state.channels[joinedId] : null;
            if (!ch) return;

            state.activeChannelId = ch.id;
            state.targetChannelId = ch.id;

            const fileMeta = {
                name: file.name,
                sizeLabel: `${sizeLabel} • Kriptirano`,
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
        messageInput.value = `[HITNO] ${messageInput.value}`.trim();
        if (charCountLabel) charCountLabel.textContent = `${messageInput.value.length}/1000`;
        messageInput.focus();
    });

    document.getElementById("insertSitrepBtn")?.addEventListener("click", () => {
        if (!messageInput) return;
        messageInput.value = "IZVJEŠĆE O STANJU: Veza stabilna • Ljudstvo na poziciji • Bez izvanrednih događaja.";
        if (charCountLabel) charCountLabel.textContent = `${messageInput.value.length}/1000`;
        messageInput.focus();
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
            alert("Nemate ovlasti za čišćenje poruka kanala.");
            return;
        }
        const joinedId = state.operator?.joinedChannelId;
        const ch = joinedId ? state.channels[joinedId] : null;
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
        document.body.classList.remove("tcc-dark");
        syncSettingsInputs();
        renderActiveChannel();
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
        document.body.classList.toggle("tcc-dark", wantsDark);

        settingsModal?.classList.remove("active");
        addSystemLog("[TCS] Spremljene postavke klijenta.");
        renderActiveChannel();
    });
});
```[cite: 2]

---

## Cijeli `server.js`

```javascript
const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { Server } = require("socket.io");

const DEFAULT_LOCKED_CHANNEL_PIN = "1234";

let Client = null;
try {
    ({ Client } = require("ldapts"));
} catch (_) {}

function resolveWritableStorageRoot() {
    if (process.env.TCS_DATA_DIR && String(process.env.TCS_DATA_DIR).trim()) {
        return path.join(String(process.env.TCS_DATA_DIR).trim(), "data");
    }
    const isPackagedAsar = __dirname.includes("app.asar") || Boolean(process.resourcesPath && __dirname.includes(process.resourcesPath));
    if (isPackagedAsar) {
        const baseAppData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
        return path.join(baseAppData, "tactical-chat-system-server", "data");
    }
    return path.join(__dirname, "..", "data");
}

function loadDotEnvFile() {
    const candidates = [
        process.env.TCS_DATA_DIR ? path.join(process.env.TCS_DATA_DIR, "login.env") : null,
        process.resourcesPath ? path.join(process.resourcesPath, "login.env") : null,
        path.join(__dirname, "..", "login.env")
    ].filter(Boolean);

    const envPath = candidates.find((p) => {
        try {
            return fs.existsSync(p) && fs.statSync(p).isFile();
        } catch (_) {
            return false;
        }
    });

    if (!envPath) return;

    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;

        const eqIndex = line.indexOf("=");
        if (eqIndex === -1) continue;

        const key = line.slice(0, eqIndex).trim();
        let val = line.slice(eqIndex + 1).trim();

        if (
            (val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))
        ) {
            val = val.slice(1, -1);
        }

        if (key && process.env[key] === undefined) {
            process.env[key] = val;
        }
    }
}

loadDotEnvFile();

let activeServerInfo = null;

const AUTH_MODE = String(process.env.AUTH_MODE || "local").trim().toLowerCase();

const ACCESS_PASSWORDS = {
    "ADMIN2026": "admin",
    "ZAPOVJEDNIK2026": "commander",
    "MORH2026": "operator"
};

const AD_CONFIG = {
    url: process.env.AD_LDAP_URL || "ldaps://192.168.100.10:636",
    baseDN: process.env.AD_BASE_DN || "DC=morh,DC=lan",
    domainSuffix: process.env.AD_DOMAIN || "morh.lan",
    netbiosDomain: process.env.AD_NETBIOS || "MORH",
    bindDN: process.env.AD_BIND_DN || "CN=tcc-bind,CN=Users,DC=morh,DC=lan",
    bindPassword: process.env.AD_BIND_PASSWORD || "PromijeniLozinku123!",
    tlsRejectUnauthorized: process.env.AD_TLS_REJECT_UNAUTHORIZED === "true",
    groups: {
        admin: process.env.AD_GROUP_ADMIN || "CN=TCC-Admins",
        commander: process.env.AD_GROUP_COMMANDER || "CN=TCC-Commanders",
        operator: process.env.AD_GROUP_OPERATOR || "CN=TCC-Operators"
    }
};

const ROLE_LABELS = {
    admin: "ADMINISTRATOR",
    commander: "ZAPOVJEDNIK",
    operator: "OPERATER"
};

const STORAGE_ROOT = resolveWritableStorageRoot();
const LOGS_DIR = path.join(STORAGE_ROOT, "logs");
const BACKUPS_DIR = path.join(STORAGE_ROOT, "backups");
const STATE_FILE_PATH = path.join(STORAGE_ROOT, "state-backup.json");

function ensureStorageDirs() {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
}

function getLocalLanIp() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === "IPv4" && !iface.internal) {
                return iface.address;
            }
        }
    }
    return "127.0.0.1";
}

function nowDateStamp() {
    const d = new Date();
    return [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, "0"),
        String(d.getDate()).padStart(2, "0")
    ].join("-");
}

function nowTime() {
    const d = new Date();
    return [d.getHours(), d.getMinutes(), d.getSeconds()]
        .map((n) => String(n).padStart(2, "0"))
        .join(":");
}

function cleanClientIp(rawIp) {
    if (!rawIp) return "127.0.0.1";
    return String(rawIp).replace(/^::ffff:/, "");
}

function normalizeServerPin(rawPin, isPrivate) {
    if (!isPrivate) return "";
    const cleaned = String(rawPin ?? "").trim();
    return cleaned || DEFAULT_LOCKED_CHANNEL_PIN;
}

function appendSystemLogFile(formattedLine) {
    try {
        ensureStorageDirs();
        const logFile = path.join(LOGS_DIR, `system-${nowDateStamp()}.log`);
        fs.appendFileSync(logFile, formattedLine + os.EOL, "utf8");
    } catch (err) {
        console.error("[BACKUP-LOG] Greška pri upisu sistemskog loga:", err.message);
    }
}

function appendChatMessageLog(record) {
    try {
        ensureStorageDirs();
        const jsonlFile = path.join(LOGS_DIR, `messages-${nowDateStamp()}.jsonl`);
        fs.appendFileSync(jsonlFile, JSON.stringify(record) + os.EOL, "utf8");

        const txtFile = path.join(LOGS_DIR, `messages-${nowDateStamp()}.txt`);
        const targetLabel = record.isPrivateDm
            ? `DM -> ${record.toUserId || "korisnik"}`
            : `#${record.channelId || "glavni-kanal"}`;
        const fileNote = record.file && record.file.name ? ` [DATOTEKA: ${record.file.name}]` : "";
        const line = `[${record.date} ${record.time}] [${targetLabel}] ${record.senderRank} ${record.senderName} (${record.senderIp}): ${record.text || ""}${fileNote}`;
        fs.appendFileSync(txtFile, line + os.EOL, "utf8");
    } catch (err) {
        console.error("[BACKUP-PORUKE] Greška pri upisu poruke u log:", err.message);
    }
}

function normalizeUserPrincipal(rawUsername) {
    const trimmed = String(rawUsername || "").trim();
    if (!trimmed) return "";

    if (trimmed.includes("\\")) {
        const parts = trimmed.split("\\");
        return `${parts[parts.length - 1]}@${AD_CONFIG.domainSuffix}`;
    }
    if (trimmed.includes("@")) {
        return trimmed;
    }
    return `${trimmed}@${AD_CONFIG.domainSuffix}`;
}

function escapeLdapFilter(val) {
    return String(val || "").replace(/([\\*()\/\0])/g, (ch) => "\\" + ch.charCodeAt(0).toString(16).padStart(2, "0"));
}

function mapGroupsToRole(memberOfList) {
    const groups = Array.isArray(memberOfList) ? memberOfList : (memberOfList ? [memberOfList] : []);
    const normalized = groups.map((g) => String(g).toLowerCase());

    if (normalized.some((dn) => dn.startsWith(AD_CONFIG.groups.admin.toLowerCase()))) {
        return "admin";
    }
    if (normalized.some((dn) => dn.startsWith(AD_CONFIG.groups.commander.toLowerCase()))) {
        return "commander";
    }
    return "operator";
}

async function authenticateAgainstSambaAd(usernameInput, password) {
    if (!Client) {
        throw new Error("Paket 'ldapts' nije instaliran.");
    }
    const cleanPass = String(password || "");
    if (!cleanPass.trim()) {
        throw new Error("Prazna lozinka.");
    }

    const upn = normalizeUserPrincipal(usernameInput);
    const samAccountName = upn.split("@")[0];

    const tlsOptions = AD_CONFIG.url.startsWith("ldaps://")
        ? { rejectUnauthorized: AD_CONFIG.tlsRejectUnauthorized }
        : undefined;

    const userClient = new Client({
        url: AD_CONFIG.url,
        tlsOptions
    });

    try {
        await userClient.bind(upn, cleanPass);
    } finally {
        await userClient.unbind().catch(() => {});
    }

    const lookupClient = new Client({
        url: AD_CONFIG.url,
        tlsOptions
    });

    let entry = null;
    try {
        await lookupClient.bind(AD_CONFIG.bindDN, AD_CONFIG.bindPassword);
        const safeSam = escapeLdapFilter(samAccountName);
        const { searchEntries } = await lookupClient.search(AD_CONFIG.baseDN, {
            scope: "sub",
            filter: `(&(objectClass=user)(sAMAccountName=${safeSam}))`,
            attributes: ["dn", "cn", "displayName", "memberOf", "department", "title"]
        });
        entry = searchEntries && searchEntries[0] ? searchEntries[0] : null;
    } finally {
        await lookupClient.unbind().catch(() => {});
    }

    const role = mapGroupsToRole(entry?.memberOf);

    return {
        upn,
        samAccountName,
        adDisplayName: entry?.displayName ? String(entry.displayName) : null,
        adDepartment: entry?.department ? String(entry.department) : null,
        role,
        roleLabel: ROLE_LABELS[role]
    };
}

function authenticateLocal(password) {
    const clean = String(password || "").trim();
    const role = ACCESS_PASSWORDS[clean] || null;
    if (!role) {
        throw new Error("Neispravna lokalna pristupna lozinka.");
    }
    return {
        upn: null,
        samAccountName: null,
        adDisplayName: null,
        adDepartment: null,
        role,
        roleLabel: ROLE_LABELS[role]
    };
}

function startServer(onLog, port = 3000) {
    if (activeServerInfo) return activeServerInfo;

    ensureStorageDirs();

    const lanIp = getLocalLanIp();
    const hostname = os.hostname();
    const startedAt = Date.now();
    const connectedUsers = new Map();
    const customChannels = new Map();
    const mainChannelMessages = [];
    let totalMessages = 0;

    function loadSavedState() {
        if (!fs.existsSync(STATE_FILE_PATH)) return;
        try {
            const raw = fs.readFileSync(STATE_FILE_PATH, "utf8").replace(/^\uFEFF/, "").trim();
            if (!raw) return;
            const parsed = JSON.parse(raw);

            if (Array.isArray(parsed.mainChannelMessages)) {
                mainChannelMessages.push(...parsed.mainChannelMessages);
            }
            if (Array.isArray(parsed.customChannels)) {
                parsed.customChannels.forEach((ch) => {
                    if (ch && ch.id && ch.id !== "glavni-kanal") {
                        const isPriv = Boolean(ch.isPrivate);
                        customChannels.set(ch.id, {
                            ...ch,
                            isPrivate: isPriv,
                            pin: normalizeServerPin(ch.pin, isPriv),
                            messages: Array.isArray(ch.messages) ? ch.messages : []
                        });
                    }
                });
            }
            if (typeof parsed.totalMessages === "number") {
                totalMessages = parsed.totalMessages;
            }
        } catch (err) {
            console.error("[BACKUP-LOAD] Neispravan state-backup.json, preimenovanje u .corrupt:", err.message);
            try {
                fs.renameSync(STATE_FILE_PATH, `${STATE_FILE_PATH}.${Date.now()}.corrupt`);
            } catch (_) {}
        }
    }

    function saveStateSnapshot(createArchiveCopy = false) {
        try {
            ensureStorageDirs();
            const payload = {
                savedAt: new Date().toISOString(),
                totalMessages,
                mainChannelMessages,
                customChannels: Array.from(customChannels.values())
            };
            const jsonText = JSON.stringify(payload, null, 2);
            const tempPath = STATE_FILE_PATH + ".tmp";

            fs.writeFileSync(tempPath, jsonText, "utf8");
            fs.renameSync(tempPath, STATE_FILE_PATH);

            if (createArchiveCopy) {
                const stamp = new Date().toISOString().replace(/[:.]/g, "-");
                const copyPath = path.join(BACKUPS_DIR, `snapshot-${stamp}.json`);
                fs.writeFileSync(copyPath, jsonText, "utf8");
            }
        } catch (err) {
            console.error("[BACKUP-SAVE] Greška pri spremanju stanja:", err.message);
        }
    }

    loadSavedState();

    const getStats = () => ({
        onlineCount: connectedUsers.size,
        channelsCount: 1 + customChannels.size,
        messagesCount: totalMessages,
        users: Array.from(connectedUsers.values())
    });

    const emitLog = (tag, message, level = "system", eventType = null) => {
        const timeStr = nowTime();
        const entry = {
            time: timeStr,
            tag,
            level,
            eventType,
            message,
            stats: getStats()
        };
        const line = `[${timeStr}] [${tag}] ${message}`;
        console.log(line);
        appendSystemLogFile(line);
        if (typeof onLog === "function") {
            onLog(entry);
        }
    };

    const app = express();
    const server = http.createServer(app);
    const io = new Server(server, {
        cors: {
            origin: "*",
            methods: ["GET", "POST"]
        }
    });

    app.use(express.static(path.join(__dirname, "..", "public")));

    function broadcastUsers() {
        io.emit("users-update", Array.from(connectedUsers.values()));
    }

    io.on("connection", (socket) => {
        const clientIp = cleanClientIp(socket.handshake.address);
        emitLog("MREŽA", `Novi klijent spojen s IP adrese ${clientIp} (ID: ${socket.id})`, "info", "connect");

        socket.on("register", async (userData) => {
            if (!userData || !userData.id) return;

            const loginIdentifier = userData.username || userData.name || "";

            try {
                const authResult = AUTH_MODE === "ldap"
                    ? await authenticateAgainstSambaAd(loginIdentifier, userData.password)
                    : authenticateLocal(userData.password);

                const user = {
                    id: userData.id,
                    name: userData.name || authResult.adDisplayName || authResult.samAccountName || "Operater",
                    rank: userData.rank || "Vojnik",
                    unit: userData.unit || authResult.adDepartment || "MORH",
                    adAccount: authResult.upn,
                    role: authResult.role,
                    roleLabel: authResult.roleLabel,
                    ip: clientIp,
                    joinedChannelId: userData.joinedChannelId ?? null,
                    joinedChannelName: null
                };

                connectedUsers.set(socket.id, user);
                socket.emit("auth-success", {
                    role: user.role,
                    roleLabel: user.roleLabel,
                    adAccount: user.adAccount
                });

                emitLog(
                    "PRIJAVA",
                    `${user.rank} ${user.name} (${user.unit}) [${user.roleLabel}] prijavljen (${AUTH_MODE.toUpperCase()}, IP: ${clientIp}).`,
                    "success",
                    "user-join"
                );

                customChannels.forEach((ch) => {
                    socket.emit("channel-created", ch);
                });

                if (mainChannelMessages.length > 0) {
                    socket.emit("history-sync", {
                        channelId: "glavni-kanal",
                        messages: mainChannelMessages.slice(-100)
                    });
                }

                broadcastUsers();
            } catch (err) {
                emitLog(
                    "SIGURNOST",
                    `Neuspješna prijava za "${loginIdentifier}" (IP: ${clientIp}): ${err.message}`,
                    "error"
                );
                socket.emit("auth-error", {
                    message: AUTH_MODE === "ldap"
                        ? "Neuspješna AD autentikacija. Provjerite korisnički račun i lozinku."
                        : "Neispravna pristupna lozinka."
                });
            }
        });

        socket.on("join-channel", (payload) => {
            if (!payload || !payload.channelId || !payload.user) return;
            const current = connectedUsers.get(socket.id);
            if (!current) return;

            const targetCh = customChannels.get(payload.channelId);
            if (targetCh && targetCh.isPrivate) {
                const expectedPin = normalizeServerPin(targetCh.pin, true);
                const providedPin = String(payload.pin ?? "").trim();
                if (providedPin !== expectedPin) {
                    emitLog("PIN", `Pogrešan PIN korisnika ${current.name} za PRIVATE kanal "${targetCh.name}".`, "warn");
                    socket.emit("permission-denied", { message: "Pogrešan PIN. Pokušajte ponovno." });
                    return;
                }
            }

            const chName =
                payload.channelId === "glavni-kanal"
                    ? "Glavni operativni kanal"
                    : (targetCh?.name || payload.channelId);

            current.joinedChannelId = payload.channelId;
            current.joinedChannelName = chName;
            connectedUsers.set(socket.id, current);

            io.emit("channel-member-joined", {
                channelId: payload.channelId,
                user: {
                    ...current,
                    joinedChannelId: payload.channelId
                }
            });

            if (payload.channelId !== "glavni-kanal" && targetCh && Array.isArray(targetCh.messages) && targetCh.messages.length > 0) {
                socket.emit("history-sync", {
                    channelId: targetCh.id,
                    messages: targetCh.messages.slice(-100)
                });
            }

            emitLog(
                "KANAL",
                `${current.rank} ${current.name} ušao u kanal "${chName}".`,
                "channel",
                "channel-join"
            );
            broadcastUsers();
        });

        socket.on("create-channel", (chData) => {
            if (!chData || !chData.id) return;
            const current = connectedUsers.get(socket.id);
            if (!current || (current.role !== "admin" && current.role !== "commander")) {
                emitLog("SIGURNOST", `Odbijeno kreiranje kanala (${current?.name || socket.id} nema ovlasti).`, "warn");
                socket.emit("permission-denied", { message: "Nemate ovlasti za kreiranje kanala." });
                return;
            }

            const isPrivate = Boolean(chData.isPrivate);
            const channelRecord = {
                ...chData,
                isPrivate,
                pin: normalizeServerPin(chData.pin, isPrivate),
                createdBy: current.id,
                messages: []
            };
            customChannels.set(chData.id, channelRecord);
            saveStateSnapshot(false);

            io.emit("channel-created", channelRecord);
            emitLog(
                "KANAL",
                `${current.name} kreirao kanal: "${chData.name}"${isPrivate ? " (PRIVATE)" : ""}.`,
                "channel",
                "channel-create"
            );
        });

        socket.on("update-channel", (chData) => {
            const targetId = chData?.id || chData?.channelId;
            if (!targetId) return;
            const current = connectedUsers.get(socket.id);
            const existing = customChannels.get(targetId);
            if (!current || !existing) return;

            const canEdit =
                current.role === "admin" ||
                (current.role === "commander" && (!existing.createdBy || existing.createdBy === current.id));

            if (!canEdit) {
                emitLog("SIGURNOST", `Odbijeno uređivanje kanala "${existing.name}" (${current.name} nema ovlasti).`, "warn");
                socket.emit("permission-denied", { message: "Nemate ovlasti za uređivanje ovog kanala." });
                return;
            }

            const prevPin = normalizeServerPin(existing.pin, existing.isPrivate);
            const nextPrivate = Boolean(chData.isPrivate);
            const nextPin = normalizeServerPin(chData.pin !== undefined ? chData.pin : prevPin, nextPrivate);
            const pinChanged = nextPrivate && prevPin !== nextPin;

            const updated = {
                ...existing,
                id: targetId,
                name: chData.name || existing.name,
                description: chData.description || existing.description,
                isPrivate: nextPrivate,
                pin: nextPin
            };

            customChannels.set(targetId, updated);

            if (pinChanged) {
                let changedUsers = false;
                for (const [sockId, u] of connectedUsers.entries()) {
                    if (u.joinedChannelId === updated.id && u.id !== current.id) {
                        u.joinedChannelId = null;
                        u.joinedChannelName = null;
                        connectedUsers.set(sockId, u);
                        changedUsers = true;
                    }
                }
                if (changedUsers) broadcastUsers();
            }

            saveStateSnapshot(false);
            io.emit("channel-updated", updated);
            emitLog(
                "KANAL",
                `${current.name} ažurirao kanal "${updated.name}" (${updated.isPrivate ? "PRIVATE" : "JAVNI"}).`,
                "channel"
            );
        });

        socket.on("delete-channel", (payload) => {
            const targetId = payload?.channelId || payload?.id;
            if (!targetId) return;
            const current = connectedUsers.get(socket.id);
            const ch = customChannels.get(targetId);
            if (!current || !ch) return;

            const canDelete =
                current.role === "admin" ||
                (current.role === "commander" && (!ch.createdBy || ch.createdBy === current.id));

            if (!canDelete) {
                emitLog("SIGURNOST", `Odbijeno brisanje kanala "${ch.name}" (${current.name} nema ovlasti).`, "warn");
                socket.emit("permission-denied", { message: "Nemate ovlasti za brisanje ovog kanala." });
                return;
            }

            for (const [sockId, u] of connectedUsers.entries()) {
                if (u.joinedChannelId === targetId) {
                    u.joinedChannelId = null;
                    u.joinedChannelName = null;
                    connectedUsers.set(sockId, u);
                }
            }

            customChannels.delete(targetId);
            saveStateSnapshot(false);
            io.emit("channel-deleted", { channelId: targetId });
            broadcastUsers();
            emitLog("KANAL", `${current.name} obrisao kanal "${ch.name}".`, "warn");
        });

        socket.on("kick-user", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current || current.role !== "admin") {
                socket.emit("permission-denied", { message: "Samo administrator može izbaciti korisnika." });
                return;
            }

            for (const [targetSocketId, targetUser] of connectedUsers.entries()) {
                if (targetUser.id === payload?.targetUserId) {
                    io.to(targetSocketId).emit("kicked", {
                        reason: `Administrator ${current.name} vas je odspojio iz mreže.`
                    });
                    emitLog("SIGURNOST", `Administrator ${current.name} izbacio korisnika ${targetUser.name}.`, "warn");
                    break;
                }
            }
        });

        socket.on("chat-message", (msg) => {
            if (!msg) return;
            const current = connectedUsers.get(socket.id);
            if (!current) return;

            totalMessages += 1;
            socket.broadcast.emit("chat-message", msg);

            const storedMsg = {
                author: `${current.rank} ${current.name}`.trim(),
                time: msg.time || nowTime(),
                text: msg.text || "",
                file: msg.file || null
            };

            appendChatMessageLog({
                date: nowDateStamp(),
                time: storedMsg.time,
                isPrivateDm: Boolean(msg.isPrivateDm),
                toUserId: msg.toUserId || null,
                channelId: msg.channelId || "glavni-kanal",
                senderName: current.name,
                senderRank: current.rank,
                senderIp: clientIp,
                text: storedMsg.text,
                file: storedMsg.file
            });

            if (msg.isPrivateDm) {
                emitLog("PORUKA", `[PRIVATNO] ${current.rank} ${current.name} → korisnik`, "message", "chat");
            } else {
                const targetChId = msg.channelId || "glavni-kanal";
                const chName =
                    targetChId === "glavni-kanal"
                        ? "Glavni operativni kanal"
                        : (customChannels.get(targetChId)?.name || targetChId);

                if (targetChId === "glavni-kanal") {
                    mainChannelMessages.push(storedMsg);
                } else if (customChannels.has(targetChId)) {
                    const ch = customChannels.get(targetChId);
                    ch.messages = Array.isArray(ch.messages) ? ch.messages : [];
                    ch.messages.push(storedMsg);
                }

                saveStateSnapshot(false);
                emitLog("PORUKA", `${current.rank} ${current.name} → ${chName}`, "message", "chat");
            }
        });

        socket.on("disconnect", () => {
            const leftUser = connectedUsers.get(socket.id);
            if (leftUser) {
                connectedUsers.delete(socket.id);
                emitLog(
                    "ODJAVA",
                    `${leftUser.rank} ${leftUser.name} (${leftUser.unit}) odspojen iz mreže.`,
                    "warn",
                    "user-leave"
                );
                broadcastUsers();
            } else {
                emitLog("MREŽA", `Klijent odspojen (ID: ${socket.id})`, "warn", "disconnect");
            }
        });
    });

    const backupInterval = setInterval(() => {
        saveStateSnapshot(true);
    }, 5 * 60 * 1000);
    backupInterval.unref();

    server.on("error", (err) => {
        if (err.code === "EADDRINUSE") {
            emitLog("SISTEM", `Port ${port} je već zauzet — poslužitelj već radi.`, "warn");
        } else {
            emitLog("GREŠKA", err.message, "error");
        }
    });

    server.listen(port, "0.0.0.0", () => {
        emitLog(
            "SISTEM",
            `Glavni poslužitelj aktivan na http://${lanIp}:${port} (${hostname}) [AUTH_MODE=${AUTH_MODE}]`,
            "system"
        );
        saveStateSnapshot(false);
    });

    activeServerInfo = { ip: lanIp, port, hostname, startedAt };
    return activeServerInfo;
}

module.exports = { startServer, getLocalLanIp };
```[cite: 5]