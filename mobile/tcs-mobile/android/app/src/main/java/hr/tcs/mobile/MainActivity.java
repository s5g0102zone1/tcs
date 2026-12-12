package hr.tcs.mobile;

import android.Manifest;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.view.Window;
import android.webkit.SslErrorHandler;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {

    private static final int REQ_LOCATION_PERM = 1042;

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
