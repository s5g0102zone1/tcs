#!/usr/bin/env node
/**
 * TCS Mobile — Standalone LAN Web/PWA Server & Transparent Proxy to TCS Server
 * Zero external dependencies (pure Node.js built-in modules).
 *
 * - Serves F:\tcs-mobile\www\ on HTTP (default 3005) and HTTPS (default 3006, if TLS cert found)
 * - Proxies /socket.io, /api/*, /uploads/* (including full WebSocket upgrade) to running TCS Server
 * - Leaves F:\tcs-client and F:\tcs-server completely untouched!
 */
"use strict";

const http = require("http");
const https = require("https");
const net = require("net");
const tls = require("tls");
const fs = require("fs");
const path = require("path");
const os = require("os");

const WWW_DIR = path.join(__dirname, "www");
const HTTP_PORT = Number(process.env.TCS_MOBILE_PORT || 3005);
const HTTPS_PORT = Number(process.env.TCS_MOBILE_HTTPS_PORT || 3006);
const TARGET_HOST = process.env.TCS_SERVER_HOST || "127.0.0.1";
const TARGET_PORT = Number(process.env.TCS_SERVER_PORT || 3000);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8"
};

function getLanIps(preferredIp) {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const addr of ifaces[name] || []) {
      if (addr.family === "IPv4" && !addr.internal && !addr.address.startsWith("169.254.")) {
        ips.push({ name, address: addr.address });
      }
    }
  }
  const isVirtual = (item) =>
    /virtualbox|vmware|vethernet|hyper-v|wsl|vbox|docker|loopback|tailscale|zerotier/i.test(item.name) ||
    item.address.startsWith("192.168.56.") ||
    item.address.startsWith("172.17.") ||
    item.address.startsWith("172.18.");
  const score = (item) => {
    if (preferredIp && item.address === preferredIp) return -1;
    if (isVirtual(item)) return 10;
    if (/wi-?fi|wlan|ethernet/i.test(item.name) && item.address.startsWith("192.168.")) return 0;
    if (item.address.startsWith("192.168.")) return 1;
    if (item.address.startsWith("10.")) return 2;
    return 3;
  };
  ips.sort((a, b) => score(a) - score(b));
  return ips;
}

function findTlsCertPair() {
  const candidates = [
    path.join(__dirname, "tls"),
    "F:\\tcs-server\\data\\tls",
    path.join(process.env.APPDATA || "", "tcs-server", "data", "tls"),
    path.join(process.env.LOCALAPPDATA || "", "tcs-server", "data", "tls")
  ];
  for (const dir of candidates) {
    if (!dir || !fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir);
    const keyName = files.find((f) => /key\.pem$/i.test(f) || /\.key$/i.test(f));
    const certName = files.find((f) => /cert\.pem$/i.test(f) || /\.crt$/i.test(f));
    if (keyName && certName) {
      try {
        return {
          key: fs.readFileSync(path.join(dir, keyName)),
          cert: fs.readFileSync(path.join(dir, certName)),
          source: dir
        };
      } catch (_) {}
    }
  }
  return null;
}

let targetUsesTls = true;

function probeTargetProtocol() {
  const parseHealth = (res, isTls, resolve) => {
    let body = "";
    res.setEncoding("utf8");
    res.on("data", (chunk) => { body += chunk; });
    res.on("end", () => {
      let lanIp = null;
      try { lanIp = JSON.parse(body)?.lanIp || null; } catch (_) {}
      targetUsesTls = isTls;
      resolve({ online: true, tls: isTls, status: res.statusCode, lanIp });
    });
  };
  return new Promise((resolve) => {
    const req = https.request(
      {
        host: TARGET_HOST,
        port: TARGET_PORT,
        path: "/api/health",
        method: "GET",
        rejectUnauthorized: false,
        timeout: 1500
      },
      (res) => parseHealth(res, true, resolve)
    );
    req.on("error", () => {
      const req2 = http.request(
        {
          host: TARGET_HOST,
          port: TARGET_PORT,
          path: "/api/health",
          method: "GET",
          timeout: 1500
        },
        (res2) => parseHealth(res2, false, resolve)
      );
      req2.on("error", () => resolve({ online: false, tls: targetUsesTls, status: 0, lanIp: null }));
      req2.on("timeout", () => { req2.destroy(); resolve({ online: false, tls: targetUsesTls, status: 0, lanIp: null }); });
      req2.end();
    });
    req.on("timeout", () => { req.destroy(); resolve({ online: false, tls: targetUsesTls, status: 0, lanIp: null }); });
    req.end();
  });
}

function isProxyPath(urlPath) {
  return (
    urlPath === "/socket.io" ||
    urlPath.startsWith("/socket.io/") ||
    urlPath.startsWith("/socket.io?") ||
    urlPath.startsWith("/api/") ||
    urlPath.startsWith("/uploads/")
  );
}

function proxyHttpRequest(clientReq, clientRes) {
  const headers = { ...clientReq.headers };
  headers.host = `${TARGET_HOST}:${TARGET_PORT}`;

  const mod = targetUsesTls ? https : http;
  const opts = {
    hostname: TARGET_HOST,
    port: TARGET_PORT,
    path: clientReq.url,
    method: clientReq.method,
    headers,
    ...(targetUsesTls ? { rejectUnauthorized: false } : {})
  };

  const upstream = mod.request(opts, (upRes) => {
    clientRes.writeHead(upRes.statusCode || 502, upRes.headers);
    upRes.pipe(clientRes, { end: true });
  });

  upstream.on("error", async (err) => {
    // Re-probe protocol once in case TCS Server switched HTTP <-> HTTPS
    await probeTargetProtocol();
    if (!clientRes.headersSent) {
      clientRes.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      clientRes.end(
        JSON.stringify({
          error: "TCS Server nije dostupan na " + TARGET_HOST + ":" + TARGET_PORT,
          hint: "Provjeri je li TCS Posluzitelj pokrenut (klikni POKRENI POSLUZITELJ).",
          detail: err.message
        })
      );
    }
  });

  clientReq.pipe(upstream, { end: true });
}

function handleUpgrade(req, socket, head) {
  const connectOpts = { host: TARGET_HOST, port: TARGET_PORT };
  const upstream = targetUsesTls
    ? tls.connect({ ...connectOpts, rejectUnauthorized: false })
    : net.connect(connectOpts);

  const onConnect = () => {
    let rawReq = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      const v = /^host$/i.test(k) ? `${TARGET_HOST}:${TARGET_PORT}` : req.rawHeaders[i + 1];
      rawReq += `${k}: ${v}\r\n`;
    }
    rawReq += "\r\n";
    upstream.write(rawReq);
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  };

  upstream.once(targetUsesTls ? "secureConnect" : "connect", onConnect);
  upstream.on("error", () => {
    try { socket.destroy(); } catch (_) {}
  });
  socket.on("error", () => {
    try { upstream.destroy(); } catch (_) {}
  });
}

function serveStatic(req, res) {
  let reqPath = "/";
  try {
    reqPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch (_) {
    reqPath = "/";
  }

  if (reqPath === "/mobile-status") {
    probeTargetProtocol().then((st) => {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ mobile: "ok", version: "2.40.0", target: `${TARGET_HOST}:${TARGET_PORT}`, ...st }));
    });
    return;
  }

  // Offline LAN In-App Update endpoint (serves F:\tcs-mobile\builds\version.json & APK)
  if (reqPath === "/mobile-update/version.json") {
    const buildsDir = path.join(__dirname, "builds");
    const verFile = path.join(buildsDir, "version.json");
    if (fs.existsSync(verFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(verFile, "utf8"));
        const hostHdr = req.headers.host || `127.0.0.1:${HTTP_PORT}`;
        const proto = req.socket && req.socket.encrypted ? "https" : "http";
        parsed.apkUrl = `${proto}://${hostHdr}/mobile-update/TCS-Mobile-latest.apk`;
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify(parsed));
        return;
      } catch (_) {}
    }
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "No local update manifest found" }));
    return;
  }

  if (reqPath === "/mobile-update/TCS-Mobile-latest.apk") {
    const buildsDir = path.join(__dirname, "builds");
    let apkPath = path.join(buildsDir, "TCS-Mobile-latest.apk");
    if (!fs.existsSync(apkPath) && fs.existsSync(buildsDir)) {
      const found = fs.readdirSync(buildsDir).filter((f) => /\.apk$/i.test(f)).sort().pop();
      if (found) apkPath = path.join(buildsDir, found);
    }
    if (fs.existsSync(apkPath)) {
      const st = fs.statSync(apkPath);
      res.writeHead(200, {
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Disposition": 'attachment; filename="TCS-Mobile-latest.apk"',
        "Content-Length": st.size
      });
      fs.createReadStream(apkPath).pipe(res);
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("APK not found");
    return;
  }

  if (reqPath === "/" || reqPath === "") reqPath = "/index.html";
  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.join(WWW_DIR, safePath);

  if (!fullPath.startsWith(WWW_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.stat(fullPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" || ext === ".js" || ext === ".css" ? "no-cache" : "public, max-age=3600"
    });
    fs.createReadStream(fullPath).pipe(res);
  });
}

function requestHandler(req, res) {
  if (isProxyPath(req.url || "")) {
    return proxyHttpRequest(req, res);
  }
  return serveStatic(req, res);
}

async function main() {
  const probe = await probeTargetProtocol();
  const tlsCreds = findTlsCertPair();
  const lanIps = getLanIps(probe.lanIp);
  const mainIp = probe.lanIp || (lanIps.length ? lanIps[0].address : "127.0.0.1");

  const httpServer = http.createServer(requestHandler);
  httpServer.on("upgrade", handleUpgrade);

  await new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(HTTP_PORT, "0.0.0.0", resolve);
  });

  let httpsActive = false;
  if (tlsCreds) {
    try {
      const httpsServer = https.createServer({ key: tlsCreds.key, cert: tlsCreds.cert }, requestHandler);
      httpsServer.on("upgrade", handleUpgrade);
      await new Promise((resolve, reject) => {
        httpsServer.once("error", reject);
        httpsServer.listen(HTTPS_PORT, "0.0.0.0", resolve);
      });
      httpsActive = true;
    } catch (e) {
      console.warn("[WARN] HTTPS mobile port nije pokrenut:", e.message);
    }
  }

  console.log("");
  console.log("====================================================================");
  console.log("  TCS MOBILE v2.40 — SAMOSTALNI LAN MOBILNI POKRETAC (ODVOJENI BUILD)");
  console.log("====================================================================");
  console.log(`  Status TCS Posluzitelja (${TARGET_HOST}:${TARGET_PORT}): ${
    probe.online
      ? "ONLINE (" + (probe.tls ? "HTTPS/TLS" : "HTTP") + ")"
      : "NIJE POKRENUT (pokreni TCS Server i klikni POKRENI POSLUZITELJ)"
  }`);
  console.log("");
  console.log("  OTVORI NA SVOM ANDROID TELEFONU (isti Wi-Fi kao ovo racunalo):");
  console.log("");
  console.log(`  1) Najbrzi pristup (bez upozorenja za certifikat):`);
  console.log(`     http://${mainIp}:${HTTP_PORT}`);
  if (httpsActive) {
    console.log("");
    console.log(`  2) PWA instalacija + GPS -> MGRS (zahtijeva HTTPS):`);
    console.log(`     https://${mainIp}:${HTTPS_PORT}`);
    console.log(`     (U Chromeu: Napredno -> Nastavi -> izbornik 3 tocke -> Dodaj na pocetni zaslon)`);
  }
  if (lanIps.length > 1) {
    console.log("");
    console.log("  Ostale lokalne IP adrese ovog racunala:");
    lanIps.slice(1).forEach((x) => {
      console.log(`     - http://${x.address}:${HTTP_PORT}  (${x.name})`);
    });
  }
  console.log("");
  console.log(`  Test na ovom racunalu (Chrome/Edge F12 -> mobitel): http://localhost:${HTTP_PORT}`);
  console.log("  Zaustavljanje: pritisni Ctrl+C");
  console.log("====================================================================");
  console.log("");
}

main().catch((err) => {
  console.error("[GRESKA] Nije moguce pokrenuti TCS Mobile server:", err);
  process.exit(1);
});
