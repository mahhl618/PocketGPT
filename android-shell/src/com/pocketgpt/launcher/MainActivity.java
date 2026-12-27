package com.pocketgpt.launcher;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final int PORT = 3080;
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final String PREFS_NAME = "pocketgpt_launcher";
    private static final String KEY_INSTANCE_ID = "expected_instance_id";
    private static final String KEY_LAST_HOST = "last_host";

    // Auto-pinned on first verified /api/health handshake (left blank for clean universal builds)
    private static final String DEFAULT_INSTANCE_ID = "";
    private static final String DEFAULT_LAST_HOST = "";

    private SharedPreferences prefs;
    private FrameLayout rootLayout;
    private WebView webView;
    private ScrollView offlineContainer;
    private TextView statusTitle;
    private TextView statusDetail;
    private TextView fingerprintBadge;
    private EditText manualIpInput;
    private Button manualConnectBtn;
    private Button resetBindBtn;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private volatile String activeHost = null;
    private volatile boolean isProbing = false;
    private volatile boolean webLoaded = false;
    private ValueCallback<Uri[]> fileUploadCallback = null;
    private long lastBackPressAt = 0L;

    private final Runnable retryRunnable = new Runnable() {
        @Override
        public void run() {
            if (!webLoaded && !isFinishing()) {
                startDiscovery(false);
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);

        boolean dark = isNightMode();

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(dark ? Color.parseColor("#212121") : Color.parseColor("#FFFFFF"));
        setupWindowInsets(rootLayout);

        setupWebView(dark);
        setupOfflineView(dark);

        rootLayout.addView(webView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));
        rootLayout.addView(offlineContainer, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        setContentView(rootLayout);
        rootLayout.post(() -> applySystemBars(dark));
        showOffline("正在连接 PocketGPT 服务端...", "正在自动探测当前热点网关并核对专属实例指纹");
        startDiscovery(true);
    }

    private boolean isNightMode() {
        int mask = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mask == Configuration.UI_MODE_NIGHT_YES;
    }

    private void applySystemBars(boolean dark) {
        try {
            Window window = getWindow();
            if (window == null || window.getDecorView() == null) return;
            int bg = dark ? Color.parseColor("#212121") : Color.parseColor("#FFFFFF");
            if (Build.VERSION.SDK_INT >= 35) {
                WindowInsetsController ctrl = window.getInsetsController();
                if (ctrl != null) {
                    int flags = dark ? 0 : (WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
                    ctrl.setSystemBarsAppearance(
                        flags,
                        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                    );
                }
            } else {
                window.setStatusBarColor(bg);
                window.setNavigationBarColor(bg);
                if (Build.VERSION.SDK_INT >= 30) {
                    WindowInsetsController ctrl = window.getInsetsController();
                    if (ctrl != null) {
                        int flags = dark ? 0 : (WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
                        ctrl.setSystemBarsAppearance(
                            flags,
                            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                        );
                    }
                } else if (!dark) {
                    View decor = window.getDecorView();
                    decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                        | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
                }
            }
        } catch (Exception ignored) {
        }
    }

    private void setupWindowInsets(View target) {
        target.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets sys = insets.getInsets(WindowInsets.Type.systemBars());
                android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
                int bottom = Math.max(sys.bottom, ime.bottom);
                v.setPadding(sys.left, sys.top, sys.right, bottom);
            } else {
                v.setPadding(
                    insets.getSystemWindowInsetLeft(),
                    insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(),
                    insets.getSystemWindowInsetBottom()
                );
            }
            return insets;
        });
    }

    private void setupWebView(boolean dark) {
        webView = new WebView(this);
        webView.setBackgroundColor(dark ? Color.parseColor("#212121") : Color.parseColor("#FFFFFF"));
        webView.setVisibility(View.GONE);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String host = uri.getHost();
                String current = activeHost;
                // Keep ONLY verified host server origin inside WebView; hand off all external links to system browser
                if (current != null && current.equals(host) && uri.getPort() == PORT) {
                    return false;
                }
                try {
                    Intent ext = new Intent(Intent.ACTION_VIEW, uri);
                    ext.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(ext);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "无法打开外部链接", Toast.LENGTH_SHORT).show();
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (activeHost != null && url != null && url.startsWith("http://" + activeHost + ":" + PORT)) {
                    webLoaded = true;
                    offlineContainer.setVisibility(View.GONE);
                    webView.setVisibility(View.VISIBLE);
                    CookieManager.getInstance().flush();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    webLoaded = false;
                    activeHost = null;
                    showOffline("与服务端暂时断开", "可能热点已重开或 IP 已变更，正在自动重新搜寻服务端...");
                    scheduleRetry(1500);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                WebView view,
                ValueCallback<Uri[]> filePathCallback,
                FileChooserParams fileChooserParams
            ) {
                if (fileUploadCallback != null) {
                    fileUploadCallback.onReceiveValue(null);
                }
                fileUploadCallback = filePathCallback;
                try {
                    Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    startActivityForResult(Intent.createChooser(intent, "选择图片、课件或音频"), REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    fileUploadCallback = null;
                    Toast.makeText(MainActivity.this, "无法打开文件选择器", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(
                String url,
                String userAgent,
                String contentDisposition,
                String mimetype,
                long contentLength
            ) {
                if (url == null) return;
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    try {
                        DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                        String cookie = CookieManager.getInstance().getCookie(url);
                        if (cookie != null) req.addRequestHeader("Cookie", cookie);
                        req.addRequestHeader("User-Agent", userAgent);
                        String filename = extractDownloadFilename(url, contentDisposition, mimetype);
                        req.setTitle(filename);
                        req.setNotificationVisibility(
                            DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
                        );
                        req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
                        DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                        if (dm != null) {
                            dm.enqueue(req);
                            Toast.makeText(MainActivity.this, "已开始下载：" + filename, Toast.LENGTH_SHORT).show();
                        }
                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "下载失败：" + e.getMessage(), Toast.LENGTH_SHORT).show();
                    }
                } else {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    } catch (Exception ignored) {
                    }
                }
            }
        });
    }

    private String extractDownloadFilename(String url, String contentDisposition, String mimetype) {
        if (contentDisposition != null) {
            try {
                int idx = contentDisposition.toLowerCase().indexOf("filename*=");
                if (idx >= 0) {
                    String part = contentDisposition.substring(idx + 10).trim();
                    int semi = part.indexOf(';');
                    if (semi >= 0) part = part.substring(0, semi).trim();
                    if (part.toLowerCase().startsWith("utf-8''")) {
                        part = part.substring(7);
                    }
                    String decoded = URLDecoder.decode(part, "UTF-8").replaceAll("[\\\\/:*?\"<>|]", "_").trim();
                    if (!decoded.isEmpty()) return decoded;
                }
            } catch (Exception ignored) {
            }
        }
        try {
            Uri parsed = Uri.parse(url);
            String pathParam = parsed.getQueryParameter("path");
            if (pathParam != null && !pathParam.isEmpty()) {
                int slash = pathParam.lastIndexOf('/');
                String base = slash >= 0 ? pathParam.substring(slash + 1) : pathParam;
                base = base.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
                if (!base.isEmpty()) return base;
            }
        } catch (Exception ignored) {
        }
        return URLUtil.guessFileName(url, contentDisposition, mimetype);
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()
        ));
    }

    private GradientDrawable roundedBox(int fillColor, int strokeColor, int radiusDp) {
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(fillColor);
        if (strokeColor != 0) gd.setStroke(dp(1), strokeColor);
        gd.setCornerRadius(dp(radiusDp));
        return gd;
    }

    private void setupOfflineView(boolean dark) {
        int bgMain = dark ? Color.parseColor("#212121") : Color.parseColor("#FAFAFA");
        int bgCard = dark ? Color.parseColor("#2B2B2B") : Color.parseColor("#FFFFFF");
        int border = dark ? Color.parseColor("#3E3E3E") : Color.parseColor("#E5E5E5");
        int textPrimary = dark ? Color.parseColor("#ECECEC") : Color.parseColor("#171717");
        int textMuted = dark ? Color.parseColor("#A3A3A3") : Color.parseColor("#666666");
        int btnBg = dark ? Color.parseColor("#FFFFFF") : Color.parseColor("#171717");
        int btnFg = dark ? Color.parseColor("#171717") : Color.parseColor("#FFFFFF");

        offlineContainer = new ScrollView(this);
        offlineContainer.setBackgroundColor(bgMain);
        offlineContainer.setFillViewport(true);

        LinearLayout center = new LinearLayout(this);
        center.setOrientation(LinearLayout.VERTICAL);
        center.setGravity(Gravity.CENTER);
        center.setPadding(dp(20), dp(24), dp(20), dp(24));

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(roundedBox(bgCard, border, 22));
        card.setPadding(dp(22), dp(24), dp(22), dp(22));

        statusTitle = new TextView(this);
        statusTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 19);
        statusTitle.setTextColor(textPrimary);
        statusTitle.getPaint().setFakeBoldText(true);
        card.addView(statusTitle);

        statusDetail = new TextView(this);
        statusDetail.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        statusDetail.setTextColor(textMuted);
        statusDetail.setLineSpacing(dp(3), 1f);
        LinearLayout.LayoutParams detailLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        detailLp.topMargin = dp(8);
        card.addView(statusDetail, detailLp);

        fingerprintBadge = new TextView(this);
        fingerprintBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        fingerprintBadge.setTextColor(Color.parseColor("#059669"));
        fingerprintBadge.setBackground(roundedBox(Color.parseColor("#1E10B981"), 0, 99));
        fingerprintBadge.setPadding(dp(10), dp(5), dp(10), dp(5));
        LinearLayout.LayoutParams badgeLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        badgeLp.topMargin = dp(12);
        card.addView(fingerprintBadge, badgeLp);
        refreshFingerprintBadge();

        TextView checklist = new TextView(this);
        checklist.setText("1. 请确认本机已连上自托管服务端所在设备的热点（或同一局域网）\n2. 公共 Wi-Fi 下会自动核对指纹，不匹配绝不加载\n3. 每 3 秒自动重连，服务端换 IP 也无需改任何设置");
        checklist.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        checklist.setTextColor(textMuted);
        checklist.setLineSpacing(dp(4), 1f);
        LinearLayout.LayoutParams chkLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        chkLp.topMargin = dp(14);
        card.addView(checklist, chkLp);

        TextView manualLabel = new TextView(this);
        manualLabel.setText("同连局域网路由器时，可手动填写服务端的局域网 IP：");
        manualLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        manualLabel.setTextColor(textMuted);
        LinearLayout.LayoutParams mlLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        mlLp.topMargin = dp(16);
        card.addView(manualLabel, mlLp);

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rowLp.topMargin = dp(8);

        manualIpInput = new EditText(this);
        manualIpInput.setHint("如 192.168.1.100");
        manualIpInput.setText(prefs.getString(KEY_LAST_HOST, DEFAULT_LAST_HOST));
        manualIpInput.setSingleLine(true);
        manualIpInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        manualIpInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        manualIpInput.setTextColor(textPrimary);
        manualIpInput.setHintTextColor(textMuted);
        manualIpInput.setBackground(roundedBox(bgMain, border, 12));
        manualIpInput.setPadding(dp(12), dp(10), dp(12), dp(10));
        LinearLayout.LayoutParams inLp = new LinearLayout.LayoutParams(
            0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f
        );
        row.addView(manualIpInput, inLp);

        manualConnectBtn = new Button(this);
        manualConnectBtn.setText("连接");
        manualConnectBtn.setAllCaps(false);
        manualConnectBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        manualConnectBtn.setTextColor(btnFg);
        manualConnectBtn.setBackground(roundedBox(btnBg, 0, 12));
        manualConnectBtn.setPadding(dp(16), dp(8), dp(16), dp(8));
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        btnLp.leftMargin = dp(8);
        row.addView(manualConnectBtn, btnLp);
        card.addView(row, rowLp);

        manualConnectBtn.setOnClickListener(v -> {
            String raw = manualIpInput.getText().toString().trim()
                .replaceFirst("^https?://", "")
                .replaceFirst(":\\d+.*$", "");
            if (!isPrivateIpv4(raw)) {
                Toast.makeText(this, "安全限制：仅允许输入内网私有 IP 地址", Toast.LENGTH_SHORT).show();
                return;
            }
            probeManualHost(raw);
        });

        LinearLayout footerRow = new LinearLayout(this);
        footerRow.setOrientation(LinearLayout.HORIZONTAL);
        footerRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams fLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        fLp.topMargin = dp(14);

        Button retryBtn = new Button(this);
        retryBtn.setText("立即重试");
        retryBtn.setAllCaps(false);
        retryBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        retryBtn.setTextColor(textPrimary);
        retryBtn.setBackground(roundedBox(bgMain, border, 10));
        retryBtn.setPadding(dp(12), dp(6), dp(12), dp(6));
        retryBtn.setOnClickListener(v -> startDiscovery(true));
        footerRow.addView(retryBtn);

        resetBindBtn = new Button(this);
        resetBindBtn.setText("重装过服务端？重新绑定指纹");
        resetBindBtn.setAllCaps(false);
        resetBindBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        resetBindBtn.setTextColor(textMuted);
        resetBindBtn.setBackgroundColor(Color.TRANSPARENT);
        LinearLayout.LayoutParams rbLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rbLp.leftMargin = dp(8);
        resetBindBtn.setOnClickListener(v -> {
            prefs.edit().remove(KEY_INSTANCE_ID).apply();
            refreshFingerprintBadge();
            Toast.makeText(this, "已清除旧指纹，请在服务端热点或局域网下重新连接绑定", Toast.LENGTH_SHORT).show();
            startDiscovery(true);
        });
        footerRow.addView(resetBindBtn, rbLp);
        card.addView(footerRow, fLp);

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        center.addView(card, cardLp);
        offlineContainer.addView(center);
    }

    private void refreshFingerprintBadge() {
        String id = prefs.getString(KEY_INSTANCE_ID, "");
        if (id != null && id.length() > 12) {
            String masked = id.substring(0, 9) + "••••" + id.substring(id.length() - 4);
            fingerprintBadge.setText("已锁定服务端指纹: " + masked);
        } else {
            fingerprintBadge.setText("待首次连接并自动锁定服务端指纹");
        }
    }

    private void showOffline(String title, String detail) {
        mainHandler.post(() -> {
            statusTitle.setText(title);
            statusDetail.setText(detail);
            refreshFingerprintBadge();
            webView.setVisibility(View.GONE);
            offlineContainer.setVisibility(View.VISIBLE);
        });
    }

    private void scheduleRetry(long delayMs) {
        mainHandler.removeCallbacks(retryRunnable);
        mainHandler.postDelayed(retryRunnable, delayMs);
    }

    private static boolean isPrivateIpv4(String ip) {
        if (ip == null || !ip.matches("^\\d{1,3}(\\.\\d{1,3}){3}$")) return false;
        String[] parts = ip.split("\\.");
        int a = Integer.parseInt(parts[0]);
        int b = Integer.parseInt(parts[1]);
        int c = Integer.parseInt(parts[2]);
        int d = Integer.parseInt(parts[3]);
        if (a > 255 || b > 255 || c > 255 || d > 255) return false;
        if (a == 10) return true;
        if (a == 172 && b >= 16 && b <= 31) return true;
        return a == 192 && b == 168;
    }

    private List<String> collectCandidateHosts() {
        Set<String> hosts = new LinkedHashSet<>();

        // 1. Read active Wi-Fi default gateways + DHCP server address (handles Android IPv6/IPv4 dual-stack hotspot)
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                List<Network> networks = new ArrayList<>();
                Network active = cm.getActiveNetwork();
                if (active != null) networks.add(active);
                for (Network n : cm.getAllNetworks()) {
                    if (!networks.contains(n)) networks.add(n);
                }
                for (Network net : networks) {
                    NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                    if (caps == null || !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                        continue;
                    }
                    LinkProperties lp = cm.getLinkProperties(net);
                    if (lp == null) continue;
                    if (Build.VERSION.SDK_INT >= 30) {
                        Inet4Address dhcp = lp.getDhcpServerAddress();
                        if (dhcp != null && isPrivateIpv4(dhcp.getHostAddress())) {
                            hosts.add(dhcp.getHostAddress());
                        }
                    }
                    for (RouteInfo route : lp.getRoutes()) {
                        InetAddress gw = route.getGateway();
                        if (gw instanceof Inet4Address) {
                            String ip = gw.getHostAddress();
                            if (isPrivateIpv4(ip)) hosts.add(ip);
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }

        // 2. Last verified host as fallback (covers LAN router Wi-Fi where host server isn't gateway)
        String last = prefs.getString(KEY_LAST_HOST, DEFAULT_LAST_HOST);
        if (isPrivateIpv4(last)) hosts.add(last);

        return new ArrayList<>(hosts);
    }

    private static class ProbeResult {
        final boolean ok;
        final String host;
        final String instanceId;
        final String error;

        ProbeResult(boolean ok, String host, String instanceId, String error) {
            this.ok = ok;
            this.host = host;
            this.instanceId = instanceId;
            this.error = error;
        }
    }

    private ProbeResult probeHost(String host, int timeoutMs) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL("http://" + host + ":" + PORT + "/api/health");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setUseCaches(false);
            int code = conn.getResponseCode();
            if (code != 200) {
                return new ProbeResult(false, host, null, "HTTP " + code);
            }
            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(
                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
            )) {
                String line;
                while ((line = br.readLine()) != null && sb.length() < 4096) {
                    sb.append(line);
                }
            }
            JSONObject obj = new JSONObject(sb.toString());
            if (!obj.optBoolean("ok", false)) {
                return new ProbeResult(false, host, null, "服务未就绪");
            }
            String instId = obj.optString("instanceId", "");
            String expected = prefs.getString(KEY_INSTANCE_ID, "");
            if (expected != null && !expected.isEmpty()) {
                if (!expected.equals(instId)) {
                    return new ProbeResult(false, host, instId, "指纹不匹配，已安全拦截陌生设备");
                }
            } else if (!instId.startsWith("pgpt_")) {
                return new ProbeResult(false, host, instId, "非 PocketGPT 服务端");
            }
            return new ProbeResult(true, host, instId, null);
        } catch (Exception e) {
            return new ProbeResult(false, host, null, "连接超时");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void onHostVerified(String host, String instId) {
        activeHost = host;
        SharedPreferences.Editor ed = prefs.edit().putString(KEY_LAST_HOST, host);
        String existing = prefs.getString(KEY_INSTANCE_ID, "");
        if ((existing == null || existing.isEmpty()) && instId != null && instId.startsWith("pgpt_")) {
            ed.putString(KEY_INSTANCE_ID, instId);
        }
        ed.apply();

        final String targetUrl = "http://" + host + ":" + PORT + "/";
        mainHandler.post(() -> {
            mainHandler.removeCallbacks(retryRunnable);
            manualIpInput.setText(host);
            refreshFingerprintBadge();
            statusTitle.setText("已验证服务端，正在进入...");
            statusDetail.setText(targetUrl);
            webView.loadUrl(targetUrl);
        });
    }

    private void startDiscovery(boolean immediateUiFeedback) {
        if (isProbing) return;
        isProbing = true;
        if (immediateUiFeedback && !webLoaded) {
            showOffline("正在寻找 PocketGPT 服务端...", "自动检测当前热点网关并核对专属实例指纹");
        }
        executor.execute(() -> {
            try {
                List<String> candidates = collectCandidateHosts();
                if (candidates.isEmpty()) {
                    showOffline("未检测到 Wi-Fi 热点连接", "请先连上服务端所在设备的热点或同一局域网（每 3 秒自动重检）");
                    scheduleRetry(3000);
                    return;
                }
                boolean sawMismatch = false;
                for (String host : candidates) {
                    ProbeResult res = probeHost(host, 1200);
                    if (res.ok) {
                        onHostVerified(res.host, res.instanceId);
                        return;
                    }
                    if (res.error != null && res.error.contains("指纹不匹配")) {
                        sawMismatch = true;
                    }
                }
                if (sawMismatch) {
                    showOffline(
                        "已拦截非绑定设备",
                        "检测到当前网络有 3080 端口服务，但实例指纹与已绑定服务端不匹配，已拒绝加载以保护登录安全。"
                    );
                } else {
                    showOffline(
                        "正在等待服务端上线...",
                        "已探测网关：" + String.join("、", candidates) + "（每 3 秒自动重连）"
                    );
                }
                scheduleRetry(3000);
            } finally {
                isProbing = false;
            }
        });
    }

    private void probeManualHost(String host) {
        showOffline("正在验证 " + host + "...", "核对服务端专属指纹中...");
        executor.execute(() -> {
            ProbeResult res = probeHost(host, 1800);
            if (res.ok) {
                onHostVerified(res.host, res.instanceId);
            } else {
                showOffline("验证未通过", host + "：" + res.error);
                scheduleRetry(4000);
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER && fileUploadCallback != null) {
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    results = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        results[i] = clip.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{ data.getData() };
                }
            }
            fileUploadCallback.onReceiveValue(results);
            fileUploadCallback = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (webView.getVisibility() == View.VISIBLE && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackPressAt < 1800) {
            super.onBackPressed();
        } else {
            lastBackPressAt = now;
            Toast.makeText(this, "再滑一次退出 PocketGPT", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!webLoaded) {
            startDiscovery(false);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        mainHandler.removeCallbacks(retryRunnable);
        executor.shutdownNow();
        super.onDestroy();
    }
}
