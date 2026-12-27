#!/usr/bin/env bash
# Build *only* the standalone, debug-signed, separately installable trial.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
export VITE_EASY_FRIEND_TRIAL_STAGE1=true VITE_EASY_ACCOUNT_PARTNER_V2=true VITE_EASY_ACCOUNT_USERNAME_V4=true VITE_EASY_ACCOUNT_SYNC_V4=true
export VITE_EASY_PRIVATE_BACKUP_V3=true VITE_EASY_PROTECTED_PAIR_V3=false
unset VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY VITE_EASY_EXPERIENCE_URL VITE_EASY_EXPERIENCE_KEY
node --input-type=module -e 'import {resolveFriendTrialConfig} from "./src/core/friendTrialConfig.js";if(!resolveFriendTrialConfig(process.env).key){console.error("Missing/invalid staging public config; refusing APK build");process.exit(1)}'
command -v cordova >/dev/null || { echo "Install cordova@12 first"; exit 2; }
: "${ANDROID_HOME:?Android SDK required}"
# The user must have accepted the Android SDK terms themselves or explicitly
# authorized their acceptance. This script never accepts terms or installs SDKs.
test -s "$ANDROID_HOME/licenses/android-sdk-license" || { echo "Android SDK license requires prior user authorization/acceptance"; exit 2; }
test -f "$ANDROID_HOME/platforms/android-36/android.jar" || { echo "API 36 SDK platform must already be installed"; exit 2; }
tools="$ANDROID_HOME/build-tools/36.0.0"
for tool in apksigner aapt; do
    test -x "$tools/$tool" || { echo "Android build tools 36.0.0 must already be installed"; exit 2; }
done
export ANDROID_SDK_ROOT="$ANDROID_HOME" CI=true
# Explicitly supplied, trial-only key. Never reuse a developer's existing
# default or release signing identity. Keep this key owner-private for updates.
: "${EASYPRO_TRIAL_DEBUG_KEYSTORE:?Private trial debug keystore path required}"
: "${EASYPRO_TRIAL_DEBUG_SIGNER_SHA256:?Pinned trial signer SHA-256 required}"
test -f "$EASYPRO_TRIAL_DEBUG_KEYSTORE"
expected_signer=$(printf '%s' "$EASYPRO_TRIAL_DEBUG_SIGNER_SHA256" | tr -d ':' | tr '[:upper:]' '[:lower:]')
[[ "$expected_signer" =~ ^[a-f0-9]{64}$ ]] || { echo "Invalid trial signer fingerprint"; exit 2; }
npm run build
test ! -e dist/manifest-ota.json
grep -Fq 'connect-src https://ilrozzmlzneqtrujzlxo.supabase.co;' dist/index.html
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export ANDROID_USER_HOME="$work/android-user"
mkdir -p "$ANDROID_USER_HOME"
cordova create "$work/shell" io.github.h1509426121pixel.easypro.lite.friendtrial "Easy Pro 试用版" --no-telemetry
cp android-friend-trial/config.xml "$work/shell/config.xml"
cp public/icons/app-icon.png "$work/shell/icon.png"
rm -rf "$work/shell/www"
mkdir "$work/shell/www"
cp -a dist/. "$work/shell/www/"
rm -f "$work/shell/www/manifest.webmanifest"
(
 cd "$work/shell"
 cordova platform add android@15.1.0 --no-telemetry
 cordova build android --debug --no-telemetry -- --packageType=apk
)
unsigned="$work/shell/platforms/android/app/build/outputs/apk/debug/app-debug.apk"
apk="$work/friend-trial-signed.apk"
"$tools/apksigner" sign --ks "$EASYPRO_TRIAL_DEBUG_KEYSTORE" --ks-key-alias trialdebug --ks-pass pass:android --key-pass pass:android --out "$apk" "$unsigned"
"$tools/apksigner" verify --verbose --print-certs "$apk" > "$work/signature"
actual_signer=$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' "$work/signature" | tr '[:upper:]' '[:lower:]')
test "$actual_signer" = "$expected_signer" || { echo "Trial signing fingerprint did not match"; exit 1; }
"$tools/aapt" dump badging "$apk" > "$work/badging"
grep -Fq "package: name='io.github.h1509426121pixel.easypro.lite.friendtrial'" "$work/badging"
grep -Fq "application-label:'Easy Pro 试用版'" "$work/badging"
"$tools/aapt" dump xmltree "$apk" AndroidManifest.xml > "$work/native-manifest"
"$tools/aapt" dump xmltree "$apk" res/xml/config.xml > "$work/native-config"
grep -Eiq 'allowBackup.*0x0$' "$work/native-manifest"
grep -Eiq 'usesCleartextTraffic.*0x0$' "$work/native-manifest"
grep -Fq 'src="index.html"' "$work/native-config"
grep -Fq 'value="easypro-friend-trial.localhost"' "$work/native-config"
if grep -Eq 'github\.io|__PAGES_URL__|imamiqvdqyhhxbzabnao' "$work/native-config"; then echo 'Trial shell contains forbidden live host'; exit 1; fi
python3 - "$apk" "$ROOT/dist" <<'PYVERIFY'
import sys, zipfile, pathlib
with zipfile.ZipFile(sys.argv[1]) as z:
    index=z.read('assets/www/index.html')
    assert b'connect-src https://ilrozzmlzneqtrujzlxo.supabase.co;' in index
    assert 'assets/www/manifest-ota.json' not in z.namelist()
    assert b'__PAGES_URL__' not in z.read('res/xml/config.xml')
    for p in pathlib.Path(sys.argv[2]).rglob('*'):
        if p.is_file() and p.name!='manifest.webmanifest':
            assert z.read('assets/www/'+p.relative_to(sys.argv[2]).as_posix())==p.read_bytes(), str(p)
PYVERIFY
mkdir -p "$ROOT/trial-artifacts"
cp "$apk" "$ROOT/trial-artifacts/Easy-Pro-friend-trial-debug.apk"
sha256sum "$ROOT/trial-artifacts/Easy-Pro-friend-trial-debug.apk"
