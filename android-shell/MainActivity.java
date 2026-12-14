package io.github.h1509426121pixel.easypro.lite;

import android.os.Bundle;
import org.apache.cordova.CordovaActivity;

/**
 * 极薄 WebView 壳：加载地址写在 config.xml 的 &lt;content src&gt;，指向本仓库的 GitHub Pages。
 * 没有 Service Worker：前端发布后，手机重新打开就是最新版。
 */
public class MainActivity extends CordovaActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onBackPressed() {
        // 系统返回键先回退网页历史（逐层关闭弹层），网页没有历史可退时才退出应用。
        if (appView != null && appView.canGoBack()) {
            appView.backHistory();
            return;
        }
        super.onBackPressed();
    }
}
