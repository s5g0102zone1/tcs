#!/usr/bin/env node
"use strict";

const assert = require("assert");
const fs = require("fs");
const http = require("http");
const https = require("https");
const net = require("net");
const os = require("os");
const path = require("path");

// Isolate into a brand-new temporary directory simulating a fresh Linux machine with LDAP/Samba enabled
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tcs-fresh-e2e-"));
process.env.TCS_DATA_DIR = tmpRoot;
process.env.TCS_ENABLE_LDAP = "true";
process.env.AUTH_MODE = "local";
process.env.LOCAL_ADMIN_PASSWORD = "ADMIN2026";
process.env.LOCAL_COMMANDER_PASSWORD = "ZAPOVJEDNIK2026";
process.env.LOCAL_OPERATOR_PASSWORD = "TCS2026";

const serverModule = require("../server/server");
const clientDir = fs.existsSync(path.resolve(__dirname, "..", "..", "tcs-client"))
    ? path.resolve(__dirname, "..", "..", "tcs-client")
    : path.resolve(__dirname, "..", "..", "tcs-client");
const { io: ioClient } = require(path.join(
    fs.existsSync(path.join(clientDir, "node_modules", "socket.io-client"))
        ? clientDir
        : path.resolve(__dirname, "..", "..", fs.readdirSync(path.resolve(__dirname, "..", "..")).find((d) => d.endsWith("-client")) || "tcs-client"),
    "node_modules",
    "socket.io-client"
));

// ---------------- Minimal real ASN.1 BER LDAPv3 mock server ----------------
function berLen(len) {
    if (len < 128) return Buffer.from([len]);
    const bytes = [];
    let n = len;
    while (n > 0) {
        bytes.unshift(n & 0xff);
        n >>= 8;
    }
    return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function berTag(tag, content) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
    return Buffer.concat([Buffer.from([tag]), berLen(buf.length), buf]);
}

function berInt(num) {
    if (num === 0) return berTag(0x02, Buffer.from([0]));
    const bytes = [];
    let n = num;
    while (n > 0) {
        bytes.unshift(n & 0xff);
        n >>= 8;
    }
    if (bytes[0] & 0x80) bytes.unshift(0x00);
    return berTag(0x02, Buffer.from(bytes));
}

function berEnum(num) {
    return berTag(0x0a, Buffer.from([num]));
}

function berStr(str) {
    return berTag(0x04, Buffer.from(String(str), "utf8"));
}

function berSeq(parts) {
    return berTag(0x30, Buffer.concat(parts));
}

function berSet(parts) {
    return berTag(0x31, Buffer.concat(parts));
}

function ldapMessage(msgId, protocolOp) {
    return berSeq([berInt(msgId), protocolOp]);
}

function ldapResultOp(appTag, resultCode, matchedDN = "", diag = "") {
    return berTag(appTag, Buffer.concat([berEnum(resultCode), berStr(matchedDN), berStr(diag)]));
}

function ldapSearchEntry(msgId, dn, attrs) {
    const attrSeqs = Object.entries(attrs).map(([k, vals]) => {
        const list = Array.isArray(vals) ? vals : [vals];
        return berSeq([berStr(k), berSet(list.map((v) => berStr(v)))]);
    });
    const entryBody = Buffer.concat([berStr(dn), berSeq(attrSeqs)]);
    return ldapMessage(msgId, berTag(0x64, entryBody));
}

function readBerElement(buf, offset) {
    if (offset >= buf.length) return null;
    const tag = buf[offset++];
    if (offset >= buf.length) return null;
    let len = buf[offset++];
    if (len & 0x80) {
        const numBytes = len & 0x7f;
        if (offset + numBytes > buf.length) return null;
        len = 0;
        for (let i = 0; i < numBytes; i++) {
            len = (len << 8) | buf[offset++];
        }
    }
    if (offset + len > buf.length) return null;
    return {
        tag,
        value: buf.subarray(offset, offset + len),
        nextOffset: offset + len
    };
}

function parseIntVal(buf) {
    let val = 0;
    for (let i = 0; i < buf.length; i++) val = (val << 8) | buf[i];
    return val;
}

function startMockLdapServer() {
    const validCreds = new Map([
        ["CN=tcs-bind,CN=Users,DC=tcs,DC=lan", "BindTajna2026!"],
        ["ihorvat@tcs.lan", "SambaLozinka123!"],
        ["mnovak@tcs.lan", "SambaOp456!"],
        ["uid=kpetrovic,ou=People,dc=tcs,dc=lan", "OpenLdapPass789!"]
    ]);

    const server = net.createServer((sock) => {
        let buffer = Buffer.alloc(0);
        sock.on("data", (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length > 0) {
                const msg = readBerElement(buffer, 0);
                if (!msg) break;
                buffer = buffer.subarray(msg.nextOffset);

                const idEl = readBerElement(msg.value, 0);
                if (!idEl) continue;
                const msgId = parseIntVal(idEl.value);
                const opEl = readBerElement(msg.value, idEl.nextOffset);
                if (!opEl) continue;

                // BindRequest (APPLICATION 0 -> 0x60)
                if (opEl.tag === 0x60) {
                    const verEl = readBerElement(opEl.value, 0);
                    const dnEl = readBerElement(opEl.value, verEl.nextOffset);
                    const authEl = readBerElement(opEl.value, dnEl.nextOffset);
                    const dn = dnEl.value.toString("utf8");
                    const pass = authEl.value.toString("utf8");
                    const ok = (!dn && !pass) || validCreds.get(dn) === pass;
                    sock.write(ldapMessage(msgId, ldapResultOp(0x61, ok ? 0 : 49, "", ok ? "" : "Invalid credentials")));
                    continue;
                }

                // SearchRequest (APPLICATION 3 -> 0x63)
                if (opEl.tag === 0x63) {
                    const baseEl = readBerElement(opEl.value, 0);
                    const scopeEl = readBerElement(opEl.value, baseEl.nextOffset);
                    const rawText = opEl.value.toString("utf8");
                    const baseDn = baseEl.value.toString("utf8");
                    const scope = parseIntVal(scopeEl.value);

                    if (scope === 0) {
                        // Base DN test search
                        sock.write(ldapSearchEntry(msgId, baseDn, { dc: "tcs", namingContexts: baseDn }));
                        sock.write(ldapMessage(msgId, ldapResultOp(0x65, 0)));
                    } else if (rawText.includes("ihorvat")) {
                        sock.write(ldapSearchEntry(msgId, "CN=Ivan Horvat,CN=Users,DC=tcs,DC=lan", {
                            cn: "Ivan Horvat",
                            displayName: "Ivan Horvat",
                            department: "1. bojna",
                            memberOf: ["CN=TCS-Admins,OU=Groups,DC=tcs,DC=lan"]
                        }));
                        sock.write(ldapMessage(msgId, ldapResultOp(0x65, 0)));
                    } else if (rawText.includes("mnovak")) {
                        sock.write(ldapSearchEntry(msgId, "CN=Marko Novak,CN=Users,DC=tcs,DC=lan", {
                            cn: "Marko Novak",
                            displayName: "Marko Novak",
                            department: "2. satnija",
                            memberOf: ["CN=TCS-Operators,OU=Groups,DC=tcs,DC=lan"]
                        }));
                        sock.write(ldapMessage(msgId, ldapResultOp(0x65, 0)));
                    } else if (rawText.includes("memberUid") && rawText.includes("kpetrovic")) {
                        sock.write(ldapSearchEntry(msgId, "cn=TCS-Commanders,ou=Groups,dc=tcs,dc=lan", {
                            cn: "TCS-Commanders"
                        }));
                        sock.write(ldapMessage(msgId, ldapResultOp(0x65, 0)));
                    } else if (rawText.includes("kpetrovic")) {
                        sock.write(ldapSearchEntry(msgId, "uid=kpetrovic,ou=People,dc=tcs,dc=lan", {
                            uid: "kpetrovic",
                            cn: "Karlo Petrović",
                            displayName: "Karlo Petrović",
                            ou: "Stožer"
                        }));
                        sock.write(ldapMessage(msgId, ldapResultOp(0x65, 0)));
                    } else {
                        sock.write(ldapMessage(msgId, ldapResultOp(0x65, 0)));
                    }
                    continue;
                }

                // UnbindRequest (0x42)
                if (opEl.tag === 0x42) {
                    sock.end();
                }
            }
        });
    });

    return new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => {
            resolve({ server, port: server.address().port });
        });
    });
}

function httpRequest(url, options = {}, bodyBuf = null) {
    return new Promise((resolve, reject) => {
        const isHttps = String(url).startsWith("https://");
        const mod = isHttps ? https : http;
        const reqOpts = isHttps ? { rejectUnauthorized: false, ...options } : options;
        const req = mod.request(url, reqOpts, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
                const raw = Buffer.concat(chunks);
                resolve({ status: res.statusCode, headers: res.headers, body: raw });
            });
        });
        req.on("error", reject);
        if (bodyBuf) req.write(bodyBuf);
        req.end();
    });
}

function connectAndAuth(port, registerPayload) {
    return new Promise((resolve, reject) => {
        const sock = ioClient(`https://127.0.0.1:${port}`, {
            forceNew: true,
            transports: ["websocket"],
            rejectUnauthorized: false,
            reconnection: false,
            timeout: 4000
        });
        const tid = setTimeout(() => {
            sock.disconnect();
            reject(new Error("Socket auth timeout"));
        }, 5000);

        sock.on("connect", () => {
            sock.emit("register", registerPayload);
        });
        sock.on("auth-success", (payload) => {
            clearTimeout(tid);
            resolve({ ok: true, socket: sock, payload });
        });
        sock.on("auth-error", (payload) => {
            clearTimeout(tid);
            sock.disconnect();
            resolve({ ok: false, error: payload?.message || "auth-error" });
        });
        sock.on("connect_error", (err) => {
            clearTimeout(tid);
            reject(err);
        });
    });
}

async function run() {
    const testPort = 34123;
    const logs = [];
    const { server: ldapSrv, port: ldapPort } = await startMockLdapServer();

    console.log(`[1/6] Pokretanje svježeg TCS Poslužitelja (TCS_DATA_DIR=${tmpRoot})...`);
    const info = serverModule.startServer((entry) => logs.push(entry), testPort);
    await new Promise((r) => setTimeout(r, 350));

    try {
        // 1. Fresh storage, auto-generated TLS cert & HTTPS health API check
        for (const sub of ["logs", "backups", "uploads", "map-tiles", "certs"]) {
            assert.ok(fs.existsSync(path.join(tmpRoot, "data", sub)), `Missing fresh data/${sub}`);
        }
        assert.ok(fs.existsSync(path.join(tmpRoot, "data", "certs", "server.crt")), "Missing auto-generated TLS server.crt");
        assert.ok(fs.existsSync(path.join(tmpRoot, "data", "certs", "server.key")), "Missing auto-generated TLS server.key");
        const h1 = await httpRequest(`https://127.0.0.1:${testPort}/api/health`);
        assert.strictEqual(h1.status, 200);
        assert.strictEqual(h1.headers["access-control-allow-origin"], "*");
        const health1 = JSON.parse(h1.body.toString("utf8"));
        assert.strictEqual(health1.ok, true);
        assert.strictEqual(health1.tls, true);
        assert.strictEqual(health1.protocol, "https");
        assert.strictEqual(health1.authMode, "local");
        console.log("  ✓ Svježi data/ + automatski TLS certifikat + HTTPS /api/health + CORS OK (tls=true, authMode=local)");

        // 2. Local auth + real-time chat + upload + manual backup
        console.log("[2/6] Test lokalne prijave, real-time chata, uploada i backupa...");
        const badLocal = await connectAndAuth(testPort, {
            id: "bad-1", username: "test", name: "Test", rank: "Vojnik", unit: "Test", password: "KRIVA"
        });
        assert.strictEqual(badLocal.ok, false, "Wrong local password must fail");

        const adminConn = await connectAndAuth(testPort, {
            id: "adm-1", username: "ivan.horvat", name: "Ivan Horvat", rank: "Bojnik", unit: "1. bojna", password: "ADMIN2026"
        });
        assert.strictEqual(adminConn.ok, true);
        assert.strictEqual(adminConn.payload.role, "admin");

        const opConn = await connectAndAuth(testPort, {
            id: "op-1", username: "marko.novak", name: "Marko Novak", rank: "Vojnik", unit: "2. satnija", password: "TCS2026"
        });
        assert.strictEqual(opConn.ok, true);
        assert.strictEqual(opConn.payload.role, "operator");

        const msgReceived = new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error("Message delivery timeout")), 3000);
            opConn.socket.on("chat-message", (msg) => {
                if (msg && msg.text === "TEST PORUKA U REALNOM VREMENU") {
                    clearTimeout(t);
                    resolve(msg);
                }
            });
        });
        adminConn.socket.emit("chat-message", {
            channelId: "glavni-kanal",
            text: "TEST PORUKA U REALNOM VREMENU"
        });
        const delivered = await msgReceived;
        assert.strictEqual(delivered.text, "TEST PORUKA U REALNOM VREMENU");

        const upRes = await httpRequest(
            `https://127.0.0.1:${testPort}/api/upload`,
            { method: "POST", headers: { "x-file-name": "tcs-test.txt", "content-type": "application/octet-stream" } },
            Buffer.from("TCS E2E test payload", "utf8")
        );
        assert.strictEqual(upRes.status, 200);
        const upJson = JSON.parse(upRes.body.toString("utf8"));
        assert.strictEqual(upJson.ok, true);

        const dlRes = await httpRequest(`https://127.0.0.1:${testPort}${upJson.url}`);
        assert.strictEqual(dlRes.status, 200);
        assert.strictEqual(dlRes.body.toString("utf8"), "TCS E2E test payload");

        const bak = serverModule.createManualBackup();
        assert.strictEqual(bak.ok, true);

        // Tactical reports (MEDEVAC + UXO ID) + strict recipient privacy isolation
        const medevacForAdmin = new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error("MEDEVAC report timeout")), 3000);
            adminConn.socket.on("sitreps-update", (list) => {
                const found = Array.isArray(list) && list.find((r) => r && r.reportType === "medevac");
                if (found) {
                    clearTimeout(t);
                    resolve(found);
                }
            });
        });
        opConn.socket.emit("create-sitrep", {
            reportType: "medevac",
            priority: "urgent",
            targetType: "commanders",
            targetLabel: "Zapovjednici i Administratori (ZAP / ADM)",
            fields: [
                { key: "line1", label: "L1: Lokacija (MGRS)", value: "33T WL 7245 6812" },
                { key: "line2", label: "L2: Frekvencija / Pozivni znak", value: "45.250 MHz / SOKOL-2" },
                { key: "line3", label: "L3: Hitnost", value: "1x A-Hitno" }
            ]
        });
        const rxMedevac = await medevacForAdmin;
        assert.strictEqual(rxMedevac.reportType, "medevac");
        assert.strictEqual(rxMedevac.priority, "urgent");
        assert.strictEqual(rxMedevac.fields.length, 3);

        // Verify UXO report directed to commanders is visible to admin, NOT leaked to regular operator
        let opLatestReports = [];
        opConn.socket.on("sitreps-update", (list) => { opLatestReports = Array.isArray(list) ? list : []; });
        const uxoForAdmin = new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error("UXO report timeout")), 3000);
            adminConn.socket.on("sitreps-update", (list) => {
                const found = Array.isArray(list) && list.find((r) => r && r.reportType === "uxo");
                if (found) {
                    clearTimeout(t);
                    resolve(found);
                }
            });
        });
        adminConn.socket.emit("create-sitrep", {
            reportType: "uxo",
            priority: "urgent",
            targetType: "commanders",
            fields: [
                { key: "line2", label: "L2: Lokacija (MGRS)", value: "33T WL 7105 6490" },
                { key: "line4", label: "L4: Vrsta ubojnog sredstva", value: "Granata 122mm (UXO)" }
            ]
        });
        const rxUxo = await uxoForAdmin;
        assert.strictEqual(rxUxo.reportType, "uxo");
        await new Promise((r) => setTimeout(r, 150));
        assert.ok(!opLatestReports.some((r) => r && r.reportType === "uxo"), "Commanders-only UXO report must not leak to regular operator");

        adminConn.socket.disconnect();
        opConn.socket.disconnect();
        console.log("  ✓ Lokalna prijava, blokada krive lozinke, chat poruka uživo, MEDEVAC/UXO izvješća (privatnost), upload/download i backup OK");

        // 3. Test Samba AD live connection + live config switch (zero restart!)
        console.log("[3/6] Test Samba AD DC povezivanja i prebacivanja uživo...");
        const sambaCfg = {
            authMode: "ldap",
            directoryType: "samba",
            adUrl: `ldap://127.0.0.1:${ldapPort}`,
            adBaseDN: "DC=tcs,DC=lan",
            adDomain: "tcs.lan",
            adNetbios: "TCS",
            adBindDN: "CN=tcs-bind,CN=Users,DC=tcs,DC=lan",
            adBindPassword: "BindTajna2026!",
            adGroupAdmin: "CN=TCS-Admins",
            adGroupCommander: "CN=TCS-Commanders",
            adGroupOperator: "CN=TCS-Operators"
        };
        const sambaTest = await serverModule.testLdapConnection(sambaCfg);
        assert.strictEqual(sambaTest.ok, true, `Samba test failed: ${sambaTest.error}`);
        assert.strictEqual(sambaTest.baseFound, true);

        const savedSamba = serverModule.saveAuthConfig(sambaCfg);
        assert.strictEqual(savedSamba.ok, true);
        assert.ok(fs.existsSync(savedSamba.configPath), "login.env must be saved to disk");

        const h2 = JSON.parse((await httpRequest(`https://127.0.0.1:${testPort}/api/health`)).body.toString("utf8"));
        assert.strictEqual(h2.authMode, "ldap");
        assert.strictEqual(h2.directoryType, "samba");

        // Login with NETBIOS\user and empty display name -> server resolves displayName & unit from Samba AD!
        const sambaAdmin = await connectAndAuth(testPort, {
            id: "samba-1", username: "TCS\\ihorvat", name: "", rank: "Bojnik", unit: "", password: "SambaLozinka123!"
        });
        assert.strictEqual(sambaAdmin.ok, true);
        assert.strictEqual(sambaAdmin.payload.role, "admin");
        assert.strictEqual(sambaAdmin.payload.name, "Ivan Horvat");
        assert.strictEqual(sambaAdmin.payload.unit, "1. bojna");
        assert.strictEqual(sambaAdmin.payload.adAccount, "ihorvat@tcs.lan");

        const sambaOp = await connectAndAuth(testPort, {
            id: "samba-2", username: "mnovak", name: "Marko Novak", rank: "Vojnik", unit: "2. satnija", password: "SambaOp456!"
        });
        assert.strictEqual(sambaOp.ok, true);
        assert.strictEqual(sambaOp.payload.role, "operator");

        const sambaBad = await connectAndAuth(testPort, {
            id: "samba-bad", username: "ihorvat", name: "Ivan Horvat", rank: "Bojnik", unit: "1. bojna", password: "KrivaADPassword"
        });
        assert.strictEqual(sambaBad.ok, false, "Invalid Samba AD password must fail");

        sambaAdmin.socket.disconnect();
        sambaOp.socket.disconnect();
        console.log("  ✓ Samba AD test veze, live prebacivanje bez restarta, NETBIOS/UPN prijava i mapiranje grupa OK");

        // 4. Test OpenLDAP / POSIX LDAP live switch + group lookup
        console.log("[4/6] Test OpenLDAP / POSIX LDAP prijave i mapiranja grupa...");
        const openLdapCfg = {
            ...sambaCfg,
            directoryType: "openldap",
            adBindDN: "",
            adBindPassword: "",
            adUserFilter: "(|(uid={{username}})(cn={{username}})(mail={{username}}))"
        };
        const olTest = await serverModule.testLdapConnection(openLdapCfg);
        assert.strictEqual(olTest.ok, true, `OpenLDAP test failed: ${olTest.error}`);

        serverModule.saveAuthConfig(openLdapCfg);
        const h3 = JSON.parse((await httpRequest(`https://127.0.0.1:${testPort}/api/health`)).body.toString("utf8"));
        assert.strictEqual(h3.authMode, "ldap");
        assert.strictEqual(h3.directoryType, "openldap");

        const olCmdr = await connectAndAuth(testPort, {
            id: "ol-1", username: "kpetrovic", name: "", rank: "Pukovnik", unit: "", password: "OpenLdapPass789!"
        });
        assert.strictEqual(olCmdr.ok, true);
        assert.strictEqual(olCmdr.payload.role, "commander");
        assert.strictEqual(olCmdr.payload.name, "Karlo Petrović");
        assert.strictEqual(olCmdr.payload.unit, "Stožer");
        olCmdr.socket.disconnect();
        console.log("  ✓ OpenLDAP pretraga po uid, bind korisničkim DN-om i POSIX memberUid grupa (ZAPOVJEDNIK) OK");

        // 5. Verify fresh-start resetAllData
        console.log("[5/6] Test friškog reseta podataka (resetAllData)...");
        const resetRes = serverModule.resetAllData();
        assert.strictEqual(resetRes.ok, true);
        console.log("  ✓ resetAllData čist i funkcionalan");

        // 6. Summary
        console.log("[6/6] SVI E2E TESTOVI PROŠLI USPJEŠNO (6/6)!");
    } finally {
        serverModule.shutdownServer();
        ldapSrv.close();
        try {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        } catch (_) {}
    }
}

run().then(() => process.exit(0)).catch((err) => {
    console.error("E2E TEST FAILED:", err);
    process.exit(1);
});
