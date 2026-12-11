"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

// Minimal RFC 5280 ASN.1 DER encoder for pure-Node.js X.509v3 self-signed LAN certificates
function derLen(len) {
    if (len < 128) return Buffer.from([len]);
    const bytes = [];
    let n = len;
    while (n > 0) {
        bytes.unshift(n & 0xff);
        n >>= 8;
    }
    return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
    return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}

function derSeq(items) {
    return derTag(0x30, Buffer.concat(items));
}

function derSet(items) {
    return derTag(0x31, Buffer.concat(items));
}

function derInt(bufOrNum) {
    let buf;
    if (Buffer.isBuffer(bufOrNum)) {
        buf = Buffer.from(bufOrNum);
        while (buf.length > 1 && buf[0] === 0 && (buf[1] & 0x80) === 0) {
            buf = buf.subarray(1);
        }
        if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0x00]), buf]);
    } else {
        let n = bufOrNum;
        if (n === 0) {
            buf = Buffer.from([0x00]);
        } else {
            const bytes = [];
            while (n > 0) {
                bytes.unshift(n & 0xff);
                n >>= 8;
            }
            if (bytes[0] & 0x80) bytes.unshift(0x00);
            buf = Buffer.from(bytes);
        }
    }
    return derTag(0x02, buf);
}

function derBitString(buf) {
    return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derOctetString(buf) {
    return derTag(0x04, buf);
}

function derNull() {
    return Buffer.from([0x05, 0x00]);
}

function derOid(oidStr) {
    const parts = oidStr.split(".").map(Number);
    const out = [parts[0] * 40 + parts[1]];
    for (let i = 2; i < parts.length; i++) {
        let val = parts[i];
        if (val < 128) {
            out.push(val);
        } else {
            const tmp = [];
            tmp.unshift(val & 0x7f);
            val >>= 7;
            while (val > 0) {
                tmp.unshift((val & 0x7f) | 0x80);
                val >>= 7;
            }
            out.push(...tmp);
        }
    }
    return derTag(0x06, Buffer.from(out));
}

function derUtf8(str) {
    return derTag(0x0c, Buffer.from(String(str), "utf8"));
}

function derGenTime(date) {
    const pad = (n) => String(n).padStart(2, "0");
    const s =
        String(date.getUTCFullYear()) +
        pad(date.getUTCMonth() + 1) +
        pad(date.getUTCDate()) +
        pad(date.getUTCHours()) +
        pad(date.getUTCMinutes()) +
        pad(date.getUTCSeconds()) +
        "Z";
    return derTag(0x18, Buffer.from(s, "ascii"));
}

function derName(attrs) {
    return derSeq(attrs.map(([oid, val]) => derSet([derSeq([derOid(oid), derUtf8(val)])])));
}

function encodeIpv4(ipStr) {
    const parts = String(ipStr || "").trim().split(".").map(Number);
    if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return null;
    return Buffer.from(parts);
}

function buildSanExtension(dnsNames, ipAddrs) {
    const entries = [];
    for (const d of dnsNames) {
        if (!d) continue;
        entries.push(derTag(0x82, Buffer.from(d, "ascii"))); // dNSName [2]
    }
    for (const ip of ipAddrs) {
        const raw = encodeIpv4(ip);
        if (raw) entries.push(derTag(0x87, raw)); // iPAddress [7]
    }
    const sanValue = derSeq(entries);
    return derSeq([derOid("2.5.29.17"), derOctetString(sanValue)]);
}

function derToPem(derBuf, label) {
    const b64 = derBuf.toString("base64");
    const lines = b64.match(/.{1,64}/g) || [];
    return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

function generateSelfSignedCert({ commonName = "TCS LAN Server", dnsNames = ["localhost"], ipAddrs = ["127.0.0.1"], days = 3650 } = {}) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        publicKeyEncoding: { type: "spki", format: "der" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" }
    });

    const serialBytes = crypto.randomBytes(16);
    serialBytes[0] &= 0x7f;
    if (serialBytes[0] === 0) serialBytes[0] = 0x01;

    const sha256WithRsaOid = derSeq([derOid("1.2.840.113549.1.1.11"), derNull()]);
    const subject = derName([
        ["2.5.4.6", "HR"],
        ["2.5.4.10", "Tactical Chat System"],
        ["2.5.4.3", commonName]
    ]);

    const notBefore = new Date(Date.now() - 5 * 60 * 1000);
    const notAfter = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

    const basicConstraints = derSeq([
        derOid("2.5.29.19"),
        derTag(0x01, Buffer.from([0xff])), // critical: true
        derOctetString(derSeq([]))
    ]);

    const keyUsage = derSeq([
        derOid("2.5.29.15"),
        derTag(0x01, Buffer.from([0xff])),
        derOctetString(derTag(0x03, Buffer.from([0x05, 0xa0]))) // digitalSignature | keyEncipherment
    ]);

    const extKeyUsage = derSeq([
        derOid("2.5.29.37"),
        derOctetString(derSeq([derOid("1.3.6.1.5.5.7.3.1")])) // serverAuth
    ]);

    const sanExt = buildSanExtension(
        Array.from(new Set(dnsNames.filter(Boolean))),
        Array.from(new Set(ipAddrs.filter(Boolean)))
    );

    const extensions = derTag(0xa3, derSeq([basicConstraints, keyUsage, extKeyUsage, sanExt]));

    const tbsCert = derSeq([
        derTag(0xa0, derInt(2)), // v3
        derInt(serialBytes),
        sha256WithRsaOid,
        subject,
        derSeq([derGenTime(notBefore), derGenTime(notAfter)]),
        subject,
        publicKey,
        extensions
    ]);

    const signer = crypto.createSign("SHA256");
    signer.update(tbsCert);
    signer.end();
    const signature = signer.sign(privateKey);

    const certDer = derSeq([tbsCert, sha256WithRsaOid, derBitString(signature)]);
    const certPem = derToPem(certDer, "CERTIFICATE");
    const fingerprint = crypto.createHash("sha256").update(certDer).digest("hex").toUpperCase().match(/.{2}/g).join(":");

    return {
        key: privateKey,
        cert: certPem,
        fingerprint
    };
}

function computeCertFingerprint(certPem) {
    try {
        const clean = String(certPem || "")
            .replace(/-----BEGIN CERTIFICATE-----/g, "")
            .replace(/-----END CERTIFICATE-----/g, "")
            .replace(/\s+/g, "");
        const der = Buffer.from(clean, "base64");
        return crypto.createHash("sha256").update(der).digest("hex").toUpperCase().match(/.{2}/g).join(":");
    } catch (_) {
        return "";
    }
}

function ensureTlsCredentials(certsDir, { hostname = "localhost", lanIp = "127.0.0.1" } = {}) {
    const customKey = process.env.TCS_TLS_KEY ? String(process.env.TCS_TLS_KEY).trim() : "";
    const customCert = process.env.TCS_TLS_CERT ? String(process.env.TCS_TLS_CERT).trim() : "";
    if (customKey && customCert && fs.existsSync(customKey) && fs.existsSync(customCert)) {
        const key = fs.readFileSync(customKey, "utf8");
        const cert = fs.readFileSync(customCert, "utf8");
        return { key, cert, keyPath: customKey, certPath: customCert, fingerprint: computeCertFingerprint(cert), generated: false };
    }

    fs.mkdirSync(certsDir, { recursive: true });
    const keyPath = path.join(certsDir, "server.key");
    const certPath = path.join(certsDir, "server.crt");

    if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
        const key = fs.readFileSync(keyPath, "utf8");
        const cert = fs.readFileSync(certPath, "utf8");
        if (key.includes("PRIVATE KEY") && cert.includes("BEGIN CERTIFICATE")) {
            return { key, cert, keyPath, certPath, fingerprint: computeCertFingerprint(cert), generated: false };
        }
    }

    const dnsNames = ["localhost", hostname, `${hostname}.local`, `${hostname}.lan`].filter(Boolean);
    const ipAddrs = ["127.0.0.1", lanIp].filter(Boolean);
    const gen = generateSelfSignedCert({
        commonName: `TCS LAN Server (${hostname})`,
        dnsNames,
        ipAddrs,
        days: 3650
    });

    fs.writeFileSync(keyPath, gen.key, { encoding: "utf8", mode: 0o600 });
    fs.writeFileSync(certPath, gen.cert, { encoding: "utf8", mode: 0o644 });
    return {
        key: gen.key,
        cert: gen.cert,
        keyPath,
        certPath,
        fingerprint: gen.fingerprint,
        generated: true
    };
}

module.exports = {
    generateSelfSignedCert,
    ensureTlsCredentials,
    computeCertFingerprint
};
