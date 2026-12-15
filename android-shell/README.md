# Easy Pro 安卓壳（内置前端 · 本地离线直开）

全新包名 `io.github.h1509426121pixel.easypro.lite`，应用名 `Easy Pro`。壳里没有业务代码，只做三件事：

1. **本地直开**：用系统 WebView 打开内置在包里的前端（`config.xml` 的 `<content src="index.html" />`，构建时把 `dist/` 整份拷进 `www/`）。
   cordova-android 12 默认用 `WebViewAssetLoader` 以 `https://localhost/index.html` 加载（不开 `AndroidInsecureFileModeEnabled`，
   Vite 打包的 `<script type="module">` 正常执行、无 CORS 拦截）。**打开 App 不再依赖 GitHub 网络：无 VPN、地下室断网也能秒开**；只有云同步需要连 Supabase。
2. 系统返回键：网页有弹层时（`EasyProShell.setCanCloseLayer(true)`）先交给 `window.__easyProBack` 关掉最上层；没有弹层时直接退应用。不再借网页 history 维护守卫记录。
3. 带小人的系统开屏一直留到网页首帧挂载完调用 `EasyProShell.markReady()`（另有 1.5s 超时兜底），小人消失后不再白底干等。
4. **不带 `sw.js`**：网页版推新后重新打开就是最新版；APK 内置的前端要重打 APK 才会更新。

| 文件 | 作用 |
| --- | --- |
| `config.xml` | Cordova 配置：包名、应用名、本地入口 `index.html`、竖屏、只允许 https、放行 Supabase 与 localhost |
| `MainActivity.java` | 入口 Activity：加载本地入口 + 处理返回键 |
| `icon.png` | 应用图标：构建时直接复制 `public/icons/app-icon.png`（不提交） |
| `splash.png` | 开屏中心图标：构建时由 `public/icons/mascot-completed.png` 缩进 512 画布中心（四周留 22% 透明边距）生成，不提交 |

## 一键打 APK（推荐）

仓库里的 `.github/workflows/build-android.yml` 已经把下面几步全串好了：

- 手动：GitHub → Actions → **Build Android APK** → Run workflow
- 发版：推送 `v*` 标签

流程：`npm ci` → `npm test` → `npm run build`（公开云同步配置同口径注入）→ 泄露特征串检查 → `cordova create` → 清空默认 `www/` 并拷入 `dist/` →
`cordova platform add android` → Gradle 编译 → **校验 APK 内含 `assets/www/index.html` 与 `assets/www/assets/`** → 上传产物。

产物在运行页面的 Artifacts 里下载：`easy-pro-apk` → `easy-pro.apk`。不再需要替换 `__PAGES_URL__`，也不再有远程加载依赖。

## 本地预览与打包

需要 Node 22、JDK 17、Android SDK（`ANDROID_HOME`）。

```bash
# 先按网页版口径跑通测试与编译（本地预览：npx vite preview）
npm ci
npm test
npm run build

npm install -g cordova@12
cp public/icons/app-icon.png android-shell/icon.png

cordova create shell io.github.h1509426121pixel.easypro.lite EasyPro
cp android-shell/config.xml shell/config.xml
cp android-shell/icon.png shell/icon.png
# 开屏中心图标：小人缩进中心安全圆（四周留 22% 透明边距）；sharp 装在仓库外的临时目录
mkdir -p /tmp/splash-tool && npm install --no-save --prefix /tmp/splash-tool sharp
node -e "const sharp=require('/tmp/splash-tool/node_modules/sharp');(async()=>{const inner=await sharp('public/icons/mascot-completed.png').resize(288,288,{fit:'inside',background:{r:0,g:0,b:0,alpha:0}}).png().toBuffer();await sharp({create:{width:512,height:512,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).composite([{input:inner,gravity:'center'}]).png().toFile('shell/splash.png')})()"

# 内置完整前端：先清掉 cordova create 生成的示例页，再把 dist 整份拷进去
rm -rf shell/www && mkdir -p shell/www && cp -a dist/. shell/www/

cd shell
cordova platform add android
# 夜间开屏底色（与网页深色 --bg 一致）
mkdir -p platforms/android/app/src/main/res/values-night
printf '%s\n' '<?xml version="1.0" encoding="utf-8"?>' '<resources>' '    <color name="cdv_splashscreen_background">#151311</color>' '    <color name="cdv_splashscreen_icon_background">#EAE5DC</color>' '</resources>' > platforms/android/app/src/main/res/values-night/colors.xml
cp ../android-shell/MainActivity.java platforms/android/app/src/main/java/io/github/h1509426121pixel/easypro/lite/MainActivity.java
cordova build android
# 产物：platforms/android/app/build/outputs/apk/debug/app-debug.apk
# 校验包内确实带上了前端：python3 -m zipfile -l <apk> | grep assets/www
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
