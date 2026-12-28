package io.github.h1509426121pixel.easypro.lite;

import android.animation.ValueAnimator;
import android.graphics.Color;
import android.content.Intent;
import android.view.animation.PathInterpolator;
import android.content.res.AssetManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.widget.FrameLayout;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import org.apache.cordova.CordovaActivity;
import org.apache.cordova.engine.SystemWebViewClient;
import org.apache.cordova.engine.SystemWebViewEngine;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 混合更新壳：入口永远写 config.xml 里的线上地址（GitHub Pages），但首帧由原生从本机秒开。
 *
 * 1. 本地优先：同源、同路径前缀的 GET 请求由 shouldInterceptRequest 直接从本机返回——
 *    先看已激活的热更目录 filesDir/ota/active/，没有再用 APK 内置的 assets/www/，完全不等待网络。
 * 2. 后台热更：启动 / 回到前台时在后台线程拉线上 manifest-ota.json，连得上就把新版本整包下载到 staging，
 *    逐个校验 SHA-256 全部通过才移入 pending；下次启动或明确手动启用才切换到 active。
 * 3. 兜底自愈：跑的是热更包却迟迟等不到网页喊 markReady，仅本次回退 APK；连续两次前台超时才暂停自动启用，用户仍可手动重新校验。
 *
 * 没有 Service Worker：网页版推新后，热更包下完再打开就是新版；连不上 GitHub 也照常能用。
 */
public class MainActivity extends CordovaActivity {
    // 与网页 --bg / .tabs 完全一致：浅色暖白 + 纯白导航栏，深色暖黑 + 暖黑导航栏。
    private static final int LIGHT_BG = 0xFFF6F4EF;
    private static final int LIGHT_NAV = 0xFFFFFFFF;
    private static final int DARK_BG = 0xFF151311;
    private static final int DARK_NAV = 0xFF211E1B;
    /** 网页迟迟不喊 markReady（弱网）时最多再等这么久，别让开屏一直挡着。 */
    private static final long SPLASH_TIMEOUT_MS = 1500;

    private static final String OTA_DIR = "ota";
    private static final String ACTIVE_DIR = "active";
    private static final String STAGING_DIR = "staging";
    private static final String PENDING_DIR = "pending";
    // 自动和手动共用同一把进程锁；Activity 重建期间也不能两次下载/切换撞在一起。
    private static final AtomicBoolean OTA_BUSY = new AtomicBoolean(false);
    private static final String BLACKLIST_FILE = "blacklist.txt";
    private static final String MANIFEST = "manifest-ota.json";
    private static final String ASSET_ROOT = "www/";
    /** 两次热更检查之间至少隔这么久，避免来回切前台反复拉。 */
    private static final long OTA_CHECK_INTERVAL_MS = 60000L;
    /** 跑的是热更包时，网页超过这么久还没喊 markReady 就判定这个包有问题。 */
    private static final long OTA_READY_TIMEOUT_MS = 5000L;
    private static final int CONNECT_TIMEOUT_MS = 4000;
    private static final int READ_TIMEOUT_MS = 6000;

    private volatile boolean darkTheme = false;
    // 仅 UI 线程访问：网页提供不透明目标色，原生负责插值与图标对比度。
    private Integer chromeTop, chromeBottom, paintedTop, paintedBottom;
    private ValueAnimator chromeAnimator;
    // 顶部由 WebView 连续绘制；底部/IME 仍沿用 Cordova 15.1 的原生边距。
    private volatile int topInsetCssPx = 0;
    private volatile boolean edgeTopEnabled = false;
    /** 返回键拦截：默认关着（没有弹层时放行给系统），网页有弹层时才由 setCanCloseLayer 打开。 */
    private OnBackPressedCallback backCallback;
    /** 系统开屏是否继续留在屏幕上；网页首帧挂载（markReady）或超时后置 false。 */
    private volatile boolean keepSplash = true;
    /** 网页是否已经喊过 markReady（热更包兜底自愈靠它判断）。 */
    private volatile boolean pageReady = false;

    // 线上域与路径前缀：全部从 launchUrl 动态解析，换仓库 / 换 Pages 地址都不用改代码。
    private volatile String launchScheme = "https";
    private volatile String launchHost = "";
    private volatile String basePath = "/";
    private volatile String origin = "";
    /** 拉清单与文件用的根地址（launchUrl 末尾一定带 /，拼相对路径才不会粘在一起）。 */
    private volatile String baseUrl = "";

    // 当前生效的版本：otaRoot 非空表示这次启动跑的是热更包，否则跑 APK 内置前端。
    private volatile File otaRoot = null;
    private volatile boolean servingOta = false;
    private volatile String currentVersion = "";
    private volatile long currentBuiltAt = 0L;
    private volatile String currentAppVersion = "";
    private String apkVersion = "";
    private String apkAppVersion = "";
    private long apkBuiltAt = 0L;
    private volatile long lastOtaCheck = 0L;
    private volatile String otaStatus = "idle";
    // All ownership/callback changes occur on the main looper.
    private static MainActivity foregroundOwner;
    private final Handler watchdogHandler = new Handler(Looper.getMainLooper());
    private final WatchdogPolicy watchdog = new WatchdogPolicy();
    private Runnable watchdogTask;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // 页面加载前先按系统深浅把窗口与系统栏上色，避免开屏结束后闪白。
        applyChrome(isSystemDark());
        // 先把 appView 建好（init 不会加载页面）：桥接与拦截器必须在第一次导航之前装上。
        init();
        prepareLocal();
        View web = appView == null ? null : appView.getView();
        if (web instanceof WebView) {
            WebView view = (WebView) web;
            // 标准 HTTP 缓存：二次启动直接用缓存渲染，缩短等待。
            view.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
            // 网页切主题 / 开关弹层拦截 / 首帧就绪都通过它通知原生。
            view.addJavascriptInterface(new ShellBridge(), "EasyProShell");
            // 自己的 WebViewClient 仍然继承 Cordova 的：它该干的（插件重映射、页面回调）一件不少。
            if (appView.getEngine() instanceof SystemWebViewEngine) {
                view.setWebViewClient(new LocalFirstClient((SystemWebViewEngine) appView.getEngine()));
            }
        }
        // 返回键走 OnBackPressedCallback：新版安卓（预测式返回）不再调用 onBackPressed()。
        // 初始 enabled = false：没有弹层时系统返回照常退应用 / 触发预测式返回。
        // 网页有弹层时通过 setCanCloseLayer(true) 打开拦截，这里只负责把返回键交给 window.__easyProBack
        // 同步关掉最上层弹层——不碰 history：快速连按时 history.back() 会和浏览器自己的前进后退队列打架，
        // Chromium 还会跳过脚本 pushState 的记录，返回键时灵时不灵（从设置返回直接回手机桌面就是这个）。
        // 网页返回 true 才算消费了这次按压；没挂上 __easyProBack、返回 false 或执行出错都放行给系统，返回键不会卡死。
        backCallback = new OnBackPressedCallback(false) {
            @Override
            public void handleOnBackPressed() {
                View current = appView == null ? null : appView.getView();
                if (!(current instanceof WebView)) {
                    releaseBack();
                    return;
                }
                try {
                    ((WebView) current).evaluateJavascript("window.__easyProBack ? window.__easyProBack() : false", value -> {
                        if (!"true".equals(value)) releaseBack();
                    });
                } catch (Exception error) {
                    releaseBack();
                }
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backCallback);
        // 最后才加载：第一次导航就走本地优先拦截，首帧不依赖网络。
        loadUrl(launchUrl);
        maybeCheckOta();
    }

    /** 仅放开顶部边距：状态栏的底色由网页真实遮罩绘制，不再复制一份颜色。 */
    @Override
    @SuppressWarnings("deprecation")
    protected void createViews() {
        super.createViews();
        View web = appView.getView();
        if (!(web.getParent() instanceof FrameLayout)) return;
        FrameLayout root = (FrameLayout) web.getParent();
        View status = root.findViewWithTag("statusBarView");
        if (status != null) {
            status.setBackgroundColor(Color.TRANSPARENT);
            status.setVisibility(View.GONE);
        }
        Window window = getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) window.setStatusBarContrastEnforced(false);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            int bottom = Math.max(bars.bottom, ime.bottom);
            FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) web.getLayoutParams();
            if (params.leftMargin != bars.left || params.topMargin != 0 || params.rightMargin != bars.right || params.bottomMargin != bottom) {
                params.setMargins(bars.left, 0, bars.right, bottom);
                web.setLayoutParams(params);
            }
            int next = Math.max(0, Math.round(bars.top / getResources().getDisplayMetrics().density));
            if (topInsetCssPx != next) {
                topInsetCssPx = next;
                publishTopInset();
            }
            return insets;
        });
        edgeTopEnabled = true;
        root.post(() -> ViewCompat.requestApplyInsets(root));
    }

    private void publishTopInset() {
        View view = appView == null ? null : appView.getView();
        if (view instanceof WebView) {
            ((WebView) view).evaluateJavascript("if(window.__easyProTopInset)window.__easyProTopInset(" + topInsetCssPx + ");", null);
        }
    }

    /** 网页没接住这次返回键（没挂上 __easyProBack、或它说没消费）：放开拦截，让系统照常退应用 / 触发预测式返回。 */
    private void releaseBack() {
        runOnUiThread(() -> {
            if (backCallback != null) backCallback.setEnabled(false);
            getOnBackPressedDispatcher().onBackPressed();
        });
    }

    private boolean isSystemDark() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    @Override
    public void onResume() {
        super.onResume();
        foregroundOwner = this;
        watchdog.resume();
        if (servingOta && pageReady) clearTimeoutAfterReady();
        else scheduleOtaFallback();
        // 系统栏插件与开屏退出都会重刷系统栏，回到前台再按当前主题对齐一次。
        applyChrome(darkTheme);
        // 回到前台顺手看看线上有没有新版本（60 秒节流，后台线程跑，不挡首屏）。
        maybeCheckOta();
    }

    @Override
    public void onPause() {
        stopOtaWatchdog();
        super.onPause();
    }

    @Override
    public void onDestroy() {
        stopOtaWatchdog();
        super.onDestroy();
    }

    private void stopOtaWatchdog() {
        if (foregroundOwner == this) foregroundOwner = null;
        watchdog.stop();
        if (watchdogTask != null) watchdogHandler.removeCallbacks(watchdogTask);
        watchdogTask = null;
    }

    /** 主题底色与系统栏目标色分开；恢复前台/插件重刷时保留网页的弹层视觉状态。 */
    private void applyChrome(final boolean dark) {
        darkTheme = dark;
        runOnUiThread(() -> {
            if (appView != null && appView.getView() != null) {
                appView.getView().setBackgroundColor(darkTheme ? DARK_BG : LIGHT_BG);
            }
            renderChrome(0);
        });
    }

    private static boolean useDarkIcons(int color) {
        // WCAG 相对亮度的黑/白对比度交点。深色遮罩不再固定使用浅色主题图标。
        double luminance = 0.2126 * linear(Color.red(color)) + 0.7152 * linear(Color.green(color)) + 0.0722 * linear(Color.blue(color));
        return luminance > 0.179;
    }

    private static double linear(int component) {
        double value = component / 255.0;
        return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    }

    private void paintChrome(int top, int bottom) {
        paintedTop = top;
        paintedBottom = bottom;
        Window window = getWindow();
        // Cordova 在恢复/开屏时可能重刷系统栏；确保顶部继续透明。
        if (edgeTopEnabled) {
            window.setStatusBarColor(Color.TRANSPARENT);
            if (Build.VERSION.SDK_INT >= 29) window.setStatusBarContrastEnforced(false);
        }
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(useDarkIcons(top));
            controller.setAppearanceLightNavigationBars(useDarkIcons(bottom));
        }
        window.getDecorView().setBackgroundColor(bottom);
        View content = findViewById(android.R.id.content);
        if (content != null) {
            content.setBackgroundColor(bottom);
            View statusBar = content.findViewWithTag("statusBarView");
            if (statusBar != null) statusBar.setBackgroundColor(edgeTopEnabled ? Color.TRANSPARENT : top);
        }
    }

    private void renderChrome(int duration) {
        int top = chromeTop == null ? (darkTheme ? DARK_BG : LIGHT_BG) : chromeTop;
        int bottom = chromeBottom == null ? (darkTheme ? DARK_NAV : LIGHT_NAV) : chromeBottom;
        if (chromeAnimator != null) {
            chromeAnimator.cancel();
            chromeAnimator = null;
        }
        if (duration <= 0 || paintedTop == null || paintedBottom == null || (paintedTop == top && paintedBottom == bottom)) {
            paintChrome(top, bottom);
            return;
        }
        final int fromTop = paintedTop, fromBottom = paintedBottom;
        // RGB 逐通道插值，与 CSS 的不透明目标色保持一致。
        chromeAnimator = ValueAnimator.ofFloat(0f, 1f);
        chromeAnimator.setDuration(duration);
        chromeAnimator.setInterpolator(duration >= 300 ? new PathInterpolator(0.22f, 1f, 0.36f, 1f) : new PathInterpolator(0.32f, 0.72f, 0f, 1f));
        chromeAnimator.addUpdateListener(animation -> {
            float fraction = (Float) animation.getAnimatedValue();
            paintChrome(mixColor(fromTop, top, fraction), mixColor(fromBottom, bottom, fraction));
        });
        chromeAnimator.start();
    }

    private static int mixColor(int a, int b, float fraction) {
        return Color.rgb(
            Math.round(Color.red(a) + (Color.red(b) - Color.red(a)) * fraction),
            Math.round(Color.green(a) + (Color.green(b) - Color.green(a)) * fraction),
            Math.round(Color.blue(a) + (Color.blue(b) - Color.blue(a)) * fraction));
    }

    private void setSystemBars(String top, String bottom, int duration) {
        if (top == null || bottom == null || !top.matches("#[0-9a-fA-F]{6}") || !bottom.matches("#[0-9a-fA-F]{6}")) return;
        final int nextTop = Color.parseColor(top), nextBottom = Color.parseColor(bottom);
        runOnUiThread(() -> {
            if (chromeTop != null && chromeBottom != null && chromeTop == nextTop && chromeBottom == nextBottom) return;
            chromeTop = nextTop;
            chromeBottom = nextBottom;
            renderChrome(Math.max(0, Math.min(400, duration)));
        });
    }

    /** 开屏淡出与页面加载完成时，系统栏插件会重刷一次；这里再按用户选定的主题对齐回来。 */
    @Override
    public Object onMessage(String id, Object data) {
        Object result = super.onMessage(id, data);
        if ("updateSystemBars".equals(id) || "onPageFinished".equals(id)) {
            getWindow().getDecorView().post(() -> {
                applyChrome(darkTheme);
                publishTopInset();
            });
        } else if ("onPageStarted".equals(id)) {
            // 页面重载后网页侧的弹层栈清零，原生这边也要把拦截放开，否则会卡在壳里退不出去。
            setCanCloseLayer(false);
            runOnUiThread(() -> {
                chromeTop = null;
                chromeBottom = null;
                renderChrome(0);
                pageReady = false;
                // Rearm for reloads within an existing foreground Activity, not just onResume.
                scheduleOtaFallback();
            });
        } else if ("setupSplashScreen".equals(id) && data instanceof SplashScreen) {
            // Cordova 底层已经装好系统开屏（不要再调 installSplashScreen），这里只接管「什么时候收」：
            // 带小人的开屏一直留到网页首帧挂载完喊 markReady，再走插件自己的淡出。
            SplashScreen splashScreen = (SplashScreen) data;
            keepSplash = true;
            splashScreen.setKeepOnScreenCondition(() -> keepSplash);
            new Handler(Looper.getMainLooper()).postDelayed(() -> keepSplash = false, SPLASH_TIMEOUT_MS);
        }
        return result;
    }

    private void setCanCloseLayer(boolean canClose) {
        runOnUiThread(() -> {
            if (backCallback != null) backCallback.setEnabled(canClose);
        });
    }

    // ---------- 本地优先：解析线上域、决定这次启动用哪一份前端 ----------

    /** 解析 launchUrl 的 host 与路径前缀，并决定用「已激活的热更包」还是 APK 内置前端。 */
    private void prepareLocal() {
        try {
            Uri uri = Uri.parse(launchUrl);
            if (uri.getScheme() != null && uri.getHost() != null) {
                launchScheme = uri.getScheme();
                launchHost = uri.getHost();
                origin = launchScheme + "://" + launchHost;
            }
            String path = uri.getPath();
            if (path == null || path.isEmpty()) basePath = "/";
            else basePath = path.endsWith("/") ? path : path + "/";
            baseUrl = launchUrl.endsWith("/") ? launchUrl : launchUrl + "/";
        } catch (Exception ignored) {
            // launchUrl 解析不了就按默认值走：只认根路径下的同源请求
        }

        JSONObject apk = readAssetManifest();
        apkVersion = apk == null ? "" : apk.optString("version", "");
        apkAppVersion = apk == null ? "" : apk.optString("appVersion", "");
        apkBuiltAt = apk == null ? 0L : apk.optLong("builtAt", 0L);
        currentVersion = apkVersion;
        currentAppVersion = apkAppVersion;
        currentBuiltAt = apkBuiltAt;

        File active = activeDir();
        recoverDirectory(active);
        JSONObject ota = readFileManifest(new File(active, MANIFEST));
        if (ota != null) {
            String version = ota.optString("version", "");
            long builtAt = ota.optLong("builtAt", 0L);
            // 重装新版 APK 后不能被旧热更包盖住；不完整或已拉黑的包也不加载。
            if (version.isEmpty() || !OtaVersionPolicy.newer(ota.optString("appVersion", ""), builtAt, apkAppVersion, apkBuiltAt) || !isComplete(active, ota)) {
                deleteTree(active);
            } else if (!isBlacklisted(version)) {
                JSONObject staged = pendingManifest();
                // A manually reverified copy can repair an older copy with the same content ID.
                if (staged == null || !version.equals(staged.optString("version", ""))) useActive(ota);
            }
        }
        // 新壳把下载好的包留在 pending，直到冷启动或用户确认立即更新。
        // 因此后台下载绝不会更换当前 WebView 正在读取的 active 目录。
        if (OTA_BUSY.compareAndSet(false, true)) {
            try {
                recoverDirectory(pendingDir());
                if (pendingManifest() != null && promotePending()) otaStatus = "current";
            } finally {
                OTA_BUSY.set(false);
            }
        }
    }

    private File pendingDir() {
        return new File(otaDir(), PENDING_DIR);
    }

    private void useActive(JSONObject manifest) {
        otaRoot = activeDir();
        servingOta = true;
        currentVersion = manifest.optString("version", "");
        currentAppVersion = manifest.optString("appVersion", "");
        currentBuiltAt = manifest.optLong("builtAt", 0L);
    }

    private JSONObject pendingManifest() {
        File pending = pendingDir();
        JSONObject manifest = readFileManifest(new File(pending, MANIFEST));
        if (manifest == null) return null;
        String version = manifest.optString("version", "");
        return !version.isEmpty() && !version.equals(currentVersion)
                && OtaVersionPolicy.newer(manifest.optString("appVersion", ""), manifest.optLong("builtAt", 0L), currentAppVersion, currentBuiltAt) && !isBlacklisted(version)
                && isComplete(pending, manifest) ? manifest : null;
    }

    /** 只有启动阶段 / 明确手动启用才进入此处，调用方必须持有 OTA_BUSY。 */
    private boolean promotePending() {
        JSONObject manifest = pendingManifest();
        if (manifest == null || !replaceDirectory(pendingDir(), activeDir())) return false;
        useActive(manifest);
        return true;
    }

    /** 热更包是否完整：清单里列的文件一个都不能少、不能是空文件。 */
    private static boolean isComplete(File root, JSONObject manifest) {
        JSONObject files = manifest.optJSONObject("files");
        if (files == null || files.length() == 0 || !files.has("index.html")) return false;
        Iterator<String> names = files.keys();
        while (names.hasNext()) {
            String name = names.next();
            if (!isSafeRelative(name)) return false;
            File file = new File(root, name);
            if (!file.isFile() || file.length() <= 0) return false;
        }
        return true;
    }

    /** 路径只能是包内的相对路径：不允许绝对路径、目录穿越与反斜杠。 */
    private static boolean isSafeRelative(String name) {
        if (name == null || name.isEmpty() || name.startsWith("/") || name.contains("\\")) return false;
        for (String part : name.split("/")) {
            if (part.equals("..")) return false;
        }
        return true;
    }

    private File otaDir() {
        return new File(getFilesDir(), OTA_DIR);
    }

    private File activeDir() {
        return new File(otaDir(), ACTIVE_DIR);
    }

    /** 本机已激活的热更包优先，没有（或这次启动不认它）就直接用 APK 内置的 assets/www/。 */
    private final class LocalFirstClient extends SystemWebViewClient {
        LocalFirstClient(SystemWebViewEngine engine) {
            super(engine);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String scheme = uri == null ? "" : uri.getScheme();
            if (("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme))
                    && !inAppScope(baseUrl, uri.toString())) {
                if (request.isForMainFrame() && request.hasGesture()) try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (android.content.ActivityNotFoundException ignored) { }
                return true;
            }
            return super.shouldOverrideUrlLoading(view, request);
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            WebResourceResponse local = serveLocal(request.getMethod(), request.getUrl());
            // 外部接口（*.supabase.co 等）与本地没有的资源一律交给 Cordova / 网络，绝不拦截。
            return local != null ? local : super.shouldInterceptRequest(view, request);
        }
    }

    /** 同源、同路径前缀的 GET 才拦截；返回 null 表示交给网络。 */
    private WebResourceResponse serveLocal(String method, Uri uri) {
        if (uri == null || !"GET".equalsIgnoreCase(method)) return null;
        if (!inAppScope(baseUrl, uri.toString())) return null;
        String path = uri.getPath();
        if (path == null) return null;
        String relative;
        if (path.startsWith(basePath)) relative = path.substring(basePath.length());
        else if (path.equals(trimTrailingSlash(basePath))) relative = "";
        else return null;
        if (relative.isEmpty() || relative.equals("/")) relative = "index.html";
        if (!isSafeRelative(relative)) return null;

        File root = otaRoot;
        if (root != null) {
            File file = new File(root, relative);
            if (file.isFile()) {
                try {
                    return response(mimeOf(relative), new FileInputStream(file));
                } catch (IOException error) {
                    // 读不到就当没有，落到 APK 内置那份
                }
            }
        }
        try {
            return response(mimeOf(relative), getAssets().open(ASSET_ROOT + relative, AssetManager.ACCESS_STREAMING));
        } catch (IOException error) {
            return null;
        }
    }

    private static String trimTrailingSlash(String path) {
        return path.length() > 1 && path.endsWith("/") ? path.substring(0, path.length() - 1) : path;
    }

    /** 正确的 MIME 与 CORS 头：<script type="module" crossorigin> 在 WebView 里才 100% 正常执行。 */
    private WebResourceResponse response(String mime, InputStream data) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        if (!origin.isEmpty()) headers.put("Access-Control-Allow-Origin", origin);
        // mimeType 必须是纯净 MIME：带上 "; charset=utf-8" 会被 WebView 当成未知类型，直接把 index.html 的源码当纯文本印在屏幕上，
        // 严格校验的 Chromium 也会因此拒掉 module 脚本与 CSS。字符集单独走第二个参数 encoding。
        return new WebResourceResponse(mime, isText(mime) ? "UTF-8" : null, 200, "OK", headers, data);
    }

    /** 文本资源才需要声明字符集；png / webp 等二进制传 null。 */
    private static boolean isText(String mime) {
        return mime.startsWith("text/")
            || "application/javascript".equals(mime)
            || "application/json".equals(mime)
            || "image/svg+xml".equals(mime);
    }

    /** 纯净 MIME 类型（不带 charset 参数）。 */
    private static String mimeOf(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json";
        int dot = lower.lastIndexOf('.');
        if (dot < 0 || dot == lower.length() - 1) return "application/octet-stream";
        String guess = MimeTypeMap.getSingleton().getMimeTypeFromExtension(lower.substring(dot + 1));
        return guess != null ? guess : "application/octet-stream";
    }

    // ---------- 后台静默热更新 ----------

    private void maybeCheckOta() {
        startOta(false);
    }

    /** 手动检查跳过 60 秒节流；后台下载与手动检查不会并发。 */
    private boolean startOta(boolean manual) {
        long now = System.currentTimeMillis();
        if (!manual && now - lastOtaCheck < OTA_CHECK_INTERVAL_MS) return false;
        if (!OTA_BUSY.compareAndSet(false, true)) return false;
        lastOtaCheck = now;
        otaStatus = "checking";
        try {
            new Thread(() -> checkOta(manual), "easy-pro-ota").start();
            return true;
        } catch (Exception error) {
            otaStatus = "error";
            OTA_BUSY.set(false);
            return false;
        }
    }

    /** 连不上只更新状态，不弹窗、不阻塞首屏；下载完整、逐个校验以后才留作待启用包。 */
    private void checkOta(boolean manual) {
        File staging = null;
        String result = "error";
        try {
            byte[] raw = fetch(baseUrl + MANIFEST + "?_t=" + System.currentTimeMillis());
            if (raw == null) return;
            JSONObject remote = new JSONObject(new String(raw, "UTF-8"));
            String version = remote.optString("version", "");
            long builtAt = remote.optLong("builtAt", 0L);
            String appVersion = remote.optString("appVersion", "");
            JSONObject files = remote.optJSONObject("files");
            if (!version.matches("[0-9a-f]{16}") || files == null || !files.has("index.html")) return;
            if (version.equals(currentVersion) || !OtaVersionPolicy.newer(appVersion, builtAt, currentAppVersion, currentBuiltAt)) {
                result = "current";
                return;
            }
            boolean blocked = isBlacklisted(version);
            if (blocked && !manual) return;
            JSONObject pending = pendingManifest();
            if (pending != null && (version.equals(pending.optString("version", "")) || !OtaVersionPolicy.newer(appVersion, builtAt, pending.optString("appVersion", ""), pending.optLong("builtAt", 0L)))) {
                result = "ready";
                return;
            }

            otaStatus = "downloading";
            staging = new File(new File(otaDir(), STAGING_DIR), version);
            deleteTree(staging);
            if (!staging.mkdirs()) return;
            Iterator<String> names = files.keys();
            while (names.hasNext()) {
                String name = names.next();
                String want = files.optString(name, "");
                if (!isSafeRelative(name) || !want.matches("[0-9a-f]{64}")) return;
                byte[] body = fetch(baseUrl + name);
                if (body == null || body.length == 0 || !want.equals(sha256(body))) return;
                File target = new File(staging, name);
                File parent = target.getParentFile();
                if (parent != null && !parent.isDirectory() && !parent.mkdirs()) return;
                writeBytes(target, body);
            }
            writeBytes(new File(staging, MANIFEST), raw);
            // 保留当前活动包。手动失败或下次检查失败也不删已下载、仍可使用的待更新包。
            if (replaceDirectory(staging, pendingDir())) {
                if (manual && blocked) setTimeoutCount(version, 0);
                result = "ready";
            }
        } catch (Exception ignored) {
            // 当前运行版本不受影响。
        } finally {
            try {
                deleteTree(staging);
                if (pendingManifest() != null) result = "ready";
                otaStatus = result;
            } finally {
                OTA_BUSY.set(false);
            }
        }
    }

    /** 断电/进程退出时若刚挪走旧目录，下次启动先把完整的旧目录还原。 */
    private void recoverDirectory(File target) {
        File backup = new File(target.getParentFile(), target.getName() + ".bak");
        if (!target.exists() && backup.exists()) backup.renameTo(target);
    }

    /** 同目录原子替换；顶不上去就原样回滚。调用方已串行化所有 OTA 操作。 */
    private boolean replaceDirectory(File source, File target) {
        File backup = new File(target.getParentFile(), target.getName() + ".bak");
        recoverDirectory(target);
        if (!target.exists() && backup.exists()) return false;
        deleteTree(backup);
        if (target.exists() && !target.renameTo(backup)) return false;
        if (!source.renameTo(target)) {
            if (backup.exists()) backup.renameTo(target);
            return false;
        }
        deleteTree(backup);
        return true;
    }

    private String updateStatusJson() {
        String status = otaStatus;
        JSONObject pending = null;
        if (OTA_BUSY.get()) {
            if (!"checking".equals(status) && !"downloading".equals(status) && !"applying".equals(status)) status = "checking";
        } else {
            pending = pendingManifest();
            if (pending != null) status = "ready";
            else if ("ready".equals(status) || "checking".equals(status) || "downloading".equals(status)) status = "idle";
        }
        try {
            JSONObject json = new JSONObject();
            json.put("state", status);
            if (pending != null) json.put("version", pending.optString("appVersion", ""));
            return json.toString();
        } catch (Exception ignored) {
            return "{\"state\":\"error\"}";
        }
    }

    /** 只由关于页用户明确点「立即更新」触发；本机训练数据、云同步空间和域名完全不变。 */
    private boolean applyPendingNow() {
        if (!OTA_BUSY.compareAndSet(false, true)) return false;
        if (pendingManifest() == null) {
            OTA_BUSY.set(false);
            return false;
        }
        otaStatus = "applying";
        runOnUiThread(() -> {
            try {
                View web = appView == null ? null : appView.getView();
                if (isFinishing() || isDestroyed() || !(web instanceof WebView) || !promotePending()) {
                    otaStatus = "error";
                    return;
                }
                pageReady = false;
                ((WebView) web).loadUrl(launchUrl);
                scheduleOtaFallback();
                otaStatus = "current";
            } catch (Exception ignored) {
                otaStatus = "error";
            } finally {
                OTA_BUSY.set(false);
            }
        });
        return true;
    }

    /** 拉一个文件：短超时，连不上或非 200 一律返回 null。 */
    private byte[] fetch(String url) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setInstanceFollowRedirects(true);
            connection.setUseCaches(false);
            connection.connect();
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
            try (InputStream input = connection.getInputStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = input.read(buffer)) > 0) output.write(buffer, 0, read);
                return output.toByteArray();
            }
        } catch (Exception error) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    // ---------- 热更包首次启动兜底 ----------

    // A slow launch may only switch this foreground WebView; it must never delete
    // disk content that a newer Activity (or a manual retry) is using.
    private void scheduleOtaFallback() {
        if (watchdogTask != null) watchdogHandler.removeCallbacks(watchdogTask);
        if (!servingOta || pageReady || foregroundOwner != this) return;
        final String servedVersion = currentVersion;
        final int generation = watchdog.arm();
        watchdogTask = () -> {
            if (!watchdog.accepts(generation) || foregroundOwner != this || isFinishing()
                    || isDestroyed() || pageReady || !servingOta || !servedVersion.equals(currentVersion)) return;
            JSONObject active = readFileManifest(new File(activeDir(), MANIFEST));
            if (active == null || !servedVersion.equals(active.optString("version", ""))) return;
            setTimeoutCount(servedVersion, Math.min(2, Math.max(0, timeoutCount(servedVersion)) + 1));
            otaRoot = null;
            servingOta = false;
            currentVersion = apkVersion;
            currentAppVersion = apkAppVersion;
            currentBuiltAt = apkBuiltAt;
            otaStatus = "error";
            View web = appView == null ? null : appView.getView();
            if (web instanceof WebView) ((WebView) web).loadUrl(launchUrl);
        };
        watchdogHandler.postDelayed(watchdogTask, OTA_READY_TIMEOUT_MS);
    }

    private int timeoutCount(String version) {
        return getSharedPreferences("ota-boot", MODE_PRIVATE).getInt(version, -1);
    }

    private void setTimeoutCount(String version, int count) {
        getSharedPreferences("ota-boot", MODE_PRIVATE).edit().putInt(version, count).apply();
    }

    private void clearTimeoutAfterReady() {
        if (servingOta && foregroundOwner == this && timeoutCount(currentVersion) > 0)
            setTimeoutCount(currentVersion, 0);
    }

    private boolean isBlacklisted(String version) {
        if (version.isEmpty()) return false;
        int count = timeoutCount(version);
        boolean legacy = false;
        if (count < 0) {
            File file = new File(otaDir(), BLACKLIST_FILE);
            if (file.isFile()) try {
                for (String line : readText(file).split("\n"))
                    if (version.equals(line.trim())) { legacy = true; break; }
            } catch (Exception ignored) { }
        }
        return WatchdogPolicy.blocked(count, legacy);
    }

    // Pure Java so lifecycle ordering can be exercised without a device or the OTA network.
    private static final class WatchdogPolicy {
        private int generation;
        private boolean active;
        void resume() { active = true; }
        void stop() { active = false; ++generation; }
        int arm() { return ++generation; }
        boolean accepts(int token) { return active && token == generation; }
        static boolean blocked(int failures, boolean legacy) {
            return failures >= 2 || (failures < 0 && legacy);
        }
    }

    // The APK and Pages are built by separate workflows. A newer wall-clock build
    // of an old release must not displace a later application release.
    private static final class OtaVersionPolicy {
        private static long[] parse(String value) {
            if (value == null || !value.matches("(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)")) return null;
            String[] parts = value.split("\\.");
            try { return new long[]{Long.parseLong(parts[0]), Long.parseLong(parts[1]), Long.parseLong(parts[2])}; }
            catch (NumberFormatException error) { return null; }
        }
        static boolean newer(String candidate, long candidateBuiltAt, String current, long currentBuiltAt) {
            long[] a = parse(candidate), b = parse(current);
            if (a != null && b != null) {
                for (int i = 0; i < a.length; i++) if (a[i] != b[i]) return a[i] > b[i];
            }
            // Legacy manifests have no appVersion; same-version rebuilds use build time.
            return candidateBuiltAt > currentBuiltAt;
        }
    }

    private static boolean inAppScope(String base, String target) {
        try {
            java.net.URI root = new java.net.URI(base);
            java.net.URI uri = new java.net.URI(target);
            if (!"https".equalsIgnoreCase(root.getScheme()) || !"https".equalsIgnoreCase(uri.getScheme())
                    || root.getHost() == null || !root.getHost().equalsIgnoreCase(uri.getHost())
                    || uri.getRawUserInfo() != null
                    || (root.getPort() < 0 ? 443 : root.getPort()) != (uri.getPort() < 0 ? 443 : uri.getPort())) return false;
            String prefix = root.getPath();
            if (!prefix.endsWith("/")) prefix += "/";
            String path = uri.getPath();
            if (path == null || path.indexOf('\\') >= 0) return false;
            for (String part : path.split("/")) if ("..".equals(part) || ".".equals(part)) return false;
            return path.startsWith(prefix) || path.equals(prefix.substring(0, prefix.length() - 1));
        } catch (Exception ignored) { return false; }
    }

    // ---------- 小工具 ----------

    private JSONObject readAssetManifest() {
        try (InputStream input = getAssets().open(ASSET_ROOT + MANIFEST)) {
            return new JSONObject(new String(readAll(input), "UTF-8"));
        } catch (Exception error) {
            return null;
        }
    }

    private static JSONObject readFileManifest(File file) {
        if (!file.isFile()) return null;
        try (InputStream input = new FileInputStream(file)) {
            return new JSONObject(new String(readAll(input), "UTF-8"));
        } catch (Exception error) {
            return null;
        }
    }

    private static String readText(File file) throws IOException {
        try (InputStream input = new FileInputStream(file)) {
            return new String(readAll(input), "UTF-8");
        }
    }

    private static byte[] readAll(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) > 0) output.write(buffer, 0, read);
        return output.toByteArray();
    }

    private static void writeBytes(File file, byte[] data) throws IOException {
        try (FileOutputStream output = new FileOutputStream(file)) {
            output.write(data);
        }
    }

    private static String sha256(byte[] data) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(data);
            StringBuilder text = new StringBuilder(hash.length * 2);
            for (byte value : hash) text.append(String.format(Locale.US, "%02x", value));
            return text.toString();
        } catch (Exception error) {
            return "";
        }
    }

    private static void deleteTree(File node) {
        if (node == null || !node.exists()) return;
        File[] children = node.listFiles();
        if (children != null) {
            for (File child : children) deleteTree(child);
        }
        node.delete();
    }

    // Android's document picker owns the destination and grants access to just this URI.
    private static final int SAVE_JSON = 0x4e31;
    private String exportToken;
    private String exportText;
    private boolean shareAfterSave;

    private WebView exportPage() {
        View view = appView == null ? null : appView.getView();
        if (!(view instanceof WebView) || isFinishing() || isDestroyed()) return null;
        WebView web = (WebView)view;
        return inAppScope(baseUrl, web.getUrl()) ? web : null;
    }

    private void exportResult(String token, String status) {
        WebView web = exportPage();
        if (web != null) web.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('easy-file-result',{detail:{token:"
            + org.json.JSONObject.quote(token) + ",status:" + org.json.JSONObject.quote(status) + "}}))", null);
    }

    private void finishExport(String status) {
        String token = exportToken;
        exportToken = null;
        exportText = null;
        shareAfterSave = false;
        if (token != null) exportResult(token, status);
    }

    @Override
    public void onActivityResult(int request, int result, Intent data) {
        if (request != SAVE_JSON) {
            super.onActivityResult(request, result, data);
            return;
        }
        if (exportToken == null || exportText == null) return;
        if (result != RESULT_OK) { finishExport("cancel"); return; }
        final Uri uri = data == null ? null : data.getData();
        if (uri == null || !"content".equals(uri.getScheme())) { finishExport("failed"); return; }
        final String content = exportText;
        exportText = null;
        new Thread(() -> {
            try {
                byte[] bytes = content.getBytes(java.nio.charset.StandardCharsets.UTF_8);
                try (java.io.OutputStream stream = getContentResolver().openOutputStream(uri, "wt")) {
                    if (stream == null) throw new java.io.IOException();
                    stream.write(bytes);
                }
                try (InputStream in = getContentResolver().openInputStream(uri)) {
                    if (in == null) throw new java.io.IOException();
                    byte[] block = new byte[8192];
                    int offset = 0, count;
                    while ((count = in.read(block)) != -1) {
                        if (count == 0 || count > bytes.length - offset) throw new java.io.IOException();
                        for (int i = 0; i < count; i++)
                            if (bytes[offset++] != block[i]) throw new java.io.IOException();
                    }
                    if (offset != bytes.length) throw new java.io.IOException();
                }
            } catch (Exception error) {
                runOnUiThread(() -> finishExport("failed"));
                return;
            }
            runOnUiThread(() -> {
                if (!shareAfterSave || exportPage() == null) { finishExport("saved"); return; }
                try {
                    Intent send = new Intent(Intent.ACTION_SEND).setType("application/json");
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.setClipData(android.content.ClipData.newRawUri("Easy Pro", uri));
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(send, "分享文件"));
                    finishExport("shared");
                } catch (RuntimeException error) { finishExport("shareFailed"); }
            });
        }, "EasyProExport").start();
    }

    private final class ShellBridge {
        @JavascriptInterface
        public void saveJson(String token, String filename, String text, boolean share) {
            if (token == null || !token.matches("[0-9-]{7,50}")) return;
            runOnUiThread(() -> {
                if (exportPage() == null) return;
                if (exportToken != null) { exportResult(token, "busy"); return; }
                if (filename == null || !filename.matches("easy-pro-(week|backup)-[0-9]{4}-[0-9]{2}-[0-9]{2}[.]json")
                        || text == null || !text.startsWith("{") || text.length() > 32000000) {
                    exportResult(token, "failed"); return;
                }
                exportToken = token;
                exportText = text;
                shareAfterSave = share;
                try {
                    Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    save.addCategory(Intent.CATEGORY_OPENABLE);
                    save.setType("application/json");
                    save.putExtra(Intent.EXTRA_TITLE, filename);
                    startActivityForResult(save, SAVE_JSON);
                } catch (RuntimeException error) { finishExport("failed"); }
            });
        }

        @JavascriptInterface
        public String getUpdateStatus() {
            return updateStatusJson();
        }

        @JavascriptInterface
        public boolean checkForUpdates() {
            return startOta(true);
        }

        @JavascriptInterface
        public boolean applyUpdate() {
            return applyPendingNow();
        }

        @JavascriptInterface
        public void setTheme(String theme) {
            applyChrome("dark".equals(theme));
        }

        /** 以 CSS 像素返回真实顶部安全区；底部仍由原生占位。 */
        @JavascriptInterface
        public int getTopInset() {
            return edgeTopEnabled ? topInsetCssPx : -1;
        }

        /** 新壳视觉接口；旧网页仍可只调用 setTheme。 */
        @JavascriptInterface
        public void setSystemBars(String top, String bottom, int duration) {
            MainActivity.this.setSystemBars(top, bottom, duration);
        }

        /** 弹层栈有弹层时拦下返回键；关空了就放行，下一次返回直接退应用。 */
        @JavascriptInterface
        public void setCanCloseLayer(boolean canClose) {
            MainActivity.this.setCanCloseLayer(canClose);
        }

        /** 网页首帧挂载完成：开屏可以平滑退场了（另有 1.5s 超时兜底，弱网也不会一直卡在开屏）。 */
        @JavascriptInterface
        public void markReady() {
            keepSplash = false;
            final String readyVersion = currentVersion;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || !readyVersion.equals(currentVersion)) return;
                pageReady = true;
                clearTimeoutAfterReady();
            });
        }
    }
}
