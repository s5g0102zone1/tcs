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
import android.net.Uri;
import android.net.http.SslError;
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
import java.io.File;

public class MainActivity extends BridgeActivity {

    private static final int REQ_LOCATION_PERM = 1042;
    private long activeDownloadId = -1L;
    private File pendingApkFile = null;
    private BroadcastReceiver downloadReceiver = null;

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

            // Expose native 1-tap In-App Updater to mobile.js as window.TcsUpdater
            webView.addJavascriptInterface(new TcsUpdaterBridge(), "TcsUpdater");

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

    private class TcsUpdaterBridge {
        @JavascriptInterface
        public String getVersionName() {
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                return info.versionName != null ? info.versionName : "2.39";
            } catch (Exception e) {
                return "2.39";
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
                return 239;
            }
        }

        @JavascriptInterface
        public void downloadAndInstall(final String apkUrl, final String versionLabel) {
            runOnUiThread(() -> startApkDownload(apkUrl, versionLabel));
        }
    }

    private void startApkDownload(String apkUrl, String versionLabel) {
        if (apkUrl == null || apkUrl.trim().isEmpty()) return;

        // Ensure Android 8+ allows this app to launch the system package installer
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(this, "Dopusti instalaciju ažuriranja za TCS Mobile, pa pokušaj ponovno.", Toast.LENGTH_LONG).show();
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
            req.setTitle("TCS Mobile v" + versionLabel);
            req.setDescription("Preuzimanje ažuriranja...");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setMimeType("application/vnd.android.package-archive");
            req.setDestinationUri(Uri.fromFile(targetFile));

            activeDownloadId = dm.enqueue(req);
            Toast.makeText(this, "Preuzimanje TCS Mobile v" + versionLabel + " pokrenuto...", Toast.LENGTH_SHORT).show();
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
