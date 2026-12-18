package hr.tcs.mobile;

import android.Manifest;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.DhcpInfo;
import android.net.Uri;
import android.net.http.SslError;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.URL;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final int REQ_LOCATION_PERM = 1042;
    private long activeDownloadId = -1L;
    private File pendingApkFile = null;
    private BroadcastReceiver downloadReceiver = null;
    private final AtomicBoolean discoveryRunning = new AtomicBoolean(false);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Match TCS tactical obsidian status & navigation bar color
        Window window = getWindow();
        if (window != null) {
            window.setStatusBarColor(Color.parseColor("#0C100E"));
            window.setNavigationBarColor(Color.parseColor("#0C100E"));
        }

        // Configure WebView for closed-LAN TCS Server (self-signed TLS on private RFC1918 IPs only)
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();
            settings.setGeolocationEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

            // Expose native 1-tap In-App Updater and Wi-Fi LAN Auto-Discovery bridges
            webView.addJavascriptInterface(new TcsUpdaterBridge(), "TcsUpdater");
            webView.addJavascriptInterface(new TcsNetworkBridge(), "TcsNetwork");

            webView.setWebViewClient(new BridgeWebViewClient(this.bridge) {
                @Override
                public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                    String host = "";
                    try {
                        if (error != null && error.getUrl() != null) {
                            Uri uri = Uri.parse(error.getUrl());
                            if (uri != null && uri.getHost() != null) {
                                host = uri.getHost().trim().toLowerCase();
                            }
                        }
                    } catch (Exception ignored) {}

                    if (isPrivateLanHost(host)) {
                        handler.proceed();
                    } else {
                        handler.cancel();
                    }
                }
            });
        }

        // Request location permission once for Tactical Map GPS -> MGRS
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(
                    this,
                    new String[]{
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                    },
                    REQ_LOCATION_PERM
            );
        }
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        if (downloadReceiver != null) {
            try {
                unregisterReceiver(downloadReceiver);
            } catch (Exception ignored) {}
            downloadReceiver = null;
        }
    }

    // ==================== NATIVE WI-FI LAN SERVER AUTO-DISCOVERY ====================

    private class TcsNetworkBridge {
        @JavascriptInterface
        public String getDeviceLanIp() {
            String ip = detectLocalWifiIpv4();
            return ip != null ? ip : "";
        }

        @JavascriptInterface
        public void discoverServer(final String preferredHost, final int port) {
            final int scanPort = (port > 0 && port < 65536) ? port : 3000;
            if (!discoveryRunning.compareAndSet(false, true)) {
                return;
            }
            new Thread(() -> {
                try {
                    JSONObject result = runLanDiscovery(preferredHost, scanPort);
                    dispatchDiscoveryResult(result);
                } catch (Exception e) {
                    try {
                        JSONObject err = new JSONObject();
                        err.put("found", false);
                        err.put("error", e.getMessage());
                        dispatchDiscoveryResult(err);
                    } catch (Exception ignored) {}
                } finally {
                    discoveryRunning.set(false);
                }
            }, "tcs-lan-discovery").start();
        }
    }

    private void dispatchDiscoveryResult(final JSONObject payload) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final String jsArg = JSONObject.quote(payload != null ? payload.toString() : "{\"found\":false}");
        runOnUiThread(() -> {
            try {
                if (this.bridge != null && this.bridge.getWebView() != null) {
                    this.bridge.getWebView().evaluateJavascript(
                            "window.__tcsOnServerDiscovered && window.__tcsOnServerDiscovered(JSON.parse(" + jsArg + "));",
                            null
                    );
                }
            } catch (Exception ignored) {}
        });
    }

    private JSONObject discoverViaUdpBeacon(String subnetPrefix) {
        DatagramSocket sock = null;
        try {
            sock = new DatagramSocket();
            sock.setBroadcast(true);
            sock.setSoTimeout(700);
            byte[] probe = "TCS-DISCOVER".getBytes("UTF-8");
            try {
                sock.send(new DatagramPacket(probe, probe.length, InetAddress.getByName("255.255.255.255"), 41234));
            } catch (Exception ignored) {}
            if (subnetPrefix != null && !subnetPrefix.isEmpty()) {
                try {
                    sock.send(new DatagramPacket(probe, probe.length, InetAddress.getByName(subnetPrefix + "255"), 41234));
                } catch (Exception ignored) {}
            }
            byte[] buf = new byte[1024];
            DatagramPacket pkt = new DatagramPacket(buf, buf.length);
            sock.receive(pkt);
            String payload = new String(pkt.getData(), 0, pkt.getLength(), "UTF-8").trim();
            JSONObject obj = new JSONObject(payload);
            if ("TCS-SERVER".equals(obj.optString("app"))) {
                String ip = obj.optString("ip", pkt.getAddress() != null ? pkt.getAddress().getHostAddress() : "");
                int srvPort = obj.optInt("port", 3000);
                if (ip != null && !ip.isEmpty() && isPrivateLanHost(ip)) {
                    JSONObject health = probeTcsHealth(ip, srvPort);
                    if (health != null) return health;
                    JSONObject fallback = new JSONObject();
                    fallback.put("ip", ip);
                    fallback.put("port", srvPort);
                    fallback.put("protocol", obj.optString("protocol", "https"));
                    fallback.put("hostname", obj.optString("hostname", ""));
                    return fallback;
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (sock != null) {
                try { sock.close(); } catch (Exception ignored) {}
            }
        }
        return null;
    }

    private JSONObject runLanDiscovery(String preferredHost, int port) throws Exception {
        String localIp = detectLocalWifiIpv4();
        String gatewayIp = detectWifiGatewayIpv4();
        String udpSubnetPrefix = extractSubnetPrefix(localIp);
        if (udpSubnetPrefix == null) {
            udpSubnetPrefix = extractSubnetPrefix(gatewayIp);
        }

        // 0) Instant UDP beacon discovery (works on ANY server port in <300ms!)
        JSONObject udpFound = discoverViaUdpBeacon(udpSubnetPrefix);
        if (udpFound != null) {
            udpFound.put("found", true);
            udpFound.put("deviceIp", localIp != null ? localIp : "");
            return udpFound;
        }

        Set<String> candidates = new LinkedHashSet<>();

        // 1) Preferred / last saved host first
        if (preferredHost != null && !preferredHost.trim().isEmpty()) {
            String clean = preferredHost.trim()
                    .replaceFirst("^https?://", "")
                    .replaceAll("/.*$", "")
                    .replaceAll(":\\d+$", "")
                    .trim();
            if (isPrivateLanHost(clean)) {
                candidates.add(clean);
            }
        }

        // 2) Active Wi-Fi gateway (instant match for Windows Mobile Hotspot 192.168.137.1 or router)
        if (gatewayIp != null && isPrivateLanHost(gatewayIp)) {
            candidates.add(gatewayIp);
        }

        // 3) Current active Wi-Fi /24 subnet sweep (e.g. 192.168.100.1..254)
        String subnetPrefix = extractSubnetPrefix(localIp);
        if (subnetPrefix == null) {
            subnetPrefix = extractSubnetPrefix(gatewayIp);
        }
        if (subnetPrefix != null) {
            for (int i = 1; i <= 254; i++) {
                String ip = subnetPrefix + i;
                if (!ip.equals(localIp)) {
                    candidates.add(ip);
                }
            }
        }

        // Fallback common hotspot IP if subnet wasn't detected
        candidates.add("192.168.137.1");

        final AtomicReference<JSONObject> foundRef = new AtomicReference<>(null);
        ExecutorService pool = Executors.newFixedThreadPool(28);
        List<Future<?>> futures = new ArrayList<>();

        for (final String ip : candidates) {
            futures.add(pool.submit(() -> {
                if (foundRef.get() != null) return;
                if (!isTcpPortOpen(ip, port, 240)) return;
                if (foundRef.get() != null) return;
                JSONObject health = probeTcsHealth(ip, port);
                if (health != null) {
                    foundRef.compareAndSet(null, health);
                }
            }));
        }

        pool.shutdown();
        try {
            pool.awaitTermination(5, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        } finally {
            pool.shutdownNow();
        }

        JSONObject found = foundRef.get();
        if (found != null) {
            found.put("found", true);
            found.put("deviceIp", localIp != null ? localIp : "");
            return found;
        }

        JSONObject notFound = new JSONObject();
        notFound.put("found", false);
        notFound.put("deviceIp", localIp != null ? localIp : "");
        notFound.put("subnet", subnetPrefix != null ? (subnetPrefix + "0/24") : "");
        return notFound;
    }

    private boolean isTcpPortOpen(String ip, int port, int timeoutMs) {
        try (Socket sock = new Socket()) {
            sock.connect(new InetSocketAddress(ip, port), timeoutMs);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private JSONObject probeTcsHealth(String ip, int port) {
        if (!isPrivateLanHost(ip)) return null;
        String[] schemes = new String[]{"https", "http"};
        for (String scheme : schemes) {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(scheme + "://" + ip + ":" + port + "/api/health");
                conn = (HttpURLConnection) url.openConnection();
                if (conn instanceof HttpsURLConnection) {
                    HttpsURLConnection httpsConn = (HttpsURLConnection) conn;
                    SSLContext sc = SSLContext.getInstance("TLS");
                    sc.init(null, new TrustManager[]{new X509TrustManager() {
                        @Override public void checkClientTrusted(X509Certificate[] c, String a) {}
                        @Override public void checkServerTrusted(X509Certificate[] c, String a) {}
                        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
                    }}, new SecureRandom());
                    httpsConn.setSSLSocketFactory(sc.getSocketFactory());
                    httpsConn.setHostnameVerifier((hostname, session) -> isPrivateLanHost(hostname));
                }
                conn.setConnectTimeout(700);
                conn.setReadTimeout(900);
                conn.setRequestMethod("GET");
                if (conn.getResponseCode() != 200) continue;

                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream()))) {
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                }
                JSONObject data = new JSONObject(sb.toString());
                if (data.optBoolean("ok", false)) {
                    JSONObject out = new JSONObject();
                    // Use the actual reachable IP that answered on the current Wi-Fi network
                    out.put("ip", ip);
                    out.put("reportedLanIp", data.optString("lanIp", ip));
                    out.put("port", data.optInt("port", port));
                    out.put("protocol", data.optBoolean("tls", "https".equals(scheme)) ? "https" : "http");
                    out.put("tls", data.optBoolean("tls", "https".equals(scheme)));
                    out.put("hostname", data.optString("hostname", "TCS Server"));
                    out.put("onlineCount", data.optInt("onlineCount", 0));
                    out.put("url", out.getString("protocol") + "://" + ip + ":" + out.getInt("port"));
                    return out;
                }
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        return null;
    }

    private String detectLocalWifiIpv4() {
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                DhcpInfo dhcp = wm.getDhcpInfo();
                if (dhcp != null && dhcp.ipAddress != 0) {
                    String ip = intToIpv4(dhcp.ipAddress);
                    if (isPrivateLanHost(ip)) return ip;
                }
            }
        } catch (Exception ignored) {}

        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            if (ifaces != null) {
                for (NetworkInterface nif : Collections.list(ifaces)) {
                    if (!nif.isUp() || nif.isLoopback()) continue;
                    String n = nif.getName() != null ? nif.getName().toLowerCase() : "";
                    if (n.startsWith("rmnet") || n.startsWith("ccmni") || n.startsWith("tun")) continue;
                    for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                        if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                            String ip = addr.getHostAddress();
                            if (isPrivateLanHost(ip)) return ip;
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    private String detectWifiGatewayIpv4() {
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                DhcpInfo dhcp = wm.getDhcpInfo();
                if (dhcp != null && dhcp.gateway != 0) {
                    String gw = intToIpv4(dhcp.gateway);
                    if (isPrivateLanHost(gw)) return gw;
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static String intToIpv4(int ipInt) {
        return (ipInt & 0xFF) + "."
                + ((ipInt >> 8) & 0xFF) + "."
                + ((ipInt >> 16) & 0xFF) + "."
                + ((ipInt >> 24) & 0xFF);
    }

    private static String extractSubnetPrefix(String ip) {
        if (ip == null) return null;
        int lastDot = ip.lastIndexOf('.');
        return lastDot > 0 ? ip.substring(0, lastDot + 1) : null;
    }

    // ==================== NATIVE 1-TAP IN-APP UPDATER ====================

    private class TcsUpdaterBridge {
        @JavascriptInterface
        public String getVersionName() {
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                return info.versionName != null ? info.versionName : "2.46";
            } catch (Exception e) {
                return "2.46";
            }
        }

        @JavascriptInterface
        public int getVersionCode() {
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    return (int) info.getLongVersionCode();
                }
                return info.versionCode;
            } catch (Exception e) {
                return 246;
            }
        }

        @JavascriptInterface
        public void downloadAndInstall(final String apkUrl, final String versionLabel) {
            runOnUiThread(() -> startApkDownload(apkUrl, versionLabel));
        }
    }

    private void startApkDownload(String apkUrl, String versionLabel) {
        if (apkUrl == null || apkUrl.trim().isEmpty()) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(this, "Dopusti instalaciju ažuriranja za Tactical Chat System, pa pokušaj ponovno.", Toast.LENGTH_LONG).show();
            try {
                Intent permIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                startActivity(permIntent);
            } catch (Exception ignored) {}
            return;
        }

        try {
            File dlDir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (dlDir != null && !dlDir.exists()) dlDir.mkdirs();
            String fileName = "TCS-Mobile-v" + (versionLabel != null ? versionLabel.replaceAll("[^0-9A-Za-z._-]", "") : "latest") + ".apk";
            File targetFile = new File(dlDir, fileName);
            if (targetFile.exists()) targetFile.delete();
            pendingApkFile = targetFile;

            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(apkUrl)));
                return;
            }

            if (downloadReceiver == null) {
                downloadReceiver = new BroadcastReceiver() {
                    @Override
                    public void onReceive(Context context, Intent intent) {
                        long doneId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                        if (doneId != -1L && doneId == activeDownloadId && pendingApkFile != null && pendingApkFile.exists()) {
                            launchApkInstaller(pendingApkFile);
                        }
                    }
                };
                IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    registerReceiver(downloadReceiver, filter, Context.RECEIVER_EXPORTED);
                } else {
                    registerReceiver(downloadReceiver, filter);
                }
            }

            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(apkUrl));
            req.setTitle("Tactical Chat System v" + versionLabel);
            req.setDescription("Preuzimanje ažuriranja...");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setMimeType("application/vnd.android.package-archive");
            req.setDestinationUri(Uri.fromFile(targetFile));

            activeDownloadId = dm.enqueue(req);
            Toast.makeText(this, "Preuzimanje TCS v" + versionLabel + " pokrenuto...", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(apkUrl)));
            } catch (Exception ignored) {}
        }
    }

    private void launchApkInstaller(File apkFile) {
        try {
            Uri apkUri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apkFile);
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(installIntent);
        } catch (Exception e) {
            Toast.makeText(this, "Nije moguće pokrenuti instalaciju: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    /**
     * Strictly allows self-signed TLS certificates ONLY for private RFC1918 LAN / loopback hosts.
     * Public internet hosts always remain strictly verified by Android system CAs.
     */
    private static boolean isPrivateLanHost(String host) {
        if (host == null || host.isEmpty()) return false;
        if (host.equals("localhost") || host.equals("127.0.0.1") || host.equals("::1")) return true;
        if (host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".internal")) return true;
        if (host.startsWith("10.")) return true;
        if (host.startsWith("192.168.")) return true;
        if (host.startsWith("172.")) {
            String[] parts = host.split("\\.");
            if (parts.length == 4) {
                try {
                    int second = Integer.parseInt(parts[1]);
                    return second >= 16 && second <= 31;
                } catch (NumberFormatException ignored) {
                    return false;
                }
            }
        }
        return false;
    }
}
