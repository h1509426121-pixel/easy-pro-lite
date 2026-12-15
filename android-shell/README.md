# Easy Pro 安卓壳（线上域 + 本地秒开 + 后台原子热更新）

全新包名 `io.github.h1509426121pixel.easypro.lite`，应用名 `Easy Pro`。壳里没有业务代码，只做这几件事：

1. **永远跑在统一的线上域**：入口是 `config.xml` 的 `<content src="__PAGES_URL__" />`（构建时换成本仓库的 GitHub Pages 地址），
   与网页版同源，`localStorage` 永远不会换域。
2. **首帧 0.1 秒本地秒开**：`MainActivity` 的 `shouldInterceptRequest` 把同源、同路径前缀的 GET 请求直接从本机返回——
   先看已激活的热更目录 `filesDir/ota/active/`，没有就用 APK 内置的 `assets/www/`。首次安装、无 VPN、断网、地下室都直接吐资源，不等网络。
   `*.supabase.co` 等外部请求一律不拦截，照常走网络（云同步才需要联网）。
3. **有网连得上 GitHub 时后台静默热更**：启动 / 回到前台时（60 秒节流）后台线程拉 `<launchUrl>manifest-ota.json`，
   版本不同且不比当前旧，就把清单里的文件整包下到 `filesDir/ota/staging/<version>/`，**逐个校验 SHA-256 且非空，全部通过后才原子切换到 `ota/active/`**；
   中途任何失败直接删掉 staging，当前运行的版本不受影响。**下次打开就是新版网页界面，不用重装 APK。**
4. **兜底自愈**：跑的是热更包却超过 5 秒网页还没喊 `EasyProShell.markReady()`，就把这一版拉黑、清掉热更目录、回退到 APK 内置前端并重载。
5. 系统返回键：网页有弹层时（`EasyProShell.setCanCloseLayer(true)`）先交给 `window.__easyProBack` 关掉最上层；没有弹层时直接退应用。
6. 带小人的系统开屏一直留到网页首帧挂载完调用 `EasyProShell.markReady()`（另有 1.5s 超时兜底），小人消失后不再白底干等。

| 文件 | 作用 |
| --- | --- |
| `config.xml` | Cordova 配置：包名、应用名、线上入口 `__PAGES_URL__`、竖屏、只允许 https、放行 GitHub Pages 与 Supabase |
| `MainActivity.java` | 入口 Activity：本地优先拦截、后台原子热更新、兜底自愈、返回键与开屏 |
| `icon.png` | 应用图标：构建时直接复制 `public/icons/app-icon.png`（不提交） |
| `splash.png` | 开屏中心图标：构建时由 `public/icons/mascot-completed.png` 缩进 512 画布中心（四周留 22% 透明边距）生成，不提交 |

## 热更清单 `dist/manifest-ota.json`

`npm run build` 收尾时由 `vite.config.js` 调 `scripts/write-ota-manifest.mjs` 自动写出，网页版与 APK 走同一套产物：

```json
{ "schema": 1, "version": "<聚合 sha256 前 16 位>", "builtAt": 1797352222950, "files": { "index.html": "<sha256>", "assets/index-xxxx.js": "<sha256>" } }
```

- `version`：全部「路径:摘要」聚合出来的内容指纹，任一文件变了它就变；
- `builtAt`：构建时刻，壳用它判断「已激活的热更包是不是比 APK 内置那份新」，重装新版 APK 不会被旧热更包盖住；
- `files`：壳下载后逐个校验的 SHA-256。

## 一键打 APK（推荐）

仓库里的 `.github/workflows/build-android.yml` 已经把下面几步全串好了：

- 手动：GitHub → Actions → **Build Android APK** → Run workflow
- 发版：推送 `v*` 标签

流程：`npm ci` → `npm test` → `npm run build`（自动生成 `manifest-ota.json`）→ 泄露特征串检查 → 解析 Pages 地址并替换 `__PAGES_URL__` →
`cordova create` → 清空默认 `www/` 并拷入 `dist/` → `cordova platform add android` → Gradle 编译 →
**校验 APK 内含 `assets/www/index.html`、`assets/www/manifest-ota.json` 与 `assets/www/assets/`** → 上传产物。

产物在运行页面的 Artifacts 里下载：`easy-pro-apk` → `easy-pro.apk`。

**以后只改网页 / UI / 小功能时不用重打 APK**：推 `main` → GitHub Pages 发布 → 手机下次打开连得上 GitHub 时后台静默下载新版本，再下次打开就是新版。

## 本地预览与打包

需要 Node 22、JDK 17、Android SDK（`ANDROID_HOME`）。

```bash
# 先按网页版口径跑通测试与编译（本地预览：npx vite preview）
npm ci
npm test
npm run build

npm install -g cordova@12
cp public/icons/app-icon.png android-shell/icon.png

# 把 config.xml 里的 __PAGES_URL__ 换成线上地址（或保持占位符用 sed 替换）
cordova create shell io.github.h1509426121pixel.easypro.lite EasyPro
cp android-shell/config.xml shell/config.xml
cp android-shell/icon.png shell/icon.png
# 开屏中心图标：小人缩进中心安全圆（四周留 22% 透明边距）；sharp 装在仓库外的临时目录
mkdir -p /tmp/splash-tool && npm install --no-save --prefix /tmp/splash-tool sharp
node -e "const sharp=require('/tmp/splash-tool/node_modules/sharp');(async()=>{const inner=await sharp('public/icons/mascot-completed.png').resize(288,288,{fit:'inside',background:{r:0,g:0,b:0,alpha:0}}).png().toBuffer();await sharp({create:{width:512,height:512,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).composite([{input:inner,gravity:'center'}]).png().toFile('shell/splash.png')})()"

# 内置完整前端作为永久本地保底：先清掉 cordova create 生成的示例页，再把 dist 整份拷进去
rm -rf shell/www && mkdir -p shell/www && cp -a dist/. shell/www/

cd shell
cordova platform add android
# 夜间开屏底色（与网页深色 --bg 一致）
mkdir -p platforms/android/app/src/main/res/values-night
printf '%s\n' '<?xml version="1.0" encoding="utf-8"?>' '<resources>' '    <color name="cdv_splashscreen_background">#151311</color>' '    <color name="cdv_splashscreen_icon_background">#EAE5DC</color>' '</resources>' > platforms/android/app/src/main/res/values-night/colors.xml
cp ../android-shell/MainActivity.java platforms/android/app/src/main/java/io/github/h1509426121pixel/easypro/lite/MainActivity.java
cordova build android
# 产物：platforms/android/app/build/outputs/apk/debug/app-debug.apk
# 校验包内确实带上了前端与清单：python3 -m zipfile -l <apk> | grep assets/www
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
