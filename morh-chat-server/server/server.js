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
    "ADMIN2026":      { role: "admin",     side: "excon" },
    "ZAPOVJEDNIK2026":{ role: "commander", side: "blue" },
    "ZAP-PLAVI2026":  { role: "commander", side: "blue" },
    "MORH2026":       { role: "operator",  side: "blue" },
    "PLAVI2026":      { role: "operator",  side: "blue" },
    "ZAP-CRVENI2026": { role: "commander", side: "red" },
    "CRVENI2026":     { role: "operator",  side: "red" }
};

const SIDE_LABELS = {
    blue: "PLAVI",
    red: "CRVENI",
    excon: "EXCON / NADZOR",
    all: "SVE STRANE"
};

function normalizeSide(rawSide, fallback = "blue") {
    const val = String(rawSide || "").trim().toLowerCase();
    if (val === "blue" || val === "plavi" || val === "bluefor") return "blue";
    if (val === "red" || val === "crveni" || val === "opfor") return "red";
    if (val === "excon" || val === "nadzor" || val === "admin") return "excon";
    if (val === "all" || val === "svi") return "all";
    return fallback;
}

function canUserSeeSide(user, itemSide) {
    if (!user) return false;
    if (user.side === "excon") return true;
    const norm = normalizeSide(itemSide, "blue");
    if (norm === "all") return true;
    return user.side === norm;
}

function canUserSeeUser(viewer, other) {
    if (!viewer || !other) return false;
    if (viewer.side === "excon") return true;
    if (other.side === "excon") return true;
    return viewer.side === other.side;
}

function resolveSideForCreator(creator, requestedSide, exconDefault = "all") {
    if (!creator) return "blue";
    if (creator.side === "excon") {
        const req = normalizeSide(requestedSide, exconDefault);
        return req === "excon" ? exconDefault : req;
    }
    return creator.side === "red" ? "red" : "blue";
}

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
const UPLOADS_DIR = path.join(STORAGE_ROOT, "uploads");
const STATE_FILE_PATH = path.join(STORAGE_ROOT, "state-backup.json");
const SESSIONS_FILE_PATH = path.join(STORAGE_ROOT, "sessions.json");
const MAX_SNAPSHOTS = 200;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const HISTORY_SYNC_LIMIT = 250;

let activeShutdownFn = null;
let activeEmergencySaveFn = null;

function ensureStorageDirs() {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function writeFileAtomic(filePath, content, encoding = "utf8") {
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, content, encoding);
    fs.renameSync(tempPath, filePath);
}

function sanitizeUploadFileName(rawName) {
    const base = path.basename(String(rawName || "datoteka.bin")).trim();
    const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").replace(/\s+/g, " ");
    return (cleaned || "datoteka.bin").slice(0, 140);
}

function saveBufferToUploads(buffer, originalName) {
    ensureStorageDirs();
    const safeName = sanitizeUploadFileName(originalName);
    const uniquePrefix = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const storedName = `${uniquePrefix}-${safeName}`;
    const fullPath = path.join(UPLOADS_DIR, storedName);
    writeFileAtomic(fullPath, buffer, null);
    return {
        name: safeName,
        storedName,
        size: buffer.length,
        url: `/uploads/${encodeURIComponent(storedName)}`
    };
}

function externalizeFileAttachment(fileMeta) {
    if (!fileMeta || typeof fileMeta !== "object") return null;
    const clone = { ...fileMeta };
    if (typeof clone.url === "string") {
        if (clone.url.startsWith("data:")) {
            const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(clone.url);
            if (match) {
                try {
                    const isB64 = Boolean(match[2]);
                    const buf = isB64
                        ? Buffer.from(match[3], "base64")
                        : Buffer.from(decodeURIComponent(match[3]), "utf8");
                    if (buf.length <= MAX_UPLOAD_BYTES) {
                        const saved = saveBufferToUploads(buf, clone.name || "privitak.bin");
                        clone.url = saved.url;
                        clone.storedName = saved.storedName;
                        clone.sizeBytes = saved.size;
                    }
                } catch (err) {
                    console.error("[UPLOAD-CONVERT] Neuspjela konverzija base64 privitka:", err.message);
                }
            }
        } else if (clone.url.startsWith("blob:")) {
            clone.url = "";
        }
    }
    return clone;
}

function getUserKey(u) {
    if (!u) return "";
    if (typeof u === "string") return u.trim().toLowerCase();
    return String(u.adAccount || u.username || u.name || u.id || "").trim().toLowerCase();
}

function makeDmPairKey(keyA, keyB) {
    return [String(keyA || "").trim().toLowerCase(), String(keyB || "").trim().toLowerCase()]
        .sort()
        .join("::");
}

function pruneOldSnapshots() {
    try {
        if (!fs.existsSync(BACKUPS_DIR)) return;
        const files = fs
            .readdirSync(BACKUPS_DIR)
            .filter((f) => f.startsWith("snapshot-") && f.endsWith(".json"))
            .sort();
        if (files.length <= MAX_SNAPSHOTS) return;
        const toDelete = files.slice(0, files.length - MAX_SNAPSHOTS);
        for (const f of toDelete) {
            try {
                fs.unlinkSync(path.join(BACKUPS_DIR, f));
            } catch (_) {}
        }
    } catch (err) {
        console.error("[BACKUP-PRUNE] Greška pri čišćenju starih snapshotova:", err.message);
    }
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

function mapGroupsToRoleAndSide(memberOfList) {
    const groups = Array.isArray(memberOfList) ? memberOfList : (memberOfList ? [memberOfList] : []);
    const normalized = groups.map((g) => String(g).toLowerCase());

    let role = "operator";
    if (normalized.some((dn) => dn.startsWith(AD_CONFIG.groups.admin.toLowerCase()))) {
        role = "admin";
    } else if (normalized.some((dn) => dn.startsWith(AD_CONFIG.groups.commander.toLowerCase()))) {
        role = "commander";
    }

    let side = "blue";
    if (role === "admin" || normalized.some((dn) => dn.includes("excon"))) {
        side = "excon";
    } else if (normalized.some((dn) => dn.includes("tcc-red") || dn.includes("crveni") || dn.includes("opfor"))) {
        side = "red";
    }
    return { role, side };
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

    const { role, side } = mapGroupsToRoleAndSide(entry?.memberOf);

    return {
        upn,
        samAccountName,
        adDisplayName: entry?.displayName ? String(entry.displayName) : null,
        adDepartment: entry?.department ? String(entry.department) : null,
        role,
        roleLabel: ROLE_LABELS[role],
        side,
        sideLabel: SIDE_LABELS[side] || "PLAVI"
    };
}

function authenticateLocal(password) {
    const clean = String(password || "").trim();
    const entry = ACCESS_PASSWORDS[clean] || null;
    if (!entry) {
        throw new Error("Neispravna lokalna pristupna lozinka.");
    }
    const role = typeof entry === "string" ? entry : entry.role;
    const side = typeof entry === "string" ? (role === "admin" ? "excon" : "blue") : entry.side;
    return {
        upn: null,
        samAccountName: null,
        adDisplayName: null,
        adDepartment: null,
        role,
        roleLabel: ROLE_LABELS[role],
        side,
        sideLabel: SIDE_LABELS[side] || "PLAVI"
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
    const directMessages = {};
    const sharedFiles = [];
    const orders = [];
    const boardTasks = [];
    let totalMessages = 0;
    const startupRecoveryNotices = [];

    function registerServerSharedFile(fileMeta) {
        if (!fileMeta || !fileMeta.name) return;
        const exists = sharedFiles.some(
            (item) =>
                item.name === fileMeta.name &&
                item.sender === fileMeta.sender &&
                item.time === fileMeta.time &&
                (item.channelName || "") === (fileMeta.channelName || "")
        );
        if (!exists) {
            sharedFiles.unshift(fileMeta);
            if (sharedFiles.length > 200) {
                sharedFiles.length = 200;
            }
        }
    }

    function loadSavedSessions() {
        if (!fs.existsSync(SESSIONS_FILE_PATH)) return;
        try {
            const raw = fs.readFileSync(SESSIONS_FILE_PATH, "utf8").replace(/^\uFEFF/, "").trim();
            if (!raw) return;
            const parsed = JSON.parse(raw);
            const now = Date.now();
            if (Array.isArray(parsed)) {
                parsed.forEach((sess) => {
                    if (sess && sess.token && (!sess.expiresAt || sess.expiresAt > now)) {
                        sessionTokens.set(sess.token, sess);
                    }
                });
            }
        } catch (err) {
            console.error("[SESSIONS-LOAD] Greška pri učitavanju sessions.json:", err.message);
        }
    }

    function saveSessions() {
        try {
            ensureStorageDirs();
            const now = Date.now();
            const valid = [];
            for (const [tok, sess] of sessionTokens.entries()) {
                if (sess.expiresAt && sess.expiresAt <= now) {
                    sessionTokens.delete(tok);
                    continue;
                }
                valid.push(sess);
            }
            writeFileAtomic(SESSIONS_FILE_PATH, JSON.stringify(valid, null, 2), "utf8");
        } catch (err) {
            console.error("[SESSIONS-SAVE] Greška pri spremanju sessions.json:", err.message);
        }
    }

    function applyParsedState(parsed) {
        if (!parsed || typeof parsed !== "object") return false;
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
        if (parsed.directMessages && typeof parsed.directMessages === "object") {
            Object.entries(parsed.directMessages).forEach(([pairKey, list]) => {
                if (pairKey && Array.isArray(list)) {
                    directMessages[pairKey] = list.slice(-200);
                }
            });
        }
        if (Array.isArray(parsed.sharedFiles)) {
            parsed.sharedFiles.slice(0, 200).forEach((f) => {
                if (f && f.name) sharedFiles.push(f);
            });
        }
        if (Array.isArray(parsed.orders)) {
            parsed.orders.slice(0, 100).forEach((o) => {
                if (o && o.id && o.title) {
                    orders.push({
                        ...o,
                        acks: Array.isArray(o.acks) ? o.acks : []
                    });
                }
            });
        }
        if (Array.isArray(parsed.boardTasks)) {
            parsed.boardTasks.slice(0, 150).forEach((t) => {
                if (t && t.id && t.title) boardTasks.push(t);
            });
        }
        if (typeof parsed.totalMessages === "number") {
            totalMessages = parsed.totalMessages;
        }
        return true;
    }

    function replayRecentMessageLogs(savedAtIso) {
        let replayedCount = 0;
        const savedAtMs = savedAtIso ? Date.parse(savedAtIso) : 0;
        const today = new Date();
        const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
        const dateStamps = [yesterday, today].map((d) =>
            [
                d.getFullYear(),
                String(d.getMonth() + 1).padStart(2, "0"),
                String(d.getDate()).padStart(2, "0")
            ].join("-")
        );

        for (const stamp of dateStamps) {
            const jsonlPath = path.join(LOGS_DIR, `messages-${stamp}.jsonl`);
            if (!fs.existsSync(jsonlPath)) continue;
            try {
                const lines = fs.readFileSync(jsonlPath, "utf8").split(/\r?\n/);
                for (const line of lines) {
                    const trimmed = line.trim();
                    if (!trimmed) continue;
                    let rec;
                    try {
                        rec = JSON.parse(trimmed);
                    } catch (_) {
                        continue;
                    }
                    if (!rec || (!rec.text && !rec.file)) continue;
                    const recMs = rec.savedAt ? Date.parse(rec.savedAt) : 0;
                    if (savedAtMs && recMs && recMs <= savedAtMs) continue;

                    const storedMsg = {
                        author: `${rec.senderRank || ""} ${rec.senderName || "Operater"}`.trim(),
                        time: rec.time || "00:00",
                        text: rec.text || "",
                        side: rec.side || "blue",
                        file: rec.file || null
                    };
                    const key = `${storedMsg.author}|${storedMsg.time}|${storedMsg.text}`;

                    if (rec.isPrivateDm && rec.dmPairKey) {
                        if (!directMessages[rec.dmPairKey]) directMessages[rec.dmPairKey] = [];
                        const exists = directMessages[rec.dmPairKey].some(
                            (m) => `${m.author}|${m.time}|${m.text}` === key
                        );
                        if (!exists) {
                            directMessages[rec.dmPairKey].push(storedMsg);
                            replayedCount += 1;
                        }
                    } else if (!rec.isPrivateDm) {
                        const targetChId = rec.channelId || "glavni-kanal";
                        const targetList =
                            targetChId === "glavni-kanal"
                                ? mainChannelMessages
                                : customChannels.get(targetChId)?.messages;
                        if (Array.isArray(targetList)) {
                            const exists = targetList.some(
                                (m) => `${m.author}|${m.time}|${m.text}` === key
                            );
                            if (!exists) {
                                targetList.push(storedMsg);
                                replayedCount += 1;
                            }
                        }
                    }
                    if (storedMsg.file) {
                        registerServerSharedFile({
                            ...storedMsg.file,
                            sender: storedMsg.file.sender || storedMsg.author,
                            time: storedMsg.file.time || storedMsg.time
                        });
                    }
                }
            } catch (err) {
                console.error("[BACKUP-WAL] Greška pri čitanju dnevnika:", err.message);
            }
        }
        return replayedCount;
    }

    function loadSavedState() {
        let loaded = false;
        let lastSavedAt = null;
        let recoveredFromCorrupt = false;

        if (fs.existsSync(STATE_FILE_PATH)) {
            try {
                const raw = fs.readFileSync(STATE_FILE_PATH, "utf8").replace(/^\uFEFF/, "").trim();
                if (raw) {
                    const parsed = JSON.parse(raw);
                    loaded = applyParsedState(parsed);
                    lastSavedAt = parsed.savedAt || null;
                }
            } catch (err) {
                recoveredFromCorrupt = true;
                console.error("[BACKUP-LOAD] Neispravan state-backup.json, preimenovanje u .corrupt:", err.message);
                try {
                    fs.renameSync(STATE_FILE_PATH, `${STATE_FILE_PATH}.${Date.now()}.corrupt`);
                } catch (_) {}
            }
        }

        if (!loaded && fs.existsSync(BACKUPS_DIR)) {
            const snapshots = fs
                .readdirSync(BACKUPS_DIR)
                .filter((f) => f.startsWith("snapshot-") && f.endsWith(".json"))
                .sort()
                .reverse();

            for (const snapName of snapshots) {
                try {
                    const snapPath = path.join(BACKUPS_DIR, snapName);
                    const raw = fs.readFileSync(snapPath, "utf8").replace(/^\uFEFF/, "").trim();
                    if (!raw) continue;
                    const parsed = JSON.parse(raw);
                    if (applyParsedState(parsed)) {
                        loaded = true;
                        lastSavedAt = parsed.savedAt || null;
                        startupRecoveryNotices.push(
                            `Automatski oporavak stanja iz pričuvnog snapshota "${snapName}".`
                        );
                        break;
                    }
                } catch (_) {}
            }
        }

        const replayed = replayRecentMessageLogs(lastSavedAt);
        if (replayed > 0) {
            totalMessages = Math.max(totalMessages, totalMessages + replayed);
            startupRecoveryNotices.push(
                `Oporavljeno dodatnih ${replayed} poruka iz dnevnog JSONL zapisa (WAL replay).`
            );
        }

        if (recoveredFromCorrupt || replayed > 0) {
            saveStateSnapshot(false);
        }
    }

    function saveStateSnapshot(createArchiveCopy = false) {
        try {
            ensureStorageDirs();
            const payload = {
                savedAt: new Date().toISOString(),
                totalMessages,
                mainChannelMessages,
                customChannels: Array.from(customChannels.values()),
                directMessages,
                sharedFiles,
                orders,
                boardTasks
            };
            const jsonText = JSON.stringify(payload, null, 2);
            writeFileAtomic(STATE_FILE_PATH, jsonText, "utf8");

            if (createArchiveCopy) {
                const stamp = new Date().toISOString().replace(/[:.]/g, "-");
                const copyPath = path.join(BACKUPS_DIR, `snapshot-${stamp}.json`);
                writeFileAtomic(copyPath, jsonText, "utf8");
                pruneOldSnapshots();
            }
        } catch (err) {
            console.error("[BACKUP-SAVE] Greška pri spremanju stanja:", err.message);
        }
    }

    loadSavedState();
    loadSavedSessions();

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

    app.use((req, res, next) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-file-name");
        if (req.method === "OPTIONS") {
            return res.sendStatus(204);
        }
        next();
    });

    app.use(express.static(path.join(__dirname, "..", "public")));

    app.get("/api/health", (_req, res) => {
        let snapshotsCount = 0;
        let uploadsCount = 0;
        try {
            if (fs.existsSync(BACKUPS_DIR)) {
                snapshotsCount = fs.readdirSync(BACKUPS_DIR).filter((f) => f.startsWith("snapshot-")).length;
            }
            if (fs.existsSync(UPLOADS_DIR)) {
                uploadsCount = fs.readdirSync(UPLOADS_DIR).filter((f) => !f.endsWith(".tmp")).length;
            }
        } catch (_) {}
        res.json({
            ok: true,
            uptimeSec: Math.round((Date.now() - startedAt) / 1000),
            lanIp,
            port,
            hostname,
            authMode: AUTH_MODE,
            snapshotsCount,
            uploadsCount,
            ordersCount: orders.length,
            tasksCount: boardTasks.length,
            ...getStats()
        });
    });

    app.post(
        "/api/upload",
        express.raw({ type: "*/*", limit: MAX_UPLOAD_BYTES }),
        (req, res) => {
            try {
                const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || "");
                if (!rawBuf || rawBuf.length === 0) {
                    return res.status(400).json({ ok: false, error: "Prazna datoteka." });
                }
                const headerName = req.headers["x-file-name"] || "datoteka.bin";
                let decodedName = String(headerName);
                try {
                    decodedName = decodeURIComponent(decodedName);
                } catch (_) {}

                const saved = saveBufferToUploads(rawBuf, decodedName);
                emitLog(
                    "DATOTEKA",
                    `Pohranjena datoteka "${saved.name}" (${Math.max(1, Math.round(saved.size / 1024))} KB) u data/uploads.`,
                    "info"
                );
                return res.json({ ok: true, ...saved });
            } catch (err) {
                emitLog("GREŠKA", `Upload datoteke neuspješan: ${err.message}`, "error");
                return res.status(500).json({ ok: false, error: err.message });
            }
        }
    );

    app.get("/uploads/:fileName", (req, res) => {
        const safeBase = path.basename(String(req.params.fileName || ""));
        if (!safeBase || safeBase === "." || safeBase === "..") {
            return res.status(400).send("Neispravan naziv datoteke.");
        }
        const fullPath = path.join(UPLOADS_DIR, safeBase);
        if (!fs.existsSync(fullPath)) {
            return res.status(404).send("Datoteka nije pronađena.");
        }
        return res.sendFile(fullPath);
    });

    function removeDuplicateUserSockets(userId, keepSocketId) {
        if (!userId) return;
        for (const [sockId, existing] of connectedUsers.entries()) {
            if (sockId !== keepSocketId && existing.id === userId) {
                connectedUsers.delete(sockId);
            }
        }
    }

    function getDmHistoryForUser(user) {
        const myKey = getUserKey(user);
        if (!myKey) return {};
        const result = {};
        for (const [pairKey, list] of Object.entries(directMessages)) {
            const parts = pairKey.split("::");
            if (parts.length !== 2) continue;
            if (parts[0] === myKey || parts[1] === myKey) {
                const peerKey = parts[0] === myKey ? parts[1] : parts[0];
                if (peerKey && Array.isArray(list) && list.length > 0) {
                    result[peerKey] = list.slice(-150);
                }
            }
        }
        return result;
    }

    function buildSyncSnapshot(forUser = null) {
        const allUsers = Array.from(connectedUsers.values());
        const visibleUsers = forUser
            ? allUsers.filter((other) => canUserSeeUser(forUser, other))
            : allUsers;
        const visibleChannels = forUser
            ? Array.from(customChannels.values()).filter((ch) => canUserSeeSide(forUser, ch.side || "blue"))
            : Array.from(customChannels.values());
        const visibleMainMessages = forUser
            ? mainChannelMessages.filter((m) => canUserSeeSide(forUser, m.side || "blue")).slice(-HISTORY_SYNC_LIMIT)
            : mainChannelMessages.slice(-HISTORY_SYNC_LIMIT);
        const visibleSharedFiles = forUser
            ? sharedFiles.filter((f) => canUserSeeSide(forUser, f.side || "blue")).slice(0, 200)
            : sharedFiles.slice(0, 200);
        const visibleOrders = forUser
            ? orders.filter((o) => canUserSeeSide(forUser, o.side || "blue")).slice(0, 100)
            : orders.slice(0, 100);
        const visibleTasks = forUser
            ? boardTasks.filter((t) => canUserSeeSide(forUser, t.side || "blue")).slice(0, 150)
            : boardTasks.slice(0, 150);

        return {
            users: visibleUsers,
            channels: visibleChannels,
            mainMessages: visibleMainMessages,
            sharedFiles: visibleSharedFiles,
            orders: visibleOrders,
            boardTasks: visibleTasks,
            directMessagesByPeerKey: forUser ? getDmHistoryForUser(forUser) : {}
        };
    }

    function emitToSide(targetSide, eventName, payload, excludeSocketId = null) {
        for (const [sockId, recipient] of connectedUsers.entries()) {
            if (excludeSocketId && sockId === excludeSocketId) continue;
            if (canUserSeeSide(recipient, targetSide)) {
                io.to(sockId).emit(eventName, payload);
            }
        }
    }

    function broadcastUsers() {
        const allUsers = Array.from(connectedUsers.values());
        for (const [sockId, viewer] of connectedUsers.entries()) {
            const visible = allUsers.filter((other) => canUserSeeUser(viewer, other));
            io.to(sockId).emit("users-update", visible);
        }
    }

    function broadcastOrders() {
        for (const [sockId, viewer] of connectedUsers.entries()) {
            const visible = orders.filter((o) => canUserSeeSide(viewer, o.side || "blue")).slice(0, 100);
            io.to(sockId).emit("orders-update", visible);
        }
    }

    function broadcastTasks() {
        for (const [sockId, viewer] of connectedUsers.entries()) {
            const visible = boardTasks.filter((t) => canUserSeeSide(viewer, t.side || "blue")).slice(0, 150);
            io.to(sockId).emit("tasks-update", visible);
        }
    }

    function broadcastSyncStateAll() {
        for (const [sockId, viewer] of connectedUsers.entries()) {
            const snap = buildSyncSnapshot(viewer);
            io.to(sockId).emit("sync-state", snap);
            io.to(sockId).emit("users-update", snap.users);
        }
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
                    username: userData.username || authResult.samAccountName || String(userData.name || "").toLowerCase().replace(/\s+/g, "."),
                    name: userData.name || authResult.adDisplayName || authResult.samAccountName || "Operater",
                    rank: userData.rank || "Vojnik",
                    unit: userData.unit || authResult.adDepartment || "MORH",
                    adAccount: authResult.upn,
                    role: authResult.role,
                    roleLabel: authResult.roleLabel,
                    side: authResult.side || "blue",
                    sideLabel: authResult.sideLabel || SIDE_LABELS[authResult.side || "blue"] || "PLAVI",
                    availability: "active",
                    ip: clientIp,
                    joinedChannelId: userData.joinedChannelId ?? null,
                    joinedChannelName: null
                };

                removeDuplicateUserSockets(user.id, socket.id);
                connectedUsers.set(socket.id, user);
                sessionTokens.set(sessionToken, {
                    ...user,
                    token: sessionToken,
                    expiresAt: Date.now() + SESSION_TTL_MS
                });
                saveSessions();

                const snapshot = buildSyncSnapshot(user);
                socket.emit("auth-success", {
                    role: user.role,
                    roleLabel: user.roleLabel,
                    side: user.side,
                    sideLabel: user.sideLabel,
                    adAccount: user.adAccount,
                    sessionToken,
                    users: snapshot.users,
                    channels: snapshot.channels,
                    mainMessages: snapshot.mainMessages,
                    sharedFiles: snapshot.sharedFiles,
                    orders: snapshot.orders,
                    boardTasks: snapshot.boardTasks,
                    directMessagesByPeerKey: snapshot.directMessagesByPeerKey
                });

                emitLog(
                    "PRIJAVA",
                    `${user.rank} ${user.name} (${user.unit}) [${user.roleLabel} • ${user.sideLabel}] prijavljen (${AUTH_MODE.toUpperCase()}, IP: ${clientIp}).`,
                    "success",
                    "user-join"
                );

                snapshot.channels.forEach((ch) => {
                    socket.emit("channel-created", ch);
                });

                if (snapshot.mainMessages.length > 0) {
                    socket.emit("history-sync", {
                        channelId: "glavni-kanal",
                        messages: snapshot.mainMessages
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
            if (!saved || (saved.expiresAt && saved.expiresAt <= Date.now())) {
                if (token) {
                    sessionTokens.delete(token);
                    saveSessions();
                }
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

            const resumedSide = normalizeSide(saved.side, saved.role === "admin" ? "excon" : "blue");
            const resumedUser = {
                id: saved.id,
                username: saved.username || String(saved.name || "").toLowerCase().replace(/\s+/g, "."),
                name: payload?.name || saved.name,
                rank: payload?.rank || saved.rank,
                unit: payload?.unit || saved.unit,
                adAccount: saved.adAccount,
                role: saved.role,
                roleLabel: saved.roleLabel,
                side: resumedSide,
                sideLabel: saved.sideLabel || SIDE_LABELS[resumedSide] || "PLAVI",
                availability: payload?.availability || saved.availability || "active",
                ip: clientIp,
                joinedChannelId: validCh,
                joinedChannelName: validChName
            };

            if (validCh && validCh !== "glavni-kanal") {
                const targetCh = customChannels.get(validCh);
                if (targetCh && !canUserSeeSide(resumedUser, targetCh.side || "blue")) {
                    resumedUser.joinedChannelId = null;
                    resumedUser.joinedChannelName = null;
                }
            }

            removeDuplicateUserSockets(resumedUser.id, socket.id);
            connectedUsers.set(socket.id, resumedUser);
            sessionTokens.set(token, { ...resumedUser, token, expiresAt: Date.now() + SESSION_TTL_MS });
            saveSessions();

            const snapshot = buildSyncSnapshot(resumedUser);
            socket.emit("session-resumed", {
                side: resumedUser.side,
                sideLabel: resumedUser.sideLabel,
                joinedChannelId: resumedUser.joinedChannelId,
                users: snapshot.users,
                channels: snapshot.channels,
                mainMessages: snapshot.mainMessages,
                sharedFiles: snapshot.sharedFiles,
                orders: snapshot.orders,
                boardTasks: snapshot.boardTasks,
                directMessagesByPeerKey: snapshot.directMessagesByPeerKey
            });

            if (validCh && validCh !== "glavni-kanal") {
                const targetCh = customChannels.get(validCh);
                if (targetCh && Array.isArray(targetCh.messages) && targetCh.messages.length > 0) {
                    socket.emit("history-sync", {
                        channelId: targetCh.id,
                        messages: targetCh.messages.slice(-HISTORY_SYNC_LIMIT)
                    });
                }
            }

            broadcastUsers();
        });

        socket.on("request-sync", () => {
            const current = connectedUsers.get(socket.id);
            if (!current) return;
            const snapshot = buildSyncSnapshot(current);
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
            saveSessions();
            broadcastUsers();
        });

        socket.on("update-status", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current || !payload) return;
            const allowed = new Set(["active", "duty", "busy", "away"]);
            const nextStatus = String(payload.availability || "active").toLowerCase();
            if (!allowed.has(nextStatus)) return;
            current.availability = nextStatus;
            connectedUsers.set(socket.id, current);
            for (const [tok, sess] of sessionTokens.entries()) {
                if (sess.id === current.id) {
                    sessionTokens.set(tok, { ...sess, availability: nextStatus });
                }
            }
            saveSessions();
            broadcastUsers();
        });

        socket.on("create-order", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current || (current.role !== "admin" && current.role !== "commander")) {
                socket.emit("permission-denied", { message: "Samo administrator ili zapovjednik može izdati zapovijed/obavijest." });
                return;
            }
            const title = String(payload?.title || "").trim();
            const text = String(payload?.text || "").trim();
            if (!title || !text) return;
            const priorityRaw = String(payload?.priority || "operativno").toLowerCase();
            const priority = ["hitno", "operativno", "info"].includes(priorityRaw) ? priorityRaw : "operativno";
            const rawTargetKey = String(payload?.targetUserKey || "all").trim().toLowerCase();
            const targetUserKey = rawTargetKey || "all";
            const targetLabel =
                targetUserKey === "all"
                    ? "Svi operateri"
                    : String(payload?.targetLabel || targetUserKey).trim().slice(0, 100);

            const orderSide = resolveSideForCreator(current, payload?.side, "all");
            const order = {
                id: `ord-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
                title: title.slice(0, 120),
                priority,
                text: text.slice(0, 1500),
                side: orderSide,
                sideLabel: SIDE_LABELS[orderSide] || "PLAVI",
                targetUserKey,
                targetLabel,
                author: `${current.rank} ${current.name}`.trim(),
                authorKey: getUserKey(current),
                authorRole: current.roleLabel,
                time: nowTime(),
                date: nowDateStamp(),
                createdAt: new Date().toISOString(),
                acks: []
            };

            orders.unshift(order);
            if (orders.length > 100) orders.length = 100;
            saveStateSnapshot(false);
            broadcastOrders();
            emitLog("ZAPOVIJED", `[${order.sideLabel}] [${priority.toUpperCase()}] ${order.author} → ${targetLabel}: "${order.title}"`, priority === "hitno" ? "warn" : "info");
        });

        socket.on("ack-order", (payload) => {
            const current = connectedUsers.get(socket.id);
            const orderId = String(payload?.orderId || "").trim();
            if (!current || !orderId) return;
            const target = orders.find((o) => o.id === orderId);
            if (!target || !canUserSeeSide(current, target.side || "blue")) return;
            const myKey = getUserKey(current);

            if (!Array.isArray(target.acks)) target.acks = [];
            const existingIdx = target.acks.findIndex((a) => a.userKey === myKey);
            const wantsChecked = payload?.checked !== undefined ? Boolean(payload.checked) : existingIdx === -1;

            if (wantsChecked && existingIdx === -1) {
                target.acks.push({
                    userKey: myKey,
                    name: current.name,
                    rank: current.rank,
                    unit: current.unit,
                    time: nowTime()
                });
                saveStateSnapshot(false);
                broadcastOrders();
                emitLog("ACK", `${current.rank} ${current.name} označio da je upoznat sa zapovijedi: "${target.title}".`, "success");
            } else if (!wantsChecked && existingIdx !== -1) {
                target.acks.splice(existingIdx, 1);
                saveStateSnapshot(false);
                broadcastOrders();
            }
        });

        socket.on("delete-order", (payload) => {
            const current = connectedUsers.get(socket.id);
            const orderId = String(payload?.orderId || "").trim();
            if (!current || !orderId) return;
            if (current.role !== "admin" && current.role !== "commander") {
                socket.emit("permission-denied", { message: "Nemate ovlasti za brisanje zapovijedi." });
                return;
            }
            const idx = orders.findIndex((o) => o.id === orderId);
            if (idx === -1) return;
            if (!canUserSeeSide(current, orders[idx].side || "blue")) {
                socket.emit("permission-denied", { message: "Nemate pristup zapovijedima druge strane." });
                return;
            }
            const removed = orders.splice(idx, 1)[0];
            saveStateSnapshot(false);
            broadcastOrders();
            emitLog("ZAPOVIJED", `${current.name} uklonio zapovijed "${removed.title}".`, "warn");
        });

        socket.on("create-task", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current) return;
            const title = String(payload?.title || "").trim();
            if (!title) return;
            const priorityRaw = String(payload?.priority || "normal").toLowerCase();
            const priority = ["high", "normal", "low"].includes(priorityRaw) ? priorityRaw : "normal";
            const assignee = String(payload?.assignee || "").trim().slice(0, 80);
            const taskSide = resolveSideForCreator(current, payload?.side, "all");

            const task = {
                id: `tsk-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
                title: title.slice(0, 200),
                priority,
                assignee,
                side: taskSide,
                sideLabel: SIDE_LABELS[taskSide] || "PLAVI",
                author: `${current.rank} ${current.name}`.trim(),
                authorKey: getUserKey(current),
                createdAt: nowTime(),
                done: false,
                doneBy: "",
                doneAt: ""
            };
            boardTasks.unshift(task);
            if (boardTasks.length > 150) boardTasks.length = 150;
            saveStateSnapshot(false);
            broadcastTasks();
            emitLog("PLOČA", `[${task.sideLabel}] ${task.author} dodao zadaću: "${task.title}".`, "info");
        });

        socket.on("toggle-task", (payload) => {
            const current = connectedUsers.get(socket.id);
            const taskId = String(payload?.taskId || "").trim();
            if (!current || !taskId) return;
            const task = boardTasks.find((t) => t.id === taskId);
            if (!task || !canUserSeeSide(current, task.side || "blue")) return;
            task.done = !task.done;
            if (task.done) {
                task.doneBy = `${current.rank} ${current.name}`.trim();
                task.doneAt = nowTime();
            } else {
                task.doneBy = "";
                task.doneAt = "";
            }
            saveStateSnapshot(false);
            broadcastTasks();
        });

        socket.on("delete-task", (payload) => {
            const current = connectedUsers.get(socket.id);
            const taskId = String(payload?.taskId || "").trim();
            if (!current || !taskId) return;
            const idx = boardTasks.findIndex((t) => t.id === taskId);
            if (idx === -1) return;
            const task = boardTasks[idx];
            if (!canUserSeeSide(current, task.side || "blue")) return;
            const canDel = current.role === "admin" || current.role === "commander" || task.authorKey === getUserKey(current);
            if (!canDel) {
                socket.emit("permission-denied", { message: "Možete obrisati samo vlastite zadaće." });
                return;
            }
            boardTasks.splice(idx, 1);
            saveStateSnapshot(false);
            broadcastTasks();
        });

        socket.on("join-channel", (payload) => {
            if (!payload || !payload.channelId || !payload.user) return;
            const current = connectedUsers.get(socket.id);
            if (!current) return;

            const targetCh = customChannels.get(payload.channelId);
            if (targetCh && !canUserSeeSide(current, targetCh.side || "blue")) {
                emitLog("SIGURNOST", `Odbijen pristup kanalu "${targetCh.name}" (${current.name} je suprotna strana).`, "warn");
                socket.emit("permission-denied", { message: "Nemate pristup kanalu suprotne strane." });
                return;
            }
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
            saveSessions();

            const joinSide = targetCh ? (targetCh.side || "blue") : (current.side === "excon" ? "all" : current.side);
            emitToSide(joinSide, "channel-member-joined", {
                channelId: payload.channelId,
                user: {
                    ...current,
                    joinedChannelId: payload.channelId
                }
            });

            if (payload.channelId !== "glavni-kanal" && targetCh && Array.isArray(targetCh.messages) && targetCh.messages.length > 0) {
                socket.emit("history-sync", {
                    channelId: targetCh.id,
                    messages: targetCh.messages.slice(-HISTORY_SYNC_LIMIT)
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
            saveSessions();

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
            const chSide = resolveSideForCreator(current, chData.side, "blue");
            const channelRecord = {
                ...chData,
                side: chSide,
                sideLabel: SIDE_LABELS[chSide] || "PLAVI",
                isPrivate,
                pin: normalizeServerPin(chData.pin, isPrivate),
                createdBy: current.id,
                messages: []
            };
            customChannels.set(chData.id, channelRecord);
            saveStateSnapshot(false);

            emitToSide(chSide, "channel-created", channelRecord);
            emitLog(
                "KANAL",
                `[${channelRecord.sideLabel}] ${current.name} kreirao kanal: "${chData.name}"${isPrivate ? " (PRIVATE)" : ""}.`,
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
                (current.role === "commander" &&
                    canUserSeeSide(current, existing.side || "blue") &&
                    (!existing.createdBy || existing.createdBy === current.id));

            if (!canEdit) {
                emitLog("SIGURNOST", `Odbijeno uređivanje kanala "${existing.name}" (${current.name} nema ovlasti).`, "warn");
                socket.emit("permission-denied", { message: "Nemate ovlasti za uređivanje ovog kanala." });
                return;
            }

            const prevPin = normalizeServerPin(existing.pin, existing.isPrivate);
            const prevSide = existing.side || "blue";
            const nextSide = current.side === "excon" && chData.side ? resolveSideForCreator(current, chData.side, prevSide) : prevSide;
            const nextPrivate = Boolean(chData.isPrivate);
            const nextPin = normalizeServerPin(chData.pin !== undefined ? chData.pin : prevPin, nextPrivate);
            const pinChanged = nextPrivate && prevPin !== nextPin;
            const sideChanged = prevSide !== nextSide;

            const updated = {
                ...existing,
                id: targetId,
                side: nextSide,
                sideLabel: SIDE_LABELS[nextSide] || "PLAVI",
                name: chData.name || existing.name,
                description: chData.description || existing.description,
                isPrivate: nextPrivate,
                pin: nextPin
            };

            customChannels.set(targetId, updated);

            if (pinChanged || sideChanged) {
                let changedUsers = false;
                for (const [sockId, u] of connectedUsers.entries()) {
                    const kickForPin = pinChanged && u.joinedChannelId === updated.id && u.id !== current.id;
                    const kickForSide = sideChanged && u.joinedChannelId === updated.id && !canUserSeeSide(u, nextSide);
                    if (kickForPin || kickForSide) {
                        u.joinedChannelId = null;
                        u.joinedChannelName = null;
                        connectedUsers.set(sockId, u);
                        changedUsers = true;
                    }
                }
                if (changedUsers) broadcastUsers();
            }

            saveStateSnapshot(false);
            if (sideChanged) {
                broadcastSyncStateAll();
            } else {
                emitToSide(nextSide, "channel-updated", updated);
            }
            emitLog(
                "KANAL",
                `[${updated.sideLabel}] ${current.name} ažurirao kanal "${updated.name}" (${updated.isPrivate ? "PRIVATE" : "JAVNI"}).`,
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
                (current.role === "commander" &&
                    canUserSeeSide(current, ch.side || "blue") &&
                    (!ch.createdBy || ch.createdBy === current.id));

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

            const delSide = ch.side || "blue";
            customChannels.delete(targetId);
            saveStateSnapshot(false);
            emitToSide(delSide, "channel-deleted", { channelId: targetId });
            broadcastUsers();
            emitLog("KANAL", `[${SIDE_LABELS[delSide] || "PLAVI"}] ${current.name} obrisao kanal "${ch.name}".`, "warn");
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

            const normalizedFile = externalizeFileAttachment(msg.file);
            let targetSide = current.side === "excon" ? resolveSideForCreator(current, msg.side, "all") : current.side;
            let dmPairKey = null;
            let peerSocketId = null;
            let peerUser = null;

            if (msg.isPrivateDm) {
                for (const [sockId, u] of connectedUsers.entries()) {
                    if (u.id === msg.toUserId) {
                        peerUser = u;
                        peerSocketId = sockId;
                        break;
                    }
                }
                if (peerUser && !canUserSeeUser(current, peerUser)) {
                    socket.emit("permission-denied", { message: "Privatne poruke prema suprotnoj strani nisu dopuštene." });
                    return;
                }
                targetSide = current.side === "excon" ? (peerUser?.side || "all") : current.side;
            } else {
                const targetChId = msg.channelId || "glavni-kanal";
                if (targetChId !== "glavni-kanal") {
                    const targetCh = customChannels.get(targetChId);
                    if (!targetCh || !canUserSeeSide(current, targetCh.side || "blue")) {
                        socket.emit("permission-denied", { message: "Nemate pristup slanju poruka u ovaj kanal." });
                        return;
                    }
                    targetSide = targetCh.side || "blue";
                }
            }

            totalMessages += 1;

            const outboundMsg = {
                ...msg,
                side: targetSide,
                ...(normalizedFile ? { file: normalizedFile } : {})
            };

            if (msg.isPrivateDm) {
                if (peerSocketId) {
                    io.to(peerSocketId).emit("chat-message", outboundMsg);
                }
            } else {
                emitToSide(targetSide, "chat-message", outboundMsg, socket.id);
            }

            const storedMsg = {
                author: `${current.rank} ${current.name}`.trim(),
                time: msg.time || nowTime(),
                text: msg.text || "",
                side: targetSide,
                file: normalizedFile
            };

            if (msg.isPrivateDm) {
                const senderKey = getUserKey(current);
                const peerKey = peerUser ? getUserKey(peerUser) : getUserKey(msg.toUserName || msg.toUserId);
                if (senderKey && peerKey) {
                    dmPairKey = makeDmPairKey(senderKey, peerKey);
                    if (!directMessages[dmPairKey]) directMessages[dmPairKey] = [];
                    directMessages[dmPairKey].push(storedMsg);
                    if (directMessages[dmPairKey].length > 250) {
                        directMessages[dmPairKey] = directMessages[dmPairKey].slice(-250);
                    }
                }
            }

            if (normalizedFile) {
                registerServerSharedFile({
                    ...normalizedFile,
                    side: targetSide,
                    sender: normalizedFile.sender || storedMsg.author,
                    time: normalizedFile.time || storedMsg.time,
                    channelName:
                        normalizedFile.channelName ||
                        (msg.isPrivateDm
                            ? "Privatno"
                            : (msg.channelId === "glavni-kanal"
                                ? "Glavni operativni kanal"
                                : customChannels.get(msg.channelId)?.name || "Operativni kanal"))
                });
            }

            appendChatMessageLog({
                savedAt: new Date().toISOString(),
                date: nowDateStamp(),
                time: storedMsg.time,
                side: targetSide,
                isPrivateDm: Boolean(msg.isPrivateDm),
                toUserId: msg.toUserId || null,
                dmPairKey,
                channelId: msg.channelId || "glavni-kanal",
                senderName: current.name,
                senderRank: current.rank,
                senderIp: clientIp,
                text: storedMsg.text,
                file: storedMsg.file
            });

            if (msg.isPrivateDm) {
                saveStateSnapshot(false);
                emitLog("PORUKA", `[${SIDE_LABELS[targetSide] || "PLAVI"}] [PRIVATNO] ${current.rank} ${current.name} → korisnik`, "message", "chat");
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
                emitLog("PORUKA", `[${SIDE_LABELS[targetSide] || "PLAVI"}] ${current.rank} ${current.name} → ${chName}`, "message", "chat");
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
        saveSessions();
    }, 5 * 60 * 1000);
    backupInterval.unref();

    let isShuttingDown = false;

    activeEmergencySaveFn = () => {
        try {
            saveStateSnapshot(true);
            saveSessions();
        } catch (_) {}
    };

    activeShutdownFn = () => {
        if (isShuttingDown) return;
        isShuttingDown = true;
        clearInterval(backupInterval);
        try {
            saveStateSnapshot(true);
            saveSessions();
            emitLog("SISTEM", "Sigurno zaustavljanje poslužitelja — završni backup spremljen.", "system");
        } catch (_) {}
        try {
            io.close();
        } catch (_) {}
        try {
            server.close();
        } catch (_) {}
        activeServerInfo = null;
        activeShutdownFn = null;
        activeEmergencySaveFn = null;
    };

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
        startupRecoveryNotices.forEach((notice) => {
            emitLog("OPORAVAK", notice, "warn");
        });
        saveStateSnapshot(false);
    });

    activeServerInfo = { ip: lanIp, port, hostname, startedAt };
    return activeServerInfo;
}

function shutdownServer() {
    if (typeof activeShutdownFn === "function") {
        activeShutdownFn();
    }
}

function emergencySave() {
    if (typeof activeEmergencySaveFn === "function") {
        activeEmergencySaveFn();
    }
}

module.exports = { startServer, shutdownServer, emergencySave, getLocalLanIp };