# Easy Pro 安卓壳（极薄 WebView）

全新包名 `io.github.h1509426121pixel.easypro.lite`，应用名 `Easy Pro`。壳里没有业务代码，只做三件事：

1. 用系统 WebView 打开本仓库的 GitHub Pages 线上地址（`config.xml` 的 `<content src>`）。
2. 系统返回键：网页有弹层时（`EasyProShell.setCanCloseLayer(true)`）先交给 `window.__easyProBack` 关掉最上层；没有弹层时直接退应用。不再借网页 history 维护守卫记录。
3. 带小人的系统开屏一直留到网页首帧挂载完调用 `EasyProShell.markReady()`（另有 3.5s 超时兜底），小人消失后不再白底干等。
4. **不带 `sw.js`**：前端推新后，手机重新打开就是最新版，不存在多版本缓存。

| 文件 | 作用 |
| --- | --- |
| `config.xml` | Cordova 配置：包名、应用名、线上地址、竖屏、只允许 https |
| `MainActivity.java` | 入口 Activity：加载线上地址 + 处理返回键 |
| `icon.png` | 应用图标：构建时直接复制 `public/icons/app-icon.png`（不提交） |
| `splash.png` | 开屏中心图标：构建时由 `public/icons/mascot-completed.png` 缩进 512 画布中心（四周留 22% 透明边距）生成，不提交 |

## 一键打 APK（推荐）

仓库里的 `.github/workflows/build-android.yml` 已经把下面几步全串好了：

- 手动：GitHub → Actions → **Build Android APK** → Run workflow
- 发版：推送 `v*` 标签

产物在运行页面的 Artifacts 里下载：`easy-pro-apk` → `easy-pro.apk`。工作流会把 `__PAGES_URL__` 自动换成本仓库的 Pages 地址
（`https://<owner>.github.io/<repo>/`；仓库名本身是 `<owner>.github.io` 时用根地址）。

## 本地打包

需要 Node 22、JDK 17、Android SDK（`ANDROID_HOME`）。

```bash
npm install -g cordova@12
cp public/icons/app-icon.png android-shell/icon.png

# 把 config.xml 里的 __PAGES_URL__ 换成线上地址
cordova create shell io.github.h1509426121pixel.easypro.lite EasyPro
cp android-shell/config.xml shell/config.xml
cp android-shell/icon.png shell/icon.png
# 开屏中心图标：小人缩进中心安全圆（四周留 22% 透明边距）；sharp 装在仓库外的临时目录
mkdir -p /tmp/splash-tool && npm install --no-save --prefix /tmp/splash-tool sharp
node -e "const sharp=require('/tmp/splash-tool/node_modules/sharp');(async()=>{const inner=await sharp('public/icons/mascot-completed.png').resize(288,288,{fit:'inside',background:{r:0,g:0,b:0,alpha:0}}).png().toBuffer();await sharp({create:{width:512,height:512,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).composite([{input:inner,gravity:'center'}]).png().toFile('shell/splash.png')})()"
cd shell
cordova platform add android
# 夜间开屏底色（与网页深色 --bg 一致）
mkdir -p platforms/android/app/src/main/res/values-night
printf '%s\n' '<?xml version="1.0" encoding="utf-8"?>' '<resources>' '    <color name="cdv_splashscreen_background">#151311</color>' '    <color name="cdv_splashscreen_icon_background">#EAE5DC</color>' '</resources>' > platforms/android/app/src/main/res/values-night/colors.xml
cp ../android-shell/MainActivity.java platforms/android/app/src/main/java/io/github/h1509426121pixel/easypro/lite/MainActivity.java
cordova build android
# 产物：platforms/android/app/build/outputs/apk/debug/app-debug.apk
```

## 以后重打能直接覆盖升级：配签名

debug 包每次构建的签名都不同，重打后要先卸载旧版。要想直接覆盖升级，用同一个密钥签名：

```bash
keytool -genkey -v -keystore easy-pro.keystore -alias easypro -keyalg RSA -keysize 2048 -validity 10000
# 把密钥转成 base64（一行），连同密码一起存进 GitHub 仓库的 Actions secrets
```

| Secret | 内容 |
| --- | --- |
| `APK_KEYSTORE_BASE64` | `base64 -w0 easy-pro.keystore` 的输出 |
| `APK_KEYSTORE_PASSWORD` | 密钥库密码 |
| `APK_KEY_PASSWORD` | 密钥密码 |
| `APK_KEY_ALIAS` | 别名（如 `easypro`） |

四个都配好后，工作流会改出正式签名包；没配就仍然出 debug 包。
