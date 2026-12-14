package io.github.h1509426121pixel.easypro.lite;

import android.content.res.Configuration;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import org.apache.cordova.CordovaActivity;

/**
 * 极薄 WebView 壳：加载地址写在 config.xml 的 &lt;content src&gt;，指向本仓库的 GitHub Pages。
 * 没有 Service Worker：前端发布后，手机重新打开就是最新版。
 */
public class MainActivity extends CordovaActivity {
    // 与网页 --bg / .tabs 完全一致：浅色暖白 + 纯白导航栏，深色暖黑 + 暖黑导航栏。
    private static final int LIGHT_BG = 0xFFF6F4EF;
    private static final int LIGHT_NAV = 0xFFFFFFFF;
    private static final int DARK_BG = 0xFF151311;
    private static final int DARK_NAV = 0xFF211E1B;

    private boolean darkTheme = false;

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
            // 网页切主题时通过它通知原生同步系统栏颜色。
            view.addJavascriptInterface(new ShellBridge(), "EasyProShell");
        }
        // 返回键统一走 OnBackPressedCallback：新版安卓（预测式返回）不再调用 onBackPressed()。
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                // 系统返回键先回退网页历史（逐层关闭弹层），网页没有历史可退时才退出应用。
                if (appView != null && appView.canGoBack()) {
                    appView.backHistory();
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
            }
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
        }
        return result;
    }

    private final class ShellBridge {
        @JavascriptInterface
        public void setTheme(String theme) {
            applyChrome("dark".equals(theme));
        }
    }
}
