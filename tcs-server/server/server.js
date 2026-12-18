const express = require("express");
const http = require("http");
const https = require("https");
const path = require("path");
const fs = require("fs");
const os = require("os");
const dgram = require("dgram");
const crypto = require("crypto");
const { Server } = require("socket.io");
const { ensureTlsCredentials } = require("./tls-cert");

let Client = null;
try {
    ({ Client } = require("ldapts"));
} catch (_) {}

function resolvePlatformAppDataDir() {
    if (process.platform === "win32") {
        return process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    }
    if (process.platform === "darwin") {
        return path.join(os.homedir(), "Library", "Application Support");
    }
    return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
}

function resolveWritableStorageRoot() {
    if (process.env.TCS_DATA_DIR && String(process.env.TCS_DATA_DIR).trim()) {
        return path.join(String(process.env.TCS_DATA_DIR).trim(), "data");
    }
    const isPackagedAsar = __dirname.includes("app.asar") || Boolean(process.resourcesPath && __dirname.includes(process.resourcesPath));
    if (isPackagedAsar) {
        return path.join(resolvePlatformAppDataDir(), "tactical-chat-system-server", "data");
    }
    return path.join(__dirname, "..", "data");
}

const STORAGE_ROOT = resolveWritableStorageRoot();

function resolveWritableEnvPath() {
    if (process.env.TCS_CONFIG_FILE && String(process.env.TCS_CONFIG_FILE).trim()) {
        return String(process.env.TCS_CONFIG_FILE).trim();
    }
    if (process.env.TCS_DATA_DIR && String(process.env.TCS_DATA_DIR).trim()) {
        return path.join(String(process.env.TCS_DATA_DIR).trim(), "login.env");
    }
    const isPackagedAsar = __dirname.includes("app.asar") || Boolean(process.resourcesPath && __dirname.includes(process.resourcesPath));
    if (isPackagedAsar) {
        return path.join(path.dirname(STORAGE_ROOT), "login.env");
    }
    return path.join(__dirname, "..", "login.env");
}

function loadDotEnvFile(forceOverride = false) {
    const candidates = [
        process.env.TCS_CONFIG_FILE ? String(process.env.TCS_CONFIG_FILE).trim() : null,
        process.env.TCS_DATA_DIR ? path.join(String(process.env.TCS_DATA_DIR).trim(), "login.env") : null,
        path.join(path.dirname(STORAGE_ROOT), "login.env"),
        process.platform === "linux" ? "/etc/tcs-server/login.env" : null,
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

    if (!envPath) return null;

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

        if (key && (forceOverride || process.env[key] === undefined)) {
            process.env[key] = val;
        }
    }
    return envPath;
}

let activeEnvFilePath = null;

function isLdapSupportedPlatform() {
    return process.platform === "linux" || process.env.TCS_ENABLE_LDAP === "true";
}

if (isLdapSupportedPlatform()) {
    activeEnvFilePath = loadDotEnvFile(false);
}

const LOCAL_AUTH_FILE_PATH = path.join(STORAGE_ROOT, "local-auth.json");

function loadLocalAuthOverrides() {
    try {
        if (!fs.existsSync(LOCAL_AUTH_FILE_PATH)) return;
        const parsed = JSON.parse(fs.readFileSync(LOCAL_AUTH_FILE_PATH, "utf8"));
        if (!parsed || typeof parsed !== "object") return;
        if (typeof parsed.localAdminPassword === "string" && parsed.localAdminPassword.trim() && process.env.LOCAL_ADMIN_PASSWORD === undefined) {
            process.env.LOCAL_ADMIN_PASSWORD = parsed.localAdminPassword.trim();
        }
        if (typeof parsed.localCommanderPassword === "string" && parsed.localCommanderPassword.trim() && process.env.LOCAL_COMMANDER_PASSWORD === undefined) {
            process.env.LOCAL_COMMANDER_PASSWORD = parsed.localCommanderPassword.trim();
        }
        if (typeof parsed.localOperatorPassword === "string" && parsed.localOperatorPassword.trim() && process.env.LOCAL_OPERATOR_PASSWORD === undefined) {
            process.env.LOCAL_OPERATOR_PASSWORD = parsed.localOperatorPassword.trim();
        }
        if (typeof parsed.defaultLockedChannelPin === "string" && parsed.defaultLockedChannelPin.trim() && process.env.DEFAULT_LOCKED_CHANNEL_PIN === undefined) {
            process.env.DEFAULT_LOCKED_CHANNEL_PIN = parsed.defaultLockedChannelPin.trim();
        }
    } catch (_) {}
}

loadLocalAuthOverrides();

let activeServerInfo = null;
let activeEmitLogFn = null;

function readAuthConfigFromEnv() {
    const ldapSupported = isLdapSupportedPlatform();
    const defaultMode = ldapSupported ? "ldap" : "local";
    const modeRaw = String(process.env.AUTH_MODE || defaultMode).trim().toLowerCase();
    const authMode = (ldapSupported && modeRaw === "ldap") ? "ldap" : "local";
    const dirRaw = String(process.env.AD_DIRECTORY_TYPE || "samba").trim().toLowerCase();
    const directoryType = dirRaw === "openldap" ? "openldap" : "samba";

    const localAdminPassword = String(process.env.LOCAL_ADMIN_PASSWORD || "ADMIN2026").trim();
    const localCommanderPassword = String(process.env.LOCAL_COMMANDER_PASSWORD || "ZAPOVJEDNIK2026").trim();
    const localOperatorPassword = String(process.env.LOCAL_OPERATOR_PASSWORD || "TCS2026").trim();
    const defaultLockedChannelPin = String(process.env.DEFAULT_LOCKED_CHANNEL_PIN || "1234").trim() || "1234";

    return {
        authMode,
        directoryType,
        localAdminPassword,
        localCommanderPassword,
        localOperatorPassword,
        defaultLockedChannelPin,
        accessPasswordEntries: [
            [localAdminPassword, "admin"],
            [localCommanderPassword, "commander"],
            [localOperatorPassword, "operator"]
        ].filter(([pwd]) => pwd.length > 0),
        ad: {
            url: String(process.env.AD_LDAP_URL || "").trim(),
            baseDN: String(process.env.AD_BASE_DN || "").trim(),
            domainSuffix: String(process.env.AD_DOMAIN || "").trim(),
            netbiosDomain: String(process.env.AD_NETBIOS || "").trim(),
            bindDN: String(process.env.AD_BIND_DN || "").trim(),
            bindPassword: String(process.env.AD_BIND_PASSWORD || ""),
            userFilter: String(process.env.AD_USER_FILTER || "").trim(),
            tlsRejectUnauthorized: String(process.env.AD_TLS_REJECT_UNAUTHORIZED || "false").trim().toLowerCase() === "true",
            groups: {
                admin: String(process.env.AD_GROUP_ADMIN || "").trim(),
                commander: String(process.env.AD_GROUP_COMMANDER || "").trim(),
                operator: String(process.env.AD_GROUP_OPERATOR || "").trim()
            }
        }
    };
}

let authConfig = readAuthConfigFromEnv();

const ROLE_LABELS = {
    admin: "ADMINISTRATOR",
    commander: "ZAPOVJEDNIK",
    operator: "OPERATER"
};

const LOGS_DIR = path.join(STORAGE_ROOT, "logs");
const BACKUPS_DIR = path.join(STORAGE_ROOT, "backups");
const UPLOADS_DIR = path.join(STORAGE_ROOT, "uploads");
const MAP_TILES_DIR = path.join(STORAGE_ROOT, "map-tiles");
const STATE_FILE_PATH = path.join(STORAGE_ROOT, "state-backup.json");
const SESSIONS_FILE_PATH = path.join(STORAGE_ROOT, "sessions.json");
const MAX_SNAPSHOTS = 200;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const HISTORY_SYNC_LIMIT = 250;

let activeShutdownFn = null;
let activeEmergencySaveFn = null;
let activeManualBackupFn = null;
let activeResetAllDataFn = null;
let activeKickUserFn = null;
let activeOnlineCountFn = null;

function ensureStorageDirs() {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.mkdirSync(MAP_TILES_DIR, { recursive: true });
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
    return cleaned || authConfig.defaultLockedChannelPin;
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

function normalizeUserPrincipal(rawUsername, adCfg = authConfig.ad) {
    const trimmed = String(rawUsername || "").trim();
    if (!trimmed) return "";

    if (trimmed.includes("\\")) {
        const parts = trimmed.split("\\");
        return `${parts[parts.length - 1]}@${adCfg.domainSuffix}`;
    }
    if (trimmed.includes("@")) {
        return trimmed;
    }
    return `${trimmed}@${adCfg.domainSuffix}`;
}

function escapeLdapFilter(val) {
    return String(val || "").replace(/([\\*()\/\0])/g, (ch) => "\\" + ch.charCodeAt(0).toString(16).padStart(2, "0"));
}

function mapGroupsToRole(memberOfList, adCfg = authConfig.ad) {
    const groups = Array.isArray(memberOfList) ? memberOfList : (memberOfList ? [memberOfList] : []);
    const normalized = groups.map((g) => String(g).toLowerCase());

    const matchGroup = (target) => {
        const t = String(target || "").trim().toLowerCase();
        if (!t) return false;
        return normalized.some((dn) => dn === t || dn.startsWith(t) || dn.includes(`cn=${t}`) || dn.includes(t));
    };

    if (matchGroup(adCfg.groups.admin)) {
        return "admin";
    }
    if (matchGroup(adCfg.groups.commander)) {
        return "commander";
    }
    return "operator";
}

function createLdapClient(adCfg) {
    const tlsOptions = adCfg.url.toLowerCase().startsWith("ldaps://")
        ? { rejectUnauthorized: Boolean(adCfg.tlsRejectUnauthorized) }
        : undefined;
    return new Client({
        url: adCfg.url,
        timeout: 8000,
        connectTimeout: 8000,
        tlsOptions
    });
}

function firstLdapAttr(entry, ...keys) {
    if (!entry || typeof entry !== "object") return null;
    for (const key of keys) {
        const val = entry[key];
        if (Array.isArray(val)) {
            const found = val.find((v) => v !== undefined && v !== null && String(v).trim().length > 0);
            if (found !== undefined) return String(found).trim();
        } else if (val !== undefined && val !== null && String(val).trim().length > 0) {
            return String(val).trim();
        }
    }
    return null;
}

function ldapAttrList(entry, key) {
    if (!entry || typeof entry !== "object") return [];
    const val = entry[key];
    if (Array.isArray(val)) return val.map((v) => String(v || "").trim()).filter(Boolean);
    if (val !== undefined && val !== null && String(val).trim().length > 0) return [String(val).trim()];
    return [];
}

async function authenticateAgainstSambaAd(usernameInput, password) {
    if (!Client) {
        throw new Error("Paket 'ldapts' nije instaliran.");
    }
    const cleanPass = String(password || "");
    if (!cleanPass.trim()) {
        throw new Error("Prazna lozinka.");
    }

    const adCfg = authConfig.ad;
    const isOpenLdap = authConfig.directoryType === "openldap";

    if (isOpenLdap) {
        const rawUser = String(usernameInput || "").trim();
        const shortUser = rawUser.includes("\\")
            ? rawUser.split("\\").pop()
            : (rawUser.includes("@") ? rawUser.split("@")[0] : rawUser);
        const safeUser = escapeLdapFilter(shortUser);
        const filterTemplate = adCfg.userFilter || "(|(uid={{username}})(cn={{username}})(mail={{username}}))";
        const filter = filterTemplate.replace(/\{\{username\}\}/g, safeUser);

        const lookupClient = createLdapClient(adCfg);
        let entry = null;
        let resolvedGroups = [];
        try {
            if (adCfg.bindDN) {
                await lookupClient.bind(adCfg.bindDN, adCfg.bindPassword);
            }
            const { searchEntries } = await lookupClient.search(adCfg.baseDN, {
                scope: "sub",
                filter,
                attributes: ["dn", "uid", "cn", "displayName", "memberOf", "department", "ou", "title"]
            });
            entry = searchEntries && searchEntries[0] ? searchEntries[0] : null;
            if (!entry || !entry.dn) {
                throw new Error("Korisnik nije pronađen u OpenLDAP direktoriju.");
            }
            const memberOfList = ldapAttrList(entry, "memberOf");
            if (memberOfList.length > 0) {
                resolvedGroups = memberOfList;
            } else {
                const { OrFilter, EqualityFilter } = require("ldapts");
                const grpFilter = new OrFilter({
                    filters: [
                        new EqualityFilter({ attribute: "member", value: entry.dn }),
                        new EqualityFilter({ attribute: "uniqueMember", value: entry.dn }),
                        new EqualityFilter({ attribute: "memberUid", value: shortUser })
                    ]
                });
                const { searchEntries: grpEntries } = await lookupClient.search(adCfg.baseDN, {
                    scope: "sub",
                    filter: grpFilter,
                    attributes: ["dn", "cn"]
                }).catch(() => ({ searchEntries: [] }));
                resolvedGroups = (grpEntries || []).map((g) => g.dn || firstLdapAttr(g, "cn")).filter(Boolean);
            }
        } finally {
            await lookupClient.unbind().catch(() => {});
        }

        const userClient = createLdapClient(adCfg);
        try {
            await userClient.bind(entry.dn, cleanPass);
        } finally {
            await userClient.unbind().catch(() => {});
        }

        const role = mapGroupsToRole(resolvedGroups, adCfg);
        return {
            upn: `${shortUser}@${adCfg.domainSuffix}`,
            samAccountName: shortUser,
            adDisplayName: firstLdapAttr(entry, "displayName", "cn"),
            adDepartment: firstLdapAttr(entry, "department", "ou"),
            adTitle: firstLdapAttr(entry, "title"),
            role,
            roleLabel: ROLE_LABELS[role]
        };
    }

    // Samba AD DC / Windows Active Directory flow
    const upn = normalizeUserPrincipal(usernameInput, adCfg);
    const samAccountName = upn.split("@")[0];

    const userClient = createLdapClient(adCfg);
    try {
        await userClient.bind(upn, cleanPass);
    } finally {
        await userClient.unbind().catch(() => {});
    }

    const lookupClient = createLdapClient(adCfg);
    if (!adCfg.bindPassword) {
        throw new Error("AD_BIND_PASSWORD nije konfiguriran u login.env.");
    }

    let entry = null;
    try {
        await lookupClient.bind(adCfg.bindDN, adCfg.bindPassword);
        const safeSam = escapeLdapFilter(samAccountName);
        const { searchEntries } = await lookupClient.search(adCfg.baseDN, {
            scope: "sub",
            filter: `(&(objectClass=user)(sAMAccountName=${safeSam}))`,
            attributes: ["dn", "cn", "displayName", "memberOf", "department", "title"]
        });
        entry = searchEntries && searchEntries[0] ? searchEntries[0] : null;
    } finally {
        await lookupClient.unbind().catch(() => {});
    }

    const role = mapGroupsToRole(ldapAttrList(entry, "memberOf"), adCfg);

    return {
        upn,
        samAccountName,
        adDisplayName: firstLdapAttr(entry, "displayName", "cn"),
        adDepartment: firstLdapAttr(entry, "department", "ou"),
        adTitle: firstLdapAttr(entry, "title"),
        role,
        roleLabel: ROLE_LABELS[role]
    };
}

function timingSafePasswordEquals(input, expected) {
    const a = Buffer.from(String(input), "utf8");
    const b = Buffer.from(String(expected), "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

function authenticateLocal(password) {
    const clean = String(password || "").trim();
    let role = null;
    for (const [expectedPwd, mappedRole] of authConfig.accessPasswordEntries) {
        if (timingSafePasswordEquals(clean, expectedPwd)) {
            role = mappedRole;
        }
    }
    if (!role) {
        throw new Error("Neispravna lokalna pristupna lozinka.");
    }
    return {
        upn: null,
        samAccountName: null,
        adDisplayName: null,
        adDepartment: null,
        adTitle: null,
        role,
        roleLabel: ROLE_LABELS[role]
    };
}

function getAuthConfig() {
    const ldapSupported = isLdapSupportedPlatform();
    return {
        ldapSupported,
        authMode: ldapSupported ? authConfig.authMode : "local",
        directoryType: authConfig.directoryType,
        ldapReady: ldapSupported && Boolean(Client),
        configPath: activeEnvFilePath || resolveWritableEnvPath(),
        writableConfigPath: resolveWritableEnvPath(),
        localAdminPassword: authConfig.localAdminPassword,
        localCommanderPassword: authConfig.localCommanderPassword,
        localOperatorPassword: authConfig.localOperatorPassword,
        defaultLockedChannelPin: authConfig.defaultLockedChannelPin,
        adUrl: authConfig.ad.url,
        adBaseDN: authConfig.ad.baseDN,
        adDomain: authConfig.ad.domainSuffix,
        adNetbios: authConfig.ad.netbiosDomain,
        adBindDN: authConfig.ad.bindDN,
        adBindPassword: authConfig.ad.bindPassword,
        adUserFilter: authConfig.ad.userFilter,
        adTlsRejectUnauthorized: authConfig.ad.tlsRejectUnauthorized,
        adGroupAdmin: authConfig.ad.groups.admin,
        adGroupCommander: authConfig.ad.groups.commander,
        adGroupOperator: authConfig.ad.groups.operator
    };
}

function serializeLoginEnv(cfg) {
    const cleanLine = (v) => String(v ?? "").replace(/[\r\n]+/g, " ").trim();
    return [
        "# Konfiguracija autentikacije TCS Poslužitelja (Windows i Linux)",
        "# Podržani načini: AUTH_MODE=local | ldap",
        "# Tip direktorija (za ldap): AD_DIRECTORY_TYPE=samba | openldap",
        `AUTH_MODE=${cfg.authMode === "ldap" ? "ldap" : "local"}`,
        `AD_DIRECTORY_TYPE=${cfg.directoryType === "openldap" ? "openldap" : "samba"}`,
        "",
        "# Lokalne pristupne lozinke po ulogama",
        `LOCAL_ADMIN_PASSWORD=${cleanLine(cfg.localAdminPassword)}`,
        `LOCAL_COMMANDER_PASSWORD=${cleanLine(cfg.localCommanderPassword)}`,
        `LOCAL_OPERATOR_PASSWORD=${cleanLine(cfg.localOperatorPassword)}`,
        `DEFAULT_LOCKED_CHANNEL_PIN=${cleanLine(cfg.defaultLockedChannelPin) || "1234"}`,
        "",
        "# Active Directory / Samba AD / OpenLDAP postavke",
        `AD_LDAP_URL=${cleanLine(cfg.adUrl)}`,
        `AD_BASE_DN=${cleanLine(cfg.adBaseDN)}`,
        `AD_DOMAIN=${cleanLine(cfg.adDomain)}`,
        `AD_NETBIOS=${cleanLine(cfg.adNetbios)}`,
        `AD_BIND_DN=${cleanLine(cfg.adBindDN)}`,
        `AD_BIND_PASSWORD=${String(cfg.adBindPassword ?? "").replace(/[\r\n]+/g, "")}`,
        `AD_USER_FILTER=${cleanLine(cfg.adUserFilter)}`,
        `AD_TLS_REJECT_UNAUTHORIZED=${cfg.adTlsRejectUnauthorized ? "true" : "false"}`,
        `AD_GROUP_ADMIN=${cleanLine(cfg.adGroupAdmin)}`,
        `AD_GROUP_COMMANDER=${cleanLine(cfg.adGroupCommander)}`,
        `AD_GROUP_OPERATOR=${cleanLine(cfg.adGroupOperator)}`,
        ""
    ].join("\n");
}

function saveAuthConfig(payload = {}) {
    if (!isLdapSupportedPlatform()) {
        return { ok: false, error: "LDAP/Samba autentikacija je dostupna isključivo u Linux verziji." };
    }
    const merged = {
        ...getAuthConfig(),
        ...(payload && typeof payload === "object" ? payload : {})
    };
    merged.authMode = String(merged.authMode || "local").trim().toLowerCase() === "ldap" ? "ldap" : "local";
    merged.directoryType = String(merged.directoryType || "samba").trim().toLowerCase() === "openldap" ? "openldap" : "samba";

    const targetPath = resolveWritableEnvPath();
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    writeFileAtomic(targetPath, serializeLoginEnv(merged), "utf8");

    process.env.AUTH_MODE = merged.authMode;
    process.env.AD_DIRECTORY_TYPE = merged.directoryType;
    process.env.LOCAL_ADMIN_PASSWORD = String(merged.localAdminPassword || "").trim();
    process.env.LOCAL_COMMANDER_PASSWORD = String(merged.localCommanderPassword || "").trim();
    process.env.LOCAL_OPERATOR_PASSWORD = String(merged.localOperatorPassword || "").trim();
    process.env.DEFAULT_LOCKED_CHANNEL_PIN = String(merged.defaultLockedChannelPin || "1234").trim() || "1234";
    process.env.AD_LDAP_URL = String(merged.adUrl || "").trim();
    process.env.AD_BASE_DN = String(merged.adBaseDN || "").trim();
    process.env.AD_DOMAIN = String(merged.adDomain || "").trim();
    process.env.AD_NETBIOS = String(merged.adNetbios || "").trim();
    process.env.AD_BIND_DN = String(merged.adBindDN || "").trim();
    process.env.AD_BIND_PASSWORD = String(merged.adBindPassword ?? "");
    process.env.AD_USER_FILTER = String(merged.adUserFilter || "").trim();
    process.env.AD_TLS_REJECT_UNAUTHORIZED = merged.adTlsRejectUnauthorized ? "true" : "false";
    process.env.AD_GROUP_ADMIN = String(merged.adGroupAdmin || "").trim();
    process.env.AD_GROUP_COMMANDER = String(merged.adGroupCommander || "").trim();
    process.env.AD_GROUP_OPERATOR = String(merged.adGroupOperator || "").trim();

    activeEnvFilePath = targetPath;
    authConfig = readAuthConfigFromEnv();

    if (activeServerInfo) {
        activeServerInfo.authMode = authConfig.authMode;
        activeServerInfo.directoryType = authConfig.directoryType;
    }

    if (typeof activeEmitLogFn === "function") {
        const modeDesc = authConfig.authMode === "ldap"
            ? `${authConfig.directoryType === "openldap" ? "OPENLDAP" : "SAMBA AD"} (${authConfig.ad.url})`
            : "LOCAL";
        activeEmitLogFn("SIGURNOST", `Ažurirane postavke autentikacije -> ${modeDesc} (${targetPath})`, "success");
    }

    return { ok: true, config: getAuthConfig(), configPath: targetPath };
}

function saveLocalAuthConfig(payload = {}) {
    const adminPwd = String(payload?.localAdminPassword ?? authConfig.localAdminPassword ?? "").trim().slice(0, 80);
    const cmdPwd = String(payload?.localCommanderPassword ?? authConfig.localCommanderPassword ?? "").trim().slice(0, 80);
    const opPwd = String(payload?.localOperatorPassword ?? authConfig.localOperatorPassword ?? "").trim().slice(0, 80);
    const pin = String(payload?.defaultLockedChannelPin ?? authConfig.defaultLockedChannelPin ?? "1234").trim().slice(0, 20) || "1234";

    if (!adminPwd || !cmdPwd || !opPwd) {
        return { ok: false, error: "Sve tri pristupne lozinke (Administrator, Zapovjednik, Operater) moraju biti popunjene." };
    }
    const lowerSet = new Set([adminPwd.toLowerCase(), cmdPwd.toLowerCase(), opPwd.toLowerCase()]);
    if (lowerSet.size < 3) {
        return { ok: false, error: "Lozinke za Administratora, Zapovjednika i Operatera moraju biti međusobno različite." };
    }

    ensureStorageDirs();
    const record = {
        localAdminPassword: adminPwd,
        localCommanderPassword: cmdPwd,
        localOperatorPassword: opPwd,
        defaultLockedChannelPin: pin,
        updatedAt: new Date().toISOString()
    };
    writeFileAtomic(LOCAL_AUTH_FILE_PATH, JSON.stringify(record, null, 2), "utf8");
    try { fs.chmodSync(LOCAL_AUTH_FILE_PATH, 0o600); } catch (_) {}

    process.env.LOCAL_ADMIN_PASSWORD = adminPwd;
    process.env.LOCAL_COMMANDER_PASSWORD = cmdPwd;
    process.env.LOCAL_OPERATOR_PASSWORD = opPwd;
    process.env.DEFAULT_LOCKED_CHANNEL_PIN = pin;
    authConfig = readAuthConfigFromEnv();

    if (typeof activeEmitLogFn === "function") {
        activeEmitLogFn("SIGURNOST", "Ažurirane lokalne pristupne lozinke i zadani PIN (primijenjeno odmah).", "success");
    }
    return { ok: true, config: getAuthConfig(), configPath: LOCAL_AUTH_FILE_PATH };
}

async function testLdapConnection(candidate = {}) {
    if (!isLdapSupportedPlatform()) {
        return { ok: false, error: "LDAP/Samba autentikacija je dostupna isključivo u Linux verziji." };
    }
    if (!Client) {
        return { ok: false, error: "Paket 'ldapts' nije instaliran." };
    }
    const base = getAuthConfig();
    const url = String(candidate.adUrl ?? base.adUrl ?? "").trim();
    const baseDN = String(candidate.adBaseDN ?? base.adBaseDN ?? "").trim();
    const bindDN = String(candidate.adBindDN ?? base.adBindDN ?? "").trim();
    const bindPassword = String(candidate.adBindPassword ?? base.adBindPassword ?? "");
    const directoryType = String(candidate.directoryType ?? base.directoryType ?? "samba").trim().toLowerCase();
    const tlsRejectUnauthorized = Boolean(candidate.adTlsRejectUnauthorized ?? base.adTlsRejectUnauthorized);

    if (!url) return { ok: false, error: "LDAP/LDAPS URL nije unesen." };
    if (!baseDN) return { ok: false, error: "Base DN nije unesen." };
    if (directoryType === "samba" && (!bindDN || !bindPassword)) {
        return { ok: false, error: "Za Samba AD / Active Directory potrebno je unijeti Bind DN i Bind lozinku." };
    }

    const started = Date.now();
    const client = createLdapClient({ url, tlsRejectUnauthorized });
    try {
        if (bindDN) {
            await client.bind(bindDN, bindPassword);
        }
        const { searchEntries } = await client.search(baseDN, {
            scope: "base",
            filter: "(objectClass=*)",
            attributes: ["dn", "namingContexts", "dc", "o"]
        });
        const latencyMs = Date.now() - started;
        return {
            ok: true,
            latencyMs,
            directoryType,
            baseFound: Array.isArray(searchEntries) && searchEntries.length > 0,
            message: `Veza uspješna (${latencyMs} ms) — Base DN pronađen (${baseDN}).`
        };
    } catch (err) {
        return {
            ok: false,
            error: err && err.message ? err.message : String(err)
        };
    } finally {
        await client.unbind().catch(() => {});
    }
}

function startServer(onLog, port = 3000) {
    if (activeServerInfo) return activeServerInfo;

    ensureStorageDirs();

    const lanIp = getLocalLanIp();
    const hostname = os.hostname();
    const startedAt = Date.now();
    const connectedUsers = new Map();
    const sessionTokens = new Map();
    const channelGroups = new Map();
    const customChannels = new Map();
    const mainChannelMessages = [];
    const directMessages = {};
    const sharedFiles = [];
    const orders = [];
    const boardTasks = [];
    const sitreps = [];
    const tacticalMap = {
        items: [],
        allowAllEdit: true,
        updatedAt: null
    };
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
        if (Array.isArray(parsed.channelGroups)) {
            parsed.channelGroups.forEach((grp, idx) => {
                if (grp && grp.id && grp.name) {
                    channelGroups.set(String(grp.id), {
                        id: String(grp.id),
                        name: String(grp.name).trim().slice(0, 60),
                        order: typeof grp.order === "number" ? grp.order : idx,
                        createdBy: grp.createdBy || null,
                        createdAt: grp.createdAt || new Date().toISOString()
                    });
                }
            });
        }
        if (Array.isArray(parsed.customChannels)) {
            parsed.customChannels.forEach((ch) => {
                if (ch && ch.id && ch.id !== "glavni-kanal") {
                    const isPriv = Boolean(ch.isPrivate);
                    const rawGrpId = ch.groupId ? String(ch.groupId) : null;
                    customChannels.set(ch.id, {
                        ...ch,
                        groupId: rawGrpId && channelGroups.has(rawGrpId) ? rawGrpId : null,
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
        if (Array.isArray(parsed.sitreps)) {
            parsed.sitreps.slice(0, 200).forEach((s) => {
                if (s && s.id && s.targetType) sitreps.push(s);
            });
        }
        if (parsed.tacticalMap && typeof parsed.tacticalMap === "object") {
            if (Array.isArray(parsed.tacticalMap.items)) {
                tacticalMap.items = parsed.tacticalMap.items
                    .filter((it) => it && it.id && it.kind)
                    .slice(0, 400);
            }
            if (typeof parsed.tacticalMap.allowAllEdit === "boolean") {
                tacticalMap.allowAllEdit = parsed.tacticalMap.allowAllEdit;
            }
            if (parsed.tacticalMap.updatedAt) {
                tacticalMap.updatedAt = parsed.tacticalMap.updatedAt;
            }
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
                channelGroups: Array.from(channelGroups.values()),
                customChannels: Array.from(customChannels.values()),
                directMessages,
                sharedFiles,
                orders,
                boardTasks,
                sitreps,
                tacticalMap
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

    const countBackupSnapshots = () => {
        try {
            if (fs.existsSync(BACKUPS_DIR)) {
                return fs.readdirSync(BACKUPS_DIR).filter((f) => f.startsWith("snapshot-")).length;
            }
        } catch (_) {}
        return 0;
    };

    const getStats = () => ({
        onlineCount: connectedUsers.size,
        channelsCount: 1 + customChannels.size,
        messagesCount: totalMessages,
        snapshotsCount: countBackupSnapshots(),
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
    const disableTls = String(process.env.TCS_DISABLE_TLS || "").trim().toLowerCase() === "true" ||
        String(process.env.TCS_TLS || "").trim().toLowerCase() === "false";
    let tlsActive = false;
    let tlsFingerprint = "";
    let tlsCertPath = "";
    let server = null;

    if (!disableTls) {
        try {
            const certsDir = path.join(STORAGE_ROOT, "certs");
            const creds = ensureTlsCredentials(certsDir, { hostname, lanIp });
            server = https.createServer({ key: creds.key, cert: creds.cert }, app);
            tlsActive = true;
            tlsFingerprint = creds.fingerprint || "";
            tlsCertPath = creds.certPath || "";
        } catch (tlsErr) {
            emitLog("SIGURNOST", `TLS certifikat nije učitan (${tlsErr.message}) — fallback na HTTP.`, "warn");
            server = http.createServer(app);
        }
    } else {
        server = http.createServer(app);
    }

    const protocol = tlsActive ? "https" : "http";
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
            protocol,
            tls: tlsActive,
            tlsFingerprint,
            ldapSupported: isLdapSupportedPlatform(),
            authMode: isLdapSupportedPlatform() ? authConfig.authMode : "local",
            directoryType: isLdapSupportedPlatform() ? authConfig.directoryType : null,
            snapshotsCount,
            uploadsCount,
            ordersCount: orders.length,
            tasksCount: boardTasks.length,
            mapItemsCount: tacticalMap.items.length,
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

    // ==================== SATELLITE TILE PROXY & OFFLINE LAN CACHE ====================
    const inflightTileFetches = new Map();

    function fetchUpstreamTile(url, timeoutMs = 8000) {
        return new Promise((resolve, reject) => {
            const req = https.get(
                url,
                {
                    headers: {
                        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                        "Accept": "image/avif,image/webp,image/apng,image/png,image/jpeg,*/*;q=0.8",
                        "Accept-Language": "hr-HR,hr;q=0.9,en;q=0.8"
                    }
                },
                (resp) => {
                    if (resp.statusCode >= 300 && resp.statusCode < 400 && resp.headers.location) {
                        resp.resume();
                        fetchUpstreamTile(resp.headers.location, timeoutMs).then(resolve, reject);
                        return;
                    }
                    if (resp.statusCode !== 200) {
                        resp.resume();
                        reject(new Error(`HTTP ${resp.statusCode}`));
                        return;
                    }
                    const chunks = [];
                    resp.on("data", (c) => chunks.push(c));
                    resp.on("end", () => resolve(Buffer.concat(chunks)));
                }
            );
            req.setTimeout(timeoutMs, () => {
                req.destroy(new Error("Tile fetch timeout"));
            });
            req.on("error", reject);
        });
    }

    function getTileSourceUrl(style, z, x, y) {
        const sub = (x + y) & 3;
        if (style === "g-hybrid") {
            return `https://mt${sub}.google.com/vt/lyrs=y&hl=hr&x=${x}&y=${y}&z=${z}`;
        }
        if (style === "g-sat") {
            return `https://mt${sub}.google.com/vt/lyrs=s&x=${x}&y=${y}&z=${z}`;
        }
        if (style === "g-streets") {
            return `https://mt${sub}.google.com/vt/lyrs=m&hl=hr&x=${x}&y=${y}&z=${z}`;
        }
        if (style === "g-terrain") {
            return `https://mt${sub}.google.com/vt/lyrs=p&hl=hr&x=${x}&y=${y}&z=${z}`;
        }
        if (style === "satellite") {
            return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
        }
        if (style === "topo") {
            return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`;
        }
        return null;
    }

    const ALLOWED_TILE_STYLES = new Set(["g-hybrid", "g-sat", "g-streets", "g-terrain", "satellite", "topo"]);

    async function loadOrFetchTile(style, z, x, y) {
        const safeStyle = ALLOWED_TILE_STYLES.has(style) ? style : "g-hybrid";
        const tileDir = path.join(MAP_TILES_DIR, safeStyle, String(z), String(x));
        const tilePath = path.join(tileDir, `${y}.tile`);
        const legacyJpgPath = path.join(tileDir, `${y}.jpg`);

        if (fs.existsSync(tilePath)) {
            return fs.readFileSync(tilePath);
        }
        if (fs.existsSync(legacyJpgPath)) {
            return fs.readFileSync(legacyJpgPath);
        }

        const key = `${safeStyle}/${z}/${x}/${y}`;
        if (inflightTileFetches.has(key)) {
            return inflightTileFetches.get(key);
        }

        const upstreamUrl = getTileSourceUrl(safeStyle, z, x, y);
        if (!upstreamUrl) return null;

        const promise = fetchUpstreamTile(upstreamUrl)
            .then((buf) => {
                if (buf && buf.length > 120) {
                    fs.mkdirSync(tileDir, { recursive: true });
                    writeFileAtomic(tilePath, buf, null);
                    return buf;
                }
                throw new Error("Prazan tile");
            })
            .finally(() => {
                inflightTileFetches.delete(key);
            });

        inflightTileFetches.set(key, promise);
        return promise;
    }

    function detectTileMime(buf) {
        if (buf && buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
            return "image/png";
        }
        return "image/jpeg";
    }

    function countCachedTiles(dir) {
        let count = 0;
        let bytes = 0;
        const walk = (d) => {
            if (!fs.existsSync(d)) return;
            for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
                const full = path.join(d, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.name.endsWith(".tile") || entry.name.endsWith(".jpg") || entry.name.endsWith(".png")) {
                    count += 1;
                    try { bytes += fs.statSync(full).size; } catch (_) {}
                }
            }
        };
        walk(dir);
        return { count, mb: Math.round((bytes / (1024 * 1024)) * 10) / 10 };
    }

    app.get("/api/map-tiles-stats", (_req, res) => {
        const stats = countCachedTiles(MAP_TILES_DIR);
        res.json({ ok: true, ...stats });
    });

    app.get("/api/map-tiles/:style/:z/:x/:y", async (req, res) => {
        const style = String(req.params.style || "g-hybrid").toLowerCase();
        const z = Number.parseInt(req.params.z, 10);
        const x = Number.parseInt(req.params.x, 10);
        const y = Number.parseInt(req.params.y, 10);
        if (
            !ALLOWED_TILE_STYLES.has(style) ||
            !Number.isInteger(z) || z < 0 || z > 20 ||
            !Number.isInteger(x) || x < 0 || x >= (1 << z) ||
            !Number.isInteger(y) || y < 0 || y >= (1 << z)
        ) {
            return res.status(400).send("Neispravne koordinate pločice.");
        }

        try {
            const buf = await loadOrFetchTile(style, z, x, y);
            res.setHeader("Access-Control-Allow-Origin", "*");
            res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
            res.setHeader("Content-Type", detectTileMime(buf));
            res.setHeader("Cache-Control", "public, max-age=604800");
            return res.send(buf);
        } catch (_) {
            return res.status(404).send("Pločica nije dostupna offline.");
        }
    });

    app.post("/api/map-tiles-prefetch", express.json({ limit: "256kb" }), async (req, res) => {
        const rawStyle = String(req.body?.style || "g-hybrid").toLowerCase();
        const style = ALLOWED_TILE_STYLES.has(rawStyle) ? rawStyle : "g-hybrid";
        const tiles = Array.isArray(req.body?.tiles) ? req.body.tiles.slice(0, 220) : [];
        let downloaded = 0;
        let failed = 0;

        const queue = [...tiles];
        const workers = Array.from({ length: 6 }, async () => {
            while (queue.length > 0) {
                const t = queue.shift();
                if (!t) continue;
                const z = Number.parseInt(t.z, 10);
                const x = Number.parseInt(t.x, 10);
                const y = Number.parseInt(t.y, 10);
                if (!Number.isInteger(z) || z < 0 || z > 20 || !Number.isInteger(x) || !Number.isInteger(y)) continue;
                try {
                    await loadOrFetchTile(style, z, x, y);
                    downloaded += 1;
                } catch (_) {
                    failed += 1;
                }
            }
        });
        await Promise.all(workers);

        const stats = countCachedTiles(MAP_TILES_DIR);
        emitLog("KARTA", `Offline cache karte (${style}): preuzeto ${downloaded} pločica (ukupno ${stats.count}, ${stats.mb} MB).`, "info");
        res.json({ ok: true, downloaded, failed, ...stats });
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

    function canUserSeeSitrep(sitrep, user) {
        if (!sitrep || !user) return false;
        const myKey = getUserKey(user);
        if (myKey && sitrep.authorKey && sitrep.authorKey === myKey) return true;
        if (sitrep.targetType === "user") {
            return Boolean(myKey && sitrep.targetKey && sitrep.targetKey === myKey);
        }
        if (sitrep.targetType === "channel") {
            return Boolean(user.joinedChannelId && sitrep.targetChannelId && sitrep.targetChannelId === user.joinedChannelId);
        }
        if (sitrep.targetType === "commanders") {
            return user.role === "admin" || user.role === "commander";
        }
        return false;
    }

    function getVisibleSitrepsForUser(user) {
        if (!user) return [];
        return sitreps.filter((s) => canUserSeeSitrep(s, user)).slice(0, 150);
    }

    function broadcastSitrepsPerUser() {
        for (const [sockId, user] of connectedUsers.entries()) {
            io.to(sockId).emit("sitreps-update", getVisibleSitrepsForUser(user));
        }
    }

    function getSortedChannelGroups() {
        return Array.from(channelGroups.values()).sort((a, b) => {
            const ao = typeof a.order === "number" ? a.order : 0;
            const bo = typeof b.order === "number" ? b.order : 0;
            if (ao !== bo) return ao - bo;
            return String(a.name || "").localeCompare(String(b.name || ""), "hr");
        });
    }

    function normalizeGroupId(rawGroupId) {
        const gid = String(rawGroupId || "").trim();
        return gid && channelGroups.has(gid) ? gid : null;
    }

    function buildSyncSnapshot(forUser = null) {
        return {
            users: Array.from(connectedUsers.values()),
            channelGroups: getSortedChannelGroups(),
            channels: Array.from(customChannels.values()),
            mainMessages: mainChannelMessages.slice(-HISTORY_SYNC_LIMIT),
            sharedFiles: sharedFiles.slice(0, 200),
            orders: orders.slice(0, 100),
            boardTasks: boardTasks.slice(0, 150),
            sitreps: forUser ? getVisibleSitrepsForUser(forUser) : [],
            tacticalMap: forUser && forUser.role === "admin"
                ? {
                    items: tacticalMap.items.slice(0, 400),
                    allowAllEdit: false,
                    updatedAt: tacticalMap.updatedAt
                }
                : {
                    items: [],
                    allowAllEdit: false,
                    updatedAt: null
                },
            directMessagesByPeerKey: forUser ? getDmHistoryForUser(forUser) : {}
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
                const authResult = authConfig.authMode === "ldap"
                    ? await authenticateAgainstSambaAd(loginIdentifier, userData.password)
                    : authenticateLocal(userData.password);

                const sessionToken = crypto.randomBytes(24).toString("hex");
                const isLdapAuth = authConfig.authMode === "ldap";
                const user = {
                    id: userData.id,
                    username: authResult.samAccountName || userData.username || String(userData.name || "").toLowerCase().replace(/\s+/g, "."),
                    name: isLdapAuth
                        ? (authResult.adDisplayName || authResult.samAccountName || userData.name || "Operater")
                        : (userData.name || authResult.adDisplayName || userData.username || "Operater"),
                    rank: userData.rank ? String(userData.rank).trim() : "",
                    unit: isLdapAuth
                        ? (authResult.adDepartment || userData.unit || "TCS")
                        : (userData.unit || authResult.adDepartment || "TCS"),
                    adAccount: authResult.upn,
                    role: authResult.role,
                    roleLabel: authResult.roleLabel,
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
                    name: user.name,
                    unit: user.unit,
                    username: user.username,
                    adAccount: user.adAccount,
                    sessionToken,
                    users: snapshot.users,
                    channelGroups: snapshot.channelGroups,
                    channels: snapshot.channels,
                    mainMessages: snapshot.mainMessages,
                    sharedFiles: snapshot.sharedFiles,
                    orders: snapshot.orders,
                    boardTasks: snapshot.boardTasks,
                    sitreps: snapshot.sitreps,
                    tacticalMap: snapshot.tacticalMap,
                    directMessagesByPeerKey: snapshot.directMessagesByPeerKey
                });

                emitLog(
                    "PRIJAVA",
                    `${user.name}${user.unit && user.unit !== "TCS" ? ` (${user.unit})` : ""} [${user.roleLabel}] prijavljen (${authConfig.authMode === "ldap" ? authConfig.directoryType.toUpperCase() : "LOCAL"}, IP: ${clientIp}).`,
                    "success",
                    "user-join"
                );

                customChannels.forEach((ch) => {
                    socket.emit("channel-created", ch);
                });

                if (mainChannelMessages.length > 0) {
                    socket.emit("history-sync", {
                        channelId: "glavni-kanal",
                        messages: mainChannelMessages.slice(-HISTORY_SYNC_LIMIT)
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
                    message: authConfig.authMode === "ldap"
                        ? "Neuspješna LDAP / Samba AD autentikacija. Provjerite korisnički račun i lozinku."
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

            const resumedUser = {
                id: saved.id,
                username: saved.username || String(saved.name || "").toLowerCase().replace(/\s+/g, "."),
                name: payload?.name || saved.name,
                rank: payload?.rank || saved.rank,
                unit: payload?.unit || saved.unit,
                adAccount: saved.adAccount,
                role: saved.role,
                roleLabel: saved.roleLabel,
                availability: payload?.availability || saved.availability || "active",
                ip: clientIp,
                joinedChannelId: validCh,
                joinedChannelName: validChName
            };

            removeDuplicateUserSockets(resumedUser.id, socket.id);
            connectedUsers.set(socket.id, resumedUser);
            sessionTokens.set(token, { ...resumedUser, token, expiresAt: Date.now() + SESSION_TTL_MS });
            saveSessions();

            const snapshot = buildSyncSnapshot(resumedUser);
            socket.emit("session-resumed", {
                joinedChannelId: validCh,
                users: snapshot.users,
                channelGroups: snapshot.channelGroups,
                channels: snapshot.channels,
                mainMessages: snapshot.mainMessages,
                sharedFiles: snapshot.sharedFiles,
                orders: snapshot.orders,
                boardTasks: snapshot.boardTasks,
                sitreps: snapshot.sitreps,
                tacticalMap: snapshot.tacticalMap,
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

            const order = {
                id: `ord-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
                title: title.slice(0, 120),
                priority,
                text: text.slice(0, 1500),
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
            io.emit("orders-update", orders);
            emitLog("ZAPOVIJED", `[${priority.toUpperCase()}] ${order.author} → ${targetLabel}: "${order.title}"`, priority === "hitno" ? "warn" : "info");
        });

        socket.on("ack-order", (payload) => {
            const current = connectedUsers.get(socket.id);
            const orderId = String(payload?.orderId || "").trim();
            if (!current || !orderId) return;
            const target = orders.find((o) => o.id === orderId);
            if (!target) return;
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
                io.emit("orders-update", orders);
                emitLog("ACK", `${current.rank} ${current.name} označio da je upoznat sa zapovijedi: "${target.title}".`, "success");
            } else if (!wantsChecked && existingIdx !== -1) {
                target.acks.splice(existingIdx, 1);
                saveStateSnapshot(false);
                io.emit("orders-update", orders);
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
            const removed = orders.splice(idx, 1)[0];
            saveStateSnapshot(false);
            io.emit("orders-update", orders);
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

            const task = {
                id: `tsk-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
                title: title.slice(0, 200),
                priority,
                assignee,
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
            io.emit("tasks-update", boardTasks);
            emitLog("PLOČA", `${task.author} dodao zadaću: "${task.title}".`, "info");
        });

        socket.on("toggle-task", (payload) => {
            const current = connectedUsers.get(socket.id);
            const taskId = String(payload?.taskId || "").trim();
            if (!current || !taskId) return;
            const task = boardTasks.find((t) => t.id === taskId);
            if (!task) return;
            task.done = !task.done;
            if (task.done) {
                task.doneBy = `${current.rank} ${current.name}`.trim();
                task.doneAt = nowTime();
            } else {
                task.doneBy = "";
                task.doneAt = "";
            }
            saveStateSnapshot(false);
            io.emit("tasks-update", boardTasks);
        });

        socket.on("delete-task", (payload) => {
            const current = connectedUsers.get(socket.id);
            const taskId = String(payload?.taskId || "").trim();
            if (!current || !taskId) return;
            const idx = boardTasks.findIndex((t) => t.id === taskId);
            if (idx === -1) return;
            const task = boardTasks[idx];
            const canDel = current.role === "admin" || current.role === "commander" || task.authorKey === getUserKey(current);
            if (!canDel) {
                socket.emit("permission-denied", { message: "Možete obrisati samo vlastite zadaće." });
                return;
            }
            boardTasks.splice(idx, 1);
            saveStateSnapshot(false);
            io.emit("tasks-update", boardTasks);
        });

        socket.on("create-sitrep", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current || !payload) return;

            const rawType = String(payload.targetType || "").trim().toLowerCase();
            if (!["user", "channel", "commanders"].includes(rawType)) {
                socket.emit("permission-denied", { message: "Odaberite valjanog primatelja za taktičko izvješće." });
                return;
            }

            const allowedReportTypes = new Set(["sitrep", "medevac", "uxo", "salute", "logreq"]);
            const reportType = allowedReportTypes.has(String(payload.reportType || "").trim().toLowerCase())
                ? String(payload.reportType).trim().toLowerCase()
                : "sitrep";

            const allowedPriorities = new Set(["normal", "priority", "urgent"]);
            const defaultPriority = (reportType === "medevac" || reportType === "uxo")
                ? "urgent"
                : (reportType === "salute" ? "priority" : "normal");
            const priority = allowedPriorities.has(String(payload.priority || "").trim().toLowerCase())
                ? String(payload.priority).trim().toLowerCase()
                : defaultPriority;

            // Sanitize structured NATO report fields (up to 12 fields)
            const fields = [];
            if (Array.isArray(payload.fields)) {
                for (const item of payload.fields.slice(0, 12)) {
                    if (!item || typeof item !== "object") continue;
                    const key = String(item.key || "").trim().slice(0, 40);
                    const label = String(item.label || key).trim().slice(0, 80);
                    const value = String(item.value || "").trim().slice(0, 400);
                    if (label && value) {
                        fields.push({ key, label, value });
                    }
                }
            }

            const comms = String(payload.comms || "").trim().slice(0, 200);
            const personnel = String(payload.personnel || "").trim().slice(0, 250);
            const gear = String(payload.gear || "").trim().slice(0, 250);
            const notes = String(payload.notes || "").trim().slice(0, 400);

            if (fields.length === 0 && !comms && !personnel && !gear && !notes) return;

            let targetKey = "";
            let targetChannelId = "";
            let targetLabel = "";

            if (rawType === "user") {
                targetKey = String(payload.targetKey || "").trim().toLowerCase();
                if (!targetKey) {
                    socket.emit("permission-denied", { message: "Odaberite korisnika kojem šaljete izvješće." });
                    return;
                }
                targetLabel = String(payload.targetLabel || targetKey).trim().slice(0, 120);
            } else if (rawType === "channel") {
                targetChannelId = String(payload.targetChannelId || "").trim();
                const ch = customChannels.get(targetChannelId);
                if (!ch) {
                    socket.emit("permission-denied", { message: "Odabrani kanal za izvješće ne postoji." });
                    return;
                }
                if (ch.isPrivate && current.joinedChannelId !== targetChannelId && current.role !== "admin" && current.role !== "commander") {
                    socket.emit("permission-denied", { message: "Morate biti član zaključanog kanala da biste mu poslali izvješće." });
                    return;
                }
                targetLabel = `Kanal: ${ch.name}${ch.isPrivate ? " (PRIVATE)" : ""}`;
            } else {
                targetLabel = "Zapovjednici i Administratori (ZAP / ADM)";
            }

            const record = {
                id: `sit-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
                reportType,
                priority,
                targetType: rawType,
                targetKey,
                targetChannelId,
                targetLabel,
                fields,
                comms,
                personnel,
                gear,
                notes,
                author: `${current.rank} ${current.name}`.trim(),
                authorUnit: current.unit || "",
                authorKey: getUserKey(current),
                time: nowTime(),
                date: nowDateStamp(),
                createdAt: new Date().toISOString()
            };

            sitreps.unshift(record);
            if (sitreps.length > 200) sitreps.length = 200;
            saveStateSnapshot(false);
            broadcastSitrepsPerUser();

            const logTagMap = {
                sitrep: "SITREP",
                medevac: "MEDEVAC",
                uxo: "UXO ID",
                salute: "SALUTE",
                logreq: "LOGREQ"
            };
            const logTag = logTagMap[reportType] || "SITREP";
            const logLevel = priority === "urgent" ? "warn" : "info";
            emitLog(logTag, `${record.author} poslao ${logTag} izvješće → ${record.targetLabel}.`, logLevel);
        });

        socket.on("delete-sitrep", (payload) => {
            const current = connectedUsers.get(socket.id);
            const sitrepId = String(payload?.sitrepId || "").trim();
            if (!current || !sitrepId) return;
            const idx = sitreps.findIndex((s) => s.id === sitrepId);
            if (idx === -1) return;
            const target = sitreps[idx];
            const myKey = getUserKey(current);
            const canDel = Boolean(myKey && target.authorKey === myKey);
            if (!canDel) {
                socket.emit("permission-denied", { message: "Taktičko izvješće može obrisati samo korisnik koji ga je kreirao." });
                return;
            }
            sitreps.splice(idx, 1);
            saveStateSnapshot(false);
            broadcastSitrepsPerUser();
        });

        function sanitizeMapItem(raw, current) {
            if (!raw || typeof raw !== "object") return null;
            const allowedKinds = new Set(["unit", "arrow", "line", "zone", "circle", "label"]);
            const kind = String(raw.kind || "").toLowerCase();
            if (!allowedKinds.has(kind)) return null;

            const allowedAff = new Set(["friendly", "hostile", "neutral", "unknown"]);
            const affiliation = allowedAff.has(String(raw.affiliation || "").toLowerCase())
                ? String(raw.affiliation).toLowerCase()
                : "friendly";

            const allowedSymbols = new Set([
                "infantry", "armor", "vehicle", "heli", "artillery", "airdef",
                "hq", "recon", "logistics", "medical", "checkpoint", "hazard"
            ]);
            const symbol = allowedSymbols.has(String(raw.symbol || "").toLowerCase())
                ? String(raw.symbol).toLowerCase()
                : "infantry";

            const id = String(raw.id || "").trim().slice(0, 64) || `map-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
            const label = String(raw.label || "").trim().slice(0, 80);
            const notes = String(raw.notes || "").trim().slice(0, 300);

            const clampNum = (v, min, max, fallback) => {
                const n = Number(v);
                return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
            };

            const item = {
                id,
                kind,
                affiliation,
                label,
                notes,
                dashed: Boolean(raw.dashed),
                author: `${current.rank} ${current.name}`.trim(),
                authorKey: getUserKey(current),
                time: nowTime(),
                updatedAt: new Date().toISOString()
            };

            const allowedEchelons = new Set(["", "squad", "platoon", "company", "battalion", "regiment", "brigade", "division"]);
            const echelon = allowedEchelons.has(String(raw.echelon || "").toLowerCase())
                ? String(raw.echelon || "").toLowerCase()
                : "";

            if (kind === "unit" || kind === "circle" || kind === "label") {
                item.lon = Math.round(clampNum(raw.lon, 11.0, 22.0, 15.9819) * 100000) / 100000;
                item.lat = Math.round(clampNum(raw.lat, 40.5, 48.0, 45.8150) * 100000) / 100000;
                if (kind === "unit") {
                    item.symbol = symbol;
                    item.echelon = echelon;
                    item.rotation = Math.round(clampNum(raw.rotation, 0, 359, 0));
                    item.scale = Math.round(clampNum(raw.scale, 0.7, 1.8, 1.0) * 100) / 100;
                    item.showHeading = Boolean(raw.showHeading);
                    item.altitudeM = Math.round(clampNum(raw.altitudeM, 0, 15000, symbol === "heli" ? 400 : 0));
                } else if (kind === "circle") {
                    item.radiusKm = Math.round(clampNum(raw.radiusKm, 0.1, 300, 15) * 100) / 100;
                }
            } else {
                const pts = Array.isArray(raw.points) ? raw.points : [];
                const cleanPts = pts
                    .slice(0, 60)
                    .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
                    .map((p) => [
                        Math.round(clampNum(p[0], 11.0, 22.0, 16.0) * 100000) / 100000,
                        Math.round(clampNum(p[1], 40.5, 48.0, 45.0) * 100000) / 100000
                    ]);
                if (cleanPts.length < 2) return null;
                item.points = cleanPts;
            }
            return item;
        }

        function canEditTacticalMap(user) {
            return Boolean(user && user.role === "admin");
        }

        function broadcastTacticalMapToAdmins() {
            const payload = {
                items: tacticalMap.items.slice(0, 400),
                allowAllEdit: false,
                updatedAt: tacticalMap.updatedAt
            };
            for (const [sockId, user] of connectedUsers.entries()) {
                if (!user || user.role !== "admin") continue;
                const sock = io.sockets.sockets.get(sockId);
                if (sock) sock.emit("map-update", payload);
            }
        }

        socket.on("map-item-upsert", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current) return;
            if (!canEditTacticalMap(current)) {
                socket.emit("permission-denied", { message: "Taktička karta dostupna je isključivo glavnom administratoru." });
                return;
            }
            const clean = sanitizeMapItem(payload, current);
            if (!clean) return;

            const idx = tacticalMap.items.findIndex((it) => it.id === clean.id);
            const isNew = idx === -1;
            if (isNew) {
                tacticalMap.items.push(clean);
                if (tacticalMap.items.length > 400) {
                    tacticalMap.items = tacticalMap.items.slice(-400);
                }
            } else {
                tacticalMap.items[idx] = clean;
            }
            tacticalMap.updatedAt = new Date().toISOString();
            saveStateSnapshot(false);
            broadcastTacticalMapToAdmins();
            if (isNew) {
                emitLog("KARTA", `${clean.author} dodao element (${clean.kind}${clean.label ? `: ${clean.label}` : ""}) na taktičku kartu.`, "info");
            }
        });

        socket.on("map-item-delete", (payload) => {
            const current = connectedUsers.get(socket.id);
            const itemId = String(payload?.id || "").trim();
            if (!current || !itemId) return;
            if (!canEditTacticalMap(current)) {
                socket.emit("permission-denied", { message: "Taktička karta dostupna je isključivo glavnom administratoru." });
                return;
            }
            const idx = tacticalMap.items.findIndex((it) => it.id === itemId);
            if (idx === -1) return;
            const removed = tacticalMap.items.splice(idx, 1)[0];
            tacticalMap.updatedAt = new Date().toISOString();
            saveStateSnapshot(false);
            broadcastTacticalMapToAdmins();
            emitLog("KARTA", `${current.rank} ${current.name} uklonio element (${removed.kind}${removed.label ? `: ${removed.label}` : ""}) s karte.`, "warn");
        });

        socket.on("map-clear", () => {
            const current = connectedUsers.get(socket.id);
            if (!current || current.role !== "admin") {
                socket.emit("permission-denied", { message: "Taktička karta dostupna je isključivo glavnom administratoru." });
                return;
            }
            tacticalMap.items = [];
            tacticalMap.updatedAt = new Date().toISOString();
            saveStateSnapshot(false);
            broadcastTacticalMapToAdmins();
            emitLog("KARTA", `${current.rank} ${current.name} očistio sve oznake s taktičke karte.`, "warn");
        });

        socket.on("map-set-permissions", () => {
            const current = connectedUsers.get(socket.id);
            if (!current || current.role !== "admin") {
                socket.emit("permission-denied", { message: "Taktička karta dostupna je isključivo glavnom administratoru." });
                return;
            }
            tacticalMap.allowAllEdit = false;
            tacticalMap.updatedAt = new Date().toISOString();
            saveStateSnapshot(false);
            broadcastTacticalMapToAdmins();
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
            saveSessions();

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
                    messages: targetCh.messages.slice(-HISTORY_SYNC_LIMIT)
                });
            }

            emitLog(
                "KANAL",
                `${current.rank} ${current.name} ušao u kanal "${chName}".`,
                "channel",
                "channel-join"
            );
            socket.emit("sitreps-update", getVisibleSitrepsForUser(current));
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
            socket.emit("sitreps-update", getVisibleSitrepsForUser(current));
            broadcastUsers();
        });

        socket.on("create-channel-group", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current || (current.role !== "admin" && current.role !== "commander")) {
                emitLog("SIGURNOST", `Odbijeno kreiranje grupe (${current?.name || socket.id} nema ovlasti).`, "warn");
                socket.emit("permission-denied", { message: "Nemate ovlasti za kreiranje grupa kanala." });
                return;
            }
            const name = String(payload?.name || "").trim().slice(0, 60);
            if (!name) return;

            const id = String(payload?.id || "").trim().slice(0, 64) || `grp-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
            const maxOrder = Array.from(channelGroups.values()).reduce((m, g) => Math.max(m, typeof g.order === "number" ? g.order : 0), -1);
            const record = {
                id,
                name,
                order: maxOrder + 1,
                createdBy: current.id,
                createdAt: new Date().toISOString()
            };
            channelGroups.set(id, record);
            saveStateSnapshot(false);
            io.emit("channel-groups-update", getSortedChannelGroups());
            emitLog("KANAL", `${current.rank} ${current.name} kreirao grupu kanala: "${name}".`, "channel");
        });

        socket.on("update-channel-group", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current || (current.role !== "admin" && current.role !== "commander")) {
                socket.emit("permission-denied", { message: "Nemate ovlasti za uređivanje grupa kanala." });
                return;
            }
            const gid = String(payload?.id || payload?.groupId || "").trim();
            const existing = gid ? channelGroups.get(gid) : null;
            const name = String(payload?.name || "").trim().slice(0, 60);
            if (!existing || !name) return;

            existing.name = name;
            channelGroups.set(gid, existing);
            saveStateSnapshot(false);
            io.emit("channel-groups-update", getSortedChannelGroups());
            emitLog("KANAL", `${current.rank} ${current.name} preimenovao grupu kanala u "${name}".`, "channel");
        });

        socket.on("delete-channel-group", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current || (current.role !== "admin" && current.role !== "commander")) {
                socket.emit("permission-denied", { message: "Nemate ovlasti za brisanje grupa kanala." });
                return;
            }
            const gid = String(payload?.id || payload?.groupId || "").trim();
            const existing = gid ? channelGroups.get(gid) : null;
            if (!existing) return;

            channelGroups.delete(gid);
            const affectedChannels = [];
            for (const [chId, ch] of customChannels.entries()) {
                if (ch.groupId === gid) {
                    ch.groupId = null;
                    customChannels.set(chId, ch);
                    affectedChannels.push(ch);
                }
            }
            saveStateSnapshot(false);
            io.emit("channel-groups-update", getSortedChannelGroups());
            affectedChannels.forEach((ch) => io.emit("channel-updated", ch));
            emitLog("KANAL", `${current.rank} ${current.name} obrisao grupu "${existing.name}" (kanali su sačuvani kao samostalni).`, "warn");
        });

        socket.on("assign-channel-group", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current || (current.role !== "admin" && current.role !== "commander")) {
                socket.emit("permission-denied", { message: "Nemate ovlasti za dodjeljivanje kanala grupama." });
                return;
            }
            const chId = String(payload?.channelId || payload?.id || "").trim();
            const existing = chId ? customChannels.get(chId) : null;
            if (!existing) return;

            const nextGroupId = normalizeGroupId(payload?.groupId);
            existing.groupId = nextGroupId;
            customChannels.set(chId, existing);
            saveStateSnapshot(false);
            io.emit("channel-updated", existing);
            const grpName = nextGroupId ? channelGroups.get(nextGroupId)?.name || nextGroupId : "Bez grupe";
            emitLog("KANAL", `${current.rank} ${current.name} dodijelio kanal "${existing.name}" → ${grpName}.`, "channel");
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
            const groupId = normalizeGroupId(chData.groupId);
            const channelRecord = {
                ...chData,
                groupId,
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
                `${current.name} kreirao kanal: "${chData.name}"${isPrivate ? " (PRIVATE)" : ""}${groupId ? ` [Grupa: ${channelGroups.get(groupId)?.name}]` : ""}.`,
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
            const nextGroupId = chData.groupId !== undefined ? normalizeGroupId(chData.groupId) : (existing.groupId || null);

            const updated = {
                ...existing,
                id: targetId,
                name: chData.name || existing.name,
                description: chData.description || existing.description,
                groupId: nextGroupId,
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

            const normalizedFile = externalizeFileAttachment(msg.file);
            const outboundMsg = normalizedFile ? { ...msg, file: normalizedFile } : msg;

            // Server-side wire-level isolation for private DMs and PIN-locked channels
            if (msg.isPrivateDm) {
                const targetId = String(msg.toUserId || "").trim();
                const targetNameKey = msg.toUserName ? getUserKey(msg.toUserName) : "";
                for (const [sockId, u] of connectedUsers.entries()) {
                    if (sockId === socket.id) continue;
                    const matchById = Boolean(targetId && u.id === targetId);
                    const matchByKey = Boolean(targetNameKey && getUserKey(u) === targetNameKey);
                    if (matchById || matchByKey) {
                        io.to(sockId).emit("chat-message", outboundMsg);
                    }
                }
            } else {
                const targetCh = msg.channelId && msg.channelId !== "glavni-kanal"
                    ? customChannels.get(msg.channelId)
                    : null;
                if (targetCh && targetCh.isPrivate) {
                    for (const [sockId, u] of connectedUsers.entries()) {
                        if (sockId === socket.id) continue;
                        if (u.joinedChannelId === targetCh.id) {
                            io.to(sockId).emit("chat-message", outboundMsg);
                        }
                    }
                } else {
                    socket.broadcast.emit("chat-message", outboundMsg);
                }
            }

            const storedMsg = {
                author: `${current.rank} ${current.name}`.trim(),
                time: msg.time || nowTime(),
                text: msg.text || "",
                file: normalizedFile
            };

            let dmPairKey = null;
            if (msg.isPrivateDm) {
                let peerUser = null;
                for (const u of connectedUsers.values()) {
                    if (u.id === msg.toUserId) {
                        peerUser = u;
                        break;
                    }
                }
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

        socket.on("typing-status", (payload) => {
            const current = connectedUsers.get(socket.id);
            if (!current || !payload || typeof payload !== "object") return;
            const out = {
                senderId: current.id,
                name: current.name,
                rank: current.rank,
                isTyping: Boolean(payload.isTyping),
                isPrivateDm: Boolean(payload.isPrivateDm),
                channelId: payload.channelId ? String(payload.channelId) : null
            };
            if (out.isPrivateDm && payload.toUserId) {
                const targetId = String(payload.toUserId);
                for (const [sid, u] of connectedUsers.entries()) {
                    if (u && u.id === targetId && sid !== socket.id) {
                        io.to(sid).emit("typing-status", out);
                    }
                }
            } else if (out.channelId) {
                socket.broadcast.emit("typing-status", out);
            }
        });

        socket.on("disconnect", () => {
            const leftUser = connectedUsers.get(socket.id);
            if (leftUser) {
                connectedUsers.delete(socket.id);
                socket.broadcast.emit("typing-status", {
                    senderId: leftUser.id,
                    isTyping: false,
                    clearAll: true
                });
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

    activeManualBackupFn = () => {
        saveStateSnapshot(true);
        saveSessions();
        emitLog("BACKUP", `Ručni sigurnosni snapshot spremljen u ${BACKUPS_DIR}.`, "success");
        return { ok: true, backupsDir: BACKUPS_DIR, snapshotsCount: countBackupSnapshots() };
    };

    activeOnlineCountFn = () => connectedUsers.size;

    activeKickUserFn = (userId) => {
        const targetId = String(userId || "").trim();
        if (!targetId) return { ok: false, error: "Nedostaje ID korisnika." };
        let kickedName = null;
        for (const [sockId, u] of Array.from(connectedUsers.entries())) {
            if (u.id === targetId || sockId === targetId) {
                kickedName = `${u.rank || ""} ${u.name || "Operater"}`.trim();
                io.to(sockId).emit("kicked", { reason: "Administrator TCS poslužitelja vas je odspojio." });
                const targetSock = io.sockets.sockets.get(sockId);
                connectedUsers.delete(sockId);
                for (const [tok, sess] of Array.from(sessionTokens.entries())) {
                    if (sess.id === u.id) sessionTokens.delete(tok);
                }
                if (targetSock) {
                    setTimeout(() => {
                        try { targetSock.disconnect(true); } catch (_) {}
                    }, 120);
                }
            }
        }
        if (!kickedName) return { ok: false, error: "Korisnik više nije spojen." };
        saveSessions();
        broadcastUsers();
        emitLog("SIGURNOST", `Administrator poslužitelja odspojio korisnika: ${kickedName}.`, "warn", "user-leave");
        return { ok: true, kickedName };
    };

    activeResetAllDataFn = () => {
        channelGroups.clear();
        customChannels.clear();
        mainChannelMessages.length = 0;
        Object.keys(directMessages).forEach((k) => delete directMessages[k]);
        sharedFiles.length = 0;
        orders.length = 0;
        boardTasks.length = 0;
        sitreps.length = 0;
        tacticalMap.items = [];
        tacticalMap.allowAllEdit = false;
        tacticalMap.updatedAt = null;
        sessionTokens.clear();
        totalMessages = 0;

        for (const [sockId, u] of connectedUsers.entries()) {
            u.joinedChannelId = null;
            u.joinedChannelName = null;
            connectedUsers.set(sockId, u);
        }

        const safeCleanDir = (dirPath) => {
            try {
                if (!fs.existsSync(dirPath)) return;
                for (const name of fs.readdirSync(dirPath)) {
                    fs.rmSync(path.join(dirPath, name), { recursive: true, force: true });
                }
            } catch (_) {}
        };
        const safeUnlink = (p) => {
            try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_) {}
        };

        safeUnlink(STATE_FILE_PATH);
        safeUnlink(SESSIONS_FILE_PATH);
        safeCleanDir(BACKUPS_DIR);
        safeCleanDir(LOGS_DIR);
        safeCleanDir(UPLOADS_DIR);
        ensureStorageDirs();
        saveStateSnapshot(false);
        saveSessions();

        for (const [sockId, user] of connectedUsers.entries()) {
            const sock = io.sockets.sockets.get(sockId);
            if (sock) {
                sock.emit("full-sync", buildSyncSnapshot(user));
                sock.emit("channel-groups-update", []);
                sock.emit("orders-update", []);
                sock.emit("tasks-update", []);
                sock.emit("sitreps-update", []);
                if (user.role === "admin") {
                    sock.emit("map-update", { items: [], allowAllEdit: false, updatedAt: null });
                }
            }
        }
        broadcastUsers();
        emitLog("SISTEM", "FRIŠKI START: Svi stari podaci, poruke, kanali, grupe, zapovijedi, SITREP-ovi, karta i datoteke su očišćeni.", "warn");
        return { ok: true };
    };

    let udpDiscoverySocket = null;
    let udpBeaconTimer = null;

    function startUdpDiscoveryBeacon() {
        try {
            const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
            const buildPayload = () => Buffer.from(JSON.stringify({
                app: "TCS-SERVER",
                ip: lanIp,
                port,
                protocol,
                hostname,
                tls: tlsActive,
                version: "2.46.0"
            }), "utf8");

            sock.on("error", () => {
                try { sock.close(); } catch (_) {}
            });
            sock.on("message", (msg, rinfo) => {
                const txt = String(msg || "").trim();
                if (txt === "TCS-DISCOVER" || txt.startsWith("TCS-DISCOVER")) {
                    const reply = buildPayload();
                    sock.send(reply, 0, reply.length, rinfo.port, rinfo.address, () => {});
                }
            });
            sock.bind(41234, "0.0.0.0", () => {
                try { sock.setBroadcast(true); } catch (_) {}
                const broadcastBeacon = () => {
                    try {
                        const buf = buildPayload();
                        sock.send(buf, 0, buf.length, 41234, "255.255.255.255", () => {});
                    } catch (_) {}
                };
                broadcastBeacon();
                udpBeaconTimer = setInterval(broadcastBeacon, 2500);
            });
            udpDiscoverySocket = sock;
        } catch (_) {}
    }

    activeShutdownFn = () => {
        if (isShuttingDown) return;
        isShuttingDown = true;
        clearInterval(backupInterval);
        if (udpBeaconTimer) {
            clearInterval(udpBeaconTimer);
            udpBeaconTimer = null;
        }
        if (udpDiscoverySocket) {
            try { udpDiscoverySocket.close(); } catch (_) {}
            udpDiscoverySocket = null;
        }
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
            if (typeof server.closeAllConnections === "function") {
                server.closeAllConnections();
            }
        } catch (_) {}
        connectedUsers.clear();
        activeServerInfo = null;
        activeShutdownFn = null;
        activeEmergencySaveFn = null;
        activeManualBackupFn = null;
        activeResetAllDataFn = null;
        activeKickUserFn = null;
        activeOnlineCountFn = null;
    };

    server.on("error", (err) => {
        if (err.code === "EADDRINUSE") {
            emitLog("SISTEM", `Port ${port} je već zauzet — poslužitelj već radi.`, "warn");
        } else {
            emitLog("GREŠKA", err.message, "error");
        }
    });

    activeEmitLogFn = emitLog;

    server.listen(port, "0.0.0.0", () => {
        const modeSummary = authConfig.authMode === "ldap"
            ? `LDAP/${authConfig.directoryType.toUpperCase()}`
            : "LOCAL";
        const tlsTag = tlsActive ? `TLS/HTTPS` : "HTTP";
        emitLog(
            "SISTEM",
            `Glavni poslužitelj aktivan na ${protocol}://${lanIp}:${port} (${hostname}) [${tlsTag} • AUTH=${modeSummary}]`,
            "system"
        );
        if (tlsActive && tlsFingerprint) {
            emitLog("SIGURNOST", `LAN TLS certifikat aktivan (SHA-256: ${tlsFingerprint.slice(0, 29)}...)`, "success");
        }
        startupRecoveryNotices.forEach((notice) => {
            emitLog("OPORAVAK", notice, "warn");
        });
        saveStateSnapshot(false);
        startUdpDiscoveryBeacon();
    });

    activeServerInfo = {
        running: true,
        ip: lanIp,
        port,
        hostname,
        protocol,
        tls: tlsActive,
        tlsFingerprint,
        tlsCertPath,
        startedAt,
        storageRoot: STORAGE_ROOT,
        snapshotsCount: countBackupSnapshots(),
        ldapSupported: isLdapSupportedPlatform(),
        authMode: isLdapSupportedPlatform() ? authConfig.authMode : "local",
        directoryType: isLdapSupportedPlatform() ? authConfig.directoryType : null
    };
    return activeServerInfo;
}

function getStandbyInfo(port = 3000) {
    ensureStorageDirs();
    const disableTls = String(process.env.TCS_DISABLE_TLS || "").trim().toLowerCase() === "true" ||
        String(process.env.TCS_TLS || "").trim().toLowerCase() === "false";
    let snapshotsCount = 0;
    try {
        if (fs.existsSync(BACKUPS_DIR)) {
            snapshotsCount = fs.readdirSync(BACKUPS_DIR).filter((f) => f.startsWith("snapshot-")).length;
        }
    } catch (_) {}
    let tlsFingerprint = "";
    try {
        const certFile = path.join(STORAGE_ROOT, "certs", "server.crt");
        if (!disableTls && fs.existsSync(certFile)) {
            tlsFingerprint = computeCertFingerprint(fs.readFileSync(certFile, "utf8"));
        }
    } catch (_) {}
    return {
        running: Boolean(activeServerInfo),
        ip: getLocalLanIp(),
        port: Number(port) || 3000,
        hostname: os.hostname(),
        protocol: disableTls ? "http" : "https",
        tls: !disableTls,
        tlsFingerprint,
        startedAt: activeServerInfo ? activeServerInfo.startedAt : null,
        storageRoot: STORAGE_ROOT,
        snapshotsCount,
        ldapSupported: isLdapSupportedPlatform(),
        authMode: isLdapSupportedPlatform() ? authConfig.authMode : "local",
        directoryType: isLdapSupportedPlatform() ? authConfig.directoryType : null
    };
}

function isServerRunning() {
    return Boolean(activeServerInfo);
}

function shutdownServer() {
    if (typeof activeShutdownFn === "function") {
        activeShutdownFn();
    }
    activeEmitLogFn = null;
}

function emergencySave() {
    if (typeof activeEmergencySaveFn === "function") {
        activeEmergencySaveFn();
    }
}

function createManualBackup() {
    if (typeof activeManualBackupFn === "function") {
        return activeManualBackupFn();
    }
    return { ok: false };
}

function resetAllData() {
    if (typeof activeResetAllDataFn === "function") {
        return activeResetAllDataFn();
    }
    try {
        const safeCleanDir = (dirPath) => {
            try {
                if (!fs.existsSync(dirPath)) return;
                for (const name of fs.readdirSync(dirPath)) {
                    fs.rmSync(path.join(dirPath, name), { recursive: true, force: true });
                }
            } catch (_) {}
        };
        const safeUnlink = (p) => {
            try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_) {}
        };
        safeUnlink(STATE_FILE_PATH);
        safeUnlink(SESSIONS_FILE_PATH);
        safeCleanDir(BACKUPS_DIR);
        safeCleanDir(LOGS_DIR);
        safeCleanDir(UPLOADS_DIR);
        ensureStorageDirs();
        return { ok: true };
    } catch (err) {
        return { ok: false, error: err && err.message ? err.message : String(err) };
    }
}

function kickUserById(userId) {
    if (typeof activeKickUserFn === "function") {
        return activeKickUserFn(userId);
    }
    return { ok: false, error: "Server nije aktivan." };
}

function getOnlineCount() {
    if (typeof activeOnlineCountFn === "function") {
        return activeOnlineCountFn();
    }
    return 0;
}

if (require.main === module) {
    const cliPort = Number(process.env.PORT || process.env.TCS_PORT || 3000) || 3000;
    startServer((entry) => {
        console.log(`[${entry.time || new Date().toISOString()}] [${entry.tag || "TCS"}] ${entry.message}`);
    }, cliPort);
    const onStop = () => {
        shutdownServer();
        process.exit(0);
    };
    process.on("SIGINT", onStop);
    process.on("SIGTERM", onStop);
}

module.exports = {
    startServer,
    shutdownServer,
    emergencySave,
    createManualBackup,
    resetAllData,
    kickUserById,
    getOnlineCount,
    getStandbyInfo,
    isServerRunning,
    getLocalLanIp,
    getAuthConfig,
    saveAuthConfig,
    saveLocalAuthConfig,
    testLdapConnection
};