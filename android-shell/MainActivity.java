package io.github.h1509426121pixel.easypro.lite;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import org.apache.cordova.CordovaActivity;

/**
 * 极薄 WebView 壳：加载地址写在 config.xml 的 &lt;content src&gt;，指向本仓库的 GitHub Pages。
 * 没有 Service Worker：前端发布后，手机重新打开就是最新版。
 */
public class MainActivity extends CordovaActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // CordovaActivity 只把 WebView 建好，不会自己加载页面；缺这一句真机打开就是白屏。
        loadUrl(launchUrl);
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
}
