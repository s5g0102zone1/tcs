const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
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
    const sessionTokens = new Map();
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
        },
        transports: ["websocket", "polling"],
        pingInterval: 10000,
        pingTimeout: 5000
    });

    app.use(express.static(path.join(__dirname, "..", "public")));

    function removeDuplicateUserSockets(userId, keepSocketId) {
        if (!userId) return;
        for (const [sockId, existing] of connectedUsers.entries()) {
            if (sockId !== keepSocketId && existing.id === userId) {
                connectedUsers.delete(sockId);
            }
        }
    }

    function buildSyncSnapshot() {
        return {
            users: Array.from(connectedUsers.values()),
            channels: Array.from(customChannels.values()),
            mainMessages: mainChannelMessages.slice(-100)
        };
    }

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

                const sessionToken = crypto.randomBytes(24).toString("hex");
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

                removeDuplicateUserSockets(user.id, socket.id);
                connectedUsers.set(socket.id, user);
                sessionTokens.set(sessionToken, {
                    ...user,
                    token: sessionToken
                });

                const snapshot = buildSyncSnapshot();
                socket.emit("auth-success", {
                    role: user.role,
                    roleLabel: user.roleLabel,
                    adAccount: user.adAccount,
                    sessionToken,
                    users: snapshot.users,
                    channels: snapshot.channels,
                    mainMessages: snapshot.mainMessages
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

        socket.on("resume-session", (payload) => {
            const token = String(payload?.sessionToken || "").trim();
            const saved = token ? sessionTokens.get(token) : null;
            if (!saved) {
                socket.emit("session-expired", { message: "Sesija je istekla. Molimo ponovno se prijavite." });
                return;
            }

            const requestedChId = payload?.joinedChannelId ?? saved.joinedChannelId ?? null;
            const validCh =
                requestedChId && (requestedChId === "glavni-kanal" || customChannels.has(requestedChId))
                    ? requestedChId
                    : null;
            const validChName =
                validCh === "glavni-kanal"
                    ? "Glavni operativni kanal"
                    : (validCh ? customChannels.get(validCh)?.name || validCh : null);

            const resumedUser = {
                id: saved.id,
                name: payload?.name || saved.name,
                rank: payload?.rank || saved.rank,
                unit: payload?.unit || saved.unit,
                adAccount: saved.adAccount,
                role: saved.role,
                roleLabel: saved.roleLabel,
                ip: clientIp,
                joinedChannelId: validCh,
                joinedChannelName: validChName
            };

            removeDuplicateUserSockets(resumedUser.id, socket.id);
            connectedUsers.set(socket.id, resumedUser);
            sessionTokens.set(token, { ...resumedUser, token });

            const snapshot = buildSyncSnapshot();
            socket.emit("session-resumed", {
                joinedChannelId: validCh,
                users: snapshot.users,
                channels: snapshot.channels,
                mainMessages: snapshot.mainMessages
            });

            broadcastUsers();
        });

        socket.on("request-sync", () => {
            if (!connectedUsers.has(socket.id)) return;
            const snapshot = buildSyncSnapshot();
            socket.emit("sync-state", snapshot);
            socket.emit("users-update", snapshot.users);
        });

        socket.on("update-profile", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current || !payload) return;
            if (payload.name && String(payload.name).trim()) {
                current.name = String(payload.name).trim();
            }
            if (payload.rank && String(payload.rank).trim()) {
                current.rank = String(payload.rank).trim();
            }
            if (payload.unit && String(payload.unit).trim()) {
                current.unit = String(payload.unit).trim();
            }
            connectedUsers.set(socket.id, current);
            for (const [tok, sess] of sessionTokens.entries()) {
                if (sess.id === current.id) {
                    sessionTokens.set(tok, { ...sess, name: current.name, rank: current.rank, unit: current.unit });
                }
            }
            broadcastUsers();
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
            for (const [tok, sess] of sessionTokens.entries()) {
                if (sess.id === current.id) {
                    sessionTokens.set(tok, { ...sess, joinedChannelId: payload.channelId, joinedChannelName: chName });
                }
            }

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

        socket.on("leave-channel", () => {
            const current = connectedUsers.get(socket.id);
            if (!current || !current.joinedChannelId) return;

            const prevChId = current.joinedChannelId;
            const prevChName =
                current.joinedChannelName ||
                (prevChId === "glavni-kanal"
                    ? "Glavni operativni kanal"
                    : customChannels.get(prevChId)?.name || prevChId);

            current.joinedChannelId = null;
            current.joinedChannelName = null;
            connectedUsers.set(socket.id, current);

            for (const [tok, sess] of sessionTokens.entries()) {
                if (sess.id === current.id) {
                    sessionTokens.set(tok, { ...sess, joinedChannelId: null, joinedChannelName: null });
                }
            }

            emitLog(
                "KANAL",
                `${current.rank} ${current.name} napustio kanal "${prevChName}".`,
                "channel",
                "channel-leave"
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