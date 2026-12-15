package io.github.h1509426121pixel.easypro.lite;

import android.content.res.Configuration;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import org.apache.cordova.CordovaActivity;

/**
 * 极薄 WebView 壳：加载地址写在 config.xml 的 &lt;content src&gt;，现在是内置在包里的 index.html
 * （cordova-android 12 默认用 WebViewAssetLoader 以 https://localhost 加载），断网也能秒开。
 * 没有 Service Worker：网页版推新后，重新打开网页就是最新版；APK 内置的前端要重打 APK 才会更新。
 */
public class MainActivity extends CordovaActivity {
    // 与网页 --bg / .tabs 完全一致：浅色暖白 + 纯白导航栏，深色暖黑 + 暖黑导航栏。
    private static final int LIGHT_BG = 0xFFF6F4EF;
    private static final int LIGHT_NAV = 0xFFFFFFFF;
    private static final int DARK_BG = 0xFF151311;
    private static final int DARK_NAV = 0xFF211E1B;
    /** 网页迟迟不喊 markReady（弱网）时最多再等这么久，别让开屏一直挡着。 */
    private static final long SPLASH_TIMEOUT_MS = 1500;

    private boolean darkTheme = false;
    /** 返回键拦截：默认关着（没有弹层时放行给系统），网页有弹层时才由 setCanCloseLayer 打开。 */
    private OnBackPressedCallback backCallback;
    /** 系统开屏是否继续留在屏幕上；网页首帧挂载（markReady）或超时后置 false。 */
    private volatile boolean keepSplash = true;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // 页面加载前先按系统深浅把窗口与系统栏上色，避免开屏结束后闪白。
        applyChrome(isSystemDark());
        // CordovaActivity 只把 WebView 建好，不会自己加载页面；缺这一句真机打开就是白屏。
        loadUrl(launchUrl);
        View web = appView == null ? null : appView.getView();
        if (web instanceof WebView) {
            WebView view = (WebView) web;
            // 标准 HTTP 缓存：二次启动直接用缓存渲染，缩短等待。
            view.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
            // 网页切主题 / 开关弹层拦截 / 首帧就绪都通过它通知原生。
            view.addJavascriptInterface(new ShellBridge(), "EasyProShell");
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
        // 系统栏插件与开屏退出都会重刷系统栏，回到前台再按当前主题对齐一次。
        applyChrome(darkTheme);
    }

    /** 状态栏、导航栏与窗口底色一起跟随主题；保持 cordova-android 的 edge-to-edge 布局，由 statusBarView 承担状态栏颜色。 */
    private void applyChrome(final boolean dark) {
        darkTheme = dark;
        final int background = dark ? DARK_BG : LIGHT_BG;
        final int navigation = dark ? DARK_NAV : LIGHT_NAV;
        runOnUiThread(() -> {
            Window window = getWindow();
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            if (controller != null) {
                controller.setAppearanceLightStatusBars(!dark);
                controller.setAppearanceLightNavigationBars(!dark);
            }
            // 底部系统导航栏区域与 .tabs 同色；状态栏由 statusBarView 承担。
            window.getDecorView().setBackgroundColor(navigation);
            View content = findViewById(android.R.id.content);
            if (content != null) {
                content.setBackgroundColor(navigation);
                View statusBar = content.findViewWithTag("statusBarView");
                if (statusBar != null) statusBar.setBackgroundColor(background);
            }
            if (appView != null && appView.getView() != null) appView.getView().setBackgroundColor(background);
        });
    }

    /** 开屏淡出与页面加载完成时，系统栏插件会重刷一次；这里再按用户选定的主题对齐回来。 */
    @Override
    public Object onMessage(String id, Object data) {
        Object result = super.onMessage(id, data);
        if ("updateSystemBars".equals(id) || "onPageFinished".equals(id)) {
            getWindow().getDecorView().post(() -> applyChrome(darkTheme));
        } else if ("onPageStarted".equals(id)) {
            // 页面重载后网页侧的弹层栈清零，原生这边也要把拦截放开，否则会卡在壳里退不出去。
            setCanCloseLayer(false);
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

    private final class ShellBridge {
        @JavascriptInterface
        public void setTheme(String theme) {
            applyChrome("dark".equals(theme));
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
        }
    }
}
