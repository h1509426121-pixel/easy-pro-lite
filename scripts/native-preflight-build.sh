#!/usr/bin/env bash
# Build only an isolated, non-network-capable debug APK from the current checkout.
set -euo pipefail
root=$(pwd)
: "${ANDROID_HOME:?Android SDK required}"
pkg=io.github.h1509426121pixel.easypro.preflight
real_pkg=io.github.h1509426121pixel.easypro.lite
url=https://easypro-preflight.invalid/
shell=$(mktemp -d)
trap 'rm -rf "$shell"' EXIT
npm ci
VITE_SUPABASE_URL=https://easypro-preflight.invalid VITE_SUPABASE_ANON_KEY=preflight-not-a-real-key VITE_EASY_ACCOUNT_PARTNER_V2=true VITE_EASY_PRIVATE_BACKUP_V3=true VITE_EASY_PROTECTED_PAIR_V3=false npm run build
cordova create "$shell/app" "$pkg" EasyProPreflight
cd "$shell/app"
node "$root/scripts/android-build-policy.mjs" render "$root/android-shell/config.xml" config.xml "$url"
python3 - "$pkg" "$real_pkg" "$root" <<'PY'
import pathlib, sys
pkg, real_pkg, root = sys.argv[1:]
config=pathlib.Path('config.xml')
text=config.read_text().replace(real_pkg,pkg).replace('<name>Easy Pro</name>','<name>Easy Pro Preflight</name>').replace('https://*.github.io','https://easypro-preflight.invalid').replace('    <access origin="https://*.supabase.co" />','')
config.write_text(text)
PY
cp "$root/public/icons/app-icon.png" icon.png
cp "$root/public/icons/mascot-completed.png" splash.png
rm -rf www
mkdir www
cp -a "$root/dist/." www/
cordova platform add android@15.1.0
app=platforms/android/app/src/main
dst="$app/java/${pkg//./\/}/MainActivity.java"
sed "s/$real_pkg/$pkg/g" "$root/android-shell/MainActivity.java" > "$dst"
# Remove network permission from merged manifest (even if Cordova adds it).
python3 - "$app/AndroidManifest.xml" <<'PY'
import sys, xml.etree.ElementTree as ET
p=sys.argv[1]
a='http://schemas.android.com/apk/res/android'; t='http://schemas.android.com/tools'
ET.register_namespace('android',a); ET.register_namespace('tools',t)
tree=ET.parse(p); root=tree.getroot()
for tag in list(root.findall('uses-permission')):
    if tag.get('{'+a+'}name') == 'android.permission.INTERNET':root.remove(tag)
ET.SubElement(root,'uses-permission',{'{'+a+'}name':'android.permission.INTERNET','{'+t+'}node':'remove'})
tree.write(p,encoding='utf-8',xml_declaration=True)
PY
# Compile the already prepared platform: Cordova compile initializes the
# Gradle wrapper without running prepare again or resetting the manifest.
cordova compile android --debug
apk=platforms/android/app/build/outputs/apk/debug/app-debug.apk
tools="$ANDROID_HOME/build-tools/$(ls "$ANDROID_HOME/build-tools" | sort -V | tail -1)"
"$tools/apksigner" verify --verbose "$apk"
"$tools/aapt" dump badging "$apk" > "$shell/badging.txt"
grep -F "package: name='$pkg'" "$shell/badging.txt"
grep -F "application-debuggable" "$shell/badging.txt"
if "$tools/aapt" dump permissions "$apk" | grep -F 'android.permission.INTERNET'; then
  echo 'Preflight APK unexpectedly has network permission' >&2
  exit 1
fi
python3 "$root/scripts/verify-apk-assets.py" "$apk" "$root/dist/manifest-ota.json"
mkdir -p "$root/native-preflight-output"
cp "$apk" "$root/native-preflight-output/easy-pro-isolated-debug.apk"
cp "$shell/badging.txt" "$root/native-preflight-output/apk-badging.txt"
echo "Isolated debug compilation succeeded; no install/production compatibility claim."
